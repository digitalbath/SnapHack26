/**
 * SparkEmitter — reusable one-shot spark bursts (metal clash / welding / electric).
 *
 * Fire a burst from anywhere:
 *   sparkEmitter.burst(worldPos, worldDir)                       // default style
 *   sparkEmitter.burst(worldPos, worldDir, SparkEmitter.ELECTRIC) // preset
 *   sparkEmitter.burst(worldPos, worldDir, { count: 120, spreadAngle: 70 })
 *
 * Or from "emission point" SceneObjects: the point's world position is the origin
 * and its local +Z axis (blue arrow in the Scene panel) is the spray direction.
 *   sparkEmitter.burstFromPoint(pointObject)
 *
 * Internally keeps a small pool of VFXComponents (each with its own cloned asset,
 * because VFX properties live on the asset) so overlapping bursts don't cut each other off.
 */

export interface SparkBurstOptions {
  /** Number of sparks in the burst (max 256 per burst). */
  count?: number
  /** Half-angle of the spray cone in degrees (180 = full sphere). */
  spreadAngle?: number
  /** Min / max launch speed in cm/s. */
  speedMin?: number
  speedMax?: number
  /** Min / max lifetime in seconds. */
  lifeMin?: number
  lifeMax?: number
  /** Min / max spark thickness in cm. */
  sizeMin?: number
  sizeMax?: number
  /** Random offset of the spawn point in cm. */
  positionJitter?: number
  /** Downward acceleration in cm/s^2. */
  gravity?: number
  /** Linear air drag (1/s). */
  drag?: number
  /** Random per-frame velocity kicks — gives jagged electric paths. 0 for fire sparks. */
  electricJitter?: number
  /** 0..1 brightness flicker. */
  flicker?: number
  /** Color at birth and color the spark cools down to (RGBA). */
  colorHot?: vec4
  colorCool?: vec4
  /** Glow brightness multiplier. */
  intensity?: number
  /** How much sparks stretch along their velocity (streak length). */
  stretch?: number
}

@component
export class SparkEmitter extends BaseScriptComponent {
  @input
  @hint('ClashSparks.graphVfx')
  sparksAsset: VFXAsset

  @input
  @hint('How many bursts can be alive at the same time')
  poolSize: number = 8

  @input
  @hint('Optional emission points: world position = origin, local +Z (blue axis) = direction')
  emitPoints: SceneObject[] = []

  @input
  @hint('Fire a burst from every emit point on start (handy for tuning)')
  burstOnStart: boolean = false

  /** Hot orange metal sparks (grinder / sword clash). */
  static readonly FIRE: SparkBurstOptions = {
    count: 70,
    spreadAngle: 40,
    speedMin: 60,
    speedMax: 280,
    lifeMin: 0.3,
    lifeMax: 0.9,
    sizeMin: 0.35,
    sizeMax: 0.8,
    positionJitter: 0.5,
    gravity: 450,
    drag: 1.2,
    electricJitter: 0,
    flicker: 0.25,
    colorHot: new vec4(1.0, 0.95, 0.75, 1.0),
    colorCool: new vec4(1.0, 0.3, 0.03, 1.0),
    intensity: 2.0,
    stretch: 0.035,
  }

  /** Blue-white electric discharge: short-lived, jittery, almost no gravity. */
  static readonly ELECTRIC: SparkBurstOptions = {
    count: 60,
    spreadAngle: 60,
    speedMin: 80,
    speedMax: 220,
    lifeMin: 0.12,
    lifeMax: 0.4,
    sizeMin: 0.3,
    sizeMax: 0.6,
    positionJitter: 0.8,
    gravity: 60,
    drag: 3.0,
    electricJitter: 90,
    flicker: 1.0,
    colorHot: new vec4(0.55, 0.8, 1.0, 1.0),
    colorCool: new vec4(0.15, 0.3, 1.0, 1.0),
    intensity: 3.0,
    stretch: 0.03,
  }

  private pool: VFXComponent[] = []
  private nextIndex = 0

  onAwake(): void {
    if (!this.sparksAsset) {
      console.error('[SparkEmitter] sparksAsset is not assigned')
      return
    }
    const count = Math.max(1, Math.floor(this.poolSize))
    for (let i = 0; i < count; i++) {
      const obj = global.scene.createSceneObject('SparkBurst_' + i)
      obj.setParent(this.sceneObject)
      const vfx = obj.createComponent('Component.VFXComponent') as VFXComponent
      vfx.asset = this.sparksAsset.clone()
      vfx.asset.properties['floorY'] = -100000
      vfx.asset.properties['bounce'] = 0.35
      vfx.asset.properties['floorFriction'] = 0.6
      // Stay disabled until first use, otherwise the burst would fire at the default position.
      obj.enabled = false
      this.pool.push(vfx)
    }
    this.createEvent('OnStartEvent').bind(() => {
      if (this.burstOnStart) this.burstAllPoints()
    })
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

  /** Fire a spark burst at a world position, spraying along a world direction. */
  burst(position: vec3, direction: vec3, options?: SparkBurstOptions): void {
    if (this.pool.length === 0) return
    const vfx = this.pool[this.nextIndex]
    this.nextIndex = (this.nextIndex + 1) % this.pool.length

    const o: SparkBurstOptions = { ...SparkEmitter.FIRE, ...(options || {}) }
    const p = vfx.asset.properties
    p['spawnPosition'] = position
    p['spawnDirection'] = direction.length > 1e-5 ? direction.normalize() : vec3.up()
    p['burstCount'] = Math.min(256, Math.max(1, Math.round(o.count)))
    p['spreadAngle'] = o.spreadAngle
    p['speedMinMax'] = new vec2(o.speedMin, o.speedMax)
    p['lifeMinMax'] = new vec2(o.lifeMin, o.lifeMax)
    p['sizeMinMax'] = new vec2(o.sizeMin, o.sizeMax)
    p['positionJitter'] = o.positionJitter
    p['gravity'] = o.gravity
    p['drag'] = o.drag
    p['electricJitter'] = o.electricJitter
    p['flicker'] = o.flicker
    p['colorHot'] = o.colorHot
    p['colorCool'] = o.colorCool
    p['intensity'] = o.intensity
    p['stretch'] = o.stretch

    const obj = vfx.getSceneObject()
    if (!obj.enabled) {
      obj.enabled = true // enabling starts the simulation -> burst fires
    } else {
      // Reuse: restart() resets the clock but the graph's burst emitter does not fire again,
      // so tear the simulation down and rebuild it from the same asset (same as a fresh start).
      const asset = vfx.asset
      vfx.clear()
      vfx.asset = asset
    }
  }

  /** Fire from an emission point: its world position, sprayed along its local +Z axis. */
  burstFromPoint(point: SceneObject, options?: SparkBurstOptions): void {
    if (!point) return
    const t = point.getTransform()
    const dir = t.getWorldRotation().multiplyVec3(vec3.forward())
    this.burst(t.getWorldPosition(), dir, options)
  }

  /** Fire from every point in emitPoints. */
  burstAllPoints(options?: SparkBurstOptions): void {
    for (const point of this.emitPoints) {
      this.burstFromPoint(point, options)
    }
  }
}
