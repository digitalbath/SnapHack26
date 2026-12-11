// From Max's SpecsHack inventory (Hack26/src/SpecsHack). Combined lens changes are marked "Combined:".
import WorldCameraFinderProvider from "InteractionKit.lspkg/Providers/CameraProvider/WorldCameraFinderProvider"
import {HandInputData} from "InteractionKit.lspkg/Providers/HandInputData/HandInputData"
import TrackedHand, {PalmState} from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import {InventoryPanel} from "./InventoryPanel"

/**
 * Wrist-menu behaviour for the inventory: turn an open palm toward your face and the panel
 * appears beside that hand, on the side toward your other hand, and eases after it.
 * Turn the palm away or close the hand and it hides; if the hand loses tracking it starts hiding at once.
 * Showing and hiding fade opacity (fadeSeconds, ease-out); if the hand comes back
 * mid-fade, it fades back in. It stays on the hand it is on until it has fully faded
 * out, so the other hand can use it without it jumping across. It never hides while a
 * tile is being held or dragged out.
 * Lives on the panel's parent and moves that parent; the panel sits at local zero.
 * In the editor (no hand tracking) the panel just stays in front of the camera.
 */
@component
export class InventoryHandFollow extends BaseScriptComponent {
  @input panel: InventoryPanel
  @input @hint("Palm center to panel center, sideways toward the other hand, cm") sideOffset: number = 16
  @input @hint("Catch-up time constant, s (0 = locked to the hand)") smoothing: number = 0.1
  @input @hint("Extra tilt toward your eyes on top of the palm's tilt, degrees (never past facing you)") tiltTowardYou: number = 15
  @input @hint("Frames an open palm must face you before the panel shows") showFrames: number = 3
  @input @hint("Frames the palm must be turned away / closed before the panel hides") hideFrames: number = 3
  @input @hint("Fade in / fade out time, s (ease-out)") fadeSeconds: number = 0.3
  @input @hint("Editor only (no hand tracking): distance in front of the camera, cm") editorDistance: number = 55

