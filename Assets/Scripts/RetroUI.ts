/**
 * One retro arcade look for every button in the lens: a chunky block with pixel-notched corners, a black
 * outline, a light top edge, a dark bottom edge and a hard drop shadow, labelled in the Silkscreen pixel font.
 *
 * Put one RetroUI component in the scene (near the top, so it wakes first) with the font and a plain unlit
 * colour material, then build buttons with RetroUI.build(...) or restyle an existing label with
 * RetroUI.styleLabel(...).
 */

export interface RetroPalette {
  face: vec4
  light: vec4
  dark: vec4
  text: vec4
}

const rgb = (hex: number, a = 1) => new vec4(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, a)

/** Silkscreen metrics (from the TTF, units per em 1000): cap height and advance widths in ems */
const SILKSCREEN_CAP = 0.625 // glyph H is 625 units tall (OS/2 capHeight says 700, but the glyphs don't)
const SILKSCREEN_ADVANCE: {[ch: string]: number} = {
  " ": 0.5, "!": 0.375, ".": 0.375, "'": 0.375, I: 0.375,
  E: 0.625, F: 0.625, L: 0.625, T: 0.625, Z: 0.625, "1": 0.625, "-": 0.625,
  M: 0.875, N: 0.875, V: 0.875, W: 0.875, X: 0.875, Y: 0.875
}

export const RETRO = {
  /** FIGHT / REMATCH */
  primary: {face: rgb(0xe53935), light: rgb(0xff8a65), dark: rgb(0x8e1612), text: rgb(0xfff4b8)} as RetroPalette,
  /** BACK and other secondary actions */
  secondary: {face: rgb(0x2e3fa8), light: rgb(0x6a84ff), dark: rgb(0x161e5c), text: rgb(0xffffff)} as RetroPalette,
  /** mode menu, not selected */
  idle: {face: rgb(0x22263e), light: rgb(0x4a5280), dark: rgb(0x101222), text: rgb(0xe8ecff)} as RetroPalette,
  /** mode menu, finger hovering */
  hover: {face: rgb(0x3c4aa0), light: rgb(0x7d8cff), dark: rgb(0x1c2358), text: rgb(0xffffff)} as RetroPalette,
  /** mode menu, the active mode */
  selected: {face: rgb(0xffc93c), light: rgb(0xffec9a), dark: rgb(0xb88010), text: rgb(0x1a1208)} as RetroPalette,
  outline: rgb(0x0b0810),
  shadow: rgb(0x000000, 0.55),
  /** label cap height as a share of the button height, the same on every button */
  textHeight: 0.34,
  /** horizontal room kept free on each side of the label, as a share of the button height */
  textPadding: 0.45
}

export class RetroButtonVisual {
  root: SceneObject
  text: Text | null = null
  private mats: {[part: string]: Material} = {}
  private palette: RetroPalette

  constructor(root: SceneObject, mats: {[part: string]: Material}, palette: RetroPalette) {
    this.root = root
    this.mats = mats
    this.palette = palette
  }

  /** alpha fades the whole button; hover 0..1 brightens the face toward its light edge */
  setPalette(p: RetroPalette, alpha = 1, hover = 0) {
    this.palette = p
    const mix = (a: vec4, b: vec4, t: number) => new vec4(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t, 1)
    const set = (k: string, c: vec4, a: number) => {
      if (this.mats[k]) this.mats[k].mainPass.baseColor = new vec4(c.x, c.y, c.z, c.w * a)
    }
    set("shadow", RETRO.shadow, alpha)
    set("outline", RETRO.outline, alpha)
    set("face", mix(p.face, p.light, hover * 0.45), alpha)
    set("light", p.light, alpha)
    set("dark", p.dark, alpha)
    if (this.text && this.text.textFill) this.text.textFill.color = new vec4(p.text.x, p.text.y, p.text.z, alpha)
    if (this.text && this.text.outlineSettings && this.text.outlineSettings.fill)
      this.text.outlineSettings.fill.color = new vec4(RETRO.outline.x, RETRO.outline.y, RETRO.outline.z, alpha)
  }
}

@component
export class RetroUI extends BaseScriptComponent {
  @input
  @hint("The pixel font for every button label (Silkscreen)")
  font: Font

  @input
  @hint("Plain unlit colour material (baseColor) to clone for the button blocks, e.g. StandUnlitMat")
  solidMaterial: Material

  static instance: RetroUI | null = null

  onAwake() {
    RetroUI.instance = this
  }

