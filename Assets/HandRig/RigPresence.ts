/**
 * StaggerSet — staggered 0..1 presence for a list of items, used to animate rig elements in and out.
 * Items ramp one after another (in: first to last, out: last to first). Interruptions are smooth
 * because every item ramps from its current value.
 */
export class StaggerSet {
  private v: number[] = []
  private inDelay: number[] = []
  private inDur: number[] = []
  private on = false
  private t = 0

  constructor(
    count: number,
    private defaultInDur: number = 0.35,
    private outDur: number = 0.2,
    private inStep: number = 0.03,
    private outStep: number = 0.01,
  ) {
    for (let i = 0; i < count; i++) {
      this.v.push(0)
      this.inDelay.push(i * inStep)
      this.inDur.push(defaultInDur)
    }
  }

  get count(): number {
    return this.v.length
  }

  get target(): boolean {
    return this.on
  }

  /** Override one item's animate-in delay / duration. */
  setIn(i: number, delay: number, dur: number): void {
    this.inDelay[i] = delay
    this.inDur[i] = dur
  }

  setTarget(on: boolean, instant: boolean = false): void {
    if (instant) for (let i = 0; i < this.v.length; i++) this.v[i] = on ? 1 : 0
    if (on === this.on) return
    this.on = on
    this.t = 0
  }

  update(dt: number): void {
    this.t += dt
    const n = this.v.length
    for (let i = 0; i < n; i++) {
      if (this.on) {
        if (this.v[i] < 1 && this.t >= this.inDelay[i]) this.v[i] = Math.min(1, this.v[i] + dt / Math.max(this.inDur[i], 0.01))
      } else if (this.v[i] > 0 && this.t >= (n - 1 - i) * this.outStep) {
        this.v[i] = Math.max(0, this.v[i] - dt / this.outDur)
      }
    }
  }

  /** Eased value 0..1. */
  value(i: number): number {
    const x = this.v[i]
    return x * x * (3 - 2 * x)
  }

  /** Raw linear value 0..1. */
  raw(i: number): number {
    return this.v[i]
  }

  /** True while any item is between 0 and 1. */
  get animating(): boolean {
    for (const x of this.v) if (x > 0 && x < 1) return true
    return false
  }

  /** True when every item is fully off. */
  get hidden(): boolean {
    for (const x of this.v) if (x > 0) return false
    return true
  }
}
