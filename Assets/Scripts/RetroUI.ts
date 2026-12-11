/**
 * One look for every button in the lens, after the REALITY CLASH poster: a dark glass HUD panel with cut
 * corners, a thin glowing edge and bracket marks either side (like "[ THIS IS NOT A GAME! ]"), labelled in the
 * squared techno font Science Gothic with a soft glow.
 *
 * Put one RetroUI component in the scene (near the top, so it wakes first) with the font and a plain unlit
 * colour material, then build buttons with RetroUI.build(...) or restyle an existing label with
 * RetroUI.styleLabel(...).
 */

export interface RetroPalette {
  /** the glass panel */
  face: vec4
  /** edge, brackets and glow */
  accent: vec4
  /** label colour */
  text: vec4
  /** label glow (outline) colour */
  glow: vec4
  /** optional semi-transparent backdrop behind the hologram frame (non-black for readability) */
  holoBg?: vec4
}

import {HoloButtonFX} from "../YegorFX/HoloButton/HoloButtonFX"

const rgb = (hex: number, a = 1) => new vec4(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, a)

/** Science Gothic metrics (from the TTF, 2000 units per em): H is 1400 tall; advance widths in ems */
const FONT_CAP = 0.7
const FONT_H_ADVANCE = 0.909
const FONT_ADVANCE: {[ch: string]: number} = {
  A: 0.827, B: 0.803, C: 0.804, D: 0.885, E: 0.784, F: 0.733, G: 0.864, H: 0.909, I: 0.332, J: 0.75, K: 0.833,
  L: 0.696, M: 0.993, N: 0.915, O: 0.896, P: 0.783, Q: 0.896, R: 0.831, S: 0.796, T: 0.708, U: 0.848, V: 0.79,
  W: 0.987, X: 0.75, Y: 0.783, Z: 0.715, "0": 0.876, "1": 0.427, "2": 0.825, "3": 0.841, "4": 0.817, "5": 0.769,
  "6": 0.805, "7": 0.689, "8": 0.876, "9": 0.825, " ": 0.309, "!": 0.366, "-": 0.515, ".": 0.338, "'": 0.316, "?": 0.635
}

export const RETRO = {
  /** FIGHT / REMATCH: the orange-gold of "CLASH" */
  primary: {
    face: rgb(0x1a0d06, 0.82),
    accent: rgb(0xffa630),
    text: rgb(0xffe3a3),
    glow: rgb(0xff7a1a, 0.55),
    holoBg: rgb(0x10446b, 0.56)
  } as RetroPalette,
  /** BACK and other secondary actions: the cyan HUD lines */
  secondary: {face: rgb(0x06121f, 0.82), accent: rgb(0x46d8ff), text: rgb(0xf2fbff), glow: rgb(0x2fbfff, 0.5)} as RetroPalette,
  /** warnings (SLOTS FULL): a hot coral-red */
  warning: {face: rgb(0x1f0608, 0.86), accent: rgb(0xff4d3d), text: rgb(0xffe9e6), glow: rgb(0xff2a1a, 0.55)} as RetroPalette,
  /** every action button is this size (cm), so FIGHT, REMATCH and BACK all match */
  buttonW: 14,
  buttonH: 5,
  /** the labels that share one text size on the action buttons */
  buttonLabels: ["FIGHT!", "FIGHT", "REMATCH", "BACK"],
  /** label cap height as a share of the button height (smaller if the longest label needs it) */
  textHeight: 0.34,
  /** horizontal room kept free on each side of the label, as a share of the button height */
  textPadding: 0.35
}

export class RetroButtonVisual {
  root: SceneObject
  text: Text | null = null
  /** Yegor's hologram frame (replaces the panel when RetroUI.holoStyle is on) */
  holo: HoloButtonFX | null = null
  private shownFight: boolean | null = null
  private mats: {[part: string]: Material} = {}
  private palette: RetroPalette

  constructor(root: SceneObject, mats: {[part: string]: Material}, palette: RetroPalette) {
    this.root = root
    this.mats = mats
    this.palette = palette
  }

