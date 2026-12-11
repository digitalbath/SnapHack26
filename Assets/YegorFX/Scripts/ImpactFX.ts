/**
 * ImpactFX — generic pooled one-shot VFX emitter for the BattleFX graphs
 * (PlasmaImpact, Explosion, MetalDebris, CoolantLeak — or any graph exposing
 * `spawnPosition` + `spawnDirection`).
 *
 *   impactFX.fire(worldPos, worldDir)
 *   impactFX.fire(worldPos, worldDir, { scale: 1.4, colorA: new vec4(1, 0.2, 0.9, 1) })
 *   impactFX.fireFromPoint(pointObject)   // world position + local +Z (blue axis)
 *
 * Shared graph properties: scale, colorA, colorB, intensity. Properties given in `props`
 * stay set on that pool slot until overwritten, so pass a full variant when alternating.
 */

export type FXProps = { [name: string]: number | vec2 | vec3 | vec4 }

@component
export class ImpactFX extends BaseScriptComponent {
  @input
  @hint('One of the Assets/BattleFX graphs')
  vfxAsset: VFXAsset

  @input
  @hint('How many bursts of this effect can be alive at the same time')
  poolSize: number = 4

  private pool: VFXComponent[] = []
  private nextIndex = 0

  onAwake(): void {
    if (!this.vfxAsset) {
      console.error('[ImpactFX] vfxAsset is not assigned on ' + this.sceneObject.name)
      return
    }
    const count = Math.max(1, Math.floor(this.poolSize))
    for (let i = 0; i < count; i++) {
      const obj = global.scene.createSceneObject(this.sceneObject.name + '_' + i)
      obj.setParent(this.sceneObject)
      const vfx = obj.createComponent('Component.VFXComponent') as VFXComponent
      vfx.asset = this.vfxAsset.clone() // properties live on the asset: one clone per slot
      vfx.asset.properties['floorY'] = -100000
      vfx.asset.properties['bounce'] = 0.35
      vfx.asset.properties['floorFriction'] = 0.6
      obj.enabled = false // stay off until first use, or the burst fires at the default position
      this.pool.push(vfx)
    }
  }

  /**
   * Floor collision for every pooled burst (synced once by FloorLevel). Particles that would cross
   * worldY bounce back with `bounce` (0..1 of their vertical speed) and keep `friction` (0..1) of
   * their sliding speed per bounce. Stays set: bursts fired later keep using it.
   */
  setFloor(worldY: number, bounce: number = 0.35, friction: number = 0.6): void {
    for (const vfx of this.pool) {
      const p = vfx.asset.properties
      p['floorY'] = worldY
      p['bounce'] = bounce
      p['floorFriction'] = friction
    }
  }

  /** Fire a burst at a world position, aimed along a world direction. */
  fire(position: vec3, direction: vec3, props?: FXProps): void {
    if (this.pool.length === 0) return
    const vfx = this.pool[this.nextIndex]
    this.nextIndex = (this.nextIndex + 1) % this.pool.length

    const p = vfx.asset.properties
    p['spawnPosition'] = position
    p['spawnDirection'] = direction.length > 1e-5 ? direction.normalize() : vec3.up()
    if (props) {
      for (const key in props) p[key] = props[key]
    }

    const obj = vfx.getSceneObject()
    if (!obj.enabled) {
      obj.enabled = true // enabling starts the simulation -> burst fires
    } else {
      // restart() does not re-fire the graph's burst: rebuild the simulation instead
      const asset = vfx.asset
      vfx.clear()
      vfx.asset = asset
    }
  }

  /** Fire from a point object: its world position, along its local +Z axis. */
  fireFromPoint(point: SceneObject, props?: FXProps): void {
    if (!point) return
    const t = point.getTransform()
    this.fire(t.getWorldPosition(), t.getWorldRotation().multiplyVec3(vec3.forward()), props)
  }
}
