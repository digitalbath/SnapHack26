/**
 * HandRigFX — cyberpunk "drive-suit" hologram outlines around both hands.
 *
 * Purely decorative overlay: it never touches the hand meshes. Every frame it reads joint positions
 * from a joint source (real Specs hand tracking via TrackedHandSource) and places glowing
 * line geometry around them:
 *   - segmented, counter-rotating wrist rings
 *   - forearm brace: half-rings + exoskeleton rails along the forearm
 *   - "tendon" lines from the wrist to each knuckle (pulses run toward the fingers)
 *   - rings around the finger and thumb segments
 *   - a HUD plate floating over the back of the hand, a reticle under the palm
 *   - camera-facing bracket markers on the fingertips
 *   - a small readout panel floating beside each forearm
 *
 * Joint names (hand-tracking style): 'wrist', 'thumb-0..3', 'index-0..3', 'mid-0..3', 'ring-0..3',
 * 'pinky-0..3' (0 = knuckle, 3 = tip), optional 'forearm' (+Z toward the elbow). Only positions are
 * used (plus the forearm direction when available), so any tracker that provides these points works.
 */
import { StaggerSet } from './RigPresence'
import { PieceGeo, SkinBatch } from './RigBatch'

// one shared material: all outline pieces of both hands render in a single draw call
const LINE_BATCH_MATERIAL = requireAsset('./HoloLineBatch.mat') as Material

export type HandSide = 'left' | 'right'

export interface HandJointSource {
  getJoint(side: HandSide, name: string): Transform | null
  /** Optional: false hides that hand's FX (e.g. hand not tracked). */
  isTracked?(side: HandSide): boolean
}

const DEG = Math.PI / 180
const Z_AXIS = new vec3(0, 0, 1)
const FINGERS = ['index', 'mid', 'ring', 'pinky']
const JOINT_NAMES = ['wrist', 'forearm'].concat(
  ['thumb'].concat(FINGERS).reduce((a: string[], f) => a.concat([0, 1, 2, 3].map((k) => f + '-' + k)), []),
)

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}
function smooth(x: number): number {
  x = clamp01(x)
  return x * x * (3 - 2 * x)
}
function rz(d: number): quat {
  return quat.angleAxis(d * DEG, Z_AXIS)
}
function safeLook(fwd: vec3, up: vec3): quat {
  const f = fwd.length > 1e-5 ? fwd.normalize() : Z_AXIS
  let u = up
  if (Math.abs(f.dot(u.normalize())) > 0.98) u = Math.abs(f.y) < 0.9 ? vec3.up() : new vec3(1, 0, 0)
  return quat.lookAt(f, u)
}

// ------------------------------------------------------------------ geometry

export class Geo {
  private static cache: { [key: string]: PieceGeo } = {}
  private verts: number[] = []
  private idx: number[] = []

  /** quad a-b-c-d with u values along the line (ua for a/d, ub for b/c... caller supplies per corner). */
  quad(a: vec3, b: vec3, c: vec3, d: vec3, ua: number, ub: number, uc: number, ud: number): void {
    const n = b.sub(a).cross(d.sub(a)).normalize()
    const o = this.verts.length / 8
    const push = (p: vec3, u: number, v: number) => this.verts.push(p.x, p.y, p.z, n.x, n.y, n.z, u, v)
    push(a, ua, 0)
    push(b, ub, 0)
    push(c, uc, 1)
    push(d, ud, 1)
    this.idx.push(o, o + 1, o + 2, o, o + 2, o + 3)
  }

