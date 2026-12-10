import {SurfaceStandController} from "./SurfaceStandController"
import {PhotoCaptureController} from "./PhotoCaptureController"
import {GameFlow} from "./GameFlow"
import {HandSignVisibilityController} from "../hand sign 2.lspkg/hand sign 1.lspkg/hand sign 1/HandSignVisibilityController"

enum TutorialPhase {
  WaitingForIntro = 0,
  DelayBeforeHandSign = 1,
  ShowingHandSign = 2,
  ShowingCheckmark = 3,
  ShowingPromptText = 4,
  Completed = 5
}

/**
 * Post-intro capture instruction flow:
 * 1. Waits until the platform + creature appear AND the item-loss intro animation ends (GameFlow.onIntroFinished).
 * 2. Shows the animated 3D hand-sign instruction (`hand sign 2`) in front of the user.
 * 3. When the user performs the capture gesture, intercepts it so NO screenshot is taken,
 *    fades out the hand sign, and shows the prompt asking the user to capture real objects.
 */
@component
export class CropTutorialHint extends BaseScriptComponent {
  @input
  @hint("Main scene camera")
  camera!: Camera

  @input
  @hint("SurfaceStandController used for stand state and reset events")
  stand!: SurfaceStandController

  @input
  @allowUndefined
  @hint("GameFlow whose onIntroFinished fires after the creature loses its intro items (falls back to stand.onStandReady)")
  gameFlow!: GameFlow

  @input
  @allowUndefined
  @hint("PhotoCaptureController whose capture is intercepted once during the hand-sign practice gesture")
  photoCaptureController!: PhotoCaptureController

  @input
  @allowUndefined
  @hint("HandSignVisibilityController on the 'hand sign 2' prefab shown as the capture gesture instruction")
  handSignController!: HandSignVisibilityController

  @input
  @hint("Base Unlit material cloned for the prompt banner")
  unlitBaseMaterial!: Material

  @input
  @hint("Short prompt text shown after the user completes the hand-sign gesture")
  donePromptText: string = "Capture real objects!"

  @input
  @hint("Seconds to wait after the intro item-loss animation ends before showing the hand sign")
  startDelaySec: number = 0.35

  @input
  @hint("Distance in cm in front of the camera where the hand sign and prompt float")
  hudDepthCm: number = 78.0

  @input
  @hint("Uniform scale applied to the hand sign 3D instruction when shown")
  handSignScale: number = 24.0

  @input
  @hint("Vertical offset in cm for the hand sign instruction")
  handSignVerticalOffsetCm: number = -2.0

  @input
  @hint("Vertical offset in cm for the prompt banner")
  doneVerticalOffsetCm: number = 2.0

  @input
  @hint("How long (seconds) the green checkmark stays visible before showing the prompt text")
  checkmarkDurationSec: number = 1.15

  @input
  @hint("How long (seconds) the prompt banner stays visible")
  promptDurationSec: number = 3.2

  private phase: TutorialPhase = TutorialPhase.WaitingForIntro
  private phaseElapsed: number = 0
  private hudPos: vec3 = vec3.zero()
  private hasHudPos: boolean = false
  private handSignPos: vec3 = vec3.zero()
  private hasHandSignPos: boolean = false

  private hudRoot: SceneObject | null = null
  private checkmarkRoot: SceneObject | null = null
  private checkmarkBgMat: Material | null = null
  private checkmarkRingMat: Material | null = null
  private checkmarkTickMat: Material | null = null
  private promptBannerRoot: SceneObject | null = null
  private promptBannerBgMat: Material | null = null
  private promptBannerRimMat: Material | null = null
  private promptTextComp: Text | null = null

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private onStart(): void {
    this.buildVisualHierarchy()

    if (this.photoCaptureController) {
      this.photoCaptureController.setTutorialCaptureInterceptor(null)
    }
    if (this.handSignController) {
      this.configureHandSignOverlay(this.handSignController.getSceneObject(), 150)
      this.handSignController.setOpacity(0)
    }

    if (this.gameFlow) {
      this.gameFlow.onIntroFinished.push(() => this.onIntroFinished())
    } else if (this.stand) {
      this.stand.onStandReady.push(() => this.onIntroFinished())
    }

    if (this.stand && this.stand.onStandReset) {
      this.stand.onStandReset.push(() => this.resetTutorial())
    }

    const alreadyReady = this.gameFlow
      ? this.gameFlow.hasIntroFinished()
      : Boolean(this.stand && this.stand.isStandActive())

    if (alreadyReady && (!this.stand || this.stand.getFilledSlotCount() === 0)) {
      this.onIntroFinished()
    }
  }

