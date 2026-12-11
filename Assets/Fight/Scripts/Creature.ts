import {HoloSurfaceFX} from "../../YegorFX/HoloSurface/HoloSurfaceFX"
/**
 * Creature - a rigged creature built from scanned objects.
 *
 * Hangs one static mesh on every bone of the rig (bone direction = the mesh's longest axis),
 * plays the rig's clips by keyword, and in a fight knocks parts off as its HP drops.
 * Clips are found by name: any clip whose name contains the keyword ("walk", "attack", ...).
 * Missing idle / hit / death clips are faked in code until the rig has them.
 *
 * Bone units: whatever the rig uses (the FBX's Armature carries the scale). Everything here
 * that's in cm is in the creature's PARENT space (the arena).
 */

interface Part {
  o: SceneObject
  bone: SceneObject
  lp: vec3
  lr: quat
  ls: vec3
  attached: boolean
  vel: vec3
  spin: vec3
  radius: number
  resting: boolean
  landed: boolean
  /** Bone group the part dresses (scan-slot parts only) */
  key?: string
  /** 0..1 pop-in when the part is added */
  grow?: number
  /** Flat stand-in card: turns around its bone to face lookAtObject */
  billboard?: boolean
}

interface Bone {
  o: SceneObject
  len: number
}

@component
export class Creature extends BaseScriptComponent {
  @input
  @hint("Rig instance with the AnimationPlayer (the imported FBX prefab)")
  rig: SceneObject

  @input
  @hint("Meshes to build the creature from (scans). Paired with Part Materials by index")
  partMeshes: RenderMesh[]

  @input
  partMaterials: Material[]

  @input
  @hint("Changes which mesh goes on which bone")
  seed: number = 1

  @input
  @hint("Creature height in cm (from its lowest to its highest bone)")
  heightCm: number = 45

  @input
  @hint("How much of each bone the mesh covers (1 = bone length)")
  partFill: number = 1.15

  @input
  @hint("Most of its parts (0..1) that can fall off before it dies, so it stays recognisable. On death the rest go")
  maxPartLoss: number = 0.4

  @input
  displayName: string = "You"

  @input
  maxHp: number = 100

  @input
  @hint("Damage per hit (randomised ±25%)")
  power: number = 12

  @input
  @allowUndefined
  @hint("Googly eyes on the head bone: a sphere mesh, a white and a black material. Leave empty for no eyes")
  eyeMesh: RenderMesh

  @input
  @allowUndefined
  @hint("The pupil part of the eye mesh (sits on the eyeball's surface)")
  eyePupilMesh: RenderMesh

  @input
  @allowUndefined
  eyeWhite: Material

  @input
  @allowUndefined
  eyePupil: Material

  @input
  @hint("Eye size as a fraction of the head bone's length")
  eyeSize: number = 0.42

  @input
  @hint("How often the eyes glance away from the enemy (0 = never, 1 = always)")
  lookAround: number = 0.3

  @input
  @hint("Parts come from this many scan slots at runtime (setSlotMesh); 0 = use Part Meshes above")
  slotCount: number = 0

  @input
  @allowUndefined
  @hint("Optional thin stick drawn along every bone, so the bare skeleton shows before parts arrive (a unit box)")
  boneMesh: RenderMesh

  @input
  @allowUndefined
  boneMaterial: Material

  @input
  @hint("Draw the bone sticks with Yegor's glitchy hologram box look (HoloSurfaceFX) instead of Bone Material")
  holoSticks: boolean = true

  @input
  @widget(new ColorWidget())
  @showIf("holoSticks")
  holoTint: vec4 = new vec4(0.2, 0.85, 1.0, 1)

  @input
  @showIf("holoSticks")
  @hint("0 = calm (no tearing, RGB split or colour fringes), 1 = Yegor's full glitch")
  holoGlitch: number = 0

  @input
  @hint("Clips by the end of their name; a comma list picks one at random each time. Empty or not found: faked in code")
  idleClip: string = "idle"

  @input
  walkClip: string = "walk"

  @input
  attackClip: string = "attack,attack_2"

  @input
  @hint("Played when it first appears and when the fighters meet, before FIGHT!")
  introClip: string = "intro"

  @input
  @hint("Celebration: the winner dances, and it dances once when all its parts are on")
  danceClip: string = "dance,dance_2"

  @input
  hitClip: string = "hit"

  @input
  deathClip: string = "death"

  @input
  @hint("Default cross-fade duration (seconds) when transitioning between animation clips")
  defaultBlendSec: number = 0.35

