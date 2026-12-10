import {IK} from "InteractionKit.lspkg/IK"
import TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import {PhotoCaptureController} from "./PhotoCaptureController"
import {InteractionModeManager} from "./InteractionModeManager"

type HandSnapState = {
  armed: boolean
  armStartTime: number
  lastContactTime: number
  prevThumbMiddleDist: number
  contactMiddleToPalmDist: number
  lastTriggerTime: number
}

@component
export class FingerSnapGesture extends BaseScriptComponent {
  @input
  @hint("PhotoCaptureController that takes the screenshot and plays shutter audio")
  photoCaptureController!: PhotoCaptureController

  @input
  @hint("Optional InteractionModeManager to pause snaps when the hand menu is open")
  modeManager!: InteractionModeManager

  @input
  @hint("Optional visual ring SceneObject that bursts briefly at the snapping fingers")
  snapRing!: SceneObject

  @input
  @hint("Max distance (cm) between thumb tip and middle tip to arm a snap")
  armDistanceCm: number = 3.4

  @input
  @hint("Distance (cm) between thumb tip and middle tip after release to confirm a snap")
  releaseDistanceCm: number = 3.8

  @input
  @hint("Minimum separation velocity (cm/s) during snap release")
  minSnapSpeedCmPerSec: number = 12.0

  @input
  @hint("Max time window (seconds) after contact for the snap release to count")
  maxSnapWindowSec: number = 0.35

  @input
  @hint("Cooldown (seconds) between consecutive finger snaps")
  cooldownSec: number = 0.7

  private leftHand: TrackedHand | null = null
  private rightHand: TrackedHand | null = null

  private leftState: HandSnapState = this.createInitialState()
  private rightState: HandSnapState = this.createInitialState()

  private ringAnimActive: boolean = false
  private ringElapsed: number = 0
  private readonly ringDuration: number = 0.25
  private ringMat: Material | null = null

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private createInitialState(): HandSnapState {
    return {
      armed: false,
      armStartTime: 0,
      lastContactTime: 0,
      prevThumbMiddleDist: 10,
      contactMiddleToPalmDist: 10,
      lastTriggerTime: -10
    }
  }

  private onStart(): void {
    const handInputData = IK.HandInputData
    this.leftHand = handInputData.getHand("left")
    this.rightHand = handInputData.getHand("right")

    if (this.snapRing) {
      this.snapRing.enabled = false
      const rmv = this.snapRing.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (rmv && rmv.mainMaterial) {
        this.ringMat = rmv.mainMaterial.clone()
        rmv.mainMaterial = this.ringMat
      }
    }

    print("[FingerSnapGesture] Ready (Thumb + Middle Finger snap on either hand)")
  }

  public onInteractionDeactivated(): void {
    this.leftState.armed = false
    this.rightState.armed = false
    this.ringAnimActive = false
    if (this.snapRing) {
      this.snapRing.enabled = false
    }
  }

  public onInteractionPaused(): void {
    this.leftState.armed = false
    this.rightState.armed = false
  }

  private onUpdate(): void {
    const dt = getDeltaTime()
    this.updateSnapRing(dt)

    if (!this.leftHand || !this.rightHand || !this.photoCaptureController) {
      return
    }

    if (this.modeManager && this.modeManager.isMenuOpen()) {
      this.leftState.armed = false
      this.rightState.armed = false
      return
    }

    // Do not trigger Finger Snap while the user is framing a Two-Pinch Photo
    const bothPinching =
      this.leftHand.isTracked() &&
      this.rightHand.isTracked() &&
      this.leftHand.isPinching() &&
      this.rightHand.isPinching()

    if (bothPinching) {
      this.leftState.armed = false
      this.rightState.armed = false
      return
    }

    this.evaluateHand(this.leftHand, this.leftState, "LEFT", dt)
    this.evaluateHand(this.rightHand, this.rightState, "RIGHT", dt)
  }