  public resetTutorial(): void {
    this.phase = TutorialPhase.WaitingForIntro
    this.phaseElapsed = 0
    this.hasHudPos = false
    this.hasHandSignPos = false
    if (this.checkmarkRoot) {
      this.checkmarkRoot.enabled = false
    }
    if (this.promptBannerRoot) {
      this.promptBannerRoot.enabled = false
    }
    if (this.hudRoot) {
      this.hudRoot.enabled = false
    }
    if (this.handSignController) {
      this.configureHandSignOverlay(this.handSignController.getSceneObject(), 150)
      this.handSignController.setOpacity(0)
    }
    if (this.photoCaptureController) {
      this.photoCaptureController.setTutorialCaptureInterceptor(null)
    }
  }

  private onIntroFinished(): void {
    if (this.phase !== TutorialPhase.WaitingForIntro) {
      return
    }
    if (this.stand && this.stand.getFilledSlotCount() > 0) {
      this.phase = TutorialPhase.Completed
      return
    }
    this.phase = TutorialPhase.DelayBeforeHandSign
    this.phaseElapsed = 0
    this.hasHudPos = false
    this.hasHandSignPos = false
  }

  private onUpdate(): void {
    if (!this.camera || !this.hudRoot) {
      return
    }
    const dt = Math.min(0.05, getDeltaTime())
    this.phaseElapsed += dt

    if (this.phase === TutorialPhase.WaitingForIntro || this.phase === TutorialPhase.Completed) {
      if (this.hudRoot.enabled) {
        this.hudRoot.enabled = false
      }
      return
    }

    if (this.phase === TutorialPhase.DelayBeforeHandSign) {
      if (this.phaseElapsed >= Math.max(0.0, this.startDelaySec)) {
        this.enterHandSignPhase()
      }
      return
    }

    if (this.phase === TutorialPhase.ShowingHandSign) {
      this.updateHandSignPose(dt)
      return
    }

    if (this.phase === TutorialPhase.ShowingCheckmark) {
      // Keep the hand sign gently aligned while it finishes fading out
      this.updateHandSignPose(dt)
      this.updateHudPose(dt)
      this.updateCheckmarkPhase()
      return
    }

    if (this.phase === TutorialPhase.ShowingPromptText) {
      this.updateHudPose(dt)
      this.updatePromptTextPhase()
    }
  }

  private enterHandSignPhase(): void {
    if (this.stand && this.stand.getFilledSlotCount() > 0) {
      this.phase = TutorialPhase.Completed
      return
    }
    if (!this.handSignController) {
      this.enterPromptTextPhase()
      return
    }

    this.phase = TutorialPhase.ShowingHandSign
    this.phaseElapsed = 0
    this.hasHandSignPos = false

    const signObj = this.handSignController.getSceneObject()
    signObj.enabled = true
    const s = Math.max(1.0, this.handSignScale)
    signObj.getTransform().setLocalScale(new vec3(s, s, s))
    this.updateHandSignPose(0)
    this.handSignController.show()

    if (this.photoCaptureController) {
      this.photoCaptureController.setTutorialCaptureInterceptor(() => this.onPracticeCapture())
    }
    print("[CropTutorialHint] Intro finished -> showing hand sign capture instruction")
  }

  private onPracticeCapture(): boolean {
    if (this.phase !== TutorialPhase.ShowingHandSign) {
      return false
    }
    if (this.photoCaptureController) {
      this.photoCaptureController.setTutorialCaptureInterceptor(null)
    }
    if (this.handSignController) {
      if (this.handSignController.fadeOutOnInteraction) {
        this.handSignController.onInteractionComplete()
      } else {
        this.handSignController.hide()
      }
    }
    print("[CropTutorialHint] User performed capture gesture -> skipping screenshot, showing green checkmark")
    this.enterCheckmarkPhase()
    return true
  }

  private enterCheckmarkPhase(): void {
    this.phase = TutorialPhase.ShowingCheckmark
    this.phaseElapsed = 0
    this.hasHudPos = false
    if (this.hudRoot) {
      this.hudRoot.enabled = true
    }
    if (this.promptBannerRoot) {
      this.promptBannerRoot.enabled = false
    }
    if (this.checkmarkRoot) {
      this.checkmarkRoot.enabled = true
    }
    this.updateHudPose(0)
    this.updateCheckmarkPhase()
  }

