import {Interactable, TargetingVisual} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {RETRO, RetroButtonVisual, RetroUI} from "./RetroUI"
import {IK} from "InteractionKit.lspkg/IK"
import TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import {PhotoCaptureController} from "./PhotoCaptureController"

enum StandPhase {
  FindSurface = 0,
  Emerging = 1,
  Active = 2,
  Dismissing = 3,
  Restoring = 5,
  Gone = 4
}

interface SlotVisual {
  root: SceneObject
  hexFrameVisual: RenderMeshVisual
  hexFrameMat: Material | null
  emptyCubeObj: SceneObject
  emptyCubeVisual: RenderMeshVisual
  emptyCubeMat: Material | null
  filledOrbObj: SceneObject
  filledOrbVisual: RenderMeshVisual
  filledOrbMat: Material | null
  photoDiscObj: SceneObject
  photoDiscVisual: RenderMeshVisual
  photoDiscMat: Material | null
  photoDiscBuilder: MeshBuilder
  deleteIconObj: SceneObject
  deleteIconVisual: RenderMeshVisual
  deleteIconMat: Material | null
  collider: ColliderComponent | null
  interactable: Interactable | null
  filled: boolean
  hasPhotoTexture: boolean
  hovered: boolean
  hoverAlpha: number
  fillAnimElapsed: number
  /** The generated 3D model shown in the slot once it arrives (replaces the photo) */
  modelObj?: SceneObject | null
  modelAnim?: number
  /** Intro demo model preview state (non-interactive, popped off sequentially after emergence) */
  isIntroDemo?: boolean
  demoPopElapsed?: number
  /** 12-segment CLASH Gold loading ring around the horizontal slot disc */
  loaderRoot: SceneObject
  loaderSegMats: Array<Material | null>
  isLoading: boolean
  loadingElapsed: number
  loadingProgress: number
  loadingDoneElapsed: number
  loadingFailed: boolean
}

@component
export class SurfaceStandController extends BaseScriptComponent {
  @input
  @hint("Main scene camera")
  camera!: Camera

  @input
  @hint("PhotoCaptureController whose generated orbs automatically fly into the 3 slots")
  photoCaptureController!: PhotoCaptureController

  @input
  @hint("Base SimplePBR material cloned for the 3D skeleton, pedestal, and slot cubes")
  pbrBaseMaterial!: Material

  @input
  @hint("Base Unlit material cloned for the surface circle, portal ring, and glowing slot highlights")
  unlitBaseMaterial!: Material

  @input
  @hint("Optional audio played when the stand platform and skeleton rise from the surface")
  standEmergeAudio!: AudioComponent

  @input
  @hint("Optional audio played when an orb lands in a slot")
  slotFillAudio!: AudioComponent

  @input
  @hint("Optional audio played when deleting an orb from a slot")
  slotDeleteAudio!: AudioComponent

  @input
  @hint("Don't build the procedural human skeleton (a creature rig stands on the pedestal instead)")
  hideSkeleton: boolean = false

  @input
  @hint("Duration in seconds of the non-linear stand emergence animation")
  emergeDurationSec: number = 1.35

  @input
  @hint("Seconds after an orb is created before it automatically flies into the next unfilled slot")
  orbAutoFlyDelaySec: number = 2.0

  @input
  @hint("Initial forward distance in cm from the user when the stand emerges")
  followDistanceCm: number = 120.0

  @input
  @hint("Initial horizontal side offset in cm so the stand is NOT directly in front of you (+ = right, - = left)")
  sideOffsetCm: number = 48.0

  @input
  @hint("Leash radius in cm (150 = 1.5m): inside this circle the stand stays completely still; walking beyond it pulls the stand along")
  leashRadiusCm: number = 150.0

  @input
  @hint("How smoothly the stand follows once you walk beyond the leash radius (Y stays strictly locked to ground)")
  followSpeed: number = 3.0

  @input
  @hint("Overall scale multiplier for the human skeleton stand and 3 slots")
  standScale: number = 0.82

  @input
  @hint("Seconds to hold steady on a detected flat surface before locking in automatically")
  surfaceConfirmHoldSec: number = 1.1

  @input
  @hint("In Lens Studio Desktop Preview (no WorldQuery depth), auto-confirm the flat surface after this many seconds (0 = wait for Space/Tap)")
  previewAutoConfirmSec: number = 2.4

  @input
  @hint("Show a small circle + directional cue on the FOV edge whenever the stand is outside your field of view")
  enableOffscreenIndicator: boolean = true

  @input
  @hint("How close to the FOV edge the indicator sits (0.5 - 0.92; 0.80 stays safely inside Spectacles rounded corners)")
  indicatorEdgeMargin: number = 0.8

  @input
  @hint("Distance in cm in front of the camera where the FOV edge indicator is rendered")
  indicatorDepthCm: number = 85.0

  @input
  @hint("Diameter in cm of the FOV edge indicator circle")
  indicatorSizeCm: number = 3.6

  @input
  @hint("Short message shown in front of the user if they try to take a screenshot when all slots are full")
  slotsFullMessage: string = "Slots full"

  @input
  @hint("How many seconds to display the 'Slots full' notice in front of the user")
  slotsFullNoticeDurationSec: number = 1.9

  @input
  @hint("Label displayed on the Fight button when all slots are ready")
  fightButtonLabel: string = "FIGHT"

  @input
  @hint("FIGHT button size multiplier")
  fightButtonScale: number = 1.6

  @input
  @hint("FIGHT button centre height above the stand's base (cm, before standScale)")
  fightButtonHeightCm: number = 29.0

  @input
  @hint("FIGHT button distance in front of the stand's centre, on your side (cm, before standScale; the pedestal's radius is 22)")
  fightButtonFrontCm: number = 41.0

  private phase: StandPhase = StandPhase.FindSurface
  private leftHand: TrackedHand | null = null
  private rightHand: TrackedHand | null = null
  private wasLeftPinching: boolean = false
  private wasRightPinching: boolean = false

  // WorldQuery surface detection
  private hitTestSession: HitTestSession | null = null
  private hasRealSurfaceHit: boolean = false
  private latestSurfacePos: vec3 = vec3.zero()
  private smoothedSurfacePos: vec3 = vec3.zero()
  private hasSmoothedSurfacePos: boolean = false
  private surfaceHoldElapsed: number = 0
  private findPhaseElapsed: number = 0
  private lastSteadyPos: vec3 = vec3.zero()

  // Ground Y lock & leash-radius follow state
  private groundY: number = 0
  private standX: number = 95
  private standZ: number = -240
  private standYawRad: number = 0

  // Emerge animation
  private emergeElapsed: number = 0
  private idleTime: number = 0

  // Surface finder visuals
  private finderRoot: SceneObject | null = null
  private finderCircleObj: SceneObject | null = null
  private finderCircleMat: Material | null = null

  // Downward gaze cue (3 cascading chevrons shown when looking straight ahead in FindSurface)
  private lookDownCueRoot: SceneObject | null = null
  private lookDownChevronObjs: SceneObject[] = []
  private lookDownChevronMats: Array<Material | null> = []
  private lookDownCueAlpha: number = 0
  private downChevronMesh: RenderMesh | null = null

  // Stand & skeleton visuals
  private standRoot: SceneObject | null = null
  private standContentRoot: SceneObject | null = null
  private userFacingPivot: SceneObject | null = null
  private portalRingObj: SceneObject | null = null
  private portalRingMat: Material | null = null
  private skeletonRigRoot: SceneObject | null = null
  private readonly skeletonScaleFactor: number = 0.8
  private skeletonChestLocalPos: vec3 = new vec3(0, 78, 0)
  private skeletonPulseElapsed: number = 99

  // 3 unfilled slots
  private slots: SlotVisual[] = []

  /** Called with (slot index, photo, crop) when a capture lands in a slot */
  public onSlotFilled: ((index: number, tex: Texture | null, crop: Rect) => void)[] = []
  /** Called with the slot index when a slot is emptied (deleted or reset) */
  public onSlotCleared: ((index: number) => void)[] = []
  /** Called when the stand begins emerging from a locked surface */
  public onStandEmerging: (() => void)[] = []
  /** Called when the stand has been placed on a surface and is up */
  public onStandReady: (() => void)[] = []
  /** Called when the stand is reset back to FindSurface */
  public onStandReset: (() => void)[] = []
  private dismissT = 0
  private dismissDone: (() => void) | null = null
  private fightReadyOverride: boolean | null = null
  private followLocked = false

  // Shared procedural meshes
  private unitBoxMesh: RenderMesh | null = null
  private unitSphereMesh: RenderMesh | null = null
  private unitCylinderMesh: RenderMesh | null = null
  private flatDiscMesh: RenderMesh | null = null
  private flatRingMesh: RenderMesh | null = null
  private hexPrismMesh: RenderMesh | null = null
  private pointerArrowMesh: RenderMesh | null = null
  private xyQuadMesh: RenderMesh | null = null
  private loaderSegMesh: RenderMesh | null = null
  private readonly slotDiscSegments: number = 48
  private readonly slotLoaderSegmentCount: number = 12
  private lastSlotDeleteTime: number = -10

  // Off-screen FOV edge indicator
  private offscreenIndicatorRoot: SceneObject | null = null
  private offscreenDotObj: SceneObject | null = null
  private offscreenDotMat: Material | null = null
  private offscreenRingObj: SceneObject | null = null
  private offscreenRingMat: Material | null = null
  private offscreenArrowPivot: SceneObject | null = null
  private offscreenArrowMat: Material | null = null
  private offscreenIndicatorAlpha: number = 0
  private smoothedIndicatorAngle: number = 0
  private hasIndicatorAngle: boolean = false

  // Orb auto-flight scheduling & guide line
  private orbFlyPending: boolean = false
  private orbFlyTimer: number = 0
  private orbReadySoundPlayed: boolean = false
  private readonly orbReadyLeadSec: number = 0.35
  private pendingOrbTexture: Texture | null = null
  private pendingOrbCropRect: Rect = Rect.create(-1, 1, -1, 1)
  private activeFlightTargetSlotIdx: number | null = null
  private orbGuideLineObj: SceneObject | null = null
  private orbGuideLineMat: Material | null = null
  private orbGuideRibbonBuilder: MeshBuilder | null = null
  private readonly orbGuideRibbonSegs: number = 16
  private orbGuideMotes: Array<{
    obj: SceneObject
    mat: Material | null
    phaseOffset: number
    swirlAngle: number
    swirlRadius: number
    sizeMul: number
    isWarm: boolean
  }> = []

  // Floating "Slots full" HUD notice shown in front of the user when capture is blocked
  private slotsFullNoticeRoot: SceneObject | null = null
  private slotsFullBgMat: Material | null = null
  private slotsFullRimMat: Material | null = null
  private slotsFullText: Text | null = null
  private slotsFullRetro: RetroButtonVisual | null = null
  private slotsFullRemainingSec: number = 0
  private slotsFullPopElapsed: number = 0
  private slotsFullPos: vec3 = vec3.zero()
  private hasSlotsFullPos: boolean = false
  private lastSlotsFullTriggerTime: number = -10