  hp = 100
  alive = true
  /** Where the creature stands, in the arena (cm). The fight moves this; offsets are added on top. */
  basePos = vec3.zero()
  /** Facing angle (radians, around world up, in the arena) */
  yaw = 0
  /** How far its head reaches in front of its root (cm) */
  frontCm = 20
  /** How far its tail reaches behind its root (cm) */
  backCm = 20
  /** Called when a knocked-off part first hits the floor */
  onPartLanded: () => void = null
  /** Called with the world position of every part the moment it's knocked off (for debris effects) */
  onPartKnocked: (worldPos: vec3) => void = null
  /** Parts knocked off by the last hit */
  lastKnocked = 0

  private anim: AnimationPlayer
  private activeClip: AnimationClip | null = null
  private blendFrom: AnimationClip | null = null
  private blendTo: AnimationClip | null = null
  private blendElapsed = 0
  private blendDur = 0
  private blendToAfterFrom = true
  private bones: Bone[] = []
  private parts: Part[] = []
  private scale = 1
  private footY = 0
  private fwdYaw = 0
  private current = ""
  /** Knockback slide velocity (cm/s, arena space) */
  knockVel = vec3.zero()
  private flinch = 0
  private death = -1
  private deathAxis = vec3.right()
  private built = false
  /** Bone groups (a bone, or a left/right pair), and which scan slot's mesh each one wears (-1 = bare) */
  private keys: string[] = []
  private keyBones: {[k: string]: Bone[]} = {}
  private owner: number[] = []
  private slotMeshes: ({mesh: RenderMesh; mat: Material; billboard: boolean} | null)[] = []
  private sticks: SceneObject[] = []
  private stickKeys: {o: SceneObject; key: string}[] = []
  /** Eyes: like parts, but they only come off when the creature dies */
  private eyes: Part[] = []
  private looks: {t: Transform; eye: Transform; axis: vec3; cur: quat; wob: vec3; wobVel: vec3; part: Part}[] = []
  private glance = vec3.zero()
  private glanceTo = vec3.zero()
  private glanceTimer = 0
  /** The creature its eyes follow (set by the FightManager) */
  foe: Creature = null
  /** What the eyes follow when there's no foe (e.g. the user's head while it waits on the stand) */
  lookAtObject: SceneObject = null
  /** Head bone, for others to look at */
  headBone: SceneObject = null

  onAwake() {
    this.anim = this.rig.getComponent("Component.AnimationPlayer")
    this.addMissingTips(this.rig)
    this.collectBones(this.rig)
    this.createEvent("OnStartEvent").bind(() => this.build())
    this.createEvent("UpdateEvent").bind(() => this.tick(getDeltaTime()))
  }

  // ---------- building ----------

  /**
   * Rigs exported without leaf bones (no "_end" tips) leave the last bone of each chain with no length.
   * Add the tips back, at the T-rex rig's lengths (rig units, along the bone's +Y); unknown leaves get 60% of
   * their parent bone.
   */
  private static readonly TIP_LENGTHS: {[bone: string]: number} = {
    calf: 1.117,
    tail3: 0.922,
    hand: 0.874,
    head: 1.864,
    mouth: 1.171
  }

  private addMissingTips(o: SceneObject) {
    for (let i = 0; i < o.getChildrenCount(); i++) {
      const c = o.getChild(i)
      if (c.name.indexOf("_end") >= 0) continue
      if (!/^B_/.test(c.name)) {
        this.addMissingTips(c) // e.g. the armature node: look inside
        continue
      }
      let hasEnd = false,
        hasBone = false
      for (let k = 0; k < c.getChildrenCount(); k++) {
        const n = c.getChild(k).name
        if (n.indexOf("_end") >= 0) hasEnd = true
        else if (/^B_/.test(n)) hasBone = true
      }
      if (!hasEnd) {
        const key = Object.keys(Creature.TIP_LENGTHS).find((k) => new RegExp("_" + k + "(_[LR])?$").test(c.name))
        let len = key ? Creature.TIP_LENGTHS[key] : 0
        if (!len && !hasBone) len = c.getTransform().getLocalPosition().length * 0.6
        if (len > 0 && !/root/i.test(c.name)) {
          const tip = global.scene.createSceneObject(c.name + "_end")
          tip.setParent(c)
          tip.getTransform().setLocalPosition(new vec3(0, len, 0))
        }
      }
      this.addMissingTips(c)
    }
  }

  private collectBones(o: SceneObject) {
    for (let i = 0; i < o.getChildrenCount(); i++) {
      const c = o.getChild(i)
      if (c.name.indexOf("_end") < 0 && c.getChildrenCount() > 0 && /^B_/.test(c.name)) {
        let len = 0
        for (let k = 0; k < c.getChildrenCount(); k++)
          len = Math.max(len, c.getChild(k).getTransform().getLocalPosition().length)
        if (len > 0) this.bones.push({o: c, len: len})
      }
      this.collectBones(c)
    }
  }

