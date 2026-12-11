/**
 * HandRigController — single entry point for the hand overlays + fist-strike feedback.
 *
 *  - animateIn() / animateOut() / toggle(): the hand outlines boot in / shut down with staggered,
 *    glitchy animation.
 *  - Modes: 'untracked' (no real hands: nothing drawn) and 'tracked' (Specs hand tracking sees at least
 *    one hand: each hand's overlay shows only while that hand is tracked). Switching is debounced
 *    (acquireDelay / loseDelay) so brief tracking blips don't flicker the rig.
 *  - Fighting mode: a fist thrown forward fires a glitch-frame burst out of the knuckles in that arm's
 *    colour, flying where the user looks; strikes build an L/R combo (see FistStrikes, addOnStrike,
 *    strikeCombo).
 */
import { FistStrikes, findCameraTransform, StrikeEvent } from './FistStrikes'
import { HandJointSource, HandRigFX, HandSide } from './HandRigFX'
import { TrackedHandSource } from './TrackedHandSource'

export type HandRigMode = 'untracked' | 'tracked'

@component
export class HandRigController extends BaseScriptComponent {
  @input
  fx: HandRigFX

  @input
  @allowUndefined
  @hint('Real hand joints (Specs hand tracking)')
  tracked: TrackedHandSource

  @input
  @hint('Animate the rig in when the lens starts')
  playOnStart: boolean = true

  @ui.group_start('Fighting mode')
  @input
  @hint('Fist strikes fire glitch frames out of the fist and build an L/R combo')
  fightingMode: boolean = true

  @input
  @hint('Knuckle speed that counts as a strike (cm/s). Lower = easier')
  strikeSpeed: number = 110

  @input
  @hint('Seconds without a strike before the L/R combo resets')
  comboWindow: number = 1.2

  @input
  @hint('How far the glitch frame flies (cm)')
  strikeTravel: number = 45

  @input
  @hint('How long the glitch frame lives (s)')
  strikeLife: number = 0.6
  @ui.group_end

  @input
  @hint('Seconds a real hand must be tracked before switching to it')
  acquireDelay: number = 0.25

  @input
  @hint('Seconds without real hands before hiding the rig')
  loseDelay: number = 1.2

  @input
  @hint('Debug: behave as if real hands were detected')
  debugForceTracked: boolean = false

  @input
  @hint('Debug: scripted fake fists throwing an L/R combo in front of the camera (fighting-mode preview test)')
  debugFakePunches: boolean = false

  @input
  debugLogs: boolean = false

  private strikes: FistStrikes = null
  private fake: FakePunches = null
  private source: HandJointSource = null

  private mode: HandRigMode = 'untracked'
  private shown = false
  private seen = 0
  private lost = 0
  private modeCbs: ((mode: HandRigMode) => void)[] = []
  private strikeCbs: ((e: StrikeEvent) => void)[] = []

  onAwake(): void {
    this.createEvent('OnStartEvent').bind(() => this.start())
    this.createEvent('UpdateEvent').bind(() => this.update())
  }

  // ------------------------------------------------------------------ public API

  animateIn(): void {
    this.shown = true
    this.fx.animateIn()
  }

  animateOut(): void {
    this.shown = false
    this.fx.animateOut()
  }

  toggle(): void {
    if (this.shown) this.animateOut()
    else this.animateIn()
  }

  get isShown(): boolean {
    return this.shown
  }

  get currentMode(): HandRigMode {
    return this.mode
  }

  addOnModeChanged(cb: (mode: HandRigMode) => void): void {
    this.modeCbs.push(cb)
  }

  setFightingMode(on: boolean): void {
    this.fightingMode = on
  }

  get isFighting(): boolean {
    return this.fightingMode
  }

  /** Called on every detected fist strike (side, whole L/R combo, speed, direction...). */
  addOnStrike(cb: (e: StrikeEvent) => void): void {
    this.strikeCbs.push(cb)
  }

  /** Current L/R strike combo, e.g. "LRRL" ("" after comboWindow seconds without a strike). */
  get strikeCombo(): string {
    return this.strikes ? this.strikes.combo : ''
  }

  resetStrikeCombo(): void {
    if (this.strikes) this.strikes.resetCombo()
  }

  // ------------------------------------------------------------------ internals

  private start(): void {
    if (!this.fx) {
      console.error('[HandRigController] fx must be assigned')
      return
    }
    if (this.debugFakePunches) this.fake = new FakePunches(this.sceneObject)
    else if (!this.tracked) {
      console.error('[HandRigController] tracked (TrackedHandSource) must be assigned')
      return
    }
    this.source = this.fake ? this.fake : (this.tracked as unknown as HandJointSource)
    // always built (cheap, 1 draw call) so fighting mode can be switched on at runtime
    try {
      this.strikes = new FistStrikes(this.fx, { speed: this.strikeSpeed, comboWindow: this.comboWindow, travel: this.strikeTravel, life: this.strikeLife })
      this.strikes.debugLogs = this.debugLogs
      this.strikes.onStrike((e) => this.strikeCbs.forEach((cb) => cb(e)))
    } catch (e) {
      console.error('[HandRigController] fighting mode disabled: ' + e)
      this.strikes = null
    }
    this.fx.setJointSource(this.source, false)
    if (this.playOnStart) this.animateIn()
  }