  private updateCheckmarkPhase(): void {
    if (!this.checkmarkRoot) {
      this.enterPromptTextPhase()
      return
    }
    const t = this.phaseElapsed
    const dur = Math.max(0.4, this.checkmarkDurationSec)

    if (t >= dur) {
      this.checkmarkRoot.enabled = false
      this.enterPromptTextPhase()
      return
    }

    const inT = Math.min(1.0, t / 0.22)
    const outT = Math.min(1.0, (dur - t) / 0.25)
    const alpha = Math.min(this.easeOutCubic(inT), outT)
    const scale = inT < 1.0 ? 0.55 + 0.45 * this.easeOutBack(inT) : 1.0

    const tr = this.checkmarkRoot.getTransform()
    tr.setLocalPosition(vec3.zero())
    tr.setLocalScale(new vec3(scale, scale, 1.0))

    if (this.checkmarkBgMat) {
      this.checkmarkBgMat.mainPass.baseColor = new vec4(0.06, 0.16, 0.1, 0.9 * alpha)
    }
    if (this.checkmarkRingMat) {
      this.checkmarkRingMat.mainPass.baseColor = new vec4(0.22, 0.88, 0.45, 0.98 * alpha)
    }
    if (this.checkmarkTickMat) {
      this.checkmarkTickMat.mainPass.baseColor = new vec4(0.32, 0.98, 0.52, alpha)
    }
  }

  private enterPromptTextPhase(): void {
    this.phase = TutorialPhase.ShowingPromptText
    this.phaseElapsed = 0
    this.hasHudPos = false
    if (this.hudRoot) {
      this.hudRoot.enabled = true
    }
    if (this.checkmarkRoot) {
      this.checkmarkRoot.enabled = false
    }
    if (this.promptBannerRoot) {
      this.promptBannerRoot.enabled = true
    }
    const promptText = this.donePromptText || "Capture real objects!"
    if (this.promptTextComp) {
      this.promptTextComp.text = promptText
    }
    this.updateHudPose(0)
    print("[CropTutorialHint] Showing prompt -> '" + promptText.replace(/\n/g, " ") + "'")
  }

  private computeCameraFacingTransform(verticalOffsetCm: number): {pos: vec3; rot: quat} {
    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camFwd = camTr.back.normalize()
    const camUp = camTr.up.normalize()

    const depth = Math.max(45.0, this.hudDepthCm)
    const pos = camPos.add(camFwd.uniformScale(depth)).add(camUp.uniformScale(verticalOffsetCm))

    const planeNormal = camFwd.uniformScale(-1.0)
    let levelRight = vec3.up().cross(planeNormal)
    if (levelRight.lengthSquared > 0.0001) {
      levelRight = levelRight.normalize()
    } else {
      levelRight = camTr.right.normalize()
    }
    const pitchedUp = planeNormal.cross(levelRight).normalize()
    const rot = quat.lookAt(planeNormal, pitchedUp)
    return {pos, rot}
  }

  private updateHandSignPose(dt: number): void {
    if (!this.camera || !this.handSignController) {
      return
    }
    const target = this.computeCameraFacingTransform(this.handSignVerticalOffsetCm)
    if (!this.hasHandSignPos || dt <= 0) {
      this.handSignPos = target.pos
      this.hasHandSignPos = true
    } else {
      const followLerp = 1.0 - Math.exp(-6.5 * dt)
      this.handSignPos = vec3.lerp(this.handSignPos, target.pos, followLerp)
    }

    const tr = this.handSignController.getSceneObject().getTransform()
    tr.setWorldPosition(this.handSignPos)
    tr.setWorldRotation(target.rot)
  }

  private updateHudPose(dt: number): void {
    if (!this.camera || !this.hudRoot) {
      return
    }
    const target = this.computeCameraFacingTransform(this.doneVerticalOffsetCm)
    if (!this.hasHudPos || dt <= 0) {
      this.hudPos = target.pos
      this.hasHudPos = true
    } else {
      const followLerp = 1.0 - Math.exp(-6.5 * dt)
      this.hudPos = vec3.lerp(this.hudPos, target.pos, followLerp)
    }

    const tr = this.hudRoot.getTransform()
    tr.setWorldPosition(this.hudPos)
    tr.setWorldRotation(target.rot)
  }

