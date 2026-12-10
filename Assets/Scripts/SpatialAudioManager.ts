/**
 * SpatialAudioManager.ts
 * Plays 3D spatialized sound effects at arbitrary world positions using a pooled set of
 * AudioComponents with spatialAudio (position + distance attenuation) enabled.
 */

export type SoundEffectKey =
  | "gazeLock"
  | "hydraulicRise"
  | "wormPull"
  | "wormStretch"
  | "wormSplit"
  | "towerStack"
  | "towerCelebrate"

export interface SpatialAudioTracks {
  gazeLock: AudioTrackAsset | null
  hydraulicRise: AudioTrackAsset | null
  wormPull: AudioTrackAsset | null
  wormStretch: AudioTrackAsset | null
  wormSplit: AudioTrackAsset | null
  towerStack: AudioTrackAsset | null
  towerCelebrate: AudioTrackAsset | null
}

export class SpatialAudioManager {
  private pool: Array<{obj: SceneObject; comp: AudioComponent}> = []
  private poolIndex: number = 0
  private tracks: SpatialAudioTracks
  private root: SceneObject

  constructor(parent: SceneObject, tracks: SpatialAudioTracks, poolSize: number = 8) {
    this.tracks = tracks
    this.root = global.scene.createSceneObject("SpatialAudioPool")
    this.root.setParent(parent)

    for (let i = 0; i < poolSize; i++) {
      const obj = global.scene.createSceneObject(`SpatialSFX_${i}`)
      obj.setParent(this.root)
      const comp = obj.createComponent("Component.AudioComponent") as AudioComponent
      try {
        comp.spatialAudio.enabled = true
        comp.spatialAudio.positionEffect.enabled = true
        comp.spatialAudio.distanceEffect.enabled = true
      } catch (e) {
        // Fallback cleanly if preview audio engine limits a spatial property
      }
      this.pool.push({obj, comp})
    }
  }

  public playAt(key: SoundEffectKey, worldPos: vec3, volume: number = 0.85): void {
    const track = this.tracks[key]
    if (!track || this.pool.length === 0) {
      return
    }

    const slot = this.pool[this.poolIndex]
    this.poolIndex = (this.poolIndex + 1) % this.pool.length

    slot.obj.getTransform().setWorldPosition(worldPos)
    if (slot.comp.isPlaying()) {
      slot.comp.stop(false)
    }
    slot.comp.audioTrack = track
    slot.comp.volume = volume
    slot.comp.play(1)
  }
}
