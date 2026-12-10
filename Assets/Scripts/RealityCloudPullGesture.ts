import {IK} from "InteractionKit.lspkg/IK"
import TrackedHand, {PalmState} from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import {InteractionModeManager} from "./InteractionModeManager"

enum PullState {
  Idle = 0,
  Aiming = 1,
  Grabbing = 2,
  Extracted = 3,
  Released = 4
}

@component
export class RealityCloudPullGesture extends BaseScriptComponent {
  @input
  @hint("Main scene camera")
  camera!: Camera

  @input
  @hint("Optional InteractionModeManager so the cloud pauses while the hand menu is open")
  modeManager!: InteractionModeManager

  @input
  @hint("Root SceneObject of the 2D semi-transparent cloud")
  cloudRoot!: SceneObject

  @input
  @hint("RenderMeshVisual displaying the crisp 2D cloud outline texture")
  cloudOutlineVisual!: RenderMeshVisual

  @input
  @hint("RenderMeshVisual displaying the inner rotating vortex ring")
  vortexRingVisual!: RenderMeshVisual

  @input
  @hint("SceneObject of the glowing energy tether beam between hand and cloud")
  tetherRoot!: SceneObject

  @input
  @hint("RenderMeshVisual of the energy tether beam")
  tetherVisual!: RenderMeshVisual

  @input
  @hint("SceneObject of the reality rift ring left at the grab anchor point")
  riftRingRoot!: SceneObject

  @input
  @hint("RenderMeshVisual of the reality rift ring")
  riftRingVisual!: RenderMeshVisual

  @input
  @hint("SceneObject of the radial spark burst played when extracted from reality")
  burstRoot!: SceneObject

  @input
  @hint("RenderMeshVisual of the radial spark burst")
  burstVisual!: RenderMeshVisual

  @input
  @hint("Optional AudioComponent for grab lock-in sound")
  grabAudio!: AudioComponent

  @input
  @hint("Optional AudioComponent for extraction pop sound")
  extractAudio!: AudioComponent

  @input
  @hint("Distance in cm in front of the aiming hand where the 2D cloud appears")
  aimDistanceCm: number = 42.0

  @input
  @hint("Base size (cm) of the 2D cloud while aiming")
  cloudBaseSizeCm: number = 12.0

  @input
  @hint("How far (cm) you must pull your fist back to rip the cloud out of reality")
  pullExtractDistanceCm: number = 14.0

  @input
  @hint("Semi-transparent opacity of the 2D cloud while aiming (so you see reality behind it)")
  aimCloudOpacity: number = 0.68

  private leftHand: TrackedHand | null = null
  private rightHand: TrackedHand | null = null

  private cloudMat: Material | null = null
  private vortexMat: Material | null = null
  private tetherMat: Material | null = null
  private riftMat: Material | null = null
  private burstMat: Material | null = null

  private state: PullState = PullState.Idle
  private activeHandSide: "right" | "left" = "right"

  private smoothedCloudPos: vec3 = vec3.zero()
  private hasCloudPos: boolean = false

  private anchorWorldPos: vec3 = vec3.zero()
  private grabStartHandPos: vec3 = vec3.zero()
  private currentTension: number = 0

  private vortexAngleRad: number = 0
  private pulseTime: number = 0

  private burstActive: boolean = false
  private burstElapsed: number = 0
  private readonly burstDuration: number = 0.42

  private riftFadeActive: boolean = false
  private riftFadeElapsed: number = 0
  private readonly riftFadeDuration: number = 0.55

  private releaseElapsed: number = 0
  private readonly releaseDuration: number = 2.0
  private releaseOriginPos: vec3 = vec3.zero()

