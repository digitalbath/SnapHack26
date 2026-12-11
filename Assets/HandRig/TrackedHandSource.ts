/**
 * TrackedHandSource — real hand joints from Specs hand tracking, set up exactly the way
 * SpectaclesInteractionKit's TrackedHand does it (Providers/HandInputData/TrackedHand.ts + Keypoint.ts):
 *
 *   - one ObjectTracking3D per hand, living under the world camera (tracking output is camera-relative)
 *   - objectIndex 0, trackingMode = Attachment  (ProportionsAndPose only drives a bound skinned rig and
 *     leaves free attachment points without world positions — that is what broke the old version)
 *   - one attachment point per landmark of SIK's JOINT_HIERARCHY:
 *       wrist
 *         wrist_to_thumb  > thumb-0 > thumb-1 > thumb-2 > thumb-3
 *         wrist_to_index  > index-0 > index-1 > index-2 > index-3
 *         wrist_to_mid    > mid-0   > mid-1   > mid-2   > mid-3
 *         wrist_to_ring   > ring-0  > ring-1  > ring-2  > ring-3
 *         wrist_to_pinky  > pinky-0 > pinky-1 > pinky-2 > pinky-3
 *     (0 = knuckle, 3 = tip; same names HandRigFX / FistStrikes use)
 *
 * The trackers can be assigned in the Inspector (scene objects with ObjectTracking3D + Hand Tracking
 * asset), or left empty with only the assets assigned: then they are created under the camera like SIK.
 */
export type TrackedSide = 'left' | 'right'

type JointNode = { name: string; children: JointNode[] }

function chain(names: string[]): JointNode[] {
  if (names.length === 0) return []
  return [{ name: names[0], children: chain(names.slice(1)) }]
}

const FINGERS = ['thumb', 'index', 'mid', 'ring', 'pinky']

/** SIK Joints.ts JOINT_HIERARCHY (children of the rig root). */
export const JOINT_HIERARCHY: JointNode[] = [
  {
    name: 'wrist',
    children: FINGERS.map((f) => ({ name: 'wrist_to_' + f, children: chain([0, 1, 2, 3].map((k) => f + '-' + k)) })),
  },
]

function flatten(nodes: JointNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    out.push(n.name)
    flatten(n.children, out)
  }
  return out
}
export const TRACKED_JOINTS = flatten(JOINT_HIERARCHY)

@component
export class TrackedHandSource extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint('Object Tracking 3D using the LEFT hand tracking asset (should sit under the camera). Leave empty to create one from Left Asset')
  leftTracker: ObjectTracking3D

  @input
  @allowUndefined
  @hint('Object Tracking 3D using the RIGHT hand tracking asset (should sit under the camera). Leave empty to create one from Right Asset')
  rightTracker: ObjectTracking3D

  @input
  @allowUndefined
  @hint('Used only when Left Tracker is empty')
  leftAsset: Asset

  @input
  @allowUndefined
  @hint('Used only when Right Tracker is empty')
  rightAsset: Asset

  @input
  @hint('Log tracking found/lost and joint setup')
  debugLogs: boolean = false

  private trackers: { [side: string]: ObjectTracking3D } = {}
  private joints: { [side: string]: { [name: string]: Transform } } = { left: {}, right: {} }

  onAwake(): void {
    this.setup('left', this.leftTracker, this.leftAsset)
    this.setup('right', this.rightTracker, this.rightAsset)
  }

  private findCamera(): SceneObject | null {
    const visit = (o: SceneObject): SceneObject | null => {
      if (o.getComponent('Component.Camera')) return o
      for (let i = 0; i < o.getChildrenCount(); i++) {
        const hit = visit(o.getChild(i))
        if (hit) return hit
      }
      return null
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const cam = visit(global.scene.getRootObject(i))
      if (cam) return cam
    }
    return null
  }

  private setup(side: TrackedSide, tracker: ObjectTracking3D, asset: Asset): void {
    if (!tracker) {
      if (!asset) {
        console.warn('[TrackedHandSource] no ' + side + ' tracker or tracking asset assigned')
        return
      }
      // same as SIK TrackedHand: owner object under the camera with its own ObjectTracking3D
      const owner = global.scene.createSceneObject(side === 'left' ? 'LeftHandTrackingOwner' : 'RightHandTrackingOwner')
      const cam = this.findCamera()
      if (cam) owner.setParent(cam)
      tracker = owner.createComponent('Component.ObjectTracking3D') as ObjectTracking3D
      tracker.trackingAsset = asset as any
    } else if (!this.underCamera(tracker.getSceneObject())) {
      console.warn('[TrackedHandSource] ' + side + ' tracker is not under the camera: hand joints will be offset (SIK parents it to the camera)')
    }

    tracker.objectIndex = 0
    tracker.trackingMode = ObjectTracking3D.TrackingMode.Attachment
    tracker.onTrackingStarted = () => {
      if (this.debugLogs) console.log('[TrackedHandSource] ' + side + ' hand found')
    }
    tracker.onTrackingLost = () => {
      if (this.debugLogs) console.log('[TrackedHandSource] ' + side + ' hand lost')
    }
    this.trackers[side] = tracker

    let n = 0
    for (const name of TRACKED_JOINTS) {
      try {
        const o = tracker.createAttachmentPoint(name)
        if (o) {
          o.name = 'Joint_' + side + '_' + name
          this.joints[side][name] = o.getTransform()
          n++
        }
      } catch (e) {
        console.warn('[TrackedHandSource] ' + side + ' joint "' + name + '" unavailable: ' + e)
      }
    }
    if (n < TRACKED_JOINTS.length) console.warn('[TrackedHandSource] ' + side + ': ' + n + '/' + TRACKED_JOINTS.length + ' joints')
    else if (this.debugLogs) console.log('[TrackedHandSource] ' + side + ': ' + n + ' joints attached (Attachment mode)')
  }

  private underCamera(o: SceneObject): boolean {
    for (let p = o.getParent(); p; p = p.getParent()) if (p.getComponent('Component.Camera')) return true
    return false
  }

  getJoint(side: TrackedSide, name: string): Transform | null {
    return this.joints[side][name] || null
  }

  isTracked(side: TrackedSide): boolean {
    const t = this.trackers[side]
    return !!t && t.isTracking()
  }

  anyTracked(): boolean {
    return this.isTracked('left') || this.isTracked('right')
  }

  /** SIK TrackedHand.getPalmCenter: mean of index knuckle, pinky knuckle and wrist_to_mid. */
  getPalmCenter(side: TrackedSide): vec3 | null {
    const a = this.joints[side]['index-0']
    const b = this.joints[side]['pinky-0']
    const c = this.joints[side]['wrist_to_mid']
    if (!a || !b || !c || !this.isTracked(side)) return null
    return a.getWorldPosition().add(b.getWorldPosition()).add(c.getWorldPosition()).uniformScale(1 / 3)
  }
}
