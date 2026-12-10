import {PopEffectManager} from "./PopEffectManager"
import {ProceduralMeshFactory} from "./ProceduralMeshFactory"
import {SpatialAudioManager} from "./SpatialAudioManager"
import {WORM_PALETTES, WormCreature, WormPalette, WormState} from "./WormCreature"

/**
 * TargetTowerZone.ts (Minimal Single-Size Colored Ghost Tower)
 * Clean circular target pad with 6 uniform-size stacked ghost cubes of distinct colors
 * so the player immediately sees which colored cube goes into which slot.
 */

interface BlueprintSlot {
  localPos: vec3
  palette: WormPalette
  filledBy: WormCreature | null
  ghostRoot: SceneObject
  ghostMat: Material
}

export class TargetTowerZone {
  public readonly root: SceneObject
  public readonly ZONE_RADIUS = 20.0

  private audio: SpatialAudioManager
  private popEffects: PopEffectManager
  private baseUnlitMat: Material

  private padRingMat: Material
  private blueprintSlots: BlueprintSlot[] = []
  private stackedWorms: WormCreature[] = []
  private highlightAmount: number = 0
  private heldColorName: string | null = null

  constructor(
    parent: SceneObject,
    basePBRMat: Material,
    baseUnlitMat: Material,
    audio: SpatialAudioManager,
    popEffects: PopEffectManager
  ) {
    this.audio = audio
    this.popEffects = popEffects
    this.baseUnlitMat = baseUnlitMat

    this.root = global.scene.createSceneObject("TargetTowerZoneRoot")
    this.root.setParent(parent)

    const cylMesh = ProceduralMeshFactory.getCylinderMesh(28)
    const torusMesh = ProceduralMeshFactory.getTorusMesh(0.035, 32, 8)

    const padMat = ProceduralMeshFactory.makePBRMaterial(
      basePBRMat,
      new vec4(0.24, 0.26, 0.30, 1.0),
      0.7,
      0.1
    )
    const basePad = ProceduralMeshFactory.createMeshObject("PedestalPad", this.root, cylMesh, padMat)
    basePad.getTransform().setLocalPosition(new vec3(0, 0.8, 0))
    basePad.getTransform().setLocalScale(new vec3(17.5, 1.6, 17.5))

    this.padRingMat = ProceduralMeshFactory.makeUnlitMaterial(
      baseUnlitMat,
      new vec4(0.85, 0.92, 0.95, 0.45)
    )
    const padRing = ProceduralMeshFactory.createMeshObject("TargetRing", this.root, torusMesh, this.padRingMat)
    padRing.getTransform().setLocalPosition(new vec3(0, 1.65, 0))
    padRing.getTransform().setLocalScale(new vec3(18.0, 18.0, 18.0))

    this.buildTowerGhostBlueprint()
  }

  private buildTowerGhostBlueprint(): void {
    const cubeSize = WormCreature.CUBE_SIZE
    const baseY = 1.65
    const gap = 0.15
    const boxMesh = ProceduralMeshFactory.getBoxMesh()

    // 6 uniform-size cubes stacked cleanly, each with a distinct translucent color
    for (let i = 0; i < WORM_PALETTES.length; i++) {
      const palette = WORM_PALETTES[i]
      const slotPos = new vec3(0, baseY + i * (cubeSize + gap), 0)

      const ghostRoot = global.scene.createSceneObject(`GhostSlot_${i}_${palette.name}`)
      ghostRoot.setParent(this.root)
      ghostRoot.getTransform().setLocalPosition(slotPos)

      const c = palette.body
      const ghostMat = ProceduralMeshFactory.makeUnlitMaterial(
        this.baseUnlitMat,
        new vec4(c.x, c.y, c.z, 0.32)
      )

      const ghostCube = ProceduralMeshFactory.createMeshObject("GhostCube", ghostRoot, boxMesh, ghostMat)
      ghostCube.getTransform().setLocalPosition(new vec3(0, cubeSize * 0.5, 0))
      ghostCube.getTransform().setLocalScale(new vec3(cubeSize, cubeSize, cubeSize))

      this.blueprintSlots.push({
        localPos: slotPos,
        palette,
        filledBy: null,
        ghostRoot,
        ghostMat
      })
    }
  }

  public getWorldPosition(): vec3 {
    return this.root.getTransform().getWorldPosition()
  }

