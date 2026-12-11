import {Interactable, TargetingVisual} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {IK} from "InteractionKit.lspkg/IK"
import TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"

export type CaptureShape = "rect" | "circle"

export type CapturePlacement = {
  worldPosition: vec3
  worldRotation: quat
  widthCm?: number
  heightCm?: number
  shape?: CaptureShape
  interactiveActions?: boolean
}

export type GenerateCallback = (capturedTexture: Texture | null, cropRect: Rect) => void

@component
export class PhotoCaptureController extends BaseScriptComponent {
  @input
  @hint("Main scene camera used for projecting the viewfinder and fallback preview placement")
  camera!: Camera

  @input
  @hint("Root SceneObject of the floating photo preview card")
  previewRoot!: SceneObject

  @input
  @hint("RenderMeshVisual displaying the captured photo (uses an Unlit material)")
  photoVisual!: RenderMeshVisual

  @input
  @hint("RenderMeshVisual for the card background behind the photo")
  cardBgVisual!: RenderMeshVisual

  @input
  @hint("RenderMeshVisual for the white camera flash overlay")
  flashVisual!: RenderMeshVisual

  @input
  @hint("Text component showing status or which gesture triggered the photo")
  labelText!: Text

  @input
  @hint("ScreenCropTexture asset used to crop or pass through the frozen camera frame")
  cropTexture!: Texture

  @input
  @hint("Fallback camera texture (e.g. Device Camera Texture) if CameraModule is unavailable")
  fallbackCameraTexture!: Texture

  @input
  @hint("Optional circular card background texture used for circular captures")
  circleCardBgTexture!: Texture

  @input
  @hint("Optional smaller circular button on the LEFT to delete the screenshot")
  deleteBtnVisual!: RenderMeshVisual

  @input
  @hint("Optional smaller circular button on the RIGHT to generate from the screenshot")
  generateBtnVisual!: RenderMeshVisual

  @input
  @hint("Optional 3D Sphere RenderMeshVisual using AuroraOrbMat shown when Generate is pressed")
  orbVisual!: RenderMeshVisual

  @input
  @hint("AudioComponent with shutter sound track")
  shutterAudio!: AudioComponent

  @input
  @hint("Optional AudioComponent played when pressing Delete or Generate")
  actionAudio!: AudioComponent

  @input
  @hint("Optional spatial AudioComponent for the deep calm bloom when the orb is created")
  orbSpawnAudio!: AudioComponent

  @input
  @hint("Optional spatial AudioComponent for the deep calm looping ambient hum of the orb")
  orbAmbientAudio!: AudioComponent

  @input
  @hint("Optional spatial AudioComponent for the crystalline ice shatter when the orb explodes")
  orbShatterAudio!: AudioComponent

  @input
  @hint("Optional spatial AudioComponent chime played when the orb finishes processing and is ready to fly")
  orbReadyAudio!: AudioComponent

  @input
  @hint("Optional spatial AudioComponent whoosh played as the orb flies into a slot")
  orbFlyAudio!: AudioComponent

  @input
  @hint("Optional AudioComponent played when deleting an orb in progress")
  deleteAudio!: AudioComponent

  @input
  @hint("Distance in cm within which the spatial orb audio is at full volume")
  orbAudioMinDistanceCm: number = 25.0

  @input
  @hint("Distance in cm beyond which the spatial orb audio fades out completely")
  orbAudioMaxDistanceCm: number = 160.0

  @input
  @hint("Text displayed centered on the processing orb")
  orbLabelText: string = "Go for next"

  @input
  @hint("How many seconds the orb takes to fly automatically to its target when ready")
  orbFlightDurationSec: number = 0.85

  @input
  @hint("Keep the captured circular screenshot visible (do not replace with orb) and fly the screenshot itself to the slot")
  keepScreenshotVisible: boolean = true

  @input
  @hint("How many seconds to show non-interactive photo previews before auto-fading")
  previewDuration: number = 2.5

  @input
  @hint("Fallback distance in cm in front of the user camera if no placement is provided")
  previewDistanceCm: number = 75.0

  private leftHand: TrackedHand | null = null
  private rightHand: TrackedHand | null = null

  private cameraTexture: Texture | null = null
  private hasLiveCameraFrame: boolean = false
  private pendingLiveSnap: boolean = false
  private cropProvider: RectCropTextureProvider | null = null
  private photoMat: Material | null = null
  private flashMat: Material | null = null
  private cardBgMat: Material | null = null
  private deleteBtnMat: Material | null = null
  private generateBtnMat: Material | null = null
  private orbMat: Material | null = null
  private orbOutlineMat: Material | null = null
  private orbOutlineObj: SceneObject | null = null
  private orbOutlineVisual: RenderMeshVisual | null = null
  private orbTextObj: SceneObject | null = null
  private orbStatusText: Text | null = null

  private rectCardBgTex: Texture | null = null
  private rectMesh: RenderMesh | null = null
  private circleMeshBuilder: MeshBuilder | null = null
  private circleMesh: RenderMesh | null = null
  private readonly circleSegments: number = 64

  private isShowingPreview: boolean = false
  private stayOpen: boolean = false
  private isDismissing: boolean = false
  private dismissElapsed: number = 0
  private previewElapsed: number = 0
  private lastCaptureTime: number = -10
  private readonly minCooldownSec: number = 0.3

  private readonly introDuration: number = 0.16
  private readonly flashDuration: number = 0.24
  private readonly outroDuration: number = 0.26
  private readonly actionGraceSec: number = 0.35

  private currentPhotoDiameter: number = 20.0
  private currentBtnDiameter: number = 5.0
  private deleteBtnBaseY: number = 0
  private deleteBtnBaseZ: number = 0.15
  private deleteStartY: number = 0
  private deleteStartZ: number = 0.15
  private orbDismissStartY: number = 0
  private deleteBtnBaseRot: quat = quat.quatIdentity()
  private dismissBaseRootRot: quat = quat.quatIdentity()
  private readonly deleteSlideDuration: number = 0.22
  private readonly deleteSpinDuration: number = 0.36
  private deleteCollider: ColliderComponent | null = null
  private deleteInteractable: Interactable | null = null
  private isDeleteInteractableHovered: boolean = false
  private hoveredAction: "none" | "delete" | "generate" = "none"
  private wasLeftPinching: boolean = false
  private wasRightPinching: boolean = false
  private lastActionTime: number = -10
  private readonly actionCooldownSec: number = 0.45

  private isGenerating: boolean = false
  private generateElapsed: number = 0
  private readonly orbMorphDuration: number = 0.55
  private isOrbFlying: boolean = false
  private orbFlightElapsed: number = 0
  private orbFlightStartPos: vec3 = vec3.zero()
  private orbFlightTargetPos: vec3 = vec3.zero()
  private orbFlightTargetGetter: (() => vec3) | null = null
  private orbFlightOnArrived: (() => void) | null = null
  private baseLabel: string = ""

  private isWarmingUp: boolean = false
  private warmupFramesLeft: number = 0

