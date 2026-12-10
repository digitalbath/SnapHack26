import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {ProceduralMeshFactory} from "./ProceduralMeshFactory"

/**
 * WormCreature.ts (Minimal Single Cube)
 * Cute, colorful single-cube creature with simple blinking eyes.
 */

export enum WormState {
  IN_HOLE = 0,
  PULLING = 1,
  HELD_ONE_HAND = 2,
  HELD_TWO_HANDS = 3,
  FREE_PHYSICS = 4,
  STACKED = 5
}

export interface WormPalette {
  name: string
  body: vec3
  accent: vec3
  cheek: vec3
}

export const WORM_PALETTES: WormPalette[] = [
  {name: "Coral", body: new vec3(0.95, 0.40, 0.46), accent: new vec3(1.0, 0.68, 0.72), cheek: new vec3(1.0, 0.25, 0.38)},
  {name: "Sunny", body: new vec3(0.98, 0.80, 0.24), accent: new vec3(1.0, 0.92, 0.58), cheek: new vec3(1.0, 0.52, 0.35)},
  {name: "Mint", body: new vec3(0.30, 0.84, 0.60), accent: new vec3(0.64, 0.98, 0.82), cheek: new vec3(1.0, 0.55, 0.62)},
  {name: "Sky", body: new vec3(0.34, 0.70, 0.98), accent: new vec3(0.66, 0.89, 1.0), cheek: new vec3(1.0, 0.52, 0.65)},
  {name: "Lavender", body: new vec3(0.72, 0.50, 0.96), accent: new vec3(0.89, 0.74, 1.0), cheek: new vec3(1.0, 0.48, 0.68)},
  {name: "Tangerine", body: new vec3(0.98, 0.56, 0.26), accent: new vec3(1.0, 0.78, 0.54), cheek: new vec3(1.0, 0.35, 0.42)}
]

export class WormCreature {
  public readonly id: number
  public readonly root: SceneObject
  public readonly bodyRoot: SceneObject
  public readonly palette: WormPalette
  public readonly isMini: boolean
  public readonly baseScale: number
  public readonly interactable: Interactable

  public static readonly CUBE_SIZE = 7.4

  public state: WormState = WormState.IN_HOLE
  public holeIndex: number = -1
  public primaryHand: "left" | "right" | "interactor" | null = null
  public secondaryHand: "left" | "right" | null = null
  public twoHandInitialDist: number = 0
  public stretchAmount: number = 0
  public stretchTickCooldown: number = 0

  public velocity: vec3 = vec3.zero()
  public lastWorldPos: vec3 = vec3.zero()
  private squashSpring: number = 0
  private squashVel: number = 0
  private animPhase: number
  private blinkTimer: number
  private isBlinking: boolean = false

  public stackTargetPos: vec3 = vec3.zero()
  public stackTargetRot: quat = quat.quatIdentity()
  public stackIndex: number = -1

  private leftEyeObj: SceneObject
  private rightEyeObj: SceneObject

  constructor(
    id: number,
    parent: SceneObject,
    basePBRMat: Material,
    palette: WormPalette,
    isMini: boolean,
    holeIndex: number
  ) {
    this.id = id
    this.palette = palette
    this.isMini = isMini
    this.baseScale = isMini ? 0.62 : 1.0
    this.holeIndex = holeIndex
    this.animPhase = Math.random() * Math.PI * 2
    this.blinkTimer = 1.5 + Math.random() * 3.0

    this.root = global.scene.createSceneObject(isMini ? `MiniCube_${id}` : `BigCube_${id}`)
    this.root.setParent(parent)

    this.bodyRoot = global.scene.createSceneObject("CubeBody")
    this.bodyRoot.setParent(this.root)
    this.bodyRoot.getTransform().setLocalScale(new vec3(this.baseScale, this.baseScale, this.baseScale))

    const collider = this.root.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    shape.radius = isMini ? 6.0 : 9.0
    collider.shape = shape
    collider.intangible = true

    this.interactable = this.root.createComponent(Interactable.getTypeName()) as Interactable

    const bodyCol = isMini
      ? new vec4(
          palette.body.x * 0.72 + 0.28,
          palette.body.y * 0.72 + 0.28,
          palette.body.z * 0.72 + 0.28,
          1.0
        )
      : new vec4(palette.body.x, palette.body.y, palette.body.z, 1.0)

    const bodyMat = ProceduralMeshFactory.makePBRMaterial(basePBRMat, bodyCol, 0.35, 0.04)
    const eyeWhiteMat = ProceduralMeshFactory.makePBRMaterial(basePBRMat, new vec4(0.98, 0.98, 1.0, 1.0), 0.2, 0.0)
    const pupilMat = ProceduralMeshFactory.makePBRMaterial(basePBRMat, new vec4(0.06, 0.07, 0.10, 1.0), 0.15, 0.05)

    const boxMesh = ProceduralMeshFactory.getBoxMesh()
    const s = WormCreature.CUBE_SIZE

    // Single clean cube resting on y = 0 (center at y = s/2)
    const cube = ProceduralMeshFactory.createMeshObject("MainCube", this.bodyRoot, boxMesh, bodyMat)
    cube.getTransform().setLocalPosition(new vec3(0, s * 0.5, 0))
    cube.getTransform().setLocalScale(new vec3(s, s, s))

    // Simple minimal square eyes on the front (+Z) face
    this.leftEyeObj = this.createEye("LeftEye", cube, boxMesh, eyeWhiteMat, pupilMat, new vec3(-0.22, 0.12, 0.51))
    this.rightEyeObj = this.createEye("RightEye", cube, boxMesh, eyeWhiteMat, pupilMat, new vec3(0.22, 0.12, 0.51))
  }