  /**
   * A retro button block of w x h cm (the face; outline and shadow sit outside it) under parent, facing +z,
   * with a label sized to fit every string in labels at the same size.
   */
  static build(
    parent: SceneObject,
    w: number,
    h: number,
    palette: RetroPalette,
    labels: string[] = [],
    renderOrder = 20,
    name = "RetroButton"
  ): RetroButtonVisual {
    const root = global.scene.createSceneObject(name)
    root.setParent(parent)
    const b = h * 0.12 // outline thickness = one "pixel"
    const band = h * 0.16
    const mats: {[k: string]: Material} = {}
    const part = (k: string, mesh: RenderMesh, x: number, y: number, z: number, order: number) => {
      const o = global.scene.createSceneObject("Retro " + k)
      o.setParent(root)
      o.getTransform().setLocalPosition(new vec3(x, y, z))
      const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      v.mesh = mesh
      v.setRenderOrder(order)
      const m = RetroUI.solid()
      if (m) {
        v.mainMaterial = m
        mats[k] = m
      }
    }
    part("shadow", RetroUI.notched(w + 2 * b, h + 2 * b, b), b * 0.9, -b * 0.9, -0.06, renderOrder)
    part("outline", RetroUI.notched(w + 2 * b, h + 2 * b, b), 0, 0, -0.04, renderOrder + 1)
    part("face", RetroUI.rect(w, h), 0, 0, -0.02, renderOrder + 2)
    part("light", RetroUI.rect(w, band), 0, h / 2 - band / 2, 0, renderOrder + 3)
    part("dark", RetroUI.rect(w, band), 0, -h / 2 + band / 2, 0, renderOrder + 3)
    const vis = new RetroButtonVisual(root, mats, palette)
    if (labels.length) {
      const to = global.scene.createSceneObject("Retro label")
      to.setParent(root)
      to.getTransform().setLocalPosition(new vec3(0, 0, 0.05))
      const t = to.createComponent("Component.Text") as Text
      t.setRenderOrder(renderOrder + 4)
      RetroUI.styleLabel(t, w, h, labels)
      vis.text = t
    }
    vis.setPalette(palette)
    return vis
  }

  /**
   * Pixel font, upper case, outlined, and one size that makes every label in labels fit the w x h button:
   * cap height RETRO.textHeight of h, with RETRO.textPadding * h kept clear at each end.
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
    if (t.outlineSettings) {
      t.outlineSettings.enabled = true
      t.outlineSettings.size = 0.18
      if (t.outlineSettings.fill) t.outlineSettings.fill.color = RETRO.outline
    }
    if (t.dropshadowSettings) t.dropshadowSettings.enabled = false
    // size from the font's own metrics (getBoundingBox is rate-limited per frame, so it's used once, to calibrate)
    t.letterSpacing = 0
    let widest = 0
    for (const l of labels.length ? labels : [t.text]) widest = Math.max(widest, RetroUI.emWidth(l))
    const em = RetroUI.cmPerSizeUnit(t)
    if (em <= 0 || widest <= 0) return
    const byH = (h * RETRO.textHeight) / (SILKSCREEN_CAP * em)
    const byW = Math.max(0.1, w - 2 * RETRO.textPadding * h) / (widest * em)
    t.size = Math.max(1, Math.floor(Math.min(byH, byW)))
  }

  /** Width of a label in ems (upper case, Silkscreen advances) */
  static emWidth(label: string): number {
    let w = 0
    for (const ch of label.toUpperCase()) w += SILKSCREEN_ADVANCE[ch] !== undefined ? SILKSCREEN_ADVANCE[ch] : 0.75
    return w
  }

  private static emCache = -1
  /** cm of em per unit of Text.size. The bounding box is the line box (1.28 em tall), so measure the width
   *  difference of HHHHH and H instead: exactly four advances of 0.75 em. Done once (getBoundingBox is rate-limited). */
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
      RetroUI.emCache = d / (4 * 0.75 * 100)
      print(`[RetroUI] text scale: ${RetroUI.emCache.toFixed(5)} cm of em per size unit`)
    }
    return RetroUI.emCache
  }

  private static solid(): Material | null {
    const ui = RetroUI.instance
    if (!ui || !ui.solidMaterial) return null
    const m = ui.solidMaterial.clone()
    m.mainPass.blendMode = BlendMode.Normal
    m.mainPass.twoSided = true
    m.mainPass.depthWrite = false
    return m
  }

  /** A w x h rectangle centred on the origin, facing +z */
  static rect(w: number, h: number): RenderMesh {
    return RetroUI.quads([[-w / 2, -h / 2, w / 2, h / 2]])
  }

  /** A rectangle with a square of n cut from each corner, as three quads that never overlap (so alpha stays even) */
  static notched(w: number, h: number, n: number): RenderMesh {
    const x = w / 2,
      y = h / 2
    return RetroUI.quads([
      [-x + n, -y, x - n, y],
      [-x, -y + n, -x + n, y - n],
      [x - n, -y + n, x, y - n]
    ])
  }

  private static quads(rs: number[][]): RenderMesh {
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16
    const v: number[] = []
    const idx: number[] = []
    for (const [l, bt, r, tp] of rs) {
      const i = v.length / 8
      v.push(l, bt, 0, 0, 0, 1, 0, 0, r, bt, 0, 0, 0, 1, 1, 0, r, tp, 0, 0, 0, 1, 1, 1, l, tp, 0, 0, 0, 1, 0, 1)
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
    b.appendVerticesInterleaved(v)
    b.appendIndices(idx)
    b.updateMesh()
    return b.getMesh()
  }
}