  private isFistLatched: boolean = false

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private onStart(): void {
    const handInputData = IK.HandInputData
    this.leftHand = handInputData.getHand("left")
    this.rightHand = handInputData.getHand("right")

    this.cloudMat = this.cloneMaterial(this.cloudOutlineVisual)
    this.vortexMat = this.cloneMaterial(this.vortexRingVisual)
    this.tetherMat = this.cloneMaterial(this.tetherVisual)
    this.riftMat = this.cloneMaterial(this.riftRingVisual)
    this.burstMat = this.cloneMaterial(this.burstVisual)

    this.hideAllVisuals()
    print("[RealityCloudPullGesture] Ready (Aim open hand -> 2D cloud appears -> Close fist & pull out of reality)")
  }

  private cloneMaterial(rmv: RenderMeshVisual | null): Material | null {
    if (rmv && rmv.mainMaterial) {
      const m = rmv.mainMaterial.clone()
      rmv.mainMaterial = m
      return m
    }
    return null
  }

  public onInteractionDeactivated(): void {
    this.resetToIdle()
  }

  public onInteractionPaused(): void {
    this.resetToIdle()
  }

  private resetToIdle(): void {
    this.state = PullState.Idle
    this.hasCloudPos = false
    this.currentTension = 0
    this.isFistLatched = false
    this.burstActive = false
    this.riftFadeActive = false
    this.hideAllVisuals()
  }

  private hideAllVisuals(): void {
    if (this.cloudRoot) this.cloudRoot.enabled = false
    if (this.tetherRoot) this.tetherRoot.enabled = false
    if (this.riftRingRoot) this.riftRingRoot.enabled = false
    if (this.burstRoot) this.burstRoot.enabled = false
  }

  private onUpdate(): void {
    const dt = getDeltaTime()
    this.pulseTime += dt

    this.updateBurstEffect(dt)
    this.updateRiftFade(dt)

    if (!this.camera) {
      return
    }

    if (this.modeManager && this.modeManager.isMenuOpen()) {
      if (this.state !== PullState.Idle) {
        this.resetToIdle()
      }
      return
    }

    if (this.state === PullState.Released) {
      this.updateReleasedState(dt)
      return
    }

    const hand = this.pickActiveHand()
    if (!hand || !hand.isTracked()) {
      if (this.state !== PullState.Idle) {
        this.resetToIdle()
      }
      return
    }

    const fist = this.detectFist(hand)
    const handPos = hand.getPalmCenter() || hand.wrist.position

    switch (this.state) {
      case PullState.Idle:
        if (!fist && this.isHandAiming(hand)) {
          this.enterAiming(hand)
        }
        break

      case PullState.Aiming:
        if (fist) {
          this.enterGrabbing(handPos)
        } else if (!this.isHandAiming(hand)) {
          this.resetToIdle()
        } else {
          this.updateAiming(hand, dt)
        }
        break

      case PullState.Grabbing:
        if (!fist) {
          // Released before fully pulling out -> return to aiming
          this.currentTension = 0
          if (this.riftRingRoot) this.riftRingRoot.enabled = false
          this.state = PullState.Aiming
        } else {
          this.updateGrabbing(handPos, dt)
        }
        break

      case PullState.Extracted:
        if (!fist) {
          this.enterReleased(handPos)
        } else {
          this.updateExtracted(handPos, dt)
        }
        break
    }
  }

  private pickActiveHand(): TrackedHand | null {
    // Prefer right hand so left hand stays free for the palm mode menu
    if (this.state === PullState.Grabbing || this.state === PullState.Extracted) {
      return this.activeHandSide === "right" ? this.rightHand : this.leftHand
    }
    if (this.rightHand && this.rightHand.isTracked()) {
      this.activeHandSide = "right"
      return this.rightHand
    }
    if (this.leftHand && this.leftHand.isTracked() && !this.leftHand.isFacingCamera()) {
      this.activeHandSide = "left"
      return this.leftHand
    }
    return null
  }

  private isHandAiming(hand: TrackedHand): boolean {
    if (!hand.isTracked()) {
      return false
    }
    // Avoid triggering when palm is facing the user's own eyes
    if (hand.isFacingCamera()) {
      return false
    }
    return hand.isInTargetingPose() || !hand.isFacingCamera()
  }