  /** Square-section tube along an arc around local Z (ring in the XY plane). u runs 0..1 along the arc. */
  arcTube(r: number, w: number, a0: number, a1: number, steps: number): Geo {
    const h = w / 2
    const z = new vec3(0, 0, h)
    const sec: vec3[][] = []
    for (let i = 0; i <= steps; i++) {
      const th = (a0 + ((a1 - a0) * i) / steps) * DEG
      const n = new vec3(Math.cos(th), Math.sin(th), 0)
      const c = n.uniformScale(r)
      const nh = n.uniformScale(h)
      sec.push([c.sub(nh).sub(z), c.add(nh).sub(z), c.add(nh).add(z), c.sub(nh).add(z)])
    }
    for (let i = 0; i < steps; i++) {
      const u0 = i / steps
      const u1 = (i + 1) / steps
      for (let k = 0; k < 4; k++) {
        const k2 = (k + 1) % 4
        this.quad(sec[i][k], sec[i][k2], sec[i + 1][k2], sec[i + 1][k], u0, u0, u1, u1)
      }
    }
    return this
  }

  /** Ring of `segs` arcs with gaps (gap = fraction of each slot left empty). */
  segRing(r: number, w: number, segs: number, gap: number, phase: number = 0): Geo {
    const slot = 360 / segs
    for (let s = 0; s < segs; s++) {
      const a0 = phase + s * slot + (slot * gap) / 2
      this.arcTube(r, w, a0, a0 + slot * (1 - gap), Math.max(4, Math.round(24 / segs)))
    }
    return this
  }

  /** Flat line segments in the XY plane (normal +Z), each [ax, ay, bx, by]. */
  flat(segs: number[][], w: number): Geo {
    const h = w / 2
    for (const s of segs) {
      const a = new vec3(s[0], s[1], 0)
      const b = new vec3(s[2], s[3], 0)
      const d = b.sub(a).normalize()
      const n = new vec3(-d.y * h, d.x * h, 0)
      const a2 = a.sub(d.uniformScale(h))
      const b2 = b.add(d.uniformScale(h))
      this.quad(a2.sub(n), b2.sub(n), b2.add(n), a2.add(n), 0, 1, 1, 0)
    }
    return this
  }

  /** Flat arc band in the XY plane. */
  flatArc(r: number, w: number, a0: number, a1: number, steps: number): Geo {
    const h = w / 2
    for (let i = 0; i < steps; i++) {
      const t0 = (a0 + ((a1 - a0) * i) / steps) * DEG
      const t1 = (a0 + ((a1 - a0) * (i + 1)) / steps) * DEG
      const n0 = new vec3(Math.cos(t0), Math.sin(t0), 0)
      const n1 = new vec3(Math.cos(t1), Math.sin(t1), 0)
      this.quad(n0.uniformScale(r - h), n1.uniformScale(r - h), n1.uniformScale(r + h), n0.uniformScale(r + h), i / steps, (i + 1) / steps, (i + 1) / steps, i / steps)
    }
    return this
  }

  /** Unit square tube along +Z from 0 to 1 (scale it to make a line). */
  lineBox(): Geo {
    const c = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ]
    for (let k = 0; k < 4; k++) {
      const p = c[k]
      const q = c[(k + 1) % 4]
      this.quad(new vec3(p[0], p[1], 0), new vec3(q[0], q[1], 0), new vec3(q[0], q[1], 1), new vec3(p[0], p[1], 1), 0, 0, 1, 1)
    }
    return this
  }

  static get(key: string, build: (g: Geo) => void): PieceGeo {
    if (Geo.cache[key]) return Geo.cache[key]
    const g = new Geo()
    build(g)
    Geo.cache[key] = { verts: g.verts, idx: g.idx }
    return Geo.cache[key]
  }
}

/** Chamfered rectangle outline as flat segments. */
export function chamferRect(w: number, h: number, c: number): number[][] {
  const x = w / 2
  const y = h / 2
  const p = [
    [-x + c, -y],
    [x - c, -y],
    [x, -y + c],
    [x, y - c],
    [x - c, y],
    [-x + c, y],
    [-x, y - c],
    [-x, -y + c],
  ]
  return p.map((a, i) => [a[0], a[1], p[(i + 1) % p.length][0], p[(i + 1) % p.length][1]])
}