  /** alpha fades the whole button; hover 0..1 lights the panel and edge up */
  setPalette(p: RetroPalette, alpha = 1, hover = 0) {
    this.palette = p
    if (this.holo) {
      this.holo.setOpacity(alpha)
      this.holo.setHover(hover > 0.5)
    }
    const set = (k: string, c: vec4, a: number) => {
      if (this.mats[k]) this.mats[k].mainPass.baseColor = new vec4(c.x, c.y, c.z, Math.min(1, c.w * a))
    }
    const lit = (c: vec4, t: number) => new vec4(c.x + (p.accent.x - c.x) * t, c.y + (p.accent.y - c.y) * t, c.z + (p.accent.z - c.z) * t, c.w)
    set("glow", p.accent, alpha * (0.12 + 0.2 * hover))
    set("face", lit(p.face, 0.12 * hover), alpha)
    if (p.holoBg) set("holoBg", lit(p.holoBg, 0.16 * hover), alpha)
    set("edge", p.accent, alpha * (0.85 + 0.15 * hover))
    set("brackets", p.accent, alpha)
    if (this.text && this.text.textFill) this.text.textFill.color = new vec4(p.text.x, p.text.y, p.text.z, alpha)
    // the font only ships a regular weight: an outline halfway between text and glow makes it read bold and glowing
    if (this.text && this.text.outlineSettings && this.text.outlineSettings.fill)
      this.text.outlineSettings.fill.color = new vec4(
        (p.text.x + p.glow.x) / 2,
        (p.text.y + p.glow.y) / 2,
        (p.text.z + p.glow.z) / 2,
        alpha
      )
  }

  /** While the label reads FIGHT, show Yegor's fire FIGHT image instead of the text (cheap: only acts on change) */
  syncLabel() {
    if (!this.holo || !this.text || !RetroUI.instance || !RetroUI.instance.fightLabel || !RetroUI.instance.useFightLabel) return
    const fight = this.text.text.toUpperCase().replace(/[^A-Z]/g, "") == "FIGHT"
    if (fight === this.shownFight) return
    this.shownFight = fight
    this.holo.setLabelTexture(fight ? RetroUI.instance.fightLabel : null)
    this.text.enabled = !fight
  }
}

@component
export class RetroUI extends BaseScriptComponent {
  @input
  @hint("The font for every button label (Science Gothic)")
  font: Font

  @input
  @hint("Plain unlit colour material (baseColor) to clone for the button panels, e.g. StandUnlitMat")
  solidMaterial: Material

  @input
  @hint("Yegor's hologram button frames (HoloButtonFX) instead of the dark chamfered panels")
  holoStyle: boolean = true

  @input
  @allowUndefined
  @hint("Shown in place of the text whenever a button reads FIGHT (btn_text_fight)")
  fightLabel: Texture

  @input
  @hint("Use the FIGHT image above instead of text. Off = FIGHT gets the same solid text as every other button (the image reads too see-through)")
  useFightLabel: boolean = false

  static instance: RetroUI | null = null
  private visuals: RetroButtonVisual[] = []

  onAwake() {
    RetroUI.instance = this
    this.createEvent("UpdateEvent").bind(() => {
      this.visuals = this.visuals.filter((v) => v.root && !isNull(v.root))
      for (const v of this.visuals) v.syncLabel()
    })
  }

  /** Yegor's flickering hologram frame around a w x h button (the frame art has a margin, so it's drawn larger) */
  static holoFrame(root: SceneObject, w: number, h: number, renderOrder: number, overlay: boolean): HoloButtonFX {
    const o = global.scene.createSceneObject("HoloFrame")
    o.setParent(root)
    const fx = o.createComponent(HoloButtonFX.getTypeName()) as HoloButtonFX
    fx.size = new vec2(w * 1.25, h * 1.4)
    fx.offset = new vec3(0, 0, -0.02)
    fx.autoHookInteractable = false
    fx.labelScale = 1.1
    fx.renderOrder = renderOrder
    fx.overlay = overlay
    fx.refresh()
    return fx
  }

