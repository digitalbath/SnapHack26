import {ProceduralMeshFactory} from "./ProceduralMeshFactory"
import {SpatialAudioManager} from "./SpatialAudioManager"

/**
 * HatchController.ts (Seamless Sinusoidal Floor-Wave / "Blanket" Effect)
 * Deforms a continuous high-res floor-aligned MeshBuilder grid textured with the live
 * Device Camera Texture (Screen UV) so the real floor itself smoothly swells upward into
 * an organic sinusoidal arch/tunnel over the little voxel cube character, with zero seams
 * or cut edges where it meets the flat floor, and a subtle dashed circular tracking line
 * on the floor around the character.
 */

export enum HatchState {
  CLOSED_FLUSH = 0,
  ELEVATING = 1,
  OPEN_ELEVATED = 2,
  CLOSING = 3
}

export class HatchController {
  public readonly root: SceneObject
  public readonly deckRoot: SceneObject

  private cameraTransform: Transform
  private audio: SpatialAudioManager
  private onOpenedCallback: () => void
  private onClosedCallback: () => void

  private state: HatchState = HatchState.CLOSED_FLUSH
  private gazeProgress: number = 0
  private elevationProgress: number = 0
  private lookAwayTimer: number = 0
  private gazeSoundPlayed: boolean = false

  // Deformable sinusoidal wave grid
  private waveBuilder: MeshBuilder
  private waveObj: SceneObject
  private readonly GRID_X = 30
  private readonly GRID_Z = 22
  private readonly HALF_WIDTH = 36.0 // cm: seamless flat edges at x = +-36
  private readonly BACK_Z = -34.0 // cm: seamless flat edge behind character
  private readonly FRONT_Z = 9.5 // cm: sinusoidal arch lip opening toward player (+Z)
  private readonly WAVE_CREST_HEIGHT = 15.5 // cm: snug arch height over the 7.4 cm cube

  // Subtle floor visuals under the arch
  private shadowPitObj: SceneObject
  private dashGroup: SceneObject

  // Timings & gaze thresholds
  private readonly GAZE_DURATION = 0.35
  private readonly ELEVATE_DURATION = 0.50
  private readonly CLOSE_DURATION = 0.16
  private readonly LOOK_AWAY_GRACE = 0.0
  private readonly GAZE_OPEN_DOT = 0.968
  private readonly GAZE_STAY_OPEN_DOT = 0.955

  constructor(
    parent: SceneObject,
    cameraObject: SceneObject,
    basePBRMat: Material,
    baseUnlitMat: Material,
    realityPeelMat: Material,
    audio: SpatialAudioManager,
    onOpened: () => void,
    onClosed: () => void
  ) {
    this.cameraTransform = cameraObject.getTransform()
    this.audio = audio
    this.onOpenedCallback = onOpened
    this.onClosedCallback = onClosed

    this.root = global.scene.createSceneObject("FloorWaveRoot")
    this.root.setParent(parent)

    const cylMesh = ProceduralMeshFactory.getCylinderMesh(28)
    const boxMesh = ProceduralMeshFactory.getBoxMesh()

    // 1. Subtle soft interior shadow inside the sheltered opening beneath the wave crest
    const shadowMat = ProceduralMeshFactory.makeUnlitMaterial(
      baseUnlitMat,
      new vec4(0.04, 0.02, 0.06, 0.58)
    )
    this.shadowPitObj = ProceduralMeshFactory.createMeshObject("WaveInteriorShadow", this.root, cylMesh, shadowMat)
    this.shadowPitObj.getTransform().setLocalPosition(new vec3(0, 0.12, -2.0))
    this.shadowPitObj.getTransform().setLocalScale(new vec3(15.5, 0.12, 13.5))
    this.shadowPitObj.enabled = false

    // 2. Subtle dashed circular AR tracking line on the floor around the character
    this.dashGroup = global.scene.createSceneObject("DashedTrackingCircle")
    this.dashGroup.setParent(this.root)
    const dashMat = ProceduralMeshFactory.makeUnlitMaterial(
      baseUnlitMat,
      new vec4(0.92, 0.94, 0.98, 0.42)
    )
    const dashCount = 24
    const dashRadius = 11.2
    for (let i = 0; i < dashCount; i++) {
      const a = (i / dashCount) * Math.PI * 2
      const dash = ProceduralMeshFactory.createMeshObject(`TrackDash_${i}`, this.dashGroup, boxMesh, dashMat)
      dash.getTransform().setLocalPosition(new vec3(Math.cos(a) * dashRadius, 0.22, Math.sin(a) * dashRadius))
      dash.getTransform().setLocalRotation(quat.fromEulerAngles(0, -a, 0))
      dash.getTransform().setLocalScale(new vec3(0.32, 0.08, 1.45))
    }

    // 3. Continuous deformable sinusoidal floor-wave mesh (Screen-UV live camera feed)
    this.deckRoot = global.scene.createSceneObject("SinusoidalFloorWave")
    this.deckRoot.setParent(this.root)

    this.waveBuilder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    this.waveBuilder.topology = MeshTopology.Triangles
    this.waveBuilder.indexType = MeshIndexType.UInt16

    this.initWaveMesh()

    this.waveObj = global.scene.createSceneObject("FloorWaveMesh")
    this.waveObj.setParent(this.deckRoot)
    const rmv = this.waveObj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = this.waveBuilder.getMesh()
    rmv.mainMaterial = realityPeelMat
      ? realityPeelMat.clone()
      : ProceduralMeshFactory.makePBRMaterial(basePBRMat, new vec4(0.35, 0.22, 0.14, 1.0), 0.85, 0.02)
    // Only render the wave mesh while lifted so flat floor is 100% native real-world floor
    this.waveObj.enabled = false
  }