  public getTowerCount(): number {
    return this.stackedWorms.length
  }

  public getTotalBlueprintSlots(): number {
    return this.blueprintSlots.length
  }

  public isTowerComplete(): boolean {
    for (let i = 0; i < this.blueprintSlots.length; i++) {
      if (!this.blueprintSlots[i].filledBy) {
        return false
      }
    }
    return true
  }

  /**
   * Returns an unfilled palette color from the tower so spawned creatures always match open slots.
   */
  public getUnfilledPalettes(): WormPalette[] {
    const open: WormPalette[] = []
    for (let i = 0; i < this.blueprintSlots.length; i++) {
      if (!this.blueprintSlots[i].filledBy) {
        open.push(this.blueprintSlots[i].palette)
      }
    }
    return open
  }

  public isPointInsideDropZone(worldPos: vec3): boolean {
    const center = this.getWorldPosition()
    const dx = worldPos.x - center.x
    const dz = worldPos.z - center.z
    const horizDist = Math.sqrt(dx * dx + dz * dz)
    const dy = worldPos.y - center.y
    return horizDist <= this.ZONE_RADIUS + 8.0 && dy >= -10.0 && dy <= 75.0
  }

  public setHighlighted(isHighlighted: boolean, heldColorName: string | null): void {
    this.highlightAmount = isHighlighted ? 1.0 : 0.0
    this.heldColorName = heldColorName
  }

  private findMatchingSlot(worm: WormCreature): BlueprintSlot | null {
    for (let i = 0; i < this.blueprintSlots.length; i++) {
      const slot = this.blueprintSlots[i]
      if (!slot.filledBy && slot.palette.name === worm.palette.name) {
        return slot
      }
    }
    return null
  }

  public stackWorm(
    worm: WormCreature
  ): {accepted: boolean; points: number; isComplete: boolean} {
    const slot = this.findMatchingSlot(worm)
    if (!slot) {
      return {accepted: false, points: 0, isComplete: this.isTowerComplete()}
    }

    const zonePos = this.getWorldPosition()
    const zoneRot = this.root.getTransform().getWorldRotation()
    const worldSlotPos = zonePos.add(zoneRot.multiplyVec3(slot.localPos))

    slot.filledBy = worm
    slot.ghostRoot.enabled = false

    const count = this.stackedWorms.length
    worm.state = WormState.STACKED
    worm.primaryHand = null
    worm.secondaryHand = null
    worm.holeIndex = -1
    worm.stackIndex = count
    worm.stackTargetPos = worldSlotPos
    worm.stackTargetRot = zoneRot
    worm.triggerBounce(-4.2)

    this.stackedWorms.push(worm)

    for (let i = 0; i < this.stackedWorms.length - 1; i++) {
      this.stackedWorms[i].triggerBounce(-1.8)
    }

    this.audio.playAt("towerStack", worldSlotPos, 0.85)
    this.popEffects.spawnPopBurst(worldSlotPos.add(new vec3(0, 3.5, 0)), worm.palette.body, 5, 0.7)

    const totalPts = 100 + count * 20
    const complete = this.isTowerComplete()
    if (complete) {
      this.audio.playAt("towerCelebrate", worldSlotPos.add(new vec3(0, 8.0, 0)), 0.95)
      this.popEffects.spawnCelebration(zonePos.add(new vec3(0, 32.0, 0)))
    }

    return {accepted: true, points: totalPts, isComplete: complete}
  }

  public update(_dt: number): void {
    const rPass = this.padRingMat.mainPass as any
    if (rPass && rPass.baseColor !== undefined) {
      rPass.baseColor =
        this.highlightAmount > 0.5
          ? new vec4(0.75, 1.0, 0.80, 0.85)
          : new vec4(0.85, 0.92, 0.95, 0.40)
    }

    for (let i = 0; i < this.blueprintSlots.length; i++) {
      const slot = this.blueprintSlots[i]
      if (slot.filledBy) {
        continue
      }

      const c = slot.palette.body
      const isMatch = this.heldColorName !== null && this.heldColorName === slot.palette.name
      const gPass = slot.ghostMat.mainPass as any
      if (gPass && gPass.baseColor !== undefined) {
        const alpha = isMatch ? 0.58 + this.highlightAmount * 0.16 : 0.30
        gPass.baseColor = new vec4(c.x, c.y, c.z, alpha)
      }
    }
  }
}
