import {ProceduralMeshFactory} from "./ProceduralMeshFactory"

/**
 * FloatingScoreUI.ts (Minimal Visuals)
 * Clean, understated floating score counter without extra decorative bars or clutter.
 */

export class FloatingScoreUI {
  public readonly root: SceneObject
  private cameraTransform: Transform
  private cardRoot: SceneObject
  private scoreText: Text
  private statsText: Text
  private hintText: Text

  private currentScore: number = 0
  private towerCount: number = 0
  private splitCount: number = 0
  private popTimer: number = 0

  constructor(parent: SceneObject, cameraObject: SceneObject, baseUnlitMat: Material) {
    this.cameraTransform = cameraObject.getTransform()

    this.root = global.scene.createSceneObject("FloatingScoreUIRoot")
    this.root.setParent(parent)

    this.cardRoot = global.scene.createSceneObject("ScoreCard")
    this.cardRoot.setParent(this.root)

    // Subtle dark translucent pill backdrop
    const panelMat = ProceduralMeshFactory.makeUnlitMaterial(
      baseUnlitMat,
      new vec4(0.08, 0.09, 0.12, 0.65)
    )
    const boxMesh = ProceduralMeshFactory.getBoxMesh()
    const panel = ProceduralMeshFactory.createMeshObject("BackdropPanel", this.cardRoot, boxMesh, panelMat)
    panel.getTransform().setLocalScale(new vec3(34, 13, 0.5))

    this.scoreText = this.createWorldText(
      "ScoreValueText",
      "0",
      new vec3(0, 2.8, 0.45),
      44,
      new vec4(1.0, 1.0, 1.0, 1.0)
    )

    this.statsText = this.createWorldText(
      "StatsText",
      "0 / 6",
      new vec3(0, -1.5, 0.45),
      22,
      new vec4(0.85, 0.88, 0.92, 0.95)
    )

    this.hintText = this.createWorldText(
      "HintText",
      "Look at the hatch",
      new vec3(0, -4.6, 0.45),
      18,
      new vec4(0.75, 0.78, 0.82, 0.9)
    )
  }

  private createWorldText(
    name: string,
    initialText: string,
    localPos: vec3,
    size: number,
    color: vec4
  ): Text {
    const obj = global.scene.createSceneObject(name)
    obj.setParent(this.cardRoot)
    obj.getTransform().setLocalPosition(localPos)
    obj.getTransform().setLocalScale(new vec3(3.4, 3.4, 3.4))
    const txt = obj.createComponent("Component.Text") as Text
    txt.text = initialText
    txt.size = size
    txt.horizontalAlignment = HorizontalAlignment.Center
    txt.verticalAlignment = VerticalAlignment.Center
    txt.textFill.mode = TextFillMode.Solid
    txt.textFill.color = color
    return txt
  }

  public addScore(points: number, newTowerCount?: number, newSplitCount?: number): void {
    this.currentScore += points
    if (newTowerCount !== undefined) {
      this.towerCount = newTowerCount
    }
    if (newSplitCount !== undefined) {
      this.splitCount = newSplitCount
    }
    this.scoreText.text = `${this.currentScore}`
    this.statsText.text = `${this.towerCount} / 6`
    this.popTimer = 0.22
  }

  public setHint(hint: string): void {
    this.hintText.text = hint
  }

  public update(dt: number): void {
    if (this.popTimer > 0) {
      this.popTimer = Math.max(0, this.popTimer - dt)
      const u = this.popTimer / 0.22
      const s = 1.0 + Math.sin(u * Math.PI) * 0.10
      this.cardRoot.getTransform().setLocalScale(new vec3(s, s, s))
    } else {
      this.cardRoot.getTransform().setLocalScale(vec3.one())
    }

    const camPos = this.cameraTransform.getWorldPosition()
    const myPos = this.root.getTransform().getWorldPosition()
    const toCam = new vec3(camPos.x - myPos.x, 0, camPos.z - myPos.z)
    if (toCam.length > 0.05) {
      const yaw = Math.atan2(toCam.x, toCam.z)
      const targetRot = quat.fromEulerAngles(0, yaw, 0)
      const curRot = this.root.getTransform().getWorldRotation()
      this.root.getTransform().setWorldRotation(quat.slerp(curRot, targetRot, Math.min(1.0, dt * 6.0)))
    }
  }
}
