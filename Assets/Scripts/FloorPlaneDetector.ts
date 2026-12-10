import {ProceduralMeshFactory} from "./ProceduralMeshFactory"

/**
 * FloorPlaneDetector.ts
 * Detects a horizontal floor plane on Snapchat Spectacles using WorldQueryModule.
 * Shows a sleek animated scanning ring until a stable horizontal floor surface is locked,
 * and falls back gracefully to a virtual floor plane in Lens Studio Preview where
 * real-world depth data is unavailable.
 */

export interface FloorPlacement {
  position: vec3
  rotation: quat
  isRealWorldHit: boolean
}

export class FloorPlaneDetector {
  private cameraTransform: Transform
  private scanReticleRoot: SceneObject
  private scanRingObj: SceneObject
  private scanInnerObj: SceneObject

  private hitTestSession: HitTestSession | null = null
  private worldQueryAvailable: boolean = false
  private isLocked: boolean = false
  private elapsed: number = 0
  private sampleTimer: number = 0
  private stableHitCount: number = 0
  private accumulatedPos: vec3 = vec3.zero()
  private lastValidHitPos: vec3 | null = null
  private onFloorLocked: (placement: FloorPlacement) => void

  // Tuning constants (cm)
  private readonly REQUIRED_STABLE_HITS = 4
  private readonly PREVIEW_FALLBACK_DELAY = 1.6
  private readonly SAMPLE_INTERVAL = 0.14

  constructor(
    parent: SceneObject,
    cameraObject: SceneObject,
    baseUnlitMat: Material,
    onFloorLocked: (placement: FloorPlacement) => void
  ) {
    this.cameraTransform = cameraObject.getTransform()
    this.onFloorLocked = onFloorLocked

    // Build scanning reticle visual
    this.scanReticleRoot = global.scene.createSceneObject("FloorScanReticle")
    this.scanReticleRoot.setParent(parent)

    const ringMat = ProceduralMeshFactory.makeUnlitMaterial(
      baseUnlitMat,
      new vec4(1.0, 1.0, 1.0, 0.55)
    )

    this.scanRingObj = ProceduralMeshFactory.createMeshObject(
      "ScanOuterRing",
      this.scanReticleRoot,
      ProceduralMeshFactory.getTorusMesh(0.035, 32, 8),
      ringMat
    )
    this.scanRingObj.getTransform().setLocalScale(new vec3(20, 20, 20))
    this.scanInnerObj = this.scanRingObj

    this.initWorldQuery()
  }

  private initWorldQuery(): void {
    try {
      const wqModule = require("LensStudio:WorldQueryModule") as WorldQueryModule
      if (wqModule) {
        const options = HitTestSessionOptions.create()
        options.filter = true
        this.hitTestSession = wqModule.createHitTestSessionWithOptions(options)
        this.hitTestSession.start()
        this.worldQueryAvailable = true
        print("[FloorPlaneDetector] WorldQueryModule HitTestSession started.")
      }
    } catch (e) {
      this.worldQueryAvailable = false
      print("[FloorPlaneDetector] WorldQueryModule unavailable (Preview mode); using virtual floor fallback.")
    }
  }

  public update(dt: number): void {
    if (this.isLocked) {
      return
    }

    this.elapsed += dt
    this.sampleTimer += dt

    // Subtle scanning reticle scale
    const pulse = 1.0 + Math.sin(this.elapsed * 4.0) * 0.04
    this.scanRingObj.getTransform().setLocalScale(new vec3(20 * pulse, 20 * pulse, 20 * pulse))

    // Position reticle smoothly in front/below camera if no hit yet
    if (!this.lastValidHitPos) {
      const virtualPos = this.computeVirtualFloorPosition()
      this.scanReticleRoot.getTransform().setWorldPosition(virtualPos)
    }

    // Perform WorldQuery hit test periodically
    if (this.worldQueryAvailable && this.hitTestSession && this.sampleTimer >= this.SAMPLE_INTERVAL) {
      this.sampleTimer = 0
      this.castFloorRay()
    }

    // Fallback for Lens Studio Preview / environments without depth mesh
    if (this.elapsed >= this.PREVIEW_FALLBACK_DELAY && this.stableHitCount === 0) {
      const virtualPos = this.computeVirtualFloorPosition()
      this.lockFloor(virtualPos, false)
    }
  }

