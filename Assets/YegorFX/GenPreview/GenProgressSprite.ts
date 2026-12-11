/**
 * GenProgressSprite — billboarded 2D preview of an object while it is being generated (image → 3D),
 * whose look shows the generation progress:
 *
 *   0 – 40 %   HOLOGRAM   blue monochrome hologram, heavy glitches, scanlines, see-through (additive)
 *   40 – 75 %  TINTED     some of the real colour bleeds in, still glitchy, partly solid
 *   75 – 99 %  COLOR      full colour, minimal glitches, almost solid
 *   100 %      COMPLETE   "pop into 3D": anticipation squash, white flash, springy overshoot + hop + wobble,
 *                         then a plain unlit billboard sprite (no shader treatment)
 *
 * Usage from your pipeline:
 *   sprite.setTexture(tex)        // the isolated object image (optional, can be set in the Inspector)
 *   sprite.setProgress(0.42)      // 0..1; the look eases smoothly towards it
 *   sprite.setProgress(1)         // triggers the completion pop
 *   sprite.reset()                // back to 0 % hologram
 *   sprite.addOnComplete(() => …) // e.g. swap in the real 3D model here later
 *
 * PORTABLE: copy the `GenPreview` folder; shader + materials load by relative path, the quad is built in code.
 */

const HOLO_MATERIAL = requireAsset('./GenHolo.mat') as Material
const UNLIT_MATERIAL = requireAsset('./GenUnlit.mat') as Material

export type GenStage = 'hologram' | 'tinted' | 'color' | 'complete'

/** Look keyframes over progress (0..1). Interpolated with smoothstep between keys. */
const KEYS = [
  { p: 0.0, holo: 1.0, color: 0.0, glitch: 1.0, solid: 0.0, intensity: 1.3 },
  { p: 0.33, holo: 1.0, color: 0.0, glitch: 0.9, solid: 0.0, intensity: 1.3 },
  { p: 0.42, holo: 0.7, color: 0.6, glitch: 0.65, solid: 0.35, intensity: 1.2 },
  { p: 0.66, holo: 0.6, color: 0.7, glitch: 0.55, solid: 0.45, intensity: 1.15 },
  { p: 0.8, holo: 0.3, color: 1.0, glitch: 0.12, solid: 0.8, intensity: 1.0 },
  { p: 1.0, holo: 0.15, color: 1.0, glitch: 0.04, solid: 0.9, intensity: 1.0 },
]

const CHARGE_TIME = 0.15 // anticipation squash + flash build-up
const FLASH_FADE = 0.45 // flash overlay fade after the pop
const SETTLE_TIME = 1.2 // spring settle

let sharedQuad: RenderMesh = null
function getQuad(): RenderMesh {
  if (sharedQuad) return sharedQuad
  const mb = new MeshBuilder([
    { name: 'position', components: 3 },
    { name: 'normal', components: 3 },
    { name: 'texture0', components: 2 },
  ])
  mb.topology = MeshTopology.Triangles
  mb.indexType = MeshIndexType.UInt16
  // prettier-ignore
  mb.appendVerticesInterleaved([
    -0.5, -0.5, 0,  0, 0, 1,  0, 0,
     0.5, -0.5, 0,  0, 0, 1,  1, 0,
     0.5,  0.5, 0,  0, 0, 1,  1, 1,
    -0.5,  0.5, 0,  0, 0, 1,  0, 1,
  ])
  mb.appendIndices([0, 1, 2, 0, 2, 3])
  mb.updateMesh()
  sharedQuad = mb.getMesh()
  return sharedQuad
}

const smooth = (t: number) => t * t * (3 - 2 * t)
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

@component
export class GenProgressSprite extends BaseScriptComponent {
  @input
  @hint('Isolated object image (with alpha)')
  texture: Texture

  @input
  @hint('Sprite height in cm (width follows the image aspect)')
  height: number = 60

  @input
  @hint("ON: this object's position is the sprite's bottom (stand it on the floor). OFF: centre")
  anchorBottom: boolean = true