  /**
   * A HUD button panel of w x h cm under parent, facing +z (brackets sit just outside it), with a label
   * sized to fit every string in labels at the same size.
   */
  static build(
    parent: SceneObject,
    w: number,
    h: number,
    palette: RetroPalette,
    labels: string[] = [],
    renderOrder = 20,
    name = "RetroButton",
    overlay = false
  ): RetroButtonVisual {
    const root = global.scene.createSceneObject(name)
    root.setParent(parent)
    const edge = Math.max(0.08, h * 0.045)
    const cut = h * 0.28 // corner chamfer
    const mats: {[k: string]: Material} = {}
    const part = (k: string, mesh: RenderMesh, z: number, order: number) => {
      const o = global.scene.createSceneObject("HUD " + k)
      o.setParent(root)
      o.getTransform().setLocalPosition(new vec3(0, 0, z))
      const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      v.mesh = mesh
      v.setRenderOrder(order)
      const m = RetroUI.solid()
      if (m && overlay) m.mainPass.depthTest = false
      if (m) {
        v.mainMaterial = m
        mats[k] = m
      }
    }
    const holo = RetroUI.instance && RetroUI.instance.holoStyle
    const g = edge * 2
    if (!holo) {
    part("glow", RetroUI.ring(RetroUI.chamfer(w + 2 * g, h + 2 * g, cut + g * 0.6), RetroUI.chamfer(w, h, cut)), -0.06, renderOrder)
    part("face", RetroUI.fan(RetroUI.chamfer(w, h, cut)), -0.04, renderOrder + 1)
    part("edge", RetroUI.ring(RetroUI.chamfer(w, h, cut), RetroUI.chamfer(w - 2 * edge, h - 2 * edge, cut - edge * 0.6)), -0.02, renderOrder + 2)
    part("brackets", RetroUI.brackets(w, h, edge), -0.02, renderOrder + 2)
    } else if (palette.holoBg) {
      part("holoBg", RetroUI.fan(RetroUI.chamfer(w * 1.05, h * 1.08, h * 0.28)), -0.06, renderOrder - 1)
    }
    const vis = new RetroButtonVisual(root, mats, palette)
    if (holo) {
      vis.holo = RetroUI.holoFrame(root, w, h, renderOrder, overlay)
      RetroUI.instance.visuals.push(vis)
    }
    if (labels.length) {
      const to = global.scene.createSceneObject("HUD label")
      to.setParent(root)
      to.getTransform().setLocalPosition(new vec3(0, 0, 0.05))
      const t = to.createComponent("Component.Text") as Text
      t.setRenderOrder(renderOrder + 4)
      if (overlay) t.depthTest = false
      RetroUI.styleLabel(t, w, h, labels)
      vis.text = t
    }
    vis.setPalette(palette)
    return vis
  }

  /** A HUD panel of w x h cm (dark face, accent edge and corner brackets) facing +z, for backgrounds behind other UI */
  static panel(parent: SceneObject, w: number, h: number, palette: RetroPalette, renderOrder = 10, name = "RetroPanel"): SceneObject {
    const root = global.scene.createSceneObject(name)
    root.setParent(parent)
    root.layer = parent.layer
    const edge = 0.12
    const cut = Math.min(w, h) * 0.06
    const g = edge * 3
    const part = (mesh: RenderMesh, z: number, order: number, c: vec4) => {
      const o = global.scene.createSceneObject("HUD part")
      o.setParent(root)
      o.layer = parent.layer
      o.getTransform().setLocalPosition(new vec3(0, 0, z))
      const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      v.mesh = mesh
      v.setRenderOrder(order)
      const m = RetroUI.solid()
      if (m) {
        m.mainPass.baseColor = c
        v.mainMaterial = m
      }
    }
    const a = palette.accent
    part(RetroUI.ring(RetroUI.chamfer(w + 2 * g, h + 2 * g, cut + g * 0.6), RetroUI.chamfer(w, h, cut)), -0.06, renderOrder, new vec4(a.x, a.y, a.z, 0.14))
    part(RetroUI.fan(RetroUI.chamfer(w, h, cut)), -0.04, renderOrder + 1, palette.face)
    part(RetroUI.ring(RetroUI.chamfer(w, h, cut), RetroUI.chamfer(w - 2 * edge, h - 2 * edge, cut - edge * 0.6)), -0.02, renderOrder + 2, new vec4(a.x, a.y, a.z, 0.9))
    part(RetroUI.brackets(w, h, edge), -0.02, renderOrder + 2, a)
    return root
  }

