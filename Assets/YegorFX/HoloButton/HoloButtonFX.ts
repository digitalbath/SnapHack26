/**
 * HoloButtonFX — drop-in holographic HUD overlay for any button.
 *
 * Add this component to a button object (or any SceneObject) and it builds a stack of
 * additive, flickering hologram layers (rectangular or circular cyberpunk frame) around it.
 * Every layer pulses in visibility at its own rate, with random flicker / dropouts / surges and
 * faint scanlines; each button gets a random time offset so a row of buttons never pulses in sync.
 *
 * PORTABLE: copy the whole `HoloButton` folder into another project's Assets. It has no other
 * dependencies (its shader, material and textures are loaded by relative path, the quad mesh is
 * generated in code), so the component works with no wiring at all.
 *
 * Hover / press:
 *  - If the object (or its parent) has a Spectacles Interaction Kit `Interactable`, hover and
 *    trigger are hooked up automatically (no SIK import needed — duck-typed).
 *  - Otherwise call `setHover(true/false)` and `press()` from your own button script.
 *
 * Optional label: set `labelTexture` (e.g. button text on black or transparent) and it is drawn in
 * front of the frame with the logo-style treatment — interlaced fields, rolling scanlines, a
 * sweeping highlight band, RGB split and random glitch-slice bursts (own time offset per button).
 *
 * Specs note: additive blending — black / transparent pixels are invisible, bright cyan glows.
 *
 * Combined lens changes: no circle textures (CIRCLE_LAYERS = RECT_LAYERS), plus setOpacity(),
 * setLabelTexture(), renderOrder and overlay (used by RetroUI).
 */

const LAYER_MATERIAL = requireAsset('./HoloButtonLayer.mat') as Material
const LABEL_MATERIAL = requireAsset('./HoloButtonLabel.mat') as Material
const RECT_LAYERS = [
  requireAsset('./Textures/rect_btn_0.png'),
  requireAsset('./Textures/rect_btn_1.png'),
  requireAsset('./Textures/rect_btn_2.png'),
] as Texture[]
// Combined lens: only rectangular buttons are used, so the circle textures (4.4 MB) were left out.
const CIRCLE_LAYERS = RECT_LAYERS

/** Layer 0 = steady anchor shape; higher layers pulse faster and flicker harder. */
const LAYER_PRESETS = [
  { speed: 0.25, minVis: 0.45, maxVis: 1.0, flicker: 0.2 },
  { speed: 0.41, minVis: 0.05, maxVis: 1.0, flicker: 0.5 },
  { speed: 0.59, minVis: 0.0, maxVis: 0.92, flicker: 0.65 },
]

/** Spacing between stacked layers (local units) so they never z-fight. */
const LAYER_SPACING = 0.05

let sharedQuad: RenderMesh = null

/** 1x1 quad in the XY plane facing +Z, UV (0,0) bottom-left. Built once, shared by all buttons. */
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

interface Layer {
  pass: Pass
  minVis: number
  /** Label layers have no visibility pulse, only intensity. */
  isLabel?: boolean
}

@component
export class HoloButtonFX extends BaseScriptComponent {
  @input
  @widget(new ComboBoxWidget([new ComboBoxItem('Rectangle', 'rect'), new ComboBoxItem('Circle', 'circle')]))
  shape: string = 'rect'

  @input
  @hint("Fit the effect to this object's visual bounds (RenderMeshVisual, Text, ...) instead of a fixed size")
  autoFit: boolean = false

  @input
  @showIf('autoFit', true)
  @hint('Scale on top of the fitted bounds (>1 puts the frame around the button)')
  fitPadding: number = 1.2

  @input
  @showIf('autoFit', false)
  @hint('Width / height in local units (cm). Circle uses the larger side.')
  size: vec2 = new vec2(16, 9)

  @input
  @hint("Local offset of the effect. +Z pushes it in front of the button (with Auto Fit: in front of the visual's front face)")
  offset: vec3 = new vec3(0, 0, 0.3)

  @input
  @widget(new ColorWidget())
  tint: vec4 = new vec4(1, 1, 1, 1)

  @input
  intensity: number = 1

  @input
  @hint('Multiplier for the pulse speed of all layers')
  speed: number = 1

  @input
  @hint('Multiplier for random flicker / dropouts (0 = smooth pulse only)')
  flicker: number = 1

  @input
  @hint('Random time offset (and slight speed variation) per button, so buttons never pulse in sync')
  randomTimeOffset: boolean = true

  @input
  @allowUndefined
  @hint('Optional custom layer textures, back to front. Empty = built-in rect / circle set')
  customLayers: Texture[] = []

  @input
  @allowUndefined
  @hint('Optional label image (text on black / transparent) drawn in front with a glitchy hologram treatment')
  labelTexture: Texture

