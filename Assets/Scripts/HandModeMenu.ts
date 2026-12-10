import {IK} from "InteractionKit.lspkg/IK"
import TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import {InteractionModeManager} from "./InteractionModeManager"
import {RETRO, RetroButtonVisual, RetroUI} from "./RetroUI"

@component
export class HandModeMenu extends BaseScriptComponent {
  @input
  @hint("InteractionModeManager that owns the list of selectable interactions")
  modeManager!: InteractionModeManager

  @input
  @hint("Root SceneObject of the floating left-palm menu")
  menuRoot!: SceneObject

  @input
  @hint("Optional header Text component on the hand menu")
  headerText!: Text

  @input
  @hint("Button root SceneObjects (1-to-1 with modes)")
  buttonRoots: SceneObject[] = []

  @input
  @hint("RenderMeshVisuals for each button pill background")
  buttonBgVisuals: RenderMeshVisual[] = []

  @input
  @hint("Text components for each button label")
  buttonTexts: Text[] = []

  @input
  @hint("Optional AudioComponent played when switching modes")
  selectAudio!: AudioComponent

  @input
  @hint("Palm-to-camera angle (degrees) below which the menu opens")
  openAngleDeg: number = 48.0

  @input
  @hint("Palm-to-camera angle (degrees) above which the menu closes")
  closeAngleDeg: number = 66.0

  @input
  @hint("Poke trigger distance (cm) between right index fingertip and button center")
  pokeDistanceCm: number = 2.0

  @input
  @hint("Hover highlight distance (cm) between right index fingertip and button center")
  hoverDistanceCm: number = 3.5

  private leftHand: TrackedHand | null = null
  private rightHand: TrackedHand | null = null

  private buttonMats: (Material | null)[] = []
  private retro: (RetroButtonVisual | null)[] = []
  private isVisible: boolean = false
  private hideGraceTimer: number = 0
  private readonly hideGraceSec: number = 0.35

  private smoothedPos: vec3 = vec3.zero()
  private smoothedRot: quat = quat.quatIdentity()
  private hasPlacedOnce: boolean = false

  private hoveredIndex: number = -1
  private lastSelectTime: number = -10
  private readonly selectCooldownSec: number = 0.4
  private wasRightPinching: boolean = false

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private onStart(): void {
    const handInputData = IK.HandInputData
    this.leftHand = handInputData.getHand("left")
    this.rightHand = handInputData.getHand("right")

    this.buttonMats = []
    for (let i = 0; i < this.buttonBgVisuals.length; i++) {
      const rmv = this.buttonBgVisuals[i]
      if (rmv && rmv.mainMaterial) {
        const cloned = rmv.mainMaterial.clone()
        rmv.mainMaterial = cloned
        this.buttonMats.push(cloned)
      } else {
        this.buttonMats.push(null)
      }
    }

    this.retroize()

    if (this.menuRoot) {
      this.menuRoot.enabled = false
    }

    if (this.modeManager) {
      this.modeManager.addModeChangedListener(() => this.refreshButtonVisuals())
    }

    this.syncLabelsAndVisibility()
    this.refreshButtonVisuals()
    print("[HandModeMenu] Ready (Turn left palm toward face to switch interactions)")
  }

  private syncLabelsAndVisibility(): void {
    if (!this.modeManager) {
      return
    }
    const modeCount = this.modeManager.getModeCount()
    for (let i = 0; i < this.buttonRoots.length; i++) {
      const activeSlot = i < modeCount
      if (this.buttonRoots[i]) {
        this.buttonRoots[i].enabled = activeSlot
      }
      if (activeSlot && this.buttonTexts[i]) {
        this.buttonTexts[i].text = this.modeManager.getModeLabel(i)
      }
    }
    if (this.headerText) {
      this.headerText.text = "MODES"
    }
  }