  build() {
    if (this.built) return
    this.built = true
    this.measure()
    const n = Math.min(this.partMeshes.length, this.partMaterials.length)
    if (this.slotCount > 0) this.groupBones()
    else if (n == 0) print(`[Creature] ${this.displayName}: no part meshes - showing the bare rig`)
    this.addSticks()
    for (const b of this.bones) {
      if (n == 0 || this.slotCount > 0) break
      const key = b.o.name.replace(/_[LR]$/, "") // left and right get the same mesh
      const pick = this.hash(key + ":" + this.seed)
      this.parts.push(this.attach(b, this.partMeshes[pick % n], this.partMaterials[pick % n], pick))
    }
    this.addEyes()
    this.hp = this.maxHp
    this.play(this.idleClip, true, 1, 0)
    print(
      `[Creature] ${this.displayName}: ${this.parts.length} parts on ${this.bones.length} bones, ` +
        `x${this.scale.toFixed(3)}, front ${this.frontCm.toFixed(0)} cm, back ${this.backCm.toFixed(0)} cm`
    )
  }

  /** Split the bones into slotCount groups, evenly, left and right of a pair in the same group */
  private groupBones() {
    this.keys = []
    this.keyBones = {}
    for (const b of this.bones) {
      if (/root/i.test(b.o.name)) continue // floor-to-hips bone: a mesh on it reads as a third leg
      const k = b.o.name.replace(/_[LR]$/, "") // left and right of a pair always share a mesh
      if (!this.keyBones[k]) {
        this.keys.push(k)
        this.keyBones[k] = []
      }
      this.keyBones[k].push(b)
    }
    // a fixed shuffle, so which bones change hands looks random but is the same every time
    this.keys.sort((x, y) => this.hash(x + ":" + this.seed) - this.hash(y + ":" + this.seed))
    this.owner = this.keys.map(() => -1)
    this.slotMeshes = []
    for (let i = 0; i < this.slotCount; i++) this.slotMeshes.push(null)
  }

  /** Thin sticks along the bones so the skeleton is visible while it's bare */
  private addSticks() {
    if (!this.boneMesh || !this.boneMaterial) return
    const ext = this.boneMesh.aabbMax.sub(this.boneMesh.aabbMin)
    const ctr = this.boneMesh.aabbMin.add(this.boneMesh.aabbMax).uniformScale(0.5)
    const thick = Math.min(...this.bones.map((b) => b.len)) * 0.35
    for (const b of this.bones) {
      if (/root/i.test(b.o.name)) continue // floor-to-hips bone: as a stick it reads as an extra leg
      const o = global.scene.createSceneObject(b.o.name + " stick")
      o.setParent(b.o)
      this.sticks.push(o)
      this.stickKeys.push({o, key: b.o.name.replace(/_[LR]$/, "")})
      const v = o.createComponent("Component.RenderMeshVisual")
      v.mesh = this.boneMesh
      if (this.holoSticks) HoloSurfaceFX.apply(v, {tint: this.holoTint, accent: this.holoTint, glitchAmount: this.holoGlitch})
      else v.mainMaterial = this.boneMaterial
      const sc = new vec3(thick / ext.x, b.len / ext.y, thick / ext.z)
      const t = o.getTransform()
      t.setLocalScale(sc)
      t.setLocalPosition(new vec3(0, b.len / 2, 0).sub(new vec3(ctr.x * sc.x, ctr.y * sc.y, ctr.z * sc.z)))
    }
  }

