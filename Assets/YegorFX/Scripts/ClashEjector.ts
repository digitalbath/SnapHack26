import { ImpactFX } from './ImpactFX'

/**
 * ClashEjector — now and then (≈ every `interval` s across ALL clash pairs) the force of a clash
 * kicks an object out of the clash point. It flies like a single physics particle: ballistic arc
 * under gravity with a sideways curve, tumbling, a few metres away from the viewer. When it hits
 * the floor it blows up and sets the surface on fire (CyberFire) for `burnMin`–`burnMax` seconds.
 *
 * Clash sources call `notifyClash(worldPos)` on every hit; the ejector decides when to launch.
 * For now the object is a billboarded sprite of `texture` (swap for the generated 3D model later).
 */
@component
export class ClashEjector extends BaseScriptComponent {
  @input
  @hint('Image of the object that gets kicked out (with alpha)')
  texture: Texture

  @input
  @hint('Unlit sprite material (e.g. GenPreview/GenUnlit.mat); cloned at runtime')
  spriteMaterial: Material

  @input
  @hint('Sprite height in cm')
  spriteHeight: number = 24

  @input
  @hint('Average seconds between ejections (across all clash pairs)')
  interval: number = 10

  @input
  @hint('± random seconds added to each interval')
  intervalJitter: number = 2.5

  @input
  @hint('Horizontal flight distance range in cm')
  distance: vec2 = new vec2(180, 320)

  @input
  @hint('Peak height above the clash point, cm')
  arcHeight: vec2 = new vec2(70, 140)

  @input
  @hint('Max sideways curve of the flight path, cm (random side)')
  curve: number = 60

  @input
  @hint('Gravity, cm/s²')
  gravity: number = 980

  @input
  @allowUndefined
  @hint('ImpactFX with Explosion.graphVfx: the blast on landing')
  blastFX: ImpactFX

  @input
  @allowUndefined
  @hint('ImpactFX with CyberFire.graphVfx: the burning patch on the floor')
  fireFX: ImpactFX

  @input
  @hint('Burn time range in seconds')
  burnTime: vec2 = new vec2(5, 8)

  @input
  @widget(new ColorWidget())
  fireColorA: vec4 = new vec4(1.0, 0.2, 0.75, 1)

  @input
  @widget(new ColorWidget())
  fireColorB: vec4 = new vec4(0.2, 0.85, 1.0, 1)

  @input
  fireIntensity: number = 1.15

  @input
  @hint('Size of the burning patch (1 = original)')
  fireScale: number = 0.6

  @input
  @hint('Floor height (world Y, cm). Overwritten by FloorLevel.sync()')
  floorY: number = -136

  private sprite: SceneObject
  private camTransform: Transform = null
  private nextTime = 0
  private flying = false
  private pos = vec3.zero()
  private vel = vec3.zero()
  private lateral = vec3.zero()
  private roll = 0
  private spin = 0
  private flightAge = 0

  private launchCallbacks: ((from: vec3) => void)[] = []
  private landCallbacks: ((at: vec3) => void)[] = []

  onAwake(): void {
    this.buildSprite()
    this.scheduleNext(0.5) // first one comes a bit sooner
    this.createEvent('OnStartEvent').bind(() => this.findCamera())
    this.createEvent('UpdateEvent').bind(() => this.update())
  }

  // ------------------------------------------------------------------ public API

  /** Report a clash at a world position. Launches when the interval has elapsed. */
  notifyClash(worldPos: vec3): void {
    if (this.flying || getTime() < this.nextTime) return
    // skip some eligible clashes so it isn't always the first pair to hit after the timer
    if (Math.random() < 0.4) return
    this.launch(worldPos)
  }

  /** Kick an object out of a world position right now. */
  launch(from: vec3): void {
    if (!this.sprite) return
    const g = this.gravity
    const rnd = (v: vec2) => v.x + (v.y - v.x) * Math.random()

    // horizontal direction: away from the viewer, ±45° (never sideways or back towards them)
    let away = new vec3(from.x, 0, from.z)
    if (this.camTransform) {
      const c = this.camTransform.getWorldPosition()
      away = new vec3(from.x - c.x, 0, from.z - c.z)
    }
    if (away.length < 1e-3) away = new vec3(0, 0, -1)
    const yaw = (Math.random() * 2 - 1) * ((45 * Math.PI) / 180)
    const dir = quat.angleAxis(yaw, vec3.up()).multiplyVec3(away.normalize())

    // ballistic timing: up to the apex, then down to the floor
    const h = rnd(this.arcHeight)
    const vy = Math.sqrt(2 * g * h)
    const drop = Math.max(0, from.y + h - this.floorY)
    const T = vy / g + Math.sqrt((2 * drop) / g)
    const dist = rnd(this.distance)

    // sideways curve: constant lateral acceleration, ends curveAmt cm off the straight line
    const side = vec3.up().cross(dir).normalize()
    const curveAmt = (Math.random() * 2 - 1) * this.curve
    this.lateral = side.uniformScale((2 * curveAmt) / (T * T))

    this.pos = from
    this.vel = dir.uniformScale(dist / T).add(new vec3(0, vy, 0))
    this.roll = Math.random() * Math.PI * 2
    this.spin = (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 6) // rad/s
    this.flightAge = 0
    this.flying = true
    this.sprite.enabled = true
    this.applySprite()
    const f = (v: vec3) => '(' + v.x.toFixed(0) + ', ' + v.y.toFixed(0) + ', ' + v.z.toFixed(0) + ')'
    console.log('[ClashEjector] launch from ' + f(from) + ', ' + dist.toFixed(0) + ' cm, ' + T.toFixed(2) + ' s flight')
    for (const cb of this.launchCallbacks) cb(from)
  }