  private update(): void {
    if (!this.fx || !this.source) return
    const dt = getDeltaTime()
    if (this.fake) this.fake.update(dt)
    const any = this.debugForceTracked || !!this.fake || this.tracked.anyTracked()
    if (any) {
      this.seen += dt
      this.lost = 0
    } else {
      this.lost += dt
      this.seen = 0
    }
    if (this.mode === 'untracked' && this.seen >= this.acquireDelay) this.applyMode('tracked')
    else if (this.mode === 'tracked' && this.lost >= this.loseDelay) this.applyMode('untracked')
    if (this.strikes) this.strikes.update(dt, this.fightingMode && this.shown && this.mode === 'tracked' ? this.source : null)
  }

  private applyMode(mode: HandRigMode): void {
    if (mode === this.mode) return
    this.mode = mode
    console.log('[HandRigController] mode -> ' + mode)
    this.modeCbs.forEach((cb) => cb(mode))
  }
}

/**
 * Preview-only stand-in for real hand tracking in fighting mode: two fists in a guard pose in front of
 * the camera throw the combo `script` (L/R), with a pause between rounds where the hands open (so the
 * fist gate is exercised too).
 */
class FakePunches implements HandJointSource {
  private joints: { [side: string]: { [name: string]: Transform } } = { left: {}, right: {} }
  private t = 0
  private camT: Transform = null
  private script = 'LRLLRRL'
  private gap = 0.42 // s between strikes
  private pause = 1.6 // s after the combo, hands open

  constructor(parent: SceneObject) {
    const names = ['wrist'].concat(['thumb', 'index', 'mid', 'ring', 'pinky'].reduce((a: string[], f) => a.concat([0, 1, 2, 3].map((k) => f + '-' + k)), []))
    for (const side of ['left', 'right']) {
      for (const n of names) {
        const o = global.scene.createSceneObject('FakePunch_' + side + '_' + n)
        o.setParent(parent)
        this.joints[side][n] = o.getTransform()
      }
    }
  }

  getJoint(side: HandSide, name: string): Transform | null {
    return this.joints[side][name] || null
  }

  isTracked(_side: HandSide): boolean {
    return true
  }

  update(dt: number): void {
    this.t += dt
    if (!this.camT) this.camT = findCameraTransform()
    if (!this.camT) return
    const round = this.script.length * this.gap + this.pause
    const c = this.t % round
    const step = Math.floor(c / this.gap)
    const local = c - step * this.gap
    for (const side of ['left', 'right'] as HandSide[]) {
      const ch = side === 'left' ? 'L' : 'R'
      let ext = 0
      if (step < this.script.length && this.script[step] === ch) {
        // out fast (0.1 s), hold, pull back slower
        ext = local < 0.1 ? 1 - Math.pow(1 - local / 0.1, 2) : local < 0.15 ? 1 : Math.max(0, 1 - (local - 0.15) / 0.25)
      }
      const fist = c < this.script.length * this.gap + 0.3
      this.pose(side, ext, fist)
    }
  }

  private pose(side: HandSide, ext: number, fist: boolean): void {
    const rot = this.camT.getWorldRotation()
    const cp = this.camT.getWorldPosition()
    const fwd = rot.multiplyVec3(new vec3(0, 0, -1))
    const up = rot.multiplyVec3(vec3.up())
    const right = rot.multiplyVec3(vec3.right())
    const sx = side === 'left' ? -1 : 1
    const guard = cp.add(fwd.uniformScale(26)).add(right.uniformScale(9 * sx)).sub(up.uniformScale(11))
    const target = cp.add(fwd.uniformScale(50)).add(right.uniformScale(3 * sx)).sub(up.uniformScale(4))
    const palm = vec3.lerp(guard, target, ext)
    const dir = target.sub(guard).normalize()
    const lat = right.uniformScale(-sx) // toward the thumb side (palm down)
    const J = this.joints[side]
    const set = (n: string, p: vec3) => J[n].setWorldPosition(p)
    const wrist = palm.sub(dir.uniformScale(4.5))
    set('wrist', wrist)
    const xs = [2.4, 0.8, -0.8, -2.4] // index .. pinky
    ;['index', 'mid', 'ring', 'pinky'].forEach((f, i) => {
      const k0 = palm.add(dir.uniformScale(3)).add(lat.uniformScale(xs[i]))
      set(f + '-0', k0)
      for (let j = 1; j <= 3; j++) {
        const open = k0.add(dir.uniformScale(j * 2.4))
        const curled = palm.add(dir.uniformScale(2.5 - j * 0.4)).add(lat.uniformScale(xs[i])).sub(up.uniformScale(1.5 + j * 0.4))
        set(f + '-' + j, fist ? curled : open)
      }
    })
    const t0 = wrist.add(lat.uniformScale(2.8)).add(dir.uniformScale(1.2))
    set('thumb-0', t0)
    const tip = fist ? palm.add(dir.uniformScale(2.2)).add(lat.uniformScale(1.2)).sub(up.uniformScale(2)) : t0.add(dir.uniformScale(6)).add(lat.uniformScale(1.5))
    set('thumb-1', vec3.lerp(t0, tip, 0.35))
    set('thumb-2', vec3.lerp(t0, tip, 0.7))
    set('thumb-3', tip)
  }
}