  private evaluateHand(hand: TrackedHand, state: HandSnapState, sideLabel: string, dt: number): void {
    if (!hand.isTracked()) {
      state.armed = false
      return
    }

    const now = getTime()
    if (now - state.lastTriggerTime < this.cooldownSec) {
      state.armed = false
      return
    }

    const thumbTip = hand.thumbTip.position
    const middleTip = hand.middleTip.position
    const indexTip = hand.indexTip.position
    const palmRef = hand.getPalmCenter() || hand.wrist.position

    const thumbMiddleDist = thumbTip.distance(middleTip)
    const thumbIndexDist = thumbTip.distance(indexTip)
    const middleToPalmDist = middleTip.distance(palmRef)

    // Arm when thumb & middle finger press together (and hand is not doing an index-finger pinch)
    if (thumbMiddleDist <= this.armDistanceCm && !hand.isPinching()) {
      if (!state.armed) {
        state.armed = true
        state.armStartTime = now
      }
      state.lastContactTime = now
      state.contactMiddleToPalmDist = middleToPalmDist
      state.prevThumbMiddleDist = thumbMiddleDist
      return
    }

    if (state.armed) {
      const sinceContact = now - state.lastContactTime

      if (sinceContact > this.maxSnapWindowSec) {
        state.armed = false
        state.prevThumbMiddleDist = thumbMiddleDist
        return
      }

      const separationSpeed = dt > 0.0001 ? (thumbMiddleDist - state.prevThumbMiddleDist) / dt : 0
      const middleMovedTowardPalm = state.contactMiddleToPalmDist - middleToPalmDist >= 0.6

      // Snap confirmed when thumb & middle rapidly separate and/or middle snaps inward toward palm
      if (
        thumbMiddleDist >= this.releaseDistanceCm &&
        (separationSpeed >= this.minSnapSpeedCmPerSec || middleMovedTowardPalm)
      ) {
        state.armed = false
        state.lastTriggerTime = now

        const snapPos = thumbTip.add(middleTip).uniformScale(0.5)
        this.triggerSnapRing(snapPos)

        // Place the photo right where the finger snap happened, facing the camera
        const cam = this.photoCaptureController.getCamera()
        let snapRot = quat.quatIdentity()
        if (cam) {
          const camTr = cam.getSceneObject().getTransform()
          const toCam = camTr.getWorldPosition().sub(snapPos).normalize()
          snapRot = quat.lookAt(toCam, camTr.up.normalize())
        }

        this.photoCaptureController.capturePhoto("FINGER SNAP (" + sideLabel + ")", undefined, {
          worldPosition: snapPos,
          worldRotation: snapRot,
          widthCm: 22.0,
          heightCm: 16.5
        })
        print("[FingerSnapGesture] Snap detected on " + sideLabel + " hand!")
      }
    }

    state.prevThumbMiddleDist = thumbMiddleDist
  }

  private triggerSnapRing(worldPos: vec3): void {
    if (!this.snapRing || !this.photoCaptureController) {
      return
    }
    const cam = this.photoCaptureController.getCamera()
    const tr = this.snapRing.getTransform()
    tr.setWorldPosition(worldPos)
    if (cam) {
      const camTr = cam.getSceneObject().getTransform()
      const toCam = camTr.getWorldPosition().sub(worldPos).normalize()
      const faceCam = quat.lookAt(toCam, camTr.up.normalize())
      // TorusMeshPreset lies in XZ, rotate +90 deg around X to face camera
      tr.setWorldRotation(faceCam.multiply(quat.fromEulerAngles(Math.PI * 0.5, 0, 0)))
    }
    tr.setLocalScale(new vec3(2.0, 0.4, 2.0))
    this.snapRing.enabled = true
    this.ringAnimActive = true
    this.ringElapsed = 0
  }

  private updateSnapRing(dt: number): void {
    if (!this.ringAnimActive || !this.snapRing) {
      return
    }
    this.ringElapsed += dt
    const t = Math.min(1.0, this.ringElapsed / this.ringDuration)
    const s = 2.0 + 12.0 * (1.0 - Math.pow(1.0 - t, 2))
    this.snapRing.getTransform().setLocalScale(new vec3(s, 0.4, s))

    if (this.ringMat) {
      this.ringMat.mainPass.baseColor = new vec4(0.35, 0.82, 1.0, (1.0 - t) * 0.9)
    }

    if (t >= 1.0) {
      this.ringAnimActive = false
      this.snapRing.enabled = false
    }
  }
}