  private lastCapturedTexture: Texture | null = null
  private lastCropRect: Rect = Rect.create(-1, 1, -1, 1)
  private lastCaptureShape: CaptureShape = "rect"
  private lastCropRotationRad: number = 0
  private generateListeners: GenerateCallback[] = []
  private captureBlockedChecker: (() => boolean) | null = null
  private captureBlockedNotifier: (() => void) | null = null
  private silentCaptureBlockers: Map<string, () => boolean> = new Map()
  private tutorialCaptureInterceptor: (() => boolean) | null = null

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private onStart(): void {
    const handInputData = IK.HandInputData
    this.leftHand = handInputData.getHand("left")
    this.rightHand = handInputData.getHand("right")

    if (this.previewRoot) {
      this.previewRoot.enabled = false
    }

    if (this.photoVisual) {
      this.rectMesh = this.photoVisual.mesh
      this.initCircleDiscMesh(this.circleSegments)
      if (this.photoVisual.mainMaterial) {
        this.photoMat = this.photoVisual.mainMaterial.clone()
        this.photoVisual.mainMaterial = this.photoMat
      }
    }

    if (this.flashVisual && this.flashVisual.mainMaterial) {
      this.flashMat = this.flashVisual.mainMaterial.clone()
      this.flashVisual.mainMaterial = this.flashMat
    }

    if (this.cardBgVisual && this.cardBgVisual.mainMaterial) {
      this.cardBgMat = this.cardBgVisual.mainMaterial.clone()
      this.cardBgVisual.mainMaterial = this.cardBgMat
      this.rectCardBgTex = this.cardBgMat.mainPass.baseTex
    }

    if (this.deleteBtnVisual) {
      const delObj = this.deleteBtnVisual.getSceneObject()
      this.deleteBtnBaseRot = delObj.getTransform().getLocalRotation()
      if (this.deleteBtnVisual.mainMaterial) {
        this.deleteBtnMat = this.deleteBtnVisual.mainMaterial.clone()
        this.deleteBtnVisual.mainMaterial = this.deleteBtnMat
      }
      delObj.enabled = false
    }

    if (this.generateBtnVisual && this.generateBtnVisual.mainMaterial) {
      this.generateBtnMat = this.generateBtnVisual.mainMaterial.clone()
      this.generateBtnVisual.mainMaterial = this.generateBtnMat
    }

    if (this.orbVisual) {
      this.orbVisual.mesh = this.createSphereOrbMesh(36, 24)
      this.orbVisual.getSceneObject().enabled = false
      if (this.orbVisual.mainMaterial) {
        this.orbMat = this.orbVisual.mainMaterial.clone()
        this.orbMat.mainPass.blendMode = BlendMode.Normal
        this.orbVisual.mainMaterial = this.orbMat

        this.orbOutlineMat = this.orbVisual.mainMaterial.clone()
        this.orbOutlineMat.mainPass.blendMode = BlendMode.Normal
      }
    }

    this.initOrbOutlineAndLabel()

    this.configureSpatialOrbAudio(this.orbSpawnAudio, 0.05, 0.35)
    this.configureSpatialOrbAudio(this.orbAmbientAudio, 0.65, 0.5)
    this.configureSpatialOrbAudio(this.orbReadyAudio, 0.01, 0.15)
    this.configureSpatialOrbAudio(this.orbFlyAudio, 0.02, 0.25)
    this.stopOrbAudio(false)

    if (this.cropTexture && this.cropTexture.control) {
      this.cropProvider = this.cropTexture.control as RectCropTextureProvider
      if (this.photoMat) {
        this.photoMat.mainPass.baseTex = this.cropTexture
      }
    }

    this.initCameraStream()
    this.beginShaderWarmup()
  }

  private initCameraStream(): void {
    try {
      const cameraModule = require("LensStudio:CameraModule") as CameraModule
      if (cameraModule) {
        const request = CameraModule.createCameraRequest()
        request.cameraId = CameraModule.CameraId.Default_Color
        // 756 is the maximum smaller dimension supported by Spectacles CameraModule.requestCamera()
        request.imageSmallerDimension = 756
        this.cameraTexture = cameraModule.requestCamera(request)

        const provider = this.cameraTexture.control as CameraTextureProvider
        if (provider && provider.onNewFrame) {
          provider.onNewFrame.add(() => {
            this.hasLiveCameraFrame = true
            if (this.pendingLiveSnap && this.cameraTexture) {
              this.pendingLiveSnap = false
              try {
                const freshFrame = this.cameraTexture.copyFrame()
                if (freshFrame && freshFrame.getWidth() > 0 && freshFrame.getHeight() > 0) {
                  this.applyCapturedTexture(freshFrame, this.lastCropRect, this.lastCaptureShape, this.lastCropRotationRad)
                  print("[PhotoCaptureController] Applied fresh live CameraModule frame (" + freshFrame.getWidth() + "x" + freshFrame.getHeight() + ")")
                }
              } catch (e) {
                print("[PhotoCaptureController] onNewFrame copyFrame failed: " + e)
              }
            }
          })
        }

        print("[PhotoCaptureController] Spectacles CameraModule initialized (imageSmallerDimension=756)")
      }
    } catch (e) {
      print("[PhotoCaptureController] CameraModule unavailable, using fallback texture: " + e)
      this.cameraTexture = null
    }
  }

  private commitListeners: (() => void)[] = []

  /** Combined: called when a new capture starts while the last photo is still on its way to a slot */
  public addCommitListener(cb: () => void): void {
    this.commitListeners.push(cb)
  }

  /**
   * Combined: a new photo is starting. Land the previous one now (finish its flight / skip its wait)
   * instead of letting hidePreview() drop it, so quick captures in a row all reach their slots.
   */
  public commitPending(): void {
    if (this.isOrbFlying && this.orbFlightOnArrived) {
      const cb = this.orbFlightOnArrived
      this.orbFlightOnArrived = null
      this.orbFlightTargetGetter = null
      try {
        cb()
      } catch (e) {
        print("[PhotoCaptureController] commit onArrived error: " + e)
      }
    }
    for (const cb of this.commitListeners) {
      try {
        cb()
      } catch (e) {
        print("[PhotoCaptureController] commit listener error: " + e)
      }
    }
  }

  public addGenerateListener(cb: GenerateCallback): void {
    this.generateListeners.push(cb)
  }

  public getLastCapturedTexture(): Texture | null {
    return this.lastCapturedTexture
  }

  public getLastCropRect(): Rect {
    return this.lastCropRect
  }

  public getDeleteButtonMaterial(): Material | null {
    if (this.deleteBtnMat) {
      return this.deleteBtnMat
    }
    return this.deleteBtnVisual ? this.deleteBtnVisual.mainMaterial : null
  }

  public getPhotoMaterial(): Material | null {
    if (this.photoMat) {
      return this.photoMat
    }
    return this.photoVisual ? this.photoVisual.mainMaterial : null
  }

  public isPreviewActive(): boolean {
    return this.isShowingPreview
  }

  public hidePreview(): void {
    this.isShowingPreview = false
    this.stayOpen = false
    this.isDismissing = false
    this.isGenerating = false
    this.isOrbFlying = false
    this.orbFlightElapsed = 0
    this.orbFlightTargetGetter = null
    this.orbFlightOnArrived = null
    this.pendingLiveSnap = false
    this.hoveredAction = "none"
    this.isDeleteInteractableHovered = false
    this.stopOrbAudio(true)
    if (this.orbVisual) {
      this.orbVisual.getSceneObject().enabled = false
    }
    this.hideOrbOutlineAndLabel()
    if (this.deleteBtnVisual) {
      const delObj = this.deleteBtnVisual.getSceneObject()
      delObj.enabled = false
      delObj.getTransform().setLocalRotation(this.deleteBtnBaseRot)
    }
    if (this.generateBtnVisual) {
      this.generateBtnVisual.getSceneObject().enabled = false
    }
    if (this.photoVisual) {
      this.photoVisual.getSceneObject().enabled = true
    }
    if (this.cardBgVisual) {
      this.cardBgVisual.getSceneObject().enabled = true
    }
    if (this.previewRoot) {
      this.previewRoot.enabled = false
    }
    this.setFlashAlpha(0.0)
  }

  public triggerGenerateDemo(): void {
    if (this.isShowingPreview && !this.isGenerating) {
      this.triggerGenerateAction()
    }
  }

  public isOrbActiveAndWaiting(): boolean {
    return (
      this.isShowingPreview &&
      this.isGenerating &&
      !this.isDismissing &&
      !this.isOrbFlying
    )
  }

  public isOrbInFlight(): boolean {
    return this.isShowingPreview && this.isGenerating && this.isOrbFlying
  }

  public getOrbWorldPosition(): vec3 | null {
    if (!this.isShowingPreview || !this.isGenerating) {
      return null
    }
    if (this.orbVisual && this.orbVisual.getSceneObject().enabled) {
      return this.orbVisual.getSceneObject().getTransform().getWorldPosition()
    }
    if (this.previewRoot && this.previewRoot.enabled) {
      return this.previewRoot.getTransform().getWorldPosition()
    }
    return null
  }

  public playOrbReadySound(): void {
    if (this.orbReadyAudio) {
      if (this.orbReadyAudio.isPlaying()) {
        this.orbReadyAudio.stop(false)
      }
      this.orbReadyAudio.play(1)
    }
  }

  /**
   * Launches the processing orb automatically to the specified world position (or dynamic getter) when ready.
   */
  public launchOrbToTarget(targetWorldPos: vec3 | (() => vec3), onArrived?: () => void): void {
    if (!this.isShowingPreview || !this.isGenerating || this.isOrbFlying) {
      return
    }
    this.isOrbFlying = true
    this.orbFlightElapsed = 0
    this.setFlashAlpha(0.0)
    this.stopOrbAudio(true)
    if (this.orbFlyAudio) {
      if (this.orbFlyAudio.isPlaying()) {
        this.orbFlyAudio.stop(false)
      }
      this.orbFlyAudio.play(1)
    }
    if (this.deleteBtnVisual) {
      this.deleteBtnVisual.getSceneObject().enabled = false
    }
    this.orbFlightStartPos = this.previewRoot
      ? this.previewRoot.getTransform().getWorldPosition()
      : vec3.zero()
    if (typeof targetWorldPos === "function") {
      this.orbFlightTargetGetter = targetWorldPos
      this.orbFlightTargetPos = targetWorldPos()
    } else {
      this.orbFlightTargetGetter = null
      this.orbFlightTargetPos = targetWorldPos
    }
    this.orbFlightOnArrived = onArrived || null
    print("[PhotoCaptureController] Orb ready -> flying automatically to target")
  }