  private castFloorRay(): void {
    if (!this.hitTestSession) {
      return
    }

    const camPos = this.cameraTransform.getWorldPosition()
    // Camera forward in Lens Studio is -Z (transform.back)
    const camForward = this.cameraTransform.back.normalize()
    // Aim slightly downward toward the floor/tabletop in front of the user
    const horizontalFwd = new vec3(camForward.x, 0, camForward.z)
    const dir =
      horizontalFwd.length > 0.05
        ? horizontalFwd.normalize().uniformScale(0.72).add(new vec3(0, -0.69, 0)).normalize()
        : new vec3(0, -0.75, -0.66).normalize()

    const rayStart = camPos.add(dir.uniformScale(15.0))
    const rayEnd = camPos.add(dir.uniformScale(320.0))

    try {
      this.hitTestSession.hitTest(rayStart, rayEnd, (hit: WorldQueryHitTestResult | null | undefined) => {
        if (this.isLocked || !hit) {
          return
        }
        // Accept only horizontal upward-facing floor/tabletop surfaces
        if (hit.normal.y < 0.85) {
          return
        }
        const hitPos = hit.position
        // Ensure surface is below eye level (at least 25cm below camera)
        if (hitPos.y > camPos.y - 20.0) {
          return
        }

        this.lastValidHitPos = hitPos
        this.scanReticleRoot.getTransform().setWorldPosition(hitPos)

        if (this.stableHitCount === 0) {
          this.accumulatedPos = hitPos
          this.stableHitCount = 1
        } else {
          const avg = this.accumulatedPos.uniformScale(1.0 / this.stableHitCount)
          if (avg.distance(hitPos) < 18.0) {
            this.accumulatedPos = this.accumulatedPos.add(hitPos)
            this.stableHitCount++
          } else {
            this.accumulatedPos = hitPos
            this.stableHitCount = 1
          }
        }

        if (this.stableHitCount >= this.REQUIRED_STABLE_HITS) {
          const finalPos = this.accumulatedPos.uniformScale(1.0 / this.stableHitCount)
          this.lockFloor(finalPos, true)
        }
      })
    } catch (e) {
      // Ignore transient hitTest errors
    }
  }

  private computeVirtualFloorPosition(): vec3 {
    const camPos = this.cameraTransform.getWorldPosition()
    const camForward = this.cameraTransform.back
    let flatFwd = new vec3(camForward.x, 0, camForward.z)
    if (flatFwd.length < 0.01) {
      flatFwd = new vec3(0, 0, -1)
    } else {
      flatFwd = flatFwd.normalize()
    }
    // Place comfortably in front and below camera (tabletop/floor reach)
    return new vec3(camPos.x + flatFwd.x * 95.0, camPos.y - 62.0, camPos.z + flatFwd.z * 95.0)
  }

  private lockFloor(floorPos: vec3, isRealWorldHit: boolean): void {
    if (this.isLocked) {
      return
    }
    this.isLocked = true
    this.scanReticleRoot.enabled = false

    if (this.hitTestSession) {
      try {
        this.hitTestSession.stop()
      } catch (e) {
        // Ignore stop errors
      }
    }

    // Orient playfield on XZ plane facing the user
    const camPos = this.cameraTransform.getWorldPosition()
    const toUser = new vec3(camPos.x - floorPos.x, 0, camPos.z - floorPos.z)
    let rot = quat.quatIdentity()
    if (toUser.length > 0.01) {
      const yaw = Math.atan2(toUser.x, toUser.z)
      rot = quat.fromEulerAngles(0, yaw, 0)
    }

    print(
      `[FloorPlaneDetector] Floor locked (${isRealWorldHit ? "WorldQuery" : "PreviewFallback"}) at (${floorPos.x.toFixed(1)}, ${floorPos.y.toFixed(1)}, ${floorPos.z.toFixed(1)})`
    )
    this.onFloorLocked({
      position: floorPos,
      rotation: rot,
      isRealWorldHit
    })
  }
}
