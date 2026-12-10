import {Creature} from "./Creature"
import {RETRO, RetroUI} from "../../Scripts/RetroUI"

/**
 * FightManager - an automated real-time brawl between two Creatures.
 *
 * Places the arena on the floor in front of the wearer, stands the two creatures side by side
 * facing each other (you see them side-on), then each one walks in, attacks on a cooldown,
 * knocks the other back and knocks its parts off, until one falls over.
 * Start: pinch the Fight button (or autoStartSeconds for testing).
 *
 * Sounds are found by asset name in `sounds` (round_one, fight, finish_him, ko, you_win, you_lose,
 * game_over, flawless_victory, punch_1.., hit_metal_1.., whoosh, part_clatter_1.., roar, body_fall,
 * button_click). Missing ones are skipped.
 */
@component
export class FightManager extends BaseScriptComponent {
  @input
  player: Creature

  @input
  enemy: Creature

  @input
  @hint("Parent of both creatures; moved onto the floor in front of you")
  arena: SceneObject

  @input
  @hint("The Camera object (the wearer's head)")
  head: SceneObject

  @input
  @hint("How far in front of you the arena goes (cm)")
  distanceCm: number = 150

  @input
  @hint("Floor height below your eyes (cm). ~140 standing, ~100 for a table")
  floorBelowEyesCm: number = 140

  @input
  @hint("Gap between the two creatures at the start (cm)")
  startGapCm: number = 70

  @input
  walkSpeedCm: number = 22

  @input
  @hint("How far apart they stand to fight (1 = head reaches the other's body; bigger = less overlap)")
  fightSpacing: number = 1.35

  @input
  @hint("Attack clip speed (1 = as animated)")
  attackSpeed: number = 1.6

  @input
  @hint("When in the attack clip the blow lands (0..1)")
  hitAt: number = 0.5

  @input
  @hint("Seconds between attacks: min and max")
  cooldown: vec2 = new vec2(0.4, 1.3)

  @input
  @hint("HP fraction at which the announcer says 'Finish him!'")
  finishAt: number = 0.25

  @input
  @allowUndefined
  @hint("Optional: Text for the result / prompt")
  statusText: Text

  @input
  @allowUndefined
  @hint("Optional: Text above the player / enemy for their HP")
  playerLabel: Text

  @input
  @allowUndefined
  enemyLabel: Text

  @input
  @allowUndefined
  @hint("Optional: a UIKit button or SIK Interactable. Pinching it starts / restarts the fight")
  fightButton: SceneObject

  @input
  @allowUndefined
  @hint("Optional: the button's label")
  fightButtonText: Text

  @input
  @allowUndefined
  @hint("Stand mode: a UIKit button shown during the fight that takes you back to building your creature")
  backButton: SceneObject

  @input
  @hint("Back button: how far left of the Fight button (cm)")
  backButtonLeftCm: number = 22

  @input
  @hint("Fight button distance in front of you (cm)")
  buttonDistanceCm: number = 50

  @input
  @hint("Fight button height below your eyes (cm)")
  buttonBelowEyesCm: number = 25

  @input
  @hint("Sound effects and announcer lines, matched by asset name")
  sounds: AudioTrackAsset[] = []

  @input
  @hint("Stand mode: the player is built on a stand first. Rival, labels and button stay hidden until showFightButton / the stand hands the player over (adoptPlayer)")
  waitForStand: boolean = false

  @input
  @hint("Stand mode: how far apart they start on the first fight, so they walk in to meet (cm)")
  walkInGapCm: number = 110

  @input
  @hint("Testing: start this many seconds after the lens starts (-1 = wait for the button)")
  autoStartSeconds: number = -1

