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
  @hint("Editor testing: press Fight automatically once all slots have meshes")
  testAutoFight: boolean = false

  @input
  @allowUndefined
  @hint("Editor testing: the gesture that takes the demo captures")
  testCapture: TwoPinchPhotoGesture

  private slotCount = 3
  private ready: boolean[] = [false, false, false]
  /** bumps whenever a slot is cleared, so a mesh that arrives late for an old photo is dropped */
  private ticket: number[] = [0, 0, 0]
  private busy = 0
  private mounted = false
  private handedOver = false

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.start())
  }

  private start() {
    this.stand.onStandReady.push(() => this.mount())
    this.stand.onSlotFilled.push((i, tex, crop) => this.make(i, tex, crop))
    this.stand.onSlotCleared.push((i) => this.clear(i))
    this.stand.setFightButtonReady(false)
    this.stand.addFightListener(() => this.toFight())
    this.fight.onFightPressed = () => this.toFight()
    this.fight.onBackPressed = () => this.backToStand()
    // keep the creature hidden until the stand is up
    this.player.getSceneObject().enabled = false
  }

  /** Stand the creature on the pedestal */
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
    this.playThenWalk(this.player.introClip)
    if (this.stand.camera) this.player.lookAtObject = this.stand.camera.getSceneObject()
    if (this.statusText) {
      const so = this.statusText.getSceneObject()
      so.setParent(root)
      so.getTransform().setLocalPosition(new vec3(0, 100, 0))
      so.getTransform().setLocalRotation(quat.quatIdentity())
    }
    this.say("")
    if (this.testScans > 0 && this.testCapture) this.testScan(this.testScans)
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

  /** Play a clip once, then go back to walking on the spot (if still on the stand) */
  private animTicket = 0
  private wasAll = false
  private playThenWalk(clip: string) {
    const my = ++this.animTicket
    const len = this.player.play(clip, false)
    if (len <= 0) {
      this.player.play(this.player.walkClip, true)
      return
    }
    const t = this.createEvent("DelayedCallbackEvent")
    t.bind(() => {
      if (my === this.animTicket && !this.handedOver) this.player.play(this.player.walkClip, true)
    })
    t.reset(len)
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
      const parts = await this.generator.generate(tex, crop, ` slot ${i + 1}`)
      if (my !== this.ticket[i] || this.handedOver) return // the photo was deleted meanwhile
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

  private clear(i: number) {
    if (i < 0 || i >= this.slotCount || this.handedOver) return
    this.ticket[i]++
    this.generator.cancel(` slot ${i + 1}`) // stop its Comfy job: frees a job place and stops the cost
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
