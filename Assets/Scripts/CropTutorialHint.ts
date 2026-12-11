import {SurfaceStandController} from "./SurfaceStandController"
import {PhotoCaptureController} from "./PhotoCaptureController"

enum TutorialPhase {
  WaitingForStand = 0,
  DelayBeforeShow = 1,
  ShowingPromptText = 2,
  Completed = 3
}

/**
 * Post-stand prompt banner:
 * 1. Waits until the platform + creature appear (SurfaceStandController.onStandReady).
 * 2. Shows the rectangular "Capture 3 real objects! (not black)" prompt banner in front of the user.
 */
@component
export class CropTutorialHint extends BaseScriptComponent {
  @input
  @hint("Main scene camera")
  camera!: Camera

  @input
  @hint("SurfaceStandController whose onStandReady triggers the prompt")
  stand!: SurfaceStandController

  @input
  @allowUndefined
  @hint("Optional PhotoCaptureController (kept for scene compatibility; no capture interception)")
  photoCaptureController!: PhotoCaptureController

  @input
  @hint("Base Unlit material cloned for the prompt banner")
  unlitBaseMaterial!: Material

  @input
  @hint("Short prompt text shown when the stand is ready")
  donePromptText: string = "Capture 3 real objects!\n(not black)"

  @input
  @hint("Seconds to wait after the stand + creature appear before showing the prompt")
  startDelaySec: number = 0.45

  @input
  @hint("Distance in cm in front of the camera where the prompt floats")
  hudDepthCm: number = 78.0

  @input
  @hint("Vertical offset in cm for the prompt banner")
  doneVerticalOffsetCm: number = 2.0

  @input
  @hint("How long (seconds) the prompt banner stays visible")
  promptDurationSec: number = 3.0

  private phase: TutorialPhase = TutorialPhase.WaitingForStand
  private phaseElapsed: number = 0
  private hudPos: vec3 = vec3.zero()
  private hasHudPos: boolean = false

  private hudRoot: SceneObject | null = null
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

    if (this.stand) {
      this.stand.onStandReady.push(() => this.onStandReady())
      if (this.stand.onStandReset) {
        this.stand.onStandReset.push(() => this.resetTutorial())
      }
    }

    if (this.stand && this.stand.isStandActive() && this.stand.getFilledSlotCount() === 0) {
      this.onStandReady()
    }
  }

  public resetTutorial(): void {
    this.phase = TutorialPhase.WaitingForStand
    this.phaseElapsed = 0
    this.hasHudPos = false
    if (this.promptBannerRoot) {
      this.promptBannerRoot.enabled = false
    }
    if (this.hudRoot) {
      this.hudRoot.enabled = false
    }
    if (this.photoCaptureController) {
      this.photoCaptureController.setTutorialCaptureInterceptor(null)
    }
  }

  private onStandReady(): void {
    if (this.phase !== TutorialPhase.WaitingForStand) {
      return
    }
    if (this.stand && this.stand.getFilledSlotCount() > 0) {
      this.phase = TutorialPhase.Completed
      return
    }
    this.phase = TutorialPhase.DelayBeforeShow
    this.phaseElapsed = 0
    this.hasHudPos = false
  }

  private onUpdate(): void {
    if (!this.camera || !this.hudRoot) {
      return
    }
    const dt = Math.min(0.05, getDeltaTime())
    this.phaseElapsed += dt

    if (this.phase === TutorialPhase.WaitingForStand || this.phase === TutorialPhase.Completed) {
      if (this.hudRoot.enabled) {
        this.hudRoot.enabled = false
      }
      return
    }

    if (this.phase === TutorialPhase.DelayBeforeShow) {
      if (this.phaseElapsed >= Math.max(0.0, this.startDelaySec)) {
        this.enterPromptTextPhase()
      }
      return
    }

    this.updateHudPose(dt)

    if (this.phase === TutorialPhase.ShowingPromptText) {
      this.updatePromptTextPhase()
    }
  }

  private enterPromptTextPhase(): void {
    this.phase = TutorialPhase.ShowingPromptText
    this.phaseElapsed = 0
    this.hasHudPos = false
    if (this.hudRoot) {
      this.hudRoot.enabled = true
    }
    if (this.promptBannerRoot) {
      this.promptBannerRoot.enabled = true
    }
    const promptText = this.donePromptText || "Capture 3 real objects!\n(not black)"
    if (this.promptTextComp) {
      this.promptTextComp.text = promptText
    }
    print("[CropTutorialHint] Stand ready -> showing '" + promptText.replace(/\n/g, " ") + "'")
  }

  private updateHudPose(dt: number): void {
    if (!this.camera || !this.hudRoot) {
      return
    }
    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camFwd = camTr.back.normalize()
    const camUp = camTr.up.normalize()

    const depth = Math.max(45.0, this.hudDepthCm)
    const targetPos = camPos.add(camFwd.uniformScale(depth)).add(camUp.uniformScale(this.doneVerticalOffsetCm))

    if (!this.hasHudPos || dt <= 0) {
      this.hudPos = targetPos
      this.hasHudPos = true
    } else {
      const followLerp = 1.0 - Math.exp(-6.5 * dt)
      this.hudPos = vec3.lerp(this.hudPos, targetPos, followLerp)
    }

    const planeNormal = camFwd.uniformScale(-1.0)
    let levelRight = vec3.up().cross(planeNormal)
    if (levelRight.lengthSquared > 0.0001) {
      levelRight = levelRight.normalize()
    } else {
      levelRight = camTr.right.normalize()
    }
    const pitchedUp = planeNormal.cross(levelRight).normalize()
    const faceRot = quat.lookAt(planeNormal, pitchedUp)

    const tr = this.hudRoot.getTransform()
    tr.setWorldPosition(this.hudPos)
    tr.setWorldRotation(faceRot)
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

    const bannerRoot = global.scene.createSceneObject("DonePromptBannerRoot")
    bannerRoot.setParent(hud)
    bannerRoot.enabled = false
    this.promptBannerRoot = bannerRoot

    const cardW = 42.0
    const cardH = 11.0
    const borderW = 0.7
    const cornerR = 0.65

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
    txt.text = this.donePromptText || "Capture 3 real objects!\n(not black)"
    txt.size = 44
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

  private easeOutCubic(t: number): number {
    const c = Math.max(0.0, Math.min(1.0, t))
    return 1.0 - Math.pow(1.0 - c, 3.0)
  }
}