  public triggerFlyDemo(): void {
    if (!this.isShowingPreview || !this.isGenerating || this.isOrbFlying) {
      return
    }
    let targetPos = new vec3(0, 35, -140)
    if (this.camera) {
      const camTr = this.camera.getSceneObject().getTransform()
      const camPos = camTr.getWorldPosition()
      const camFwd = camTr.back.normalize()
      const camUp = camTr.up.normalize()
      const camRight = camTr.right.normalize()
      targetPos = camPos
        .add(camFwd.uniformScale(135.0))
        .add(camUp.uniformScale(28.0))
        .add(camRight.uniformScale(26.0))
    }
    this.launchOrbToTarget(targetPos)
  }

  public getCamera(): Camera {
    return this.camera
  }

  private captureFrozenFrame(): Texture | null {
    // Prefer Spectacles CameraModule only when it has an actual frame ready; otherwise fall back to Device Camera Texture
    const camReady =
      this.cameraTexture !== null &&
      this.cameraTexture.getWidth() > 0 &&
      this.cameraTexture.getHeight() > 0

    const primary = camReady ? this.cameraTexture : this.fallbackCameraTexture
    const secondary = camReady ? this.fallbackCameraTexture : this.cameraTexture

    const candidates = [primary, secondary]
    for (let i = 0; i < candidates.length; i++) {
      const tex = candidates[i]
      if (!tex) {
        continue
      }
      try {
        const copy = tex.copyFrame()
        if (copy && copy.getWidth() > 0 && copy.getHeight() > 0) {
          return copy
        }
      } catch (e) {
        print("[PhotoCaptureController] copyFrame failed, trying fallback: " + e)
      }
      if (tex.getWidth() > 0 && tex.getHeight() > 0) {
        return tex
      }
    }
    return primary || secondary || null
  }

  public setCaptureBlocker(checker: () => boolean, onBlocked?: () => void): void {
    this.captureBlockedChecker = checker
    this.captureBlockedNotifier = onBlocked || null
  }

  /**
   * Registers a silent capture blocker (e.g. during startup/intro) that prevents framing and
   * screenshots without triggering the slots-full notice.
   */
  public setSilentCaptureBlocker(key: string, checker: (() => boolean) | null): void {
    if (checker) {
      this.silentCaptureBlockers.set(key, checker)
    } else {
      this.silentCaptureBlockers.delete(key)
    }
  }

  public isCaptureSilentlyBlocked(): boolean {
    let blocked = false
    this.silentCaptureBlockers.forEach((checker) => {
      if (checker()) blocked = true
    })
    return blocked
  }

  /**
   * Optional interceptor for a practice/tutorial capture. When it returns true,
   * shutter audio plays and the capture is consumed without spawning an orb or filling a slot.
   */
  public setTutorialCaptureInterceptor(interceptor: (() => boolean) | null): void {
    this.tutorialCaptureInterceptor = interceptor
  }

  public isCaptureBlocked(): boolean {
    if (this.isCaptureSilentlyBlocked()) {
      return true
    }
    return this.captureBlockedChecker ? this.captureBlockedChecker() : false
  }

  public checkAndNotifyCaptureBlocked(): boolean {
    if (this.isCaptureSilentlyBlocked()) {
      return true
    }
    if (this.captureBlockedChecker && this.captureBlockedChecker()) {
      if (this.captureBlockedNotifier) {
        this.captureBlockedNotifier()
      }
      return true
    }
    return false
  }

  /**
   * Captures a frozen screenshot of the camera frame, plays shutter audio, and displays
   * the result right where it was taken. When `interactiveActions` is true, stays open
   * with a smaller Delete circle on the left and a smaller Generate circle on the right.
   */
  public capturePhoto(
    sourceLabel: string,
    cropRect?: Rect,
    placement?: CapturePlacement,
    cropRotationRad: number = 0
  ): boolean {
    if (getTime() - this.lastCaptureTime >= this.minCooldownSec) {
      this.commitPending()
    }
    if (this.checkAndNotifyCaptureBlocked()) {
      return false
    }
    if (this.isWarmingUp) {
      this.finishShaderWarmup()
    }
    const now = getTime()
    if (now - this.lastCaptureTime < this.minCooldownSec) {
      return false
    }
    this.lastCaptureTime = now

    if (this.tutorialCaptureInterceptor && this.tutorialCaptureInterceptor()) {
      if (this.shutterAudio) {
        this.shutterAudio.play(1)
      }
      print("[PhotoCaptureController] Tutorial practice screenshot consumed (not sent to slots)")
      return true
    }

    const effectiveCrop = cropRect ? cropRect : Rect.create(-1, 1, -1, 1)
    const shape: CaptureShape = placement && placement.shape ? placement.shape : "rect"
    this.lastCropRect = effectiveCrop
    this.lastCaptureShape = shape
    this.lastCropRotationRad = cropRotationRad

    // Grab an immediate frame now, and if Spectacles CameraModule is streaming, also refresh on the very next onNewFrame
    const frozenTex = this.captureFrozenFrame()
    if (frozenTex) {
      this.applyCapturedTexture(frozenTex, effectiveCrop, shape, cropRotationRad)
    } else {
      print("[PhotoCaptureController] Warning: no camera texture available to capture")
    }
    if (this.cameraTexture && this.hasLiveCameraFrame) {
      this.pendingLiveSnap = true
    }

    if (this.shutterAudio) {
      this.shutterAudio.play(1)
    }

    const photoW = placement && placement.widthCm !== undefined ? placement.widthCm : 24.0
    const photoH = placement && placement.heightCm !== undefined ? placement.heightCm : 18.0
    const interactive = Boolean(placement && placement.interactiveActions)

    this.stayOpen = interactive
    this.isDismissing = false
    this.dismissElapsed = 0
    this.isGenerating = false
    this.generateElapsed = 0
    this.isOrbFlying = false
    this.orbFlightElapsed = 0
    this.orbFlightTargetGetter = null
    this.orbFlightOnArrived = null
    this.hoveredAction = "none"
    this.baseLabel = sourceLabel
    this.hideOrbOutlineAndLabel()
    this.stopOrbAudio(true)

    this.applyCardLayout(photoW, photoH, shape, interactive)

    if (this.labelText) {
      this.labelText.text = sourceLabel
    }

    if (placement && this.previewRoot) {
      const rootTr = this.previewRoot.getTransform()
      rootTr.setWorldPosition(placement.worldPosition)
      rootTr.setWorldRotation(placement.worldRotation)
    } else {
      this.placePreviewInFrontOfCamera()
    }

    this.isShowingPreview = true
    this.previewElapsed = 0
    if (this.previewRoot) {
      this.previewRoot.enabled = true
      this.previewRoot.getTransform().setLocalScale(new vec3(0.92, 0.92, 0.92))
    }

    this.setFlashAlpha(0.95)
    this.setCardOpacity(1.0)
    this.refreshActionButtonVisuals(1.0)

    // Auto-start Orb generation immediately for interactive circular captures (keeping bottom Delete active)
    if (shape === "circle" && interactive) {
      this.triggerGenerateAction()
    }

    print("[PhotoCaptureController] Captured screenshot via " + sourceLabel)
    return true
  }

  private applyCapturedTexture(tex: Texture, cropRect: Rect, shape: CaptureShape, cropRotationRad: number): void {
    this.lastCapturedTexture = tex
    if (!this.photoMat) {
      return
    }

    if (shape === "circle") {
      // Apply the fresh copyFrame() texture directly and crop via disc UVs (bypasses ScreenCropTexture caching!)
      this.updateCircleDiscUVs(cropRect)
      this.photoMat.mainPass.baseTex = tex
      return
    }

    if (this.cropProvider && this.cropTexture) {
      this.cropProvider.inputTexture = tex
      this.cropProvider.cropRect = cropRect
      this.cropProvider.rotation = cropRotationRad
      this.photoMat.mainPass.baseTex = this.cropTexture
    } else {
      this.photoMat.mainPass.baseTex = tex
    }
  }

  private createSphereOrbMesh(lonSegs: number, latSegs: number): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []
    const radius = 0.5

