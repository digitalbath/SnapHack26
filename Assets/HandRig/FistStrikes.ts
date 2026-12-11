/**
 * FistStrikes — "fighting mode" for tracked hands.
 *
 * Detection (per hand, from joint positions only, so it works with any HandJointSource):
 *   - fist:   mean fingertip-to-palm distance relative to hand size (SIK palm centre), with hysteresis
 *   - strike: while in a fist, the knuckles move away from the head faster than `speed` (cm/s),
 *             knuckles leading. One strike per stroke: the hand must slow down again to re-arm.
 *
 * Every strike launches a glitch-frame burst out of the fist in the direction the user is looking (camera
 * forward), in that arm's
 * colour (left = blue, right = pink): a chamfered HUD frame with a chromatic ghost, lock-on brackets,
 * tick row, jumping data blocks and speed streaks. It flies forward, expands and disintegrates.
 * All bursts of both hands share one SkinBatch = 1 draw call.
 *
 * Strikes are recorded as an L/R combo ("LRRL"); the combo resets after `comboWindow` seconds without
 * a strike. Subscribe with onStrike().
 */
import { brackets, chamferRect, Geo, HandJointSource, HandRigFX, HandSide } from './HandRigFX'
import { PieceGeo, SkinBatch } from './RigBatch'

const LINE_BATCH_MATERIAL = requireAsset('./HoloLineBatch.mat') as Material

const DEG = Math.PI / 180
const Z_AXIS = new vec3(0, 0, 1)
const POOL = 4 // bursts per hand alive at once
const KNUCKLES = ['index-0', 'mid-0', 'ring-0', 'pinky-0']
const TIPS = ['index-3', 'mid-3', 'ring-3', 'pinky-3']

export interface StrikeEvent {
  side: HandSide
  /** whole current combo, oldest first, e.g. "LRL" */
  combo: string
  /** 0-based position of this strike in the combo */
  index: number
  /** knuckle speed at detection (cm/s) */
  speed: number
  origin: vec3
  dir: vec3
  time: number
}

export interface StrikeOptions {
  /** knuckle speed (cm/s) that counts as a strike */
  speed: number
  /** seconds without a strike before the combo resets */
  comboWindow: number
  /** how far a burst flies (cm) */
  travel: number
  /** burst lifetime (s) */
  life: number
}

export function findCameraTransform(): Transform | null {
  const visit = (o: SceneObject): SceneObject | null => {
    if (o.getComponent('Component.Camera')) return o
    for (let i = 0; i < o.getChildrenCount(); i++) {
      const hit = visit(o.getChild(i))
      if (hit) return hit
    }
    return null
  }
  for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
    const cam = visit(global.scene.getRootObject(i))
    if (cam) return cam.getTransform()
  }
  return null
}

function safeLook(fwd: vec3, up: vec3): quat {
  const f = fwd.length > 1e-5 ? fwd.normalize() : Z_AXIS
  let u = up
  if (Math.abs(f.dot(u.normalize())) > 0.98) u = Math.abs(f.y) < 0.9 ? vec3.up() : new vec3(1, 0, 0)
  return quat.lookAt(f, u)
}

function rand(a: number, b: number): number {
  return a + Math.random() * (b - a)
}

type Kind = 'frame' | 'ghost' | 'brackets' | 'cross' | 'ticks' | 'block' | 'streak'

interface Piece {
  kind: Kind
  t: Transform
  shown: boolean
  on: boolean
  ox: number
  oy: number
  sx: number
  ang: number
}

class Burst {
  pieces: Piece[] = []
  alive = false
  t = 0
  origin = vec3.zero()
  dir = Z_AXIS
  up = vec3.up()
  roll = 0
  rollJump = 0
  gx = 0
  gy = 0
  nextTick = 0
  power = 1
  constructor(public side: HandSide) {}
}

class HandTrack {
  fist = false
  armed = true
  prev: vec3 = null
  accum = 0
  vel = vec3.zero()
  lastStrike = -10
}

export class FistStrikes {
  debugLogs = false
  private batch: SkinBatch
  private mat: Material
  private bursts: { [side: string]: Burst[] } = { left: [], right: [] }
  private next: { [side: string]: number } = { left: 0, right: 0 }
  private hands: { [side: string]: HandTrack } = { left: new HandTrack(), right: new HandTrack() }
  private camT: Transform = null
  private time = 0
  private seq: { side: HandSide; time: number }[] = []
  private cbs: ((e: StrikeEvent) => void)[] = []