  private createEye(
    name: string,
    cube: SceneObject,
    boxMesh: RenderMesh,
    whiteMat: Material,
    pupilMat: Material,
    localPos: vec3
  ): SceneObject {
    const eye = ProceduralMeshFactory.createMeshObject(name, cube, boxMesh, whiteMat)
    eye.getTransform().setLocalPosition(localPos)
    eye.getTransform().setLocalScale(new vec3(0.18, 0.18, 0.06))

    const pupil = ProceduralMeshFactory.createMeshObject(`${name}_Pupil`, eye, boxMesh, pupilMat)
    pupil.getTransform().setLocalPosition(new vec3(0, 0, 0.55))
    pupil.getTransform().setLocalScale(new vec3(0.55, 0.55, 0.45))
    return eye
  }

  public triggerBounce(impulse: number): void {
    this.squashVel += impulse
  }

  public getWorldPosition(): vec3 {
    return this.root.getTransform().getWorldPosition()
  }

  public getCenterWorldPosition(): vec3 {
    const pos = this.root.getTransform().getWorldPosition()
    return pos.add(new vec3(0, WormCreature.CUBE_SIZE * 0.5 * this.baseScale, 0))
  }

  public setWorldPosition(pos: vec3): void {
    this.root.getTransform().setWorldPosition(pos)
  }

  public setWorldRotation(rot: quat): void {
    this.root.getTransform().setWorldRotation(rot)
  }

  public getStackHeight(): number {
    return WormCreature.CUBE_SIZE * this.baseScale
  }

  public update(dt: number, floorY: number): boolean {
    let bouncedOnFloor = false
    this.animPhase += dt * (this.isMini ? 5.0 : 3.8)

    if (this.stretchTickCooldown > 0) {
      this.stretchTickCooldown = Math.max(0, this.stretchTickCooldown - dt)
    }

    const stiffness = 170.0
    const damping = 11.5
    const accel = -stiffness * this.squashSpring - damping * this.squashVel
    this.squashVel += accel * dt
    this.squashSpring += this.squashVel * dt
    const clampedSquash = Math.max(-0.35, Math.min(0.42, this.squashSpring))

    // Periodic blinking
    this.blinkTimer -= dt
    if (this.blinkTimer <= 0) {
      if (this.isBlinking) {
        this.isBlinking = false
        this.blinkTimer = 2.0 + Math.random() * 3.5
      } else {
        this.isBlinking = true
        this.blinkTimer = 0.12
      }
    }
    const eyeScaleY = this.isBlinking ? 0.03 : 0.18
    this.leftEyeObj.getTransform().setLocalScale(new vec3(0.18, eyeScaleY, 0.06))
    this.rightEyeObj.getTransform().setLocalScale(new vec3(0.18, eyeScaleY, 0.06))

    const stretchExtra = this.state === WormState.HELD_TWO_HANDS ? this.stretchAmount : 0
    const sy = this.baseScale * (1.0 + clampedSquash + stretchExtra * 0.85)
    const sxz = this.baseScale / Math.sqrt(Math.max(0.45, 1.0 + clampedSquash + stretchExtra * 0.55))
    this.bodyRoot.getTransform().setLocalScale(new vec3(sxz, sy, sxz))

    if (this.state === WormState.FREE_PHYSICS) {
      const gravity = -220.0
      this.velocity = new vec3(this.velocity.x * 0.985, this.velocity.y + gravity * dt, this.velocity.z * 0.985)
      let pos = this.getWorldPosition().add(this.velocity.uniformScale(dt))

      if (pos.y <= floorY) {
        pos = new vec3(pos.x, floorY, pos.z)
        if (Math.abs(this.velocity.y) > 18.0) {
          this.velocity = new vec3(this.velocity.x * 0.75, Math.abs(this.velocity.y) * 0.62, this.velocity.z * 0.75)
          this.triggerBounce(-3.8)
          bouncedOnFloor = true
        } else {
          this.velocity = new vec3(this.velocity.x * 0.82, 0, this.velocity.z * 0.82)
        }
      }
      this.setWorldPosition(pos)
    } else if (this.state === WormState.STACKED) {
      const curPos = this.getWorldPosition()
      const nextPos = vec3.lerp(curPos, this.stackTargetPos, Math.min(1.0, dt * 11.0))
      this.setWorldPosition(nextPos)

      const curRot = this.root.getTransform().getWorldRotation()
      this.setWorldRotation(quat.slerp(curRot, this.stackTargetRot, Math.min(1.0, dt * 9.0)))
    }

    return bouncedOnFloor
  }

  public destroy(): void {
    this.root.destroy()
  }
}