  /**
   * The techno font, upper case, a soft glow, and one size that makes every label in labels fit the
   * w x h button: cap height RETRO.textHeight of h at most, with RETRO.textPadding * h kept clear at each end.
   */
  static styleLabel(t: Text, w: number, h: number, labels: string[]) {
    const ui = RetroUI.instance
    if (ui && ui.font) t.font = ui.font
    t.capitalizationOverride = CapitalizationOverride.AllUpper
    t.horizontalAlignment = HorizontalAlignment.Center
    t.verticalAlignment = VerticalAlignment.Center
    t.horizontalOverflow = HorizontalOverflow.Overflow
    t.verticalOverflow = VerticalOverflow.Overflow
    t.sizeToFit = false
    t.letterSpacing = 0
    if (t.outlineSettings) {
      t.outlineSettings.enabled = true
      t.outlineSettings.size = 0.07
    }
    if (t.dropshadowSettings) t.dropshadowSettings.enabled = false
    // size from the font's own metrics (getBoundingBox is rate-limited per frame, so it's used once, to calibrate)
    let widest = 0
    for (const l of labels.length ? labels : [t.text]) widest = Math.max(widest, RetroUI.emWidth(l))
    const em = RetroUI.cmPerSizeUnit(t)
    if (em <= 0 || widest <= 0) return
    const byH = (h * RETRO.textHeight) / (FONT_CAP * em)
    const byW = Math.max(0.1, w - 2 * RETRO.textPadding * h) / (widest * em)
    t.size = Math.max(1, Math.floor(Math.min(byH, byW)))
  }

  /** Width (cm) of a button h cm tall that fits label at the size styleLabel gives it, padding included */
  static widthFor(t: Text, label: string, h: number): number {
    const em = RetroUI.cmPerSizeUnit(t)
    if (em <= 0) return RETRO.buttonW
    const size = Math.max(1, Math.floor((h * RETRO.textHeight) / (FONT_CAP * em)))
    return RetroUI.emWidth(label) * em * size + 2 * RETRO.textPadding * h
  }

  /** Width of a label in ems (upper case) */
  static emWidth(label: string): number {
    let w = 0
    for (const ch of label.toUpperCase()) w += FONT_ADVANCE[ch] !== undefined ? FONT_ADVANCE[ch] : 0.82
    return w
  }

  private static emCache = -1
  /** cm of em per unit of Text.size. The bounding box is the line box, so measure the width difference of
   *  HHHHH and H instead: exactly four advances of H. Done once (getBoundingBox is rate-limited). */
  private static cmPerSizeUnit(t: Text): number {
    if (RetroUI.emCache > 0) return RetroUI.emCache
    const keep = t.text,
      keepSize = t.size,
      outline = t.outlineSettings ? t.outlineSettings.enabled : false
    if (t.outlineSettings) t.outlineSettings.enabled = false
    t.size = 100
    let one: Rect = null,
      five: Rect = null
    try {
      t.text = "H"
      one = t.getBoundingBox()
      t.text = "HHHHH"
      five = t.getBoundingBox()
    } catch (e) {
      one = five = null
    }
    t.text = keep
    t.size = keepSize
    if (t.outlineSettings) t.outlineSettings.enabled = outline
    const d = one && five ? five.right - five.left - (one.right - one.left) : 0
    if (d > 0) {
      RetroUI.emCache = d / (4 * FONT_H_ADVANCE * 100)
      print(`[RetroUI] text scale: ${RetroUI.emCache.toFixed(5)} cm of em per size unit`)
    }
    return RetroUI.emCache
  }

  static solid(): Material | null {
    const ui = RetroUI.instance
    if (!ui || !ui.solidMaterial) return null
    const m = ui.solidMaterial.clone()
    m.mainPass.blendMode = BlendMode.Normal
    m.mainPass.twoSided = true
    m.mainPass.depthWrite = false
    return m
  }

  /** The 8 corners of a w x h rectangle with c cut off each corner at 45 degrees, counter-clockwise */
  static chamfer(w: number, h: number, c: number): vec2[] {
    const x = w / 2,
      y = h / 2
    c = Math.max(0, Math.min(c, x, y))
    return [
      new vec2(-x + c, -y), new vec2(x - c, -y), new vec2(x, -y + c), new vec2(x, y - c),
      new vec2(x - c, y), new vec2(-x + c, y), new vec2(-x, y - c), new vec2(-x, -y + c)
    ]
  }

  /** A filled convex polygon */
  static fan(p: vec2[]): RenderMesh {
    const v: vec2[] = [new vec2(0, 0)].concat(p)
    const idx: number[] = []
    for (let i = 0; i < p.length; i++) idx.push(0, 1 + i, 1 + ((i + 1) % p.length))
    return RetroUI.mesh(v, idx)
  }

