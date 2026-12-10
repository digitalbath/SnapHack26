import {IK} from "InteractionKit.lspkg/IK"
import type {InteractorEvent} from "InteractionKit.lspkg/Core/Interactor/InteractorEvent"
import {FloatingScoreUI} from "./FloatingScoreUI"
import {FloorPlacement, FloorPlaneDetector} from "./FloorPlaneDetector"
import {HatchController} from "./HatchController"
import {HatchDirectionIndicator} from "./HatchDirectionIndicator"
import {PopEffectManager} from "./PopEffectManager"
import {SpatialAudioManager} from "./SpatialAudioManager"
import {TargetTowerZone} from "./TargetTowerZone"
import {WORM_PALETTES, WormCreature, WormState} from "./WormCreature"

/**
 * WormGameManager.ts
 * Main Spectacles AR Tabletop/Floor Game orchestrator:
 * 1. Detects horizontal floor plane via WorldQueryModule (with graceful Preview fallback).
 * 2. Spawns the solid circular wooden hatch flush with the floor + glowing target tower zone
 *    with a translucent ghost blueprint + floating score counter.
 * 3. Gaze trigger on the wooden hatch smoothly elevates it on hydraulic pistons, revealing
 *    ONE colorful worm creature inside the round burrow hole UNDERNEATH the panel.
 * 4. Hand tracking (pinch gesture) pulls the worm out from underneath the hatch; a fresh
 *    worm pops into the under-panel hole shortly after.
 * 5. Pulling a grabbed big worm with BOTH hands stretches and splits it into two smaller
 *    mini-creatures with a fun pop effect.
 * 6. Placing collected big & split mini-creatures into the matching ghost slots in the
 *    glowing target zone assembles the tall, colorful final tower/diorama with bouncy physics!
 */

@component
export class WormGameManager extends BaseScriptComponent {
  @input
  @hint("Main Spectacles Camera Object")
  cameraObject!: SceneObject

  @input
  @hint("Reusable SimplePBR material cloned for wooden hatch, pistons, and worms")
  basePBRMaterial!: Material

  @input
  @hint("Reusable Unlit material cloned for glowing rings, ghost tower, particles, and HUD")
  baseUnlitMaterial!: Material

  @input
  @hint("Camera-feed Screen-UV material for the lifting patch of reality")
  realityPeelMaterial!: Material

  @input
  sfxGazeLock!: AudioTrackAsset

  @input
  sfxHydraulicRise!: AudioTrackAsset

  @input
  sfxWormPull!: AudioTrackAsset

  @input
  sfxWormStretch!: AudioTrackAsset

  @input
  sfxWormSplit!: AudioTrackAsset

  @input
  sfxTowerStack!: AudioTrackAsset

  @input
  sfxTowerCelebrate!: AudioTrackAsset

  private playfieldRoot: SceneObject | null = null
  private audioManager: SpatialAudioManager | null = null
  private popEffects: PopEffectManager | null = null
  private floorDetector: FloorPlaneDetector | null = null
  private hatch: HatchController | null = null
  private hatchIndicator: HatchDirectionIndicator | null = null
  private towerIndicator: HatchDirectionIndicator | null = null
  private targetZone: TargetTowerZone | null = null
  private scoreUI: FloatingScoreUI | null = null

  private worms: WormCreature[] = []
  private nextWormId: number = 1
  private floorY: number = -60.0
  private splitCount: number = 0

  // Single under-panel hole respawn timer (one creature per panel)
  private underHoleRespawnTimer: number = 0
  private readonly UNDER_HOLE_RESPAWN_DELAY = 2.2

  // Hand pinch tracking state
  private leftWasPinching: boolean = false
  private rightWasPinching: boolean = false
  private leftHeldWorm: WormCreature | null = null
  private rightHeldWorm: WormCreature | null = null