  @input
  @showIf('labelTexture')
  @hint('Label width relative to the frame width (height follows the image aspect)')
  labelScale: number = 1

  @input
  @showIf('labelTexture')
  labelIntensity: number = 1.3

  @input
  @showIf('labelTexture')
  @hint('Strength of the glitch-slice bursts (0 = none)')
  labelGlitch: number = 0.06

  @input
  @showIf('labelTexture')
  @hint('Scanline count across the label')
  labelLineCount: number = 160

  @input
  @hint('Auto-hook hover / press to a SIK Interactable on this object or its parent')
  autoHookInteractable: boolean = true

  @input
  @hint('Brightness multiplier while hovered (layers also stop fading out)')
  hoverBoost: number = 1.6

  @input
  @hint('Peak brightness multiplier of the press flash')
  pressFlash: number = 3

  /** Combined lens: render order for every layer (label = +1), and draw over everything (overlays) */
  renderOrder = 0
  overlay = false

  private opacity = 1
  private root: SceneObject = null
  private layers: Layer[] = []
  private hoverTarget = 0
  private hoverAmount = 0
  private flash = 0
  private dirty = false

  onAwake(): void {
    // Build on start so visuals we may auto-fit to have their bounds ready
    this.createEvent('OnStartEvent').bind(() => {
      this.build()
      if (this.autoHookInteractable) this.hookInteractable()
    })
    this.createEvent('UpdateEvent').bind(() => this.animate())
  }

  onDestroy(): void {
    if (this.root && !isNull(this.root)) this.root.destroy()
  }

  // ------------------------------------------------------------------ public API

  /** Hover highlight on / off (smoothly brightens and steadies all layers). */
  setHover(on: boolean): void {
    this.hoverTarget = on ? 1 : 0
  }

  /** Short bright flash, e.g. on button press. */
  press(): void {
    this.flash = 1
  }

  /** Combined lens: 0..1 fade of the whole button (additive, so this scales brightness). */
  setOpacity(a: number): void {
    a = Math.max(0, Math.min(1, a))
    if (Math.abs(a - this.opacity) < 0.002) return
    this.opacity = a
    this.dirty = true
  }

  /** Combined lens: swap the label image (null = no label) and rebuild. */
  setLabelTexture(tex: Texture | null): void {
    this.labelTexture = tex
    this.build()
  }

  /** Show / hide the effect. */
  setVisible(on: boolean): void {
    if (this.root) this.root.enabled = on
  }

  /** Rebuild after changing shape / size / textures / look at runtime. */
  refresh(): void {
    this.build()
  }

  // ------------------------------------------------------------------ build