  private updatePromptTextPhase(): void {
    if (!this.promptBannerRoot) {
      return
    }
    const t = this.phaseElapsed
    const dur = Math.max(1.0, this.promptDurationSec)

    if (t >= dur) {
      this.promptBannerRoot.enabled = false
      if (this.hudRoot) {
        this.hudRoot.enabled = false
      }
      this.phase = TutorialPhase.Completed
      return
    }

    const inT = Math.min(1.0, t / 0.22)
    const outT = Math.min(1.0, (dur - t) / 0.35)
    const alpha = Math.min(this.easeOutCubic(inT), outT)
    const scale = inT < 1.0 ? 0.84 + 0.16 * this.easeOutCubic(inT) : 1.0

    const tr = this.promptBannerRoot.getTransform()
    tr.setLocalPosition(vec3.zero())
    tr.setLocalScale(new vec3(scale, scale, 1.0))

    if (this.promptBannerBgMat) {
      this.promptBannerBgMat.mainPass.baseColor = new vec4(0.11, 0.12, 0.14, 0.92 * alpha)
    }
    if (this.promptBannerRimMat) {
      this.promptBannerRimMat.mainPass.baseColor = new vec4(0.68, 0.7, 0.74, 0.94 * alpha)
    }
    if (this.promptTextComp && this.promptTextComp.textFill) {
      this.promptTextComp.textFill.color = new vec4(1.0, 1.0, 1.0, alpha)
    }
  }

  private buildVisualHierarchy(): void {
    const hud = global.scene.createSceneObject("CropTutorialHudRoot")
    hud.setParent(this.getSceneObject())
    hud.enabled = false
    this.hudRoot = hud

    // Green checkmark badge shown right after the user completes the practice gesture
    const checkRoot = global.scene.createSceneObject("CheckmarkBadgeRoot")
    checkRoot.setParent(hud)
    checkRoot.enabled = false
    this.checkmarkRoot = checkRoot

    const badgeRadius = 6.2
    const ringThickness = 0.72

    const checkBgObj = global.scene.createSceneObject("CheckmarkBg")
    checkBgObj.setParent(checkRoot)
    checkBgObj.getTransform().setLocalPosition(new vec3(0, 0, -0.04))
    const checkBgVis = checkBgObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    checkBgVis.mesh = this.createDiscMesh(badgeRadius, 40)
    checkBgVis.setRenderOrder(137)
    this.checkmarkBgMat = this.cloneOverlayMat(new vec4(0.06, 0.16, 0.1, 0.0))
    if (this.checkmarkBgMat) {
      checkBgVis.mainMaterial = this.checkmarkBgMat
    }

    const checkRingObj = global.scene.createSceneObject("CheckmarkRing")
    checkRingObj.setParent(checkRoot)
    checkRingObj.getTransform().setLocalPosition(new vec3(0, 0, 0.0))
    const checkRingVis = checkRingObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    checkRingVis.mesh = this.createRingMesh(badgeRadius - ringThickness, badgeRadius + 0.18, 48)
    checkRingVis.setRenderOrder(138)
    this.checkmarkRingMat = this.cloneOverlayMat(new vec4(0.22, 0.88, 0.45, 0.0))
    if (this.checkmarkRingMat) {
      checkRingVis.mainMaterial = this.checkmarkRingMat
    }

    const checkTickObj = global.scene.createSceneObject("CheckmarkTick")
    checkTickObj.setParent(checkRoot)
    checkTickObj.getTransform().setLocalPosition(new vec3(0, 0, 0.06))
    const checkTickVis = checkTickObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    checkTickVis.mesh = this.createCheckmarkMesh(badgeRadius * 0.92, 1.25)
    checkTickVis.setRenderOrder(139)
    this.checkmarkTickMat = this.cloneOverlayMat(new vec4(0.32, 0.98, 0.52, 0.0))
    if (this.checkmarkTickMat) {
      checkTickVis.mainMaterial = this.checkmarkTickMat
    }

    const bannerRoot = global.scene.createSceneObject("DonePromptBannerRoot")
    bannerRoot.setParent(hud)
    bannerRoot.enabled = false
    this.promptBannerRoot = bannerRoot

    const cardW = 26.8
    const cardH = 4.6
    const borderW = 0.48
    const cornerR = 0.6

    const rimObj = global.scene.createSceneObject("DonePromptRim")
    rimObj.setParent(bannerRoot)
    rimObj.getTransform().setLocalPosition(new vec3(0, 0, -0.04))
    const rimVis = rimObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rimVis.mesh = this.createRoundedRectMesh(cardW + borderW, cardH + borderW, cornerR + borderW * 0.5, 6)
    rimVis.setRenderOrder(137)
    this.promptBannerRimMat = this.cloneOverlayMat(new vec4(0.68, 0.7, 0.74, 0.0))
    if (this.promptBannerRimMat) {
      rimVis.mainMaterial = this.promptBannerRimMat
    }

    const bgObj = global.scene.createSceneObject("DonePromptBg")
    bgObj.setParent(bannerRoot)
    const bgVis = bgObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    bgVis.mesh = this.createRoundedRectMesh(cardW, cardH, cornerR, 6)
    bgVis.setRenderOrder(138)
    this.promptBannerBgMat = this.cloneOverlayMat(new vec4(0.11, 0.12, 0.14, 0.0))
    if (this.promptBannerBgMat) {
      bgVis.mainMaterial = this.promptBannerBgMat
    }

    const txtObj = global.scene.createSceneObject("DonePromptText")
    txtObj.setParent(bannerRoot)
    txtObj.getTransform().setLocalPosition(new vec3(0, 0, 0.08))
    const txt = txtObj.createComponent("Component.Text") as Text
    txt.text = this.donePromptText || "Capture real objects!"
    txt.size = 68
    txt.preferredStyle = "Bold"
    txt.horizontalAlignment = HorizontalAlignment.Center
    txt.verticalAlignment = VerticalAlignment.Center
    txt.horizontalOverflow = HorizontalOverflow.Overflow
    txt.verticalOverflow = VerticalOverflow.Overflow
    txt.depthTest = false
    txt.setRenderOrder(139)
    if (txt.textFill) {
      txt.textFill.color = new vec4(1.0, 1.0, 1.0, 0.0)
    }
    if (txt.dropshadowSettings) {
      txt.dropshadowSettings.enabled = true
      txt.dropshadowSettings.offset = new vec2(0.0, -0.25)
      if (txt.dropshadowSettings.fill) {
        txt.dropshadowSettings.fill.color = new vec4(0.0, 0.0, 0.0, 0.65)
      }
    }
    this.promptTextComp = txt
  }