/** Four L-shaped corner brackets. */
export function brackets(w: number, h: number, len: number): number[][] {
  const x = w / 2
  const y = h / 2
  const out: number[][] = []
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      out.push([sx * x, sy * y, sx * (x - len), sy * y])
      out.push([sx * x, sy * y, sx * x, sy * (y - len)])
    }
  return out
}

// ------------------------------------------------------------------ per-hand state

interface Frame {
  wrist: vec3
  fwd: vec3 // wrist -> middle knuckle
  back: vec3 // out of the back of the hand
  out: vec3 // index -> pinky side
  arm: vec3 // wrist -> elbow
  t: number
  camPos: vec3
  camUp: vec3
  j: (name: string) => vec3
  has: (name: string) => boolean
}

interface PoseOut {
  pos: vec3
  rot: quat
  scale?: vec3
}

interface Elem {
  obj: SceneObject
  t: Transform
  pose: (f: Frame) => PoseOut | null
  shown: boolean
}

/** Per-piece shader data for HoloLineBatch: colour*intensity + dash, and (pulse speed, time offset). */
interface LineStyle {
  color: number[]
  uv1: number[]
}

class HandFx {
  joints: { [name: string]: Transform } = {}
  elems: Elem[] = []
  jitter = vec3.zero()
  glitchUntil = 0
  nextGlitch = 1 + Math.random() * 2
  presence: StaggerSet = null
  /** 1 right after a strike, decays to 0: briefly swells + glitches the whole hand overlay */
  kick = 0
  constructor(public side: HandSide) {}
}