  /** Floor height (synced by FloorLevel). */
  setFloor(worldY: number): void {
    this.floorY = worldY
  }

  addOnLaunch(cb: (from: vec3) => void): void {
    this.launchCallbacks.push(cb)
  }

  addOnLand(cb: (at: vec3) => void): void {
    this.landCallbacks.push(cb)
  }

  // ------------------------------------------------------------------ internals

  private scheduleNext(scale: number = 1): void {
    const j = (Math.random() * 2 - 1) * this.intervalJitter
    this.nextTime = getTime() + Math.max(1, (this.interval + j) * scale)
  }

  private buildSprite(): void {
    if (!this.texture || !this.spriteMaterial) {
      console.error('[ClashEjector] texture and spriteMaterial must be assigned')
      return
    }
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

    this.sprite = global.scene.createSceneObject('EjectedObject')
    this.sprite.setParent(this.sceneObject)
    this.sprite.layer = this.sceneObject.layer
    const rmv = this.sprite.createComponent('Component.RenderMeshVisual') as RenderMeshVisual
    rmv.mesh = mb.getMesh()
    const mat = this.spriteMaterial.clone()
    mat.mainPass.baseTex = this.texture
    rmv.mainMaterial = mat
    rmv.setRenderOrder(10)
    const aspect = this.texture.getHeight() > 0 ? this.texture.getWidth() / this.texture.getHeight() : 1
    this.sprite.getTransform().setLocalScale(new vec3(this.spriteHeight * aspect, this.spriteHeight, 1))
    this.sprite.enabled = false
  }

  private findCamera(): void {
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
  }

  private update(): void {
    if (!this.flying) return
    const dt = Math.min(getDeltaTime(), 1 / 20)
    this.flightAge += dt
    this.vel = this.vel.add(this.lateral.uniformScale(dt)).add(new vec3(0, -this.gravity * dt, 0))
    const next = this.pos.add(this.vel.uniformScale(dt))
    this.roll += this.spin * dt

    // half the sprite height above the floor = touching down
    const halfH = this.spriteHeight * 0.5
    if (this.vel.y < 0 && next.y - halfH * 0.6 <= this.floorY) {
      this.land(new vec3(next.x, this.floorY, next.z))
      return
    }
    this.pos = next
    this.applySprite()
  }

  private applySprite(): void {
    const t = this.sprite.getTransform()
    t.setWorldPosition(this.pos)
    // pop out of the clash: grow from 30 % in the first 0.12 s
    const k = Math.min(1, this.flightAge / 0.12)
    const s = 0.3 + 0.7 * (1 - (1 - k) * (1 - k))
    const aspect = this.texture.getHeight() > 0 ? this.texture.getWidth() / this.texture.getHeight() : 1
    t.setLocalScale(new vec3(this.spriteHeight * aspect * s, this.spriteHeight * s, 1))
    if (this.camTransform) {
      const toCam = this.camTransform.getWorldPosition().sub(this.pos)
      if (toCam.length > 1e-3) {
        const face = quat.lookAt(toCam.normalize(), this.camTransform.up)
        t.setWorldRotation(face.multiply(quat.angleAxis(this.roll, vec3.forward())))
      }
    }
  }

  private land(at: vec3): void {
    this.flying = false
    this.sprite.enabled = false
    this.scheduleNext()

    if (this.blastFX) {
      this.blastFX.fire(at.add(new vec3(0, 4, 0)), vec3.up(), {
        scale: 1.1,
        colorA: new vec4(1.0, 0.35, 0.85, 1),
        colorB: new vec4(0.35, 0.05, 0.55, 1),
        intensity: 1.7,
      })
    }
    if (this.fireFX) {
      const burn = this.burnTime.x + (this.burnTime.y - this.burnTime.x) * Math.random()
      this.fireFX.fire(at.add(new vec3(0, 0.5, 0)), vec3.up(), {
        duration: burn,
        scale: this.fireScale,
        colorA: this.fireColorA,
        colorB: this.fireColorB,
        intensity: this.fireIntensity,
      })
    }
    console.log('[ClashEjector] landed at (' + at.x.toFixed(0) + ', ' + at.y.toFixed(0) + ', ' + at.z.toFixed(0) + ')')
    for (const cb of this.landCallbacks) cb(at)
  }
}