  /** The band between two polygons with matching corners (outer and inner) */
  static ring(outer: vec2[], inner: vec2[]): RenderMesh {
    const n = outer.length
    const idx: number[] = []
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      idx.push(i, j, n + j, i, n + j, n + i)
    }
    return RetroUI.mesh(outer.concat(inner), idx)
  }

  /** "[" and "]" just outside the left and right ends: an upright bar with short ticks pointing inward */
  static brackets(w: number, h: number, edge: number): RenderMesh {
    const t = edge * 1.4
    const gap = edge * 4.5
    const bh = h * 0.42
    const tick = h * 0.16
    const rects: number[][] = []
    for (const s of [-1, 1]) {
      const xo = s * (w / 2 + gap) // outer edge of the bar
      const xi = xo - s * t
      rects.push([Math.min(xo, xi), -bh, Math.max(xo, xi), bh])
      const xt = xo - s * (t + tick)
      rects.push([Math.min(xi, xt), bh - t, Math.max(xi, xt), bh])
      rects.push([Math.min(xi, xt), -bh, Math.max(xi, xt), -bh + t])
    }
    const v: vec2[] = []
    const idx: number[] = []
    for (const [l, b, r, tp] of rects) {
      const i = v.length
      v.push(new vec2(l, b), new vec2(r, b), new vec2(r, tp), new vec2(l, tp))
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
    return RetroUI.mesh(v, idx)
  }

  private static mesh(pts: vec2[], idx: number[]): RenderMesh {
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16
    const v: number[] = []
    for (const p of pts) v.push(p.x, p.y, 0, 0, 0, 1, 0, 0)
    b.appendVerticesInterleaved(v)
    b.appendIndices(idx)
    b.updateMesh()
    return b.getMesh()
  }
}


/**
 * A HUD health bar w x h cm facing +z: dark face, accent edge, an accent fill from the left and a pale
 * "damage" trail that catches up with the fill after a hit. setFraction(0..1); call update(dt) every frame.
 */
export class HudBar {
  root: SceneObject
  private fill: Transform
  private trail: Transform
  private shown = 1
  private target = 1
  private trailF = 1
  private hold = 0

  constructor(parent: SceneObject, w: number, h: number, palette: RetroPalette, name = "HudBar") {
    this.root = RetroUI.panel(parent, w, h, palette, 40, name)
    const inset = 0.28
    const fw = w - 2 * inset,
      fh = h - 2 * inset
    const rect = RetroUI.fan([new vec2(0, -fh / 2), new vec2(fw, -fh / 2), new vec2(fw, fh / 2), new vec2(0, fh / 2)])
    const part = (z: number, order: number, c: vec4): Transform => {
      const o = global.scene.createSceneObject(name + " fill")
      o.setParent(this.root)
      o.layer = this.root.layer
      const t = o.getTransform()
      t.setLocalPosition(new vec3(-fw / 2, 0, z))
      const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      v.mesh = rect
      v.setRenderOrder(order)
      const m = RetroUI.solid()
      if (m) {
        m.mainPass.baseColor = c
        v.mainMaterial = m
      }
      return t
    }
    const a = palette.accent
    this.trail = part(-0.015, 44, new vec4(1, 1, 1, 0.55))
    this.fill = part(-0.01, 45, new vec4(a.x, a.y, a.z, 1))
  }

  setFraction(f: number, instant = false) {
    f = Math.max(0, Math.min(1, f))
    if (f < this.target) this.hold = 0.45 // the trail waits a moment, then slides down
    this.target = f
    if (instant) this.shown = this.trailF = f
    this.apply()
  }

  update(dt: number) {
    this.shown += (this.target - this.shown) * (1 - Math.exp(-14 * dt))
    if (this.hold > 0) this.hold -= dt
    else this.trailF += (this.shown - this.trailF) * (1 - Math.exp(-4 * dt))
    if (this.trailF < this.shown) this.trailF = this.shown
    this.apply()
  }

  private apply() {
    this.fill.setLocalScale(new vec3(Math.max(0.0001, this.shown), 1, 1))
    this.trail.setLocalScale(new vec3(Math.max(0.0001, this.trailF), 1, 1))
  }
}
