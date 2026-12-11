import {SurfaceStandController} from "./SurfaceStandController"
import {MeshGenerator} from "./MeshGenerator"
import {Creature} from "../Fight/Scripts/Creature"
import {FightManager} from "../Fight/Scripts/FightManager"
import {TwoPinchPhotoGesture} from "./TwoPinchPhotoGesture"
import {WorldCard} from "./Inventory/WorldCard"
import {InventoryHandFollow} from "./Inventory/InventoryHandFollow"
import {PulledItem, InventoryPanel} from "./Inventory/InventoryPanel"
import {RetroUI, RETRO, RetroButtonVisual} from "./RetroUI"
import {PhotoTutorial} from "./PhotoTutorial"
import {GenProgressSprite} from "../YegorFX/GenPreview/GenProgressSprite"

/** Yegor's progress-hologram material, also used on the creature's cut-out cards while a model generates */
const GEN_HOLO_MAT = requireAsset("../YegorFX/GenPreview/GenHolo.mat") as Material

/**
 * Ties the pieces together:
 *  - the player creature stands on Arman's stand (in place of the skeleton),
 *  - each photo that lands in a slot is turned into a mesh (MeshGenerator) and put on that slot's bones,
 *    deleting a slot takes them off again,
 *  - once every slot has its mesh, the Fight button shows; pinching it takes the creature off the stand,
 *    the slots shrink away one by one, the base shrinks to nothing, the creature walks out to the rival
 *    and the fight starts (FightManager).
 *  - an item pulled out of the inventory panel flies into the next empty slot and brings its saved 3D model
 *    (no new scan); with every slot full it stays in the world and the slots-full notice shows.
 */
@component
export class GameFlow extends BaseScriptComponent {
  @input
  stand: SurfaceStandController

  @input
  generator: MeshGenerator

  @input
  player: Creature

  @input
  fight: FightManager

  @input
  @hint("Which way the creature faces on the stand, in degrees around up (0 = towards you, 90 = to your right as you face the stand)")
  facingDeg: number = -90

  @input
  @allowUndefined
  @hint("Optional text above the stand for progress ('Making a mesh...')")
  statusText: Text

  @input
  @hint("Gap between the top of the skeleton and the progress text above the stand (cm)")
  statusGapCm: number = 14

  @input
  @hint("Editor testing: take this many demo captures automatically once the stand is up (costs Replicate credit!), 0 = off")
  testScans: number = 0

  @input
  @hint("Editor testing: delete slot 1 this many seconds after its test capture (checks the scan is cancelled), 0 = off")
  testCancelAfter: number = 0

  @input
  @allowUndefined
  @hint("Unlit, two-sided, alpha-blended material with baseTex: the cut-out is shown on crossed planes with it until the 3D mesh arrives (empty = no stand-in)")
  cutoutMaterial: Material

  @input
  @hint("Editor testing: press Fight automatically once all slots have meshes")
  testAutoFight: boolean = false

  @input
  @allowUndefined
  @hint("Editor testing: the gesture that takes the demo captures")
  testCapture: TwoPinchPhotoGesture

  @input
  @hint("Show 3 demo models on the slots and creature when the stand rises, then pop them off one by one")
  introDemoEnabled: boolean = true

  @input
  @hint("Seconds after the stand finishes rising before the roar clip starts")
  introHoldSec: number = 0.4

  @input
  @hint("Playback speed specifically during the skyward roar window (2.65s-3.45s of the intro clip)")
  introRoarSlowSpeed: number = 0.35

  @input
  @hint("Seconds into the intro clip to start from (skips the 0-2.25s pre-roar wind-up)")
  introRoarStartClipTime: number = 2.25

  @input
  @hint("Intro clip time (sec) where the skyward roar slowdown begins")
  introRoarSlowStartSec: number = 2.65

  @input
  @hint("Intro clip time (sec) where the skyward roar slowdown ends")
  introRoarSlowEndSec: number = 3.45

  @input
  @allowUndefined
  @hint("Optional 3 demo meshes for the intro (leave empty to borrow from the rival creature)")
  introDemoMeshes: RenderMesh[]