  /**
   * Robust fist detection with hysteresis: checks InteractionKit's PalmState.Closed
   * as well as normalized fingertip-to-palm curl on middle, ring, pinky, and index fingers.
   */
  private detectFist(hand: TrackedHand): boolean {
    if (!hand.isTracked()) {
      this.isFistLatched = false
      return false
    }

    const palm = hand.getPalmCenter() || hand.wrist.position
    const palmScale = Math.max(4.5, hand.wrist.position.distance(hand.middleKnuckle.position))

    const dIndex = hand.indexTip.position.distance(palm) / palmScale
    const dMiddle = hand.middleTip.position.distance(palm) / palmScale
    const dRing = hand.ringTip.position.distance(palm) / palmScale
    const dPinky = hand.pinkyTip.position.distance(palm) / palmScale

    const enterThreshold = 0.92
    const exitThreshold = 1.16
    const thresh = this.isFistLatched ? exitThreshold : enterThreshold

    let curledCount = 0
    if (dIndex < thresh) curledCount++
    if (dMiddle < thresh) curledCount++
    if (dRing < thresh) curledCount++
    if (dPinky < thresh) curledCount++

    // Require middle & ring curled so an ordinary index-thumb pinch is NOT mistaken for a fist
    const coreFingersCurled = dMiddle < thresh && dRing < thresh
    const palmClosed = hand.palmState === PalmState.Closed

    const isFist = (curledCount >= 3 && coreFingersCurled) || (palmClosed && dMiddle < thresh + 0.15)
    this.isFistLatched = isFist
    return isFist
  }

  private computeAimPosition(hand: TrackedHand): vec3 {
    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const palmPos = hand.getPalmCenter() || hand.wrist.position

    let aimDir: vec3
    const td = hand.targetingData
    if (td && td.targetingDirectionInWorld.lengthSquared > 0.001) {
      aimDir = td.targetingDirectionInWorld.normalize()
    } else {
      // Natural eye-through-hand projection ray
      const eyeToHand = palmPos.sub(camPos)
      aimDir = eyeToHand.lengthSquared > 0.001 ? eyeToHand.normalize() : camTr.back.normalize()
    }

    return palmPos.add(aimDir.uniformScale(this.aimDistanceCm))
  }

  private enterAiming(hand: TrackedHand): void {
    this.state = PullState.Aiming
    this.currentTension = 0
    const targetPos = this.computeAimPosition(hand)
    this.smoothedCloudPos = targetPos
    this.hasCloudPos = true

    if (this.cloudRoot) this.cloudRoot.enabled = true
    if (this.tetherRoot) this.tetherRoot.enabled = true
    if (this.riftRingRoot) this.riftRingRoot.enabled = false
  }

  private updateAiming(hand: TrackedHand, dt: number): void {
    const targetPos = this.computeAimPosition(hand)
    const alpha = Math.min(1.0, dt * 10.0)
    this.smoothedCloudPos = this.hasCloudPos ? vec3.lerp(this.smoothedCloudPos, targetPos, alpha) : targetPos
    this.hasCloudPos = true

    const breath = 1.0 + Math.sin(this.pulseTime * 2.8) * 0.035
    const size = this.cloudBaseSizeCm * breath

    this.vortexAngleRad += dt * 0.65
    this.applyCloudTransform(this.smoothedCloudPos, size, size)

    // Semi-transparent crisp cyan cloud so user clearly sees reality behind it
    if (this.cloudMat) {
      this.cloudMat.mainPass.baseColor = new vec4(0.55, 0.95, 1.0, this.aimCloudOpacity)
    }
    if (this.vortexMat) {
      this.vortexMat.mainPass.baseColor = new vec4(0.45, 0.88, 1.0, this.aimCloudOpacity * 0.72)
    }

    const handOrigin = hand.getPalmCenter() || hand.wrist.position
    this.updateTether(handOrigin, this.smoothedCloudPos, 0.32, new vec4(0.55, 0.94, 1.0, 0.42))
  }

