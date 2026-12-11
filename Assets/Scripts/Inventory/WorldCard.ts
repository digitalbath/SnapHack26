// From Max's SpecsHack inventory (Hack26/src/SpecsHack). Combined lens changes are marked "Combined:".
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {InteractableManipulation} from "InteractionKit.lspkg/Components/Interaction/InteractableManipulation/InteractableManipulation"
import WorldCameraFinderProvider from "InteractionKit.lspkg/Providers/CameraProvider/WorldCameraFinderProvider"
import TrackedHand, {PalmState} from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import {IMAGE_MATERIAL_ASSET} from "UIKit.lspkg/Scripts/Utility/Assets"

const OPEN_PALM_FRAMES = 5 // consecutive Flat frames before a finger-held card drops

/**
 * A cutout copy floating in the world, spawned from the inventory.
 *  - followPoint(): tracks a point every frame (pinch-drag out of the panel) until release().
 *  - attachToFinger(): rides on the index fingertip until that hand opens its palm.
 * Once released it stays put and can be grabbed and moved again with a pinch.
 */
@component
export class WorldCard extends BaseScriptComponent {
  private size = 15
  private follow: (() => vec3 | null) | null = null
  private hand: TrackedHand | null = null
  private sawClosedHand = false
  private flatFrames = 0
  private collider: ColliderComponent
  private interactable: Interactable
  private manipulation: InteractableManipulation
  private cameraProvider = WorldCameraFinderProvider.getInstance()
  /** Combined: the inventory item this card is a copy of */
  item: any = null
  /** Combined: called when a card is let go; return true to take it over (e.g. fly it into a stand slot) */
  static onReleased: ((card: WorldCard) => boolean) | null = null
  private fly: {from: vec3; to: vec3; t: number; seconds: number; done: () => void} | null = null

  /** Creates a card at the scene root (never inside the scroll window, which would clip it). */
  static spawn(
    texture: Texture,
    size: number,
    position: vec3,
    layer: LayerSet,
    model: {mesh: RenderMesh; material: Material} | null = null
  ): WorldCard {
    const obj = global.scene.createSceneObject("WorldCard")
    obj.layer = layer
    obj.getTransform().setWorldPosition(position)

    // child 0 is always the photo (GameFlow reads its texture for the slot); hidden when the 3D model shows
    const visual = global.scene.createSceneObject("Image")
    visual.layer = layer
    visual.setParent(obj)
    visual.getTransform().setLocalScale(new vec3(size, size, 1))
    const image = visual.createComponent("Component.Image") as Image
    image.mainMaterial = IMAGE_MATERIAL_ASSET.clone()
    image.mainPass.baseTex = texture
    image.stretchMode = StretchMode.Fit

    const card = obj.createComponent(WorldCard.getTypeName()) as WorldCard
    if (model && model.mesh) {
      visual.enabled = false
      card.spinner = WorldCard.buildModel(obj, layer, model, size)
    }
    card.setup(size)
    return card
  }

  /** Combined: spins the 3D model slowly while it's held */
  private spinner: SceneObject | null = null

  /** The item's 3D model, centred and fitted into a size-cm cube */
  private static buildModel(parent: SceneObject, layer: LayerSet, model: {mesh: RenderMesh; material: Material}, size: number): SceneObject {
    const spin = global.scene.createSceneObject("Model")
    spin.layer = layer
    spin.setParent(parent)
    const inner = global.scene.createSceneObject("Mesh")
    inner.layer = layer
    inner.setParent(spin)
    const v = inner.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    v.mesh = model.mesh
    v.mainMaterial = model.material
    const lo = model.mesh.aabbMin
    const hi = model.mesh.aabbMax
    const ext = Math.max(1e-4, hi.x - lo.x, hi.y - lo.y, hi.z - lo.z)
    const k = size / ext
    const c = lo.add(hi).uniformScale(0.5)
    spin.getTransform().setLocalScale(new vec3(k, k, k))
    inner.getTransform().setLocalPosition(c.uniformScale(-1))
    return spin
  }

