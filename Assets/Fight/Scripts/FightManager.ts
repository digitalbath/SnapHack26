import {Creature} from "./Creature"
import { RETRO, RetroUI, HudBar, RetroPalette, RetroButtonVisual } from "../../Scripts/RetroUI"
import {ImpactFX} from "../../YegorFX/Scripts/ImpactFX"
import {SparkEmitter} from "../../YegorFX/Scripts/SparkEmitter"
import {ClashEjector} from "../../YegorFX/Scripts/ClashEjector"
import {HandRigController} from "../../HandRig/HandRigController"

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
  @hint("Gap left between the two snouts when they meet before the fight (cm), so they don't overlap. Capped so hits still land")
  meetClearanceCm: number = 4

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
  @hint("REMATCH / BACK: how far above the fight text (ROUND 1 / YOU WIN) their centres sit (cm)")
  buttonAboveTextCm: number = 12

  @input
  @hint("REMATCH / BACK: gap between the two when both show (cm)")
  buttonGapCm: number = 3

  @input
  @hint("REMATCH / BACK size multiplier")
  buttonScale: number = 1.3

  @input
  @hint("First fight from the stand: how far further out the rival starts, so it walks in from your left (cm)")
  rivalEntranceCm: number = 60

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
  @hint("Fight music: loops from the walk-in until the K.O., fades out the rest of the time")
  @allowUndefined
  music: AudioTrackAsset

  @input
  @hint("Fight music volume (0-1)")
  musicVolume: number = 0.6

  @input
  @hint("Fight music fade-in / fade-out time (s)")
  musicFadeIn: number = 0.6

  @input
  musicFadeOut: number = 2.0

  @input
  @allowUndefined
  @hint("Yegor's hand overlays + fist bursts: shown only from the walk-in to the K.O.")
  handRig: HandRigController

  @input
  @hint("Stand mode: the player is built on a stand first. Rival, labels and button stay hidden until showFightButton / the stand hands the player over (adoptPlayer)")
  waitForStand: boolean = false

  @input
  @hint("Stand mode: how far apart they start on the first fight, so they walk in to meet (cm)")
  walkInGapCm: number = 110

  @input
  @hint("Testing: start this many seconds after the lens starts (-1 = wait for the button)")
  autoStartSeconds: number = -1

  @input
  @allowUndefined
  @hint("Yegor's VFX: sparks on every hit (your hits fire-orange, the rival's electric-blue)")
  sparks: SparkEmitter

  @input
  @allowUndefined
  @hint("Yegor's VFX: plasma burst when a hit knocks parts off")
  plasmaFX: ImpactFX

  @input
  @hint("Hit effect: 0 = sparks (orange / electric blue), 1 = plasma burst in the attacker's colour + a small blast when parts fly off")
  hitStyle: number = 1

  @input
  @hint("Hit effect size (plasma style)")
  hitFxScale: number = 0.7

  @input
  @allowUndefined
  @hint("Yegor's VFX: metal debris from every part that flies off")
  debrisFX: ImpactFX

  @input
  @allowUndefined
  @hint("Yegor's VFX: explosion on the K.O.")
  explosionFX: ImpactFX

  @input
  @allowUndefined
  @hint("Yegor's VFX: coolant leak on the K.O.")
  coolantFX: ImpactFX

  @input
  @allowUndefined
  @hint("Yegor's kicked-out objects: now and then a hit sends an object flying off to set the floor on fire")
  ejector: ClashEjector

  @input
  @hint("Kick objects out of the fight (they land behind it in pink fire). Off: costs frames and reads oddly")
  useEjector: boolean = false

  /** GameFlow fills this with the player's scanned cut-outs; the ejector kicks out one of them (else its own image) */
  ejectTextures: Texture[] = []

  private state: "waiting" | "intro" | "fighting" | "over" = "waiting"
  private fighters: F[] = []
  private placed = false
  private audio: AudioComponent[] = []
  private nextAudio = 0
  private finishSaid = false
  private introT = 0
  /** When the meet-up intro animation ends (intro time), -1 = they haven't met yet */
  private introEnd = -1
  /** Stand mode: true = the player fights from your right; false (now) = from your left, on rematches too */
  private playerOnRight = false
  /** Stand mode, first fight: the player is still walking out to the left / turning round */
  private walkOut = false
  private outPhase: "out" | "turn" | "done" = "done"
  /** Stand mode, first fight: walk in to meet exactly at the stand's centre */
  private meetAtCentre = false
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
    // real time, so slow-mo doesn't slow the fades
    this.createEvent("UpdateEvent").bind(() => this.tickMusic(getDeltaTime()))
    this.createEvent("UpdateEvent").bind(() => this.tickPunchPrompt())
  }

  private musicAudio: AudioComponent = null
  private musicVol = 0

  private handsOn = false

  /** Music on (looping) during the walk-in and fight, faded out otherwise; the hand rig follows the same window */
  private tickMusic(dt: number) {
    const fightOn = this.state == "intro" || this.state == "fighting"
    if (this.handRig && fightOn != this.handsOn) {
      this.handsOn = fightOn
      if (fightOn) this.handRig.animateIn()
      else this.handRig.animateOut()
    }
    if (!this.music) return
    if (!this.musicAudio) {
      this.musicAudio = this.getSceneObject().createComponent("Component.AudioComponent")
      this.musicAudio.audioTrack = this.music
    }
    const a = this.musicAudio
    const want = this.state == "intro" || this.state == "fighting"
    if (want) {
      if (!a.isPlaying()) {
        this.musicVol = 0
        a.volume = 0
        a.play(-1) // -1 = loop forever: never stops mid-fight
      }
      this.musicVol = Math.min(1, this.musicVol + dt / Math.max(0.01, this.musicFadeIn))
    } else {
      if (!a.isPlaying()) return
      this.musicVol = Math.max(0, this.musicVol - dt / Math.max(0.01, this.musicFadeOut))
      if (this.musicVol <= 0) {
        a.stop(false)
        return
      }
    }
    a.volume = this.musicVol * this.musicVolume
  }

  private start() {
    if (this.ejector)
      this.ejector.addOnLaunch(() => {
        const t = this.ejectTextures.filter((x) => !!x)
        if (t.length) this.setEjectTexture(t[Math.floor(Math.random() * t.length)])
      })
    if (this.player && this.enemy && !this.waitForStand) {
      this.player.foe = this.enemy
      this.enemy.foe = this.player
    }
    this.fighters = [new F(this.player), new F(this.enemy)]
    for (const f of this.fighters)
      if (f.c)
        f.c.onPartKnocked = (p) => {
          if (this.debrisFX) this.debrisFX.fire(p, vec3.up())
        }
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
      const labels = RETRO.buttonLabels
      this.retroize(this.fightButton, RETRO.primary, labels)
      this.retroize(this.backButton, RETRO.secondary, labels)
      this.styleHud()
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
    // hologram hover glow + press flash
    if (vis.holo)
      for (const c of button.getComponents("Component.ScriptComponent") as any[]) {
        if (!c || !c.onHoverEnter || typeof c.onHoverEnter.add !== "function") continue
        c.onHoverEnter.add(() => vis.holo.setHover(true))
        if (c.onHoverExit) c.onHoverExit.add(() => vis.holo.setHover(false))
        const press = c.onTriggerDown || c.onTriggerStart || c.onTriggerUp
        if (press && typeof press.add === "function") press.add(() => vis.holo.press())
        break
      }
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
   * Stand mode: take the player off the stand. The arena is centred on the stand (where you were looking while
   * you built it), on the floor (groundY), with +x to your right. On the first fight the player walks out to your
   * left, turns round and comes back while the rival comes in from the right, so they meet where the stand was.
   */
  adoptPlayer(groundY: number) {
    if (!this.arena || !this.player) return
    this.placed = true
    const pos = this.player.getSceneObject().getTransform().getWorldPosition()
    let toStand = this.head ? pos.sub(this.head.getTransform().getWorldPosition()) : this.player.facingWorld().uniformScale(-1)
    toStand = new vec3(toStand.x, 0, toStand.z)
    const flat = toStand.length > 0.001 ? toStand.normalize() : new vec3(0, 0, -1)
    const t = this.arena.getTransform()
    // arena +z points back at you, so its +x is your right (same as place())
    t.setWorldRotation(quat.angleAxis(Math.atan2(-flat.x, -flat.z), vec3.up()))
    t.setWorldPosition(new vec3(pos.x, groundY, pos.z))
    t.setWorldScale(vec3.one())
    const yaw = this.player.yaw
    this.player.getSceneObject().setParent(this.arena)
    this.player.basePos = vec3.zero()
    this.player.yaw = yaw
    this.playerOnRight = false // player fights on the left, rival on the right
    this.walkOut = true
  }

  private showLabels(on: boolean) {
    for (const l of [this.playerLabel, this.enemyLabel]) if (l) l.getSceneObject().enabled = on
  }

  /** Place the arena (first time) and (re)start the fight */
  begin() {
    if (this.state == "fighting" || this.state == "intro") return
    this.punchedThisFight = false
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
    // particles bounce off the arena floor
    if (this.arena) {
      const floorY = this.arena.getTransform().getWorldPosition().y
      if (this.sparks) this.sparks.setFloor(floorY)
      for (const fx of [this.plasmaFX, this.debrisFX, this.explosionFX, this.coolantFX]) if (fx) fx.setFloor(floorY)
      if (this.ejector) {
        this.ejector.setFloor(floorY)
        for (const fx of [this.ejector.blastFX, this.ejector.fireFX]) if (fx) fx.setFloor(floorY)
      }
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
    if (this.walkOutStep(dt)) return // (not counted in introT, so the 12 s safety stop still fits)
    this.introT += dt
    let met = true
    const [a, b] = this.fighters
    const reachOf = (c: Creature) => (c.frontCm * 0.9 + 4) * this.fightSpacing
    // stand mode: each walks to its own spot either side of the stand's centre (x = 0), so they meet right there
    // far enough apart that the snouts don't overlap, but close enough that both can still land hits (hits reach 1.5x; 1.25 leaves room for knock-backs)
    const minReach = Math.min(reachOf(a.c), reachOf(b.c))
    const meetGap = Math.min(Math.max(minReach, a.c.frontCm + b.c.frontCm + this.meetClearanceCm), minReach * 1.25)
    const meetHalf = meetGap / 2
    for (const [me, foe] of [[a, b], [b, a]]) {
      const c = me.c
      const to = foe.c.basePos.sub(c.basePos)
      c.yaw = Math.atan2(to.x, to.z)
      let dir: vec3, left: number
      if (this.meetAtCentre) {
        const spot = new vec3(Math.sign(c.basePos.x - foe.c.basePos.x) * meetHalf, 0, 0)
        const d = spot.sub(c.basePos)
        left = new vec3(d.x, 0, d.z).length
        dir = left > 0 ? new vec3(d.x, 0, d.z).normalize() : vec3.zero()
      } else {
        const dist = new vec3(to.x, 0, to.z).length
        left = dist - meetGap
        dir = new vec3(to.x, 0, to.z).normalize()
      }
      // 0.5 cm slack: stepping exactly onto the spot can leave float error, and they'd 'walk' on the spot forever
      if (left > 0.5 && this.introEnd < 0) {
        met = false
        if (c.clip != c.walkClip) c.play(c.walkClip, true)
        c.basePos = c.basePos.add(dir.uniformScale(Math.min(this.walkSpeedCm * 1.3 * dt, left)))
      } else if (this.introEnd < 0 && c.clip != c.idleClip) c.play(c.idleClip, true)
    }
    if (met && this.introEnd < 0) {
      // face to face: both strike their intro pose
      const len = Math.max(a.c.play(a.c.introClip, false), b.c.play(b.c.introClip, false))
      print(`[Fight] met: player x ${a.c.basePos.x.toFixed(1)}, rival x ${b.c.basePos.x.toFixed(1)} (0 = where the stand was)`)
      this.sfx("roar", 0.8)
      this.introEnd = Math.max(this.introT + Math.min(len, 4), 2)
    }
    if ((this.introEnd >= 0 && this.introT >= this.introEnd) || this.introT > 12) {
      for (const f of this.fighters) f.c.play(f.c.idleClip, true)
      this.setStatus("FIGHT!")
      this.sfx("fight")
      this.state = "fighting"
      // where they met is where they fight: knocked back, they step back in to these spots (no drifting)
      this.homes = [a.c.basePos, b.c.basePos]
      print(`[Fight] start: ${a.c.displayName} (${a.c.maxHp} hp) vs ${b.c.displayName} (${b.c.maxHp} hp)`)
      this.after(1.0, () => {
        if (this.state == "fighting") this.setStatus("")
        if (this.state == "fighting" && !this.punchedThisFight) this.showPunchPrompt()
      })
    }
  }

  /** Both creatures back in one piece at their corners, facing each other */
  private lineUp() {
    const half = (this.gapOverride > 0 ? this.gapOverride : this.startGapCm) / 2
    this.gapOverride = -1
    const [a, b] = this.fighters
    if (this.walkOut) {
      // first fight from the stand: the player starts on the stand's spot and walks out to the left; the rival
      // comes in from the right to as far out as the player will go, so they meet in the middle
      const out = this.walkInGapCm / 2
      const yaw = a.c.yaw
      a.c.reset()
      b.c.reset()
      a.c.basePos = vec3.zero()
      a.c.yaw = yaw
      b.c.basePos = new vec3(out + Math.max(0, this.rivalEntranceCm), 0, 0) // walks in to +out (mirror of where the player turns) while you walk out
      b.c.yaw = -Math.PI / 2 // facing -x, towards the middle
      this.outPhase = "out"
      this.meetAtCentre = true
      return
    }
    this.meetAtCentre = false
    const side = this.playerOnRight ? -1 : 1 // the side the rival starts on
    a.c.reset()
    b.c.reset()
    a.c.basePos = new vec3(-side * (half + a.c.frontCm), 0, 0)
    b.c.basePos = new vec3(side * (half + b.c.frontCm), 0, 0)
    a.c.yaw = (side * Math.PI) / 2 // facing the rival
    b.c.yaw = (-side * Math.PI) / 2
  }

  /** Turn c towards yaw at up to speed rad/s; true once it's there */
  private turnTo(c: Creature, yaw: number, speed: number, dt: number): boolean {
    let d = yaw - c.yaw
    while (d > Math.PI) d -= 2 * Math.PI
    while (d < -Math.PI) d += 2 * Math.PI
    const step = speed * dt
    if (Math.abs(d) <= step) {
      c.yaw = yaw
      return true
    }
    c.yaw += Math.sign(d) * step
    return false
  }

  /** First fight from the stand: walk out to the left, turn round. True while that's still going on */
  private walkOutStep(dt: number): boolean {
    if (this.outPhase == "done") return false
    const [a, b] = this.fighters
    const c = a.c
    const out = this.walkInGapCm / 2
    // meanwhile the rival walks in from your right to its mark, then waits there
    const rl = b.c.basePos.x - out
    if (rl > 0.5) {
      b.c.yaw = -Math.PI / 2
      if (b.c.clip != b.c.walkClip) b.c.play(b.c.walkClip, true)
      b.c.basePos = b.c.basePos.add(new vec3(-Math.min(this.walkSpeedCm * 1.3 * dt, rl), 0, 0))
    } else if (b.c.clip != b.c.idleClip) b.c.play(b.c.idleClip, true)
    if (this.outPhase == "out") {
      const faced = this.turnTo(c, -Math.PI / 2, 6, dt) // face your left first
      const left = c.basePos.x + out
      if (faced && left > 0.5) {
        if (c.clip != c.walkClip) c.play(c.walkClip, true)
        c.basePos = c.basePos.add(new vec3(-Math.min(this.walkSpeedCm * 1.3 * dt, left), 0, 0))
      } else if (faced) {
        this.outPhase = "turn"
        c.play(c.idleClip, true)
        print(`[Fight] walked out to x ${c.basePos.x.toFixed(0)} cm, turning round (rival at x ${b.c.basePos.x.toFixed(0)})`)
      }
      return true
    }
    // turn round to face the rival, then the normal walk-in takes over
    if (this.turnTo(c, Math.PI / 2, 4, dt)) {
      print("[Fight] turned round, walking in")
      this.outPhase = "done"
      this.walkOut = false
      return false
    }
    return true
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

  private homes: vec3[] = []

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
          this.hitFX(me, foe)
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
    const home = this.homes[this.fighters.indexOf(me)]
    const toHome = home ? home.sub(c.basePos) : vec3.zero()
    const offHome = new vec3(toHome.x, 0, toHome.z).length
    if (home && offHome > 1.5 && c.knockVel.length < 5) {
      // knocked off its spot: walk back to it (the foe holds its ground instead of following)
      if (c.clip != c.walkClip) c.play(c.walkClip, true)
      const step = Math.min(this.walkSpeedCm * 1.3 * dt, offHome)
      c.basePos = c.basePos.add(new vec3(toHome.x, 0, toHome.z).normalize().uniformScale(step))
    } else if (!home && dist > reach + 0.5) {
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

  /** The ejector's flying sprite (its "EjectedObject" child) shows this image */
  private setEjectTexture(tex: Texture) {
    const o = this.ejector.getSceneObject()
    for (let k = 0; k < o.getChildrenCount(); k++) {
      const c = o.getChild(k)
      if (c.name !== "EjectedObject") continue
      const rmv = c.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (!rmv || !rmv.mainMaterial) return
      rmv.mainMaterial.mainPass.baseTex = tex
      this.ejector.texture = tex // its per-frame sizing reads the aspect from here
    }
  }

  /** Arena-local cm to world */
  private toWorld(local: vec3): vec3 {
    return this.arena ? this.arena.getTransform().getWorldTransform().multiplyPoint(local) : local
  }

  /** Sparks where the blow lands, sprayed on through the target; plasma too if parts came off */
  private hitFX(me: F, foe: F) {
    const a = me.c.basePos,
      b = foe.c.basePos
    const flat = new vec3(b.x - a.x, 0, b.z - a.z)
    const along = flat.length > 0.001 ? flat.normalize() : new vec3(1, 0, 0)
    // on the target's near side, about chest height
    const local = b.sub(along.uniformScale(foe.c.frontCm * 0.5)).add(new vec3(0, foe.c.heightCm * 0.55, 0))
    const pos = this.toWorld(local)
    const rot = this.arena ? this.arena.getTransform().getWorldRotation() : quat.quatIdentity()
    const dir = rot.multiplyVec3(along.add(new vec3(0, 0.6, 0)).normalize())
    if (this.hitStyle == 1 && this.plasmaFX) {
      // the attacker's bar colour: you blue, the rival orange
      const pal = me === this.fighters[0] ? RETRO.secondary : RETRO.primary
      const ac = pal.accent,
        gl = pal.glow
      this.plasmaFX.fire(pos, dir, {
        scale: this.hitFxScale,
        colorA: new vec4(ac.x, ac.y, ac.z, 1),
        colorB: new vec4(gl.x, gl.y, gl.z, 1),
        intensity: 1.4
      })
      if (this.explosionFX && foe.c.lastKnocked > 0)
        this.explosionFX.fire(pos, dir, { scale: this.hitFxScale * 0.55, colorA: new vec4(ac.x, ac.y, ac.z, 1), colorB: new vec4(gl.x, gl.y, gl.z, 1), intensity: 1.2 })
    } else {
      if (this.sparks) this.sparks.burst(pos, dir, me === this.fighters[0] ? SparkEmitter.FIRE : SparkEmitter.ELECTRIC)
      if (this.plasmaFX && foe.c.lastKnocked > 0) this.plasmaFX.fire(pos, dir)
    }
    if (this.ejector && this.useEjector) this.ejector.notifyClash(pos)
  }

  private finish(winner: F) {
    this.state = "over"
    const loser = this.fighters[0] === winner ? this.fighters[1] : this.fighters[0]
    const body = this.toWorld(loser.c.basePos.add(new vec3(0, loser.c.heightCm * 0.4, 0)))
    // full props: hit blasts leave their size / tint on the pooled slots
    if (this.explosionFX)
      this.explosionFX.fire(body, vec3.up(), { scale: 1, colorA: new vec4(1, 0.5, 0.1, 1), colorB: new vec4(0.55, 0.07, 0.02, 1), intensity: 1.6 })
    if (this.coolantFX) this.after(0.3, () => this.coolantFX.fire(body, vec3.up()))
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

  private bars: (HudBar | null)[] = [null, null]

  /** Fight text in the game's style: the big status line, and a name + health bar over each fighter
   *  (you in blue, the rival in orange) */
  private styleHud() {
    if (!RetroUI.instance) return
    if (this.statusText) {
      const lines = ["ROUND 1", "FIGHT!", "FINISH HIM!", "DON'T GIVE UP!", "K.O.!", "FLAWLESS VICTORY", "YOU WIN!", "YOU LOSE", "PINCH FIGHT!"]
      RetroUI.styleLabel(this.statusText, 70, 13, lines)
      this.tintText(this.statusText, RETRO.primary)
    }
    const pairs: [Text, RetroPalette][] = [
      [this.playerLabel, RETRO.secondary],
      [this.enemyLabel, RETRO.primary]
    ]
    pairs.forEach(([label, pal], i) => {
      if (!label) return
      const names = [this.player, this.enemy].filter((c) => !!c).map((c) => c.displayName)
      RetroUI.styleLabel(label, 24, 4.2, names)
      this.tintText(label, pal)
      const bar = new HudBar(label.getSceneObject(), 22, 2, pal, i == 0 ? "PlayerBar" : "RivalBar")
      bar.root.getTransform().setLocalPosition(new vec3(0, -2.6, 0))
      bar.setFraction(1, true)
      this.bars[i] = bar
    })
  }

  private tintText(t: Text, p: RetroPalette) {
    t.textFill.color = p.text
    if (t.outlineSettings && t.outlineSettings.fill)
      t.outlineSettings.fill.color = new vec4((p.text.x + p.glow.x) / 2, (p.text.y + p.glow.y) / 2, (p.text.z + p.glow.z) / 2, 1)
  }

  private updateLabels() {
    const pairs: [Text, Creature][] = [
      [this.playerLabel, this.player],
      [this.enemyLabel, this.enemy]
    ]
    const dt = Math.min(getDeltaTime(), 0.05)
    pairs.forEach(([label, c], i) => {
      if (!label || !c) return
      const bar = this.bars[i]
      if (bar) {
        label.text = c.displayName
        bar.setFraction(Math.max(0, c.hp) / c.maxHp, c.hp >= c.maxHp)
        bar.update(dt)
      } else {
        const n = 10,
          full = Math.round((n * Math.max(0, c.hp)) / c.maxHp)
        label.text = `${c.displayName}\n${"|".repeat(full)}${".".repeat(n - full)}`
      }
      const p = c.basePos.add(new vec3(0, c.heightCm + 14, 0))
      label.getSceneObject().getTransform().setLocalPosition(p)
    })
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

  private fightBtnOn = false
  private backBtnOn = false

  private showHolder(button: SceneObject, on: boolean) {
    if (!button) return
    if (button === this.fightButton) this.fightBtnOn = on
    if (button === this.backButton) this.backBtnOn = on
    this.layoutButtons()
    const holder = button.getParent()
    if (holder) holder.getTransform().setLocalScale(vec3.one().uniformScale(on ? this.buttonScale : 0.0001))
    else button.enabled = on
  }

  /** Put the button in front of you, below eye level, facing you (moves its holder, never the button).
   *  In stand mode BACK moves with it, to its left, so the two never overlap after you've turned. */
  private placeButton() {
    this.placeHolder(this.fightButton, 0)
    if (this.waitForStand && this.backButton) this.placeHolder(this.backButton, -this.backButtonLeftCm)
  }

  /**
   * Once the arena is placed: the visible buttons sit in a row centred above the fight text, facing you
   * (one button: centred; two: BACK on the left, REMATCH on the right, the pair centred)
   */
  private layoutButtons() {
    if (!this.arena || !this.placed) return
    const row = [this.backBtnOn ? this.backButton : null, this.fightBtnOn ? this.fightButton : null].filter((b) => !!b)
    if (!row.length) return
    const at = this.arena.getTransform()
    const textY = this.statusText ? this.statusText.getSceneObject().getTransform().getLocalPosition().y : 75
    const step = RETRO.buttonW * this.buttonScale + this.buttonGapCm
    row.forEach((b, i) => {
      const holder = b.getParent() || b
      const x = (i - (row.length - 1) / 2) * step
      holder.getTransform().setWorldPosition(at.getWorldTransform().multiplyPoint(new vec3(x, textY + this.buttonAboveTextCm, 2)))
      holder.getTransform().setWorldRotation(at.getWorldRotation()) // arena +z points back at you
    })
  }

  /** right: sideways offset (cm, + = to your right); before the arena is placed only (in front of your head) */
  private placeHolder(button: SceneObject, right: number) {
    if (!button) return
    if (this.arena && this.placed) return this.layoutButtons()
    if (!this.head) return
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

  // ---------- PUNCH prompt: in front of the fighters from the start of the fight until your first punch ----------

  @input
  @hint("PUNCH prompt: height above the floor and distance in front of the fighters (toward you), cm")
  punchPromptPos: vec3 = new vec3(0, 24, 32)

  private punchVis: RetroButtonVisual | null = null
  private punchT = 0
  private punchedThisFight = false
  private punchHooked = false

  private showPunchPrompt() {
    if (!this.arena || !RetroUI.instance) return
    if (this.handRig && !this.punchHooked) {
      this.punchHooked = true
      this.handRig.addOnStrike(() => this.onUserPunch())
    }
    this.hidePunchPrompt()
    // solid orange HUD panel (the hologram frame is blue-only)
    const ui = RetroUI.instance as any
    const holo = ui.holoStyle
    ui.holoStyle = false
    const vis = RetroUI.build(this.arena, 24, 8, RETRO.primary, ["PUNCH!"], 60, "PunchPrompt", true)
    ui.holoStyle = holo
    if (vis.text) vis.text.text = "PUNCH!"
    vis.root.getTransform().setLocalPosition(this.punchPromptPos)
    this.punchVis = vis
    this.punchT = 0
    print("[Fight] PUNCH prompt up")
  }

  private onUserPunch() {
    if (this.state != "fighting") return
    this.punchedThisFight = true
    if (this.punchVis) print("[Fight] first punch: PUNCH prompt off")
    this.hidePunchPrompt()
  }

  private hidePunchPrompt() {
    if (this.punchVis) this.punchVis.root.destroy()
    this.punchVis = null
  }

  /** Pops in, then pulses; gone once the fight is over */
  private tickPunchPrompt() {
    if (!this.punchVis) return
    if (this.state != "fighting") {
      this.hidePunchPrompt()
      return
    }
    this.punchT += getDeltaTime()
    const pop = Math.min(1, this.punchT / 0.25)
    const k = (1 - Math.pow(1 - pop, 3)) * (1 + 0.08 * Math.sin(this.punchT * 7))
    this.punchVis.root.getTransform().setLocalScale(new vec3(k, k, k))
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