  /**
   * A scan slot got a mesh (or lost it: null). The first mesh covers the whole creature; each later one
   * takes a fair share of bones from the meshes already on it; a removed mesh's bones go back to the others.
   * Only between fights.
   */
  /** billboard: the mesh is a flat card (a cut-out stand-in) that turns around its bone to face the viewer */
  setSlotMesh(
    slot: number,
    mesh: RenderMesh | null,
    mat: Material | null,
    billboard = false,
    rebalance = true,
    instant = false
  ) {
    if (!this.built) this.build()
    if (slot < 0 || slot >= this.slotMeshes.length) return
    const before = this.owner.slice()
    const had = this.slotMeshes[slot] != null
    this.slotMeshes[slot] = mesh && mat ? {mesh, mat, billboard} : null
    const filled = () => this.slotMeshes.map((m, i) => (m ? i : -1)).filter((i) => i >= 0)
    const count = (s: number) => this.owner.filter((o) => o === s).length
    if (this.slotMeshes[slot] && !had) {
      const others = filled().filter((i) => i !== slot)
      if (others.length == 0) {
        // first mesh: everything
        for (let i = 0; i < this.owner.length; i++) this.owner[i] = slot
      } else {
        // take a fair share, always from whichever mesh has the most
        const want = Math.round(this.keys.length / (others.length + 1))
        for (let n = 0; n < want; n++) {
          let from = others[0]
          for (const o of others) if (count(o) > count(from)) from = o
          const i = this.owner.indexOf(from)
          if (i < 0) break
          this.owner[i] = slot
        }
      }
    } else if (!this.slotMeshes[slot]) {
      // removed: either leave those bones bare (intro strip-off) or redistribute to remaining meshes
      const rest = rebalance ? filled() : []
      for (let i = 0; i < this.owner.length; i++) {
        if (this.owner[i] !== slot) continue
        if (rest.length == 0) {
          this.owner[i] = -1
          continue
        }
        let to = rest[0]
        for (const o of rest) if (count(o) < count(to)) to = o
        this.owner[i] = to
      }
    }
    // rebuild the bone groups that changed hands (or whose slot got a new mesh)
    for (let i = 0; i < this.keys.length; i++) {
      if (this.owner[i] === before[i] && !(this.owner[i] === slot && had)) continue
      this.dressKey(i, instant)
    }
    const bare = this.owner.every((o) => o < 0)
    for (const sk of this.stickKeys) {
      const ki = this.keys.indexOf(sk.key)
      sk.o.enabled = ki < 0 ? bare : this.owner[ki] < 0
    }
    // the eyes only show once it has a model on (none on the bare skeleton)
    for (const e of this.eyes) if (e.attached) e.o.enabled = !bare
    print(
      `[Creature] ${this.displayName}: slot ${slot + 1} ${mesh ? "on" : "off"} -> ` +
        this.slotMeshes.map((m, i) => `${i + 1}:${count(i)}`).join(" ") + ` of ${this.keys.length} bone groups`
    )
  }

  /** (Re)put the right mesh on one bone group */
  private dressKey(i: number, instant = false) {
    const k = this.keys[i]
    this.parts = this.parts.filter((p) => {
      if (p.key !== k) return true
      p.o.destroy()
      return false
    })
    const m = this.owner[i] >= 0 ? this.slotMeshes[this.owner[i]] : null
    if (!m) return
    for (const b of this.keyBones[k]) {
      const p = this.attach(b, m.mesh, m.mat, this.hash(k + ":" + this.seed))
      p.key = k
      p.billboard = m.billboard
      p.grow = instant ? 1 : 0
      if (!instant) p.o.getTransform().setLocalScale(vec3.zero())
      this.parts.push(p)
    }
  }

  /** Which way it faces, in world space */
  facingWorld(): vec3 {
    return this.forwardWorld()
  }

  /** Fit the rig to heightCm, stand it on y=0, and find which way its head points */
  private measure() {
    const root = this.getSceneObject().getTransform()
    root.setLocalScale(vec3.one())
    root.setLocalRotation(quat.quatIdentity())
    const inv = root.getInvertedWorldTransform()
    let lo = new vec3(1e9, 1e9, 1e9),
      hi = new vec3(-1e9, -1e9, -1e9),
      head: vec3 = null
    const visit = (o: SceneObject) => {
      const p = inv.multiplyPoint(o.getTransform().getWorldPosition())
      lo = vec3.min(lo, p)
      hi = vec3.max(hi, p)
      if (/head.*end/i.test(o.name)) head = p
      for (let i = 0; i < o.getChildrenCount(); i++) visit(o.getChild(i))
    }
    visit(this.rig)
    const h = hi.y - lo.y
    this.scale = h > 0 ? this.heightCm / h : 1
    this.footY = -lo.y * this.scale
    const f = head ? new vec3(head.x, 0, head.z) : vec3.forward()
    this.fwdYaw = Math.atan2(f.x, f.z)
    // reach along the facing direction
    const d = f.normalize()
    let front = 0,
      back = 0
    const along = (o: SceneObject) => {
      const p = inv.multiplyPoint(o.getTransform().getWorldPosition())
      const a = p.x * d.x + p.z * d.z
      front = Math.max(front, a)
      back = Math.max(back, -a)
      for (let i = 0; i < o.getChildrenCount(); i++) along(o.getChild(i))
    }
    along(this.rig)
    this.frontCm = front * this.scale
    this.backCm = back * this.scale
    root.setLocalScale(vec3.one().uniformScale(this.scale))
  }