  constructor(
    private fx: HandRigFX,
    public opts: StrikeOptions,
  ) {
    this.mat = LINE_BATCH_MATERIAL.clone()
    this.mat.mainPass.intensity = 1.15
    this.mat.mainPass.glitch = 0.8
    this.batch = new SkinBatch('FistStrikes_Batch', this.mat)
    for (const side of ['left', 'right'] as HandSide[]) for (let i = 0; i < POOL; i++) this.bursts[side].push(this.buildBurst(side))
    this.batch.build()
    console.log('[FistStrikes] ' + this.batch.count + ' burst pieces, 1 draw call')
  }

  // ------------------------------------------------------------------ public

  onStrike(cb: (e: StrikeEvent) => void): void {
    this.cbs.push(cb)
  }

  /** Current L/R combo ("" once it timed out). */
  get combo(): string {
    if (this.seq.length === 0 || this.time - this.seq[this.seq.length - 1].time > this.opts.comboWindow) return ''
    return this.seq.map((s) => (s.side === 'left' ? 'L' : 'R')).join('')
  }

  resetCombo(): void {
    this.seq = []
  }

  /** Fire a burst by hand (e.g. for testing). */
  spawn(side: HandSide, origin: vec3, dir: vec3, power: number = 1): void {
    const pool = this.bursts[side]
    const b = pool[this.next[side]]
    this.next[side] = (this.next[side] + 1) % pool.length
    const cam = this.cam()
    const camUp = cam ? cam.getWorldRotation().multiplyVec3(vec3.up()) : vec3.up()
    b.alive = true
    b.t = 0
    b.origin = origin
    b.dir = dir.normalize()
    b.up = camUp
    b.roll = rand(-9, 9)
    b.rollJump = 0
    b.gx = 0
    b.gy = 0
    b.nextTick = 0
    b.power = Math.max(1, Math.min(power, 2))
    for (const p of b.pieces) {
      p.on = true
      if (p.kind === 'streak') p.ang = rand(0, 360)
    }
  }

  /**
   * Call every frame. `src` = tracked joints to detect strikes on, or null (no detection, live bursts
   * still finish their animation).
   */
  update(dt: number, src: HandJointSource | null): void {
    this.time += dt
    for (const side of ['left', 'right'] as HandSide[]) {
      const h = this.hands[side]
      if (src && (!src.isTracked || src.isTracked(side))) this.detect(side, h, src, dt)
      else this.resetHand(h)
    }
    for (const side of ['left', 'right']) for (const b of this.bursts[side]) if (b.alive) this.animate(b, dt)
  }

  // ------------------------------------------------------------------ detection

  private resetHand(h: HandTrack): void {
    h.prev = null
    h.vel = vec3.zero()
    h.fist = false
    h.armed = true
    h.accum = 0
  }

  private detect(side: HandSide, h: HandTrack, src: HandJointSource, dt: number): void {
    const P = (n: string): vec3 => {
      const t = src.getJoint(side, n)
      return t ? t.getWorldPosition() : null
    }
    const wrist = P('wrist')
    const ks = KNUCKLES.map(P)
    if (!wrist || ks.some((p) => !p)) return this.resetHand(h)
    const knuckles = ks.reduce((a, p) => a.add(p), vec3.zero()).uniformScale(1 / ks.length)
    const handLen = Math.max(wrist.distance(ks[1]), 4)

    // fist: SIK palm centre (index knuckle + pinky knuckle + wrist_to_mid), tips curled into it
    const palm = ks[0].add(ks[3]).add(P('wrist_to_mid') || wrist).uniformScale(1 / 3)
    const tips = TIPS.map(P).filter((p) => !!p)
    if (tips.length) {
      const curl = tips.reduce((a, p) => a + p.distance(palm), 0) / tips.length / handLen
      h.fist = h.fist ? curl < 0.78 : curl < 0.62
    }

    // knuckle velocity: only sample when tracking delivered a new position (tracking can run slower
    // than rendering, which would otherwise alternate between spikes and zeros)
    h.accum += dt
    if (!h.prev) {
      h.prev = knuckles
      h.accum = 0
    } else if (knuckles.distance(h.prev) > 0.02 || h.accum > 0.12) {
      const v = knuckles.sub(h.prev).uniformScale(1 / Math.max(h.accum, 1 / 120))
      h.vel = vec3.lerp(h.vel, v, 0.6)
      h.prev = knuckles
      h.accum = 0
    }

    const speed = h.vel.length
    if (!h.armed && speed < this.opts.speed * 0.45) h.armed = true
    if (!h.fist || !h.armed || speed < this.opts.speed || this.time - h.lastStrike < 0.18) return

    const cam = this.cam()
    const vdir = h.vel.uniformScale(1 / speed)
    const away = cam ? knuckles.sub(cam.getWorldPosition()).normalize() : vdir
    const handFwd = knuckles.sub(wrist).normalize()
    if (vdir.dot(away) < 0.3 || vdir.dot(handFwd) < 0) return

    h.armed = false
    h.lastStrike = this.time
    // bursts fly where the user is looking (camera forward), not along the punch itself
    const dir = cam ? cam.getWorldRotation().multiplyVec3(new vec3(0, 0, -1)).normalize() : vdir.uniformScale(0.7).add(handFwd.uniformScale(0.3)).normalize()
    this.strike(side, knuckles.add(dir.uniformScale(2.5)), dir, speed)
  }