  private hands: TrackedHand[] = [] // [left, right]
  private facingFrames = [0, 0]
  private active = -1 // index into hands, -1 = hidden
  private awayFrames = 0
  private opacity = 0
  private fade = {from: 0, to: 0, time: 0, duration: 0}
  private cam = WorldCameraFinderProvider.getInstance()
  /** Combined: GameFlow sets this during the fight, so the panel stays away */
  static suppressed = false

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.start())
  }

  private start() {
    if (!this.panel) {
      print("[Inventory] InventoryHandFollow: panel input not wired")
      return
    }
    if (global.deviceInfoSystem.isEditor()) {
      this.placeInFrontOfCamera()
      return
    }
    const data = HandInputData.getInstance()
    this.hands = [data.getHand("left"), data.getHand("right")]
    // Hide on the first update, not here: the panel must run its own start (frame, first fetch) while enabled.
    this.createEvent("UpdateEvent").bind(() => this.tick())
  }

  private tick() {
    this.hands.forEach((h, i) => (this.facingFrames[i] = this.openFacing(h, true) ? this.facingFrames[i] + 1 : 0))

    if (this.active < 0) {
      const next = this.facingFrames.findIndex((n) => n >= this.showFrames)
      if (next >= 0) {
        this.active = next
        this.awayFrames = 0
        this.follow(true) // appear at the hand, don't fly in from the last spot
      }
    }

    let show = false
    if (this.active >= 0) {
      const hand = this.hands[this.active]
      if (!hand.isTracked()) {
        this.awayFrames = this.hideFrames // lost: fade out now; on return the palm must face you again
      } else {
        this.awayFrames = this.openFacing(hand, false) ? 0 : this.awayFrames + 1
        show = this.awayFrames < this.hideFrames
        this.follow(false)
      }
    }
    if (InventoryHandFollow.suppressed) show = false
    if (this.panel.busy) show = true

    this.fadeToward(show ? 1 : 0)
    if (!show && this.opacity === 0) this.active = -1 // fully gone: either hand can summon it now
    this.panel.carryHand = this.active // Combined
    const enabled = this.opacity > 0
    if (this.panel.sceneObject.enabled !== enabled) this.panel.sceneObject.enabled = enabled
  }

  /** Ease-out fade toward target; a reversal mid-fade starts from the current opacity. */
  private fadeToward(target: number) {
    const f = this.fade
    if (target !== f.to) {
      f.from = this.opacity
      f.to = target
      f.time = 0
      f.duration = Math.max(0, this.fadeSeconds) * Math.abs(target - this.opacity)
    }
    if (this.opacity === target) return
    f.time += getDeltaTime()
    const x = f.duration > 0 ? Math.min(1, f.time / f.duration) : 1
    const eased = 1 - Math.pow(1 - x, 3) // ease-out cubic
    this.opacity = x >= 1 ? target : f.from + (target - f.from) * eased
    this.panel.opacity = this.opacity
  }

  /**
   * Places the panel beside the pinky side of the palm (with the palm toward your face the
   * thumb points outward, so the pinky side is toward the other hand), upright and facing
   * you, tilted to match the palm.
   */
  /**
   * Palm toward the Specs (within 40°) and hand open. Showing needs a clearly flat hand;
   * staying shown only needs it not to be closed, so the in-between state doesn't flicker it.
   */
  private openFacing(hand: TrackedHand, toShow: boolean): boolean {
    if (!hand.isFacingCamera()) return false
    const state = hand.palmState
    return toShow ? state === PalmState.Flat : state !== PalmState.Closed
  }

  private follow(snap: boolean) {
    const hand = this.hands[this.active]
    const palm = hand.getPalmCenter()
    if (!palm) return // hand lost for a moment: hold the last spot
    const wrist = hand.wrist.position
    const fingers = hand.middleKnuckle.position.sub(wrist).normalize() // panel up
    const pinkySide = hand.pinkyKnuckle.position.sub(hand.indexKnuckle.position).normalize()
    // Out of the palm (toward your face): left = pinky x fingers, right = fingers x pinky.
    const normal = (this.active === 0 ? pinkySide.cross(fingers) : fingers.cross(pinkySide)).normalize()
    const inward = pinkySide.sub(fingers.uniformScale(pinkySide.dot(fingers))).normalize() // in-plane, pinky side
    const targetPos = palm.add(inward.uniformScale(this.sideOffset))

    // Only the tilt (pitch, panel X axis) follows the palm: the panel stays level (no roll)
    // and turned toward your head (yaw), leaning back/forward as far as the palm does.
    const toHead = this.cam.getWorldPosition().sub(targetPos)
    const flat = new vec3(toHead.x, 0, toHead.z)
    if (flat.length < 1e-3) return
    const facing = flat.normalize()
    const palmPitch = Math.asin(Math.max(-1, Math.min(1, normal.y)))
    // Lean from the palm's tilt toward the tilt that faces your eyes, by at most tiltTowardYou.
    const headPitch = Math.asin(Math.max(-1, Math.min(1, toHead.normalize().y)))
    const maxLean = (Math.max(0, this.tiltTowardYou) * Math.PI) / 180
    const pitch = palmPitch + Math.max(-maxLean, Math.min(maxLean, headPitch - palmPitch))
    const front = facing.uniformScale(Math.cos(pitch)).add(vec3.up().uniformScale(Math.sin(pitch)))
    const up = vec3.up().uniformScale(Math.cos(pitch)).sub(facing.uniformScale(Math.sin(pitch)))
    const targetRot = quat.lookAt(front, up) // front (+Z) toward you, tilted like the palm

    const t = this.getTransform()
    if (snap || this.smoothing <= 0) {
      t.setWorldPosition(targetPos)
      t.setWorldRotation(targetRot)
      return
    }
    const a = 1 - Math.exp(-getDeltaTime() / this.smoothing)
    t.setWorldPosition(vec3.lerp(t.getWorldPosition(), targetPos, a))
    t.setWorldRotation(quat.slerp(t.getWorldRotation(), targetRot, a))
  }

  private placeInFrontOfCamera() {
    const cam = this.cam.getTransform()
    const view = cam.back // the camera looks down its local −Z
    view.y = 0
    if (view.length < 0.001) return
    const dir = view.normalize()
    const t = this.getTransform()
    t.setWorldPosition(cam.getWorldPosition().add(dir.uniformScale(this.editorDistance)).add(new vec3(0, -5, 0)))
    t.setWorldRotation(quat.lookAt(dir.uniformScale(-1), vec3.up())) // front (+Z) toward the user
  }
}
