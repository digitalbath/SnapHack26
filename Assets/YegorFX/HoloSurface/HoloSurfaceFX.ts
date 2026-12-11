/**
 * HoloSurfaceFX — turns any mesh (made for boxes) into a glitchy cyberpunk hologram:
 * glowing edges + inner HUD line, faint face grid, chunky world-space scanlines, fresnel rim,
 * random glitch bursts that tear bands sideways with an RGB split and accent-colour flashes.
 *
 * Add it to an object with a RenderMeshVisual (or a parent: `includeChildren`). It reads each mesh's
 * bounds, so edges stay the same width in cm however the box is scaled or stretched.
 * From code: `HoloSurfaceFX.apply(renderMeshVisual, { tint, ... })`.
 *
 * PORTABLE: copy the `HoloSurface` folder (shader + material load by relative path).
 */

const HOLO_MATERIAL = requireAsset('./HoloSurface.mat') as Material

export interface HoloSurfaceSettings {
  tint?: vec4
  accent?: vec4
  intensity?: number
  edgeWidth?: number
  gridSize?: number
  fillAmount?: number
  scanDensity?: number
  glitchAmount?: number
  /** Random per-object time offset so objects never glitch in sync (default true). */
  randomTimeOffset?: boolean
}

@component
export class HoloSurfaceFX extends BaseScriptComponent {
  @input
  @widget(new ColorWidget())
  tint: vec4 = new vec4(0.2, 0.85, 1.0, 1)

  @input
  @widget(new ColorWidget())
  @hint('Colour of the glitch flashes and RGB-split fringes')
  accent: vec4 = new vec4(1.0, 0.2, 0.75, 1)

  @input
  intensity: number = 1

  @input
  @hint('Edge line width in cm')
  edgeWidth: number = 0.35

  @input
  @hint('Face grid cell size in cm')
  gridSize: number = 2.5

  @input
  @hint('Glow of the faces between the edges (0 = wireframe only)')
  fillAmount: number = 0.18

  @input
  @hint('Scanlines per cm (low = chunky)')
  scanDensity: number = 0.6

  @input
  @hint('0..1 how often / how strongly it glitches')
  glitchAmount: number = 0.6

  @input
  randomTimeOffset: boolean = true

  @input
  @hint('Also apply to RenderMeshVisuals on child objects')
  includeChildren: boolean = false

  private passes: Pass[] = []

  onAwake(): void {
    const visit = (obj: SceneObject) => {
      for (const rmv of obj.getComponents('Component.RenderMeshVisual') as RenderMeshVisual[]) {
        const p = HoloSurfaceFX.apply(rmv, this.settings())
        if (p) this.passes.push(p)
      }
      if (this.includeChildren) {
        for (let i = 0; i < obj.getChildrenCount(); i++) visit(obj.getChild(i))
      }
    }
    visit(this.sceneObject)
    if (this.passes.length === 0) {
      console.warn('[HoloSurfaceFX] no RenderMeshVisual found on ' + this.sceneObject.name)
    }
  }

  /** Re-push the Inspector values (e.g. after changing them from code). */
  refresh(): void {
    for (const p of this.passes) HoloSurfaceFX.write(p, this.settings(), false)
  }

  private settings(): HoloSurfaceSettings {
    return {
      tint: this.tint,
      accent: this.accent,
      intensity: this.intensity,
      edgeWidth: this.edgeWidth,
      gridSize: this.gridSize,
      fillAmount: this.fillAmount,
      scanDensity: this.scanDensity,
      glitchAmount: this.glitchAmount,
      randomTimeOffset: this.randomTimeOffset,
    }
  }

  /** Give a RenderMeshVisual the hologram look (own material clone). Returns its pass. */
  static apply(rmv: RenderMeshVisual, settings: HoloSurfaceSettings = {}): Pass {
    if (!HOLO_MATERIAL) {
      console.error('[HoloSurfaceFX] missing HoloSurface.mat next to HoloSurfaceFX.ts')
      return null
    }
    const mat = HOLO_MATERIAL.clone()
    rmv.clearMaterials()
    rmv.addMaterial(mat)
    const p = mat.mainPass
    if (rmv.mesh) {
      p.boxMin = rmv.mesh.aabbMin
      p.boxMax = rmv.mesh.aabbMax
    }
    HoloSurfaceFX.write(p, settings, true)
    return p
  }

  private static write(p: Pass, s: HoloSurfaceSettings, setTime: boolean): void {
    // graph defaults are not applied at runtime: always write every value
    p.tint = s.tint ?? new vec4(0.2, 0.85, 1.0, 1)
    p.accent = s.accent ?? new vec4(1.0, 0.2, 0.75, 1)
    p.intensity = s.intensity ?? 1
    p.edgeWidth = s.edgeWidth ?? 0.35
    p.gridSize = s.gridSize ?? 2.5
    p.fillAmount = s.fillAmount ?? 0.18
    p.scanDensity = s.scanDensity ?? 0.6
    p.glitchAmount = s.glitchAmount ?? 0.6
    if (setTime) p.timeOffset = s.randomTimeOffset === false ? 0 : Math.random() * 100
  }
}