  // "FIGHT" button shown above the 3 slots when all slots are ready
  private fightBtnRoot: SceneObject | null = null
  private fightBtnBgMat: Material | null = null
  private fightBtnRimMat: Material | null = null
  private fightBtnText: Text | null = null
  private fightBtnRetro: RetroButtonVisual | null = null
  private fightBtnCollider: ColliderComponent | null = null
  private fightBtnInteractable: Interactable | null = null
  private fightBtnHovered: boolean = false
  private fightBtnHoverAlpha: number = 0
  private fightBtnVisibleAlpha: number = 0
  private fightBtnPressElapsed: number = 99
  private lastFightPressTime: number = -10
  private fightListeners: Array<() => void> = []

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("TapEvent").bind(() => this.onTap())
    this.createEvent("KeyPressEvent").bind((ev: KeyPressEvent) => this.onKeyPress(ev))
  }

  private onStart(): void {
    try {
      const handInputData = IK.HandInputData
      this.leftHand = handInputData.getHand("left")
      this.rightHand = handInputData.getHand("right")
    } catch (e) {
      print("[SurfaceStandController] HandInputData unavailable: " + e)
    }

    this.buildSharedMeshes()
    this.buildSurfaceFinderVisuals()
    this.buildLookDownCueVisuals()
    this.buildStandAndSkeletonVisuals()
    this.buildOrbGuideLine()
    this.buildOffscreenIndicator()
    this.buildSlotsFullNotice()
    this.initWorldQuery()

    if (this.photoCaptureController) {
      this.photoCaptureController.addGenerateListener((capturedTex: Texture | null, cropRect: Rect) => {
        this.onOrbGenerated(capturedTex, cropRect)
      })
      this.photoCaptureController.addCommitListener(() => this.commitPendingOrb())
      this.photoCaptureController.setSilentCaptureBlocker(
        "stand-phase",
        () => this.phase !== StandPhase.Active
      )
      this.photoCaptureController.setCaptureBlocker(
        () => this.areAllSlotsOccupied(),
        () => this.showSlotsFullNotice()
      )
    }

    this.enterFindSurfacePhase()
    print("[SurfaceStandController] Ready -> starting with 'find a flat surface'")
  }

  private isInEditorPreview(): boolean {
    try {
      return Boolean(global.deviceInfoSystem && global.deviceInfoSystem.isEditor())
    } catch (e) {
      return true
    }
  }

  private initWorldQuery(): void {
    try {
      const wqm = require("LensStudio:WorldQueryModule") as WorldQueryModule
      if (wqm) {
        const opts = HitTestSessionOptions.create()
        opts.filter = true
        this.hitTestSession = wqm.createHitTestSessionWithOptions(opts)
        this.hitTestSession.start()
        print("[SurfaceStandController] WorldQueryModule HitTestSession started")
      }
    } catch (e) {
      this.hitTestSession = null
      print("[SurfaceStandController] WorldQueryModule unavailable (using preview floor fallback): " + e)
    }
  }

  /** Lock or unlock horizontal leash-following (used to keep the stand stationary during the intro scene) */
  public setFollowLocked(locked: boolean): void {
    this.followLocked = locked
  }

  public isStandActive(): boolean {
    return this.phase === StandPhase.Emerging || this.phase === StandPhase.Active
  }

  public getGroundY(): number {
    return this.groundY
  }

  public getNextEmptySlotIndex(): number {
    for (let i = 0; i < this.slots.length; i++) {
      if (!this.slots[i].filled) {
        return i
      }
    }
    return -1
  }

  public getFilledSlotCount(): number {
    let count = 0
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].filled) {
        count++
      }
    }
    return count
  }

  public areAllSlotsOccupied(): boolean {
    if (this.slots.length === 0) {
      return false
    }
    const inFlightReserve =
      this.orbFlyPending || (this.activeFlightTargetSlotIdx !== null && this.activeFlightTargetSlotIdx >= 0) ? 1 : 0
    return this.getFilledSlotCount() + inFlightReserve >= this.slots.length
  }

  public areAllSlotsReady(): boolean {
    return this.slots.length > 0 && this.getFilledSlotCount() >= this.slots.length
  }

  public addFightListener(cb: () => void): void {
    this.fightListeners.push(cb)
  }

  /** Optional external gate (e.g. from GameFlow) to control when the stand's FIGHT button is ready */
  public setFightButtonReady(ready: boolean): void {
    this.fightReadyOverride = ready
  }

  private isFightButtonReady(): boolean {
    return this.fightReadyOverride !== null ? this.fightReadyOverride : this.areAllSlotsReady()
  }

  public getSlotWorldPosition(index: number): vec3 {
    if (index >= 0 && index < this.slots.length) {
      // Target the vertical photo hover position directly above the horizontal slot disc
      const hexDepth = 2.6 * this.standScale
      return this.slots[index].root
        .getTransform()
        .getWorldTransform()
        .multiplyPoint(new vec3(0, hexDepth * 0.5 + 10.0 * this.standScale, 0))
    }
    return this.getSkeletonChestWorldPosition()
  }

  public getSkeletonChestWorldPosition(): vec3 {
    if (this.skeletonRigRoot) {
      return this.skeletonRigRoot.getTransform().getWorldTransform().multiplyPoint(this.skeletonChestLocalPos)
    }
    return new vec3(this.standX, this.groundY + 75.0 * this.standScale, this.standZ)
  }

  public fillSlot(index: number, capturedTexture?: Texture | null, cropRect?: Rect): void {
    if (index < 0 || index >= this.slots.length) {
      return
    }
    const slot = this.slots[index]
    if (slot.isIntroDemo) {
      slot.isIntroDemo = false
      slot.demoPopElapsed = -1
      this.removeSlotModel(slot)
    }
    slot.filled = true
    slot.fillAnimElapsed = 0
    slot.hovered = false
    slot.hoverAlpha = 0
    slot.isLoading = true
    slot.loadingElapsed = 0
    slot.loadingProgress = 0
    slot.loadingDoneElapsed = 99
    slot.loadingFailed = false
    if (slot.loaderRoot) {
      slot.loaderRoot.enabled = true
    }

    slot.emptyCubeObj.enabled = false

    const effectiveCrop = cropRect || Rect.create(-1, 1, -1, 1)
    if (capturedTexture && slot.photoDiscMat) {
      // Ensure photoDiscMat uses the photo shader/material if it wasn't ready during build
      this.updateSlotPhotoDiscUVs(slot.photoDiscBuilder, effectiveCrop)
      slot.photoDiscMat.mainPass.baseTex = capturedTexture
      slot.photoDiscMat.mainPass.baseColor = new vec4(1.0, 1.0, 1.0, 1.0)
      slot.photoDiscObj.enabled = true
      slot.photoDiscObj.getTransform().setLocalScale(new vec3(0.2, 0.2, 1.0))
      slot.filledOrbObj.enabled = false
      slot.hasPhotoTexture = true
    } else {
      slot.photoDiscObj.enabled = false
      slot.filledOrbObj.enabled = true
      slot.filledOrbObj.getTransform().setLocalScale(new vec3(0.2, 0.2, 0.2))
      slot.hasPhotoTexture = false
    }

    if (slot.deleteIconObj) {
      slot.deleteIconObj.enabled = false
    }
    this.ensureSlotDeleteInteraction(index)
    if (slot.collider) {
      slot.collider.enabled = true
    }
    if (slot.interactable) {
      slot.interactable.enabled = true
    }

    if (slot.hexFrameMat) {
      slot.hexFrameMat.mainPass.baseColor = new vec4(0.18, 0.72, 1.0, 0.96)
    }
    if (slot.filledOrbMat) {
      slot.filledOrbMat.mainPass.baseColor = new vec4(0.65, 0.96, 1.0, 1.0)
    }

    if (this.slotFillAudio) {
      this.slotFillAudio.play(1)
    }

    print(
      "[SurfaceStandController] Slot " +
        (index + 1) +
        " / " +
        this.slots.length +
        " filled with " +
        (slot.hasPhotoTexture ? "screenshot" : "orb") +
        "! (" +
        this.getFilledSlotCount() +
        "/" +
        this.slots.length +
        ")"
    )
    const tex = capturedTexture || null
    const crop = cropRect || Rect.create(-1, 1, -1, 1)
    for (const cb of this.onSlotFilled) cb(index, tex, crop)
  }

  /** Show the slot's generated 3D model in place of its photo (a small spinning model inside the slot) */
  /** Hide slot i's photo disc (e.g. once its cut-out hologram takes over), keeping the slot filled */
  public hideSlotPhoto(index: number): void {
    const slot = this.slots[index]
    if (slot && slot.photoDiscObj) slot.photoDiscObj.enabled = false
  }

  public showSlotModel(index: number, mesh: RenderMesh, material: Material): void {
    if (index < 0 || index >= this.slots.length) return
    const slot = this.slots[index]
    if (!slot.filled) return
    this.removeSlotModel(slot)
    const o = global.scene.createSceneObject("SlotModel_" + index)
    o.setParent(slot.root)
    const holder = global.scene.createSceneObject("Mesh")
    holder.setParent(o)
    const v = holder.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    v.mesh = mesh
    v.mainMaterial = material
    // centre the mesh on the horizontal slot disc and fit it cleanly on top of the platform
    const hexDepth = 2.6 * this.standScale
    const ext = mesh.aabbMax.sub(mesh.aabbMin)
    const ctr = mesh.aabbMin.add(mesh.aabbMax).uniformScale(0.5)
    const k = (15.0 * this.standScale) / Math.max(ext.x, ext.y, ext.z, 1e-4)
    holder.getTransform().setLocalScale(vec3.one().uniformScale(k))
    holder.getTransform().setLocalPosition(ctr.uniformScale(-k))
    o.getTransform().setLocalPosition(new vec3(0, hexDepth * 0.5 + 1.4 * this.standScale + ext.y * k * 0.5, 0))
    o.getTransform().setLocalScale(vec3.zero())
    slot.modelObj = o
    slot.modelAnim = 0
    slot.isLoading = false
    slot.loadingProgress = 1.0
    slot.loadingDoneElapsed = 0
    slot.loadingFailed = false
    if (slot.loaderRoot) {
      slot.loaderRoot.enabled = false
    }
    slot.photoDiscObj.enabled = false
    slot.filledOrbObj.enabled = false
    if (this.slotFillAudio) this.slotFillAudio.play(1)
  }

  /** Show a temporary non-interactive demo 3D model in a slot during stand intro */
  public showIntroDemoSlot(index: number, mesh: RenderMesh, material: Material): void {
    if (index < 0 || index >= this.slots.length) return
    const slot = this.slots[index]
    if (slot.filled) return
    this.removeSlotModel(slot)
    const o = global.scene.createSceneObject("IntroDemoSlotModel_" + index)
    o.setParent(slot.root)
    const holder = global.scene.createSceneObject("Mesh")
    holder.setParent(o)
    const v = holder.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    v.mesh = mesh
    v.mainMaterial = material
    const hexDepth = 2.6 * this.standScale
    const ext = mesh.aabbMax.sub(mesh.aabbMin)
    const ctr = mesh.aabbMin.add(mesh.aabbMax).uniformScale(0.5)
    const k = (15.0 * this.standScale) / Math.max(ext.x, ext.y, ext.z, 1e-4)
    holder.getTransform().setLocalScale(vec3.one().uniformScale(k))
    holder.getTransform().setLocalPosition(ctr.uniformScale(-k))
    o.getTransform().setLocalPosition(new vec3(0, hexDepth * 0.5 + 1.4 * this.standScale + ext.y * k * 0.5, 0))
    o.getTransform().setLocalScale(vec3.one())
    slot.modelObj = o
    slot.modelAnim = 1.0
    slot.isIntroDemo = true
    slot.demoPopElapsed = -1
    slot.emptyCubeObj.enabled = false
    slot.photoDiscObj.enabled = false
    slot.filledOrbObj.enabled = false
    slot.deleteIconObj.enabled = false
    if (slot.loaderRoot) slot.loaderRoot.enabled = false
    if (slot.collider) slot.collider.enabled = false
    if (slot.interactable) slot.interactable.enabled = false
  }

  /** Pop an intro demo model out of its slot with a quick swell-and-snap animation */
  public popIntroDemoSlot(index: number): void {
    if (index < 0 || index >= this.slots.length) return
    const slot = this.slots[index]
    if (!slot.isIntroDemo || slot.filled) return
    slot.demoPopElapsed = 0
    if (this.slotDeleteAudio) {
      if (this.slotDeleteAudio.isPlaying()) {
        this.slotDeleteAudio.stop(false)
      }
      this.slotDeleteAudio.play(1)
    }
  }

  /** Immediately remove any remaining intro demo models from unfilled slots */
  public clearIntroDemoSlots(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]
      if (!slot.isIntroDemo) continue
      slot.isIntroDemo = false
      slot.demoPopElapsed = -1
      if (!slot.filled) {
        this.removeSlotModel(slot)
        slot.emptyCubeObj.enabled = true
      }
    }
  }

  /** Mark a filled slot as failed (e.g. 3D generation error) so its 12-segment ring warns in red */
  public setSlotError(index: number): void {
    if (index < 0 || index >= this.slots.length) return
    const slot = this.slots[index]
    if (!slot.filled) return
    slot.isLoading = false
    slot.loadingFailed = true
  }

  private removeSlotModel(slot: SlotVisual): void {
    if (slot.modelObj) slot.modelObj.destroy()
    slot.modelObj = null
  }

  public clearSlot(index: number): void {
    if (index < 0 || index >= this.slots.length) {
      return
    }
    const slot = this.slots[index]
    if (!slot.filled) {
      return
    }
    slot.filled = false
    slot.hasPhotoTexture = false
    slot.hovered = false
    slot.hoverAlpha = 0
    slot.fillAnimElapsed = 0
    slot.isLoading = false
    slot.loadingElapsed = 0
    slot.loadingProgress = 0
    slot.loadingDoneElapsed = 99
    slot.loadingFailed = false
    if (slot.loaderRoot) {
      slot.loaderRoot.enabled = false
    }

    slot.emptyCubeObj.enabled = true
    slot.filledOrbObj.enabled = false
    slot.photoDiscObj.enabled = false
    slot.deleteIconObj.enabled = false
    this.removeSlotModel(slot)
    if (slot.collider) {
      slot.collider.enabled = false
    }
    if (slot.interactable) {
      slot.interactable.enabled = false
    }
    if (slot.hexFrameMat) {
      slot.hexFrameMat.mainPass.baseColor = new vec4(0.22, 0.43, 0.71, 0.88)
    }
    if (slot.emptyCubeMat) {
      slot.emptyCubeMat.mainPass.baseColor = new vec4(0.05, 0.10, 0.19, 0.94)
    }
    if (this.slotDeleteAudio) {
      if (this.slotDeleteAudio.isPlaying()) {
        this.slotDeleteAudio.stop(false)
      }
      this.slotDeleteAudio.play(1)
    }
    print(
      "[SurfaceStandController] Slot " +
        (index + 1) +
        " deleted! (" +
        this.getFilledSlotCount() +
        "/" +
        this.slots.length +
        " filled)"
    )
    for (const cb of this.onSlotCleared) cb(index)
  }

  public resetSlots(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]
      if (slot.filled) for (const cb of this.onSlotCleared) cb(i)
      slot.filled = false
      slot.isIntroDemo = false
      slot.demoPopElapsed = -1
      slot.hasPhotoTexture = false
      slot.hovered = false
      slot.hoverAlpha = 0
      slot.fillAnimElapsed = 0
      slot.isLoading = false
      slot.loadingElapsed = 0
      slot.loadingProgress = 0
      slot.loadingDoneElapsed = 99
      slot.loadingFailed = false
      if (slot.loaderRoot) {
        slot.loaderRoot.enabled = false
      }
      slot.emptyCubeObj.enabled = true
      slot.filledOrbObj.enabled = false
      slot.photoDiscObj.enabled = false
      slot.deleteIconObj.enabled = false
      this.removeSlotModel(slot)
      if (slot.collider) {
        slot.collider.enabled = false
      }
      if (slot.interactable) {
        slot.interactable.enabled = false
      }
      if (slot.hexFrameMat) {
        slot.hexFrameMat.mainPass.baseColor = new vec4(0.22, 0.43, 0.71, 0.88)
      }
      if (slot.emptyCubeMat) {
        slot.emptyCubeMat.mainPass.baseColor = new vec4(0.05, 0.10, 0.19, 0.94)
      }
    }
  }

  public resetToFindSurface(): void {
    this.followLocked = false
    this.orbFlyPending = false
    this.orbFlyTimer = 0
    this.orbReadySoundPlayed = false
    this.activeFlightTargetSlotIdx = null
    this.hideOrbGuideLine()
    this.resetSlots()
    for (const cb of this.onStandReset) cb()
    this.enterFindSurfacePhase()
  }

  /** A new capture is starting: the photo still waiting to fly goes straight into the next empty slot */
  private commitPendingOrb(): void {
    if (!this.orbFlyPending) return
    this.orbFlyPending = false
    this.orbFlyTimer = 0
    this.orbReadySoundPlayed = false
    this.hideOrbGuideLine()
    const i = this.getNextEmptySlotIndex()
    if (i < 0) return
    print("[SurfaceStandController] New capture started -> previous screenshot straight into slot " + (i + 1))
    this.fillSlot(i, this.pendingOrbTexture, this.pendingOrbCropRect)
  }

  private onOrbGenerated(capturedTex: Texture | null, cropRect: Rect): void {
    this.pendingOrbTexture = capturedTex
    this.pendingOrbCropRect = cropRect
    this.orbFlyPending = true
    this.orbReadySoundPlayed = false
    this.orbFlyTimer = Math.max(0.2, this.orbAutoFlyDelaySec)
    print(
      "[SurfaceStandController] Screenshot ready -> will fly to stand slot in " +
        this.orbFlyTimer.toFixed(1) +
        "s"
    )
  }

  private onTap(): void {
    if (this.phase === StandPhase.FindSurface) {
      this.confirmSurfaceNow()
    }
  }

  private onKeyPress(ev: KeyPressEvent): void {
    if (ev.key === Keys.Space) {
      if (this.phase === StandPhase.FindSurface) {
        this.confirmSurfaceNow()
      }
    } else if (ev.key === Keys.R) {
      this.resetToFindSurface()
      print("[SurfaceStandController] Reset to 'find a flat surface'")
    }
  }

  private enterFindSurfacePhase(): void {
    this.phase = StandPhase.FindSurface
    this.hasRealSurfaceHit = false
    this.hasSmoothedSurfacePos = false
    this.surfaceHoldElapsed = 0
    this.findPhaseElapsed = 0

    if (this.finderRoot) {
      this.finderRoot.enabled = true
    }
    if (this.finderCircleObj) {
      const baseDiam = 56.0 * this.standScale
      this.finderCircleObj.getTransform().setLocalScale(new vec3(baseDiam, 1.0, baseDiam))
    }
    this.hideLookDownCue(true)
    if (this.standRoot) {
      this.standRoot.enabled = false
    }
    this.hideOffscreenIndicator(true)
    if (this.hitTestSession) {
      try {
        this.hitTestSession.start()
      } catch (e) {
        // Already started
      }
    }
  }

  private confirmSurfaceNow(): void {
    if (this.phase !== StandPhase.FindSurface) {
      return
    }

    const pos = this.hasSmoothedSurfacePos ? this.smoothedSurfacePos : this.computeFallbackSurfacePoint()
    this.groundY = pos.y
    this.standX = pos.x
    this.standZ = pos.z

    if (this.camera) {
      const camPos = this.camera.getSceneObject().getTransform().getWorldPosition()
      this.standYawRad = Math.atan2(camPos.x - this.standX, camPos.z - this.standZ)
    } else {
      this.standYawRad = 0
    }

    // Keep the flat surface circle visible at the exact locked spot while the platform rises out of it.
    if (this.finderRoot) {
      const fTr = this.finderRoot.getTransform()
      fTr.setWorldPosition(new vec3(this.standX, this.groundY, this.standZ))
      fTr.setWorldRotation(quat.fromEulerAngles(0, this.standYawRad, 0))
    }
    if (this.hitTestSession) {
      try {
        this.hitTestSession.stop()
      } catch (e) {
        // Ignore stop error
      }
    }

    this.phase = StandPhase.Emerging
    this.emergeElapsed = 0
    this.resetSlots()

    if (this.standRoot) {
      this.standRoot.enabled = true
      this.applyStandWorldTransform()
    }
    if (this.standContentRoot) {
      const tr = this.standContentRoot.getTransform()
      tr.setLocalPosition(vec3.zero())
      tr.setLocalScale(vec3.one())
    }
    for (const cb of this.onStandEmerging) cb()
    if (this.standContentRoot) {
      const tr = this.standContentRoot.getTransform()
      tr.setLocalPosition(vec3.zero())
      tr.setLocalScale(new vec3(0.35, 0.01, 0.35))
    }
    if (this.portalRingObj) {
      this.portalRingObj.enabled = true
      this.portalRingObj.getTransform().setLocalScale(new vec3(44.0, 1.0, 44.0))
    }
    if (this.standEmergeAudio) {
      if (this.standEmergeAudio.isPlaying()) {
        this.standEmergeAudio.stop(false)
      }
      this.standEmergeAudio.play(1)
    }

    print(
      "[SurfaceStandController] Flat surface locked at (" +
        this.standX.toFixed(1) +
        ", " +
        this.groundY.toFixed(1) +
        ", " +
        this.standZ.toFixed(1) +
        ") -> emerging stand directly from surface circle!"
    )
  }

  private onUpdate(): void {
    const dt = getDeltaTime()
    this.idleTime += dt

    if (!this.camera) {
      return
    }

    switch (this.phase) {
      case StandPhase.FindSurface:
        this.updateFindSurface(dt)
        this.updateLookDownCue(dt)
        this.hideOffscreenIndicator(false, dt)
        this.updateFightButton(dt)
        break
      case StandPhase.Emerging:
        this.applyStandWorldTransform()
        this.updateEmerging(dt)
        this.updateSlotAnimations(dt)
        this.updateFightButton(dt)
        this.hideLookDownCue(false, dt)
        this.updateOffscreenIndicator(dt)
        break
      case StandPhase.Dismissing:
        this.updateDismiss(dt)
        this.updateUserFacingPivot()
        this.updateFightButton(dt)
        this.hideOffscreenIndicator(false, dt)
        break
      case StandPhase.Gone:
        this.hideOffscreenIndicator(true)
        break
      case StandPhase.Restoring:
        this.updateRestore(dt)
        this.updateUserFacingPivot()
        break
      case StandPhase.Active:
        this.updateHorizontalFollow(dt)
        this.updateIdleAnimations(dt)
        this.updateSlotAnimations(dt)
        this.updateFightButton(dt)
        this.updateOrbAutoFlight(dt)
        this.hideLookDownCue(true)
        this.updateOffscreenIndicator(dt)
        break
    }

    this.updateSlotsFullNotice(dt)
  }

  /** Where things can stand on the pedestal (the stand's content root), once the stand is built */
  public getMountRoot(): SceneObject | null {
    return this.standContentRoot
  }

  /** Height of the pedestal's top surface above the stand's origin (cm, in the mount root's space) */
  public getPedestalTopY(): number {
    return 4.2 * this.standScale
  }

  /**
   * Animate the stand away: the slots shrink one after another, then the pedestal and portal shrink to
   * nothing. Move anything standing on the pedestal off it first. onDone runs when it's all gone.
   */
  public dismiss(onDone: () => void): void {
    if (this.phase === StandPhase.Dismissing || this.phase === StandPhase.Gone) return
    this.phase = StandPhase.Dismissing
    this.dismissT = 0
    this.dismissDone = onDone
    this.hideOrbGuideLine()
    if (this.fightBtnCollider) this.fightBtnCollider.enabled = false
    if (this.fightBtnInteractable) this.fightBtnInteractable.enabled = false
    for (const slot of this.slots) {
      if (slot.interactable) slot.interactable.enabled = false
      if (slot.collider) slot.collider.enabled = false
      slot.deleteIconObj.enabled = false
    }
    if (this.slotDeleteAudio) this.slotDeleteAudio.play(1)
  }

  private readonly slotShrinkSec = 0.22
  private readonly slotStaggerSec = 0.12
  private readonly baseShrinkSec = 0.45

  /** Bring the stand back after dismiss(): the same animation played backwards, slots keep what they had */
  public restore(onDone: () => void): void {
    if (this.phase !== StandPhase.Gone && this.phase !== StandPhase.Dismissing) return
    this.phase = StandPhase.Restoring
    this.dismissT = (this.slots.length - 1) * this.slotStaggerSec + this.slotShrinkSec + this.baseShrinkSec
    this.dismissDone = onDone
    if (this.standRoot) this.standRoot.enabled = true
    this.applyDismissPose(this.dismissT)
  }

  private updateRestore(dt: number): void {
    this.dismissT = Math.max(0, this.dismissT - dt * 1.3)
    this.applyDismissPose(this.dismissT)
    if (this.dismissT > 0) return
    for (const slot of this.slots) {
      slot.root.getTransform().setLocalScale(vec3.one())
      if (!slot.filled) continue
      if (slot.interactable) slot.interactable.enabled = true
      if (slot.collider) slot.collider.enabled = true
    }
    this.phase = StandPhase.Active
    const done = this.dismissDone
    this.dismissDone = null
    if (done) done()
  }

  private updateDismiss(dt: number): void {
    this.dismissT += dt
    const b = this.applyDismissPose(this.dismissT)
    if (b >= 1) {
      this.phase = StandPhase.Gone
      if (this.standRoot) this.standRoot.enabled = false
      const done = this.dismissDone
      this.dismissDone = null
      if (done) done()
    }
  }

  /** Scales for time t into the dismiss animation; returns how far the base has shrunk (0..1) */
  private applyDismissPose(t: number): number {
    // slots: quick pop up then down, one after another
    for (let i = 0; i < this.slots.length; i++) {
      const k = Math.max(0, Math.min(1, (t - i * this.slotStaggerSec) / this.slotShrinkSec))
      const s = k < 0.25 ? 1 + 0.15 * (k / 0.25) : 1.15 * (1 - (k - 0.25) / 0.75)
      this.slots[i].root.getTransform().setLocalScale(vec3.one().uniformScale(Math.max(0.0001, s)))
    }
    // then the pedestal and portal
    const baseStart = (this.slots.length - 1) * this.slotStaggerSec + this.slotShrinkSec
    const b = Math.max(0, Math.min(1, (t - baseStart) / this.baseShrinkSec))
    const e = 1 - b * b * b // ease in
    const sc = vec3.one().uniformScale(Math.max(0.0001, e))
    if (this.standContentRoot) this.standContentRoot.getTransform().setLocalScale(sc)
    if (this.portalRingObj) {
      const ps = 62.0 * this.standScale * Math.max(0.0001, e)
      this.portalRingObj.getTransform().setLocalScale(new vec3(ps, 1.0, ps))
    }
    return b
  }

  private updateFindSurface(dt: number): void {
    this.findPhaseElapsed += dt

    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camFwd = camTr.back.normalize() // Lens Studio camera looks down -Z

    // Cast a WorldQuery ray forward-downward to detect horizontal flat surfaces
    if (this.hitTestSession) {
      const flatFwd = new vec3(camFwd.x, 0, camFwd.z)
      const horizDir = flatFwd.lengthSquared > 0.0001 ? flatFwd.normalize() : new vec3(0, 0, -1)
      // Blend camera gaze with a slight downward bias so looking naturally forward still finds tables/floors
      const probeDir = camFwd.y < -0.15 ? camFwd : horizDir.add(new vec3(0, -0.45, 0)).normalize()
      const rayStart = camPos
      const rayEnd = camPos.add(probeDir.uniformScale(380.0))

      this.hitTestSession.hitTest(rayStart, rayEnd, (hit?: WorldQueryHitTestResult | null) => {
        if (hit && hit.normal && hit.normal.y >= 0.78) {
          this.hasRealSurfaceHit = true
          this.latestSurfacePos = hit.position
        }
      })
    }

    const targetPos = this.hasRealSurfaceHit ? this.latestSurfacePos : this.computeFallbackSurfacePoint()
    if (!this.hasSmoothedSurfacePos) {
      this.smoothedSurfacePos = targetPos
      this.lastSteadyPos = targetPos
      this.hasSmoothedSurfacePos = true
    } else {
      const alpha = Math.min(1.0, dt * 10.0)
      this.smoothedSurfacePos = vec3.lerp(this.smoothedSurfacePos, targetPos, alpha)
    }

    // Place the single circle flat on the detected surface
    if (this.finderRoot) {
      const fTr = this.finderRoot.getTransform()
      fTr.setWorldPosition(this.smoothedSurfacePos)
      const yaw = Math.atan2(camPos.x - this.smoothedSurfacePos.x, camPos.z - this.smoothedSurfacePos.z)
      fTr.setWorldRotation(quat.fromEulerAngles(0, yaw, 0))
    }

    // Lock-in progress tracking
    let lockProgress = 0
    if (this.hasRealSurfaceHit) {
      const drift = this.smoothedSurfacePos.distance(this.lastSteadyPos)
      if (drift < 12.0) {
        this.surfaceHoldElapsed += dt
      } else {
        this.surfaceHoldElapsed = Math.max(0, this.surfaceHoldElapsed - dt * 1.5)
        this.lastSteadyPos = this.smoothedSurfacePos
      }
      lockProgress = Math.min(1.0, this.surfaceHoldElapsed / Math.max(0.3, this.surfaceConfirmHoldSec))
      if (lockProgress >= 1.0) {
        this.confirmSurfaceNow()
        return
      }
    } else if (this.isInEditorPreview() && this.previewAutoConfirmSec > 0) {
      lockProgress = Math.min(1.0, this.findPhaseElapsed / this.previewAutoConfirmSec)
      if (this.findPhaseElapsed >= this.previewAutoConfirmSec) {
        this.confirmSurfaceNow()
        return
      }
    }

    // Gentle pulse and subtle opacity feedback on the surface finder hexagon
    const pulse = 1.0 + Math.sin(this.idleTime * 3.0) * 0.03
    if (this.finderCircleObj) {
      const diameter = 56.0 * this.standScale * pulse
      this.finderCircleObj.getTransform().setLocalScale(new vec3(diameter, 1.0, diameter))
    }
    if (this.finderCircleMat) {
      this.finderCircleMat.mainPass.baseColor = new vec4(0.96, 0.96, 0.94, 0.68 + 0.22 * lockProgress)
    }

    // Also allow instant pinch confirmation with either hand
    if (this.checkSinglePinchConfirm()) {
      this.confirmSurfaceNow()
    }
  }

  private checkSinglePinchConfirm(): boolean {
    const leftTracked = this.leftHand !== null && this.leftHand.isTracked()
    const rightTracked = this.rightHand !== null && this.rightHand.isTracked()
    const leftPinch = leftTracked && this.leftHand!.isPinching()
    const rightPinch = rightTracked && this.rightHand!.isPinching()

    const leftJust = leftPinch && !this.wasLeftPinching
    const rightJust = rightPinch && !this.wasRightPinching
    this.wasLeftPinching = leftPinch
    this.wasRightPinching = rightPinch

    // Only confirm on pinch if a real surface is hit (or we are in Preview)
    if ((leftJust || rightJust) && (this.hasRealSurfaceHit || this.isInEditorPreview())) {
      return true
    }
    return false
  }

  private computeFallbackSurfacePoint(): vec3 {
    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camFwd = camTr.back.normalize()
    const flatFwd = new vec3(camFwd.x, 0, camFwd.z)
    const dir = flatFwd.lengthSquared > 0.0001 ? flatFwd.normalize() : new vec3(0, 0, -1)

    // In Desktop Preview where Camera starts at y=0, place virtual flat floor slightly below eye level
    const fallbackFloorY = this.isInEditorPreview() ? camPos.y - 48.0 : camPos.y - 115.0
    const dist = Math.max(120.0, this.followDistanceCm * 0.75)
    return new vec3(camPos.x + dir.x * dist, fallbackFloorY, camPos.z + dir.z * dist)
  }

  /**
   * 3-meter leash follow: stays completely stationary while you approach or walk around it
   * inside leashRadiusCm; once you step beyond leashRadiusCm, smoothly pulls along on the ground (Y = groundY).
   */
  private updateHorizontalFollow(dt: number): void {
    if (this.followLocked) {
      this.applyStandWorldTransform()
      return
    }
    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()

    const dx = this.standX - camPos.x
    const dz = this.standZ - camPos.z
    const horizDist = Math.hypot(dx, dz)
    const maxRadius = Math.max(50.0, this.leashRadiusCm)

    if (horizDist > maxRadius) {
      const nx = dx / horizDist
      const nz = dz / horizDist
      const targetX = camPos.x + nx * maxRadius
      const targetZ = camPos.z + nz * maxRadius

      const alpha = 1.0 - Math.exp(-Math.max(0.5, this.followSpeed) * dt)
      this.standX = this.standX + (targetX - this.standX) * alpha
      this.standZ = this.standZ + (targetZ - this.standZ) * alpha

      const targetYaw = Math.atan2(camPos.x - this.standX, camPos.z - this.standZ)
      this.standYawRad = this.lerpAngleRad(this.standYawRad, targetYaw, Math.min(1.0, dt * 3.5))
    }

    this.applyStandWorldTransform()
  }

  private applyStandWorldTransform(): void {
    if (!this.standRoot) {
      return
    }
    const tr = this.standRoot.getTransform()
    // Ground level ALWAYS stays locked to this.groundY (your zero Y)
    tr.setWorldPosition(new vec3(this.standX, this.groundY, this.standZ))
    tr.setWorldRotation(quat.fromEulerAngles(0, this.standYawRad, 0))
    this.updateUserFacingPivot()
  }

  /**
   * Keep the slots above the creature and the FIGHT button on the user-facing side of the platform
   * always turned toward the camera, while the platform and creature themselves keep their fixed heading.
   */
  private updateUserFacingPivot(): void {
    if (!this.userFacingPivot || !this.camera) {
      return
    }
    const camPos = this.camera.getSceneObject().getTransform().getWorldPosition()
    const dx = camPos.x - this.standX
    const dz = camPos.z - this.standZ
    if (dx * dx + dz * dz < 1e-4) {
      return
    }
    const userYawRad = Math.atan2(dx, dz)
    this.userFacingPivot.getTransform().setLocalRotation(quat.fromEulerAngles(0, userYawRad - this.standYawRad, 0))
  }

  private updateEmerging(dt: number): void {
    this.emergeElapsed += dt
    const dur = Math.max(0.5, this.emergeDurationSec)
    const t = Math.min(1.0, this.emergeElapsed / dur)

    // Non-linear weighty multi-stage curves:
    // 1. Horizontal base expands first (smooth cubic ease-in-out over first 62%) so pedestal anchors itself
    const baseU = Math.min(1.0, t / 0.62)
    const baseEase =
      baseU < 0.5 ? 4.0 * baseU * baseU * baseU : 1.0 - Math.pow(-2.0 * baseU + 2.0, 3) * 0.5

    // 2. Vertical emergence uses a heavy quintic S-curve (slow deliberate start -> substantial surge -> cushioned settle)
    const riseU = Math.max(0.0, Math.min(1.0, (t - 0.07) / 0.85))
    const riseEase = riseU * riseU * riseU * (riseU * (riseU * 6.0 - 15.0) + 10.0)

    // 3. Subtle damped settle at the top so the platform feels weighty when locking into place
    let settleBoost = 0.0
    if (t > 0.82) {
      const sU = Math.min(1.0, (t - 0.82) / 0.18)
      settleBoost = Math.sin(sU * Math.PI) * (1.0 - sU) * 0.032
    }

    if (this.standContentRoot) {
      const sXZ = 0.35 + 0.65 * baseEase
      const sY = Math.max(0.01, 0.01 + 0.99 * riseEase + settleBoost)
      const tr = this.standContentRoot.getTransform()
      // Stay anchored strictly at y = 0 (the surface circle plane) so the platform rises directly out of the circle
      tr.setLocalPosition(vec3.zero())
      tr.setLocalScale(new vec3(sXZ, sY, sXZ))
    }

    // Keep the "find a flat surface" hexagon glowing as an open portal under the emerging pedestal,
    // then fade it out smoothly once the pedestal has fully emerged (t > 0.72)
    if (this.finderCircleObj) {
      const discDiam = 56.0 * this.standScale
      this.finderCircleObj.getTransform().setLocalScale(new vec3(discDiam, 1.0, discDiam))
    }
    if (this.finderCircleMat) {
      const fadeOut = t <= 0.72 ? 1.0 : Math.max(0.0, 1.0 - (t - 0.72) / 0.28)
      const circleAlpha = 0.88 * fadeOut
      this.finderCircleMat.mainPass.baseColor = new vec4(0.75, 0.94, 1.0, circleAlpha)
    }

    // Portal ring swells slightly during the main surge and settles around the pedestal
    if (this.portalRingObj && this.portalRingMat) {
      const targetRingDiam = 62.0 * this.standScale
      const surgeRing = Math.sin(riseEase * Math.PI) * 5.0 * this.standScale
      const ringDiam = 44.0 + (targetRingDiam - 44.0) * baseEase + surgeRing
      this.portalRingObj.getTransform().setLocalScale(new vec3(ringDiam, 1.0, ringDiam))
      const glow = 0.92 - 0.50 * riseEase + Math.sin(riseEase * Math.PI) * 0.12
      this.portalRingMat.mainPass.baseColor = new vec4(0.45, 0.88, 1.0, Math.max(0.0, Math.min(1.0, glow)))
    }

    if (t >= 1.0) {
      this.phase = StandPhase.Active
      for (const cb of this.onStandReady) cb()
      if (this.finderRoot) {
        this.finderRoot.enabled = false
      }
      if (this.standContentRoot) {
        const tr = this.standContentRoot.getTransform()
        tr.setLocalPosition(vec3.zero())
        tr.setLocalScale(vec3.one())
      }
      print("[SurfaceStandController] Stand emerged & active (following horizontally at groundY=" + this.groundY.toFixed(1) + ")")
    }
  }

  private updateIdleAnimations(dt: number): void {
    this.skeletonPulseElapsed += dt

    if (this.skeletonRigRoot) {
      // Gentle breathing bob while feet stay anchored near the pedestal
      const breathe = 1.0 + Math.sin(this.idleTime * 2.1) * 0.012
      const pulseBoost =
        this.skeletonPulseElapsed < 0.45
          ? 1.0 + Math.sin((this.skeletonPulseElapsed / 0.45) * Math.PI) * 0.08
          : 1.0
      const s = this.standScale * this.skeletonScaleFactor * pulseBoost
      this.skeletonRigRoot.getTransform().setLocalScale(new vec3(s, s * breathe, s))
    }

    if (this.portalRingMat) {
      const alpha = 0.36 + Math.sin(this.idleTime * 2.4) * 0.08
      this.portalRingMat.mainPass.baseColor = new vec4(0.42, 0.85, 1.0, alpha)
    }
  }

  private updateSlotAnimations(dt: number): void {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]
      if (!slot.filled) {
        if (slot.isIntroDemo && slot.modelObj) {
          const mt = slot.modelObj.getTransform()
          if (slot.demoPopElapsed !== undefined && slot.demoPopElapsed >= 0) {
            slot.demoPopElapsed += dt
            const popDur = 0.42
            const p = Math.min(1.0, slot.demoPopElapsed / popDur)
            if (p >= 1.0) {
              slot.isIntroDemo = false
              slot.demoPopElapsed = -1
              this.removeSlotModel(slot)
              slot.emptyCubeObj.enabled = true
            } else {
              const s =
                p < 0.35
                  ? 1.0 + 0.26 * (p / 0.35)
                  : Math.max(0.0001, 1.26 * (1.0 - Math.pow((p - 0.35) / 0.65, 2)))
              mt.setLocalScale(vec3.one().uniformScale(s))
              mt.setLocalRotation(quat.angleAxis(this.idleTime * 2.2 + i * 2.1, vec3.up()))
            }
          } else {
            const breathe = 1.0 + Math.sin(this.idleTime * 3.2 + i) * 0.03
            mt.setLocalScale(vec3.one().uniformScale(breathe))
            mt.setLocalRotation(quat.angleAxis(this.idleTime * 0.9 + i * 2.1, vec3.up()))
          }
        } else if (slot.emptyCubeMat) {
          // Subtle breathing on the dark recessed empty socket so it clearly looks ready to receive an item
          const pulse = 0.88 + Math.sin(this.idleTime * 2.2 + i * 0.9) * 0.06
          slot.emptyCubeMat.mainPass.baseColor = new vec4(0.05, 0.10, 0.19, pulse)
        }
      } else {
        slot.fillAnimElapsed += dt
        const popT = Math.min(1.0, slot.fillAnimElapsed / 0.38)
        const overshoot = popT < 1.0 ? 1.0 + Math.sin(popT * Math.PI) * 0.24 : 1.0
        const breathe = 1.0 + Math.sin(this.idleTime * 3.2 + i) * 0.03

        if (slot.modelObj) {
          // pop in, then turn slowly on top of the horizontal platform
          slot.modelAnim = (slot.modelAnim || 0) + dt
          const pt = Math.min(1.0, slot.modelAnim / 0.4)
          const pop = pt < 1.0 ? Math.sin(pt * Math.PI * 0.5) * (1.0 + Math.sin(pt * Math.PI) * 0.25) : 1.0
          const mt = slot.modelObj.getTransform()
          mt.setLocalScale(vec3.one().uniformScale(Math.max(0.0001, pop * breathe)))
          mt.setLocalRotation(quat.angleAxis(this.idleTime * 0.9 + i * 2.1, vec3.up()))
        } else if (slot.hasPhotoTexture) {
          const photoDiam = 15.6 * this.standScale * overshoot * breathe
          slot.photoDiscObj.getTransform().setLocalScale(new vec3(photoDiam, photoDiam, 1.0))
        } else {
          const orbSize = 11.2 * this.standScale * overshoot * breathe
          slot.filledOrbObj.getTransform().setLocalScale(new vec3(orbSize, orbSize, orbSize))
        }

        // Update 12-segment CLASH Gold loading ring around the horizontal slot disc
        if (slot.loaderRoot && slot.loaderRoot.enabled) {
          const segCount = slot.loaderSegMats.length
          if (slot.loadingFailed) {
            const errPulse = 0.52 + 0.36 * Math.sin(this.idleTime * 6.0)
            for (let k = 0; k < segCount; k++) {
              const sm = slot.loaderSegMats[k]
              if (sm) {
                sm.mainPass.baseColor = new vec4(1.0, 0.30, 0.26, errPulse)
              }
            }
          } else if (slot.isLoading) {
            slot.loadingElapsed += dt
            // Fast climb to ~50% in the first 2.2s, then slow asymptotic crawl toward 92% until GLB arrives
            if (slot.loadingElapsed <= 2.2) {
              const u = slot.loadingElapsed / 2.2
              slot.loadingProgress = 0.5 * (1.0 - (1.0 - u) * (1.0 - u))
            } else {
              slot.loadingProgress = 0.5 + 0.42 * (1.0 - Math.exp(-(slot.loadingElapsed - 2.2) / 14.0))
            }
            const litFloat = slot.loadingProgress * segCount
            const fullSegs = Math.floor(litFloat)
            const activePulse = 0.55 + 0.45 * Math.sin(this.idleTime * 7.5)
            for (let k = 0; k < segCount; k++) {
              const sm = slot.loaderSegMats[k]
              if (!sm) continue
              if (k < fullSegs) {
                // Completed segment: solid CLASH Gold (#F7B733)
                sm.mainPass.baseColor = new vec4(0.97, 0.72, 0.20, 0.95)
              } else if (k === fullSegs) {
                // Active leading segment: pulsing Highlight Gold (#FFE082)
                sm.mainPass.baseColor = new vec4(1.0, 0.88, 0.51, activePulse)
              } else {
                // Remaining track segment: subtle REALITY Blue
                sm.mainPass.baseColor = new vec4(0.22, 0.74, 0.97, 0.24)
              }
            }
          } else {
            // 3D model ready: hide the segmented loading ring around the slot
            slot.loaderRoot.enabled = false
          }
        }

        // Smooth hover feedback & delete icon pop-in when aiming hand at a filled slot
        const targetHover = slot.hovered ? 1.0 : 0.0
        const hoverSpeed = slot.hovered ? 16.0 : 12.0
        slot.hoverAlpha += (targetHover - slot.hoverAlpha) * (1.0 - Math.exp(-hoverSpeed * dt))
        if (slot.hoverAlpha < 0.01) {
          slot.hoverAlpha = 0
        }

        const showDel = slot.hoverAlpha > 0.01
        slot.deleteIconObj.enabled = showDel
        if (showDel) {
          const delBase = 9.4 * this.standScale
          const delScale = delBase * (0.72 + 0.34 * slot.hoverAlpha)
          slot.deleteIconObj.getTransform().setLocalScale(new vec3(delScale, delScale, 1.0))
          if (slot.deleteIconMat) {
            slot.deleteIconMat.mainPass.baseColor = new vec4(1.0, 1.0, 1.0, Math.min(1.0, slot.hoverAlpha))
          }
        }

        if (slot.hexFrameMat) {
          const h = slot.hoverAlpha
          slot.hexFrameMat.mainPass.baseColor = new vec4(
            0.18 + (0.95 - 0.18) * h,
            0.72 + (0.28 - 0.72) * h,
            1.0 + (0.30 - 1.0) * h,
            0.96
          )
        }

        if (slot.hasPhotoTexture && slot.photoDiscMat) {
          const loadPulse = slot.isLoading ? 0.84 + 0.10 * Math.sin(this.idleTime * 4.2 + i) : 1.0
          const tint = loadPulse * (1.0 - 0.32 * slot.hoverAlpha)
          slot.photoDiscMat.mainPass.baseColor = new vec4(tint, tint, tint, 1.0)
        }
      }
    }
  }

  private updateOrbAutoFlight(dt: number): void {
    if (!this.photoCaptureController) {
      this.hideOrbGuideLine()
      return
    }

    // Keep the guide line updated while orb is flying to its destination slot
    if (this.activeFlightTargetSlotIdx !== null) {
      if (!this.photoCaptureController.isOrbInFlight()) {
        this.activeFlightTargetSlotIdx = null
        this.hideOrbGuideLine()
      } else {
        const orbPos = this.photoCaptureController.getOrbWorldPosition()
        const targetPos =
          this.activeFlightTargetSlotIdx >= 0
            ? this.getSlotWorldPosition(this.activeFlightTargetSlotIdx)
            : this.getSkeletonChestWorldPosition()
        if (orbPos) {
          this.updateOrbGuideLine(orbPos, targetPos, 0.45, 0.85)
        } else {
          this.hideOrbGuideLine()
        }
      }
      return
    }

    if (!this.orbFlyPending) {
      this.hideOrbGuideLine()
      return
    }

    // If user deleted the orb before the 2s timer completed, cancel cleanly
    if (!this.photoCaptureController.isOrbActiveAndWaiting()) {
      this.orbFlyPending = false
      this.orbFlyTimer = 0
      this.orbReadySoundPlayed = false
      this.hideOrbGuideLine()
      return
    }

    const nextSlotIdx = this.getNextEmptySlotIndex()
    const previewTargetPos =
      nextSlotIdx !== -1 ? this.getSlotWorldPosition(nextSlotIdx) : this.getSkeletonChestWorldPosition()
    const orbPos = this.photoCaptureController.getOrbWorldPosition()
    if (orbPos) {
      const pulse = 0.55 + Math.sin(this.idleTime * 6.0) * 0.15
      this.updateOrbGuideLine(orbPos, previewTargetPos, 0.52, pulse)
    }

    this.orbFlyTimer -= dt
    if (!this.orbReadySoundPlayed && this.orbFlyTimer <= this.orbReadyLeadSec) {
      this.orbReadySoundPlayed = true
      this.photoCaptureController.playOrbReadySound()
    }
    if (this.orbFlyTimer > 0) {
      return
    }

    this.orbFlyPending = false
    // Always grab the freshest captured texture (in case onNewFrame refreshed after triggerGenerateAction)
    const capturedTex = this.photoCaptureController.getLastCapturedTexture() || this.pendingOrbTexture
    const capturedCrop = this.photoCaptureController.getLastCropRect() || this.pendingOrbCropRect

    if (nextSlotIdx !== -1) {
      this.activeFlightTargetSlotIdx = nextSlotIdx
      print("[SurfaceStandController] Launching screenshot -> Slot " + (nextSlotIdx + 1))
      this.photoCaptureController.launchOrbToTarget(
        () => this.getSlotWorldPosition(nextSlotIdx),
        () => {
          this.activeFlightTargetSlotIdx = null
          this.hideOrbGuideLine()
          this.fillSlot(nextSlotIdx, capturedTex, capturedCrop)
        }
      )
    } else {
      this.activeFlightTargetSlotIdx = -1
      print("[SurfaceStandController] All 3 slots filled -> launching orb to skeleton center")
      this.photoCaptureController.launchOrbToTarget(
        () => this.getSkeletonChestWorldPosition(),
        () => {
          this.activeFlightTargetSlotIdx = null
          this.hideOrbGuideLine()
          this.skeletonPulseElapsed = 0
          if (this.slotFillAudio) {
            this.slotFillAudio.play(1)
          }
        }
      )
    }
  }

  private buildOrbGuideLine(): void {
    const root = global.scene.createSceneObject("OrbTargetGuideLine")
    root.setParent(this.getSceneObject())
    root.enabled = false
    this.orbGuideLineObj = root

    // 1. Sleek tapered curved energy ribbon (single draw call, camera-facing billboard strip)
    const segs = this.orbGuideRibbonSegs
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16

    const initVerts: number[] = []
    for (let i = 0; i <= segs; i++) {
      const u = i / segs
      initVerts.push(0, 0, 0, 0, 1, 0, u, 0)
      initVerts.push(0, 0, 0, 0, 1, 0, u, 1)
    }
    const indices: number[] = []
    for (let i = 0; i < segs; i++) {
      const base = i * 2
      indices.push(base, base + 1, base + 2)
      indices.push(base + 1, base + 3, base + 2)
    }
    b.appendVerticesInterleaved(initVerts)
    b.appendIndices(indices)
    b.updateMesh()
    this.orbGuideRibbonBuilder = b

    const ribbonObj = global.scene.createSceneObject("OrbGuideRibbon")
    ribbonObj.setParent(root)
    const ribbonRmv = ribbonObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    ribbonRmv.mesh = b.getMesh()
    ribbonRmv.setRenderOrder(18)
    this.orbGuideLineMat = this.cloneAdditiveGuideMaterial(new vec4(0.42, 0.88, 1.0, 0.28))
    if (this.orbGuideLineMat) {
      ribbonRmv.mainMaterial = this.orbGuideLineMat
    }

    // 2. Lightweight pre-allocated flowing energy motes along the same curved arc
    this.orbGuideMotes = []
    const moteCount = 10
    for (let i = 0; i < moteCount; i++) {
      const moteObj = global.scene.createSceneObject("OrbGuideMote_" + i)
      moteObj.setParent(root)
      const rmv = moteObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      rmv.mesh = this.unitSphereMesh!
      rmv.setRenderOrder(19)
      const isWarm = i % 3 === 0
      const baseCol = isWarm ? new vec4(1.0, 0.92, 0.68, 0.85) : new vec4(0.55, 0.95, 1.0, 0.85)
      const mat = this.cloneAdditiveGuideMaterial(baseCol)
      if (mat) {
        rmv.mainMaterial = mat
      }
      this.orbGuideMotes.push({
        obj: moteObj,
        mat,
        phaseOffset: i / moteCount,
        swirlAngle: i * 2.39996, // golden angle distribution
        swirlRadius: 0.45 + (i % 3) * 0.25,
        sizeMul: 0.78 + ((i * 37) % 10) * 0.045,
        isWarm
      })
    }
  }

  private cloneAdditiveGuideMaterial(color: vec4): Material | null {
    const m = this.cloneUnlitMaterial(color)
    if (!m) {
      return null
    }
    try {
      m.mainPass.blendMode = BlendMode.Add
      m.mainPass.depthWrite = false
      m.mainPass.twoSided = true
    } catch (_e) {
      // Ignore if material doesn't expose optional pass flags
    }
    return m
  }

  private updateOrbGuideLine(startPos: vec3, endPos: vec3, thicknessCm: number, alpha: number): void {
    if (!this.orbGuideLineObj) {
      return
    }
    const delta = endPos.sub(startPos)
    const len = delta.length
    if (len < 3.0) {
      this.orbGuideLineObj.enabled = false
      return
    }

    const clampedAlpha = Math.max(0.0, Math.min(1.0, alpha))
    this.orbGuideLineObj.enabled = true
    // Keep container at world origin so ribbon vertices & motes work directly in world space
    const rootTr = this.orbGuideLineObj.getTransform()
    rootTr.setWorldPosition(vec3.zero())
    rootTr.setWorldRotation(quat.quatIdentity())
    rootTr.setLocalScale(vec3.one())

    // Gentle upward quadratic Bezier arc matching the screenshot's flight trajectory
    const arcHeight = Math.min(14.0, Math.max(3.5, len * 0.16))
    const ctrlPos = new vec3(
      (startPos.x + endPos.x) * 0.5,
      (startPos.y + endPos.y) * 0.5 + arcHeight,
      (startPos.z + endPos.z) * 0.5
    )

    const camPos = this.camera ? this.camera.getSceneObject().getTransform().getWorldPosition() : new vec3(0, 0, 100)

    // 1. Update tapered camera-facing curved ribbon in-place
    if (this.orbGuideRibbonBuilder) {
      const segs = this.orbGuideRibbonSegs
      const peakHalfW = Math.max(0.08, thicknessCm * 0.32)
      for (let i = 0; i <= segs; i++) {
        const t = i / segs
        const inv = 1.0 - t
        const px = inv * inv * startPos.x + 2.0 * inv * t * ctrlPos.x + t * t * endPos.x
        const py = inv * inv * startPos.y + 2.0 * inv * t * ctrlPos.y + t * t * endPos.y
        const pz = inv * inv * startPos.z + 2.0 * inv * t * ctrlPos.z + t * t * endPos.z

        // Quadratic Bezier derivative (tangent)
        const tx = 2.0 * inv * (ctrlPos.x - startPos.x) + 2.0 * t * (endPos.x - ctrlPos.x)
        const ty = 2.0 * inv * (ctrlPos.y - startPos.y) + 2.0 * t * (endPos.y - ctrlPos.y)
        const tz = 2.0 * inv * (ctrlPos.z - startPos.z) + 2.0 * t * (endPos.z - ctrlPos.z)
        const tan = new vec3(tx, ty, tz)
        const tanLen = tan.length
        const tanDir = tanLen > 0.0001 ? tan.uniformScale(1.0 / tanLen) : vec3.up()

        const toCam = new vec3(camPos.x - px, camPos.y - py, camPos.z - pz)
        let side = tanDir.cross(toCam)
        if (side.lengthSquared > 0.0001) {
          side = side.normalize()
        } else {
          side = vec3.right()
        }

        // Smooth taper to 0 at both ends so the thread blends gracefully into screenshot & slot
        const taper = Math.pow(Math.sin(t * Math.PI), 0.75)
        const halfW = peakHalfW * taper

        const lx = px - side.x * halfW
        const ly = py - side.y * halfW
        const lz = pz - side.z * halfW
        const rx = px + side.x * halfW
        const ry = py + side.y * halfW
        const rz = pz + side.z * halfW

        this.orbGuideRibbonBuilder.setVertexInterleaved(i * 2, [lx, ly, lz, 0, 1, 0, t, 0])
        this.orbGuideRibbonBuilder.setVertexInterleaved(i * 2 + 1, [rx, ry, rz, 0, 1, 0, t, 1])
      }
      this.orbGuideRibbonBuilder.updateMesh()
    }

    if (this.orbGuideLineMat) {
      const shimmer = 0.22 + 0.08 * Math.sin(this.idleTime * 5.2)
      this.orbGuideLineMat.mainPass.baseColor = new vec4(0.42, 0.88, 1.0, shimmer * clampedAlpha)
    }

    // 2. Stream lightweight luminous motes along the Bezier arc
    const flowSpeed = 0.78
    for (let i = 0; i < this.orbGuideMotes.length; i++) {
      const m = this.orbGuideMotes[i]
      const u = (m.phaseOffset + this.idleTime * flowSpeed) % 1.0
      const inv = 1.0 - u

      const px = inv * inv * startPos.x + 2.0 * inv * u * ctrlPos.x + u * u * endPos.x
      const py = inv * inv * startPos.y + 2.0 * inv * u * ctrlPos.y + u * u * endPos.y
      const pz = inv * inv * startPos.z + 2.0 * inv * u * ctrlPos.z + u * u * endPos.z

      const tx = 2.0 * inv * (ctrlPos.x - startPos.x) + 2.0 * u * (endPos.x - ctrlPos.x)
      const ty = 2.0 * inv * (ctrlPos.y - startPos.y) + 2.0 * u * (endPos.y - ctrlPos.y)
      const tz = 2.0 * inv * (ctrlPos.z - startPos.z) + 2.0 * u * (endPos.z - ctrlPos.z)
      const tan = new vec3(tx, ty, tz)
      const tanLen = tan.length
      const tanDir = tanLen > 0.0001 ? tan.uniformScale(1.0 / tanLen) : vec3.up()

      // Orthonormal basis perpendicular to tangent for subtle organic drift
      const refUp = Math.abs(tanDir.y) < 0.95 ? vec3.up() : vec3.right()
      const perpA = tanDir.cross(refUp).normalize()
      const perpB = tanDir.cross(perpA).normalize()

      const env = Math.sin(u * Math.PI)
      const ang = m.swirlAngle + u * 5.2 + this.idleTime * 2.4
      const swirlR = m.swirlRadius * env
      const ox = (perpA.x * Math.cos(ang) + perpB.x * Math.sin(ang)) * swirlR
      const oy = (perpA.y * Math.cos(ang) + perpB.y * Math.sin(ang)) * swirlR
      const oz = (perpA.z * Math.cos(ang) + perpB.z * Math.sin(ang)) * swirlR

      const moteW = (0.20 + 0.14 * env) * m.sizeMul
      const moteL = (0.65 + 0.75 * env) * m.sizeMul
      const moteTr = m.obj.getTransform()
      moteTr.setWorldPosition(new vec3(px + ox, py + oy, pz + oz))
      moteTr.setWorldRotation(quat.rotationFromTo(vec3.up(), tanDir))
      moteTr.setLocalScale(new vec3(moteW, moteL, moteW))

      if (m.mat) {
        const moteAlpha = Math.pow(env, 0.7) * 0.85 * clampedAlpha
        if (m.isWarm) {
          m.mat.mainPass.baseColor = new vec4(1.0, 0.90, 0.62, moteAlpha)
        } else {
          m.mat.mainPass.baseColor = new vec4(0.55, 0.95, 1.0, moteAlpha)
        }
      }
    }
  }

  private hideOrbGuideLine(): void {
    if (this.orbGuideLineObj && this.orbGuideLineObj.enabled) {
      this.orbGuideLineObj.enabled = false
    }
  }

  // ---------------------------------------------------------------------------
  // Off-Screen FOV Edge Indicator (helps locate the stand when out of view)
  // ---------------------------------------------------------------------------

  private buildOffscreenIndicator(): void {
    const root = global.scene.createSceneObject("StandOffscreenIndicator")
    root.setParent(this.getSceneObject())
    root.enabled = false
    this.offscreenIndicatorRoot = root

    const faceCamRot = quat.fromEulerAngles(Math.PI * 0.5, 0, 0)

    // Soft outer glowing ring
    const ringObj = global.scene.createSceneObject("OffscreenIndicatorRing")
    ringObj.setParent(root)
    ringObj.getTransform().setLocalRotation(faceCamRot)
    const ringVisual = ringObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    ringVisual.mesh = this.flatRingMesh!
    ringVisual.setRenderOrder(120)
    this.offscreenRingMat = this.cloneOverlayUnlitMaterial(new vec4(0.42, 0.88, 1.0, 0.0))
    if (this.offscreenRingMat) {
      ringVisual.mainMaterial = this.offscreenRingMat
    }
    this.offscreenRingObj = ringObj

    // Crisp inner circle dot
    const dotObj = global.scene.createSceneObject("OffscreenIndicatorDot")
    dotObj.setParent(root)
    dotObj.getTransform().setLocalPosition(new vec3(0, 0, 0.05))
    dotObj.getTransform().setLocalRotation(faceCamRot)
    const dotVisual = dotObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    dotVisual.mesh = this.flatDiscMesh!
    dotVisual.setRenderOrder(121)
    this.offscreenDotMat = this.cloneOverlayUnlitMaterial(new vec4(0.92, 0.98, 1.0, 0.0))
    if (this.offscreenDotMat) {
      dotVisual.mainMaterial = this.offscreenDotMat
    }
    this.offscreenDotObj = dotObj

    // Small directional chevron/triangle pointing outward toward the stand
    const arrowPivot = global.scene.createSceneObject("OffscreenIndicatorArrowPivot")
    arrowPivot.setParent(root)
    arrowPivot.getTransform().setLocalPosition(new vec3(0, 0, 0.06))
    this.offscreenArrowPivot = arrowPivot

    const arrowObj = global.scene.createSceneObject("OffscreenIndicatorArrow")
    arrowObj.setParent(arrowPivot)
    const arrowVisual = arrowObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    arrowVisual.mesh = this.pointerArrowMesh!
    arrowVisual.setRenderOrder(122)
    this.offscreenArrowMat = this.cloneOverlayUnlitMaterial(new vec4(0.55, 0.93, 1.0, 0.0))
    if (this.offscreenArrowMat) {
      arrowVisual.mainMaterial = this.offscreenArrowMat
    }
  }

  private cloneOverlayUnlitMaterial(color: vec4): Material | null {
    const m = this.cloneUnlitMaterial(color)
    if (!m) {
      return null
    }
    try {
      m.mainPass.depthTest = false
      m.mainPass.depthWrite = false
    } catch (e) {
      // Ignore if material pass doesn't expose depthTest/depthWrite
    }
    return m
  }

  private hideOffscreenIndicator(instant: boolean = true, dt: number = 0): void {
    if (!this.offscreenIndicatorRoot) {
      return
    }
    if (instant || dt <= 0) {
      this.offscreenIndicatorAlpha = 0
      this.hasIndicatorAngle = false
      this.offscreenIndicatorRoot.enabled = false
      return
    }
    const fadeAlpha = 1.0 - Math.exp(-10.0 * dt)
    this.offscreenIndicatorAlpha += (0 - this.offscreenIndicatorAlpha) * fadeAlpha
    if (this.offscreenIndicatorAlpha < 0.01) {
      this.offscreenIndicatorAlpha = 0
      this.offscreenIndicatorRoot.enabled = false
    } else {
      this.applyOffscreenIndicatorAlpha(this.offscreenIndicatorAlpha)
    }
  }

  private updateOffscreenIndicator(dt: number): void {
    if (!this.offscreenIndicatorRoot || !this.camera) {
      return
    }
    if (!this.enableOffscreenIndicator) {
      this.hideOffscreenIndicator(true)
      return
    }

    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camFwd = camTr.back.normalize() // Lens Studio camera looks down -Z
    const camRight = camTr.right.normalize()
    const camUp = camTr.up.normalize()

    // Visual center of the stand (roughly mid-height of the skeleton + slots)
    const targetWorldPos = new vec3(this.standX, this.groundY + 55.0 * this.standScale, this.standZ)
    const toTarget = targetWorldPos.sub(camPos)

    const localZ = toTarget.dot(camFwd)
    const localX = toTarget.dot(camRight)
    const localY = toTarget.dot(camUp)

    const vFov = this.camera.fov > 0.1 ? this.camera.fov : (60.0 * Math.PI) / 180.0
    const aspect = this.camera.aspect > 0.1 ? this.camera.aspect : 1.0
    const tanHalfV = Math.tan(vFov * 0.5)
    const tanHalfH = tanHalfV * aspect

    let isInFov = false
    if (localZ > 10.0) {
      const ndcX = localX / (localZ * tanHalfH)
      const ndcY = localY / (localZ * tanHalfV)
      // Slightly generous threshold so the indicator only appears once the stand leaves the viewport
      if (Math.abs(ndcX) <= 0.96 && Math.abs(ndcY) <= 0.96) {
        isInFov = true
      }
    }

    const targetAlpha = isInFov ? 0.0 : 1.0
    const fadeSpeed = isInFov ? 12.0 : 8.5
    this.offscreenIndicatorAlpha += (targetAlpha - this.offscreenIndicatorAlpha) * (1.0 - Math.exp(-fadeSpeed * dt))

    if (this.offscreenIndicatorAlpha < 0.01) {
      this.offscreenIndicatorAlpha = 0
      this.offscreenIndicatorRoot.enabled = false
      if (isInFov) {
        this.hasIndicatorAngle = false
      }
      return
    }

    // Direction in normalized screen space (works seamlessly even when target is behind camera)
    const dirX = localX / Math.max(0.0001, tanHalfH)
    const dirY = localY / Math.max(0.0001, tanHalfV)
    const dirLen = Math.hypot(dirX, dirY)

    let rawAngle = this.smoothedIndicatorAngle
    if (dirLen > 0.001) {
      rawAngle = Math.atan2(dirY, dirX)
    } else if (!this.hasIndicatorAngle) {
      rawAngle = 0
    }

    if (!this.hasIndicatorAngle) {
      this.smoothedIndicatorAngle = rawAngle
      this.hasIndicatorAngle = true
    } else {
      const angleAlpha = 1.0 - Math.exp(-18.0 * dt)
      this.smoothedIndicatorAngle = this.lerpAngleRad(this.smoothedIndicatorAngle, rawAngle, angleAlpha)
    }

    // Elliptical edge inside FOV so it hugs edges cleanly and never clips rounded Spectacles corners
    const margin = Math.max(0.45, Math.min(0.94, this.indicatorEdgeMargin))
    const edgeX = Math.cos(this.smoothedIndicatorAngle) * margin
    const edgeY = Math.sin(this.smoothedIndicatorAngle) * margin

    const depth = Math.max(30.0, this.indicatorDepthCm)
    const posX = edgeX * depth * tanHalfH
    const posY = edgeY * depth * tanHalfV

    const worldPos = camPos
      .add(camRight.uniformScale(posX))
      .add(camUp.uniformScale(posY))
      .add(camFwd.uniformScale(depth))

    this.offscreenIndicatorRoot.enabled = true
    const rootTr = this.offscreenIndicatorRoot.getTransform()
    rootTr.setWorldPosition(worldPos)
    // Camera world rotation has +X right, +Y up, +Z facing directly back toward the camera
    rootTr.setWorldRotation(camTr.getWorldRotation())

    // Scale & subtle breathing pulse
    const baseSize = Math.max(1.2, this.indicatorSizeCm)
    const popScale = 0.72 + 0.28 * this.offscreenIndicatorAlpha
    const pulse = 1.0 + Math.sin(this.idleTime * 4.2) * 0.1
    const dotDiam = baseSize * 0.56 * popScale
    const ringDiam = baseSize * 1.18 * pulse * popScale

    if (this.offscreenDotObj) {
      this.offscreenDotObj.getTransform().setLocalScale(new vec3(dotDiam, 1.0, dotDiam))
    }
    if (this.offscreenRingObj) {
      this.offscreenRingObj.getTransform().setLocalScale(new vec3(ringDiam, 1.0, ringDiam))
    }
    if (this.offscreenArrowPivot) {
      // Visual outward angle on screen (accounts for non-square aspect ratios)
      const visualAngle = Math.atan2(posY, posX)
      const pTr = this.offscreenArrowPivot.getTransform()
      pTr.setLocalRotation(quat.fromEulerAngles(0, 0, visualAngle))
      const arrowScale = baseSize * 0.92 * popScale
      pTr.setLocalScale(new vec3(arrowScale, arrowScale, 1.0))
    }

    this.applyOffscreenIndicatorAlpha(this.offscreenIndicatorAlpha)
  }

  private applyOffscreenIndicatorAlpha(alpha: number): void {
    const a = Math.max(0.0, Math.min(1.0, alpha))
    const ringPulseAlpha = 0.58 + Math.sin(this.idleTime * 4.2) * 0.16
    if (this.offscreenDotMat) {
      this.offscreenDotMat.mainPass.baseColor = new vec4(0.92, 0.98, 1.0, 0.92 * a)
    }
    if (this.offscreenRingMat) {
      this.offscreenRingMat.mainPass.baseColor = new vec4(0.42, 0.88, 1.0, ringPulseAlpha * a)
    }
    if (this.offscreenArrowMat) {
      this.offscreenArrowMat.mainPass.baseColor = new vec4(0.58, 0.94, 1.0, 0.95 * a)
    }
  }

  // ---------------------------------------------------------------------------
  // Visual Construction: Surface Finder (flat floor circle, no text)
  // ---------------------------------------------------------------------------

  private buildSurfaceFinderVisuals(): void {
    const root = global.scene.createSceneObject("SurfaceFinderRoot")
    root.setParent(this.getSceneObject())
    this.finderRoot = root

    // Flat hexagon matching the hexagonal platform base shape and footprint
    const baseDiam = 56.0 * this.standScale
    const circleObj = global.scene.createSceneObject("FlatSurfaceCircle")
    circleObj.setParent(root)
    circleObj.getTransform().setLocalPosition(new vec3(0, 0.3, 0))
    circleObj.getTransform().setLocalScale(new vec3(baseDiam, 1.0, baseDiam))
    const circleVisual = circleObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    circleVisual.mesh = this.createFlatDiscMesh(6)
    this.finderCircleMat = this.cloneUnlitMaterial(new vec4(0.96, 0.96, 0.94, 0.68))
    if (this.finderCircleMat) {
      circleVisual.mainMaterial = this.finderCircleMat
    }
    this.finderCircleObj = circleObj
  }

  // ---------------------------------------------------------------------------
  // Visual Construction & Update: Downward Gaze Cue (3 cascading chevrons)
  // ---------------------------------------------------------------------------

  private buildLookDownCueVisuals(): void {
    const root = global.scene.createSceneObject("LookDownChevronCueRoot")
    root.setParent(this.getSceneObject())
    root.enabled = false
    this.lookDownCueRoot = root
    this.lookDownChevronObjs = []
    this.lookDownChevronMats = []

    for (let i = 0; i < 3; i++) {
      const chevObj = global.scene.createSceneObject("LookDownChevron_" + i)
      chevObj.setParent(root)
      const visual = chevObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      visual.mesh = this.downChevronMesh!
      visual.setRenderOrder(125 + i)
      const mat = this.cloneOverlayUnlitMaterial(new vec4(0.58, 0.93, 1.0, 0.0))
      if (mat) {
        visual.mainMaterial = mat
      }
      this.lookDownChevronObjs.push(chevObj)
      this.lookDownChevronMats.push(mat)
    }
  }

  private hideLookDownCue(instant: boolean = true, dt: number = 0): void {
    if (!this.lookDownCueRoot) {
      return
    }
    if (instant || dt <= 0) {
      this.lookDownCueAlpha = 0
      this.lookDownCueRoot.enabled = false
      return
    }
    const fade = 1.0 - Math.exp(-10.0 * dt)
    this.lookDownCueAlpha += (0.0 - this.lookDownCueAlpha) * fade
    if (this.lookDownCueAlpha < 0.01) {
      this.lookDownCueAlpha = 0
      this.lookDownCueRoot.enabled = false
    } else {
      this.applyLookDownChevronColors()
    }
  }

  private updateLookDownCue(dt: number): void {
    if (!this.lookDownCueRoot || !this.camera) {
      return
    }

    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camFwd = camTr.back.normalize() // Lens Studio camera looks down -Z
    const camUp = camTr.up.normalize()

    // Show downward chevrons when user is looking roughly straight ahead (pitch above -15 deg)
    const lookDownThresholdY = -Math.sin((15.0 * Math.PI) / 180.0) // ~ -0.2588
    const isLookingStraight = camFwd.y > lookDownThresholdY

    const targetAlpha = isLookingStraight ? 1.0 : 0.0
    const fadeSpeed = isLookingStraight ? 7.5 : 11.0
    this.lookDownCueAlpha += (targetAlpha - this.lookDownCueAlpha) * (1.0 - Math.exp(-fadeSpeed * dt))

    if (this.lookDownCueAlpha < 0.01) {
      this.lookDownCueAlpha = 0
      this.lookDownCueRoot.enabled = false
      return
    }

    const vFov = this.camera.fov > 0.1 ? this.camera.fov : (60.0 * Math.PI) / 180.0
    const tanHalfV = Math.tan(vFov * 0.5)
    const depth = Math.max(30.0, this.indicatorDepthCm)
    // Sit cleanly in the lower-center of the FOV without clipping rounded Spectacles corners
    const posY = -0.34 * depth * tanHalfV

    const worldPos = camPos.add(camUp.uniformScale(posY)).add(camFwd.uniformScale(depth))

    this.lookDownCueRoot.enabled = true
    const rootTr = this.lookDownCueRoot.getTransform()
    rootTr.setWorldPosition(worldPos)
    rootTr.setWorldRotation(camTr.getWorldRotation())

    const baseWidth = Math.max(3.6, this.indicatorSizeCm * 1.35)
    const stepY = baseWidth * 0.56
    const bobY = Math.sin(this.idleTime * 2.6) * (baseWidth * 0.14)

    for (let i = 0; i < this.lookDownChevronObjs.length; i++) {
      const chevTr = this.lookDownChevronObjs[i].getTransform()
      const localY = (1 - i) * stepY + bobY
      const scale = baseWidth * (0.84 + i * 0.16)
      chevTr.setLocalPosition(new vec3(0, localY, 0))
      chevTr.setLocalScale(new vec3(scale, scale, 1.0))
    }

    this.applyLookDownChevronColors()
  }

  private applyLookDownChevronColors(): void {
    const a = Math.max(0.0, Math.min(1.0, this.lookDownCueAlpha))
    for (let i = 0; i < this.lookDownChevronMats.length; i++) {
      const mat = this.lookDownChevronMats[i]
      if (!mat) {
        continue
      }
      // Cascading downward wave across the 3 chevrons
      const wave = (((this.idleTime * 1.5 - i * 0.28) % 1.0) + 1.0) % 1.0
      const waveAlpha = 0.25 + 0.72 * Math.pow(Math.sin(wave * Math.PI), 1.4)
      mat.mainPass.baseColor = new vec4(0.58, 0.93, 1.0, waveAlpha * a)
    }
  }

  // ---------------------------------------------------------------------------
  // Visual Construction: Stand + Human Skeleton + 3 Unfilled Hexagon Slots
  // ---------------------------------------------------------------------------

  private buildStandAndSkeletonVisuals(): void {
    const root = global.scene.createSceneObject("StandWorldRoot")
    root.setParent(this.getSceneObject())
    root.enabled = false
    this.standRoot = root
    this.portalRingObj = null
    this.portalRingMat = null

    // Content container that rises smoothly out of the floor during Emerging
    const contentRoot = global.scene.createSceneObject("StandContentRoot")
    contentRoot.setParent(root)
    this.standContentRoot = contentRoot

    // Hexagonal pedestal base (Hex Pad, sits at y = 0..4 cm)
    const pedestalMat = this.clonePbrMaterial(new vec4(0.18, 0.24, 0.34, 1.0), 0.35, 0.45)
    const pedestalRimMat = this.cloneUnlitMaterial(new vec4(0.42, 0.85, 1.0, 0.82))
    const pedestalInnerWellMat = this.cloneUnlitMaterial(new vec4(0.06, 0.11, 0.20, 0.95))
    const pedestalInnerTrimMat = this.cloneUnlitMaterial(new vec4(0.42, 0.85, 1.0, 0.42))

    this.createMeshPart(
      contentRoot,
      "StandPedestalBase",
      this.createFlatHexCylinderMesh(6),
      pedestalMat,
      new vec3(0, 2.0 * this.standScale, 0),
      new vec3(56.0 * this.standScale, 4.0 * this.standScale, 56.0 * this.standScale)
    )
    this.createMeshPart(
      contentRoot,
      "StandPedestalInnerHex",
      this.createFlatDiscMesh(6),
      pedestalInnerWellMat,
      new vec3(0, 4.08 * this.standScale, 0),
      new vec3(41.5 * this.standScale, 1.0, 41.5 * this.standScale)
    )
    this.createMeshPart(
      contentRoot,
      "StandPedestalInnerTrim",
      this.createFlatRingMesh(6, 0.95, 1.0),
      pedestalInnerTrimMat,
      new vec3(0, 4.14 * this.standScale, 0),
      new vec3(42.0 * this.standScale, 1.0, 42.0 * this.standScale)
    )
    this.createMeshPart(
      contentRoot,
      "StandPedestalTopRing",
      this.createFlatRingMesh(6, 0.90, 1.0),
      pedestalRimMat,
      new vec3(0, 4.2 * this.standScale, 0),
      new vec3(54.2 * this.standScale, 1.0, 54.2 * this.standScale)
    )

    // Human Skeleton Rig (or just an empty anchor when a creature rig stands here instead)
    if (this.hideSkeleton) {
      const rig = global.scene.createSceneObject("CreatureAnchor")
      rig.setParent(contentRoot)
      rig.getTransform().setLocalPosition(new vec3(0, 4.0 * this.standScale, 0))
      this.skeletonRigRoot = rig
      this.skeletonChestLocalPos = new vec3(0, 45, 0) // creature mid-height (anchor is scaled ~0.66)
    } else {
      this.buildHumanSkeleton(contentRoot)
    }

    // User-facing pivot around the stand's vertical axis: turns the 3 slots and FIGHT button toward the user
    // while the pedestal and creature stay at their placed orientation.
    const userFacingPivot = global.scene.createSceneObject("StandUserFacingPivot")
    userFacingPivot.setParent(contentRoot)
    this.userFacingPivot = userFacingPivot

    // 3 Unfilled Hexagonal Slots arranged in a low front arc around the pedestal (always facing the user)
    this.buildThreeEmptySlots(userFacingPivot)

    // Interactive "FIGHT" button floating above the 3 front-arc slots (shown when all 3 slots are ready)
    this.buildFightButton(userFacingPivot)
  }

  private buildHumanSkeleton(parent: SceneObject): void {
    const rig = global.scene.createSceneObject("HumanSkeletonRig")
    rig.setParent(parent)
    rig.getTransform().setLocalPosition(new vec3(0, 4.0 * this.standScale, 0))
    const skelScale = this.standScale * this.skeletonScaleFactor
    rig.getTransform().setLocalScale(new vec3(skelScale, skelScale, skelScale))
    this.skeletonRigRoot = rig

    // Crisp ivory-bone PBR material + subtle cyan-silver joint accent + dark eye sockets
    const boneMat = this.clonePbrMaterial(new vec4(0.92, 0.93, 0.90, 1.0), 0.12, 0.55)
    const jointMat = this.clonePbrMaterial(new vec4(0.72, 0.86, 0.95, 1.0), 0.25, 0.35)
    const socketMat = this.cloneUnlitMaterial(new vec4(0.08, 0.12, 0.18, 0.95))

    // Feet & Ankles
    this.addJoint(rig, "Ankle_L", new vec3(-9, 3, 0), 3.2, jointMat)
    this.addJoint(rig, "Ankle_R", new vec3(9, 3, 0), 3.2, jointMat)
    this.createMeshPart(rig, "Foot_L", this.unitBoxMesh!, boneMat, new vec3(-9, 1.5, 3.5), new vec3(4.5, 2.5, 9.5))
    this.createMeshPart(rig, "Foot_R", this.unitBoxMesh!, boneMat, new vec3(9, 1.5, 3.5), new vec3(4.5, 2.5, 9.5))

    // Lower legs (Tibias) & Knees
    const kneeL = new vec3(-9, 27, 0.5)
    const kneeR = new vec3(9, 27, 0.5)
    this.addBone(rig, "Tibia_L", new vec3(-9, 3, 0), kneeL, 2.7, boneMat)
    this.addBone(rig, "Tibia_R", new vec3(9, 3, 0), kneeR, 2.7, boneMat)
    this.addJoint(rig, "Knee_L", kneeL, 3.8, jointMat)
    this.addJoint(rig, "Knee_R", kneeR, 3.8, jointMat)

    // Upper legs (Femurs) & Hips
    const hipL = new vec3(-8.5, 53, 0)
    const hipR = new vec3(8.5, 53, 0)
    this.addBone(rig, "Femur_L", kneeL, hipL, 3.2, boneMat)
    this.addBone(rig, "Femur_R", kneeR, hipR, 3.2, boneMat)
    this.addJoint(rig, "Hip_L", hipL, 4.0, jointMat)
    this.addJoint(rig, "Hip_R", hipR, 4.0, jointMat)

    // Pelvis
    this.createMeshPart(rig, "PelvisCenter", this.unitBoxMesh!, boneMat, new vec3(0, 55, 0), new vec3(19, 7.5, 8.5))
    this.addBone(rig, "PelvisBridge", hipL, hipR, 3.0, boneMat)

    // Segmented Spine (from pelvis to neck)
    const spineBottom = new vec3(0, 58, -1.0)
    const spineTop = new vec3(0, 91, -0.5)
    this.addBone(rig, "SpineColumn", spineBottom, spineTop, 3.2, boneMat)
    for (let v = 0; v < 5; v++) {
      const vy = 62 + v * 6.5
      this.addJoint(rig, "Vertebra_" + v, new vec3(0, vy, -1.0), 3.6, jointMat)
    }

    // Ribcage (4 clean horizontal rib hoops + central sternum)
    const ribHeights = [72, 76.5, 81, 85.5]
    const ribWidths = [16.5, 19.5, 20.5, 18.0]
    const ribDepths = [9.5, 11.0, 11.5, 9.5]
    for (let r = 0; r < ribHeights.length; r++) {
      const y = ribHeights[r]
      const w = ribWidths[r]
      const d = ribDepths[r]
      // Left and right rib arches
      this.createMeshPart(rig, "RibBar_F_" + r, this.unitBoxMesh!, boneMat, new vec3(0, y, d * 0.45), new vec3(w * 0.88, 1.8, 1.8))
      this.createMeshPart(rig, "RibBar_L_" + r, this.unitBoxMesh!, boneMat, new vec3(-w * 0.46, y, 0), new vec3(1.8, 1.8, d * 0.9))
      this.createMeshPart(rig, "RibBar_R_" + r, this.unitBoxMesh!, boneMat, new vec3(w * 0.46, y, 0), new vec3(1.8, 1.8, d * 0.9))
    }
    this.createMeshPart(rig, "Sternum", this.unitBoxMesh!, boneMat, new vec3(0, 79, 5.2), new vec3(3.4, 15.5, 1.8))

    // Clavicles & Shoulders
    const shoulderL = new vec3(-16.5, 88, 0)
    const shoulderR = new vec3(16.5, 88, 0)
    this.addBone(rig, "Clavicle_L", new vec3(-2, 88.5, 2.5), shoulderL, 2.2, boneMat)
    this.addBone(rig, "Clavicle_R", new vec3(2, 88.5, 2.5), shoulderR, 2.2, boneMat)
    this.addJoint(rig, "Shoulder_L", shoulderL, 4.2, jointMat)
    this.addJoint(rig, "Shoulder_R", shoulderR, 4.2, jointMat)

    // Arms (Humerus -> Elbow -> Forearm -> Hand)
    const elbowL = new vec3(-20.5, 69, 1.5)
    const elbowR = new vec3(20.5, 69, 1.5)
    const wristL = new vec3(-21.5, 51, 5.5)
    const wristR = new vec3(21.5, 51, 5.5)

    this.addBone(rig, "Humerus_L", shoulderL, elbowL, 2.6, boneMat)
    this.addBone(rig, "Humerus_R", shoulderR, elbowR, 2.6, boneMat)
    this.addJoint(rig, "Elbow_L", elbowL, 3.4, jointMat)
    this.addJoint(rig, "Elbow_R", elbowR, 3.4, jointMat)

    this.addBone(rig, "Forearm_L", elbowL, wristL, 2.2, boneMat)
    this.addBone(rig, "Forearm_R", elbowR, wristR, 2.2, boneMat)
    this.addJoint(rig, "Wrist_L", wristL, 2.8, jointMat)
    this.addJoint(rig, "Wrist_R", wristR, 2.8, jointMat)

    // Hands
    this.createMeshPart(rig, "Hand_L", this.unitBoxMesh!, boneMat, wristL.add(new vec3(0, -4.0, 1.5)), new vec3(3.2, 6.2, 2.2))
    this.createMeshPart(rig, "Hand_R", this.unitBoxMesh!, boneMat, wristR.add(new vec3(0, -4.0, 1.5)), new vec3(3.2, 6.2, 2.2))

    // Neck & Skull (Cranium + Jaw + Eye Sockets + Nose cavity)
    this.addBone(rig, "Neck", spineTop, new vec3(0, 97, 0), 2.8, boneMat)
    this.createMeshPart(rig, "SkullCranium", this.unitSphereMesh!, boneMat, new vec3(0, 105.5, 0), new vec3(13.8, 15.2, 15.0))
    this.createMeshPart(rig, "SkullJaw", this.unitBoxMesh!, boneMat, new vec3(0, 98.0, 3.2), new vec3(8.5, 5.2, 8.0))
    this.createMeshPart(rig, "EyeSocket_L", this.unitSphereMesh!, socketMat, new vec3(-3.0, 105.0, 6.8), new vec3(3.2, 3.0, 2.0))
    this.createMeshPart(rig, "EyeSocket_R", this.unitSphereMesh!, socketMat, new vec3(3.0, 105.0, 6.8), new vec3(3.2, 3.0, 2.0))
    this.createMeshPart(rig, "NoseSocket", this.unitBoxMesh!, socketMat, new vec3(0, 101.8, 7.2), new vec3(1.8, 2.5, 1.5))

    this.skeletonChestLocalPos = new vec3(0, 78, 0)
  }

  private buildThreeEmptySlots(parent: SceneObject): void {
    this.slots = []

    // Flush with the pedestal top (pedestal top is at y = 4.0 * standScale; hexDepth = 2.6 * standScale -> center y = 2.7)
    // Placed on an r ≈ 40.5 arc outside the 28-radius pedestal so discs never clip into the base
    const slotXs = [-28.5 * this.standScale, 0.0, 28.5 * this.standScale]
    const slotY = 2.7 * this.standScale
    const slotZs = [28.5 * this.standScale, 40.5 * this.standScale, 28.5 * this.standScale]
    const hexDiameter = 22.0 * this.standScale
    const hexDepth = 2.6 * this.standScale
    const emptyWellDiameter = 17.2 * this.standScale
    const loaderDiameter = 21.8 * this.standScale
    const horizontalRot = quat.fromEulerAngles(-Math.PI * 0.5, 0, 0)
    const verticalPhotoCenterY = hexDepth * 0.5 + 10.0 * this.standScale

    for (let i = 0; i < 3; i++) {
      const slotRoot = global.scene.createSceneObject("EmptySlot_" + i)
      slotRoot.setParent(parent)
      slotRoot.getTransform().setLocalPosition(new vec3(slotXs[i], slotY, slotZs[i]))

      // Strictly horizontal circular backing platform (XZ plane)
      const hexObj = global.scene.createSceneObject("SlotHexFrame_" + i)
      hexObj.setParent(slotRoot)
      hexObj.getTransform().setLocalRotation(horizontalRot)
      hexObj.getTransform().setLocalScale(new vec3(hexDiameter, hexDiameter, hexDepth))
      const hexVisual = hexObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      hexVisual.mesh = this.hexPrismMesh!
      const hexMat = this.clonePbrMaterial(new vec4(0.22, 0.43, 0.71, 0.88), 0.25, 0.45)
      if (hexMat) {
        hexVisual.mainMaterial = hexMat
      }

      // Dark recessed horizontal circular empty socket on top of the platform
      const cubeObj = global.scene.createSceneObject("SlotEmptyWell_" + i)
      cubeObj.setParent(slotRoot)
      cubeObj.getTransform().setLocalPosition(new vec3(0, hexDepth * 0.54, 0))
      cubeObj.getTransform().setLocalRotation(horizontalRot)
      cubeObj.getTransform().setLocalScale(new vec3(emptyWellDiameter, emptyWellDiameter, 1.0))
      const cubeVisual = cubeObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      cubeVisual.mesh = this.createXYCircleDiscBuilder(this.slotDiscSegments).getMesh()
      cubeVisual.setRenderOrder(12)
      const cubeMat = this.cloneUnlitMaterial(new vec4(0.05, 0.10, 0.19, 0.94))
      if (cubeMat) {
        cubeVisual.mainMaterial = cubeMat
      }

      // 12-segment CLASH Gold loading ring lying horizontally around the outer edge of the disc
      const loaderRoot = global.scene.createSceneObject("SlotLoaderRing_" + i)
      loaderRoot.setParent(slotRoot)
      loaderRoot.getTransform().setLocalPosition(new vec3(0, hexDepth * 0.56, 0))
      loaderRoot.getTransform().setLocalScale(new vec3(loaderDiameter, 1.0, loaderDiameter))
      loaderRoot.enabled = false
      const loaderSegMats: Array<Material | null> = []
      const segStep = (Math.PI * 2.0) / this.slotLoaderSegmentCount
      for (let k = 0; k < this.slotLoaderSegmentCount; k++) {
        const segObj = global.scene.createSceneObject("SlotLoaderSeg_" + i + "_" + k)
        segObj.setParent(loaderRoot)
        // Start at the front-center (+Z) and fill clockwise when viewed from above
        segObj.getTransform().setLocalRotation(quat.fromEulerAngles(0, Math.PI * 0.5 - k * segStep, 0))
        const segVisual = segObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
        segVisual.mesh = this.loaderSegMesh!
        segVisual.setRenderOrder(14)
        const segMat = this.cloneUnlitMaterial(new vec4(0.22, 0.74, 0.97, 0.24))
        if (segMat) {
          segVisual.mainMaterial = segMat
        }
        loaderSegMats.push(segMat)
      }

      // Glowing filled orb core (fallback when no screenshot texture is present)
      const orbObj = global.scene.createSceneObject("SlotFilledOrb_" + i)
      orbObj.setParent(slotRoot)
      orbObj.getTransform().setLocalPosition(new vec3(0, hexDepth * 0.5 + 7.5 * this.standScale, 0))
      orbObj.getTransform().setLocalScale(new vec3(11.2 * this.standScale, 11.2 * this.standScale, 11.2 * this.standScale))
      orbObj.enabled = false
      const orbVisual = orbObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      orbVisual.mesh = this.unitSphereMesh!
      const orbMat = this.cloneUnlitMaterial(new vec4(0.62, 0.95, 1.0, 1.0))
      if (orbMat) {
        orbVisual.mainMaterial = orbMat
      }

      // Vertical circular screenshot disc hovering above the horizontal platform (facing +Z toward player)
      const photoObj = global.scene.createSceneObject("SlotPhotoDisc_" + i)
      photoObj.setParent(slotRoot)
      photoObj.getTransform().setLocalPosition(new vec3(0, verticalPhotoCenterY, 0))
      photoObj.getTransform().setLocalScale(new vec3(15.6 * this.standScale, 15.6 * this.standScale, 1.0))
      photoObj.enabled = false
      const photoDiscBuilder = this.createXYCircleDiscBuilder(this.slotDiscSegments)
      const photoVisual = photoObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      photoVisual.mesh = photoDiscBuilder.getMesh()
      photoVisual.setRenderOrder(15)
      const photoMatBase =
        (this.photoCaptureController && this.photoCaptureController.getPhotoMaterial()) || this.unlitBaseMaterial
      const photoMat = photoMatBase ? photoMatBase.clone() : null
      if (photoMat) {
        photoMat.mainPass.baseColor = new vec4(1.0, 1.0, 1.0, 1.0)
        try {
          photoMat.mainPass.blendMode = BlendMode.Normal
          photoMat.mainPass.twoSided = true
        } catch (_e) {
          // Ignore if material doesn't expose blendMode/twoSided
        }
        photoVisual.mainMaterial = photoMat
      }

      // Delete icon shown vertically in front of the photo/model when aiming hand at a filled slot
      const delObj = global.scene.createSceneObject("SlotDeleteIcon_" + i)
      delObj.setParent(slotRoot)
      delObj.getTransform().setLocalPosition(new vec3(0, verticalPhotoCenterY, 4.5 * this.standScale))
      delObj.getTransform().setLocalScale(new vec3(9.4 * this.standScale, 9.4 * this.standScale, 1.0))
      delObj.enabled = false
      const delVisual = delObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      delVisual.mesh = this.xyQuadMesh!
      delVisual.setRenderOrder(25)
      const delMatBase =
        (this.photoCaptureController && this.photoCaptureController.getDeleteButtonMaterial()) || this.unlitBaseMaterial
      const delMat = delMatBase ? delMatBase.clone() : null
      if (delMat) {
        delMat.mainPass.baseColor = new vec4(1.0, 1.0, 1.0, 0.0)
        try {
          delMat.mainPass.blendMode = BlendMode.Normal
          delMat.mainPass.twoSided = true
        } catch (_e) {
          // Ignore
        }
        delVisual.mainMaterial = delMat
      }

      this.slots.push({
        root: slotRoot,
        hexFrameVisual: hexVisual,
        hexFrameMat: hexMat,
        emptyCubeObj: cubeObj,
        emptyCubeVisual: cubeVisual,
        emptyCubeMat: cubeMat,
        filledOrbObj: orbObj,
        filledOrbVisual: orbVisual,
        filledOrbMat: orbMat,
        photoDiscObj: photoObj,
        photoDiscVisual: photoVisual,
        photoDiscMat: photoMat,
        photoDiscBuilder: photoDiscBuilder,
        deleteIconObj: delObj,
        deleteIconVisual: delVisual,
        deleteIconMat: delMat,
        collider: null,
        interactable: null,
        filled: false,
        hasPhotoTexture: false,
        hovered: false,
        hoverAlpha: 0,
        fillAnimElapsed: 0,
        loaderRoot: loaderRoot,
        loaderSegMats: loaderSegMats,
        isLoading: false,
        loadingElapsed: 0,
        loadingProgress: 0,
        loadingDoneElapsed: 99,
        loadingFailed: false
      })
    }
  }

  private ensureSlotDeleteInteraction(slotIdx: number): void {
    const slot = this.slots[slotIdx]
    if (!slot || (slot.collider && slot.interactable)) {
      return
    }
    const hexDiameter = 22.0 * this.standScale
    const hexDepth = 2.6 * this.standScale

    const slotCollider = slot.root.createComponent("Physics.ColliderComponent") as ColliderComponent
    const boxShape = Shape.createBoxShape()
    // Generous volume covering both the horizontal disc and the vertical photo/3D model hovering above it
    boxShape.size = new vec3(hexDiameter * 1.15, hexDiameter * 1.45, hexDiameter * 1.15)
    slotCollider.fitVisual = false
    slotCollider.intangible = true
    slotCollider.shape = boxShape
    slot.collider = slotCollider

    const slotInteractable = slot.root.createComponent(Interactable.getTypeName()) as Interactable
    slotInteractable.targetingMode = 7 // Direct (1) + Indirect hand ray (2) + Poke (4)
    slotInteractable.targetingVisual = TargetingVisual.Cursor
    slotInteractable.enablePokeDirectionality = false
    slotInteractable.allowMultipleInteractors = true
    slotInteractable.ignoreInteractionPlane = true

    slotInteractable.onHoverEnter.add(() => {
      if (this.slots[slotIdx] && this.slots[slotIdx].filled) {
        this.slots[slotIdx].hovered = true
      }
    })
    slotInteractable.onHoverExit.add(() => {
      if (this.slots[slotIdx]) {
        this.slots[slotIdx].hovered = false
      }
    })
    slotInteractable.onTriggerStart.add(() => {
      const now = getTime()
      if (now - this.lastSlotDeleteTime < 0.35) {
        return
      }
      if (this.slots[slotIdx] && this.slots[slotIdx].filled) {
        this.lastSlotDeleteTime = now
        this.clearSlot(slotIdx)
      }
    })
    slot.interactable = slotInteractable
  }

  private addJoint(parent: SceneObject, name: string, pos: vec3, diameter: number, mat: Material | null): SceneObject {
    return this.createMeshPart(parent, name, this.unitSphereMesh!, mat, pos, new vec3(diameter, diameter, diameter))
  }

  private addBone(
    parent: SceneObject,
    name: string,
    startPos: vec3,
    endPos: vec3,
    diameter: number,
    mat: Material | null
  ): SceneObject {
    const delta = endPos.sub(startPos)
    const length = Math.max(0.5, delta.length)
    const mid = startPos.add(endPos).uniformScale(0.5)
    const obj = this.createMeshPart(parent, name, this.unitCylinderMesh!, mat, mid, new vec3(diameter, length, diameter))
    const dir = delta.uniformScale(1.0 / length)
    obj.getTransform().setLocalRotation(quat.rotationFromTo(vec3.up(), dir))
    return obj
  }

  private createMeshPart(
    parent: SceneObject,
    name: string,
    mesh: RenderMesh,
    mat: Material | null,
    localPos: vec3,
    localScale: vec3
  ): SceneObject {
    const obj = global.scene.createSceneObject(name)
    obj.setParent(parent)
    const tr = obj.getTransform()
    tr.setLocalPosition(localPos)
    tr.setLocalScale(localScale)
    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = mesh
    if (mat) {
      rmv.mainMaterial = mat
    }
    return obj
  }

  private clonePbrMaterial(color: vec4, metallic: number, roughness: number): Material | null {
    const base = this.pbrBaseMaterial || this.unlitBaseMaterial
    if (!base) {
      return null
    }
    const m = base.clone()
    m.mainPass.baseColor = color
    try {
      ;(m.mainPass as any).metallic = metallic
      ;(m.mainPass as any).roughness = roughness
    } catch (e) {
      // Unlit fallback doesn't have metallic/roughness
    }
    return m
  }

  private cloneUnlitMaterial(color: vec4): Material | null {
    const base = this.unlitBaseMaterial || this.pbrBaseMaterial
    if (!base) {
      return null
    }
    const m = base.clone()
    m.mainPass.baseColor = color
    try {
      m.mainPass.blendMode = BlendMode.Normal
      m.mainPass.twoSided = true
    } catch (e) {
      // Ignore if material doesn't expose blendMode/twoSided
    }
    return m
  }

  private lerpAngleRad(a: number, b: number, t: number): number {
    let diff = (b - a) % (Math.PI * 2.0)
    if (diff > Math.PI) diff -= Math.PI * 2.0
    if (diff < -Math.PI) diff += Math.PI * 2.0
    return a + diff * t
  }

  // ---------------------------------------------------------------------------
  // Procedural Mesh Builders (Self-contained, lightweight, zero external deps)
  // ---------------------------------------------------------------------------

  private buildSharedMeshes(): void {
    this.unitBoxMesh = this.createUnitBoxMesh()
    this.unitSphereMesh = this.createUnitSphereMesh(18, 12)
    this.unitCylinderMesh = this.createUnitCylinderMesh(14)
    this.flatDiscMesh = this.createFlatDiscMesh(64)
    this.flatRingMesh = this.createFlatRingMesh(64, 0.84, 1.0)
    this.hexPrismMesh = this.createHexPrismMesh()
    this.pointerArrowMesh = this.createPointerArrowMesh()
    this.downChevronMesh = this.createDownChevronMesh()
    this.xyQuadMesh = this.createCenteredXYQuadMesh()
    const segSpan = (Math.PI * 2.0) / this.slotLoaderSegmentCount - 0.14
    // Match the exact rim band of the empty slot (17.2 / 21.8 ≈ 0.789)
    this.loaderSegMesh = this.createFlatArcSegmentMesh(6, 17.2 / 21.8, 1.0, -segSpan * 0.5, segSpan * 0.5)
  }

  private createCenteredXYQuadMesh(): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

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

  private createXYCircleDiscBuilder(segments: number): MeshBuilder {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = [0, 0, 0, 0, 0, 1, 0.5, 0.5]
    const indices: number[] = []
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2.0
      const x = 0.5 * Math.cos(a)
      const y = 0.5 * Math.sin(a)
      verts.push(x, y, 0, 0, 0, 1, 0.5 + x, 0.5 + y)
      const next = (i + 1) % segments
      indices.push(0, 1 + i, 1 + next)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder
  }

  private updateSlotPhotoDiscUVs(builder: MeshBuilder, cropRect: Rect): void {
    const uMin = Math.max(0.0, Math.min(1.0, (cropRect.left + 1.0) * 0.5))
    const uMax = Math.max(0.0, Math.min(1.0, (cropRect.right + 1.0) * 0.5))
    const vMin = Math.max(0.0, Math.min(1.0, (cropRect.bottom + 1.0) * 0.5))
    const vMax = Math.max(0.0, Math.min(1.0, (cropRect.top + 1.0) * 0.5))

    const uCenter = (uMin + uMax) * 0.5
    const vCenter = (vMin + vMax) * 0.5
    builder.setVertexInterleaved(0, [0, 0, 0, 0, 0, 1, uCenter, vCenter])

    for (let i = 0; i < this.slotDiscSegments; i++) {
      const a = (i / this.slotDiscSegments) * Math.PI * 2.0
      const x = 0.5 * Math.cos(a)
      const y = 0.5 * Math.sin(a)
      const nu = 0.5 + x
      const nv = 0.5 + y
      const u = uMin + nu * (uMax - uMin)
      const v = vMin + nv * (vMax - vMin)
      builder.setVertexInterleaved(1 + i, [x, y, 0, 0, 0, 1, u, v])
    }
    builder.updateMesh()
  }

  private createUnitBoxMesh(): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const h = 0.5
    const faces: Array<{n: number[]; v: number[][]}> = [
      {n: [0, 0, 1], v: [[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]]},
      {n: [0, 0, -1], v: [[h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]]},
      {n: [1, 0, 0], v: [[h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h]]},
      {n: [-1, 0, 0], v: [[-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]]},
      {n: [0, 1, 0], v: [[-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h]]},
      {n: [0, -1, 0], v: [[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]]}
    ]
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]]
    const verts: number[] = []
    const indices: number[] = []

    for (let f = 0; f < faces.length; f++) {
      const base = f * 4
      const n = faces[f].n
      for (let i = 0; i < 4; i++) {
        const p = faces[f].v[i]
        verts.push(p[0], p[1], p[2], n[0], n[1], n[2], uvs[i][0], uvs[i][1])
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  private createUnitSphereMesh(lonSegs: number, latSegs: number): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []
    const r = 0.5

    for (let y = 0; y <= latSegs; y++) {
      const v = y / latSegs
      const phi = v * Math.PI
      const sinP = Math.sin(phi)
      const cosP = Math.cos(phi)
      for (let x = 0; x <= lonSegs; x++) {
        const u = x / lonSegs
        const theta = u * Math.PI * 2.0
        const nx = sinP * Math.sin(theta)
        const ny = cosP
        const nz = sinP * Math.cos(theta)
        verts.push(nx * r, ny * r, nz * r, nx, ny, nz, u, v)
      }
    }

    const row = lonSegs + 1
    for (let y = 0; y < latSegs; y++) {
      for (let x = 0; x < lonSegs; x++) {
        const i0 = y * row + x
        const i1 = i0 + 1
        const i2 = i0 + row
        const i3 = i2 + 1
        indices.push(i0, i2, i1, i1, i2, i3)
      }
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  private createUnitCylinderMesh(segments: number): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []
    const r = 0.5
    const h = 0.5

    // Side wall
    for (let i = 0; i <= segments; i++) {
      const u = i / segments
      const a = u * Math.PI * 2.0
      const nx = Math.cos(a)
      const nz = Math.sin(a)
      verts.push(nx * r, -h, nz * r, nx, 0, nz, u, 0)
      verts.push(nx * r, h, nz * r, nx, 0, nz, u, 1)
    }
    for (let i = 0; i < segments; i++) {
      const b = i * 2
      indices.push(b, b + 1, b + 2, b + 2, b + 1, b + 3)
    }

    // Top cap
    const topCenterIdx = verts.length / 8
    verts.push(0, h, 0, 0, 1, 0, 0.5, 0.5)
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2.0
      verts.push(Math.cos(a) * r, h, Math.sin(a) * r, 0, 1, 0, 0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a))
    }
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments
      indices.push(topCenterIdx, topCenterIdx + 1 + next, topCenterIdx + 1 + i)
    }

    // Bottom cap
    const botCenterIdx = verts.length / 8
    verts.push(0, -h, 0, 0, -1, 0, 0.5, 0.5)
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2.0
      verts.push(Math.cos(a) * r, -h, Math.sin(a) * r, 0, -1, 0, 0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a))
    }
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments
      indices.push(botCenterIdx, botCenterIdx + 1 + i, botCenterIdx + 1 + next)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  /**
   * Flat-shaded vertical N-gon prism (e.g. 6-sided Hex Pad) with crisp faceted side walls.
   */
  private createFlatHexCylinderMesh(sides: number): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []
    const r = 0.5
    const h = 0.5

    // Faceted side walls
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2.0
      const a1 = ((i + 1) / sides) * Math.PI * 2.0
      const am = (a0 + a1) * 0.5
      const nx = Math.cos(am)
      const nz = Math.sin(am)
      const x0 = Math.cos(a0) * r
      const z0 = Math.sin(a0) * r
      const x1 = Math.cos(a1) * r
      const z1 = Math.sin(a1) * r
      const b = verts.length / 8
      verts.push(x0, -h, z0, nx, 0, nz, 0, 0)
      verts.push(x0, h, z0, nx, 0, nz, 0, 1)
      verts.push(x1, -h, z1, nx, 0, nz, 1, 0)
      verts.push(x1, h, z1, nx, 0, nz, 1, 1)
      indices.push(b, b + 1, b + 2, b + 2, b + 1, b + 3)
    }

    // Top cap
    const topCenterIdx = verts.length / 8
    verts.push(0, h, 0, 0, 1, 0, 0.5, 0.5)
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2.0
      verts.push(Math.cos(a) * r, h, Math.sin(a) * r, 0, 1, 0, 0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a))
    }
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides
      indices.push(topCenterIdx, topCenterIdx + 1 + next, topCenterIdx + 1 + i)
    }

    // Bottom cap
    const botCenterIdx = verts.length / 8
    verts.push(0, -h, 0, 0, -1, 0, 0.5, 0.5)
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2.0
      verts.push(Math.cos(a) * r, -h, Math.sin(a) * r, 0, -1, 0, 0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a))
    }
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides
      indices.push(botCenterIdx, botCenterIdx + 1 + i, botCenterIdx + 1 + next)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  private createFlatDiscMesh(segments: number): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = [0, 0, 0, 0, 1, 0, 0.5, 0.5]
    const indices: number[] = []
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2.0
      const x = 0.5 * Math.cos(a)
      const z = 0.5 * Math.sin(a)
      verts.push(x, 0, z, 0, 1, 0, 0.5 + x, 0.5 - z)
      const next = (i + 1) % segments
      indices.push(0, 1 + next, 1 + i)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  private createFlatRingMesh(segments: number, innerFrac: number, outerFrac: number): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []
    const rIn = 0.5 * innerFrac
    const rOut = 0.5 * outerFrac

    for (let i = 0; i <= segments; i++) {
      const u = i / segments
      const a = u * Math.PI * 2.0
      const c = Math.cos(a)
      const s = Math.sin(a)
      verts.push(c * rIn, 0, s * rIn, 0, 1, 0, u, 0)
      verts.push(c * rOut, 0, s * rOut, 0, 1, 0, u, 1)
    }
    for (let i = 0; i < segments; i++) {
      const b = i * 2
      indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  private createFlatArcSegmentMesh(
    subSegments: number,
    innerFrac: number,
    outerFrac: number,
    startAngle: number,
    endAngle: number
  ): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []
    const rIn = 0.5 * innerFrac
    const rOut = 0.5 * outerFrac

    for (let i = 0; i <= subSegments; i++) {
      const u = i / subSegments
      const a = startAngle + u * (endAngle - startAngle)
      const c = Math.cos(a)
      const s = Math.sin(a)
      verts.push(c * rIn, 0, s * rIn, 0, 1, 0, u, 0)
      verts.push(c * rOut, 0, s * rOut, 0, 1, 0, u, 1)
    }
    for (let i = 0; i < subSegments; i++) {
      const b = i * 2
      indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  /**
   * Flat-topped hexagon prism facing +Z (matching the 3 blue hexagonal slots in reference image 1).
   */
  private createHexPrismMesh(): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []
    const r = 0.5
    const hz = 0.5
    const sides = 48

    // Front face (+Z)
    const frontCenter = 0
    verts.push(0, 0, hz, 0, 0, 1, 0.5, 0.5)
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2.0
      const x = Math.cos(a) * r
      const y = Math.sin(a) * r
      verts.push(x, y, hz, 0, 0, 1, 0.5 + x, 0.5 + y)
    }
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides
      indices.push(frontCenter, frontCenter + 1 + i, frontCenter + 1 + next)
    }

    // Back face (-Z)
    const backCenter = verts.length / 8
    verts.push(0, 0, -hz, 0, 0, -1, 0.5, 0.5)
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2.0
      const x = Math.cos(a) * r
      const y = Math.sin(a) * r
      verts.push(x, y, -hz, 0, 0, -1, 0.5 + x, 0.5 + y)
    }
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides
      indices.push(backCenter, backCenter + 1 + next, backCenter + 1 + i)
    }

    // 6 side bevel walls
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2.0
      const a1 = ((i + 1) / sides) * Math.PI * 2.0
      const x0 = Math.cos(a0) * r
      const y0 = Math.sin(a0) * r
      const x1 = Math.cos(a1) * r
      const y1 = Math.sin(a1) * r
      const am = (a0 + a1) * 0.5
      const nx = Math.cos(am)
      const ny = Math.sin(am)

      const b = verts.length / 8
      verts.push(x0, y0, -hz, nx, ny, 0, 0, 0)
      verts.push(x1, y1, -hz, nx, ny, 0, 1, 0)
      verts.push(x1, y1, hz, nx, ny, 0, 1, 1)
      verts.push(x0, y0, hz, nx, ny, 0, 0, 1)
      indices.push(b, b + 1, b + 2, b, b + 2, b + 3)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  /**
   * Small crisp directional chevron/triangle in XY plane (facing +Z), sitting just outside the circle
   * and pointing along +X so rotating around Z aims it toward the off-screen stand.
   */
  private createPointerArrowMesh(): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    // Sleek outward-pointing chevron positioned from x = 0.72 to x = 1.18
    const verts: number[] = [
      1.18, 0.0, 0.0, 0, 0, 1, 1.0, 0.5, // tip
      0.72, 0.34, 0.0, 0, 0, 1, 0.0, 1.0, // upper wing
      0.86, 0.0, 0.0, 0, 0, 1, 0.35, 0.5, // inner notch
      0.72, -0.34, 0.0, 0, 0, 1, 0.0, 0.0 // lower wing
    ]
    const indices: number[] = [0, 1, 2, 0, 2, 3]

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  /**
   * Minimalist downward-pointing chevron stroke ("v") in XY plane facing +Z.
   */
  private createDownChevronMesh(): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    // Clean mitered V-stroke centered at origin
    const verts: number[] = [
      0.0, -0.22, 0.0, 0, 0, 1, 0.5, 0.0, // 0: outer bottom apex
      0.0, -0.073, 0.0, 0, 0, 1, 0.5, 0.3, // 1: inner bottom apex
      -0.5, 0.22, 0.0, 0, 0, 1, 0.0, 0.85, // 2: left outer wing
      -0.427, 0.303, 0.0, 0, 0, 1, 0.1, 1.0, // 3: left inner wing
      0.5, 0.22, 0.0, 0, 0, 1, 1.0, 0.85, // 4: right outer wing
      0.427, 0.303, 0.0, 0, 0, 1, 0.9, 1.0 // 5: right inner wing
    ]
    const indices: number[] = [
      0, 3, 2,
      0, 1, 3,
      0, 4, 5,
      0, 5, 1
    ]

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }

  private buildSlotsFullNotice(): void {
    const root = global.scene.createSceneObject("SlotsFullNoticeRoot")
    root.setParent(this.getSceneObject())
    root.enabled = false
    this.slotsFullNoticeRoot = root

    const pillW = 24.0
    const pillH = 7.2

    if (RetroUI.instance) {
      // the shared HUD look, drawn over everything like before
      this.slotsFullRetro = RetroUI.build(root, pillW, pillH, RETRO.warning, [this.slotsFullMessage || "Slots full"], 129, "SlotsFullHUD", true)
      this.slotsFullText = this.slotsFullRetro.text
      if (this.slotsFullText) this.slotsFullText.text = this.slotsFullMessage || "Slots full"
      this.slotsFullRetro.setPalette(RETRO.warning, 0)
      return
    }

    // Outer glowing coral-red rim pill
    const rimObj = global.scene.createSceneObject("SlotsFullNoticeRim")
    rimObj.setParent(root)
    rimObj.getTransform().setLocalPosition(new vec3(0, 0, -0.05))
    const rimVisual = rimObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rimVisual.mesh = this.createRoundedPillMesh(pillW + 0.9, pillH + 0.9, 12)
    rimVisual.setRenderOrder(129)
    this.slotsFullRimMat = this.cloneOverlayUnlitMaterial(new vec4(1.0, 0.36, 0.30, 0.0))
    if (this.slotsFullRimMat) {
      rimVisual.mainMaterial = this.slotsFullRimMat
    }

    // Translucent dark pill background
    const bgObj = global.scene.createSceneObject("SlotsFullNoticeBg")
    bgObj.setParent(root)
    const bgVisual = bgObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    bgVisual.mesh = this.createRoundedPillMesh(pillW, pillH, 12)
    bgVisual.setRenderOrder(130)
    this.slotsFullBgMat = this.cloneOverlayUnlitMaterial(new vec4(0.11, 0.04, 0.07, 0.0))
    if (this.slotsFullBgMat) {
      bgVisual.mainMaterial = this.slotsFullBgMat
    }

    // Short crisp message text
    const txtObj = global.scene.createSceneObject("SlotsFullNoticeText")
    txtObj.setParent(root)
    txtObj.getTransform().setLocalPosition(new vec3(0, 0, 0.08))
    const txt = txtObj.createComponent("Component.Text") as Text
    txt.text = this.slotsFullMessage || "Slots full"
    txt.size = 44
    txt.preferredStyle = "Bold"
    txt.horizontalAlignment = HorizontalAlignment.Center
    txt.verticalAlignment = VerticalAlignment.Center
    txt.horizontalOverflow = HorizontalOverflow.Overflow
    txt.verticalOverflow = VerticalOverflow.Overflow
    txt.depthTest = false
    txt.setRenderOrder(131)
    if (txt.textFill) {
      txt.textFill.color = new vec4(1.0, 0.96, 0.96, 0.0)
    }
    if (txt.dropshadowSettings) {
      txt.dropshadowSettings.enabled = true
      txt.dropshadowSettings.offset = new vec2(0.0, -0.28)
      if (txt.dropshadowSettings.fill) {
        txt.dropshadowSettings.fill.color = new vec4(0.02, 0.02, 0.05, 0.65)
      }
    }
    this.slotsFullText = txt
  }

  public showSlotsFullNotice(): void {
    const now = getTime()
    if (!this.slotsFullNoticeRoot || !this.camera) {
      return
    }
    const wasVisible = this.slotsFullRemainingSec > 0
    this.slotsFullRemainingSec = Math.max(0.8, this.slotsFullNoticeDurationSec)
    if (!wasVisible || now - this.lastSlotsFullTriggerTime > 0.35) {
      this.slotsFullPopElapsed = 0
      this.lastSlotsFullTriggerTime = now
      print("[SurfaceStandController] Capture blocked: " + (this.slotsFullMessage || "Slots full"))
    }
    if (this.slotsFullText) {
      this.slotsFullText.text = this.slotsFullMessage || "Slots full"
    }
    if (!wasVisible) {
      this.hasSlotsFullPos = false
    }
    this.slotsFullNoticeRoot.enabled = true
    this.updateSlotsFullNotice(0)
  }

  private updateSlotsFullNotice(dt: number): void {
    if (!this.slotsFullNoticeRoot || !this.camera) {
      return
    }
    if (this.slotsFullRemainingSec <= 0) {
      if (this.slotsFullNoticeRoot.enabled) {
        this.slotsFullNoticeRoot.enabled = false
      }
      this.hasSlotsFullPos = false
      return
    }

    this.slotsFullRemainingSec = Math.max(0, this.slotsFullRemainingSec - dt)
    this.slotsFullPopElapsed += dt

    if (this.slotsFullRemainingSec <= 0) {
      this.slotsFullNoticeRoot.enabled = false
      this.hasSlotsFullPos = false
      return
    }

    const camTr = this.camera.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camFwd = camTr.back.normalize()
    const camUp = camTr.up.normalize()
    const depthCm = 82.0
    const targetPos = camPos.add(camFwd.uniformScale(depthCm)).add(camUp.uniformScale(2.0))

    if (!this.hasSlotsFullPos || dt <= 0) {
      this.slotsFullPos = targetPos
      this.hasSlotsFullPos = true
    } else {
      const followLerp = 1.0 - Math.exp(-10.0 * dt)
      this.slotsFullPos = vec3.lerp(this.slotsFullPos, targetPos, followLerp)
    }

    const faceRot = quat.lookAt(camFwd.uniformScale(-1.0), camUp)
    const rootTr = this.slotsFullNoticeRoot.getTransform()
    rootTr.setWorldPosition(this.slotsFullPos)
    rootTr.setWorldRotation(faceRot)

    const inT = Math.min(1.0, this.slotsFullPopElapsed / 0.14)
    const outT = Math.min(1.0, this.slotsFullRemainingSec / 0.32)
    const alpha = Math.min(inT, outT)
    const popScale = inT < 1.0 ? 0.84 + 0.16 * inT + Math.sin(inT * Math.PI) * 0.08 : 1.0
    rootTr.setLocalScale(new vec3(popScale, popScale, 1.0))

    if (this.slotsFullRetro) {
      this.slotsFullRetro.setPalette(RETRO.warning, alpha)
      return
    }
    if (this.slotsFullBgMat) {
      this.slotsFullBgMat.mainPass.baseColor = new vec4(0.11, 0.04, 0.07, 0.88 * alpha)
    }
    if (this.slotsFullRimMat) {
      this.slotsFullRimMat.mainPass.baseColor = new vec4(1.0, 0.36, 0.30, 0.92 * alpha)
    }
    if (this.slotsFullText && this.slotsFullText.textFill) {
      this.slotsFullText.textFill.color = new vec4(1.0, 0.96, 0.96, alpha)
    }
  }

  private buildFightButton(parent: SceneObject): void {
    const s = this.standScale
    const btnW = 36.0 * s
    const btnH = 12.6 * s
    const btnY = this.fightButtonHeightCm * s
    const btnZ = this.fightButtonFrontCm * s

    const btnRoot = global.scene.createSceneObject("StandFightButton")
    btnRoot.setParent(parent)
    btnRoot.getTransform().setLocalPosition(new vec3(0, btnY, btnZ))
    btnRoot.getTransform().setLocalScale(new vec3(0.01, 0.01, 0.01))
    btnRoot.enabled = false
    this.fightBtnRoot = btnRoot

    if (RetroUI.instance) {
      // the shared retro arcade button (same look as FIGHT/REMATCH/BACK and the mode menu)
      // same size and text size as the floating FIGHT/REMATCH and BACK buttons
      this.fightBtnRetro = RetroUI.build(
        btnRoot,
        RETRO.buttonW,
        RETRO.buttonH,
        RETRO.primary,
        RETRO.buttonLabels.concat([this.fightButtonLabel || "FIGHT"]),
        17,
        "FightBtnRetro"
      )
      this.fightBtnText = this.fightBtnRetro.text
      if (this.fightBtnText) this.fightBtnText.text = this.fightButtonLabel || "FIGHT"
    } else {
    // Glowing CLASH Gold outer rim pill (#FFE082 / #F7B733)
    const rimObj = global.scene.createSceneObject("FightBtnRim")
    rimObj.setParent(btnRoot)
    rimObj.getTransform().setLocalPosition(new vec3(0, 0, -0.15))
    const rimVisual = rimObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rimVisual.mesh = this.createRoundedPillMesh(btnW + 2.2 * s, btnH + 2.2 * s, 14)
    rimVisual.setRenderOrder(17)
    this.fightBtnRimMat = this.cloneUnlitMaterial(new vec4(1.0, 0.86, 0.42, 0.92))
    if (this.fightBtnRimMat) {
      rimVisual.mainMaterial = this.fightBtnRimMat
    }

    // Primary CLASH Gold-Amber pill body
    const bgObj = global.scene.createSceneObject("FightBtnBg")
    bgObj.setParent(btnRoot)
    const bgVisual = bgObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    bgVisual.mesh = this.createRoundedPillMesh(btnW, btnH, 14)
    bgVisual.setRenderOrder(18)
    this.fightBtnBgMat = this.cloneUnlitMaterial(new vec4(0.88, 0.56, 0.12, 0.96))
    if (this.fightBtnBgMat) {
      bgVisual.mainMaterial = this.fightBtnBgMat
    }

    // Crisp bold "FIGHT" label
    const txtObj = global.scene.createSceneObject("FightBtnText")
    txtObj.setParent(btnRoot)
    txtObj.getTransform().setLocalPosition(new vec3(0, 0, 0.25))
    const txt = txtObj.createComponent("Component.Text") as Text
    txt.text = this.fightButtonLabel || "FIGHT"
    txt.size = Math.round(72 * s)
    txt.preferredStyle = "Bold"
    txt.horizontalAlignment = HorizontalAlignment.Center
    txt.verticalAlignment = VerticalAlignment.Center
    txt.horizontalOverflow = HorizontalOverflow.Overflow
    txt.verticalOverflow = VerticalOverflow.Overflow
    txt.depthTest = true
    txt.setRenderOrder(20)
    if (txt.textFill) {
      txt.textFill.color = new vec4(1.0, 0.99, 0.94, 1.0)
    }
    if (txt.dropshadowSettings) {
      txt.dropshadowSettings.enabled = true
      txt.dropshadowSettings.offset = new vec2(0.0, -0.3)
      if (txt.dropshadowSettings.fill) {
        txt.dropshadowSettings.fill.color = new vec4(0.24, 0.11, 0.02, 0.82)
      }
    }
    this.fightBtnText = txt
    }

    // Collider + Interactable for hand ray / pinch / poke
    const collider = btnRoot.createComponent("Physics.ColliderComponent") as ColliderComponent
    const boxShape = Shape.createBoxShape()
    const hitW = this.fightBtnRetro ? RETRO.buttonW : btnW
    const hitH = this.fightBtnRetro ? RETRO.buttonH : btnH
    boxShape.size = new vec3(hitW * 1.1, hitH * 1.25, Math.max(10.0, 8.0 * s))
    collider.fitVisual = false
    collider.intangible = true
    collider.shape = boxShape
    collider.enabled = false
    this.fightBtnCollider = collider

    const interactable = btnRoot.createComponent(Interactable.getTypeName()) as Interactable
    interactable.targetingMode = 7 // Direct (1) + Indirect hand ray (2) + Poke (4)
    interactable.targetingVisual = TargetingVisual.Cursor
    interactable.enablePokeDirectionality = false
    interactable.allowMultipleInteractors = true
    interactable.ignoreInteractionPlane = true
    interactable.enabled = false

    interactable.onHoverEnter.add(() => {
      if (this.isFightButtonReady() && this.isStandActive()) {
        this.fightBtnHovered = true
      }
    })
    interactable.onHoverExit.add(() => {
      this.fightBtnHovered = false
    })
    interactable.onTriggerStart.add(() => {
      this.onFightButtonPressed()
    })
    this.fightBtnInteractable = interactable
  }

  private onFightButtonPressed(): void {
    const now = getTime()
    if (now - this.lastFightPressTime < 0.4) {
      return
    }
    if (!this.isStandActive() || !this.isFightButtonReady()) {
      return
    }
    this.lastFightPressTime = now
    this.fightBtnPressElapsed = 0
    this.skeletonPulseElapsed = 0

    if (this.slotFillAudio) {
      this.slotFillAudio.play(1)
    }

    print("[SurfaceStandController] FIGHT button pressed! (" + this.getFilledSlotCount() + "/" + this.slots.length + " slots ready)")
    for (let i = 0; i < this.fightListeners.length; i++) {
      try {
        this.fightListeners[i]()
      } catch (e) {
        print("[SurfaceStandController] Fight listener error: " + e)
      }
    }
  }

  private updateFightButton(dt: number): void {
    if (!this.fightBtnRoot) {
      return
    }
    const shouldShow = this.isStandActive() && this.isFightButtonReady()
    const targetVis = shouldShow ? 1.0 : 0.0
    const visSpeed = shouldShow ? 10.0 : 14.0
    this.fightBtnVisibleAlpha += (targetVis - this.fightBtnVisibleAlpha) * (1.0 - Math.exp(-visSpeed * dt))
    if (this.fightBtnVisibleAlpha < 0.01 && !shouldShow) {
      this.fightBtnVisibleAlpha = 0
    }

    const isVisible = this.fightBtnVisibleAlpha > 0.01
    this.fightBtnRoot.enabled = isVisible
    if (this.fightBtnCollider) {
      this.fightBtnCollider.enabled = shouldShow
    }
    if (this.fightBtnInteractable) {
      this.fightBtnInteractable.enabled = shouldShow
    }

    if (!isVisible) {
      this.fightBtnHovered = false
      this.fightBtnHoverAlpha = 0
      return
    }

    const targetHover = shouldShow && this.fightBtnHovered ? 1.0 : 0.0
    this.fightBtnHoverAlpha += (targetHover - this.fightBtnHoverAlpha) * (1.0 - Math.exp(-16.0 * dt))
    this.fightBtnPressElapsed += dt

    const breathe = 1.0 + Math.sin(this.idleTime * 3.4) * 0.03
    const hoverScale = 1.0 + 0.09 * this.fightBtnHoverAlpha
    const pressPop =
      this.fightBtnPressElapsed < 0.28
        ? 1.0 - Math.sin((this.fightBtnPressElapsed / 0.28) * Math.PI) * 0.14
        : 1.0
    const appearOvershoot =
      this.fightBtnVisibleAlpha < 0.99
        ? this.fightBtnVisibleAlpha * (1.0 + Math.sin(this.fightBtnVisibleAlpha * Math.PI) * 0.15)
        : 1.0

    const finalScale = Math.max(0.01, appearOvershoot * breathe * hoverScale * pressPop) * this.fightButtonScale
    this.fightBtnRoot.getTransform().setLocalScale(new vec3(finalScale, finalScale, finalScale))

    const a = Math.min(1.0, this.fightBtnVisibleAlpha)
    const h = this.fightBtnHoverAlpha
    const rimPulse = 0.78 + Math.sin(this.idleTime * 4.5) * 0.16

    if (this.fightBtnRetro) {
      this.fightBtnRetro.setPalette(RETRO.primary, a, h)
      return
    }
    if (this.fightBtnBgMat) {
      this.fightBtnBgMat.mainPass.baseColor = new vec4(
        0.88 + 0.10 * h,
        0.56 + 0.16 * h,
        0.12 + 0.10 * h,
        0.96 * a
      )
    }
    if (this.fightBtnRimMat) {
      this.fightBtnRimMat.mainPass.baseColor = new vec4(
        1.0,
        0.86 + 0.09 * h,
        0.42 + 0.30 * h,
        Math.min(1.0, (rimPulse + 0.2 * h) * a)
      )
    }
    if (this.fightBtnText && this.fightBtnText.textFill) {
      this.fightBtnText.textFill.color = new vec4(1.0, 0.99, 0.94, a)
    }
  }

  /**
   * Rounded capsule/pill quad in the XY plane facing +Z, centered at origin.
   */
  private createRoundedPillMesh(width: number, height: number, arcSegments: number): RenderMesh {
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const r = Math.min(width, height) * 0.5
    const halfStraight = Math.max(0, width * 0.5 - r)
    const verts: number[] = [0, 0, 0, 0, 0, 1, 0.5, 0.5]
    const ringPts: Array<{x: number; y: number}> = []

    // Right semicircle (-PI/2 .. +PI/2)
    for (let i = 0; i <= arcSegments; i++) {
      const ang = -Math.PI * 0.5 + (i / arcSegments) * Math.PI
      ringPts.push({x: halfStraight + Math.cos(ang) * r, y: Math.sin(ang) * r})
    }
    // Left semicircle (+PI/2 .. 3*PI/2)
    for (let i = 0; i <= arcSegments; i++) {
      const ang = Math.PI * 0.5 + (i / arcSegments) * Math.PI
      ringPts.push({x: -halfStraight + Math.cos(ang) * r, y: Math.sin(ang) * r})
    }

    const invW = width > 0.0001 ? 1.0 / width : 1.0
    const invH = height > 0.0001 ? 1.0 / height : 1.0
    for (let i = 0; i < ringPts.length; i++) {
      const p = ringPts[i]
      verts.push(p.x, p.y, 0, 0, 0, 1, p.x * invW + 0.5, p.y * invH + 0.5)
    }

    const indices: number[] = []
    for (let i = 0; i < ringPts.length; i++) {
      const curr = 1 + i
      const next = 1 + ((i + 1) % ringPts.length)
      indices.push(0, curr, next)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    return builder.getMesh()
  }
}
