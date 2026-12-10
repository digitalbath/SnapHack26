/**
 * SplashScreen — Yegor's holographic "REALITY CLASH" logo board (YegorFX/HoloHUD) at the start of the lens.
 *
 * Builds the board in code (reticle, ring, readouts and brackets HUD layers behind the logo, all additive,
 * flickering hologram materials), floats it in front of you, lazily following your head, then fades it out
 * and removes it. Needs no wiring: the mesh and materials are loaded by relative path; the camera is found
 * if not set.
 */

const PLANE = requireAsset("../YegorFX/HoloHUD/HoloPlane.mesh") as RenderMesh
const LAYERS = [
  requireAsset("../YegorFX/HoloHUD/HudLayer_0.mat"), // reticle
  requireAsset("../YegorFX/HoloHUD/HudLayer_1.mat"), // ring
  requireAsset("../YegorFX/HoloHUD/HudLayer_2.mat"), // readouts
  requireAsset("../YegorFX/HoloHUD/HudLayer_3.mat"), // brackets
  requireAsset("../YegorFX/HoloHUD/Logo_Holo.mat") // logo
] as Material[]
/** depth of each layer in Yegor's board (cm, at its 224 cm width) */
const LAYER_Z = [0, 0.5, 1, 1.5, 3]

@component
export class SplashScreen extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Your head camera (found automatically if empty)")
  camera: Camera

  @input
  @hint("Board width in cm (the logo art is 16:9)")
  widthCm: number = 70

  @input
  @hint("Distance in front of you, cm")
  distanceCm: number = 120

  @input
  @hint("Seconds the logo stays up before fading")
  holdSeconds: number = 4.5

  @input
  fadeSeconds: number = 0.8

  @input
  @hint("Show the splash (off = skip it, e.g. while testing)")
  showSplash: boolean = true

  private root: SceneObject = null
  private passes: {pass: Pass; base: number}[] = []
  private t = 0
  private pos: vec3 = null

  onAwake() {
    if (!this.showSplash) return
    this.createEvent("OnStartEvent").bind(() => this.build())
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  private findCamera(): Camera | null {
    if (this.camera) return this.camera
    const visit = (o: SceneObject): Camera | null => {
      const c = o.getComponent("Component.Camera") as Camera
      if (c && o.name.indexOf("Camera") >= 0) return c
      for (let i = 0; i < o.getChildrenCount(); i++) {
        const r = visit(o.getChild(i))
        if (r) return r
      }
      return null
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const r = visit(global.scene.getRootObject(i))
      if (r) return r
    }
    return null
  }

  private build() {
    this.camera = this.findCamera()
    if (!this.camera || !PLANE || LAYERS.some((m) => !m)) {
      print("[Splash] missing camera, HoloPlane.mesh or HoloHUD materials - skipping the splash")
      return
    }
    const k = this.widthCm / 224
    this.root = global.scene.createSceneObject("Splash")
    LAYERS.forEach((m, i) => {
      const o = global.scene.createSceneObject("Splash layer " + i)
      o.setParent(this.root)
      const t = o.getTransform()
      t.setLocalPosition(new vec3(0, 0, LAYER_Z[i] * k))
      // the plane mesh lies flat; Yegor stands it up with x 90
      t.setLocalRotation(quat.fromEulerAngles(Math.PI / 2, 0, 0))
      t.setLocalScale(new vec3(224 * k, 1, 126 * k))
      const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      v.mesh = PLANE
      const mat = m.clone()
      mat.mainPass.depthTest = false // over everything else while it's up
      v.mainMaterial = mat
      v.setRenderOrder(300 + i)
      this.passes.push({pass: mat.mainPass, base: mat.mainPass.intensity})
    })
    this.place(1)
    print("[Splash] REALITY CLASH logo up")
  }

  /** Float in front of the head; follow = 0..1 how far to move toward that spot this frame */
  private place(follow: number) {
    const ct = this.camera.getSceneObject().getTransform()
    const camPos = ct.getWorldPosition()
    const fwd = ct.back.normalize()
    const target = camPos.add(fwd.uniformScale(this.distanceCm))
    this.pos = this.pos ? vec3.lerp(this.pos, target, follow) : target
    const tr = this.root.getTransform()
    tr.setWorldPosition(this.pos)
    tr.setWorldRotation(quat.lookAt(camPos.sub(this.pos).normalize(), vec3.up()))
  }

  private update() {
    if (!this.root) return
    const dt = getDeltaTime()
    this.t += dt
    this.place(1 - Math.exp(-3 * dt))
    const fade = this.t < this.holdSeconds ? 1 : Math.max(0, 1 - (this.t - this.holdSeconds) / Math.max(0.01, this.fadeSeconds))
    for (const p of this.passes) p.pass.intensity = p.base * fade
    if (fade <= 0) {
      this.root.destroy()
      this.root = null
      this.passes = []
      print("[Splash] done")
    }
  }
}