  private initWaveMesh(): void {
    const verts: number[] = []
    const indices: number[] = []
    const cols = this.GRID_X + 1
    const rows = this.GRID_Z + 1

    for (let iz = 0; iz <= this.GRID_Z; iz++) {
      const vz = iz / this.GRID_Z
      const z = this.BACK_Z + vz * (this.FRONT_Z - this.BACK_Z)
      for (let ix = 0; ix <= this.GRID_X; ix++) {
        const ux = ix / this.GRID_X
        const x = -this.HALF_WIDTH + ux * (this.HALF_WIDTH * 2.0)
        verts.push(x, 0.0, z, 0.0, 1.0, 0.0, ux, vz)
      }
    }

    for (let iz = 0; iz < this.GRID_Z; iz++) {
      for (let ix = 0; ix < this.GRID_X; ix++) {
        const a = iz * cols + ix
        const b = a + 1
        const c = a + cols
        const d = c + 1
        indices.push(a, c, b)
        indices.push(b, c, d)
      }
    }

    this.waveBuilder.appendVerticesInterleaved(verts)
    this.waveBuilder.appendIndices(indices)
    this.waveBuilder.updateMesh()
  }

  /**
   * Computes smooth sinusoidal floor-blanket elevation y(x, z) for amplitude in [0, 1].
   * Zero along x = +-HALF_WIDTH and z = BACK_Z, rising into an organic sinusoidal arch/tunnel
   * at z = FRONT_Z so the character sits snugly inside the sheltered opening.
   */
  private sampleWaveHeight(x: number, z: number, amp: number): number {
    if (amp <= 0.0001) {
      return 0.0
    }
    const archHalfW = this.HALF_WIDTH * 0.88
    const ax = Math.min(1.0, Math.abs(x) / archHalfW)
    // Smooth C1-continuous sinusoidal bell along X (0 at edges, 1 at center)
    const bellX = 0.5 * (1.0 + Math.cos(Math.PI * ax))

    // Smooth sinusoidal swell along Z from flat back (BACK_Z -> 0) to arch crest at front (FRONT_Z -> 1)
    const tz = Math.max(0.0, Math.min(1.0, (z - this.BACK_Z) / (this.FRONT_Z - this.BACK_Z)))
    const swellZ = 0.5 * (1.0 - Math.cos(Math.PI * Math.pow(tz, 0.85)))

    // Subtle secondary organic ripple in the blanket behind the crest
    const ripple = 1.0 + 0.08 * Math.sin(tz * Math.PI * 2.0) * bellX

    return this.WAVE_CREST_HEIGHT * amp * bellX * swellZ * ripple
  }

  private updateWaveGeometry(amp: number): void {
    const cols = this.GRID_X + 1
    const eps = 0.8

    for (let iz = 0; iz <= this.GRID_Z; iz++) {
      const vz = iz / this.GRID_Z
      const z = this.BACK_Z + vz * (this.FRONT_Z - this.BACK_Z)
      for (let ix = 0; ix <= this.GRID_X; ix++) {
        const ux = ix / this.GRID_X
        const x = -this.HALF_WIDTH + ux * (this.HALF_WIDTH * 2.0)

        const y = this.sampleWaveHeight(x, z, amp)
        // Finite-difference normal for smooth organic curvature
        const yL = this.sampleWaveHeight(x - eps, z, amp)
        const yR = this.sampleWaveHeight(x + eps, z, amp)
        const yB = this.sampleWaveHeight(x, z - eps, amp)
        const yF = this.sampleWaveHeight(x, z + eps, amp)

        const dx = (yR - yL) / (2.0 * eps)
        const dz = (yF - yB) / (2.0 * eps)
        const invLen = 1.0 / Math.sqrt(dx * dx + 1.0 + dz * dz)
        const nx = -dx * invLen
        const ny = invLen
        const nz = -dz * invLen

        const idx = iz * cols + ix
        this.waveBuilder.setVertexInterleaved(idx, [x, y, z, nx, ny, nz, ux, vz])
      }
    }

    this.waveBuilder.updateMesh()
  }

