import {RetroUI, RETRO} from "./RetroUI"
import {SurfaceStandController} from "./SurfaceStandController"
import {TwoPinchPhotoGesture} from "./TwoPinchPhotoGesture"
import {HandSignVisibilityController} from "../HandSignTutorial/hand sign 1.lspkg/hand sign 1/HandSignVisibilityController"

/**
 * Shows the "hand sign" tutorial (two hands pinching and pulling apart) in front of the user once the stand is up.
 * While it is visible, the user's practice capture is intercepted (not sent to slots) and rewarded with a green
 * checkmark before the tutorial dismisses.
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
  showDelay: number = 3.5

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

  @input
  @hint("How long (seconds) to show the green checkmark after the practice capture")
  checkmarkDurationSec: number = 1.45

  private captionText: Text | null = null
  private captionT: Transform | null = null

  // Green checkmark badge shown after a successful practice capture
  private checkRoot: SceneObject | null = null
  private checkT: Transform | null = null
  private checkRimMat: Material | null = null
  private checkBgMat: Material | null = null
  private checkMarkMat: Material | null = null
  private checkActive = false
  private checkElapsed = 0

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
    this.stand.onStandReset.push(() => this.resetTutorial())
    this.stand.onSlotFilled.push(() => this.finish("a slot was filled"))
    this.buildCaption()
    this.buildCheckmark()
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

  /** Green checkmark badge shown briefly when the user completes the practice capture */
  private buildCheckmark() {
    const baseMat = this.stand ? this.stand.unlitBaseMaterial : null
    if (!baseMat) return

    const layer = this.hint.getSceneObject().layer
    const root = global.scene.createSceneObject("TutorialCheckmarkRoot")
    root.layer = layer
    root.enabled = false
    this.checkRoot = root
    this.checkT = root.getTransform()

    const rimObj = global.scene.createSceneObject("CheckRim")
    rimObj.setParent(root)
    rimObj.layer = layer
    rimObj.getTransform().setLocalPosition(new vec3(0, 0, -0.04))
    const rimVis = rimObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rimVis.mesh = this.createCircleMesh(4.65, 36)
    rimVis.setRenderOrder(324)
    this.checkRimMat = this.cloneOverlayMat(baseMat, new vec4(0.45, 1.0, 0.65, 0.0))
    if (this.checkRimMat) rimVis.mainMaterial = this.checkRimMat

    const bgObj = global.scene.createSceneObject("CheckBg")
    bgObj.setParent(root)
    bgObj.layer = layer
    const bgVis = bgObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    bgVis.mesh = this.createCircleMesh(4.15, 36)
    bgVis.setRenderOrder(325)
    this.checkBgMat = this.cloneOverlayMat(baseMat, new vec4(0.12, 0.80, 0.38, 0.0))
    if (this.checkBgMat) bgVis.mainMaterial = this.checkBgMat

    const markObj = global.scene.createSceneObject("CheckMark")
    markObj.setParent(root)
    markObj.layer = layer
    markObj.getTransform().setLocalPosition(new vec3(0, 0, 0.06))
    const markVis = markObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    markVis.mesh = this.createCheckmarkMesh()
    markVis.setRenderOrder(326)
    this.checkMarkMat = this.cloneOverlayMat(baseMat, new vec4(1.0, 1.0, 1.0, 0.0))
    if (this.checkMarkMat) markVis.mainMaterial = this.checkMarkMat
  }

  private cloneOverlayMat(baseMat: Material, color: vec4): Material | null {
    const mat = baseMat.clone()
    if (!mat) return null
    mat.mainPass.baseColor = color
    try {
      mat.mainPass.blendMode = BlendMode.Normal
      mat.mainPass.twoSided = true
      mat.mainPass.depthTest = false
      mat.mainPass.depthWrite = false
    } catch (_e) {
      // Ignore if material doesn't expose these pass properties
    }
    return mat
  }

  private createCircleMesh(radius: number, segments: number): RenderMesh {
    const b = new MeshBuilder([{name: "position", components: 3}])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16
    b.appendVerticesInterleaved([0, 0, 0])
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2.0
      b.appendVerticesInterleaved([Math.cos(a) * radius, Math.sin(a) * radius, 0])
    }
    const idx: number[] = []
    for (let i = 1; i <= segments; i++) {
      idx.push(0, i, i + 1)
    }
    b.appendIndices(idx)
    b.updateMesh()
    return b.getMesh()
  }

  private createCheckmarkMesh(): RenderMesh {
    const b = new MeshBuilder([{name: "position", components: 3}])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const idx: number[] = []
    const addSegment = (x0: number, y0: number, x1: number, y1: number, halfW: number) => {
      const dx = x1 - x0
      const dy = y1 - y0
      const len = Math.sqrt(dx * dx + dy * dy) || 1
      const nx = (-dy / len) * halfW
      const ny = (dx / len) * halfW
      const base = verts.length / 3
      verts.push(
        x0 + nx, y0 + ny, 0,
        x0 - nx, y0 - ny, 0,
        x1 - nx, y1 - ny, 0,
        x1 + nx, y1 + ny, 0
      )
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }

    // Two bold strokes forming a crisp checkmark ✓ (extended slightly past vertex for a clean join)
    const halfW = 0.44
    addSegment(-1.95, 0.10, -0.35, -1.55, halfW)
    addSegment(-0.62, -1.55, 2.10, 1.50, halfW)

    b.appendVerticesInterleaved(verts)
    b.appendIndices(idx)
    b.updateMesh()
    return b.getMesh()
  }

  private setCaptureIntercept(active: boolean) {
    const pcc = this.stand ? this.stand.photoCaptureController : null
    if (!pcc) return
    pcc.setTutorialCaptureInterceptor(active ? () => this.onTutorialCapture() : null)
  }

  private onTutorialCapture(): boolean {
    if (!this.showing || this.done) return false
    this.setCaptureIntercept(false)
    this.done = true
    this.showing = false
    this.waitTicket++
    this.hint.hide()
    this.startCheckmark()
    print("[PhotoTutorial] practice capture succeeded -> showing green checkmark (not sent to slots)")
    return true
  }

  private startCheckmark() {
    if (!this.checkRoot || !this.checkT) return
    this.checkActive = true
    this.checkElapsed = 0
    this.checkRoot.enabled = true
    this.placeTransform(this.checkT, 1)
    this.checkT.setLocalScale(new vec3(0.01, 0.01, 0.01))
  }

  private resetTutorial() {
    this.setCaptureIntercept(false)
    this.done = false
    this.checkActive = false
    this.checkElapsed = 0
    if (this.checkRoot) this.checkRoot.enabled = false
    this.hide(false)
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
      this.setCaptureIntercept(true)
      print("[PhotoTutorial] showing the photo gesture")
    })
    ev.reset(Math.max(0, this.showDelay))
  }

  private finish(why: string) {
    if (this.done) return
    this.done = true
    this.setCaptureIntercept(false)
    print("[PhotoTutorial] done: " + why)
    this.hide(true)
  }

  private hide(fade: boolean) {
    this.waitTicket++
    this.setCaptureIntercept(false)
    if (!this.showing) return
    this.showing = false
    if (fade) this.hint.hide()
    else this.hint.setOpacity(0)
  }

  private update() {
    const dt = Math.min(0.05, getDeltaTime())
    if (this.showing || this.hint.isVisible()) {
      this.place(1 - Math.exp(-this.followSpeed * dt))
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
    if (this.checkActive && this.checkRoot && this.checkT) {
      this.updateCheckmark(dt)
    }
  }

  private updateCheckmark(dt: number) {
    if (!this.checkRoot || !this.checkT) return
    this.checkElapsed += dt
    const dur = Math.max(0.6, this.checkmarkDurationSec)
    if (this.checkElapsed >= dur) {
      this.checkActive = false
      this.checkRoot.enabled = false
      return
    }

    this.placeTransform(this.checkT, 1 - Math.exp(-this.followSpeed * dt))

    const inT = Math.min(1.0, this.checkElapsed / 0.22)
    const outT = Math.min(1.0, (dur - this.checkElapsed) / 0.32)
    const alpha = Math.min(inT, outT)
    // Snappy overshoot pop-in (0.4 -> 1.12 -> 1.0)
    const inv = 1.0 - inT
    const scale = inT < 1.0 ? 1.0 + 0.14 * Math.sin(inT * Math.PI) - 0.6 * inv * inv : 1.0
    this.checkT.setLocalScale(new vec3(scale, scale, 1.0))

    if (this.checkRimMat) this.checkRimMat.mainPass.baseColor = new vec4(0.45, 1.0, 0.65, 0.96 * alpha)
    if (this.checkBgMat) this.checkBgMat.mainPass.baseColor = new vec4(0.12, 0.80, 0.38, 0.92 * alpha)
    if (this.checkMarkMat) this.checkMarkMat.mainPass.baseColor = new vec4(1.0, 1.0, 1.0, alpha)
  }

  /** Ease toward a spot in front of the camera, upright and facing it */
  private place(k: number) {
    this.placeTransform(this.root, k)
  }

  private placeTransform(t: Transform, k: number) {
    if (!this.camT) return
    // centre of the view, wherever you look (up/down too), a little below the line of sight
    const cp = this.camT.getWorldPosition()
    const fwd = this.camT.back.normalize()
    const target = cp.add(fwd.uniformScale(this.distanceCm)).add(this.camT.down.uniformScale(this.dropCm))
    t.setWorldPosition(vec3.lerp(t.getWorldPosition(), target, k))
    const rot = quat.lookAt(fwd.uniformScale(-1), this.camT.up)
    t.setWorldRotation(quat.slerp(t.getWorldRotation(), rot, k))
  }
}
