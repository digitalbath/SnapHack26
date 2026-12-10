import {SurfaceStandController} from "./SurfaceStandController"
import {MeshGenerator} from "./MeshGenerator"
import {Creature} from "../Fight/Scripts/Creature"
import {FightManager} from "../Fight/Scripts/FightManager"
import {TwoPinchPhotoGesture} from "./TwoPinchPhotoGesture"

/**
 * Ties the pieces together:
 *  - the player creature stands on Arman's stand (in place of the skeleton),
 *  - each photo that lands in a slot is turned into a mesh (MeshGenerator) and put on that slot's bones,
 *    deleting a slot takes them off again,
 *  - once every slot has its mesh, the Fight button shows; pinching it takes the creature off the stand,
 *    the slots shrink away one by one, the base shrinks to nothing, the creature walks out to the rival
 *    and the fight starts (FightManager).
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
  @hint("Seconds after the stand finishes rising before the first demo model pops off")
  introHoldSec: number = 1.1

  @input
  @hint("Seconds between each demo model popping off (pop-pop-pop)")
  introPopIntervalSec: number = 0.38

  @input
  @allowUndefined
  @hint("Optional 3 demo meshes for the intro (leave empty to borrow from the rival creature)")
  introDemoMeshes: RenderMesh[]

  @input
  @allowUndefined
  @hint("Matching materials for Intro Demo Meshes")
  introDemoMaterials: Material[]

  private slotCount = 3
  private ready: boolean[] = [false, false, false]
  /** bumps whenever a slot is cleared, so a mesh that arrives late for an old photo is dropped */
  private ticket: number[] = [0, 0, 0]
  private busy = 0
  private mounted = false
  private handedOver = false
  private introPlayed = false
  private introActive = false
  private introTicket = 0
  private introDemoSlots: boolean[] = [false, false, false]

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.start())
  }

  private start() {
    this.stand.onStandEmerging.push(() => this.mount())
    this.stand.onStandReady.push(() => this.onStandReady())
    this.stand.onStandReset.push(() => this.cancelIntroDemo())
    this.stand.onSlotFilled.push((i, tex, crop) => this.make(i, tex, crop))
    this.stand.onSlotCleared.push((i) => this.clear(i))
    this.createEvent("UpdateEvent").bind(() => this.pulseCards())
    this.stand.setFightButtonReady(false)
    this.stand.addFightListener(() => this.toFight())
    this.fight.onFightPressed = () => this.toFight()
    this.fight.onBackPressed = () => this.backToStand()
    // keep the creature hidden until the stand is up
    this.player.getSceneObject().enabled = false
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
    // arrives with its intro, then walks on the spot while it's being built
    this.playThenWalk(this.player.introClip, 0)
    if (this.stand.camera) this.player.lookAtObject = this.stand.camera.getSceneObject()
    if (this.statusText) {
      const so = this.statusText.getSceneObject()
      so.setParent(root)
      so.getTransform().setLocalPosition(new vec3(0, 100, 0))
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
      const delay = this.introActive
        ? this.introHoldSec + this.introPopIntervalSec * this.slotCount + 0.6
        : 0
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
    for (let i = 0; i < this.slotCount; i++) {
      const slotIdx = i
      const delay = Math.max(0.05, this.introHoldSec + slotIdx * this.introPopIntervalSec)
      const ev = this.createEvent("DelayedCallbackEvent")
      ev.bind(() => {
        if (my !== this.introTicket || this.handedOver || !this.introDemoSlots[slotIdx]) return
        this.introDemoSlots[slotIdx] = false
        this.stand.popIntroDemoSlot(slotIdx)
        // Strip straight to bare skeleton sticks without rebalancing onto remaining demo slots
        this.player.setSlotMesh(slotIdx, null, null, false, false)
        if (!this.introDemoSlots.some((v) => v)) {
          this.introActive = false
        }
      })
      ev.reset(delay)
    }
  }

  private cancelIntroDemo() {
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
  private playThenWalk(clip: string, startBlendSec?: number) {
    const my = ++this.animTicket
    const len = this.player.play(clip, false, 1, startBlendSec)
    if (len <= 0) {
      this.player.play(this.player.walkClip, true)
      return
    }
    const blendSec = Math.min(0.6, len * 0.4)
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

  private async make(i: number, tex: Texture | null, crop: Rect) {
    if (i < 0 || i >= this.slotCount || this.handedOver) return
    if (this.introActive) this.cancelIntroDemo()
    if (!tex) {
      print(`[GameFlow] slot ${i + 1}: no photo to make a mesh from`)
      return
    }
    const my = ++this.ticket[i]
    this.ready[i] = false
    this.updateButton()
    this.busy++
    this.say("Making a mesh...")
    try {
      // scans run side by side: Replicate limits how often jobs can be started, not how many run at once
      const parts = await this.generator.generate(tex, crop, ` slot ${i + 1}`, (cut) => {
        // stand-in: the cut-out on crossed planes, until the mesh replaces it on the same bones
        if (my !== this.ticket[i] || this.handedOver || !this.cutoutMaterial) return
        const m = this.cutoutMaterial.clone()
        m.mainPass.baseTex = cut
        // transparent pixels must not write depth, or they hide the cards behind them (dark blocks)
        m.mainPass.depthWrite = false
        this.cutMats[i] = m
        this.player.setSlotMesh(i, this.card(), m, true)
      })
      if (my !== this.ticket[i] || this.handedOver) return // the photo was deleted meanwhile
      this.cutMats[i] = null
      this.player.setSlotMesh(i, parts[0].mesh, parts[0].material)
      this.stand.showSlotModel(i, parts[0].mesh, parts[0].material)
      this.ready[i] = true
    } catch (e) {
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
    for (const m of this.cutMats) if (m) m.mainPass.baseColor = new vec4(1, 1, 1, a)
  }

  private clear(i: number) {
    if (i < 0 || i >= this.slotCount || this.handedOver) return
    this.ticket[i]++
    this.generator.cancel(` slot ${i + 1}`) // stop its Comfy job: frees a job place and stops the cost
    this.cutMats[i] = null
    this.ready[i] = false
    this.player.setSlotMesh(i, null, null)
    this.updateButton()
  }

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
    else this.say("")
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
      this.updateButton()
      if (this.ready.every((r) => r)) this.say("")
    })
  }

  /** Fight pressed: hand the creature to the arena, animate the stand away, then start the walk-in */
  private toFight() {
    this.animTicket++
    if (this.handedOver) return
    this.handedOver = true
    this.say("")
    this.fight.adoptPlayer(this.stand.getGroundY())
    this.stand.dismiss(() => this.fight.begin())
  }

  private say(s: string) {
    if (this.statusText) this.statusText.text = s
  }
}