  public getState(): HatchState {
    return this.state
  }

  public isOpen(): boolean {
    return this.state === HatchState.OPEN_ELEVATED
  }

  public getUnderPanelHoleWorldPosition(): vec3 {
    return this.root.getTransform().getWorldPosition().add(new vec3(0, 0.25, 0))
  }

  private getGazeDot(): number {
    const camPos = this.cameraTransform.getWorldPosition()
    const camFwd = this.cameraTransform.back.normalize()
    const hatchFocus = this.root.getTransform().getWorldPosition().add(new vec3(0, 6.0, 0))
    const toHatch = hatchFocus.sub(camPos)
    const dist = toHatch.length
    if (dist < 10.0 || dist > 420.0) {
      return -1.0
    }
    return camFwd.dot(toHatch.normalize())
  }

  private applyElevationVisuals(t: number): void {
    const clamped = Math.max(0.0, Math.min(1.0, t))
    const eased = clamped * clamped * (3.0 - 2.0 * clamped)

    const isLifted = clamped > 0.01
    this.waveObj.enabled = isLifted
    this.shadowPitObj.enabled = clamped > 0.05

    if (isLifted) {
      this.updateWaveGeometry(eased)
    }
  }

  public update(dt: number): void {
    const gazeDot = this.getGazeDot()

    if (this.state === HatchState.CLOSED_FLUSH) {
      if (gazeDot > this.GAZE_OPEN_DOT) {
        if (!this.gazeSoundPlayed && this.gazeProgress < 0.15) {
          this.gazeSoundPlayed = true
          this.audio.playAt("gazeLock", this.root.getTransform().getWorldPosition(), 0.5)
        }
        this.gazeProgress = Math.min(1.0, this.gazeProgress + dt / this.GAZE_DURATION)
        if (this.gazeProgress >= 1.0) {
          this.startElevating()
        }
      } else {
        this.gazeProgress = Math.max(0.0, this.gazeProgress - dt * 1.4)
        if (this.gazeProgress <= 0.02) {
          this.gazeSoundPlayed = false
        }
      }
    } else if (this.state === HatchState.ELEVATING) {
      if (gazeDot < this.GAZE_STAY_OPEN_DOT) {
        this.lookAwayTimer += dt
        if (this.lookAwayTimer >= this.LOOK_AWAY_GRACE) {
          this.startClosing()
          return
        }
      } else {
        this.lookAwayTimer = 0
      }

      this.elevationProgress = Math.min(1.0, this.elevationProgress + dt / this.ELEVATE_DURATION)
      this.applyElevationVisuals(this.elevationProgress)

      if (this.elevationProgress >= 1.0) {
        this.state = HatchState.OPEN_ELEVATED
        this.lookAwayTimer = 0
        this.onOpenedCallback()
      }
    } else if (this.state === HatchState.OPEN_ELEVATED) {
      if (gazeDot < this.GAZE_STAY_OPEN_DOT) {
        this.lookAwayTimer += dt
        if (this.lookAwayTimer >= this.LOOK_AWAY_GRACE) {
          this.startClosing()
        }
      } else {
        this.lookAwayTimer = 0
      }
    } else if (this.state === HatchState.CLOSING) {
      this.elevationProgress = Math.max(0.0, this.elevationProgress - dt / this.CLOSE_DURATION)
      this.applyElevationVisuals(this.elevationProgress)

      if (this.elevationProgress <= 0.0) {
        this.state = HatchState.CLOSED_FLUSH
        this.gazeProgress = 0
        this.gazeSoundPlayed = false
        this.lookAwayTimer = 0
      }
    }
  }

  private startElevating(): void {
    // Orient wave arch opening directly toward the player's viewing angle
    const camPos = this.cameraTransform.getWorldPosition()
    const myPos = this.root.getTransform().getWorldPosition()
    const toCam = new vec3(camPos.x - myPos.x, 0, camPos.z - myPos.z)
    if (toCam.length > 0.05) {
      const yaw = Math.atan2(toCam.x, toCam.z)
      this.root.getTransform().setWorldRotation(quat.fromEulerAngles(0, yaw, 0))
    }

    this.state = HatchState.ELEVATING
    this.lookAwayTimer = 0
    this.audio.playAt("hydraulicRise", this.root.getTransform().getWorldPosition(), 0.7)
  }

  private startClosing(): void {
    this.state = HatchState.CLOSING
    this.lookAwayTimer = 0
    this.gazeProgress = 0
    this.gazeSoundPlayed = false
    this.onClosedCallback()
  }
}