  private attach(b: Bone, mesh: RenderMesh, mat: Material, pick: number): Part {
    const o = global.scene.createSceneObject(b.o.name + " part")
    o.setParent(b.o)
    const v = o.createComponent("Component.RenderMeshVisual")
    v.mesh = mesh
    v.mainMaterial = mat
    const lo = mesh.aabbMin,
      hi = mesh.aabbMax
    const ext = hi.sub(lo),
      ctr = lo.add(hi).uniformScale(0.5)
    // turn the mesh so its longest side runs along the bone (bones point down their local +y)
    const axis = ext.x >= ext.y && ext.x >= ext.z ? 0 : ext.z >= ext.y ? 2 : 1
    let align = quat.quatIdentity()
    if (axis == 0) align = quat.angleAxis(Math.PI / 2, vec3.forward())
    if (axis == 2) align = quat.angleAxis(Math.PI / 2, vec3.right())
    const twist = quat.angleAxis(((pick >> 3) % 4) * (Math.PI / 2), vec3.up())
    const r = twist.multiply(align)
    const longest = Math.max(ext.x, ext.y, ext.z)
    const fill = this.partFill * (/body/i.test(b.o.name) ? 1.3 : /root/i.test(b.o.name) ? 0.8 : 1)
    const s = (b.len * fill) / longest
    const lp = new vec3(0, b.len / 2, 0).sub(r.multiplyVec3(ctr.uniformScale(s)))
    const ls = vec3.one().uniformScale(s)
    const t = o.getTransform()
    t.setLocalPosition(lp)
    t.setLocalRotation(r)
    t.setLocalScale(ls)
    const mid = [ext.x, ext.y, ext.z].sort((a, c) => a - c)[1]
    return {o, bone: b.o, lp, lr: r, ls, attached: true, vel: vec3.zero(), spin: vec3.zero(), radius: mid * s * 0.5, resting: false, landed: false}
  }

  /** Two eyes on the head bone, at its back end, one each side. Each eye (ball + pupil) turns as one */
  private addEyes() {
    if (!this.eyeMesh || !this.eyePupilMesh || !this.eyeWhite || !this.eyePupil) return
    const head = this.bones.find((b) => /head/i.test(b.o.name))
    if (!head) return
    this.headBone = head.o
    // world directions as seen from the head bone (rest pose): up, the creature's side, its forward
    const inv = head.o.getTransform().getInvertedWorldTransform()
    const toBone = (d: vec3) => inv.multiplyDirection(d).normalize()
    const up = toBone(vec3.up())
    const fwdWorld = this.forwardWorld()
    const fwd = toBone(fwdWorld)
    const side = toBone(vec3.up().cross(fwdWorld))
    const ext = this.eyeMesh.aabbMax.sub(this.eyeMesh.aabbMin)
    const unit = 1 / Math.max(ext.x, ext.y, ext.z) // scale that makes the eyeball 1 bone-unit wide
    // which way the pupil faces in mesh space: from the ball's centre to the pupil's
    const ballC = this.eyeMesh.aabbMin.add(this.eyeMesh.aabbMax).uniformScale(0.5)
    const pupC = this.eyePupilMesh.aabbMin.add(this.eyePupilMesh.aabbMax).uniformScale(0.5)
    const axis = pupC.sub(ballC).normalize()
    const d = head.len * this.eyeSize // eye diameter, bone units
    const back = new vec3(0, head.len * 0.12, 0).add(up.uniformScale(head.len * 0.34))
    for (const s of [1, -1]) {
      const eye = global.scene.createSceneObject("Eye")
      eye.setParent(head.o)
      const et = eye.getTransform()
      et.setLocalPosition(back.add(side.uniformScale(s * d * 0.45)).add(up.uniformScale(s > 0 ? 0 : d * 0.25)))
      et.setLocalScale(vec3.one().uniformScale(d * unit))
      const part: Part = {o: eye, bone: head.o, lp: et.getLocalPosition(), lr: et.getLocalRotation(), ls: et.getLocalScale(),
        attached: true, vel: vec3.zero(), spin: vec3.zero(), radius: d * 0.5, resting: false, landed: false}
      this.eyes.push(part)
      const look = global.scene.createSceneObject("Look")
      look.setParent(eye)
      const wv = look.createComponent("Component.RenderMeshVisual")
      wv.mesh = this.eyeMesh
      wv.mainMaterial = this.eyeWhite
      const pv = look.createComponent("Component.RenderMeshVisual")
      pv.mesh = this.eyePupilMesh
      pv.mainMaterial = this.eyePupil
      const cur = quat.rotationFromTo(axis, fwd.uniformScale(0.8).add(side.uniformScale(s * 0.6)).normalize())
      look.getTransform().setLocalRotation(cur)
      this.looks.push({t: look.getTransform(), eye: et, axis, cur, wob: vec3.zero(), wobVel: vec3.zero(), part})
    }
  }

  private forwardWorld(): vec3 {
    return this.getSceneObject().getTransform().getWorldRotation().multiplyVec3(new vec3(Math.sin(this.fwdYaw), 0, Math.cos(this.fwdYaw)))
  }

  private static randomDir(): vec3 {
    return new vec3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize()
  }