  private strike(side: HandSide, origin: vec3, dir: vec3, speed: number): void {
    if (this.seq.length && this.time - this.seq[this.seq.length - 1].time > this.opts.comboWindow) this.seq = []
    this.seq.push({ side, time: this.time })
    if (this.seq.length > 16) this.seq.shift()
    const combo = this.seq.map((s) => (s.side === 'left' ? 'L' : 'R')).join('')

    this.spawn(side, origin, dir, speed / this.opts.speed)
    if (this.fx) this.fx.strikeKick(side)
    if (this.debugLogs) console.log('[FistStrikes] ' + side + ' strike ' + speed.toFixed(0) + ' cm/s  combo ' + combo)
    const e: StrikeEvent = { side, combo, index: this.seq.length - 1, speed, origin, dir, time: this.time }
    this.cbs.forEach((cb) => cb(e))
  }

  private cam(): Transform {
    if (!this.camT) this.camT = findCameraTransform()
    return this.camT
  }

  // ------------------------------------------------------------------ visuals

  private style(color: vec3, k: number, sweep: number, dash: number = 0): { c: number[]; uv1: number[] } {
    const c = color.uniformScale(k)
    return { c: [c.x, c.y, c.z, dash / 10], uv1: [sweep, Math.random() * 100] }
  }

  private buildBurst(side: HandSide): Burst {
    const b = new Burst(side)
    const acc = side === 'left' ? this.fx.leftColor : this.fx.rightColor
    const sec = this.fx.secondaryColor
    const hot = vec3.lerp(acc, new vec3(1, 1, 1), 0.55)

    const frame = Geo.get('strk_frame', (g) => g.flat(chamferRect(12, 7.5, 1.6), 0.24))
    const brk = Geo.get('strk_brk', (g) => g.flat(brackets(15.5, 10.5, 2.4), 0.34))
    const cross = Geo.get('strk_cross', (g) =>
      g.flat(
        [
          [-1.8, 0, -0.6, 0],
          [0.6, 0, 1.8, 0],
          [0, -1.8, 0, -0.6],
          [0, 0.6, 0, 1.8],
        ],
        0.16,
      ),
    )
    const ticks = Geo.get('strk_ticks', (g) => {
      const segs: number[][] = []
      for (let x = -5; x <= 5; x += 1.25) segs.push([x, -4.5, x, x === 0 ? -5.6 : -5.0])
      segs.push([-5, -4.5, 5, -4.5])
      g.flat(segs, 0.12)
    })
    const block = Geo.get('strk_block', (g) => g.flat([[-1, 0, 1, 0]], 0.55))
    const streak = Geo.get('strk_line', (g) => g.lineBox())

    const add = (kind: Kind, geo: PieceGeo, st: { c: number[]; uv1: number[] }) => {
      const o = this.batch.add(geo, st.uv1, st.c)
      o.name = 'Strike_' + side + '_' + kind
      const t = o.getTransform()
      t.setWorldScale(vec3.zero())
      b.pieces.push({ kind, t, shown: false, on: true, ox: 0, oy: 0, sx: 1, ang: rand(0, 360) })
    }
    add('frame', frame, this.style(acc, 1.6, 2.4))
    add('ghost', frame, this.style(hot, 0.7, -1.6))
    add('brackets', brk, this.style(acc, 1.25, 0.9))
    add('cross', cross, this.style(sec, 0.9, 0))
    add('ticks', ticks, this.style(acc, 0.85, 1.2))
    add('block', block, this.style(acc, 1.3, 0))
    add('block', block, this.style(hot, 0.8, 0))
    add('block', block, this.style(acc, 1.0, 0))
    add('streak', streak, this.style(acc, 1.1, 3.0))
    add('streak', streak, this.style(hot, 0.8, 3.5))
    return b
  }

