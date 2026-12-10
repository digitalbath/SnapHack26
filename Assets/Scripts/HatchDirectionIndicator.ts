import {ProceduralMeshFactory} from "./ProceduralMeshFactory"

/**
 * HatchDirectionIndicator.ts (Minimal Off-Screen FOV Edge Indicator)
 * Shows a clean, minimal icon + directional arrow on the edge of the user's FOV
 * whenever the tracked target leaves the field of view:
 * - "hatch": small circle (matching the wooden hatch) + arrow
 * - "tower": small 3-cube stacked tower silhouette + arrow
 */

export type IndicatorIconKind = "hatch" | "tower"

export class HatchDirectionIndicator {
  public readonly root: SceneObject
  private cameraTransform: Transform
  private targetTransform: Transform

  private iconMats: Array<{mat: Material; color: vec3; baseAlpha: number}> = []
  private arrowRoot: SceneObject
  private arrowMat: Material

  private currentAlpha: number = 0

  private readonly FOV_THRESHOLD_DOT = 0.89
  private readonly HUD_DISTANCE_CM = 75.0
  private readonly EDGE_RADIUS_CM = 15.0

  constructor(
    parent: SceneObject,
    cameraObject: SceneObject,
    targetObject: SceneObject,
    baseUnlitMat: Material,
    kind: IndicatorIconKind = "hatch"
  ) {
    this.cameraTransform = cameraObject.getTransform()
    this.targetTransform = targetObject.getTransform()

    this.root = global.scene.createSceneObject(
      kind === "tower" ? "TowerDirectionIndicator" : "HatchDirectionIndicator"
    )
    this.root.setParent(parent)

    const boxMesh = ProceduralMeshFactory.getBoxMesh()
    const cylMesh = ProceduralMeshFactory.getCylinderMesh(24)

    if (kind === "hatch") {
      // Minimal subtle circle outline matching the reality veil circle
      const ringColor = new vec3(1.0, 1.0, 1.0)
      const ringMat = ProceduralMeshFactory.makeUnlitMaterial(baseUnlitMat, new vec4(1.0, 1.0, 1.0, 0.0))
      const ring = ProceduralMeshFactory.createMeshObject(
        "HatchMiniRing",
        this.root,
        ProceduralMeshFactory.getTorusMesh(0.10, 24, 8),
        ringMat
      )
      ring.getTransform().setLocalRotation(quat.fromEulerAngles(Math.PI * 0.5, 0, 0))
      ring.getTransform().setLocalScale(new vec3(1.5, 1.5, 1.5))
      this.iconMats.push({mat: ringMat, color: ringColor, baseAlpha: 0.88})
    } else {
      // Simple minimal 3-cube stacked tower shape
      const towerColor = new vec3(0.95, 0.97, 1.0)
      const towerMat = ProceduralMeshFactory.makeUnlitMaterial(baseUnlitMat, new vec4(0.95, 0.97, 1.0, 0.0))
      this.iconMats.push({mat: towerMat, color: towerColor, baseAlpha: 0.9})

      const tiers: Array<{y: number; w: number; h: number}> = [
        {y: -1.25, w: 2.2, h: 1.05},
        {y: -0.05, w: 1.65, h: 1.0},
        {y: 1.05, w: 1.15, h: 0.95}
      ]
      for (let i = 0; i < tiers.length; i++) {
        const t = tiers[i]
        const cube = ProceduralMeshFactory.createMeshObject(`TowerIconCube_${i}`, this.root, boxMesh, towerMat)
        cube.getTransform().setLocalPosition(new vec3(0, t.y, 0))
        cube.getTransform().setLocalScale(new vec3(t.w, t.h, 0.35))
      }
    }

    // Minimal clean chevron arrow (pointing along local +X, rotated toward target direction)
    this.arrowRoot = global.scene.createSceneObject("DirectionArrow")
    this.arrowRoot.setParent(this.root)
    this.arrowMat = ProceduralMeshFactory.makeUnlitMaterial(baseUnlitMat, new vec4(1.0, 1.0, 1.0, 0.0))

    const topArm = ProceduralMeshFactory.createMeshObject("ArrowTop", this.arrowRoot, boxMesh, this.arrowMat)
    topArm.getTransform().setLocalPosition(new vec3(0, 0.38, 0))
    topArm.getTransform().setLocalRotation(quat.fromEulerAngles(0, 0, -Math.PI * 0.25))
    topArm.getTransform().setLocalScale(new vec3(1.15, 0.26, 0.2))

    const botArm = ProceduralMeshFactory.createMeshObject("ArrowBot", this.arrowRoot, boxMesh, this.arrowMat)
    botArm.getTransform().setLocalPosition(new vec3(0, -0.38, 0))
    botArm.getTransform().setLocalRotation(quat.fromEulerAngles(0, 0, Math.PI * 0.25))
    botArm.getTransform().setLocalScale(new vec3(1.15, 0.26, 0.2))

    this.root.enabled = false
  }

  public update(dt: number): void {
    const camPos = this.cameraTransform.getWorldPosition()
    const camFwd = this.cameraTransform.back.normalize()
    const camRight = this.cameraTransform.right.normalize()
    const camUp = this.cameraTransform.up.normalize()

    const targetPos = this.targetTransform.getWorldPosition()
    const toTarget = targetPos.sub(camPos)
    if (toTarget.length < 1.0) {
      this.root.enabled = false
      return
    }

    const dirToTarget = toTarget.normalize()
    const isOutOfView = camFwd.dot(dirToTarget) < this.FOV_THRESHOLD_DOT

    const targetAlpha = isOutOfView ? 1.0 : 0.0
    this.currentAlpha += (targetAlpha - this.currentAlpha) * Math.min(1.0, dt * 10.0)

    if (this.currentAlpha < 0.02) {
      this.root.enabled = false
      return
    }
    this.root.enabled = true

    let projX = dirToTarget.dot(camRight)
    let projY = dirToTarget.dot(camUp)
    const projLen = Math.sqrt(projX * projX + projY * projY)
    if (projLen < 0.001) {
      projX = 1.0
      projY = 0.0
    } else {
      projX /= projLen
      projY /= projLen
    }

    const hudCenter = camPos.add(camFwd.uniformScale(this.HUD_DISTANCE_CM))
    const offset = camRight
      .uniformScale(projX * this.EDGE_RADIUS_CM)
      .add(camUp.uniformScale(projY * this.EDGE_RADIUS_CM * 0.72))

    this.root.getTransform().setWorldPosition(hudCenter.add(offset))
    this.root.getTransform().setWorldRotation(this.cameraTransform.getWorldRotation())

    // Position and rotate the arrow on the outer edge of the icon pointing in (projX, projY)
    const arrowAngle = Math.atan2(projY, projX)
    this.arrowRoot.getTransform().setLocalPosition(new vec3(projX * 2.6, projY * 2.6, 0.1))
    this.arrowRoot.getTransform().setLocalRotation(quat.fromEulerAngles(0, 0, arrowAngle))

    const a = this.currentAlpha
    for (let i = 0; i < this.iconMats.length; i++) {
      const item = this.iconMats[i]
      const pass = item.mat.mainPass as any
      if (pass && pass.baseColor !== undefined) {
        pass.baseColor = new vec4(item.color.x, item.color.y, item.color.z, item.baseAlpha * a)
      }
    }

    const aPass = this.arrowMat.mainPass as any
    if (aPass && aPass.baseColor !== undefined) {
      aPass.baseColor = new vec4(1.0, 1.0, 1.0, 0.95 * a)
    }
  }
}