  @input
  @hint('ON: rotate around the vertical axis only (stays upright). OFF: face the camera on all axes')
  yawOnlyBillboard: boolean = false

  @input
  @hint('Draw order vs other see-through content (e.g. HUD). Higher = drawn later, on top')
  renderOrder: number = 10

  @input
  @allowUndefined
  @hint('Camera to face. Empty = first Camera found in the scene')
  cameraObject: SceneObject

  @input
  @widget(new ColorWidget())
  hologramColor: vec4 = new vec4(0.25, 0.75, 1.0, 1)

  @input
  @hint('Hologram scanlines across the sprite height (low = chunky, reads well when small)')
  scanlineCount: number = 60

  @input
  @hint('Starting progress 0..1')
  startProgress: number = 0

  @input
  @hint('How fast the look eases towards a new progress value')
  progressSmoothing: number = 3

  @input
  @hint('Demo: fake a generation run (random progress steps), pop, hold, and loop')
  simulateProgress: boolean = true

  @input
  @showIf('simulateProgress', true)
  @hint('Seconds for a simulated run from 0 to 100 %')
  simulateDuration: number = 14

  @input
  @showIf('simulateProgress', true)
  @hint('Seconds to show the finished sprite before the demo restarts')
  loopDelay: number = 4

  private pivot: SceneObject
  private holoObj: SceneObject
  private unlitObj: SceneObject
  private holoPass: Pass
  private unlitPass: Pass
  private camTransform: Transform = null
  private width = 1

  private target = 0
  private shown = 0
  private stage: GenStage = 'hologram'
  private popTime = -1 // <0: no pop running
  private simTimer = 0
  private simNextStep = 0
  private holdTimer = 0

  private completeCallbacks: (() => void)[] = []
  private stageCallbacks: ((stage: GenStage) => void)[] = []

  onAwake(): void {
    this.build()
    this.reset(this.startProgress)
    this.createEvent('OnStartEvent').bind(() => this.findCamera())
    this.createEvent('UpdateEvent').bind(() => this.update())
    this.createEvent('LateUpdateEvent').bind(() => this.billboard())
  }

  // ------------------------------------------------------------------ public API

  /** Generation progress 0..1. Reaching 1 plays the completion pop. */
  setProgress(p: number): void {
    if (this.stage === 'complete') return
    this.target = clamp01(p)
  }

  /** Current (target) progress 0..1. */
  get progress(): number {
    return this.stage === 'complete' ? 1 : this.target
  }

  get currentStage(): GenStage {
    return this.stage
  }

  /** Back to the hologram state at the given progress (default 0). */
  reset(progress: number = 0): void {
    this.target = this.shown = clamp01(Math.min(progress, 0.999))
    this.popTime = -1
    this.holdTimer = 0
    this.simTimer = 0
    this.simNextStep = this.randomStepDelay()
    this.holoObj.enabled = true
    this.unlitObj.enabled = false
    this.setPivotPose(1, 0, 0)
    this.applyLook(this.shown, 0)
    this.setStage(this.stageFor(this.shown))
  }

  /** Swap the image (e.g. when the pipeline returns the isolated object). */
  setTexture(tex: Texture): void {
    if (!tex) return
    this.texture = tex
    this.holoPass.baseTex = tex
    this.unlitPass.baseTex = tex
    this.layout()
  }

  addOnComplete(cb: () => void): void {
    this.completeCallbacks.push(cb)
  }

  addOnStageChanged(cb: (stage: GenStage) => void): void {
    this.stageCallbacks.push(cb)
  }

  // ------------------------------------------------------------------ setup

