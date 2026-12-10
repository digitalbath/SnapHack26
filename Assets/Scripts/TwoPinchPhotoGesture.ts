import {IK} from "InteractionKit.lspkg/IK"
import TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import {PhotoCaptureController} from "./PhotoCaptureController"
import {InteractionModeManager} from "./InteractionModeManager"

@component
export class TwoPinchPhotoGesture extends BaseScriptComponent {
  @input
  @hint("PhotoCaptureController that takes the screenshot and plays shutter audio")
  photoCaptureController!: PhotoCaptureController

  @input
  @hint("Optional InteractionModeManager to pause framing when the hand menu is open")
  modeManager!: InteractionModeManager

  @input
  @hint("3D circular viewfinder SceneObject shown between the two pinches")
  viewfinderFrame!: SceneObject

  @input
  @hint("Optional AudioComponent for subtle lock-in tick when two-pinch framing starts")
  frameTickAudio!: AudioComponent

  @input
  @hint("Minimum circle diameter in cm (kept large so captured photos stay crisp and high-resolution)")
  minFrameSizeCm: number = 22.0

  @input
  @hint("Maximum circle diameter in cm")
  maxFrameSizeCm: number = 150.0

  @input
  @hint("Minimum seconds both hands must pinch before releasing triggers a photo")
  minHoldTimeSec: number = 0.05

  @input
  @hint("Smoothing factor (0-1) for viewfinder position, rotation, and size")
  smoothing: number = 0.35

  @input
  @hint("Extra distance (cm) to push the captured screenshot UI forward away from hands to avoid accidental clicks")
  previewForwardOffsetCm: number = 14.0

  @input
  @hint("Automatically spawn the processing orb on startup for visual preview")
  autoShowOrbPreview: boolean = true

  @input
  @hint("Fallback target depth (cm) when WorldQuery depth hit is unavailable")
  targetProjectionDepthCm: number = 180.0

  @input
  @hint("Scale factor applied to the viewfinder radius when cropping (1.0 = exact 1:1 match, no zoom)")
  cropInsetFactor: number = 1.0

  private leftHand: TrackedHand | null = null
  private rightHand: TrackedHand | null = null

  private isFraming: boolean = false
  private frameHoldTime: number = 0
  private previewDemoFraming: boolean = false
  private previewDemoAngle: number = 0
  private warmupFramesLeft: number = 0
  private autoPreviewStage: number = 0
  private autoPreviewTimer: number = 0

  private smoothedCenter: vec3 = vec3.zero()
  private smoothedDiameter: number = 22.0
  private smoothedRot: quat = quat.quatIdentity()
  private lastFrameRight: vec3 = vec3.right()
  private lastFrameUp: vec3 = vec3.up()