@component
export class HandRigFX extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint('Camera for billboarded markers. Empty = first Camera in the scene')
  cameraObject: SceneObject

  @input
  @widget(new ColorWidget())
  leftColor: vec3 = new vec3(0.2, 0.85, 1.0)

  @input
  @widget(new ColorWidget())
  rightColor: vec3 = new vec3(1.0, 0.25, 0.75)

  @input
  @widget(new ColorWidget())
  @hint('Secondary line colour (rails, inner rings, brackets)')
  secondaryColor: vec3 = new vec3(0.8, 0.95, 1.0)

  @input
  intensity: number = 1

  @input
  glitch: number = 0.5

  @input
  @hint('Line thickness multiplier')
  thickness: number = 1

  @input
  @hint('Animate in on start. Turn off when a HandRigController drives the rig')
  showOnStart: boolean = true

  @ui.group_start('Elements')
  @input
  wristRings: boolean = true
  @input
  forearmBrace: boolean = true
  @input
  tendons: boolean = true
  @input
  fingerRings: boolean = true
  @input
  backPlate: boolean = true
  @input
  palmReticle: boolean = true
  @input
  tipMarkers: boolean = true
  @input
  sidePanel: boolean = true
  @ui.group_end
  private source: HandJointSource = null
  private hands: HandFx[] = []
  private camT: Transform = null
  private time = 0
  private styles: { [key: string]: LineStyle } = {}
  private batch: SkinBatch = null
  private batchMat: Material = null
  private shown = false
  private pending: HandJointSource = null
  private pendingTimer = 0

  onAwake(): void {
    this.createEvent('OnStartEvent').bind(() => this.start())
    this.createEvent('LateUpdateEvent').bind(() => this.update())
  }

  /** Animate all outline elements in (staggered). */
  animateIn(): void {
    this.shown = true
  }

  /** Animate all outline elements out (staggered, reverse order). */
  animateOut(): void {
    this.shown = false
  }

  get isShown(): boolean {
    return this.shown
  }

  /**
   * Read joints from a provider (real hand tracking, or the FakePunches preview helper).
   * When visible, the outlines animate out, re-attach to the new joints and animate back in.
   */
  setJointSource(src: HandJointSource, crossfade: boolean = true): void {
    if (!src || src === this.source) return
    if (this.hands.length === 0) {
      this.source = src
      this.build()
      return
    }
    if (!crossfade || !this.shown || this.hands.every((h) => h.presence.hidden)) {
      this.applySource(src)
      return
    }
    this.pending = src
    this.pendingTimer = 0
  }

  /** Strike feedback: the hand's overlay swells and glitches for a moment. */
  strikeKick(side: HandSide): void {
    const h = this.hands.find((x) => x.side === side)
    if (!h) return
    h.kick = 1
    h.glitchUntil = this.time + 0.09
  }

  get jointSource(): HandJointSource {
    return this.source
  }

  private start(): void {
    this.findCamera()
    if (this.hands.length === 0) this.build()
    if (this.showOnStart) this.animateIn()
  }

  private build(): void {
    if (!this.source) return
    this.batchMat = LINE_BATCH_MATERIAL.clone()
    this.batchMat.mainPass.intensity = this.intensity
    this.batchMat.mainPass.glitch = this.glitch
    this.batch = new SkinBatch('HandRigFX_Batch', this.batchMat)
    this.hands = [this.buildHand('left'), this.buildHand('right')]
    this.batch.build()
    const n = this.hands.reduce((a, h) => a + h.elems.length, 0)
    console.log('[HandRigFX] ' + n + ' outline elements on 2 hands, 1 draw call')
  }

  private applySource(src: HandJointSource): void {
    this.source = src
    this.pending = null
    this.hands.forEach((h) => this.cacheJoints(h))
  }

  private cacheJoints(h: HandFx): void {
    h.joints = {}
    for (const n of JOINT_NAMES) {
      const t = this.source.getJoint(h.side, n)
      if (t) h.joints[n] = t
    }
  }

  // ------------------------------------------------------------------ build

  private mat(key: string, color: vec3, intensity: number, sweep: number, dash: number = 0): LineStyle {
    if (this.styles[key]) return this.styles[key]
    const c = color.uniformScale(intensity)
    this.styles[key] = { color: [c.x, c.y, c.z, dash / 10], uv1: [sweep, Math.random() * 100] }
    return this.styles[key]
  }

  private add(h: HandFx, name: string, geo: PieceGeo, style: LineStyle, pose: (f: Frame) => PoseOut | null): Elem {
    const o = this.batch.add(geo, style.uv1, style.color)
    o.name = name + '_' + h.side
    const t = o.getTransform()
    t.setWorldScale(vec3.zero())
    const e: Elem = { obj: o, t, pose, shown: false }
    h.elems.push(e)
    return e
  }

  private buildHand(side: HandSide): HandFx {
    const h = new HandFx(side)
    this.cacheJoints(h)
    // build for the full joint set; missing joints are handled per frame
    const has = (n: string) => n !== 'forearm'
    const k = this.thickness
    const acc = side === 'left' ? this.leftColor : this.rightColor
    const sec = this.secondaryColor
    const mA = this.mat(side + 'A', acc, 1.0, 0.5)
    const mS = this.mat(side + 'S', sec, 0.75, -0.35)
    const mT = this.mat(side + 'T', acc.uniformScale(0.85), 0.9, 1.3)
    const mD = this.mat(side + 'D', sec, 0.6, 0.2, 7)

    const ringRot = (f: Frame, spin: number) => safeLook(f.arm, f.back).multiply(rz(spin))

    if (this.wristRings) {
      const r1 = Geo.get('wr1' + k, (g) => g.segRing(4.7, 0.22 * k, 3, 0.18))
      const r2 = Geo.get('wr2' + k, (g) => g.segRing(5.4, 0.12 * k, 6, 0.35, 15))
      this.add(h, 'WristRing_A', r1, mA, (f) => ({ pos: f.wrist.add(f.arm.uniformScale(1.2)), rot: ringRot(f, f.t * 40) }))
      this.add(h, 'WristRing_B', r2, mD, (f) => ({ pos: f.wrist.add(f.arm.uniformScale(2.7)), rot: ringRot(f, -f.t * 25) }))
    }

    if (this.forearmBrace) {
      const half = Geo.get('brace' + k, (g) => g.arcTube(4.9, 0.18 * k, -20, 200, 22))
      for (const d of [9, 17]) this.add(h, 'Brace_' + d, half, mA, (f) => ({ pos: f.wrist.add(f.arm.uniformScale(d)), rot: ringRot(f, 0) }))
      const rail = Geo.get('line', (g) => g.lineBox())
      for (const ang of [90, 30, 150]) {
        this.add(h, 'Rail_' + ang, rail, mS, (f) => {
          const rot = ringRot(f, 0)
          const off = rot.multiplyVec3(new vec3(Math.cos(ang * DEG), Math.sin(ang * DEG), 0)).uniformScale(5.0)
          return { pos: f.wrist.add(f.arm.uniformScale(2)).add(off), rot, scale: new vec3(0.13 * k, 0.13 * k, 17) }
        })
      }
    }

    if (this.tendons) {
      const line = Geo.get('line', (g) => g.lineBox())
      for (const fn of FINGERS) {
        if (!has(fn + '-0')) continue
        this.add(h, 'Tendon_' + fn, line, mT, (f) => {
          const a = f.wrist.add(f.back.uniformScale(2.0)).add(f.fwd.uniformScale(1.2))
          const b = f.j(fn + '-0').add(f.back.uniformScale(1.9))
          const d = b.sub(a)
          return { pos: a, rot: safeLook(d, f.back), scale: new vec3(0.09 * k, 0.09 * k, d.length) }
        })
      }
    }

    if (this.fingerRings) {
      const ringA = Geo.get('fr0' + k, (g) => g.segRing(1.4, 0.09 * k, 2, 0.28))
      const ringB = Geo.get('fr1' + k, (g) => g.segRing(1.25, 0.08 * k, 3, 0.4, 30))
      const chains = FINGERS.concat(['thumb'])
      for (const fn of chains) {
        for (let s = 0; s < 2; s++) {
          const a = fn + '-' + (fn === 'thumb' ? s + 1 : s)
          const b = fn + '-' + (fn === 'thumb' ? s + 2 : s + 1)
          if (!has(a) || !has(b)) continue
          const dir = s === 0 ? 1 : -1
          this.add(h, 'FingerRing_' + a, s === 0 ? ringA : ringB, s === 0 ? mA : mS, (f) => {
            const pa = f.j(a)
            const pb = f.j(b)
            return { pos: vec3.lerp(pa, pb, 0.5), rot: safeLook(pb.sub(pa), f.back).multiply(rz(f.t * 60 * dir)) }
          })
        }
      }
    }

    const handCenter = (f: Frame) => vec3.lerp(f.wrist, f.j('mid-0'), 0.55)
    if (this.backPlate) {
      const frame = Geo.get('plate' + k, (g) =>
        g.flat(
          chamferRect(5.8, 6.4, 1.0).concat([
            [-2.1, -2.3, 0.2, -2.3],
            [-2.1, -1.85, -0.9, -1.85],
            [1.2, 2.3, 2.1, 2.3],
          ]),
          0.12 * k,
        ),
      )
      const br = Geo.get('plateBr' + k, (g) => g.flat(brackets(7.0, 7.6, 1.2), 0.15 * k))
      const dia = Geo.get('plateDia' + k, (g) => g.flat(chamferRect(1.5, 1.5, 0), 0.1 * k))
      this.add(h, 'BackPlate', frame, mA, (f) => ({ pos: handCenter(f).add(f.back.uniformScale(2.3)), rot: safeLook(f.back, f.fwd) }))
      this.add(h, 'BackBrackets', br, mS, (f) => ({ pos: handCenter(f).add(f.back.uniformScale(2.5)), rot: safeLook(f.back, f.fwd) }))
      this.add(h, 'BackDiamond', dia, mS, (f) => ({ pos: handCenter(f).add(f.back.uniformScale(2.4)), rot: safeLook(f.back, f.fwd).multiply(rz(45 + f.t * 90)) }))
    }

    if (this.palmReticle) {
      const ring = Geo.get('palmRing' + k, (g) => {
        for (let s = 0; s < 4; s++) g.flatArc(2.4, 0.12 * k, s * 90 + 12, s * 90 + 78, 8)
      })
      const ticks: number[][] = []
      for (let i = 0; i < 12; i++) {
        const a = i * 30 * DEG
        ticks.push([Math.cos(a) * 2.9, Math.sin(a) * 2.9, Math.cos(a) * 3.3, Math.sin(a) * 3.3])
      }
      const tickMesh = Geo.get('palmTicks' + k, (g) => g.flat(ticks, 0.1 * k))
      this.add(h, 'PalmRing', ring, mA, (f) => ({ pos: handCenter(f).sub(f.back.uniformScale(2.0)), rot: safeLook(f.back.uniformScale(-1), f.fwd).multiply(rz(f.t * 30)) }))
      this.add(h, 'PalmTicks', tickMesh, mS, (f) => ({ pos: handCenter(f).sub(f.back.uniformScale(2.05)), rot: safeLook(f.back.uniformScale(-1), f.fwd).multiply(rz(-f.t * 12)) }))
    }

    if (this.tipMarkers) {
      const mark = Geo.get('tip' + k, (g) => g.flat(brackets(1.2, 1.2, 0.4), 0.08 * k))
      for (const fn of ['thumb'].concat(FINGERS)) {
        const tip = fn + '-3'
        const prev = fn + '-2'
        if (!has(tip) || !has(prev)) continue
        this.add(h, 'Tip_' + fn, mark, mS, (f) => {
          const pt = f.j(tip)
          const pos = pt.add(pt.sub(f.j(prev)).normalize().uniformScale(0.7))
          return { pos, rot: safeLook(f.camPos.sub(pos), f.camUp).multiply(rz(45 + f.t * 50)) }
        })
      }
    }

    if (this.sidePanel) {
      const frame = Geo.get('panel' + k, (g) => g.flat(chamferRect(4.6, 2.8, 0.5), 0.1 * k))
      const bar = Geo.get('bar', (g) => g.flat([[0, 0, 1, 0]], 1))
      const panelPose = (f: Frame) => {
        const pos = f.wrist.add(f.arm.uniformScale(8)).add(f.out.uniformScale(6.2)).add(f.back.uniformScale(1.0))
        return { pos, rot: safeLook(f.camPos.sub(pos), vec3.up()) }
      }
      this.add(h, 'Panel', frame, mA, panelPose)
      for (let i = 0; i < 4; i++) {
        this.add(h, 'PanelBar_' + i, bar, i === 0 ? mA : mS, (f) => {
          const p = panelPose(f)
          const v = 0.35 + 0.3 * Math.sin(f.t * (0.9 + i * 0.37) + i * 2.1) + 0.2 * Math.sin(f.t * 2.3 + i)
          const len = 3.4 * clamp01(v)
          const local = new vec3(-1.75, 0.85 - i * 0.55, 0.01)
          return { pos: p.pos.add(p.rot.multiplyVec3(local)), rot: p.rot, scale: new vec3(Math.max(len, 0.05), 0.2 * k, 1) }
        })
      }
    }
    h.presence = new StaggerSet(h.elems.length, 0.35, 0.2, 0.022, 0.008)
    return h
  }

  private findCamera(): void {
    if (this.cameraObject) {
      this.camT = this.cameraObject.getTransform()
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
        this.camT = cam.getTransform()
        return
      }
    }
  }

  // ------------------------------------------------------------------ frame

  private frame(h: HandFx): Frame {
    const J = h.joints
    const pos = (n: string) => (J[n] || J['wrist']).getWorldPosition()
    const wrist = pos('wrist')
    const mid = pos('mid-0')
    const fwd = mid.sub(wrist).normalize()
    let out = J['pinky-0'] && J['index-0'] ? pos('pinky-0').sub(pos('index-0')) : vec3.right()
    let back = J['index-0'] && J['pinky-0'] ? pos('index-0').sub(wrist).cross(pos('pinky-0').sub(wrist)) : vec3.up()
    if (h.side === 'right') back = back.uniformScale(-1)
    back = back.sub(fwd.uniformScale(back.dot(fwd))).normalize()
    out = out.sub(fwd.uniformScale(out.dot(fwd))).normalize()
    let arm = fwd.uniformScale(-1)
    if (J['forearm']) arm = J['forearm'].getWorldRotation().multiplyVec3(Z_AXIS).normalize()
    const camPos = this.camT ? this.camT.getWorldPosition() : vec3.zero()
    const camUp = this.camT ? this.camT.getWorldRotation().multiplyVec3(vec3.up()) : vec3.up()
    return {
      wrist,
      fwd,
      back,
      out,
      arm,
      t: this.time,
      camPos,
      camUp,
      j: (n: string) => pos(n),
      has: (n: string) => !!J[n],
    }
  }

  private update(): void {
    const dt = getDeltaTime()
    this.time += dt
    if (!this.source) return

    // cross-fade between joint sources: wait until everything is out (or a timeout), then switch
    if (this.pending) {
      this.pendingTimer += dt
      if (this.hands.every((h) => h.presence.hidden) || this.pendingTimer > 0.8) this.applySource(this.pending)
    }

    for (const h of this.hands) {
      if (!h.presence) continue
      h.kick *= Math.exp(-dt * 9)
      const ok = !!h.joints['wrist'] && !!h.joints['mid-0']
      const tracked = ok && (!this.source.isTracked || this.source.isTracked(h.side))
      h.presence.setTarget(this.shown && tracked && !this.pending)
      h.presence.update(dt)
      if (h.presence.hidden) {
        for (const e of h.elems)
          if (e.shown) {
            e.shown = false
            e.t.setWorldScale(vec3.zero())
          }
        continue
      }

      // occasional glitch burst: the whole overlay jumps a few mm
      if (this.time > h.nextGlitch) {
        h.glitchUntil = this.time + 0.06 + Math.random() * 0.1
        h.nextGlitch = this.time + (1.2 + Math.random() * 3) / Math.max(this.glitch, 0.05)
      }
      const g = this.time < h.glitchUntil
      const jit = 0.8 * this.glitch + 1.2 * h.kick
      h.jitter = g ? new vec3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).uniformScale(jit) : vec3.zero()

      const f = ok ? this.frame(h) : null
      h.elems.forEach((e, i) => {
        const raw = h.presence.raw(i)
        const p = f && raw > 0 ? e.pose(f) : null
        // flicker while booting / shutting down, and drop a few pieces during glitch bursts
        const flicker = raw < 1 && Math.random() < 0.3
        const show = !!p && !flicker && !(g && Math.random() < 0.15)
        if (!show) {
          if (e.shown) {
            e.shown = false
            e.t.setWorldScale(vec3.zero())
          }
          return
        }
        e.shown = true
        const k = h.presence.value(i)
        e.t.setWorldPosition(p.pos.add(h.jitter))
        e.t.setWorldRotation(p.rot)
        const s = p.scale || new vec3(1, 1, 1)
        // grow in along the line / ring plane, slightly over-scaled while booting
        e.t.setWorldScale(s.uniformScale(k * (1 + 0.15 * (1 - k)) * (1 + 0.22 * h.kick)))
      })
    }
  }
}