  private build(): void {
    this.pivot = global.scene.createSceneObject('GenSprite_Pivot')
    this.pivot.setParent(this.sceneObject)
    this.pivot.layer = this.sceneObject.layer

    const quad = getQuad()
    const make = (name: string, template: Material, z: number) => {
      const obj = global.scene.createSceneObject(name)
      obj.setParent(this.pivot)
      obj.layer = this.sceneObject.layer
      obj.getTransform().setLocalPosition(new vec3(0, 0, z))
      const rmv = obj.createComponent('Component.RenderMeshVisual') as RenderMeshVisual
      rmv.mesh = quad
      // runtime-created visuals otherwise draw in creation order; keep the sprite over HUD behind it
      rmv.setRenderOrder(this.renderOrder + (z > 0 ? 1 : 0))
      const mat = template.clone()
      rmv.mainMaterial = mat
      return { obj, pass: mat.mainPass }
    }
    const unlit = make('Sprite_Unlit', UNLIT_MATERIAL, 0)
    const holo = make('Sprite_Holo', HOLO_MATERIAL, 0.05)
    this.unlitObj = unlit.obj
    this.unlitPass = unlit.pass
    this.holoObj = holo.obj
    this.holoPass = holo.pass

    this.holoPass.holoColor = this.hologramColor
    this.holoPass.lineCount = this.scanlineCount
    this.holoPass.timeOffset = Math.random() * 100
    if (this.texture) {
      this.holoPass.baseTex = this.texture
      this.unlitPass.baseTex = this.texture
    }
    this.layout()
  }

  /** Size the quads from the texture aspect and place them relative to the anchor. */
  private layout(): void {
    const tex = this.texture
    const aspect = tex && tex.getHeight() > 0 ? tex.getWidth() / tex.getHeight() : 1
    this.width = this.height * aspect
    const y = this.anchorBottom ? this.height * 0.5 : 0
    for (const obj of [this.unlitObj, this.holoObj]) {
      const t = obj.getTransform()
      const p = t.getLocalPosition()
      t.setLocalPosition(new vec3(0, y, p.z))
      t.setLocalScale(new vec3(this.width, this.height, 1))
    }
  }

  private findCamera(): void {
    if (this.cameraObject) {
      this.camTransform = this.cameraObject.getTransform()
      return
    }
    const visit = (o: SceneObject): SceneObject => {
      if (o.getComponent('Component.Camera')) return o
      for (let i = 0; i < o.getChildrenCount(); i++) {
        const hit = visit(o.getChild(i))
        if (hit) return hit
      }
      return null
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const cam = visit(global.scene.getRootObject(i))
      if (cam) {
        this.camTransform = cam.getTransform()
        return
      }
    }
    console.warn('[GenProgressSprite] no camera found for billboarding')
  }

  // ------------------------------------------------------------------ per frame

  private update(): void {
    const dt = getDeltaTime()
    if (this.simulateProgress) this.simulate(dt)

    if (this.popTime >= 0) {
      this.updatePop(dt)
      return
    }
    if (this.stage === 'complete') return

    this.shown += (this.target - this.shown) * Math.min(1, dt * this.progressSmoothing)
    if (this.target >= 1 && this.shown > 0.985) {
      this.startPop()
      return
    }
    this.applyLook(this.shown, 0)
    this.setStage(this.stageFor(this.shown))
  }

  private simulate(dt: number): void {
    if (this.stage === 'complete') {
      if (this.popTime >= 0) return
      this.holdTimer += dt
      if (this.holdTimer >= this.loopDelay) this.reset(0)
      return
    }
    this.simTimer += dt
    if (this.simTimer >= this.simNextStep) {
      this.simTimer = 0
      this.simNextStep = this.randomStepDelay()
      // uneven jumps, like a real pipeline reporting progress
      this.setProgress(this.target + 0.03 + Math.random() * 0.09)
    }
  }

  private randomStepDelay(): number {
    // ~12 steps per run on average
    return (this.simulateDuration / 12) * (0.4 + Math.random() * 1.2)
  }

  private stageFor(p: number): GenStage {
    if (p < 0.4) return 'hologram'
    if (p < 0.75) return 'tinted'
    return 'color'
  }