  private onUpdate(): void {
    if (!this.leftHand || !this.modeManager || !this.menuRoot) {
      return
    }

    const dt = getDeltaTime()
    const cam = this.modeManager.getCamera()
    if (!cam) {
      return
    }

    const leftTracked = this.leftHand.isTracked()
    const facingAngle = leftTracked ? this.leftHand.getFacingCameraAngle() : null

    let wantsVisible = false
    if (facingAngle !== null) {
      if (this.isVisible) {
        wantsVisible = facingAngle <= this.closeAngleDeg
      } else {
        wantsVisible = facingAngle <= this.openAngleDeg
      }
    }

    if (wantsVisible) {
      this.hideGraceTimer = this.hideGraceSec
      if (!this.isVisible) {
        this.isVisible = true
        this.hasPlacedOnce = false
        this.menuRoot.enabled = true
        this.modeManager.setMenuOpen(true)
        this.syncLabelsAndVisibility()
        this.refreshButtonVisuals()
      }
    } else if (this.isVisible) {
      this.hideGraceTimer -= dt
      if (this.hideGraceTimer <= 0 || !leftTracked) {
        this.isVisible = false
        this.hoveredIndex = -1
        this.menuRoot.enabled = false
        this.modeManager.setMenuOpen(false)
        this.wasRightPinching = false
        return
      }
    }

    if (!this.isVisible) {
      return
    }

    this.updateMenuTransform(cam, dt)
    this.evaluateRightHandSelection()
  }

  private updateMenuTransform(cam: Camera, dt: number): void {
    if (!this.leftHand || !this.menuRoot) {
      return
    }

    const palmPos = this.leftHand.getPalmCenter() || this.leftHand.wrist.position
    const camTr = cam.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camRight = camTr.right.normalize()
    const camUp = camTr.up.normalize()
    const toCam = camPos.sub(palmPos).normalize()

    // Float cleanly just above and slightly to the inner-right of the left palm
    const targetPos = palmPos
      .add(camRight.uniformScale(6.2))
      .add(camUp.uniformScale(2.8))
      .add(toCam.uniformScale(2.0))

    const targetRot = quat.lookAt(camPos.sub(targetPos).normalize(), camUp)

    if (!this.hasPlacedOnce) {
      this.smoothedPos = targetPos
      this.smoothedRot = targetRot
      this.hasPlacedOnce = true
    } else {
      const alpha = Math.min(1.0, dt * 14.0)
      this.smoothedPos = vec3.lerp(this.smoothedPos, targetPos, alpha)
      this.smoothedRot = quat.slerp(this.smoothedRot, targetRot, alpha)
    }

    const rootTr = this.menuRoot.getTransform()
    rootTr.setWorldPosition(this.smoothedPos)
    rootTr.setWorldRotation(this.smoothedRot)
  }

  private evaluateRightHandSelection(): void {
    if (!this.rightHand || !this.rightHand.isTracked()) {
      if (this.hoveredIndex !== -1) {
        this.hoveredIndex = -1
        this.refreshButtonVisuals()
      }
      this.wasRightPinching = false
      return
    }

    const tipPos = this.rightHand.indexTip.position
    const isPinching = this.rightHand.isPinching()
    const pinchJustStarted = isPinching && !this.wasRightPinching
    this.wasRightPinching = isPinching

    const modeCount = this.modeManager.getModeCount()
    let closestIdx = -1
    let closestDist = 9999

    for (let i = 0; i < modeCount && i < this.buttonRoots.length; i++) {
      const btn = this.buttonRoots[i]
      if (!btn || !btn.enabled) {
        continue
      }
      const btnPos = btn.getTransform().getWorldPosition()
      const dist = tipPos.distance(btnPos)
      if (dist < closestDist) {
        closestDist = dist
        closestIdx = i
      }
    }

    const newHover = closestDist <= this.hoverDistanceCm ? closestIdx : -1
    if (newHover !== this.hoveredIndex) {
      this.hoveredIndex = newHover
      this.refreshButtonVisuals()
    }

    const now = getTime()
    if (now - this.lastSelectTime < this.selectCooldownSec) {
      return
    }

    const poked = closestIdx !== -1 && closestDist <= this.pokeDistanceCm
    const pinchedNear = closestIdx !== -1 && closestDist <= this.hoverDistanceCm + 1.5 && pinchJustStarted

    if (poked || pinchedNear) {
      this.lastSelectTime = now
      this.modeManager.setActiveMode(closestIdx)
      if (this.selectAudio) {
        this.selectAudio.play(1)
      }
      this.refreshButtonVisuals()
    }
  }