    for (let y = 0; y <= latSegs; y++) {
      const vFrac = y / latSegs
      const phi = vFrac * Math.PI // 0 (top +Y) to PI (bottom -Y)
      const sinPhi = Math.sin(phi)
      const cosPhi = Math.cos(phi)

      for (let x = 0; x <= lonSegs; x++) {
        const uFrac = x / lonSegs
        const theta = uFrac * Math.PI * 2.0
        const nx = sinPhi * Math.sin(theta)
        const ny = cosPhi
        const nz = sinPhi * Math.cos(theta)

        const px = nx * radius
        const py = ny * radius
        const pz = nz * radius

        // Front-projected spherical UV: maps (nx, ny) in [-1, 1] directly to [0, 1] with zero pole pinching
        const u = 0.5 + nx * 0.5
        const v = 0.5 + ny * 0.5
        verts.push(px, py, pz, nx, ny, nz, u, v)
      }
    }

    const row = lonSegs + 1
    for (let y = 0; y < latSegs; y++) {
      for (let x = 0; x < lonSegs; x++) {
        const i0 = y * row + x
        const i1 = i0 + 1
        const i2 = i0 + row
        const i3 = i2 + 1
        indices.push(i0, i2, i1)
        indices.push(i1, i2, i3)
      }
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  private initCircleDiscMesh(segments: number): void {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    // Center vertex in XZ plane matching PlaneMeshPreset orientation (+90 deg X puts -Z at top)
    const verts: number[] = [0, 0, 0, 0, 1, 0, 0.5, 0.5]
    const indices: number[] = []

    for (let i = 0; i < segments; i++) {
      const angle = (i / segments) * Math.PI * 2.0
      const x = 0.5 * Math.cos(angle)
      const z = 0.5 * Math.sin(angle)
      const u = 0.5 + x
      const v = 0.5 - z
      verts.push(x, 0, z, 0, 1, 0, u, v)

      const next = (i + 1) % segments
      indices.push(0, 1 + next, 1 + i)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    this.circleMeshBuilder = builder
    this.circleMesh = builder.getMesh()
  }

  private updateCircleDiscUVs(cropRect: Rect): void {
    if (!this.circleMeshBuilder) {
      return
    }
    const uMin = Math.max(0.0, Math.min(1.0, (cropRect.left + 1.0) * 0.5))
    const uMax = Math.max(0.0, Math.min(1.0, (cropRect.right + 1.0) * 0.5))
    const vMin = Math.max(0.0, Math.min(1.0, (cropRect.bottom + 1.0) * 0.5))
    const vMax = Math.max(0.0, Math.min(1.0, (cropRect.top + 1.0) * 0.5))

    const uCenter = (uMin + uMax) * 0.5
    const vCenter = (vMin + vMax) * 0.5
    this.circleMeshBuilder.setVertexInterleaved(0, [0, 0, 0, 0, 1, 0, uCenter, vCenter])

    for (let i = 0; i < this.circleSegments; i++) {
      const angle = (i / this.circleSegments) * Math.PI * 2.0
      const x = 0.5 * Math.cos(angle)
      const z = 0.5 * Math.sin(angle)
      const nu = 0.5 + x
      const nv = 0.5 - z
      const u = uMin + nu * (uMax - uMin)
      const v = vMin + nv * (vMax - vMin)
      this.circleMeshBuilder.setVertexInterleaved(1 + i, [x, 0, z, 0, 1, 0, u, v])
    }

    this.circleMeshBuilder.updateMesh()
  }

  private applyCardLayout(widthCm: number, heightCm: number, shape: CaptureShape, interactive: boolean): void {
    if (!this.photoVisual || !this.cardBgVisual || !this.flashVisual) {
      return
    }

    if (shape === "circle") {
      const diameter = Math.max(4.0, Math.min(widthCm, heightCm))
      this.currentPhotoDiameter = diameter
      const borderPad = Math.max(0.9, Math.min(2.4, diameter * 0.08))
      const cardDiameter = diameter + borderPad * 2.0

      if (this.orbVisual) {
        this.orbVisual.getSceneObject().enabled = false
      }
      this.photoVisual.getSceneObject().enabled = true
      this.cardBgVisual.getSceneObject().enabled = true

      if (this.circleMesh) {
        this.photoVisual.mesh = this.circleMesh
        this.flashVisual.mesh = this.circleMesh
      }
      if (this.rectMesh) {
        this.cardBgVisual.mesh = this.rectMesh
      }
      if (this.cardBgMat && this.circleCardBgTexture) {
        this.cardBgMat.mainPass.baseTex = this.circleCardBgTexture
      }

      // PlaneMeshPreset / disc mesh lies in XZ, rotated +90 deg on X so local X = width, local Z = height
      const photoTr = this.photoVisual.getSceneObject().getTransform()
      photoTr.setLocalPosition(new vec3(0, 0, 0.15))
      photoTr.setLocalScale(new vec3(diameter, 1, diameter))

      const flashTr = this.flashVisual.getSceneObject().getTransform()
      flashTr.setLocalPosition(new vec3(0, 0, 0.25))
      flashTr.setLocalScale(new vec3(diameter, 1, diameter))

      const bgTr = this.cardBgVisual.getSceneObject().getTransform()
      bgTr.setLocalPosition(new vec3(0, 0, 0))
      bgTr.setLocalScale(new vec3(cardDiameter, 1, cardDiameter))

      // Delete icon above the just-captured screenshot is disabled (items can be deleted from slots instead)
      this.currentBtnDiameter = Math.max(3.2, Math.min(5.2, diameter * 0.26))
      this.deleteBtnBaseY = diameter * 0.5 + this.currentBtnDiameter * 0.20
      this.deleteBtnBaseZ = diameter * 0.32

      if (this.deleteBtnVisual) {
        const delObj = this.deleteBtnVisual.getSceneObject()
        delObj.enabled = false
        if (this.deleteCollider) {
          this.deleteCollider.enabled = false
        }
        if (this.deleteInteractable) {
          this.deleteInteractable.enabled = false
        }
        this.isDeleteInteractableHovered = false
      }

      if (this.generateBtnVisual) {
        this.generateBtnVisual.getSceneObject().enabled = false
      }

      if (interactive) {
        // Hide 2D card border background immediately so the orb stays clean & single-layered
        this.cardBgVisual.getSceneObject().enabled = false
      }

      if (this.labelText) {
        this.labelText.getSceneObject().enabled = !interactive
        const labelTr = this.labelText.getSceneObject().getTransform()
        labelTr.setLocalPosition(new vec3(0, -cardDiameter * 0.5 - 1.6, 0.2))
        const labelScale = Math.max(0.32, Math.min(1.0, diameter / 20.0))
        labelTr.setLocalScale(new vec3(labelScale, labelScale, 1.0))
      }
      return
    }

    if (this.deleteBtnVisual) {
      this.deleteBtnVisual.getSceneObject().enabled = false
    }
    if (this.generateBtnVisual) {
      this.generateBtnVisual.getSceneObject().enabled = false
    }

    if (this.rectMesh) {
      this.photoVisual.mesh = this.rectMesh
      this.flashVisual.mesh = this.rectMesh
      this.cardBgVisual.mesh = this.rectMesh
    }
    if (this.cardBgMat && this.rectCardBgTex) {
      this.cardBgMat.mainPass.baseTex = this.rectCardBgTex
    }

    const photoW = Math.max(4.0, widthCm)
    const photoH = Math.max(4.0, heightCm)
    const minSide = Math.min(photoW, photoH)

    const sidePad = Math.max(0.8, Math.min(2.4, minSide * 0.1))
    const bottomExtra = Math.max(1.4, Math.min(4.0, minSide * 0.18))
    const cardW = photoW + sidePad * 2.0
    const cardH = photoH + sidePad * 2.0 + bottomExtra
    const bgOffsetY = -bottomExtra * 0.5

    const photoTr = this.photoVisual.getSceneObject().getTransform()
    photoTr.setLocalPosition(new vec3(0, 0, 0.15))
    photoTr.setLocalScale(new vec3(photoW, 1, photoH))

    const flashTr = this.flashVisual.getSceneObject().getTransform()
    flashTr.setLocalPosition(new vec3(0, 0, 0.25))
    flashTr.setLocalScale(new vec3(photoW, 1, photoH))

    const bgTr = this.cardBgVisual.getSceneObject().getTransform()
    bgTr.setLocalPosition(new vec3(0, bgOffsetY, 0))
    bgTr.setLocalScale(new vec3(cardW, 1, cardH))

    if (this.labelText) {
      const labelTr = this.labelText.getSceneObject().getTransform()
      labelTr.setLocalPosition(new vec3(0, -photoH * 0.5 - bottomExtra * 0.6, 0.2))
      const labelScale = Math.max(0.3, Math.min(1.1, minSide / 20.0))
      labelTr.setLocalScale(new vec3(labelScale, labelScale, 1.0))
    }
  }

  private placePreviewInFrontOfCamera(): void {
    if (!this.camera || !this.previewRoot) {
      return
    }

    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camForward = camTr.back.normalize() // Lens Studio cameras look down -Z
    const camUp = camTr.up.normalize()

    const targetPos = camPos
      .add(camForward.uniformScale(this.previewDistanceCm))
      .add(camUp.uniformScale(-3.0))

    const toCam = camPos.sub(targetPos).normalize()
    const rot = quat.lookAt(toCam, camUp)

    const rootTr = this.previewRoot.getTransform()
    rootTr.setWorldPosition(targetPos)
    rootTr.setWorldRotation(rot)
  }

  private onUpdate(): void {
    if (this.isWarmingUp) {
      this.updateShaderWarmup()
      return
    }

    if (!this.isShowingPreview) {
      return
    }

    const dt = getDeltaTime()
    this.previewElapsed += dt

    // 1. Flash fade-out
    if (this.previewElapsed < this.flashDuration) {
      const t = this.previewElapsed / this.flashDuration
      this.setFlashAlpha((1.0 - t) * (1.0 - t) * 0.95)
    } else {
      this.setFlashAlpha(0.0)
    }

    // 2. Dismiss animation: delete icon glides down onto the orb while both shrink and vanish simultaneously (no rotation)
    if (this.isDismissing) {
      this.dismissElapsed += dt
      const totalDur = 0.44
      const u = Math.min(1.0, this.dismissElapsed / totalDur)
      const centerZ = this.currentPhotoDiameter * 0.56

      const posT = Math.min(1.0, u / 0.78)
      const posE = 1.0 - Math.pow(1.0 - posT, 2.4)
      const curY = this.deleteStartY + (this.orbDismissStartY - this.deleteStartY) * posE
      const curZ = this.deleteStartZ + (centerZ - this.deleteStartZ) * posE

      const scaleE = Math.pow(u, 1.35)
      const rootScale = Math.max(0.002, 1.0 - scaleE)
      const opacity = Math.max(0.0, 1.0 - Math.pow(u, 1.6))

      if (this.deleteBtnVisual) {
        const delTr = this.deleteBtnVisual.getSceneObject().getTransform()
        delTr.setLocalPosition(new vec3(0, curY, curZ))
        delTr.setLocalRotation(this.deleteBtnBaseRot)
        delTr.setLocalScale(new vec3(this.currentBtnDiameter, 1, this.currentBtnDiameter))
      }

      if (this.previewRoot) {
        const rootTr = this.previewRoot.getTransform()
        rootTr.setWorldRotation(this.dismissBaseRootRot)
        rootTr.setLocalScale(new vec3(rootScale, rootScale, rootScale))
      }

      if (this.orbMat) {
        const pulsePhase = (this.generateElapsed * 0.25) % 1.0
        this.orbMat.mainPass.baseColor = new vec4(1.0, pulsePhase, 1.0, opacity)
      }
      const baseDiameter = this.currentPhotoDiameter * 1.05
      this.updateOrbOutlineAndLabel(baseDiameter, opacity, 0.0, -1.0)
      this.setCardOpacity(opacity)
      this.refreshActionButtonVisuals(opacity)

      if (this.dismissElapsed >= totalDur) {
        this.lastCapturedTexture = null
        this.hidePreview()
      }
      return
    }

    // 3. Intro pop-in
    if (this.previewElapsed < this.introDuration) {
      const t = this.previewElapsed / this.introDuration
      const easeOut = 1.0 - Math.pow(1.0 - t, 3)
      const s = 0.92 + 0.08 * easeOut
      this.previewRoot.getTransform().setLocalScale(new vec3(s, s, s))
      this.setCardOpacity(1.0)
      this.refreshActionButtonVisuals(1.0)
      return
    }

    // 4. Interactive screenshot mode: auto-generates Orb while keeping bottom Delete interactive
    if (this.stayOpen) {
      if (this.isGenerating) {
        this.updateGeneratingAnimation(dt)
        if (!this.isOrbFlying && this.previewElapsed >= this.actionGraceSec) {
          this.evaluateActionButtons()
        }
      } else {
        this.previewRoot.getTransform().setLocalScale(vec3.one())
        this.setCardOpacity(1.0)
        if (this.previewElapsed >= this.actionGraceSec) {
          this.evaluateActionButtons()
        }
      }
      return
    }

    // 5. Non-interactive preview (e.g., Finger Snap): hold and auto-fade out
    const totalDuration = this.previewDuration + this.outroDuration
    if (this.previewElapsed < this.previewDuration) {
      this.previewRoot.getTransform().setLocalScale(vec3.one())
      this.setCardOpacity(1.0)
    } else if (this.previewElapsed < totalDuration) {
      const t = (this.previewElapsed - this.previewDuration) / this.outroDuration
      const easeIn = t * t
      const s = 1.0 - 0.14 * easeIn
      this.previewRoot.getTransform().setLocalScale(new vec3(s, s, s))
      this.setCardOpacity(1.0 - easeIn)
    } else {
      this.hidePreview()
    }
  }

  private setupDeleteButtonInteraction(): void {
    if (!this.deleteBtnVisual) {
      return
    }
    const delObj = this.deleteBtnVisual.getSceneObject()

    // Generous collider on DeleteBtn for both physical poke and remote hand-ray targeting
    let collider = delObj.getComponent("Physics.ColliderComponent") as ColliderComponent | null
    if (!collider) {
      collider = delObj.createComponent("Physics.ColliderComponent") as ColliderComponent
    }
    const boxShape = Shape.createBoxShape()
    // DeleteBtn is rotated +90 deg X and scaled (diameter, 1, diameter): X=width, Z=height, Y=depth
    boxShape.size = new vec3(1.35, 3.2, 1.35)
    collider.fitVisual = false
    collider.intangible = true
    collider.shape = boxShape
    this.deleteCollider = collider

    // InteractionKit Interactable: All (7) = Direct (1) + Indirect remote ray (2) + Physical Poke (4)
    let interactable = delObj.getComponent(Interactable.getTypeName()) as Interactable | null
    if (!interactable) {
      interactable = delObj.createComponent(Interactable.getTypeName()) as Interactable
    }
    interactable.targetingMode = 7
    interactable.targetingVisual = TargetingVisual.Cursor
    interactable.enablePokeDirectionality = false
    interactable.allowMultipleInteractors = true
    interactable.ignoreInteractionPlane = true

    interactable.onHoverEnter.add(() => {
      if (!this.canInteractWithDeleteButton()) {
        return
      }
      this.isDeleteInteractableHovered = true
      this.hoveredAction = "delete"
      this.refreshActionButtonVisuals(1.0)
    })

    interactable.onHoverExit.add(() => {
      this.isDeleteInteractableHovered = false
      if (this.hoveredAction === "delete") {
        this.hoveredAction = "none"
        this.refreshActionButtonVisuals(1.0)
      }
    })

    interactable.onTriggerStart.add(() => {
      this.tryTriggerDeleteAction()
    })

    this.deleteInteractable = interactable
  }

  private canInteractWithDeleteButton(): boolean {
    return (
      this.isShowingPreview &&
      this.stayOpen &&
      !this.isDismissing &&
      !this.isOrbFlying &&
      this.previewElapsed >= this.actionGraceSec &&
      this.deleteBtnVisual !== null &&
      this.deleteBtnVisual.getSceneObject().enabled
    )
  }

  private tryTriggerDeleteAction(): void {
    if (!this.canInteractWithDeleteButton()) {
      return
    }
    const now = getTime()
    if (now - this.lastActionTime < this.actionCooldownSec) {
      return
    }
    this.lastActionTime = now
    this.triggerDeleteAction()
  }

  private onScreenTap(eventData: TapEvent): void {
    if (!this.canInteractWithDeleteButton() || !this.camera || !this.deleteBtnVisual) {
      return
    }
    const tapPos = eventData.getTapPosition()
    const delPos = this.deleteBtnVisual.getSceneObject().getTransform().getWorldPosition()
    const camPos = this.camera.getSceneObject().getTransform().getWorldPosition()
    const farPt = this.camera.screenSpaceToWorldSpace(tapPos, 100.0)
    const rayDir = farPt.sub(camPos)
    const rayLen = rayDir.length
    if (rayLen < 0.0001) {
      return
    }
    const dir = rayDir.uniformScale(1.0 / rayLen)
    const toDel = delPos.sub(camPos)
    const proj = toDel.dot(dir)
    if (proj <= 0) {
      return
    }
    const closest = camPos.add(dir.uniformScale(proj))
    const distToRay = closest.distance(delPos)
    const hitRadius = this.currentBtnDiameter * 0.72
    if (distToRay <= hitRadius) {
      this.tryTriggerDeleteAction()
    }
  }

  private evaluateActionButtons(): void {
    const btnRadius = this.currentBtnDiameter * 0.5
    const hoverDist = btnRadius + 2.2
    const pokeDist = btnRadius + 1.1
    const pinchHoverDist = btnRadius + 2.6

    const delPos =
      this.deleteBtnVisual && this.deleteBtnVisual.getSceneObject().enabled
        ? this.deleteBtnVisual.getSceneObject().getTransform().getWorldPosition()
        : null
    const genPos =
      this.generateBtnVisual && this.generateBtnVisual.getSceneObject().enabled
        ? this.generateBtnVisual.getSceneObject().getTransform().getWorldPosition()
        : null

    let bestHover: "none" | "delete" | "generate" = "none"
    let bestHoverDist = 9999
    let triggered: "none" | "delete" | "generate" = "none"

    const hands: Array<{hand: TrackedHand | null; isLeft: boolean}> = [
      {hand: this.leftHand, isLeft: true},
      {hand: this.rightHand, isLeft: false}
    ]

    for (let i = 0; i < hands.length; i++) {
      const {hand, isLeft} = hands[i]
      const tracked = hand !== null && hand.isTracked()
      const pinching = tracked && hand!.isPinching()
      const wasPinching = isLeft ? this.wasLeftPinching : this.wasRightPinching
      const pinchJustStarted = pinching && !wasPinching
      if (isLeft) {
        this.wasLeftPinching = pinching
      } else {
        this.wasRightPinching = pinching
      }

      if (!tracked || !hand) {
        continue
      }

      const tipPos = hand.indexTip.position

      if (delPos) {
        const dDel = tipPos.distance(delPos)
        if (dDel <= hoverDist && dDel < bestHoverDist) {
          bestHoverDist = dDel
          bestHover = "delete"
        }
        if (dDel <= pokeDist || (dDel <= pinchHoverDist && pinchJustStarted)) {
          triggered = "delete"
        }
      }

      if (genPos && triggered === "none") {
        const dGen = tipPos.distance(genPos)
        if (dGen <= hoverDist && dGen < bestHoverDist) {
          bestHoverDist = dGen
          bestHover = "generate"
        }
        if (dGen <= pokeDist || (dGen <= pinchHoverDist && pinchJustStarted)) {
          triggered = "generate"
        }
      }
    }

    if (bestHover === "none" && this.isDeleteInteractableHovered) {
      bestHover = "delete"
    }

    if (bestHover !== this.hoveredAction) {
      this.hoveredAction = bestHover
      this.refreshActionButtonVisuals(1.0)
      if (this.labelText && !this.isGenerating) {
        if (bestHover === "delete") {
          this.labelText.text = "DELETE"
        } else if (bestHover === "generate") {
          this.labelText.text = "GENERATE"
        } else {
          this.labelText.text = this.baseLabel
        }
      }
    }

    const now = getTime()
    if (triggered !== "none" && now - this.lastActionTime >= this.actionCooldownSec) {
      this.lastActionTime = now
      if (triggered === "delete") {
        this.triggerDeleteAction()
      } else if (triggered === "generate") {
        this.triggerGenerateAction()
      }
    }
  }

  private triggerDeleteAction(): void {
    if (this.deleteAudio) {
      if (this.deleteAudio.isPlaying()) {
        this.deleteAudio.stop(false)
      }
      this.deleteAudio.play(1)
    } else if (this.actionAudio) {
      this.actionAudio.play(1)
    }
    this.stopOrbAudio(true)
    this.isGenerating = false
    this.isOrbFlying = false
    this.isDismissing = true
    this.dismissElapsed = 0
    this.hoveredAction = "none"
    this.isDeleteInteractableHovered = false
    if (this.deleteInteractable) {
      this.deleteInteractable.enabled = false
    }
    if (this.deleteCollider) {
      this.deleteCollider.enabled = false
    }
    if (this.deleteBtnVisual) {
      const curLocalPos = this.deleteBtnVisual.getSceneObject().getTransform().getLocalPosition()
      this.deleteStartY = curLocalPos.y
      this.deleteStartZ = curLocalPos.z
    } else {
      this.deleteStartY = this.deleteBtnBaseY
      this.deleteStartZ = this.deleteBtnBaseZ
    }
    this.orbDismissStartY = this.orbVisual
      ? this.orbVisual.getSceneObject().getTransform().getLocalPosition().y
      : 0
    this.dismissBaseRootRot = this.previewRoot
      ? this.previewRoot.getTransform().getWorldRotation()
      : quat.quatIdentity()
    if (this.labelText) {
      this.labelText.text = "DELETED"
    }
    print("[PhotoCaptureController] Delete pressed -> gliding down onto orb (no rotation) -> spinning & shrinking together")
  }

  private configureSpatialOrbAudio(audio: AudioComponent | null, fadeInSec: number, fadeOutSec: number): void {
    if (!audio) {
      return
    }
    audio.fadeInTime = fadeInSec
    audio.fadeOutTime = fadeOutSec
    if (audio.spatialAudio) {
      audio.spatialAudio.enabled = true
      if (audio.spatialAudio.positionEffect) {
        audio.spatialAudio.positionEffect.enabled = true
      }
      if (audio.spatialAudio.distanceEffect) {
        audio.spatialAudio.distanceEffect.enabled = true
        audio.spatialAudio.distanceEffect.minDistance = Math.max(1.0, this.orbAudioMinDistanceCm)
        audio.spatialAudio.distanceEffect.maxDistance = Math.max(
          this.orbAudioMinDistanceCm + 10.0,
          this.orbAudioMaxDistanceCm
        )
      }
    }
  }

  private stopOrbAudio(fade: boolean): void {
    if (this.orbSpawnAudio && this.orbSpawnAudio.isPlaying()) {
      this.orbSpawnAudio.stop(fade)
    }
    if (this.orbAmbientAudio && this.orbAmbientAudio.isPlaying()) {
      this.orbAmbientAudio.stop(fade)
    }
  }

  private triggerGenerateAction(): void {
    this.isGenerating = true
    this.generateElapsed = 0
    this.isOrbFlying = false
    this.orbFlightElapsed = 0
    this.orbFlightTargetGetter = null
    this.orbFlightOnArrived = null
    this.hoveredAction = "none"
    if (this.labelText) {
      this.labelText.text = ""
    }

    // Bind the captured screenshot and its crop region into the 3D Processing Orb shader
    // When keepScreenshotVisible is true, keep the flat circular screenshot visible instead of replacing it with the orb
    if (this.orbVisual && this.orbMat) {
      if (this.lastCapturedTexture) {
        this.orbMat.mainPass.baseTex = this.lastCapturedTexture
      }
      const uMin = Math.max(0.0, Math.min(1.0, (this.lastCropRect.left + 1.0) * 0.5))
      const uMax = Math.max(0.0, Math.min(1.0, (this.lastCropRect.right + 1.0) * 0.5))
      const vMin = Math.max(0.0, Math.min(1.0, (this.lastCropRect.bottom + 1.0) * 0.5))
      const vMax = Math.max(0.0, Math.min(1.0, (this.lastCropRect.top + 1.0) * 0.5))
      ;(this.orbMat.mainPass as any).cropRect = new vec4(uMin, vMin, uMax, vMax)
      // baseColor = (morph, pulsePhase, speed, opacity)
      this.orbMat.mainPass.baseColor = new vec4(0.0, 0.0, 1.0, 0.0)

      const orbObj = this.orbVisual.getSceneObject()
      orbObj.enabled = !this.keepScreenshotVisible
      const orbTr = orbObj.getTransform()
      orbTr.setLocalPosition(new vec3(0, 0, 0.15))
      const d = this.currentPhotoDiameter
      orbTr.setLocalScale(new vec3(d, d, d * 0.12))
    }

    if (this.keepScreenshotVisible && this.photoVisual) {
      this.photoVisual.getSceneObject().enabled = true
      this.setCardOpacity(1.0)
    }

    if (this.orbOutlineObj && this.orbOutlineMat) {
      this.orbOutlineObj.enabled = !this.keepScreenshotVisible
      this.orbOutlineMat.mainPass.baseColor = new vec4(0.0, 0.0, -1.0, 0.0)
    }

    if (this.orbTextObj) {
      this.orbTextObj.enabled = false
    }

    // Start deep, calm spatial orb sound (bloom + continuous nearby ambient hum)
    if (this.orbSpawnAudio) {
      if (this.orbSpawnAudio.isPlaying()) {
        this.orbSpawnAudio.stop(false)
      }
      this.orbSpawnAudio.play(1)
    } else if (this.actionAudio) {
      this.actionAudio.play(1)
    }
    if (this.orbAmbientAudio) {
      if (!this.orbAmbientAudio.isPlaying()) {
        this.orbAmbientAudio.play(-1)
      }
    }

    for (let i = 0; i < this.generateListeners.length; i++) {
      try {
        this.generateListeners[i](this.lastCapturedTexture, this.lastCropRect)
      } catch (e) {
        print("[PhotoCaptureController] Generate listener error: " + e)
      }
    }

    print("[PhotoCaptureController] Confirmed -> spawned processing orb ('" + (this.orbLabelText || "Go for next") + "') with animated outline")
  }

  private updateGeneratingAnimation(dt: number): void {
    this.generateElapsed += dt

    if (this.isOrbFlying) {
      this.updateOrbFlightAnimation(dt)
      return
    }

    const rawT = Math.min(1.0, this.generateElapsed / this.orbMorphDuration)
    const morph = 1.0 - Math.pow(1.0 - rawT, 3)

    // 1. Keep bottom Delete button active & gently docked to the orb's lower rim; hide Generate button
    if (this.generateBtnVisual) {
      this.generateBtnVisual.getSceneObject().enabled = false
    }

    // 2. Keep the flat 2D screenshot visible when keepScreenshotVisible is enabled; otherwise fade it into the 3D orb
    const breathe = 1.0 + Math.sin(this.generateElapsed * 2.2) * 0.02 * morph
    const baseDiameter = this.currentPhotoDiameter * (1.0 + 0.05 * morph) * breathe
    const zDepth = baseDiameter * (0.12 + 0.88 * morph)
    const bobY = Math.sin(this.generateElapsed * 1.8) * 0.32 * morph

    if (this.keepScreenshotVisible) {
      if (this.photoVisual) {
        const photoObj = this.photoVisual.getSceneObject()
        photoObj.enabled = true
        const photoTr = photoObj.getTransform()
        photoTr.setLocalPosition(new vec3(0, bobY, 0.15))
        photoTr.setLocalScale(new vec3(this.currentPhotoDiameter * breathe, 1, this.currentPhotoDiameter * breathe))
      }
      if (this.orbVisual) {
        this.orbVisual.getSceneObject().enabled = false
      }
      this.setCardOpacity(1.0)
    } else {
      const flatAlpha = Math.max(0.0, 1.0 - morph)
      this.setCardOpacity(flatAlpha)
      if (flatAlpha <= 0.02) {
        if (this.photoVisual) this.photoVisual.getSceneObject().enabled = false
        if (this.cardBgVisual) this.cardBgVisual.getSceneObject().enabled = false
      }
    }

    if (this.deleteBtnVisual) {
      this.deleteBtnVisual.getSceneObject().enabled = false
    }

    if (!this.keepScreenshotVisible && this.orbVisual && this.orbMat) {
      const orbTr = this.orbVisual.getSceneObject().getTransform()
      orbTr.setLocalPosition(new vec3(0, bobY, 0.15))
      orbTr.setLocalScale(new vec3(baseDiameter, baseDiameter, zDepth))

      // baseColor = (morph, pulsePhase, speed, opacity)
      const orbOpacity = Math.min(1.0, morph * 1.35)
      const pulsePhase = (this.generateElapsed * 0.25) % 1.0
      this.orbMat.mainPass.baseColor = new vec4(morph, pulsePhase, 1.0, orbOpacity)
    }

    // 4. Update camera-facing minimalist dual-arc rim loader (no text overlay)
    const outlineAlpha = Math.max(0.0, Math.min(1.0, (morph - 0.12) / 0.88))
    this.updateOrbOutlineAndLabel(baseDiameter, outlineAlpha, 0.0, -1.0)
  }

  private updateOrbFlightAnimation(dt: number): void {
    this.orbFlightElapsed += dt
    const duration = Math.max(0.25, this.orbFlightDurationSec)
    const rawT = Math.min(1.0, this.orbFlightElapsed / duration)
    // Smooth cubic ease-in-out
    const ease = rawT < 0.5 ? 4.0 * rawT * rawT * rawT : 1.0 - Math.pow(-2.0 * rawT + 2.0, 3) * 0.5

    if (this.orbFlightTargetGetter) {
      this.orbFlightTargetPos = this.orbFlightTargetGetter()
    }

    if (this.previewRoot) {
      const pos = vec3.lerp(this.orbFlightStartPos, this.orbFlightTargetPos, ease)
      // Gentle upward arc during automatic flight
      const arcHeight = Math.sin(rawT * Math.PI) * 10.0
      pos.y += arcHeight
      this.previewRoot.getTransform().setWorldPosition(pos)
    }

    const scaleFactor = 1.0 - 0.62 * ease * ease
    const baseDiameter = Math.max(4.5, this.currentPhotoDiameter * 1.05 * scaleFactor)
    const fadeOut = rawT < 0.78 ? 1.0 : Math.max(0.0, 1.0 - (rawT - 0.78) / 0.22)

    if (this.keepScreenshotVisible && this.photoVisual) {
      const photoObj = this.photoVisual.getSceneObject()
      photoObj.enabled = true
      const photoTr = photoObj.getTransform()
      photoTr.setLocalPosition(new vec3(0, 0, 0.15))
      photoTr.setLocalScale(new vec3(baseDiameter, 1, baseDiameter))
      this.setCardOpacity(fadeOut)
      if (this.orbVisual) {
        this.orbVisual.getSceneObject().enabled = false
      }
    } else if (this.orbVisual && this.orbMat) {
      const orbTr = this.orbVisual.getSceneObject().getTransform()
      orbTr.setLocalPosition(new vec3(0, 0, 0.15))
      orbTr.setLocalScale(new vec3(baseDiameter, baseDiameter, baseDiameter))
      this.orbMat.mainPass.baseColor = new vec4(1.0, (this.generateElapsed * 0.4) % 1.0, 1.4, fadeOut)
    }

    const textFade = Math.max(0.0, 1.0 - rawT * 2.5)
    this.updateOrbOutlineAndLabel(baseDiameter, fadeOut, textFade, -2.0)

    if (rawT >= 1.0) {
      const cb = this.orbFlightOnArrived
      this.hidePreview()
      if (cb) {
        try {
          cb()
        } catch (e) {
          print("[PhotoCaptureController] Orb flight onArrived error: " + e)
        }
      }
    }
  }

  private updateOrbOutlineAndLabel(
    orbDiameter: number,
    outlineAlpha: number,
    textAlpha: number,
    outlineSpeedMode: number
  ): void {
    const anchorVisual = this.keepScreenshotVisible ? this.photoVisual : this.orbVisual
    if (!anchorVisual) {
      return
    }
    const orbWorldPos = anchorVisual.getSceneObject().getTransform().getWorldPosition()

    let faceRot = this.previewRoot
      ? this.previewRoot.getTransform().getWorldRotation()
      : quat.quatIdentity()
    let toCam = faceRot.multiplyVec3(vec3.forward()).normalize()

    if (this.camera) {
      const camTr = this.camera.getSceneObject().getTransform()
      const camPos = camTr.getWorldPosition()
      const camUp = camTr.up.normalize()
      const delta = camPos.sub(orbWorldPos)
      if (delta.length > 0.01) {
        toCam = delta.normalize()
        faceRot = quat.lookAt(toCam, camUp)
      }
    }

    const rootScale = this.previewRoot ? this.previewRoot.getTransform().getLocalScale().x : 1.0

    if (this.orbOutlineObj && this.orbOutlineMat) {
      if (this.keepScreenshotVisible) {
        this.orbOutlineObj.enabled = false
      } else {
        this.orbOutlineObj.enabled = outlineAlpha > 0.01
        // Hug the orb's own silhouette edge flush as a minimalist rim loader (no detached gap)
        const ringSize = orbDiameter * 1.05
        const ringPos = orbWorldPos.add(toCam.uniformScale(orbDiameter * 0.16 * rootScale))
        const tr = this.orbOutlineObj.getTransform()
        tr.setWorldPosition(ringPos)
        tr.setWorldRotation(faceRot)
        tr.setLocalScale(new vec3(ringSize, ringSize, 1.0))
        this.orbOutlineMat.mainPass.baseColor = new vec4(1.0, 0.0, outlineSpeedMode, outlineAlpha)
      }
    }

    if (this.orbTextObj) {
      this.orbTextObj.enabled = false
    }
  }

  private hideOrbOutlineAndLabel(): void {
    if (this.orbOutlineObj) {
      this.orbOutlineObj.enabled = false
    }
    if (this.orbTextObj) {
      this.orbTextObj.enabled = false
    }
  }

  private initOrbOutlineAndLabel(): void {
    if (!this.previewRoot) {
      return
    }

    if (this.orbOutlineMat) {
      const quadMesh = this.createCenteredXYQuadMesh()
      this.orbOutlineObj = global.scene.createSceneObject("OrbOutlineRing")
      this.orbOutlineObj.setParent(this.previewRoot)
      this.orbOutlineObj.enabled = false

      this.orbOutlineVisual = this.orbOutlineObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      this.orbOutlineVisual.mesh = quadMesh
      this.orbOutlineVisual.mainMaterial = this.orbOutlineMat
      this.orbOutlineVisual.setRenderOrder(16)
    }

    this.orbTextObj = global.scene.createSceneObject("OrbStatusText")
    this.orbTextObj.setParent(this.previewRoot)
    this.orbTextObj.enabled = false

    const txt = this.orbTextObj.createComponent("Component.Text") as Text
    txt.text = this.orbLabelText || "Go for next"
    txt.size = 64
    txt.preferredStyle = "Bold"
    txt.horizontalAlignment = HorizontalAlignment.Center
    txt.verticalAlignment = VerticalAlignment.Center
    txt.horizontalOverflow = HorizontalOverflow.Overflow
    txt.verticalOverflow = VerticalOverflow.Overflow
    txt.depthTest = false
    txt.setRenderOrder(18)
    if (txt.textFill) {
      txt.textFill.color = new vec4(0.97, 0.99, 1.0, 1.0)
    }
    if (txt.dropshadowSettings) {
      txt.dropshadowSettings.enabled = true
      txt.dropshadowSettings.offset = new vec2(0.0, -0.35)
      if (txt.dropshadowSettings.fill) {
        txt.dropshadowSettings.fill.color = new vec4(0.02, 0.06, 0.14, 0.72)
      }
    }
    this.orbStatusText = txt
  }

  private createCenteredXYQuadMesh(): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    // Unit quad in XY plane facing +Z (towards camera)
    const verts: number[] = [
      -0.5, -0.5, 0, 0, 0, 1, 0, 0,
      0.5, -0.5, 0, 0, 0, 1, 1, 0,
      0.5, 0.5, 0, 0, 0, 1, 1, 1,
      -0.5, 0.5, 0, 0, 0, 1, 0, 1
    ]
    const indices: number[] = [0, 1, 2, 0, 2, 3]

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  private beginShaderWarmup(): void {
    if (!this.previewRoot) {
      return
    }
    this.isWarmingUp = true
    this.warmupFramesLeft = 3

    this.positionWarmupInFrontOfCamera()
    this.previewRoot.enabled = true

    const warmupTex = this.fallbackCameraTexture || this.cameraTexture
    if (this.photoVisual) {
      this.photoVisual.getSceneObject().enabled = true
      if (this.circleMesh) {
        this.photoVisual.mesh = this.circleMesh
      }
    }
    if (this.photoMat) {
      if (warmupTex) {
        this.photoMat.mainPass.baseTex = warmupTex
      }
      this.photoMat.mainPass.baseColor = new vec4(1, 1, 1, 0.002)
    }
    if (this.cardBgVisual) {
      this.cardBgVisual.getSceneObject().enabled = true
    }
    if (this.cardBgMat) {
      this.cardBgMat.mainPass.baseColor = new vec4(1, 1, 1, 0.002)
    }
    if (this.flashVisual) {
      this.flashVisual.getSceneObject().enabled = true
      this.flashVisual.enabled = true
    }
    if (this.flashMat) {
      this.flashMat.mainPass.baseColor = new vec4(1, 1, 1, 0.002)
    }
    if (this.deleteBtnVisual) {
      this.deleteBtnVisual.getSceneObject().enabled = true
    }
    if (this.deleteBtnMat) {
      this.deleteBtnMat.mainPass.baseColor = new vec4(1, 1, 1, 0.002)
    }
    if (this.generateBtnVisual) {
      this.generateBtnVisual.getSceneObject().enabled = true
    }
    if (this.generateBtnMat) {
      this.generateBtnMat.mainPass.baseColor = new vec4(1, 1, 1, 0.002)
    }
    if (this.orbVisual) {
      this.orbVisual.getSceneObject().enabled = true
    }
    if (this.orbMat) {
      if (warmupTex) {
        this.orbMat.mainPass.baseTex = warmupTex
      }
      ;(this.orbMat.mainPass as any).cropRect = new vec4(0.0, 0.0, 1.0, 1.0)
      this.orbMat.mainPass.baseColor = new vec4(1.0, 0.5, 1.0, 0.002)
    }
    if (this.orbOutlineObj && this.orbOutlineMat) {
      this.orbOutlineObj.enabled = true
      this.orbOutlineMat.mainPass.baseColor = new vec4(1.0, 0.0, -1.0, 0.002)
    }
    if (this.orbTextObj && this.orbStatusText) {
      this.orbTextObj.enabled = true
      this.orbStatusText.textFill.color = new vec4(0.97, 0.99, 1.0, 0.002)
    }
    if (this.labelText) {
      this.labelText.textFill.color = new vec4(0.92, 0.96, 1.0, 0.002)
    }
  }

  private positionWarmupInFrontOfCamera(): void {
    if (!this.camera || !this.previewRoot) {
      return
    }
    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camForward = camTr.back.normalize()
    const camUp = camTr.up.normalize()
    const pos = camPos.add(camForward.uniformScale(55.0))
    const rot = quat.lookAt(camForward.uniformScale(-1.0), camUp)
    const rootTr = this.previewRoot.getTransform()
    rootTr.setWorldPosition(pos)
    rootTr.setWorldRotation(rot)
    rootTr.setLocalScale(new vec3(0.02, 0.02, 0.02))
  }

  private updateShaderWarmup(): void {
    this.positionWarmupInFrontOfCamera()
    this.warmupFramesLeft--
    if (this.warmupFramesLeft <= 0) {
      this.finishShaderWarmup()
    }
  }

  private finishShaderWarmup(): void {
    this.isWarmingUp = false
    this.warmupFramesLeft = 0
    if (this.orbVisual) {
      this.orbVisual.getSceneObject().enabled = false
    }
    this.hideOrbOutlineAndLabel()
    if (this.deleteBtnVisual) {
      this.deleteBtnVisual.getSceneObject().enabled = false
    }
    if (this.generateBtnVisual) {
      this.generateBtnVisual.getSceneObject().enabled = false
    }
    this.setFlashAlpha(0.0)
    if (this.previewRoot) {
      this.previewRoot.getTransform().setLocalScale(vec3.one())
      this.previewRoot.enabled = false
    }
    print("[PhotoCaptureController] Startup shader warmup complete")
  }

  private refreshActionButtonVisuals(opacity: number): void {
    const a = Math.max(0, Math.min(1, opacity))
    if (this.deleteBtnVisual && this.deleteBtnVisual.getSceneObject().enabled) {
      const isHover = this.hoveredAction === "delete"
      const s = this.currentBtnDiameter * (isHover ? 1.18 : 1.0)
      this.deleteBtnVisual.getSceneObject().getTransform().setLocalScale(new vec3(s, 1, s))
      if (this.deleteBtnMat) {
        const boost = isHover ? 1.0 : 0.88
        this.deleteBtnMat.mainPass.baseColor = new vec4(1.0, boost, boost, a)
      }
    }

    if (this.generateBtnVisual && this.generateBtnVisual.getSceneObject().enabled) {
      const isHover = this.hoveredAction === "generate"
      const s = this.currentBtnDiameter * (isHover ? 1.18 : 1.0)
      this.generateBtnVisual.getSceneObject().getTransform().setLocalScale(new vec3(s, 1, s))
      if (this.generateBtnMat) {
        const boost = isHover ? 1.0 : 0.9
        this.generateBtnMat.mainPass.baseColor = new vec4(boost, 1.0, 1.0, a)
      }
    }
  }

  private setFlashAlpha(alpha: number): void {
    const clamped = Math.max(0, Math.min(1, alpha))
    if (this.flashMat) {
      this.flashMat.mainPass.baseColor = new vec4(1, 1, 1, clamped)
    }
    if (this.flashVisual) {
      const visible = clamped > 0.01
      this.flashVisual.enabled = visible
      this.flashVisual.getSceneObject().enabled = visible
    }
  }

  private setCardOpacity(opacity: number): void {
    const a = Math.max(0, Math.min(1, opacity))
    if (this.photoMat) {
      this.photoMat.mainPass.baseColor = new vec4(1, 1, 1, a)
    }
    if (this.cardBgMat) {
      this.cardBgMat.mainPass.baseColor = new vec4(1, 1, 1, a)
    }
    if (this.labelText) {
      this.labelText.textFill.color = new vec4(0.92, 0.96, 1.0, a)
    }
  }
}
