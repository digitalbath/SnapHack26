import {SurfaceStandController} from "./SurfaceStandController"
import {TwoPinchPhotoGesture} from "./TwoPinchPhotoGesture"
import {HandSignVisibilityController} from "../HandSignTutorial/hand sign 1.lspkg/hand sign 1/HandSignVisibilityController"

/**
 * Shows the "hand sign" tutorial (two hands pinching and pulling apart) in front of the user once the stand is up,
 * until they take their first photo: it fades out as soon as they start framing, or once any slot is filled.
 */
@component
export class PhotoTutorial extends BaseScriptComponent {
  @input
  stand: SurfaceStandController

  @input
  gesture: TwoPinchPhotoGesture

  @input
  @hint("The HandSignVisibilityController on the tutorial animation")
  hint: HandSignVisibilityController

  @input
  @allowUndefined
  @hint("Camera to place the tutorial in front of (found automatically if empty)")
  camera: Camera

  @input
  @hint("Seconds after the stand is up before the tutorial shows (lets the intro play out)")
  showDelay: number = 7

  @input
  @hint("How far in front of the camera (cm)")
  distanceCm: number = 45

  @input
  @hint("How far below eye level (cm)")
  dropCm: number = 8

  @input
  @hint("Follow smoothing per frame (0-1)")
  smoothing: number = 0.08

  private done = false
  private showing = false
  private waitTicket = 0
  private camT: Transform
  private root: Transform

  onAwake() {
    this.root = this.hint.getSceneObject().getTransform()
    this.createEvent("OnStartEvent").bind(() => this.start())
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  private start() {
    this.hint.setOpacity(0)
    if (!this.camera) this.camera = this.stand.camera
    if (this.camera) this.camT = this.camera.getSceneObject().getTransform()
    this.stand.onStandReady.push(() => this.scheduleShow())
    this.stand.onStandReset.push(() => this.hide(false))
    this.stand.onSlotFilled.push(() => this.finish("a slot was filled"))
  }

  private scheduleShow() {
    if (this.done) return
    const my = ++this.waitTicket
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(() => {
      if (my !== this.waitTicket || this.done) return
      this.place(1)
      this.hint.show()
      this.showing = true
      print("[PhotoTutorial] showing the photo gesture")
    })
    ev.reset(Math.max(0, this.showDelay))
  }

  private finish(why: string) {
    if (this.done) return
    this.done = true
    print("[PhotoTutorial] done: " + why)
    this.hide(true)
  }

  private hide(fade: boolean) {
    this.waitTicket++
    if (!this.showing) return
    this.showing = false
    if (fade) this.hint.hide()
    else this.hint.setOpacity(0)
  }

  private update() {
    if (!this.done && this.gesture && this.gesture.isCurrentlyFraming()) this.finish("framing started")
    if (this.showing || this.hint.isVisible()) this.place(this.smoothing)
  }

  /** Ease toward a spot in front of the camera, upright and facing it */
  private place(k: number) {
    if (!this.camT) return
    const cp = this.camT.getWorldPosition()
    let fwd = this.camT.back
    fwd = new vec3(fwd.x, 0, fwd.z)
    if (fwd.length < 0.001) fwd = new vec3(0, 0, -1)
    fwd = fwd.normalize()
    const target = cp.add(fwd.uniformScale(this.distanceCm)).add(new vec3(0, -this.dropCm, 0))
    const t = this.root
    t.setWorldPosition(vec3.lerp(t.getWorldPosition(), target, k))
    const rot = quat.lookAt(fwd.uniformScale(-1), vec3.up())
    t.setWorldRotation(quat.slerp(t.getWorldRotation(), rot, k))
  }
}