  /** Eyes mostly on the foe's head, with quick glances around now and then, plus a wobble when hit */
  private aimEyes(dt: number) {
    if (!this.looks.length) return
    this.glanceTimer -= dt
    if (this.glanceTimer <= 0) {
      const away = Math.random() < this.lookAround
      this.glanceTo = Creature.randomDir().uniformScale(away ? 0.5 + Math.random() * 0.5 : 0.05)
      this.glanceTimer = away ? 0.35 + Math.random() * 0.6 : 0.8 + Math.random() * 2
    }
    this.glance = vec3.lerp(this.glance, this.glanceTo, 1 - Math.exp(-16 * dt)) // fast, like a saccade
    const target =
      this.foe && this.foe.headBone
        ? this.foe.headBone.getTransform().getWorldPosition()
        : this.lookAtObject
          ? this.lookAtObject.getTransform().getWorldPosition()
          : null
    const ease = 1 - Math.exp(-14 * dt)
    for (const e of this.looks) {
      if (!e.part.attached) continue
      e.wobVel = e.wobVel.add(e.wob.uniformScale(-80 * dt)).uniformScale(Math.exp(-5 * dt))
      e.wob = e.wob.add(e.wobVel.uniformScale(dt))
      const dirW = (target ? target.sub(e.eye.getWorldPosition()).normalize() : this.forwardWorld()).add(this.glance).add(e.wob).normalize()
      const local = e.eye.getInvertedWorldTransform().multiplyDirection(dirW).normalize()
      e.cur = quat.slerp(e.cur, quat.rotationFromTo(e.axis, local), ease)
      e.t.setLocalRotation(e.cur)
    }
  }

  private kickEyes(strength: number) {
    for (const e of this.looks) e.wobVel = e.wobVel.add(Creature.randomDir().uniformScale(strength))
  }

  private hash(s: string): number {
    let h = 2166136261
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
    return (h >>> 0) % 100003
  }

  // ---------- clips ----------

  /** Clips whose name ends with one of the comma-separated keys ("attack" is not "attack_dance");
   *  if none do, clips whose name contains one (older rigs) */
  private findClips(keyword: string): AnimationClip[] {
    if (!this.anim || !keyword) return []
    const keys = keyword.toLowerCase().split(",").map((k) => k.trim()).filter((k) => k.length > 0)
    const clips = this.anim.clips
    let out = clips.filter((c) => keys.some((k) => c.name.toLowerCase().endsWith(k)))
    if (out.length == 0) out = clips.filter((c) => keys.some((k) => c.name.toLowerCase().indexOf(k) >= 0))
    return out
  }

  private findClip(keyword: string): AnimationClip {
    const all = this.findClips(keyword)
    return all.length ? all[Math.floor(Math.random() * all.length)] : null
  }

  hasClip(keyword: string): boolean {
    return this.findClip(keyword) != null
  }

  /** Play a clip, cross-fading smoothly from the previous clip over blendSec seconds. Returns remaining length in seconds (0 if missing) */
  play(keyword: string, loop: boolean, speed = 1, blendSec?: number, startTimeSec = 0): number {
    const c = this.findClip(keyword)
    if (!c) {
      // no idle clip yet: hold the walk clip's first frame (the breathing bob is added in code)
      if (keyword == this.idleClip && this.findClip(this.walkClip)) {
        this.play(this.walkClip, true, 0, blendSec)
        this.current = keyword
      }
      return 0
    }
    const fade = blendSec !== undefined ? blendSec : this.defaultBlendSec
    const prev = this.activeClip
    const clips = this.anim.clips
    const clipStart = Math.max(0, startTimeSec)
    if (prev && prev.name != c.name && fade > 0.001) {
      // Cross-fade: keep only prev and c enabled, ramp weight in clip-list order
      for (const o of clips) {
        if (o.name != c.name && o.name != prev.name) {
          this.anim.setClipEnabled(o.name, false)
          o.weight = 1
        }
      }
      const prevClip = this.anim.getClip(prev.name) || prev
      const nextClip = this.anim.getClip(c.name) || c
      this.anim.setClipEnabled(prevClip.name, true)
      this.anim.setClipEnabled(nextClip.name, true)
      nextClip.playbackMode = loop ? PlaybackMode.Loop : PlaybackMode.Single
      nextClip.playbackSpeed = speed
      this.anim.playClipAt(nextClip.name, clipStart)
      const idxFrom = clips.findIndex((o) => o.name === prevClip.name)
      const idxTo = clips.findIndex((o) => o.name === nextClip.name)
      this.blendFrom = prevClip
      this.blendTo = nextClip
      this.blendElapsed = 0
      this.blendDur = fade
      this.blendToAfterFrom = idxTo > idxFrom
      if (this.blendToAfterFrom) {
        prevClip.weight = 1
        nextClip.weight = 0
      } else {
        nextClip.weight = 1
        prevClip.weight = 1
      }
      print(
        `[Creature] ${this.displayName}: blend ${prevClip.name}[${idxFrom}] -> ${nextClip.name}[${idxTo}] (${fade.toFixed(2)}s, start=${clipStart.toFixed(2)}s, len=${(nextClip.end - nextClip.begin).toFixed(2)}s)`
      )
    } else {
      for (const o of clips) {
        if (o.name != c.name) {
          this.anim.setClipEnabled(o.name, false)
          o.weight = 1
        }
      }
      this.blendFrom = null
      this.blendTo = null
      this.blendDur = 0
      this.anim.setClipEnabled(c.name, true)
      c.weight = 1
      c.playbackMode = loop ? PlaybackMode.Loop : PlaybackMode.Single
      c.playbackSpeed = speed
      this.anim.playClipAt(c.name, clipStart)
    }
    this.activeClip = c
    this.current = keyword
    return speed > 0 ? Math.max(0, c.end - c.begin - clipStart) / speed : 0
  }