  private hide(p: Piece): void {
    if (!p.shown) return
    p.shown = false
    p.t.setWorldScale(vec3.zero())
  }

  private animate(b: Burst, dt: number): void {
    b.t += dt
    const life = Math.max(this.opts.life, 0.1)
    const u = b.t / life
    if (u >= 1) {
      b.alive = false
      b.pieces.forEach((p) => this.hide(p))
      return
    }
    const ease = 1 - Math.pow(1 - u, 3)
    const dist = 2 + this.opts.travel * Math.sqrt(b.power) * ease
    const center = b.origin.add(b.dir.uniformScale(dist))
    const s = 0.35 + 1.05 * (1 - Math.pow(1 - u, 2)) // grows as it flies
    const dissolve = u < 0.45 ? 0 : (u - 0.45) / 0.55 // 0..1 over the second half

    // glitch tick: new jitter offsets, data blocks jump, pieces drop in/out (disintegration)
    if (b.t >= b.nextTick) {
      b.nextTick = b.t + rand(0.03, 0.07)
      const big = Math.random() < 0.22
      b.gx = rand(-0.5, 0.5) * (big ? 1.8 : 0.35)
      b.gy = rand(-0.5, 0.5) * (big ? 0.8 : 0.2)
      b.rollJump = Math.random() < 0.15 ? rand(-14, 14) : 0
      for (const p of b.pieces) {
        const early = p.kind === 'cross' || p.kind === 'brackets' || p.kind === 'streak' ? 0.25 : 0
        const d = Math.min(1, dissolve + early * (u > 0.3 ? 1 : 0))
        p.on = Math.random() > d * d * 1.05
        if (p.kind === 'ghost') p.on = p.on && Math.random() < 0.75
        if (p.kind === 'block') {
          p.on = p.on && Math.random() < 0.6
          p.ox = rand(-5, 5)
          p.oy = rand(-3.2, 3.2)
          p.sx = rand(0.35, 2.3)
        }
      }
    }
    const boot = b.t < 0.05 && Math.random() < 0.35 // flicker on the very first frames

    const rot = safeLook(b.dir, b.up).multiply(quat.angleAxis((b.roll + b.rollJump) * DEG, Z_AXIS))
    const X = rot.multiplyVec3(vec3.right())
    const Y = rot.multiplyVec3(vec3.up())
    const back = safeLook(b.dir.uniformScale(-1), b.up)
    const jx = X.uniformScale(b.gx * s)
    const jy = Y.uniformScale(b.gy * s)

    for (const p of b.pieces) {
      if (!p.on || boot) {
        this.hide(p)
        continue
      }
      let pos = center
      let r = rot
      let sc = new vec3(s, s, s)
      switch (p.kind) {
        case 'frame':
          pos = center.add(jx).add(jy)
          break
        case 'ghost': // chromatic split: offset copy that lags a little behind
          pos = center
            .sub(jx)
            .add(X.uniformScale(0.35 * s))
            .add(Y.uniformScale(-0.25 * s))
            .sub(b.dir.uniformScale(1.6 * (1 - u)))
          sc = sc.uniformScale(1.03)
          break
        case 'brackets': {
          const k = s * (1 + 0.55 * Math.pow(1 - ease, 2)) // start wide, lock on
          sc = new vec3(k, k, k)
          pos = center.add(jy)
          break
        }
        case 'cross':
          sc = sc.uniformScale(0.9)
          break
        case 'ticks':
          pos = center.add(jx)
          break
        case 'block':
          pos = center
            .add(X.uniformScale(p.ox * s))
            .add(Y.uniformScale(p.oy * s))
            .add(b.dir.uniformScale(0.3))
          sc = new vec3(p.sx * s, s, s)
          break
        case 'streak': {
          if (u > 0.75) {
            this.hide(p)
            continue
          }
          const a = p.ang * DEG
          pos = center.add(X.uniformScale(Math.cos(a) * 6.5 * s)).add(Y.uniformScale(Math.sin(a) * 4.2 * s))
          r = back
          const len = (3 + 16 * (1 - u)) * Math.sqrt(b.power)
          sc = new vec3(0.1, 0.1, len)
          break
        }
      }
      p.shown = true
      p.t.setWorldPosition(pos)
      p.t.setWorldRotation(r)
      p.t.setWorldScale(sc)
    }
  }
}