  private state: "waiting" | "intro" | "fighting" | "over" = "waiting"
  private fighters: F[] = []
  private placed = false
  private audio: AudioComponent[] = []
  private nextAudio = 0
  private finishSaid = false
  private introT = 0
  /** When the meet-up intro animation ends (intro time), -1 = they haven't met yet */
  private introEnd = -1
  private gapOverride = -1
  /** Stand mode: the button press goes here until the player has been handed over (adoptPlayer) */
  onFightPressed: (() => void) | null = null
  /** Stand mode: the Back button was pressed; the fight has been stopped and the player is free to take back */
  onBackPressed: (() => void) | null = null
  /** Bumped when a fight is abandoned, so its pending delayed calls do nothing */
  private session = 0

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.start())
    this.createEvent("UpdateEvent").bind(() => this.tick(Math.min(getDeltaTime(), 0.05)))
  }

  private start() {
    if (this.player && this.enemy && !this.waitForStand) {
      this.player.foe = this.enemy
      this.enemy.foe = this.player
    }
    this.fighters = [new F(this.player), new F(this.enemy)]
    for (let i = 0; i < 6; i++) this.audio.push(this.getSceneObject().createComponent("Component.AudioComponent"))
    let lastClatter = 0
    for (const f of this.fighters)
      f.c.onPartLanded = () => {
        if (getTime() - lastClatter < 0.12) return // a burst of parts: don't stack the clatters
        lastClatter = getTime()
        this.sfx("part_clatter", 0.6)
      }
    this.hookButton()
    // retro arcade look, once UIKit has built its own visuals
    this.after(0.1, () => {
      // the same label list for both, so FIGHT!, REMATCH and BACK all get one text size
      const labels = ["FIGHT!", "REMATCH", "BACK"]
      this.retroize(this.fightButton, RETRO.primary, labels)
      this.retroize(this.backButton, RETRO.secondary, labels)
    })
    this.hook(this.backButton, () => this.goBack())
    this.showHolder(this.backButton, false)
    if (this.waitForStand) {
      this.setStatus("")
      this.showButton(false)
      this.showLabels(false)
      // hide the rival once it has built itself
      this.after(0.2, () => {
        if (!this.placed && this.enemy) this.enemy.getSceneObject().enabled = false
      })
      if (this.autoStartSeconds >= 0) this.after(this.autoStartSeconds, () => this.pressFight())
      return
    }
    this.setStatus("Pinch FIGHT!")
    // stand the creatures on the floor in front of you once head tracking has settled
    this.after(0.5, () => {
      if (this.placed) return
      this.place()
      this.lineUp()
      this.placeButton()
    })
    if (this.autoStartSeconds >= 0) this.after(this.autoStartSeconds, () => this.begin())
  }

  private hookButton() {
    if (this.fightButton && !this.hook(this.fightButton, () => this.pressFight()))
      print("[Fight] fightButton has no UIKit button / Interactable - use autoStartSeconds or add one")
  }

  /** Swap a UIKit button's rounded visual for the shared retro block, and restyle its label to match */
  private retroize(button: SceneObject, palette: any, labels: string[]) {
    if (!button || !RetroUI.instance) return
    let size = new vec3(14, 5, 1)
    for (const c of button.getComponents("Component.ScriptComponent") as any[]) {
      if (!c || !c.visual) continue
      if (c.size) size = c.size
      const v = c.visual.renderMeshVisual
      if (v) v.enabled = false
    }
    const vis = RetroUI.build(button, size.x, size.y, palette, [], 30, "RetroLook")
    for (let i = 0; i < button.getChildrenCount(); i++) {
      const t = button.getChild(i).getComponent("Component.Text") as Text
      if (!t) continue
      RetroUI.styleLabel(t, size.x, size.y, labels)
      t.setRenderOrder(36)
      const tt = button.getChild(i).getTransform()
      const p = tt.getLocalPosition()
      tt.setLocalPosition(new vec3(p.x, p.y, Math.max(p.z, 0.1)))
      vis.text = t
    }
    vis.setPalette(palette)
  }

  private hook(button: SceneObject, fn: () => void): boolean {
    if (!button) return false
    for (const c of button.getComponents("Component.ScriptComponent") as any[]) {
      // UIKit buttons have onTriggerUp, SIK Interactables onTriggerEnd
      const ev = c && (c.onTriggerUp || c.onTriggerEnd)
      if (ev && ev.add) {
        ev.add(() => {
          this.sfx("button_click")
          fn()
        })
        return true
      }
    }
    return false
  }

  /** Stand mode: stop the fight, put both creatures back together and hand the player back (onBackPressed) */
  goBack() {
    if (!this.waitForStand || !this.placed) return
    this.session++
    this.state = "waiting"
    this.placed = false
    this.finishSaid = false
    this.setStatus("")
    this.showButton(false)
    this.showHolder(this.backButton, false)
    this.showLabels(false)
    if (this.fightButtonText) this.fightButtonText.text = "FIGHT!"
    for (const f of this.fighters) {
      f.attackT = -1
      f.c.reset()
    }
    this.player.foe = null
    this.enemy.foe = null
    if (this.enemy) this.enemy.getSceneObject().enabled = false
    print("[Fight] back to the stand")
    if (this.onBackPressed) this.onBackPressed()
  }

  private pressFight() {
    if (this.waitForStand && !this.placed && this.onFightPressed) {
      this.showButton(false)
      this.onFightPressed()
    } else this.begin()
  }

  /** Stand mode: show or hide the Fight button (e.g. once the creature has all its parts) */
  showFightButton(on: boolean) {
    if (this.state == "intro" || this.state == "fighting") return
    this.showButton(on)
    this.setStatus(on ? "Pinch FIGHT!" : "")
  }

  /**
   * Stand mode: take the player off the stand. The arena is laid out on the floor (groundY) so the player
   * stays exactly where it is, facing the way it faces; the rival will come in from in front of it.
   */
  adoptPlayer(groundY: number) {
    if (!this.arena || !this.player) return
    this.placed = true
    const pt = this.player.getSceneObject().getTransform()
    const pos = pt.getWorldPosition()
    let f = this.player.facingWorld()
    f = new vec3(f.x, 0, f.z).normalize()
    const half = this.walkInGapCm / 2
    const t = this.arena.getTransform()
    // arena +x = the player's facing; the player stands at x = -half - frontCm
    t.setWorldRotation(quat.angleAxis(Math.atan2(-f.z, f.x), vec3.up()))
    t.setWorldPosition(new vec3(pos.x, groundY, pos.z).add(f.uniformScale(half + this.player.frontCm)))
    t.setWorldScale(vec3.one())
    this.player.getSceneObject().setParent(this.arena)
    this.player.basePos = new vec3(-half - this.player.frontCm, 0, 0)
    this.player.yaw = Math.PI / 2
    this.gapOverride = this.walkInGapCm
  }

  private showLabels(on: boolean) {
    for (const l of [this.playerLabel, this.enemyLabel]) if (l) l.getSceneObject().enabled = on
  }

  /** Place the arena (first time) and (re)start the fight */
  begin() {
    if (this.state == "fighting" || this.state == "intro") return
    if (!this.placed) this.place()
    if (this.enemy) this.enemy.getSceneObject().enabled = true
    this.player.foe = this.enemy
    this.enemy.foe = this.player
    this.showLabels(true)
    this.lineUp()
    const [a, b] = this.fighters
    for (const f of this.fighters) {
      f.cool = 0.3 + Math.random() * 0.8
      f.attackT = -1
    }
    this.finishSaid = false
    this.showButton(false)
    if (this.waitForStand && this.backButton) {
      this.placeHolder(this.backButton, -this.backButtonLeftCm)
      this.showHolder(this.backButton, true)
    }
    // arcade intro: "Round one... FIGHT!"
    this.state = "intro"
    this.setStatus("ROUND 1")
    this.sfx("round_one")
    this.introT = 0
    this.introEnd = -1
  }

  /** Intro: they walk in to meet, both do their intro (roar) face to face, then "FIGHT!" */
  private walkIn(dt: number) {
    this.introT += dt
    let met = true
    const [a, b] = this.fighters
    for (const [me, foe] of [[a, b], [b, a]]) {
      const c = me.c
      const to = foe.c.basePos.sub(c.basePos)
      const dist = new vec3(to.x, 0, to.z).length
      c.yaw = Math.atan2(to.x, to.z)
      const reach = (c.frontCm * 0.9 + 4) * this.fightSpacing
      // +0.5 cm: stepping exactly to reach can leave float error, and they'd 'walk' on the spot forever
      if (dist > reach + 0.5 && this.introEnd < 0) {
        met = false
        if (c.clip != c.walkClip) c.play(c.walkClip, true)
        const step = Math.min(this.walkSpeedCm * 1.3 * dt, dist - reach)
        c.basePos = c.basePos.add(new vec3(to.x, 0, to.z).normalize().uniformScale(step))
      } else if (this.introEnd < 0 && c.clip != c.idleClip) c.play(c.idleClip, true)
    }
    if (met && this.introEnd < 0) {
      // face to face: both strike their intro pose
      const len = Math.max(a.c.play(a.c.introClip, false), b.c.play(b.c.introClip, false))
      this.sfx("roar", 0.8)
      this.introEnd = Math.max(this.introT + Math.min(len, 4), 2)
    }
    if ((this.introEnd >= 0 && this.introT >= this.introEnd) || this.introT > 12) {
      for (const f of this.fighters) f.c.play(f.c.idleClip, true)
      this.setStatus("FIGHT!")
      this.sfx("fight")
      this.state = "fighting"
      print(`[Fight] start: ${a.c.displayName} (${a.c.maxHp} hp) vs ${b.c.displayName} (${b.c.maxHp} hp)`)
      this.after(1.0, () => {
        if (this.state == "fighting") this.setStatus("")
      })
    }
  }

  /** Both creatures back in one piece at their corners, facing each other */
  private lineUp() {
    const half = (this.gapOverride > 0 ? this.gapOverride : this.startGapCm) / 2
    this.gapOverride = -1
    const [a, b] = this.fighters
    a.c.reset()
    b.c.reset()
    a.c.basePos = new vec3(-half - a.c.frontCm, 0, 0)
    b.c.basePos = new vec3(half + b.c.frontCm, 0, 0)
    a.c.yaw = Math.PI / 2 // facing +x
    b.c.yaw = -Math.PI / 2
  }

  private place() {
    this.placed = true
    if (!this.head || !this.arena) return
    const h = this.head.getTransform()
    const look = h.forward.uniformScale(-1) // LS cameras look down -z
    const flat = new vec3(look.x, 0, look.z).normalize()
    const p = h.getWorldPosition().add(flat.uniformScale(this.distanceCm))
    const t = this.arena.getTransform()
    t.setWorldPosition(new vec3(p.x, h.getWorldPosition().y - this.floorBelowEyesCm, p.z))
    // arena +z points back at you, so its +x is your right
    t.setWorldRotation(quat.angleAxis(Math.atan2(-flat.x, -flat.z), vec3.up()))
  }

  /** Diagnostics: every 2 s of intro / fight, one line with frame rate and where the fighters are */
  private diagFrames = 0
  private diagGame = 0
  private diagT = -1
  private diag(dt: number) {
    if (this.state != "intro" && this.state != "fighting") {
      this.diagT = -1
      return
    }
    const now = getTime()
    if (this.diagT < 0) {
      this.diagT = now
      this.diagFrames = 0
      this.diagGame = 0
    }
    this.diagFrames++
    this.diagGame += dt
    const real = now - this.diagT
    if (real < 2) return
    const [a, b] = this.fighters
    const to = b.c.basePos.sub(a.c.basePos)
    const dist = new vec3(to.x, 0, to.z).length
    const reach = (a.c.frontCm * 0.9 + 4) * this.fightSpacing
    const who = (f: F) =>
      `${f.c.displayName} ${f.c.clip || "-"} hp ${f.c.hp.toFixed(0)}` +
      (f.attackT >= 0 ? ` attacking ${f.attackT.toFixed(1)}/${f.attackLen.toFixed(1)}s` : ` cool ${f.cool.toFixed(1)}`)
    print(
      `[Fight] diag ${this.state}: ${(this.diagFrames / real).toFixed(0)} fps, game time x${(this.diagGame / real).toFixed(2)}, ` +
        `gap ${dist.toFixed(0)} cm (reach ${reach.toFixed(0)}) | ${who(a)} | ${who(b)}`
    )
    this.diagT = now
    this.diagFrames = 0
    this.diagGame = 0
  }

  private tick(dt: number) {
    this.updateLabels()
    this.diag(dt)
    if (this.state == "intro" && dt > 0) this.walkIn(dt)
    if (this.state != "fighting" || dt <= 0) return
    // alternate who goes first so neither always lands the first blow
    const first = Math.random() < 0.5 ? 0 : 1
    for (const i of [first, 1 - first]) this.think(this.fighters[i], this.fighters[1 - i], dt)
    const [a, b] = this.fighters
    if (!a.c.alive || !b.c.alive) this.finish(a.c.alive ? a : b)
  }

  private think(me: F, foe: F, dt: number) {
    const c = me.c
    if (!c.alive || !foe.c.alive) return
    const to = foe.c.basePos.sub(c.basePos)
    const dist = new vec3(to.x, 0, to.z).length
    c.yaw = Math.atan2(to.x, to.z)
    const reach = (c.frontCm * 0.9 + 4) * this.fightSpacing

    if (me.attackT >= 0) {
      me.attackT += dt
      if (!me.landed && me.attackT >= me.attackLen * this.hitAt) {
        me.landed = true
        if (dist <= reach * 1.5) {
          const dmg = c.power * (0.75 + Math.random() * 0.5)
          foe.c.takeHit(dmg, c.basePos)
          this.sfx("punch")
          if (foe.c.lastKnocked > 0) this.sfx("hit_metal", 0.8)
          print(`[Fight] ${c.displayName} hits ${foe.c.displayName} for ${dmg.toFixed(0)} -> ${foe.c.hp.toFixed(0)} hp, ${foe.c.partsLeft()} parts left`)
          if (!this.finishSaid && foe.c.alive && foe.c.hp <= foe.c.maxHp * this.finishAt) {
            this.finishSaid = true
            this.setStatus(foe === this.fighters[1] ? "FINISH HIM!" : "DON'T GIVE UP!")
            this.sfx("finish_him")
            this.after(1.6, () => {
              if (this.state == "fighting") this.setStatus("")
            })
          }
        }
      }
      if (me.attackT >= me.attackLen) {
        me.attackT = -1
        me.cool = this.cooldown.x + Math.random() * (this.cooldown.y - this.cooldown.x)
        c.play(c.idleClip, true)
      }
      return
    }

    me.cool -= dt
    if (dist > reach + 0.5) {
      if (c.clip != c.walkClip) c.play(c.walkClip, true)
      const step = Math.min(this.walkSpeedCm * dt, dist - reach)
      c.basePos = c.basePos.add(new vec3(to.x, 0, to.z).normalize().uniformScale(step))
    } else if (me.cool <= 0) {
      me.attackLen = c.play(c.attackClip, false, this.attackSpeed) || 0.8
      me.attackT = 0
      me.landed = false
      this.sfx("whoosh", 0.5)
    } else if (c.clip != c.idleClip) {
      c.play(c.idleClip, true)
    }
  }

  private finish(winner: F) {
    this.state = "over"
    const won = winner === this.fighters[0]
    const flawless = winner.c.hp >= winner.c.maxHp
    this.setStatus("K.O.!")
    this.sfx("ko")
    this.after(0.5, () => this.sfx("body_fall"))
    print(`[Fight] over: ${winner.c.displayName} wins with ${winner.c.hp.toFixed(0)} hp`)
    this.after(1.6, () => {
      winner.c.play(winner.c.danceClip, true) // victory dance, until the rematch
      this.sfx("roar")
      this.setStatus(flawless ? "FLAWLESS VICTORY" : won ? "YOU WIN!" : "YOU LOSE")
      this.sfx(flawless ? "flawless_victory" : won ? "you_win" : "you_lose")
    })
    if (!won) this.after(3.4, () => this.sfx("game_over"))
    this.after(4.2, () => {
      if (this.fightButtonText) this.fightButtonText.text = "REMATCH"
      this.showButton(true)
    })
  }

  private updateLabels() {
    const pairs: [Text, Creature][] = [
      [this.playerLabel, this.player],
      [this.enemyLabel, this.enemy]
    ]
    for (const [label, c] of pairs) {
      if (!label || !c) continue
      const n = 10,
        full = Math.round((n * Math.max(0, c.hp)) / c.maxHp)
      label.text = `${c.displayName}\n${"|".repeat(full)}${".".repeat(n - full)}`
      const p = c.basePos.add(new vec3(0, c.heightCm + 12, 0))
      label.getSceneObject().getTransform().setLocalPosition(p)
    }
  }

  /**
   * Hide / show the button. Never disable the UIKit button itself: it moves its own transform
   * for its press/hover animation, and disabling it mid-press leaves that offset behind, so it
   * drifts further away every round. Scale its parent (the holder) instead.
   */
  private showButton(on: boolean) {
    if (!this.fightButton) return
    if (on) this.placeButton()
    this.showHolder(this.fightButton, on)
  }

  private showHolder(button: SceneObject, on: boolean) {
    if (!button) return
    const holder = button.getParent()
    if (holder) holder.getTransform().setLocalScale(vec3.one().uniformScale(on ? 1 : 0.0001))
    else button.enabled = on
  }

  /** Put the button in front of you, below eye level, facing you (moves its holder, never the button).
   *  In stand mode BACK moves with it, to its left, so the two never overlap after you've turned. */
  private placeButton() {
    this.placeHolder(this.fightButton, 0)
    if (this.waitForStand && this.backButton) this.placeHolder(this.backButton, -this.backButtonLeftCm)
  }

  /** right: sideways offset (cm, + = to your right) */
  private placeHolder(button: SceneObject, right: number) {
    if (!button || !this.head) return
    const holder = button.getParent() || button
    const h = this.head.getTransform()
    const look = h.forward.uniformScale(-1)
    const flat = new vec3(look.x, 0, look.z).normalize()
    const side = new vec3(-flat.z, 0, flat.x) // your right
    const p = h
      .getWorldPosition()
      .add(flat.uniformScale(this.buttonDistanceCm))
      .add(new vec3(0, -this.buttonBelowEyesCm, 0))
      .add(side.uniformScale(right))
    const t = holder.getTransform()
    t.setWorldPosition(p)
    t.setWorldRotation(quat.angleAxis(Math.atan2(-flat.x, -flat.z), vec3.up()))
  }

  private setStatus(s: string) {
    if (this.statusText) this.statusText.text = s
  }

  // ---------- sound ----------

  /** Play a sound by name; a name without a number picks one of name_1, name_2... at random */
  private sfx(name: string, volume = 1) {
    if (!this.sounds || this.sounds.length == 0 || this.audio.length == 0) return
    const hits = this.sounds.filter((s) => s && (s.name == name || s.name.indexOf(name + "_") == 0))
    if (hits.length == 0) return
    const a = this.audio[this.nextAudio++ % this.audio.length]
    if (a.isPlaying()) a.stop(false)
    a.audioTrack = hits[Math.floor(Math.random() * hits.length)]
    a.volume = volume
    a.play(1)
  }

  private after(seconds: number, fn: () => void) {
    const e = this.createEvent("DelayedCallbackEvent")
    const s = this.session
    e.bind(() => {
      if (s === this.session) fn()
    })
    e.reset(seconds)
  }
}

class F {
  cool = 0
  attackT = -1
  attackLen = 1
  landed = false
  constructor(public c: Creature) {}
}