  private enterGrabbing(handPos: vec3): void {
    this.state = PullState.Grabbing
    this.anchorWorldPos = this.smoothedCloudPos
    this.grabStartHandPos = handPos
    this.currentTension = 0
    this.riftFadeActive = false

    if (this.riftRingRoot) {
      this.riftRingRoot.enabled = true
      this.placeBillboard(this.riftRingRoot, this.anchorWorldPos, this.cloudBaseSizeCm * 0.55)
    }
    if (this.riftMat) {
      this.riftMat.mainPass.baseColor = new vec4(0.42, 0.88, 1.0, 0.65)
    }
    if (this.grabAudio) {
      this.grabAudio.play(1)
    }
    print("[RealityCloudPullGesture] Grabbed cloud with fist — pull back to extract from reality!")
  }

  private updateGrabbing(handPos: vec3, dt: number): void {
    const camPos = this.camera.getSceneObject().getTransform().getWorldPosition()
    const pullVec = handPos.sub(this.grabStartHandPos)
    const toCamDir = camPos.sub(this.anchorWorldPos).normalize()

    const pullTowardUser = Math.max(0, pullVec.dot(toCamDir))
    const effectivePull = Math.max(pullTowardUser, pullVec.length * 0.75)
    this.currentTension = Math.max(0, Math.min(1.0, effectivePull / Math.max(4.0, this.pullExtractDistanceCm)))

    // Cloud stretches from reality anchor toward the pulling fist with subtle energy tremor
    const jitterAmp = this.currentTension * this.currentTension * 0.65
    const jitter = new vec3(
      Math.sin(this.pulseTime * 47.0) * jitterAmp,
      Math.cos(this.pulseTime * 53.0) * jitterAmp,
      0
    )

    const pullFollow = 0.28 + 0.42 * this.currentTension
    const stretchedPos = this.anchorWorldPos.add(pullVec.uniformScale(pullFollow)).add(jitter)
    this.smoothedCloudPos = stretchedPos

    const width = this.cloudBaseSizeCm * (1.0 + 0.24 * this.currentTension)
    const height = this.cloudBaseSizeCm * (1.0 + 0.14 * this.currentTension)

    this.vortexAngleRad += dt * (1.2 + 5.5 * this.currentTension)
    this.applyCloudTransform(this.smoothedCloudPos, width, height)

    // Color intensifies from cyan to luminous violet-white as tension rises
    const t = this.currentTension
    if (this.cloudMat) {
      this.cloudMat.mainPass.baseColor = new vec4(
        0.55 + 0.35 * t,
        0.95 - 0.22 * t,
        1.0,
        this.aimCloudOpacity + 0.24 * t
      )
    }
    if (this.vortexMat) {
      this.vortexMat.mainPass.baseColor = new vec4(
        0.55 + 0.45 * t,
        0.75 + 0.15 * t,
        1.0,
        0.65 + 0.3 * t
      )
    }

    // Reality rift ring widens slightly as you rip the cloud out
    if (this.riftRingRoot && this.riftRingRoot.enabled) {
      const riftSize = this.cloudBaseSizeCm * (0.55 + 0.45 * t)
      this.placeBillboard(this.riftRingRoot, this.anchorWorldPos, riftSize)
    }
    if (this.riftMat) {
      this.riftMat.mainPass.baseColor = new vec4(0.55 + 0.3 * t, 0.72, 1.0, 0.55 + 0.35 * t)
    }

    // Bright taut energy tether between fist and grabbed cloud
    const beamThickness = 0.45 + 0.55 * t
    this.updateTether(handPos, this.smoothedCloudPos, beamThickness, new vec4(0.85, 0.95, 1.0, 0.65 + 0.3 * t))

    if (this.currentTension >= 1.0) {
      this.enterExtracted(handPos)
    }
  }

