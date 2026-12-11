import {RetroUI, RETRO} from "./RetroUI"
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
  @hint("How quickly it catches up with your view (per second; higher = stiffer)")
  followSpeed: number = 8

  @input
  @hint("Caption under the hands")
  caption: string = "Pull to capture"

  @input
  @hint("Caption centre below the tutorial's centre, cm")
  captionDropCm: number = 7.5

  @input
  @hint("Caption height, cm")
  captionHeightCm: number = 0.9

  @input
  @allowUndefined
  @hint("The hands' AnimationPlayer (found under / around the hint if empty)")
  animPlayer: AnimationPlayer

  private captionText: Text | null = null
  private captionT: Transform | null = null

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
    this.buildCaption()
    if (!this.animPlayer) this.animPlayer = this.findPlayer(this.hint.getSceneObject())
    if (this.animPlayer)
      for (const c of this.animPlayer.clips) c.playbackMode = PlaybackMode.Loop
    else print("[PhotoTutorial] no AnimationPlayer found for the hands")
  }

  /** The hands' AnimationPlayer: on the hint object, under it, or on one of its parents */
  private findPlayer(o: SceneObject): AnimationPlayer | null {
    const down = (x: SceneObject): AnimationPlayer | null => {
      const p = x.getComponent("Component.AnimationPlayer") as AnimationPlayer
      if (p) return p
      for (let i = 0; i < x.getChildrenCount(); i++) {
        const r = down(x.getChild(i))
        if (r) return r
      }
      return null
    }
    for (let x: SceneObject | null = o; x; x = x.getParent()) {
      const r = down(x)
      if (r) return r
    }
    return null
  }

  /** Keep the hands moving: loop every clip, restart any that stopped (from the top when it first appears) */
  private keepAnimating(fromStart: boolean) {
    const p = this.animPlayer
    if (!p) return
    for (const c of p.clips) {
      if (c.disabled) continue
      if (fromStart) p.playClipAt(c.name, 0)
      else if (!p.getClipIsPlaying(c.name)) p.playClipAt(c.name, 0)
    }
  }

  /** "PULL TO CAPTURE" in the buttons' font and colours, under the hands; fades with them */
  private buildCaption() {
    if (!this.caption) return
    const o = global.scene.createSceneObject("TutorialCaption")
    o.layer = this.hint.getSceneObject().layer
    const t = o.createComponent("Component.Text") as Text
    t.text = this.caption
    const h = this.captionHeightCm / RETRO.textHeight // styleLabel's cap height is textHeight of the box
    RetroUI.styleLabel(t, 1000, h, [this.caption])
    t.depthTest = false
    t.setRenderOrder(320)
    this.captionText = t
    this.captionT = o.getTransform()
    this.tintCaption(0)
  }

  private tintCaption(a: number) {
    const t = this.captionText
    if (!t) return
    const p = RETRO.secondary
    t.getSceneObject().enabled = a > 0.01
    t.textFill.color = new vec4(p.text.x, p.text.y, p.text.z, a)
    if (t.outlineSettings && t.outlineSettings.fill)
      t.outlineSettings.fill.color = new vec4((p.text.x + p.glow.x) / 2, (p.text.y + p.glow.y) / 2, (p.text.z + p.glow.z) / 2, a)
  }

  private scheduleShow() {
    if (this.done) return
    const my = ++this.waitTicket
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(() => {
      if (my !== this.waitTicket || this.done) return
      this.place(1)
      this.keepAnimating(true)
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
    if (this.showing || this.hint.isVisible()) {
      this.place(1 - Math.exp(-this.followSpeed * getDeltaTime()))
      this.keepAnimating(false)
    }
    if (this.captionT) {
      const op = Math.max(0, Math.min(1, ((this.hint as any).opacity as number) || 0))
      this.tintCaption(op)
      if (op > 0.01 && this.camT) {
        const r = this.root
        this.captionT.setWorldPosition(r.getWorldPosition().add(this.camT.down.uniformScale(this.captionDropCm)))
        this.captionT.setWorldRotation(r.getWorldRotation())
      }
    }
  }

  /** Ease toward a spot in front of the camera, upright and facing it */
  private place(k: number) {
    if (!this.camT) return
    // centre of the view, wherever you look (up/down too), a little below the line of sight
    const cp = this.camT.getWorldPosition()
    const fwd = this.camT.back.normalize()
    const target = cp.add(fwd.uniformScale(this.distanceCm)).add(this.camT.down.uniformScale(this.dropCm))
    const t = this.root
    t.setWorldPosition(vec3.lerp(t.getWorldPosition(), target, k))
    const rot = quat.lookAt(fwd.uniformScale(-1), this.camT.up)
    t.setWorldRotation(quat.slerp(t.getWorldRotation(), rot, k))
  }
}