  private stepAnimBlend(dt: number) {
    if (!this.blendFrom || !this.blendTo || this.blendDur <= 0) return
    this.blendElapsed += dt
    const t = Math.min(1, this.blendElapsed / this.blendDur)
    // Smoothstep ease so start & end of the transition have zero jerk
    const u = t * t * (3 - 2 * t)
    const fromClip = this.anim.getClip(this.blendFrom.name) || this.blendFrom
    const toClip = this.anim.getClip(this.blendTo.name) || this.blendTo
    if (this.blendToAfterFrom) {
      fromClip.weight = 1
      toClip.weight = u
    } else {
      toClip.weight = 1
      fromClip.weight = 1 - u
    }
    if (t >= 1) {
      this.anim.setClipEnabled(fromClip.name, false)
      fromClip.weight = 1
      toClip.weight = 1
      this.blendFrom = null
      this.blendTo = null
      this.blendDur = 0
    }
  }

  get clip() {
    return this.current
  }

  /** Current playback time (seconds) of the active clip, or -1 if none */
  getActiveClipTime(): number {
    if (!this.anim || !this.activeClip) return -1
    return this.anim.getClipCurrentTime(this.activeClip.name)
  }

  /** Unscaled duration (seconds) of the active clip */
  getActiveClipDuration(): number {
    if (!this.activeClip) return 0
    return this.activeClip.end - this.activeClip.begin
  }

  /** Adjust playback speed of the active clip smoothly at runtime */
  setActiveClipSpeed(speed: number) {
    if (!this.anim || !this.activeClip) return
    const c = this.anim.getClip(this.activeClip.name) || this.activeClip
    c.playbackSpeed = speed
  }

  // ---------- fight events ----------

  /** Hit by an attacker standing at `from` (arena cm). Returns the damage done */
  takeHit(damage: number, from: vec3): number {
    if (!this.alive) return 0
    this.hp = Math.max(0, this.hp - damage)
    const away = this.basePos.sub(from)
    const dir = new vec3(away.x, 0, away.z).normalize()
    this.knockVel = dir.uniformScale(60)
    this.flinch = 1
    this.kickEyes(9)
    // lose parts in step with the HP lost, up to maxPartLoss of them (the rest go when it dies)
    const n = this.parts.length
    const keep = Math.ceil(n - n * this.maxPartLoss * (1 - this.hp / this.maxHp))
    let on = this.parts.filter((p) => p.attached)
    this.lastKnocked = 0
    while (on.length > keep && on.length > 0) {
      const p = on.splice(Math.floor(Math.random() * on.length), 1)[0]
      this.knockOff(p, dir, 1)
      this.lastKnocked++
    }
    if (this.hp <= 0) this.die(dir)
    else if (this.hasClip(this.hitClip)) this.play(this.hitClip, false)
    return damage
  }

  private die(dir: vec3) {
    this.alive = false
    this.death = 0
    this.deathAxis = vec3.up().cross(dir).normalize()
    if (this.hasClip(this.deathClip)) this.play(this.deathClip, false)
    else this.play(this.idleClip, true)
    // whatever is left flies off a moment later
    const later = this.createEvent("DelayedCallbackEvent")
    later.bind(() => {
      for (const p of this.parts.concat(this.eyes)) if (p.attached) this.knockOff(p, dir, 0.6)
    })
    later.reset(0.7)
  }