  private enterExtracted(handPos: vec3): void {
    this.state = PullState.Extracted
    this.triggerBurst(this.smoothedCloudPos)

    // Let the origin rift ring fade out smoothly
    this.riftFadeActive = true
    this.riftFadeElapsed = 0

    if (this.extractAudio) {
      this.extractAudio.play(1)
    }
    print("[RealityCloudPullGesture] Extracted cloud from reality! Move with fist or open hand to release.")
  }

  private updateExtracted(handPos: vec3, dt: number): void {
    const camTr = this.camera.getSceneObject().getTransform()
    const camForward = camTr.back.normalize()
    const camUp = camTr.up.normalize()

    // Extracted cloud hovers right in front of / above the closed fist and moves freely with it
    const targetPos = handPos.add(camForward.uniformScale(14.0)).add(camUp.uniformScale(4.5))
    this.smoothedCloudPos = vec3.lerp(this.smoothedCloudPos, targetPos, Math.min(1.0, dt * 14.0))

    const pulse = 1.0 + Math.sin(this.pulseTime * 5.0) * 0.05
    const size = this.cloudBaseSizeCm * 0.86 * pulse

    this.vortexAngleRad += dt * 3.8
    this.applyCloudTransform(this.smoothedCloudPos, size, size)

    // Warm radiant gold-cyan glow once pulled out of reality
    if (this.cloudMat) {
      this.cloudMat.mainPass.baseColor = new vec4(0.92, 0.96, 1.0, 0.92)
    }
    if (this.vortexMat) {
      this.vortexMat.mainPass.baseColor = new vec4(1.0, 0.86, 0.48, 0.92)
    }

    this.updateTether(handPos, this.smoothedCloudPos, 0.5, new vec4(1.0, 0.92, 0.65, 0.78))
  }

  private enterReleased(handPos: vec3): void {
    this.state = PullState.Released
    this.releaseElapsed = 0
    this.releaseOriginPos = this.smoothedCloudPos
    if (this.tetherRoot) {
      this.tetherRoot.enabled = false
    }
    print("[RealityCloudPullGesture] Released extracted cloud")
  }

  private updateReleasedState(dt: number): void {
    this.releaseElapsed += dt
    const t = Math.min(1.0, this.releaseElapsed / this.releaseDuration)

    // Gently floats upward and dissolves
    const floatPos = this.releaseOriginPos.add(new vec3(0, t * 8.0, 0))
    const scaleFade = t < 0.7 ? 1.0 : 1.0 - ((t - 0.7) / 0.3) * 0.45
    const alphaFade = t < 0.6 ? 1.0 : 1.0 - (t - 0.6) / 0.4
    const size = this.cloudBaseSizeCm * 0.86 * scaleFade

    this.vortexAngleRad += dt * 2.2
    this.applyCloudTransform(floatPos, size, size)

    if (this.cloudMat) {
      this.cloudMat.mainPass.baseColor = new vec4(0.92, 0.96, 1.0, 0.9 * alphaFade)
    }
    if (this.vortexMat) {
      this.vortexMat.mainPass.baseColor = new vec4(1.0, 0.86, 0.48, 0.9 * alphaFade)
    }

    if (t >= 1.0) {
      this.resetToIdle()
    }
  }

  private applyCloudTransform(worldPos: vec3, widthCm: number, heightCm: number): void {
    if (!this.cloudRoot) {
      return
    }
    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camUp = camTr.up.normalize()
    const toCam = camPos.sub(worldPos).normalize()
    const rot = quat.lookAt(toCam, camUp)

    const rootTr = this.cloudRoot.getTransform()
    rootTr.setWorldPosition(worldPos)
    rootTr.setWorldRotation(rot)
    rootTr.setLocalScale(new vec3(widthCm, heightCm, 1.0))

    if (this.vortexRingVisual) {
      const vTr = this.vortexRingVisual.getSceneObject().getTransform()
      // PlaneMeshPreset lies in XZ, rotated +90 deg on X to face camera; spin around local Y (which maps to Z after +90 X)
      vTr.setLocalRotation(
        quat.fromEulerAngles(Math.PI * 0.5, 0, 0).multiply(quat.fromEulerAngles(0, this.vortexAngleRad, 0))
      )
    }
  }