  // InteractionKit interactor grab (supports both far ray pinch & direct pinch & Preview mouse drag)
  private interactorHeldWorm: WormCreature | null = null
  private interactorHeldObj: any = null
  private interactorGrabDist: number = 80.0

  // Tuning constants (cm)
  private readonly PINCH_GRAB_RADIUS = 18.0
  private readonly TWO_HAND_GRAB_RADIUS = 21.0
  private readonly PULL_OUT_DISTANCE = 8.0
  private readonly SPLIT_EXTRA_DISTANCE = 13.0
  private readonly SPLIT_MIN_TOTAL_DISTANCE = 22.0

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => {
      this.initialize()
    })
    this.createEvent("UpdateEvent").bind(() => {
      this.onUpdate(getDeltaTime())
    })
  }

  private initialize(): void {
    if (!this.cameraObject || !this.basePBRMaterial || !this.baseUnlitMaterial) {
      print("[WormGameManager] Missing required inputs (cameraObject, basePBRMaterial, or baseUnlitMaterial).")
      return
    }

    this.audioManager = new SpatialAudioManager(this.sceneObject, {
      gazeLock: this.sfxGazeLock || null,
      hydraulicRise: this.sfxHydraulicRise || null,
      wormPull: this.sfxWormPull || null,
      wormStretch: this.sfxWormStretch || null,
      wormSplit: this.sfxWormSplit || null,
      towerStack: this.sfxTowerStack || null,
      towerCelebrate: this.sfxTowerCelebrate || null
    })

    this.popEffects = new PopEffectManager(this.sceneObject, this.baseUnlitMaterial)

    this.floorDetector = new FloorPlaneDetector(
      this.sceneObject,
      this.cameraObject,
      this.baseUnlitMaterial,
      (placement: FloorPlacement) => {
        this.spawnPlayfield(placement)
      }
    )

    print("[WormGameManager] Initialized. Scanning for horizontal floor surface...")
  }

  private spawnPlayfield(placement: FloorPlacement): void {
    this.floorY = placement.position.y

    this.playfieldRoot = global.scene.createSceneObject("WormGamePlayfield")
    this.playfieldRoot.setParent(this.sceneObject)
    this.playfieldRoot.getTransform().setWorldPosition(placement.position)
    this.playfieldRoot.getTransform().setWorldRotation(placement.rotation)

    // 1. Circular reality veil flush with the floor surface
    this.hatch = new HatchController(
      this.playfieldRoot,
      this.cameraObject,
      this.basePBRMaterial,
      this.baseUnlitMaterial,
      this.realityPeelMaterial,
      this.audioManager!,
      () => {
        this.onHatchOpened()
      },
      () => {
        this.onHatchClosed()
      }
    )
    this.hatch.root.getTransform().setLocalPosition(new vec3(-26.0, 0, 0))

    // 1b. Off-screen directional circle indicator for the wooden hatch
    this.hatchIndicator = new HatchDirectionIndicator(
      this.sceneObject,
      this.cameraObject,
      this.hatch.root,
      this.baseUnlitMaterial,
      "hatch"
    )

    // 2. Nearby glowing target zone with translucent ghost tower blueprint
    this.targetZone = new TargetTowerZone(
      this.playfieldRoot,
      this.basePBRMaterial,
      this.baseUnlitMaterial,
      this.audioManager!,
      this.popEffects!
    )
    this.targetZone.root.getTransform().setLocalPosition(new vec3(32.0, 0, -4.0))

    // 2b. Off-screen directional tower icon + arrow indicator for the target tower
    this.towerIndicator = new HatchDirectionIndicator(
      this.sceneObject,
      this.cameraObject,
      this.targetZone.root,
      this.baseUnlitMaterial,
      "tower"
    )

    // 3. Clean floating score counter hovering gracefully above the playfield
    this.scoreUI = new FloatingScoreUI(this.playfieldRoot, this.cameraObject, this.baseUnlitMaterial)
    this.scoreUI.root.getTransform().setLocalPosition(new vec3(4.0, 74.0, -10.0))
    this.scoreUI.setHint("Look at the wooden hatch to open")

    print("[WormGameManager] Playfield spawned flush with floor surface.")
  }

  private onHatchOpened(): void {
    // Re-show existing under-panel worm if one is already hiding there, otherwise spawn a fresh one
    let existingInHole: WormCreature | null = null
    for (let i = 0; i < this.worms.length; i++) {
      if (this.worms[i].state === WormState.IN_HOLE && this.worms[i].holeIndex === 0) {
        existingInHole = this.worms[i]
        break
      }
    }
    if (existingInHole) {
      existingInHole.root.enabled = true
      existingInHole.triggerBounce(3.8)
    } else if (this.underHoleRespawnTimer <= 0 && (!this.targetZone || !this.targetZone.isTowerComplete())) {
      this.spawnWormUnderPanel()
    }
    if (this.scoreUI) {
      this.scoreUI.setHint("Reach under the panel & pinch the worm!")
    }
  }

  private onHatchClosed(): void {
    // Tuck/hide any worm currently sitting inside the under-panel hole when the lid closes
    for (let i = 0; i < this.worms.length; i++) {
      const w = this.worms[i]
      if (w.state === WormState.IN_HOLE && w.holeIndex === 0) {
        w.root.enabled = false
      }
    }
  }

  private spawnWormUnderPanel(): void {
    if (!this.hatch || !this.playfieldRoot || !this.targetZone) {
      return
    }
    // Pick a color that is still needed on the tower (and not already loose in the scene)
    const openPalettes = this.targetZone.getUnfilledPalettes()
    if (openPalettes.length === 0) {
      return
    }
    const activeColors = new Set<string>()
    for (let i = 0; i < this.worms.length; i++) {
      if (this.worms[i].state !== WormState.STACKED) {
        activeColors.add(this.worms[i].palette.name)
      }
    }
    let palette = openPalettes[0]
    for (let i = 0; i < openPalettes.length; i++) {
      if (!activeColors.has(openPalettes[i].name)) {
        palette = openPalettes[i]
        break
      }
    }

    const worm = new WormCreature(
      this.nextWormId++,
      this.playfieldRoot,
      this.basePBRMaterial,
      palette,
      false,
      0
    )
    worm.state = WormState.IN_HOLE

    const holePos = this.hatch.getUnderPanelHoleWorldPosition()
    // Sits neatly inside the round hole underneath the elevated wooden panel
    worm.setWorldPosition(holePos.add(new vec3(0, 0.5, 0)))
    worm.setWorldRotation(this.playfieldRoot.getTransform().getWorldRotation())
    worm.triggerBounce(3.8)

    if (this.audioManager) {
      this.audioManager.playAt("wormPull", holePos, 0.55)
    }

    this.bindInteractableFallback(worm)
    this.worms.push(worm)
  }

  private bindInteractableFallback(worm: WormCreature): void {
    const onRelease = () => {
      if (this.interactorHeldWorm === worm) {
        this.releaseWorm(worm)
        this.interactorHeldWorm = null
        this.interactorHeldObj = null
      }
    }

    worm.interactable.onTriggerStart.add((e: InteractorEvent) => {
      if (worm.state === WormState.STACKED) {
        return
      }
      if (worm.state === WormState.HELD_ONE_HAND || worm.state === WormState.HELD_TWO_HANDS) {
        return
      }
      this.interactorHeldWorm = worm
      this.interactorHeldObj = e.interactor

      // Record exact grab distance along ray so dragging to the tower feels 1:1
      const interactor: any = e.interactor
      if (interactor && interactor.startPoint) {
        this.interactorGrabDist = Math.max(25.0, interactor.startPoint.distance(worm.getCenterWorldPosition()))
      } else {
        this.interactorGrabDist = 80.0
      }

      if (worm.state === WormState.IN_HOLE) {
        const holePos = this.hatch ? this.hatch.getUnderPanelHoleWorldPosition() : worm.getWorldPosition()
        worm.holeIndex = -1
        worm.state = WormState.HELD_ONE_HAND
        worm.primaryHand = "interactor"
        worm.triggerBounce(4.4)
        this.underHoleRespawnTimer = this.UNDER_HOLE_RESPAWN_DELAY
        if (this.audioManager) {
          this.audioManager.playAt("wormPull", holePos, 0.85)
        }
        if (this.popEffects) {
          this.popEffects.spawnPopBurst(holePos.add(new vec3(0, 4.0, 0)), worm.palette.body, 5, 0.7)
        }
        if (this.scoreUI) {
          this.scoreUI.setHint("Place on matching color in tower")
        }
      } else {
        worm.state = WormState.HELD_ONE_HAND
        worm.primaryHand = "interactor"
        worm.triggerBounce(2.2)
      }
    })

    worm.interactable.onTriggerEnd.add(onRelease)
    worm.interactable.onTriggerEndOutside.add(onRelease)
    worm.interactable.onTriggerCanceled.add(onRelease)
  }

  private onUpdate(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt))

    if (this.floorDetector) {
      this.floorDetector.update(safeDt)
    }
    if (this.hatch) {
      this.hatch.update(safeDt)
    }
    if (this.hatchIndicator) {
      this.hatchIndicator.update(safeDt)
    }
    if (this.towerIndicator) {
      this.towerIndicator.update(safeDt)
    }
    if (this.targetZone) {
      this.targetZone.update(safeDt)
    }
    if (this.scoreUI) {
      this.scoreUI.update(safeDt)
    }
    if (this.popEffects) {
      this.popEffects.update(safeDt)
    }

    if (!this.hatch || !this.targetZone) {
      return
    }

    // Respawn a single fresh worm underneath the elevated panel once the previous one is pulled out
    if (this.hatch.isOpen() && this.underHoleRespawnTimer > 0 && !this.targetZone.isTowerComplete()) {
      this.underHoleRespawnTimer -= safeDt
      if (this.underHoleRespawnTimer <= 0) {
        this.underHoleRespawnTimer = 0
        this.spawnWormUnderPanel()
      }
    }

    this.updateHandTracking(safeDt)
    this.updateInteractorHeld(safeDt)

    // Determine currently held cube's color so the matching colored ghost slot highlights!
    let heldColorName: string | null = null
    let anyWormNearZone = false
    for (let i = 0; i < this.worms.length; i++) {
      const w = this.worms[i]
      if (w.state === WormState.HELD_ONE_HAND || w.state === WormState.HELD_TWO_HANDS) {
        heldColorName = w.palette.name
        if (this.targetZone.isPointInsideDropZone(w.getCenterWorldPosition())) {
          anyWormNearZone = true
        }
      }
    }
    this.targetZone.setHighlighted(anyWormNearZone, heldColorName)

    // Update all worm animations & bouncy physics
    for (let i = 0; i < this.worms.length; i++) {
      const w = this.worms[i]

      // Keep the under-panel worm anchored in the floor hole underneath the elevated panel
      if (w.state === WormState.IN_HOLE && w.holeIndex === 0) {
        const holePos = this.hatch.getUnderPanelHoleWorldPosition()
        w.setWorldPosition(holePos.add(new vec3(0, 0.5, 0)))
      }

      const bounced = w.update(safeDt, this.floorY)
      if (bounced && this.audioManager) {
        this.audioManager.playAt("wormPull", w.getWorldPosition(), 0.45)
      }

      // Check if a tossed/falling worm landed inside the glowing target zone
      if (w.state === WormState.FREE_PHYSICS && this.targetZone.isPointInsideDropZone(w.getCenterWorldPosition())) {
        if (w.getWorldPosition().y <= this.floorY + 20.0) {
          this.placeWormInTower(w)
        }
      }
    }
  }

  private getHandPinchState(handType: "left" | "right"): {tracked: boolean; pinching: boolean; pos: vec3} {
    try {
      const hand = IK.HandInputData.getHand(handType)
      if (hand && hand.isTracked()) {
        const thumbPos = hand.thumbTip.position
        const indexPos = hand.indexTip.position
        const mid = thumbPos.add(indexPos).uniformScale(0.5)
        return {tracked: true, pinching: hand.isPinching(), pos: mid}
      }
    } catch (e) {
      // HandInputData not available in current frame
    }
    return {tracked: false, pinching: false, pos: vec3.zero()}
  }

  private updateHandTracking(dt: number): void {
    const left = this.getHandPinchState("left")
    const right = this.getHandPinchState("right")

    const leftPinchDown = left.pinching && !this.leftWasPinching
    const leftPinchUp = !left.pinching && this.leftWasPinching
    const rightPinchDown = right.pinching && !this.rightWasPinching
    const rightPinchUp = !right.pinching && this.rightWasPinching

    if (leftPinchDown && left.tracked) {
      this.handleHandPinchStart("left", left.pos)
    }
    if (rightPinchDown && right.tracked) {
      this.handleHandPinchStart("right", right.pos)
    }

    if (leftPinchUp && this.leftHeldWorm) {
      this.handleHandPinchEnd("left")
    }
    if (rightPinchUp && this.rightHeldWorm) {
      this.handleHandPinchEnd("right")
    }

    if (this.leftHeldWorm && left.tracked) {
      this.updateSingleHandHold(this.leftHeldWorm, left.pos, dt)
    }
    if (this.rightHeldWorm && right.tracked && this.rightHeldWorm !== this.leftHeldWorm) {
      this.updateSingleHandHold(this.rightHeldWorm, right.pos, dt)
    }

    this.leftWasPinching = left.pinching
    this.rightWasPinching = right.pinching
  }

  private handleHandPinchStart(hand: "left" | "right", pinchPos: vec3): void {
    // Nearest grabbable cube (single uniform size)
    let bestWorm: WormCreature | null = null
    let bestDist = this.PINCH_GRAB_RADIUS

    for (let i = 0; i < this.worms.length; i++) {
      const w = this.worms[i]
      if (w.state !== WormState.IN_HOLE && w.state !== WormState.FREE_PHYSICS) {
        continue
      }
      const d = w.getCenterWorldPosition().distance(pinchPos)
      if (d < bestDist) {
        bestDist = d
        bestWorm = w
      }
    }

    if (bestWorm) {
      if (hand === "left") {
        this.leftHeldWorm = bestWorm
      } else {
        this.rightHeldWorm = bestWorm
      }

      if (bestWorm.state === WormState.IN_HOLE) {
        bestWorm.state = WormState.PULLING
        bestWorm.primaryHand = hand
      } else {
        bestWorm.state = WormState.HELD_ONE_HAND
        bestWorm.primaryHand = hand
        bestWorm.triggerBounce(2.4)
      }
    }
  }

  private handleHandPinchEnd(hand: "left" | "right"): void {
    const worm = hand === "left" ? this.leftHeldWorm : this.rightHeldWorm
    if (hand === "left") {
      this.leftHeldWorm = null
    } else {
      this.rightHeldWorm = null
    }

    if (!worm) {
      return
    }

    if (worm.state === WormState.HELD_TWO_HANDS) {
      const remainingHand = hand === "left" ? "right" : "left"
      worm.state = WormState.HELD_ONE_HAND
      worm.primaryHand = remainingHand
      worm.secondaryHand = null
      worm.stretchAmount = 0
      worm.triggerBounce(-2.2)
      return
    }

    this.releaseWorm(worm)
  }

  private updateSingleHandHold(worm: WormCreature, pinchPos: vec3, dt: number): void {
    if (worm.state === WormState.PULLING && worm.holeIndex === 0 && this.hatch) {
      const holePos = this.hatch.getUnderPanelHoleWorldPosition()
      // Allow pulling outward OR upward from underneath the panel!
      const pullVec = pinchPos.sub(holePos.add(new vec3(0, 5.0, 0)))
      const pullDist = pullVec.length

      // Elastic pull resistance until clear of the under-panel hole
      const clampedVec = pullDist > 0.01 ? pullVec.normalize().uniformScale(Math.min(pullDist, this.PULL_OUT_DISTANCE)) : vec3.zero()
      const targetPos = holePos.add(new vec3(0, 0.5, 0)).add(clampedVec.uniformScale(0.75))
      worm.setWorldPosition(vec3.lerp(worm.getWorldPosition(), targetPos, Math.min(1.0, dt * 18.0)))

      if (pullDist >= this.PULL_OUT_DISTANCE) {
        worm.holeIndex = -1
        worm.state = WormState.HELD_ONE_HAND
        worm.triggerBounce(4.8)

        // Schedule the next single worm to appear underneath the panel
        this.underHoleRespawnTimer = this.UNDER_HOLE_RESPAWN_DELAY

        if (this.audioManager) {
          this.audioManager.playAt("wormPull", holePos, 0.9)
        }
        if (this.popEffects) {
          this.popEffects.spawnPopBurst(holePos.add(new vec3(0, 5.0, 0)), worm.palette.body, 8, 0.75)
        }
        if (this.scoreUI) {
          this.scoreUI.setHint("Place on matching color in tower")
        }
      }
      return
    }

    if (worm.state === WormState.HELD_ONE_HAND) {
      const prevPos = worm.getWorldPosition()
      const desired = pinchPos.add(new vec3(0, -5.5 * worm.baseScale, 0))
      const nextPos = vec3.lerp(prevPos, desired, Math.min(1.0, dt * 20.0))
      worm.velocity = nextPos.sub(prevPos).uniformScale(1.0 / Math.max(0.008, dt))
      worm.lastWorldPos = nextPos
      worm.setWorldPosition(nextPos)
    }
  }

  private updateTwoHandStretch(worm: WormCreature, leftPos: vec3, rightPos: vec3, dt: number): void {
    const midPos = leftPos.add(rightPos).uniformScale(0.5)
    const handDist = leftPos.distance(rightPos)
    const extraDist = Math.max(0, handDist - worm.twoHandInitialDist)
    const progress = Math.min(1.0, extraDist / this.SPLIT_EXTRA_DISTANCE)

    worm.stretchAmount = progress * 1.1
    worm.setWorldPosition(midPos.add(new vec3(0, -4.5, 0)))

    const axis = rightPos.sub(leftPos)
    if (axis.length > 0.5) {
      const dir = axis.normalize()
      const alignRot = quat.rotationFromTo(vec3.up(), dir)
      worm.setWorldRotation(alignRot)
    }

    if (progress > 0.45 && worm.stretchTickCooldown <= 0 && this.audioManager) {
      worm.stretchTickCooldown = 0.25
      this.audioManager.playAt("wormStretch", midPos, 0.6)
    }

    if (extraDist >= this.SPLIT_EXTRA_DISTANCE || handDist >= this.SPLIT_MIN_TOTAL_DISTANCE) {
      this.performTwoHandSplit(worm, leftPos, rightPos)
    }
  }

  private performTwoHandSplit(bigWorm: WormCreature, leftPos: vec3, rightPos: vec3): void {
    if (!this.playfieldRoot) {
      return
    }
    const splitCenter = leftPos.add(rightPos).uniformScale(0.5)
    const palette = bigWorm.palette

    if (this.audioManager) {
      this.audioManager.playAt("wormSplit", splitCenter, 1.0)
    }
    if (this.popEffects) {
      this.popEffects.spawnPopBurst(splitCenter, palette.body, 16, 1.25)
    }

    const idx = this.worms.indexOf(bigWorm)
    if (idx >= 0) {
      this.worms.splice(idx, 1)
    }
    bigWorm.destroy()

    const leftMini = new WormCreature(this.nextWormId++, this.playfieldRoot, this.basePBRMaterial, palette, true, -1)
    leftMini.state = WormState.HELD_ONE_HAND
    leftMini.primaryHand = "left"
    leftMini.setWorldPosition(leftPos.add(new vec3(0, -3.5, 0)))
    leftMini.triggerBounce(5.2)
    this.bindInteractableFallback(leftMini)

    const rightMini = new WormCreature(this.nextWormId++, this.playfieldRoot, this.basePBRMaterial, palette, true, -1)
    rightMini.state = WormState.HELD_ONE_HAND
    rightMini.primaryHand = "right"
    rightMini.setWorldPosition(rightPos.add(new vec3(0, -3.5, 0)))
    rightMini.triggerBounce(5.2)
    this.bindInteractableFallback(rightMini)

    this.worms.push(leftMini)
    this.worms.push(rightMini)
    this.leftHeldWorm = leftMini
    this.rightHeldWorm = rightMini

    this.splitCount++
    if (this.scoreUI) {
      this.scoreUI.addScore(50, this.targetZone ? this.targetZone.getTowerCount() : 0, this.splitCount)
      this.scoreUI.setHint("POP! Place both minis into the glowing mini ghosts!")
    }

    print(`[WormGameManager] Split big ${palette.name} worm into two mini-worms! Total splits: ${this.splitCount}`)
  }

  private updateInteractorHeld(dt: number): void {
    if (!this.interactorHeldWorm || !this.interactorHeldObj) {
      return
    }
    const interactor = this.interactorHeldObj
    let targetPoint: vec3 | null = null
    if (interactor.startPoint && interactor.direction) {
      const dir = interactor.direction.normalize()
      targetPoint = interactor.startPoint.add(dir.uniformScale(this.interactorGrabDist))
    } else if (interactor.endPoint) {
      targetPoint = interactor.endPoint
    }
    if (targetPoint) {
      this.updateSingleHandHold(this.interactorHeldWorm, targetPoint, dt)
    }
  }

  private releaseWorm(worm: WormCreature): void {
    if (worm.state === WormState.PULLING && worm.holeIndex === 0) {
      worm.state = WormState.IN_HOLE
      worm.primaryHand = null
      worm.triggerBounce(-3.0)
      return
    }

    if (this.targetZone && this.targetZone.isPointInsideDropZone(worm.getCenterWorldPosition())) {
      const placed = this.placeWormInTower(worm)
      if (placed) {
        return
      }
    }

    worm.state = WormState.FREE_PHYSICS
    worm.primaryHand = null
    worm.secondaryHand = null
    const speed = worm.velocity.length
    if (speed > 120.0) {
      worm.velocity = worm.velocity.normalize().uniformScale(120.0)
    }
    worm.triggerBounce(-2.2)
  }

  private placeWormInTower(worm: WormCreature): boolean {
    if (!this.targetZone) {
      return false
    }
    const result = this.targetZone.stackWorm(worm)
    if (!result.accepted) {
      worm.velocity = new vec3(-18.0, 30.0, 10.0)
      worm.triggerBounce(-2.8)
      return false
    }

    const towerCount = this.targetZone.getTowerCount()
    const totalSlots = this.targetZone.getTotalBlueprintSlots()

    if (this.scoreUI) {
      this.scoreUI.addScore(result.points, towerCount, this.splitCount)
      if (result.isComplete) {
        this.scoreUI.setHint("Tower complete!")
      } else {
        this.scoreUI.setHint(`${totalSlots - towerCount} left`)
      }
    }
    return true
  }
}