  @input
  @allowUndefined
  @hint("Matching materials for Intro Demo Meshes")
  introDemoMaterials: Material[]

  @input
  @hint("Yegor's progress hologram over a slot while its 3D model is generating; pops into 3D as the model lands")
  genSprites: boolean = true

  @input
  @showIf("genSprites")
  genSpriteHeightCm: number = 14

  @input
  @showIf("genSprites")
  @hint("Hologram base height above the slot (cm)")
  genSpriteLiftCm: number = 2

  @input
  @showIf("genSprites")
  @hint("Roughly how long a scan takes, for the progress estimate (Comfy gives no real progress)")
  genExpectedSeconds: number = 20

  private slotCount = 3
  private ready: boolean[] = [false, false, false]
  /** bumps whenever a slot is cleared, so a mesh that arrives late for an old photo is dropped */
  private ticket: number[] = [0, 0, 0]
  /** each slot's cut-out image (scan or inventory), handed to the fight for the kicked-out objects */
  private slotCutouts: (Texture | null)[] = [null, null, null]
  /** Yegor's progress hologram over each slot while its model is on the way */
  private gens: (GenProgressSprite | null)[] = [null, null, null]
  private genStart: number[] = [0, 0, 0]
  private genExpect: number[] = [20, 20, 20]
  private genFinishing: boolean[] = [false, false, false]
  /** inventory items on their way into a slot: make() loads their GLB instead of scanning */
  private pulled: (PulledItem | null)[] = [null, null, null]
  private busy = 0
  private mounted = false
  private handedOver = false
  private introPlayed = false
  private introActive = false
  private introTicket = 0
  private introDemoSlots: boolean[] = [false, false, false]
  private introRoarDriving = false
  private introRoarPopTimes: number[] = [2.76, 3.0, 3.24]

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.start())
  }

  private start() {
    this.stand.onStandEmerging.push(() => this.mount())
    this.stand.onStandReady.push(() => this.onStandReady())
    this.stand.onStandReset.push(() => this.cancelIntroDemo())
    if (this.stand.photoCaptureController) {
      this.stand.photoCaptureController.setSilentCaptureBlocker(
        "intro",
        () => this.introActive || this.introRoarDriving
      )
    }
    this.stand.onSlotFilled.push((i, tex, crop) => this.make(i, tex, crop))
    this.stand.onSlotCleared.push((i) => this.clear(i))
    WorldCard.onReleased = (card) => this.pullIntoSlot(card)
    if (this.generator) {
      InventoryPanel.prefetchModels = (urls) => this.generator.prefetchGlbs(urls)
      InventoryPanel.cachedModel = (url) => {
        const p = this.generator.cachedGlb(url)
        return p && p.length ? p[0] : null
      }
    }
    PhotoTutorial.onFinished = () => {
      this.tutorialDone = true
      this.updateButton()
    }
    this.createEvent("UpdateEvent").bind(() => {
      this.pulseCards()
      this.tickGens()
      this.updateIntroRoar()
      this.faceStatus()
    })
    this.stand.setFightButtonReady(false)
    this.stand.addFightListener(() => this.toFight())
    this.fight.onFightPressed = () => this.toFight()
    this.fight.onBackPressed = () => this.backToStand()
    // keep the creature hidden until the stand is up
    this.player.getSceneObject().enabled = false
  }

  /** Turn the status text (yaw only) so it faces the viewer as they walk round the stand */
  private faceStatus() {
    if (!this.mounted || !this.statusText || !this.stand.camera) return
    const t = this.statusText.getSceneObject().getTransform()
    const d = this.stand.camera.getTransform().getWorldPosition().sub(t.getWorldPosition())
    d.y = 0
    if (d.length < 1) return
    t.setWorldRotation(quat.lookAt(d.normalize(), vec3.up()))
  }

  /** Stand the creature on the pedestal as it starts emerging */
  private mount() {
    if (this.mounted || this.handedOver) return
    const root = this.stand.getMountRoot()
    if (!root) return
    this.mounted = true
    const o = this.player.getSceneObject()
    o.setParent(root)
    o.enabled = true
    this.player.build()
    this.player.basePos = new vec3(0, this.stand.getPedestalTopY(), 0)
    this.player.yaw = (this.facingDeg * Math.PI) / 180
    // Stand rises with the creature walking calmly; the dramatic roar triggers once up (synced with intro pop-off)
    if (this.introDemoEnabled && !this.introPlayed) {
      this.player.play(this.player.walkClip, true, 1, 0)
    } else {
      this.playThenWalk(this.player.introClip, 0)
    }
    if (this.stand.camera) this.player.lookAtObject = this.stand.camera.getSceneObject()
    if (this.statusText) {
      const so = this.statusText.getSceneObject()
      so.setParent(root)
      // just above the skeleton's head (it's fitted to heightCm), not a fixed 100 cm up
      so.getTransform().setLocalPosition(new vec3(0, this.stand.getPedestalTopY() + this.player.heightCm + this.statusGapCm, 0))
      so.getTransform().setLocalRotation(quat.quatIdentity())
    }
    this.say("")
    if (this.introDemoEnabled && !this.introPlayed) {
      this.populateIntroDemo()
    }
  }

  /** Called once the stand finishes rising out of the portal */
  private onStandReady() {
    if (!this.mounted) this.mount()
    if (this.introActive) {
      this.scheduleIntroDemoPops()
    }
    if (this.testScans > 0 && this.testCapture) {
      const delay = this.introActive ? 6.8 : 0
      if (delay > 0) {
        const t = this.createEvent("DelayedCallbackEvent")
        t.bind(() => this.testScan(this.testScans))
        t.reset(delay)
      } else {
        this.testScan(this.testScans)
      }
    }
    if (this.testScans > 0 && this.testCancelAfter > 0) {
      let done = false
      this.stand.onSlotFilled.push((i) => {
        if (i !== 0 || done) return
        done = true
        const t = this.createEvent("DelayedCallbackEvent")
        t.bind(() => this.stand.clearSlot(0))
        t.reset(this.testCancelAfter)
      })
    }
  }

  private getIntroDemoPairs(): {mesh: RenderMesh; mat: Material}[] {
    const out: {mesh: RenderMesh; mat: Material}[] = []
    const customMeshes = this.introDemoMeshes || []
    const customMats = this.introDemoMaterials || []
    const customCount = Math.min(customMeshes.length, customMats.length)
    for (let i = 0; i < customCount; i++) {
      if (customMeshes[i] && customMats[i]) out.push({mesh: customMeshes[i], mat: customMats[i]})
    }
    if (out.length > 0) return out
    const enemy = this.fight ? this.fight.enemy : null
    if (enemy && enemy.partMeshes && enemy.partMaterials) {
      const n = Math.min(enemy.partMeshes.length, enemy.partMaterials.length)
      for (let i = 0; i < n; i++) {
        if (enemy.partMeshes[i] && enemy.partMaterials[i]) {
          out.push({mesh: enemy.partMeshes[i], mat: enemy.partMaterials[i]})
        }
      }
    }
    return out
  }

  private populateIntroDemo() {
    const pairs = this.getIntroDemoPairs()
    if (pairs.length === 0) return
    this.introPlayed = true
    this.introActive = true
    this.introTicket++
    this.stand.setFollowLocked(true)
    for (let i = 0; i < this.slotCount; i++) {
      const pair = pairs[i % pairs.length]
      this.player.setSlotMesh(i, pair.mesh, pair.mat, false, true, true)
      this.stand.showIntroDemoSlot(i, pair.mesh, pair.mat)
      this.introDemoSlots[i] = true
    }
    print(`[GameFlow] Intro demo populated with ${this.slotCount} models (will strip to skeleton after emergence)`)
  }

  private scheduleIntroDemoPops() {
    const my = this.introTicket
    const startDelay = Math.max(0.05, this.introHoldSec)
    const roarStart = this.createEvent("DelayedCallbackEvent")
    roarStart.bind(() => {
      if (my !== this.introTicket || this.handedOver || !this.introActive) return
      // Start intro clip directly before the crouch/roar (skipping 0-2.25s pre-roar wind-up)
      this.animTicket++
      const len = this.player.play(this.player.introClip, false, 1.0, 0.35, Math.max(0, this.introRoarStartClipTime))
      if (len <= 0) {
        this.cancelIntroDemo()
        this.player.play(this.player.walkClip, true)
        return
      }
      const slowStart = Math.max(0.1, this.introRoarSlowStartSec)
      const slowEnd = Math.max(slowStart + 0.3, this.introRoarSlowEndSec)
      const span = slowEnd - slowStart
      this.introRoarPopTimes = [
        slowStart + span * 0.14,
        slowStart + span * 0.44,
        slowStart + span * 0.74
      ]
      this.introRoarDriving = true
    })
    roarStart.reset(startDelay)
  }

  /** Frame-locked driver for the skyward roar slowdown and synchronized 3-slot strip-off */
  private updateIntroRoar() {
    if (!this.introRoarDriving || this.handedOver) return
    if (this.player.clip !== this.player.introClip) {
      this.cancelIntroDemo()
      return
    }
    const ct = this.player.getActiveClipTime()
    const dur = this.player.getActiveClipDuration()
    if (ct < 0 || dur <= 0) return

    const slowStart = this.introRoarSlowStartSec
    const slowEnd = this.introRoarSlowEndSec
    const slowSpd = Math.max(0.15, Math.min(1.0, this.introRoarSlowSpeed))

    // Smoothly slow down ONLY during the skyward roar window (head looking up), normal speed before & after
    let targetSpeed = 1.0
    const ramp = 0.18
    if (ct >= slowStart - ramp && ct < slowStart) {
      const u = (ct - (slowStart - ramp)) / ramp
      targetSpeed = 1.0 + (slowSpd - 1.0) * (u * u * (3 - 2 * u))
    } else if (ct >= slowStart && ct <= slowEnd) {
      targetSpeed = slowSpd
    } else if (ct > slowEnd && ct <= slowEnd + ramp) {
      const u = (ct - slowEnd) / ramp
      targetSpeed = slowSpd + (0.9 - slowSpd) * (u * u * (3 - 2 * u))
    } else if (ct > slowEnd + ramp) {
      targetSpeed = 0.9
    }
    this.player.setActiveClipSpeed(targetSpeed)

    // Pop each demo slot + strip its creature bones right during the skyward roar
    for (let i = 0; i < this.slotCount; i++) {
      if (this.introDemoSlots[i] && ct >= this.introRoarPopTimes[i]) {
        this.introDemoSlots[i] = false
        this.stand.popIntroDemoSlot(i)
        this.player.setSlotMesh(i, null, null, false, false)
        if (!this.introDemoSlots.some((v) => v)) {
          this.introActive = false
        }
      }
    }

    // Cross-fade smoothly into walking once the head finishes coming down, then unlock stand follow
    const blendStart = Math.max(slowEnd + 0.15, dur - 0.5)
    if (ct >= blendStart) {
      this.introRoarDriving = false
      this.stand.setFollowLocked(false)
      this.player.play(this.player.walkClip, true, 1, 0.65)
    }
  }

  private cancelIntroDemo() {
    this.introRoarDriving = false
    this.stand.setFollowLocked(false)
    if (!this.introActive) return
    this.introTicket++
    this.introActive = false
    this.stand.clearIntroDemoSlots()
    for (let i = 0; i < this.slotCount; i++) {
      if (!this.introDemoSlots[i]) continue
      this.introDemoSlots[i] = false
      this.player.setSlotMesh(i, null, null, false, false)
    }
  }

  /** Play a clip once, then cross-fade smoothly into walking on the spot (if still on the stand) */
  private animTicket = 0
  private wasAll = false
  private playThenWalk(clip: string, startBlendSec?: number, speed = 1) {
    const my = ++this.animTicket
    const len = this.player.play(clip, false, speed, startBlendSec)
    if (len <= 0) {
      this.player.play(this.player.walkClip, true)
      return
    }
    const blendSec = Math.min(0.65, len * 0.35)
    const t = this.createEvent("DelayedCallbackEvent")
    t.bind(() => {
      if (my === this.animTicket && !this.handedOver) {
        this.player.play(this.player.walkClip, true, 1, blendSec)
      }
    })
    t.reset(Math.max(0.05, len - blendSec))
  }

  /** Editor testing: a demo capture now and then until n slots are filled */
  private testScan(left: number) {
    if (left <= 0 || this.handedOver) return
    const t = this.createEvent("DelayedCallbackEvent")
    t.bind(() => {
      print(`[GameFlow] test capture (${left} left)`)
      this.testCapture.triggerPreviewDemoCapture()
      this.testScan(left - 1)
    })
    t.reset(this.testScans - left == 0 ? 1.5 : 7)
  }

  /** An inventory card was let go: fly it into the next empty slot. False = leave it in the world */
  private pullIntoSlot(card: WorldCard): boolean {
    const item = card.item as PulledItem
    if (!item || !item.glbUrl || !this.mounted || this.handedOver) return false
    const i = this.stand.getNextEmptySlotIndex()
    if (i < 0 || this.stand.areAllSlotsOccupied()) {
      this.stand.showSlotsFullNotice()
      return false
    }
    print(`[GameFlow] inventory item "${item.label}" (${item.name}) -> slot ${i + 1}`)
    const tex = card.sceneObject.getChild(0).getComponent("Component.Image") as Image
    const texture = tex ? tex.mainPass.baseTex : null
    this.pulled[i] = item
    // fill now (reserves the slot), the card shrinks into it meanwhile
    this.stand.fillSlot(i, texture, Rect.create(-1, 1, -1, 1))
    card.flyTo(this.stand.getSlotWorldPosition(i), 0.45, () => {})
    return true
  }

  /** An inventory item in slot i: show its cut-out at once, then its saved model (no Comfy job) */
  private async makeFromInventory(i: number, item: PulledItem, tex: Texture | null) {
    // already downloaded (prefetched with the inventory): the real model goes straight on
    const cached = this.generator.cachedGlb(item.glbUrl)
    if (cached && cached.length) {
      ++this.ticket[i]
      this.slotCutouts[i] = tex
      this.cutMats[i] = null
      const mat = cached[0].material.clone()
      this.player.setSlotMesh(i, cached[0].mesh, mat)
      this.stand.hideSlotPhoto(i)
      this.stand.showSlotModel(i, cached[0].mesh, mat)
      this.ready[i] = true
      print(`[GameFlow] slot ${i + 1}: "${item.label}" from the model cache, no wait`)
      this.updateButton()
      return
    }
    const my = ++this.ticket[i]
    this.ready[i] = false
    this.updateButton()
    this.busy++
    this.say("Loading from your inventory...")
    this.slotCutouts[i] = tex
    if (tex) this.startGen(i, tex, 0.45, 2)
    const m = tex ? this.cardMaterial(tex) : null
    if (m) {
      this.cutMats[i] = m
      this.holoCards[i] = this.genSprites && !!GEN_HOLO_MAT
      this.player.setSlotMesh(i, this.card(), m, true)
    }
    try {
      const parts = await this.generator.fromGlbUrl(item.glbUrl, ` slot ${i + 1}`)
      if (my !== this.ticket[i] || this.handedOver) return
      this.finishGen(i, () => {
        if (my !== this.ticket[i] || this.handedOver) return
        this.cutMats[i] = null
        this.player.setSlotMesh(i, parts[0].mesh, parts[0].material)
        this.stand.showSlotModel(i, parts[0].mesh, parts[0].material)
        this.ready[i] = true // only now, so Fight can't be pressed before the model is on
        this.updateButton()
      })
    } catch (e) {
      print(`[GameFlow] slot ${i + 1}: inventory model failed: ${e}`)
      this.stopGen(i)
      if (my === this.ticket[i]) {
        this.stand.setSlotError(i)
        this.say("That one didn't load - delete it and try again")
      }
    } finally {
      this.busy--
      this.updateButton()
    }
  }

  private async make(i: number, tex: Texture | null, crop: Rect) {
    if (i < 0 || i >= this.slotCount || this.handedOver) return
    if (this.introActive) this.cancelIntroDemo()
    const item = this.pulled[i]
    if (item) {
      this.pulled[i] = null
      return this.makeFromInventory(i, item, tex)
    }
    if (!tex) {
      print(`[GameFlow] slot ${i + 1}: no photo to make a mesh from`)
      return
    }
    const my = ++this.ticket[i]
    this.ready[i] = false
    this.updateButton()
    this.busy++
    this.say("Making a mesh...")
    const t0 = getTime()
    try {
      // scans run side by side: Replicate limits how often jobs can be started, not how many run at once
      const parts = await this.generator.generate(tex, crop, ` slot ${i + 1}`, (cut) => {
        // stand-in: the cut-out on crossed planes, until the mesh replaces it on the same bones
        if (my !== this.ticket[i] || this.handedOver) return
        const m = this.cardMaterial(cut)
        if (!m) return
        this.cutMats[i] = m
        this.holoCards[i] = this.genSprites && !!GEN_HOLO_MAT
        this.player.setSlotMesh(i, this.card(), m, true)
        this.slotCutouts[i] = cut
        // the hologram picks up from the time already spent (a Comfy scan takes ~20 s)
        this.startGen(i, cut, 0, this.genExpectedSeconds, t0)
      })
      if (my !== this.ticket[i] || this.handedOver) return // the photo was deleted meanwhile
      // the model lands as the hologram pops into 3D
      this.finishGen(i, () => {
        if (my !== this.ticket[i] || this.handedOver) return
        this.cutMats[i] = null
        this.player.setSlotMesh(i, parts[0].mesh, parts[0].material)
        this.stand.showSlotModel(i, parts[0].mesh, parts[0].material)
        this.ready[i] = true // only now, so Fight can't be pressed before the model is on
        this.updateButton()
      })
    } catch (e) {
      this.stopGen(i)
      if (e === "cancelled") return
      print(`[GameFlow] slot ${i + 1}: mesh failed: ${e}`)
      if (my === this.ticket[i]) {
        this.stand.setSlotError(i)
        this.say("That one didn't work - delete it and try again")
      }
    } finally {
      this.busy--
      this.updateButton()
    }
  }

  /** One unit card, a hair taller than wide so the creature runs its long side along the bone (built once) */
  private cardMesh: RenderMesh = null
  private card(): RenderMesh {
    if (this.cardMesh) return this.cardMesh
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16
    const v: number[] = []
    for (const [u, w] of [[0, 0], [1, 0], [1, 1], [0, 1]]) v.push((u - 0.5) * 0.98, w - 0.5, 0, 0, 0, 1, u, w)
    b.appendVerticesInterleaved(v)
    b.appendIndices([0, 1, 2, 0, 2, 3])
    b.updateMesh()
    this.cardMesh = b.getMesh()
    return this.cardMesh
  }

  /** Cut-out stand-ins breathe in and out a little, so they read as "not done yet" */
  private cutMats: Material[] = []
  private pulseCards() {
    const a = 0.72 + 0.2 * Math.sin(getTime() * 3.5)
    for (let i = 0; i < this.cutMats.length; i++) {
      const m = this.cutMats[i]
      if (!m) continue
      if (!this.holoCards[i]) {
        m.mainPass.baseColor = new vec4(1, 1, 1, a)
        continue
      }
      // hologram cards follow their slot's progress hologram: blue glitch -> colour, flash at the pop
      const g = this.gens[i] as any
      const src: Pass = g && g.holoPass
      if (!src) continue
      const d = m.mainPass as any
      // stays a full hologram on the rig until the real model replaces it (no fade to the plain photo)
      d.holoAmount = 1
      d.colorAmount = 0
      d.glitchAmount = Math.max(0.35, (src as any).glitchAmount)
      d.solidity = Math.min(0.45, (src as any).solidity)
      d.intensity = (src as any).intensity
      d.flash = (src as any).flash
    }
  }

  private holoCards: boolean[] = [false, false, false]

  /** The creature's stand-in card material for a cut-out: Yegor's progress hologram, else the plain cut-out */
  private cardMaterial(tex: Texture): Material | null {
    if (this.genSprites && GEN_HOLO_MAT) {
      const m = GEN_HOLO_MAT.clone()
      const p = m.mainPass as any
      // graph defaults aren't applied at runtime: write every value
      p.baseTex = tex
      p.holoColor = new vec4(0.25, 0.75, 1.0, 1)
      p.lineCount = 60
      p.timeOffset = Math.random() * 100
      p.holoAmount = 1
      p.colorAmount = 0
      p.glitchAmount = 0.6
      p.solidity = 0.3
      p.intensity = 1
      p.flash = 0
      return m
    }
    if (!this.cutoutMaterial) return null
    const m = this.cutoutMaterial.clone()
    m.mainPass.baseTex = tex
    // transparent pixels must not write depth, or they hide the cards behind them (dark blocks)
    m.mainPass.depthWrite = false
    return m
  }

  private clear(i: number) {
    if (i < 0 || i >= this.slotCount || this.handedOver) return
    this.ticket[i]++
    this.generator.cancel(` slot ${i + 1}`) // stop its Comfy job: frees a job place and stops the cost
    this.cutMats[i] = null
    this.ready[i] = false
    this.slotCutouts[i] = null
    this.stopGen(i)
    this.player.setSlotMesh(i, null, null)
    this.updateButton()
  }

  /** Show the progress hologram over slot i (replacing any), its progress estimated from the time since t0 */
  private startGen(i: number, tex: Texture, from: number, expectSec: number, t0: number = getTime()) {
    this.stopGen(i)
    if (!this.genSprites || !tex) return
    const o = global.scene.createSceneObject("GenSprite slot " + (i + 1))
    o.layer = this.getSceneObject().layer
    o.getTransform().setWorldPosition(this.genSpot(i))
    // its inputs are checked when it wakes: create it switched off, fill them in, then switch it on
    o.enabled = false
    const g = o.createComponent(GenProgressSprite.getTypeName()) as GenProgressSprite
    g.texture = tex
    g.simulateProgress = false
    g.startProgress = from
    g.height = this.genSpriteHeightCm
    if (this.stand.camera) g.cameraObject = this.stand.camera.getSceneObject()
    o.enabled = true
    this.gens[i] = g
    // the cut-out hologram replaces the raw photo on the slot
    this.stand.hideSlotPhoto(i)
    this.genStart[i] = t0 - from * expectSec
    this.genExpect[i] = Math.max(1, expectSec)
    this.genFinishing[i] = false
  }

  /** The model is here: pop the hologram, put the model in at the pop (or at once if there's no hologram) */
  private finishGen(i: number, land: () => void) {
    const g = this.gens[i]
    let done = false
    const once = () => {
      if (done) return
      done = true
      land()
    }
    if (!g) return once()
    this.genFinishing[i] = true
    g.addOnComplete(() => {
      once()
      // let the flash and the springy settle play over the model, then remove the sprite
      this.later(0.9, () => {
        if (this.gens[i] === g) this.stopGen(i)
      })
    })
    g.setProgress(1)
    this.later(3, () => {
      once()
      if (this.gens[i] === g) this.stopGen(i)
    })
  }

  private stopGen(i: number) {
    const g = this.gens[i]
    this.gens[i] = null
    this.genFinishing[i] = false
    if (g) g.getSceneObject().destroy()
  }

  /** Each frame: keep the holograms on their slots (the stand follows the user) and creep their progress */
  private tickGens() {
    for (let i = 0; i < this.slotCount; i++) {
      const g = this.gens[i]
      if (!g) continue
      g.getSceneObject().getTransform().setWorldPosition(this.genSpot(i))
      if (this.genFinishing[i]) continue
      const t = (getTime() - this.genStart[i]) / this.genExpect[i]
      g.setProgress(0.95 * (1 - Math.exp(-2 * t)))
    }
  }

  private genSpot(i: number): vec3 {
    return this.stand.getSlotWorldPosition(i).add(new vec3(0, this.genSpriteLiftCm, 0))
  }

  private later(sec: number, fn: () => void) {
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(fn)
    ev.reset(sec)
  }

  private tutorialDone = false
  @input
  @hint("Shown above the skeleton once the photo tutorial is over and no slot is filled yet")
  idleHint: string = "Frame a real object, or pull one from your inventory"

  private updateButton() {
    const n = this.ready.filter((r) => r).length
    const all = n == this.slotCount
    // just got its last part: a little dance
    if (all && !this.wasAll && this.mounted && !this.handedOver) this.playThenWalk(this.player.danceClip)
    this.wasAll = all
    this.stand.setFightButtonReady(all)
    this.fight.showFightButton(false)
    if (all && this.testAutoFight) {
      const t = this.createEvent("DelayedCallbackEvent")
      t.bind(() => this.toFight())
      t.reset(3)
    }
    if (all) this.say("")
    else if (this.busy > 0) this.say(`Making a mesh... (${n}/${this.slotCount})`)
    else if (this.mounted && n > 0) this.say(`Frame ${this.slotCount - n} more object${this.slotCount - n == 1 ? "" : "s"}`)
    else this.say(this.tutorialDone && this.mounted && !this.handedOver ? this.idleHint : "")
  }

  /** From the fight back to building: the stand grows back and the creature walks onto it again */
  private backToStand() {
    if (!this.handedOver) return
    const root = this.stand.getMountRoot()
    if (!root) return
    const o = this.player.getSceneObject()
    o.setParent(root)
    this.player.basePos = new vec3(0, this.stand.getPedestalTopY(), 0)
    this.player.yaw = (this.facingDeg * Math.PI) / 180
    this.player.play(this.player.walkClip, true)
    this.stand.restore(() => {
      this.handedOver = false
      InventoryHandFollow.suppressed = false
      this.updateButton()
      if (this.ready.every((r) => r)) this.say("")
    })
  }

  /** Fight pressed: hand the creature to the arena, animate the stand away, then start the walk-in */
  private toFight() {
    this.animTicket++
    if (this.handedOver) return
    this.handedOver = true
    InventoryHandFollow.suppressed = true
    this.fight.ejectTextures = this.slotCutouts.filter((t) => !!t)
    for (let i = 0; i < this.slotCount; i++) this.stopGen(i)
    this.say("")
    this.fight.adoptPlayer(this.stand.getGroundY())
    this.stand.dismiss(() => this.fight.begin())
  }

  private statusVis: RetroButtonVisual | null = null

  /** The progress line above the stand, in the buttons' font and hologram frame (hidden when empty) */
  private say(s: string) {
    const t = this.statusText
    if (!t) return
    if (this.statusVis) {
      this.statusVis.root.destroy()
      this.statusVis = null
    }
    // long messages wrap onto two lines, split at the space nearest the middle
    const lines = this.wrapStatus(s)
    t.text = lines.join("\n")
    if (!s || !RetroUI.instance) return
    const h = RETRO.buttonH
    let w = RETRO.buttonW
    for (const l of lines) w = Math.max(w, RetroUI.widthFor(t, l, h))
    const boxH = lines.length > 1 ? h * 1.8 : h
    const so = t.getSceneObject()
    // the backing rides on the text, so it turns with it (faceStatus)
    const vis = RetroUI.build(so, w, boxH, RETRO.secondary, [], 25, "StatusHUD")
    vis.root.getTransform().setLocalPosition(new vec3(0, 0, -0.1))
    vis.root.getTransform().setLocalRotation(quat.quatIdentity())
    RetroUI.styleLabel(t, w, h, lines)
    t.setRenderOrder(29)
    vis.text = t
    vis.setPalette(RETRO.secondary)
    this.statusVis = vis
  }

  private wrapStatus(s: string): string[] {
    if (!s || s.length <= 26) return [s]
    const mid = s.length / 2
    let best = -1
    for (let i = 0; i < s.length; i++) if (s[i] === " " && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i
    if (best < 0) return [s]
    return [s.slice(0, best).trim(), s.slice(best + 1).trim()]
  }

}
