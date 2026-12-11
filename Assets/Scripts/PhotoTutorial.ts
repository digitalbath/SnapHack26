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
  /** Called once when the tutorial is over (practice capture ticked, or a slot got filled) */
  static onFinished: (() => void) | null = null
  private announced = false
  private announce() {
    if (this.announced) return
    this.announced = true
    if (PhotoTutorial.onFinished) PhotoTutorial.onFinished()
  }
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
    if (this.stand && this.stand.photoCaptureController) {
      this.stand.photoCaptureController.setSilentCaptureBlocker("tutorial-wait", () => !this.done && !this.showing)
    }
    this.bringHintToFront()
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

  /** Keep the tutorial hands and arrow on the topmost layer so nothing in the scene can occlude them */
  private bringHintToFront() {
    const visit = (o: SceneObject) => {
      const visuals = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
      const isArrow = o.name.toLowerCase().indexOf("arrow") >= 0
      for (const v of visuals) {
        v.setRenderOrder(isArrow ? 501 : 500)
        for (const mat of v.materials) {
          if (!mat) continue
          const passCount = typeof mat.getPassCount === "function" ? mat.getPassCount() : 1
          for (let p = 0; p < passCount; p++) {
            const pass = typeof mat.getPass === "function" ? mat.getPass(p) : mat.mainPass
            if (!pass) continue
            try {
              pass.depthTest = false
              pass.depthWrite = false
            } catch (_e) {
              // Ignore if material pass does not expose depth flags
            }
          }
        }
      }
      for (let i = 0; i < o.getChildrenCount(); i++) visit(o.getChild(i))
    }
    visit(this.hint.getSceneObject())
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
    t.setRenderOrder(510)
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
    rimVis.mesh = this.createRingMesh(4.12, 4.65, 40)
    rimVis.setRenderOrder(514)
    this.checkRimMat = this.cloneOverlayMat(baseMat, new vec4(0.45, 1.0, 0.65, 0.0))
    if (this.checkRimMat) rimVis.mainMaterial = this.checkRimMat

    const bgObj = global.scene.createSceneObject("CheckBg")
    bgObj.setParent(root)
    bgObj.layer = layer
    const bgVis = bgObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    bgVis.mesh = this.createCircleMesh(4.15, 40)
    bgVis.setRenderOrder(515)
    this.checkBgMat = this.cloneOverlayMat(baseMat, new vec4(0.12, 0.80, 0.38, 0.0))
    if (this.checkBgMat) bgVis.mainMaterial = this.checkBgMat

    const markObj = global.scene.createSceneObject("CheckMark")
    markObj.setParent(root)
    markObj.layer = layer
    markObj.getTransform().setLocalPosition(new vec3(0, 0, 0.06))
    const markVis = markObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    markVis.mesh = this.createCheckmarkMesh()
    markVis.setRenderOrder(516)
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
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2},
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16
    b.appendVerticesInterleaved([0, 0, 0, 0, 0, 1, 0.5, 0.5])
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2.0
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      b.appendVerticesInterleaved([ca * radius, sa * radius, 0, 0, 0, 1, 0.5 + 0.5 * ca, 0.5 + 0.5 * sa])
    }
    const idx: number[] = []
    for (let i = 1; i <= segments; i++) {
      idx.push(0, i, i + 1)
    }
    b.appendIndices(idx)
    b.updateMesh()
    return b.getMesh()
  }

  private createRingMesh(innerRadius: number, outerRadius: number, segments: number): RenderMesh {
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2},
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16
    const verts: number[] = []
    const idx: number[] = []
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2.0
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      verts.push(ca * innerRadius, sa * innerRadius, 0, 0, 0, 1, 0.5, 0.5)
      verts.push(ca * outerRadius, sa * outerRadius, 0, 0, 0, 1, 0.5, 0.5)
    }
    for (let i = 0; i < segments; i++) {
      const k = i * 2
      idx.push(k, k + 1, k + 3, k, k + 3, k + 2)
    }
    b.appendVerticesInterleaved(verts)
    b.appendIndices(idx)
    b.updateMesh()
    return b.getMesh()
  }

  private createCheckmarkMesh(): RenderMesh {
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2},
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16

    // Exact 90-degree checkmark with rounded caps and rounded outer elbow (zero overlapping triangles)
    const invSqrt2 = Math.SQRT1_2
    const bx = -0.55
    const by = -1.18
    const len1 = 1.78
    const len2 = 3.40
    const ax = bx - len1 * invSqrt2
    const ay = by + len1 * invSqrt2
    const cx = bx + len2 * invSqrt2
    const cy = by + len2 * invSqrt2
    const w = 0.44

    // Unit normals (left of each stroke direction)
    const n1x = invSqrt2
    const n1y = invSqrt2
    const n2x = -invSqrt2
    const n2y = invSqrt2

    const qInX = bx + w * (n1x + n2x)
    const qInY = by + w * (n1y + n2y)
    const aInX = ax + w * n1x
    const aInY = ay + w * n1y
    const aOutX = ax - w * n1x
    const aOutY = ay - w * n1y
    const b1OutX = bx - w * n1x
    const b1OutY = by - w * n1y
    const b2OutX = bx - w * n2x
    const b2OutY = by - w * n2y
    const cInX = cx + w * n2x
    const cInY = cy + w * n2y
    const cOutX = cx - w * n2x
    const cOutY = cy - w * n2y

    const verts: number[] = []
    const idx: number[] = []
    const addVert = (x: number, y: number): number => {
      const i = verts.length / 8
      verts.push(x, y, 0, 0, 0, 1, 0.5, 0.5)
      return i
    }
    const addTri = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
      const i0 = addVert(x0, y0)
      const i1 = addVert(x1, y1)
      const i2 = addVert(x2, y2)
      idx.push(i0, i1, i2)
    }
    const addArcFan = (ox: number, oy: number, startRad: number, sweepRad: number, segs: number) => {
      const cIdx = addVert(ox, oy)
      let prevIdx = addVert(ox + Math.cos(startRad) * w, oy + Math.sin(startRad) * w)
      for (let i = 1; i <= segs; i++) {
        const a = startRad + sweepRad * (i / segs)
        const curIdx = addVert(ox + Math.cos(a) * w, oy + Math.sin(a) * w)
        idx.push(cIdx, prevIdx, curIdx)
        prevIdx = curIdx
      }
    }

    // Stroke 1 trapezoid (A -> B)
    addTri(aInX, aInY, aOutX, aOutY, b1OutX, b1OutY)
    addTri(aInX, aInY, b1OutX, b1OutY, qInX, qInY)

    // Elbow connector + rounded outer elbow around B
    addTri(bx, by, qInX, qInY, b1OutX, b1OutY)
    addTri(bx, by, b2OutX, b2OutY, qInX, qInY)
    addArcFan(bx, by, Math.atan2(-n1y, -n1x), Math.PI * 0.5, 8)

    // Stroke 2 trapezoid (B -> C)
    addTri(qInX, qInY, b2OutX, b2OutY, cOutX, cOutY)
    addTri(qInX, qInY, cOutX, cOutY, cInX, cInY)

    // Rounded end caps at A and C
    addArcFan(ax, ay, Math.atan2(n1y, n1x), Math.PI, 10)
    addArcFan(cx, cy, Math.atan2(-n2y, -n2x), Math.PI, 10)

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
    this.announce()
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
      this.announce()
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