  /** The shared retro arcade buttons in place of the pill backgrounds; every label at one size that fits */
  private retroize(): void {
    if (!RetroUI.instance) return
    const labels = this.buttonTexts.filter((t) => !!t).map((t) => t.text)
    if (this.modeManager)
      for (let i = 0; i < this.modeManager.getModeCount(); i++) {
        const m: any = (this.modeManager as any).getModeLabel ? (this.modeManager as any).getModeLabel(i) : null
        if (m) labels.push(m)
      }
    for (let i = 0; i < this.buttonBgVisuals.length; i++) {
      const bg = this.buttonBgVisuals[i]
      if (!bg || !bg.mesh) {
        this.retro.push(null)
        continue
      }
      const t = bg.getSceneObject().getTransform()
      const sc = t.getLocalScale()
      // the pill is authored flat and stood up by its transform: take its two largest scaled extents
      const mn = bg.mesh.aabbMin,
        mx = bg.mesh.aabbMax
      const ext = [(mx.x - mn.x) * Math.abs(sc.x), (mx.y - mn.y) * Math.abs(sc.y), (mx.z - mn.z) * Math.abs(sc.z)].sort(
        (a, b) => b - a
      )
      const w = ext[0]
      const h = ext[1]
      bg.enabled = false
      const parent = bg.getSceneObject().getParent()
      const rv = RetroUI.build(parent, w, h, RETRO.idle, [], 40, "RetroBtn_" + i)
      const p = t.getLocalPosition()
      rv.root.getTransform().setLocalPosition(p)
      const txt = this.buttonTexts[i]
      if (txt) {
        RetroUI.styleLabel(txt, w, h, labels)
        txt.setRenderOrder(46)
        const tt = txt.getSceneObject().getTransform()
        const tp = tt.getLocalPosition()
        tt.setLocalPosition(new vec3(tp.x, tp.y, Math.max(tp.z, p.z + 0.1)))
        rv.text = txt
      }
      this.retro.push(rv)
    }
    if (this.headerText && RetroUI.instance.font) {
      this.headerText.font = RetroUI.instance.font
      this.headerText.capitalizationOverride = CapitalizationOverride.AllUpper
    }
  }

  private refreshButtonVisuals(): void {
    if (!this.modeManager) {
      return
    }
    const activeIdx = this.modeManager.getActiveModeIndex()
    const modeCount = this.modeManager.getModeCount()

    for (let i = 0; i < modeCount && i < this.buttonRoots.length; i++) {
      const isSelected = i === activeIdx
      const isHovered = i === this.hoveredIndex

      const rv = this.retro[i]
      if (rv) {
        rv.setPalette(isSelected ? RETRO.selected : isHovered ? RETRO.hover : RETRO.idle)
      }
      const mat = rv ? null : this.buttonMats[i]
      if (mat) {
        if (isSelected) {
          mat.mainPass.baseColor = new vec4(0.16, 0.84, 1.0, 0.94)
        } else if (isHovered) {
          mat.mainPass.baseColor = new vec4(0.32, 0.56, 0.82, 0.88)
        } else {
          mat.mainPass.baseColor = new vec4(0.08, 0.12, 0.18, 0.78)
        }
      }

      const txt = rv ? null : this.buttonTexts[i]
      if (txt) {
        if (isSelected) {
          txt.textFill.color = new vec4(0.04, 0.08, 0.12, 1.0)
        } else {
          txt.textFill.color = new vec4(0.92, 0.96, 1.0, 0.95)
        }
      }

      const btn = this.buttonRoots[i]
      if (btn) {
        const s = isHovered ? 1.08 : isSelected ? 1.03 : 1.0
        btn.getTransform().setLocalScale(new vec3(s, s, 1.0))
      }
    }
  }
}