  private knockOff(p: Part, dir: vec3, force: number) {
    p.attached = false
    p.resting = false
    p.landed = false
    p.o.setParentPreserveWorldTransform(this.getSceneObject().getParent())
    if (this.onPartKnocked) this.onPartKnocked(p.o.getTransform().getWorldPosition())
    const side = new vec3(Math.random() - 0.5, 0, Math.random() - 0.5).uniformScale(80)
    p.vel = dir.uniformScale(120 * force).add(side).add(new vec3(0, 160 + Math.random() * 140, 0).uniformScale(force))
    p.spin = new vec3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).uniformScale(14)
  }

  /** Put every part back and stand up again */
  reset() {
    for (const p of this.parts.concat(this.eyes)) {
      p.o.setParent(p.bone)
      const t = p.o.getTransform()
      t.setLocalPosition(p.lp)
      t.setLocalRotation(p.lr)
      t.setLocalScale(p.ls)
      p.attached = true
      p.resting = false
    }
    this.hp = this.maxHp
    this.alive = true
    this.death = -1
    this.flinch = 0
    this.knockVel = vec3.zero()
    this.play(this.idleClip, true)
  }

  partsLeft(): number {
    return this.parts.filter((p) => p.attached).length
  }

  // ---------- per frame ----------

  private tick(dt: number) {
    if (!this.built || dt <= 0) return
    dt = Math.min(dt, 0.05)
    this.stepAnimBlend(dt)
    // knockback slide
    if (this.knockVel.length > 1) {
      this.basePos = this.basePos.add(this.knockVel.uniformScale(dt))
      this.knockVel = this.knockVel.uniformScale(Math.pow(0.02, dt))
    }
    const t = this.getSceneObject().getTransform()
    let rot = quat.angleAxis(this.yaw - this.fwdYaw, vec3.up())
    let y = this.footY
    // faked idle: breathing bob
    if (this.current == this.idleClip && !this.hasClip(this.idleClip) && this.alive)
      y += Math.sin(getTime() * 3) * this.heightCm * 0.01
    // faked hit: rock back
    if (this.flinch > 0) {
      this.flinch = Math.max(0, this.flinch - dt * 4)
      if (!this.hasClip(this.hitClip)) {
        const side = rot.multiplyVec3(vec3.right())
        rot = quat.angleAxis(-Math.sin(this.flinch * Math.PI) * 0.35, side).multiply(rot)
      }
    }
    // faked death: topple over
    if (this.death >= 0 && !this.hasClip(this.deathClip)) {
      this.death = Math.min(1, this.death + dt * 1.6)
      const e = 1 - Math.pow(1 - this.death, 3)
      rot = quat.angleAxis(e * Math.PI * 0.48, this.deathAxis).multiply(rot)
      y -= e * this.footY * 0.6
    }
    t.setLocalPosition(this.basePos.add(new vec3(0, y, 0)))
    t.setLocalRotation(rot)
    // new parts pop in with a little overshoot
    for (const p of this.parts) {
      if (p.grow === undefined || p.grow >= 1 || !p.attached) continue
      p.grow = Math.min(1, p.grow + dt * 2.5)
      const k = p.grow - 1
      const e = 1 + 2.70158 * k * k * k + 1.70158 * k * k // ease out back
      p.o.getTransform().setLocalScale(p.ls.uniformScale(e))
    }
    this.faceCards()
    this.aimEyes(dt)
    this.flyParts(dt)
  }

  /** Stand-in cards turn about their bone's long axis (local y) so their face points at the viewer */
  private faceCards() {
    if (!this.lookAtObject) return
    const eye = this.lookAtObject.getTransform().getWorldPosition()
    for (const p of this.parts) {
      if (!p.billboard || !p.attached) continue
      const c = p.bone.getTransform().getInvertedWorldTransform().multiplyPoint(eye)
      if (c.x * c.x + c.z * c.z < 1e-6) continue
      p.o.getTransform().setLocalRotation(quat.angleAxis(Math.atan2(c.x, c.z), vec3.up()))
    }
  }

  private flyParts(dt: number) {
    const g = 980
    for (const p of this.parts.concat(this.eyes)) {
      if (p.attached || p.resting) continue
      const t = p.o.getTransform()
      p.vel = p.vel.add(new vec3(0, -g * dt, 0))
      let pos = t.getLocalPosition().add(p.vel.uniformScale(dt))
      const s = p.spin.length
      if (s > 0.01) t.setLocalRotation(quat.angleAxis(s * dt, p.spin.uniformScale(1 / s)).multiply(t.getLocalRotation()))
      const r = p.radius * t.getLocalScale().x / p.ls.x // radius scales with the part
      if (pos.y < r) {
        pos = new vec3(pos.x, r, pos.z)
        if (!p.landed) {
          p.landed = true
          if (this.onPartLanded) this.onPartLanded()
        }
        p.vel = new vec3(p.vel.x * 0.55, Math.abs(p.vel.y) * 0.3, p.vel.z * 0.55)
        p.spin = p.spin.uniformScale(0.5)
        if (p.vel.length < 25) p.resting = true
      }
      t.setLocalPosition(pos)
    }
  }
}