  private placeBillboard(obj: SceneObject, worldPos: vec3, sizeCm: number): void {
    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camUp = camTr.up.normalize()
    const toCam = camPos.sub(worldPos).normalize()
    const tr = obj.getTransform()
    tr.setWorldPosition(worldPos)
    tr.setWorldRotation(quat.lookAt(toCam, camUp))
    tr.setLocalScale(new vec3(sizeCm, sizeCm, 1.0))
  }

  private updateTether(startPos: vec3, endPos: vec3, thicknessCm: number, color: vec4): void {
    if (!this.tetherRoot || !this.tetherRoot.enabled) {
      return
    }
    const delta = endPos.sub(startPos)
    const length = delta.length
    if (length < 1.0) {
      this.tetherRoot.enabled = false
      return
    }

    const mid = startPos.add(endPos).uniformScale(0.5)
    const camPos = this.camera.getSceneObject().getTransform().getWorldPosition()
    const toCam = camPos.sub(mid).normalize()
    const beamUp = delta.normalize()
    let beamRight = beamUp.cross(toCam)
    if (beamRight.lengthSquared < 0.0001) {
      beamRight = vec3.right()
    } else {
      beamRight = beamRight.normalize()
    }
    const beamForward = beamRight.cross(beamUp).normalize()

    const tr = this.tetherRoot.getTransform()
    tr.setWorldPosition(mid)
    tr.setWorldRotation(quat.lookAt(beamForward, beamUp))
    tr.setLocalScale(new vec3(thicknessCm, length, 1.0))

    if (this.tetherMat) {
      this.tetherMat.mainPass.baseColor = color
    }
  }

  private triggerBurst(worldPos: vec3): void {
    if (!this.burstRoot) {
      return
    }
    this.burstActive = true
    this.burstElapsed = 0
    this.burstRoot.enabled = true
    this.placeBillboard(this.burstRoot, worldPos, this.cloudBaseSizeCm * 0.5)
  }

  private updateBurstEffect(dt: number): void {
    if (!this.burstActive || !this.burstRoot) {
      return
    }
    this.burstElapsed += dt
    const t = Math.min(1.0, this.burstElapsed / this.burstDuration)
    const easeOut = 1.0 - Math.pow(1.0 - t, 3)
    const size = this.cloudBaseSizeCm * (0.55 + 1.85 * easeOut)
    const pos = this.burstRoot.getTransform().getWorldPosition()
    this.placeBillboard(this.burstRoot, pos, size)

    if (this.burstMat) {
      this.burstMat.mainPass.baseColor = new vec4(1.0, 0.96, 0.82, (1.0 - t) * 0.95)
    }

    if (t >= 1.0) {
      this.burstActive = false
      this.burstRoot.enabled = false
    }
  }

  private updateRiftFade(dt: number): void {
    if (!this.riftFadeActive || !this.riftRingRoot) {
      return
    }
    this.riftFadeElapsed += dt
    const t = Math.min(1.0, this.riftFadeElapsed / this.riftFadeDuration)
    const size = this.cloudBaseSizeCm * (1.0 - 0.5 * t)
    this.placeBillboard(this.riftRingRoot, this.anchorWorldPos, size)

    if (this.riftMat) {
      this.riftMat.mainPass.baseColor = new vec4(0.65, 0.82, 1.0, (1.0 - t) * 0.85)
    }

    if (t >= 1.0) {
      this.riftFadeActive = false
      this.riftRingRoot.enabled = false
    }
  }
}