  private setStage(stage: GenStage): void {
    if (stage === this.stage) return
    this.stage = stage
    console.log('[GenProgressSprite] ' + stage + ' (' + Math.round(this.progress * 100) + '%)')
    for (const cb of this.stageCallbacks) cb(stage)
  }

  /** Interpolate the look keyframes for progress p and push them to the hologram shader. */
  private applyLook(p: number, flash: number): void {
    let a = KEYS[0]
    let b = KEYS[KEYS.length - 1]
    for (let i = 0; i < KEYS.length - 1; i++) {
      if (p >= KEYS[i].p && p <= KEYS[i + 1].p) {
        a = KEYS[i]
        b = KEYS[i + 1]
        break
      }
    }
    const t = smooth(clamp01((p - a.p) / Math.max(1e-4, b.p - a.p)))
    const lerp = (x: number, y: number) => x + (y - x) * t
    const s = this.holoPass
    s.holoAmount = lerp(a.holo, b.holo)
    s.colorAmount = lerp(a.color, b.color)
    s.glitchAmount = lerp(a.glitch, b.glitch)
    s.solidity = lerp(a.solid, b.solid)
    s.intensity = lerp(a.intensity, b.intensity)
    s.flash = flash
  }

  // ------------------------------------------------------------------ completion pop

  private startPop(): void {
    this.shown = 1
    this.popTime = 0
    this.setStage('complete')
  }

  private updatePop(dt: number): void {
    this.popTime += dt
    const t = this.popTime

    if (t < CHARGE_TIME) {
      // anticipation: squash down while the hologram whites out
      const k = t / CHARGE_TIME
      this.applyLook(1, k * k)
      this.setPivotPose(1 - 0.15 * smooth(k), 0, 0)
      return
    }

    const u = t - CHARGE_TIME
    if (!this.unlitObj.enabled) {
      // the pop: real sprite appears, hologram layer becomes a fading additive white flash on top
      this.unlitObj.enabled = true
      const s = this.holoPass
      s.holoAmount = 0
      s.glitchAmount = 0
      s.colorAmount = 1
      s.solidity = 0
      for (const cb of this.completeCallbacks) cb()
    }
    this.holoPass.flash = 1
    this.holoPass.intensity = Math.max(0, 1 - u / FLASH_FADE)
    if (u >= FLASH_FADE) this.holoObj.enabled = false

    // springy overshoot from the squash, a little hop, and a yaw wobble for a "3D" feel
    const scale = 1 + 0.25 * Math.exp(-5 * u) * Math.sin(15 * u) - 0.15 * Math.exp(-8 * u)
    const hop = this.height * 0.08 * Math.sin(Math.PI * Math.min(1, u / 0.35))
    const wobble = 0.35 * Math.exp(-4 * u) * Math.sin(12 * u)
    this.setPivotPose(scale, hop, wobble)

    if (u >= SETTLE_TIME) {
      this.setPivotPose(1, 0, 0)
      this.popTime = -1
    }
  }

  private wobbleYaw = 0

  private setPivotPose(scale: number, hop: number, wobbleYaw: number): void {
    const t = this.pivot.getTransform()
    t.setLocalScale(new vec3(scale, scale, scale))
    t.setLocalPosition(new vec3(0, hop, 0))
    this.wobbleYaw = wobbleYaw
  }

  // ------------------------------------------------------------------ billboard

  private billboard(): void {
    if (!this.camTransform) return
    const t = this.pivot.getTransform()
    const toCam = this.camTransform.getWorldPosition().sub(t.getWorldPosition())
    if (this.yawOnlyBillboard) toCam.y = 0
    if (toCam.length < 1e-4) return
    // full-axis: use the camera's up so it also matches head roll and never degenerates looking straight down
    const up = this.yawOnlyBillboard ? vec3.up() : this.camTransform.up
    let rot = quat.lookAt(toCam.normalize(), up)
    if (this.wobbleYaw !== 0) rot = rot.multiply(quat.angleAxis(this.wobbleYaw, vec3.up()))
    t.setWorldRotation(rot)
  }
}