  private setup(size: number) {
    this.size = size
    // Collider first: the Interactable registers against it in its own onAwake.
    this.collider = this.sceneObject.createComponent("Physics.ColliderComponent") as ColliderComponent
    const box = Shape.createBoxShape()
    box.size = new vec3(size, size, 1)
    this.collider.shape = box
    this.interactable = this.sceneObject.createComponent(Interactable.getTypeName()) as Interactable
    this.manipulation = this.sceneObject.createComponent(InteractableManipulation.getTypeName()) as InteractableManipulation
    this.setGrabbable(false)
    this.faceCamera()
    this.createEvent("UpdateEvent").bind(() => this.tick())
  }

  /** Moves with `point` every frame until release(). */
  followPoint(point: () => vec3 | null) {
    this.hand = null
    this.follow = point
    this.setGrabbable(false)
  }

  /** Rides on the hand's index fingertip until the palm opens, then drops there. */
  attachToFinger(hand: TrackedHand) {
    this.hand = hand
    this.sawClosedHand = false
    this.flatFrames = 0
    this.follow = () => {
      if (!hand.isTracked()) return null
      // sit on top of the fingertip instead of covering it
      return hand.indexTip.position.add(vec3.up().uniformScale(this.size * 0.5))
    }
    this.setGrabbable(false)
  }

  /** True while riding on a fingertip (attachToFinger, palm not opened yet). */
  get onFinger(): boolean {
    return this.hand !== null
  }

  /** Leaves the card where it is, grabbable. */
  release() {
    this.follow = null
    this.hand = null
    if (WorldCard.onReleased && WorldCard.onReleased(this)) return
    this.setGrabbable(true)
  }

  /** Combined: shrink into `to` over `seconds`, then call done and remove the card */
  flyTo(to: vec3, seconds: number, done: () => void) {
    this.follow = null
    this.hand = null
    this.setGrabbable(false)
    this.fly = {from: this.getTransform().getWorldPosition(), to, t: 0, seconds: Math.max(0.05, seconds), done}
  }

  private tick() {
    if (this.spinner) {
      const t = this.spinner.getTransform()
      t.setLocalRotation(quat.angleAxis(getTime() * 0.9, vec3.up()))
    }
    if (this.fly) {
      const f = this.fly
      f.t += getDeltaTime()
      const x = Math.min(1, f.t / f.seconds)
      const e = x * x * (3 - 2 * x)
      const t = this.getTransform()
      t.setWorldPosition(vec3.lerp(f.from, f.to, e))
      t.setLocalScale(vec3.one().uniformScale(Math.max(0.05, 1 - 0.85 * e)))
      if (x >= 1) {
        this.fly = null
        f.done()
        this.sceneObject.destroy()
      }
      return
    }
    if (!this.follow) return
    const p = this.follow()
    if (p) {
      this.getTransform().setWorldPosition(p)
      this.faceCamera()
    }
    if (this.hand && this.hand.isTracked()) {
      // Arm on a non-flat hand first (you poke with a pointing hand), so a hand that
      // was already flat at poke time doesn't drop the card on the next frame.
      if (this.hand.palmState !== PalmState.Flat) {
        this.sawClosedHand = true
        this.flatFrames = 0
      } else if (this.sawClosedHand && ++this.flatFrames >= OPEN_PALM_FRAMES) {
        print("[Inventory] palm open, dropped card at " + this.getTransform().getWorldPosition())
        this.release()
      }
    }
  }

  private faceCamera() {
    const t = this.getTransform()
    const toCamera = this.cameraProvider.getWorldPosition().sub(t.getWorldPosition())
    toCamera.y = 0 // stay upright
    if (toCamera.length > 0.001) t.setWorldRotation(quat.lookAt(toCamera.normalize(), vec3.up()))
  }

  private setGrabbable(on: boolean) {
    // Off while following, so the hand carrying it can't poke or grab it.
    this.collider.enabled = on
    this.interactable.enabled = on
    this.manipulation.enabled = on
  }
}