  // The visible ring radius in viewfinder_circle.svg is 214 / 256 of the quad half-size,
  // so scaling the quad slightly up aligns the glowing circle rim right onto the two pinches.
  private readonly viewfinderRingScaleFactor: number = 256.0 / 214.0

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("KeyPressEvent").bind((ev: KeyPressEvent) => this.onKeyPress(ev))
  }

  private onKeyPress(ev: KeyPressEvent): void {
    if (!this.photoCaptureController) {
      return
    }
    if (ev.key === Keys.One) {
      this.previewDemoFraming = !this.previewDemoFraming
      if (this.previewDemoFraming) {
        this.previewDemoAngle = 0
        this.photoCaptureController.hidePreview()
        if (this.viewfinderFrame) {
          this.viewfinderFrame.enabled = true
        }
        print("[TwoPinchPhotoGesture] Preview demo: showing rotating circular viewfinder (press 2 to capture)")
      } else {
        if (this.viewfinderFrame) {
          this.viewfinderFrame.enabled = false
        }
      }
    } else if (ev.key === Keys.Two) {
      this.previewDemoFraming = false
      if (this.viewfinderFrame) {
        this.viewfinderFrame.enabled = false
      }
      this.triggerPreviewDemoCapture()
    } else if (ev.key === Keys.Three) {
      this.photoCaptureController.triggerGenerateDemo()
    } else if (ev.key === Keys.Four) {
      this.photoCaptureController.triggerFlyDemo()
    }
  }

  private updatePreviewDemoFraming(dt: number): void {
    const cam = this.photoCaptureController.getCamera()
    if (!cam || !this.viewfinderFrame) {
      return
    }
    const camTr = cam.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camForward = camTr.back.normalize()
    const camUp = camTr.up.normalize()

    const center = camPos.add(camForward.uniformScale(58.0))
    const maxFovDiameter = this.computeMaxFovDiameter(cam, center)
    const diameter = Math.min(20.0, maxFovDiameter)
    const rot = quat.lookAt(camForward.uniformScale(-1.0), camUp)

    this.smoothedCenter = center
    this.smoothedDiameter = diameter
    this.smoothedRot = rot

    const vfTr = this.viewfinderFrame.getTransform()
    vfTr.setWorldPosition(center)
    vfTr.setWorldRotation(rot)
    const visualSize = diameter * this.viewfinderRingScaleFactor
    vfTr.setLocalScale(new vec3(visualSize, visualSize, 1.0))
  }

  public triggerPreviewDemoCapture(): void {
    const cam = this.photoCaptureController.getCamera()
    if (!cam) {
      return
    }
    const camTr = cam.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const camForward = camTr.back.normalize()

    this.smoothedCenter = camPos.add(camForward.uniformScale(58.0))
    this.smoothedDiameter = 20.0
    const previewRot = this.computeLevelPreviewRotation(cam)

    const cropRect = this.computeCircleCropRect()
    this.photoCaptureController.capturePhoto(
      "",
      cropRect,
      {
        worldPosition: this.smoothedCenter,
        worldRotation: previewRot,
        widthCm: this.smoothedDiameter,
        heightCm: this.smoothedDiameter,
        shape: "circle",
        interactiveActions: true
      },
      0
    )
    print("[TwoPinchPhotoGesture] Preview demo: captured circular screenshot with Delete/Generate buttons!")
  }

  private onStart(): void {
    const handInputData = IK.HandInputData
    this.leftHand = handInputData.getHand("left")
    this.rightHand = handInputData.getHand("right")

    if (this.viewfinderFrame) {
      const cam = this.photoCaptureController ? this.photoCaptureController.getCamera() : null
      if (cam) {
        const camTr = cam.getSceneObject().getTransform()
        const pos = camTr.getWorldPosition().add(camTr.back.normalize().uniformScale(55.0))
        const vfTr = this.viewfinderFrame.getTransform()
        vfTr.setWorldPosition(pos)
        vfTr.setWorldRotation(quat.lookAt(camTr.back.normalize().uniformScale(-1.0), camTr.up.normalize()))
        vfTr.setLocalScale(new vec3(0.02, 0.02, 1.0))
        this.viewfinderFrame.enabled = true
        this.warmupFramesLeft = 2
      } else {
        this.viewfinderFrame.enabled = false
      }
    }

    print("[TwoPinchPhotoGesture] Ready (Pinch with both hands to draw a circle, release to shoot)")
  }

  public onInteractionDeactivated(): void {
    this.cancelFraming()
  }

  public onInteractionPaused(): void {
    this.cancelFraming()
  }

  private cancelFraming(): void {
    this.isFraming = false
    this.frameHoldTime = 0
    if (this.viewfinderFrame) {
      this.viewfinderFrame.enabled = false
    }
  }

  private onUpdate(): void {
    if (this.warmupFramesLeft > 0) {
      this.warmupFramesLeft--
      if (this.warmupFramesLeft <= 0 && !this.isFraming && !this.previewDemoFraming && this.viewfinderFrame) {
        this.viewfinderFrame.enabled = false
      }
    }

    if (this.autoShowOrbPreview && this.autoPreviewStage < 2 && this.photoCaptureController) {
      this.autoPreviewTimer += getDeltaTime()
      if (this.autoPreviewStage === 0 && this.autoPreviewTimer >= 0.35) {
        this.autoPreviewStage = 1
        this.triggerPreviewDemoCapture()
      } else if (this.autoPreviewStage === 1 && this.autoPreviewTimer >= 0.55) {
        this.autoPreviewStage = 2
        this.photoCaptureController.triggerGenerateDemo()
      }
    }

    if (!this.leftHand || !this.rightHand || !this.photoCaptureController) {
      return
    }

    if (this.modeManager && this.modeManager.isMenuOpen()) {
      if (this.isFraming) {
        this.cancelFraming()
      }
      return
    }

    if (this.previewDemoFraming) {
      this.updatePreviewDemoFraming(getDeltaTime())
      return
    }

    const leftPinching = this.leftHand.isTracked() && this.leftHand.isPinching()
    const rightPinching = this.rightHand.isTracked() && this.rightHand.isPinching()
    const bothPinching = leftPinching && rightPinching

    if (bothPinching) {
      this.updateFraming(getDeltaTime())
    } else if (this.isFraming) {
      this.finishFramingAndCapture()
    }
  }

  private computeMaxFovDiameter(cam: Camera, center: vec3): number {
    const camPos = cam.getSceneObject().getTransform().getWorldPosition()
    const dist = Math.max(12.0, center.sub(camPos).length)
    const fovRad = cam.fov > Math.PI ? (cam.fov * Math.PI) / 180.0 : cam.fov
    const visHeight = 2.0 * dist * Math.tan(fovRad * 0.5)
    const visWidth = visHeight * Math.max(0.5, cam.aspect)
    // Fit the entire circular viewfinder (including outer ring) cleanly within the smaller FOV axis
    return (Math.min(visWidth, visHeight) * 0.88) / this.viewfinderRingScaleFactor
  }

  private updateFraming(dt: number): void {
    const cam = this.photoCaptureController.getCamera()
    if (!cam || !this.leftHand || !this.rightHand) {
      return
    }

    const leftPos = this.leftHand.thumbTip.position.add(this.leftHand.indexTip.position).uniformScale(0.5)
    const rightPos = this.rightHand.thumbTip.position.add(this.rightHand.indexTip.position).uniformScale(0.5)

    const center = leftPos.add(rightPos).uniformScale(0.5)
    const delta = rightPos.sub(leftPos)
    const spanCm = delta.length

    const camTr = cam.getSceneObject().getTransform()
    const camForward = camTr.back.normalize() // Lens Studio cameras look down -Z
    const camRight = camTr.right.normalize()
    const camUp = camTr.up.normalize()
    const planeNormal = camForward.uniformScale(-1.0)

    // Keep the circle completely flat parallel to the user's view,
    // and spin ONLY around its single Z normal axis based on the 2D angle between the two pinches.
    const dx = delta.dot(camRight)
    const dy = delta.dot(camUp)
    const rollAngle = Math.hypot(dx, dy) > 0.5 ? Math.atan2(dy, dx) : 0.0
    const flatRot = quat.lookAt(planeNormal, camUp)
    const targetRot = quat.angleAxis(rollAngle, planeNormal).multiply(flatRot)

    // Clamp circle diameter to fit inside the camera's max FOV at the current distance
    const maxFovDiameter = this.computeMaxFovDiameter(cam, center)
    const effectiveMax = Math.max(this.minFrameSizeCm, Math.min(this.maxFrameSizeCm, maxFovDiameter))
    const targetDiameter = Math.max(this.minFrameSizeCm, Math.min(effectiveMax, spanCm))

    if (!this.isFraming) {
      this.isFraming = true
      this.frameHoldTime = 0
      this.smoothedCenter = center
      this.smoothedDiameter = targetDiameter
      this.smoothedRot = targetRot

      // Hide any previous preview card so it doesn't obscure the new viewfinder
      this.photoCaptureController.hidePreview()

      if (this.viewfinderFrame) {
        this.viewfinderFrame.enabled = true
      }
      if (this.frameTickAudio) {
        this.frameTickAudio.play(1)
      }
    } else {
      this.frameHoldTime += dt
      const alpha = Math.max(0.05, Math.min(1.0, this.smoothing))
      this.smoothedCenter = vec3.lerp(this.smoothedCenter, center, alpha)
      this.smoothedDiameter = this.smoothedDiameter + (targetDiameter - this.smoothedDiameter) * alpha
      this.smoothedRot = quat.slerp(this.smoothedRot, targetRot, alpha)
    }

    this.lastFrameRight = this.smoothedRot.multiplyVec3(vec3.right()).normalize()
    this.lastFrameUp = this.smoothedRot.multiplyVec3(vec3.up()).normalize()

    if (this.viewfinderFrame) {
      const vfTr = this.viewfinderFrame.getTransform()
      vfTr.setWorldPosition(this.smoothedCenter)
      vfTr.setWorldRotation(this.smoothedRot)
      const visualSize = this.smoothedDiameter * this.viewfinderRingScaleFactor
      vfTr.setLocalScale(new vec3(visualSize, visualSize, 1.0))
    }
  }

  private computeLevelPreviewRotation(cam: Camera): quat {
    const camTr = cam.getSceneObject().getTransform()
    // Full 3D gaze normal so the UI plane pitches & yaws parallel to the Spectacles display
    const planeNormal = camTr.back.normalize().uniformScale(-1.0)
    // Lock the left-to-right red axis strictly horizontal (parallel to ground) so head roll has zero effect
    let levelRight = vec3.up().cross(planeNormal)
    if (levelRight.lengthSquared > 0.0001) {
      levelRight = levelRight.normalize()
    } else {
      levelRight = camTr.right.normalize()
    }
    const pitchedUp = planeNormal.cross(levelRight).normalize()
    return quat.lookAt(planeNormal, pitchedUp)
  }

  private finishFramingAndCapture(): void {
    const heldLongEnough = this.frameHoldTime >= this.minHoldTimeSec
    this.isFraming = false
    this.frameHoldTime = 0

    if (this.viewfinderFrame) {
      this.viewfinderFrame.enabled = false
    }

    if (!heldLongEnough) {
      return
    }

    const cam = this.photoCaptureController.getCamera()
    let previewRot = this.smoothedRot
    let previewPos = this.smoothedCenter
    if (cam) {
      const camTr = cam.getSceneObject().getTransform()
      const camForward = camTr.back.normalize()
      previewRot = this.computeLevelPreviewRotation(cam)
      previewPos = this.smoothedCenter.add(camForward.uniformScale(this.previewForwardOffsetCm))
    }

    const cropRect = this.computeCircleCropRect()
    this.photoCaptureController.capturePhoto(
      "",
      cropRect,
      {
        worldPosition: previewPos,
        worldRotation: previewRot,
        widthCm: this.smoothedDiameter,
        heightCm: this.smoothedDiameter,
        shape: "circle",
        interactiveActions: true
      },
      0
    )
    print("[TwoPinchPhotoGesture] Released two-pinch -> captured circular screenshot with Delete/Generate buttons!")
  }

  private projectWorldPointToCameraScreen(cam: Camera, worldPt: vec3): {sp: vec2; usedDeviceCam: boolean} {
    // On Spectacles, CameraModule.Default_Color is physically offset from center eye and has a different FOV.
    // Projecting via DeviceCamera.project() (or pose + intrinsics fallback) accounts for exact extrinsics + intrinsics.
    try {
      if (global.deviceInfoSystem && global.deviceInfoSystem.isSpectacles()) {
        // Ensure CameraModule is loaded so CameraModule.CameraId is available
        try {
          require("LensStudio:CameraModule")
        } catch (_e) {
          // Ignore if already global
        }
        const camId =
          typeof CameraModule !== "undefined" && CameraModule.CameraId
            ? CameraModule.CameraId.Default_Color
            : (0 as any)
        const deviceCam = global.deviceInfoSystem.getTrackingCameraForId(camId)
        if (deviceCam) {
          const invCamWorld = cam.getSceneObject().getTransform().getInvertedWorldTransform()
          const ptInDeviceSpace = invCamWorld.multiplyPoint(worldPt)
          if (typeof deviceCam.project === "function") {
            return {sp: deviceCam.project(ptInDeviceSpace), usedDeviceCam: true}
          }
          // Manual extrinsics + intrinsics fallback if DeviceCamera.project() is unavailable
          const ptInCam = deviceCam.pose.inverse().multiplyPoint(ptInDeviceSpace)
          const depth = -ptInCam.z
          if (depth > 0.001 && deviceCam.resolution.x > 0 && deviceCam.resolution.y > 0) {
            const uPx = (deviceCam.focalLength.x * ptInCam.x) / depth + deviceCam.principalPoint.x
            const vPx = (deviceCam.focalLength.y * -ptInCam.y) / depth + deviceCam.principalPoint.y
            return {
              sp: new vec2(uPx / deviceCam.resolution.x, vPx / deviceCam.resolution.y),
              usedDeviceCam: true
            }
          }
        }
      }
    } catch (e) {
      print("[TwoPinchPhotoGesture] DeviceCamera projection failed, falling back to display camera: " + e)
    }
    return {sp: cam.worldSpaceToScreenSpace(worldPt), usedDeviceCam: false}
  }

  private computeCircleCropRect(): Rect {
    const cam = this.photoCaptureController.getCamera()
    if (!cam) {
      return Rect.create(-0.5, 0.5, -0.5, 0.5)
    }

    const camTr = cam.getSceneObject().getTransform()
    const camPos = camTr.getWorldPosition()
    const toCenter = this.smoothedCenter.sub(camPos)
    const handDist = Math.max(10.0, toCenter.length)
    const rayDir = toCenter.uniformScale(1.0 / handDist)

    // Project along the eye->viewfinder ray to targetProjectionDepthCm so the physical Spectacles camera centers accurately
    const projDist = Math.max(handDist, Math.max(40.0, this.targetProjectionDepthCm))

    const projCenter = camPos.add(rayDir.uniformScale(projDist))
    const inset = Math.max(0.7, Math.min(1.0, this.cropInsetFactor))
    const radius = this.smoothedDiameter * 0.5 * inset * (projDist / handDist)

    const halfRight = camTr.right.normalize().uniformScale(radius)
    const halfUp = camTr.up.normalize().uniformScale(radius)

    const centerProj = this.projectWorldPointToCameraScreen(cam, projCenter)
    const leftProj = this.projectWorldPointToCameraScreen(cam, projCenter.sub(halfRight))
    const rightProj = this.projectWorldPointToCameraScreen(cam, projCenter.add(halfRight))
    const topProj = this.projectWorldPointToCameraScreen(cam, projCenter.add(halfUp))
    const bottomProj = this.projectWorldPointToCameraScreen(cam, projCenter.sub(halfUp))

    const usedDeviceCam = centerProj.usedDeviceCam

    // Center strictly on the projected viewfinder center and keep horizontal/vertical radii symmetric
    // so clamping at frame edges never shifts the subject off-center or stretches the circle.
    let cx = Math.max(0.08, Math.min(0.92, centerProj.sp.x))
    let cy = Math.max(0.08, Math.min(0.92, 1.0 - centerProj.sp.y)) // bottom-left UV space

    let halfU = Math.max(
      0.06,
      (Math.abs(rightProj.sp.x - centerProj.sp.x) + Math.abs(centerProj.sp.x - leftProj.sp.x)) * 0.5
    )
    let halfV = Math.max(
      0.06,
      (Math.abs(topProj.sp.y - centerProj.sp.y) + Math.abs(centerProj.sp.y - bottomProj.sp.y)) * 0.5
    )

    // If the circle touches a frame boundary, scale both axes uniformly so it stays circular and centered
    const maxAllowedU = Math.min(cx, 1.0 - cx)
    const maxAllowedV = Math.min(cy, 1.0 - cy)
    const fitScale = Math.min(1.0, maxAllowedU / halfU, maxAllowedV / halfV)
    if (fitScale < 1.0 && fitScale > 0.05) {
      halfU *= fitScale
      halfV *= fitScale
    }

    const minX = Math.max(-1.0, (cx - halfU) * 2.0 - 1.0)
    const maxX = Math.min(1.0, (cx + halfU) * 2.0 - 1.0)
    const minY = Math.max(-1.0, (cy - halfV) * 2.0 - 1.0)
    const maxY = Math.min(1.0, (cy + halfV) * 2.0 - 1.0)

    print(
      "[TwoPinchPhotoGesture] CropRect=[" +
        minX.toFixed(2) +
        "," +
        maxX.toFixed(2) +
        "," +
        minY.toFixed(2) +
        "," +
        maxY.toFixed(2) +
        "] deviceCam=" +
        usedDeviceCam +
        " handDist=" +
        handDist.toFixed(1) +
        "cm projDist=" +
        projDist.toFixed(1) +
        "cm"
    )

    return Rect.create(minX, maxX, minY, maxY)
  }
}