  private configureHandSignOverlay(root: SceneObject, renderOrder: number): void {
    const visuals = root.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
    for (let i = 0; i < visuals.length; i++) {
      const rmv = visuals[i]
      rmv.setRenderOrder(renderOrder)
      const count = rmv.getMaterialsCount()
      for (let m = 0; m < count; m++) {
        const mat = rmv.getMaterial(m)
        if (mat && mat.mainPass) {
          try {
            mat.mainPass.depthTest = false
            mat.mainPass.depthWrite = false
          } catch (_e) {
            // Ignore optional pass properties
          }
        }
      }
    }
    const childCount = root.getChildrenCount()
    for (let i = 0; i < childCount; i++) {
      this.configureHandSignOverlay(root.getChild(i), renderOrder)
    }
  }

  private cloneOverlayMat(color: vec4): Material | null {
    if (!this.unlitBaseMaterial) {
      return null
    }
    const m = this.unlitBaseMaterial.clone()
    m.mainPass.baseColor = color
    try {
      m.mainPass.blendMode = BlendMode.Normal
      m.mainPass.twoSided = true
      m.mainPass.depthTest = false
      m.mainPass.depthWrite = false
    } catch (_e) {
      // Ignore optional pass properties
    }
    return m
  }

  private createRoundedRectMesh(width: number, height: number, cornerRadius: number, arcSegs: number): RenderMesh {
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16

    const hw = width * 0.5
    const hh = height * 0.5
    const r = Math.max(0.0, Math.min(cornerRadius, hw, hh))
    const ix = hw - r
    const iy = hh - r
    const ring: Array<[number, number]> = []

    const corners: Array<[number, number, number, number]> = [
      [ix, iy, 0.0, Math.PI * 0.5],
      [-ix, iy, Math.PI * 0.5, Math.PI],
      [-ix, -iy, Math.PI, Math.PI * 1.5],
      [ix, -iy, Math.PI * 1.5, Math.PI * 2.0]
    ]

    for (let c = 0; c < corners.length; c++) {
      const [cx, cy, a0, a1] = corners[c]
      for (let i = 0; i <= arcSegs; i++) {
        const a = a0 + (i / arcSegs) * (a1 - a0)
        ring.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r])
      }
    }

    const verts: number[] = [0, 0, 0, 0, 0, 1, 0.5, 0.5]
    const indices: number[] = []
    for (let i = 0; i < ring.length; i++) {
      const x = ring[i][0]
      const y = ring[i][1]
      verts.push(x, y, 0, 0, 0, 1, 0.5 + x / Math.max(0.01, width), 0.5 + y / Math.max(0.01, height))
    }
    for (let i = 0; i < ring.length; i++) {
      const next = (i + 1) % ring.length
      indices.push(0, 1 + i, 1 + next)
    }

    b.appendVerticesInterleaved(verts)
    b.appendIndices(indices)
    b.updateMesh()
    return b.getMesh()
  }

  private createDiscMesh(radius: number, segs: number): RenderMesh {
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16

    const verts: number[] = [0, 0, 0, 0, 0, 1, 0.5, 0.5]
    const indices: number[] = []
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2.0
      const x = Math.cos(a) * radius
      const y = Math.sin(a) * radius
      verts.push(x, y, 0, 0, 0, 1, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5)
      const next = (i + 1) % segs
      indices.push(0, 1 + i, 1 + next)
    }
    b.appendVerticesInterleaved(verts)
    b.appendIndices(indices)
    b.updateMesh()
    return b.getMesh()
  }

  private createRingMesh(innerR: number, outerR: number, segs: number): RenderMesh {
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2.0
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      verts.push(ca * innerR, sa * innerR, 0, 0, 0, 1, 0.5 + ca * 0.4, 0.5 + sa * 0.4)
      verts.push(ca * outerR, sa * outerR, 0, 0, 0, 1, 0.5 + ca * 0.5, 0.5 + sa * 0.5)
      const next = (i + 1) % segs
      const i0 = i * 2
      const i1 = i0 + 1
      const n0 = next * 2
      const n1 = n0 + 1
      indices.push(i0, i1, n1, i0, n1, n0)
    }
    b.appendVerticesInterleaved(verts)
    b.appendIndices(indices)
    b.updateMesh()
    return b.getMesh()
  }

  private createCheckmarkMesh(size: number, thickness: number): RenderMesh {
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16

    // Two clean strokes with rounded-feeling mitered corner & end caps
    const p0: [number, number] = [-0.52 * size, 0.02 * size]
    const p1: [number, number] = [-0.14 * size, -0.38 * size]
    const p2: [number, number] = [0.56 * size, 0.42 * size]

    const verts: number[] = []
    const indices: number[] = []
    let vCount = 0

    const pushSeg = (ax: number, ay: number, bx: number, by: number, halfW: number) => {
      const dx = bx - ax
      const dy = by - ay
      const len = Math.max(0.0001, Math.hypot(dx, dy))
      const nx = (-dy / len) * halfW
      const ny = (dx / len) * halfW
      const base = vCount
      verts.push(
        ax + nx, ay + ny, 0, 0, 0, 1, 0, 1,
        ax - nx, ay - ny, 0, 0, 0, 1, 0, 0,
        bx - nx, by - ny, 0, 0, 0, 1, 1, 0,
        bx + nx, by + ny, 0, 0, 0, 1, 1, 1
      )
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      vCount += 4
    }

    const pushCap = (cx: number, cy: number, r: number, segs: number) => {
      const centerIdx = vCount
      verts.push(cx, cy, 0, 0, 0, 1, 0.5, 0.5)
      vCount++
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2.0
        verts.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0, 0, 0, 1, 0.5, 0.5)
        vCount++
      }
      for (let i = 0; i < segs; i++) {
        const next = (i + 1) % segs
        indices.push(centerIdx, centerIdx + 1 + i, centerIdx + 1 + next)
      }
    }

    const hw = thickness * 0.5
    pushSeg(p0[0], p0[1], p1[0], p1[1], hw)
    pushSeg(p1[0], p1[1], p2[0], p2[1], hw)
    pushCap(p0[0], p0[1], hw, 12)
    pushCap(p1[0], p1[1], hw, 12)
    pushCap(p2[0], p2[1], hw, 12)

    b.appendVerticesInterleaved(verts)
    b.appendIndices(indices)
    b.updateMesh()
    return b.getMesh()
  }

  private easeOutCubic(t: number): number {
    const c = Math.max(0.0, Math.min(1.0, t))
    return 1.0 - Math.pow(1.0 - c, 3.0)
  }

  private easeOutBack(t: number): number {
    const c = Math.max(0.0, Math.min(1.0, t))
    const c1 = 1.70158
    const c3 = c1 + 1.0
    return 1.0 + c3 * Math.pow(c - 1.0, 3.0) + c1 * Math.pow(c - 1.0, 2.0)
  }
}