  private build(): void {
    if (this.root && !isNull(this.root)) this.root.destroy()
    this.layers = []

    const textures =
      this.customLayers && this.customLayers.length > 0
        ? this.customLayers
        : this.shape === 'circle'
          ? CIRCLE_LAYERS
          : RECT_LAYERS
    if (!LAYER_MATERIAL || textures.some((t) => !t)) {
      console.error('[HoloButtonFX] missing HoloButtonLayer.mat or layer textures next to HoloButtonFX.ts')
      return
    }

    // Size + placement
    let w = this.size.x
    let h = this.size.y
    let center = new vec3(0, 0, 0)
    if (this.autoFit) {
      const visual = this.sceneObject.getComponent('Component.BaseMeshVisual') as BaseMeshVisual
      if (visual) {
        const mn = visual.localAabbMin()
        const mx = visual.localAabbMax()
        w = (mx.x - mn.x) * this.fitPadding
        h = (mx.y - mn.y) * this.fitPadding
        center = new vec3((mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5, mx.z)
      } else {
        console.warn('[HoloButtonFX] autoFit: no visual on ' + this.sceneObject.name + ', using size')
      }
    }
    if (this.shape === 'circle' && !(this.customLayers && this.customLayers.length > 0)) {
      w = h = Math.max(w, h)
    }

    this.root = global.scene.createSceneObject('HoloButtonFX')
    this.root.setParent(this.sceneObject)
    this.root.layer = this.sceneObject.layer
    this.root.getTransform().setLocalPosition(center.add(this.offset))

    const quad = getQuad()
    const rand = this.randomTimeOffset
    const buttonSpeed = rand ? 0.85 + Math.random() * 0.3 : 1

    textures.forEach((tex, i) => {
      const preset = LAYER_PRESETS[Math.min(i, LAYER_PRESETS.length - 1)]
      const obj = global.scene.createSceneObject('Layer_' + i)
      obj.setParent(this.root)
      obj.layer = this.sceneObject.layer
      const t = obj.getTransform()
      t.setLocalPosition(new vec3(0, 0, i * LAYER_SPACING))
      t.setLocalScale(new vec3(w, h, 1))

      const rmv = obj.createComponent('Component.RenderMeshVisual') as RenderMeshVisual
      rmv.mesh = quad
      rmv.setRenderOrder(this.renderOrder)
      const mat = LAYER_MATERIAL.clone()
      if (this.overlay) mat.mainPass.depthTest = false
      rmv.mainMaterial = mat

      const p = mat.mainPass
      p.baseTex = tex
      p.tint = this.tint
      p.intensity = this.intensity
      p.speed = preset.speed * this.speed * buttonSpeed * (rand ? 0.9 + Math.random() * 0.2 : 1)
      // phase also seeds the shader's random flicker, so a random phase = independent dropouts too
      p.phase = rand ? Math.random() : i * 0.31
      p.minVisibility = preset.minVis
      p.maxVisibility = preset.maxVis
      p.flickerAmount = Math.max(0, Math.min(1, preset.flicker * this.flicker))
      p.lineCount = 180
      this.layers.push({ pass: p, minVis: preset.minVis })
    })

    if (this.labelTexture) this.buildLabel(quad, w, textures.length * LAYER_SPACING + LAYER_SPACING)
    this.dirty = true
  }

  private buildLabel(quad: RenderMesh, frameWidth: number, z: number): void {
    if (!LABEL_MATERIAL) {
      console.error('[HoloButtonFX] missing HoloButtonLabel.mat next to HoloButtonFX.ts')
      return
    }
    const tex = this.labelTexture
    const aspect = tex.getWidth() > 0 && tex.getHeight() > 0 ? tex.getWidth() / tex.getHeight() : 16 / 9
    const lw = frameWidth * this.labelScale
    const obj = global.scene.createSceneObject('Label')
    obj.setParent(this.root)
    obj.layer = this.sceneObject.layer
    const t = obj.getTransform()
    t.setLocalPosition(new vec3(0, 0, z))
    t.setLocalScale(new vec3(lw, lw / aspect, 1))

    const rmv = obj.createComponent('Component.RenderMeshVisual') as RenderMeshVisual
    rmv.mesh = quad
    rmv.setRenderOrder(this.renderOrder + 1)
    const mat = LABEL_MATERIAL.clone()
    if (this.overlay) mat.mainPass.depthTest = false
    rmv.mainMaterial = mat
    const p = mat.mainPass
    p.baseTex = tex
    p.tint = this.tint
    p.intensity = this.labelIntensity
    p.glitchAmount = this.labelGlitch
    p.lineCount = this.labelLineCount
    p.scrollSpeed = 1.5
    p.interlaceRate = 12
    p.sweepSpeed = 0.35
    // shifts the glitch-burst / flicker / sweep timeline so labels never glitch in sync
    p.timeOffset = this.randomTimeOffset ? Math.random() * 100 : 0
    this.layers.push({ pass: p, minVis: 0, isLabel: true })
  }

  // ------------------------------------------------------------------ hover / press

  private animate(): void {
    if (this.layers.length === 0) return
    const dt = getDeltaTime()
    this.hoverAmount += (this.hoverTarget - this.hoverAmount) * Math.min(1, dt * 10)
    if (Math.abs(this.hoverTarget - this.hoverAmount) < 0.001) this.hoverAmount = this.hoverTarget
    this.flash = Math.max(0, this.flash - dt / 0.35)

    const active = this.hoverAmount > 0 || this.flash > 0
    if (!active && !this.dirty) return // idle: the shader does all the animation
    this.dirty = active // one more write after going idle to restore base values

    const k = (1 + (this.hoverBoost - 1) * this.hoverAmount + (this.pressFlash - 1) * this.flash * this.flash) * this.opacity
    for (const l of this.layers) {
      if (l.isLabel) {
        l.pass.intensity = this.labelIntensity * k
        continue
      }
      l.pass.intensity = this.intensity * k
      l.pass.minVisibility = l.minVis + (Math.max(l.minVis, 0.8) - l.minVis) * this.hoverAmount
    }
  }

  /** Duck-typed SIK Interactable hookup (onHoverEnter / onHoverExit / onTriggerStart events). */
  private hookInteractable(): void {
    const candidates = [this.sceneObject, this.sceneObject.getParent()]
    for (const obj of candidates) {
      if (!obj) continue
      for (const sc of obj.getComponents('Component.ScriptComponent') as any[]) {
        if (sc && sc !== this && sc.onHoverEnter && typeof sc.onHoverEnter.add === 'function' && sc.onTriggerStart) {
          sc.onHoverEnter.add(() => this.setHover(true))
          if (sc.onHoverExit) sc.onHoverExit.add(() => this.setHover(false))
          sc.onTriggerStart.add(() => this.press())
          return
        }
      }
    }
  }
}
