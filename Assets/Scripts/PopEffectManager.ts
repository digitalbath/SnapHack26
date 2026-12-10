import {ProceduralMeshFactory} from "./ProceduralMeshFactory"

/**
 * PopEffectManager.ts (Minimal Visuals)
 * Lightweight, crisp cube-puff pop bursts on split/pull/stack without heavy particle spam.
 */

interface ParticleItem {
  obj: SceneObject
  mat: Material
  baseColor: vec3
  pos: vec3
  vel: vec3
  age: number
  lifetime: number
  baseScale: number
}

export class PopEffectManager {
  private root: SceneObject
  private baseUnlitMat: Material
  private particles: ParticleItem[] = []

  constructor(parent: SceneObject, baseUnlitMat: Material) {
    this.baseUnlitMat = baseUnlitMat
    this.root = global.scene.createSceneObject("PopEffectsRoot")
    this.root.setParent(parent)
  }

  public spawnPopBurst(
    worldPos: vec3,
    primaryColor: vec3,
    particleCount: number = 6,
    radiusScale: number = 0.85
  ): void {
    const boxMesh = ProceduralMeshFactory.getBoxMesh()
    const count = Math.min(8, Math.max(4, Math.round(particleCount * 0.5)))

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35
      const elev = 0.35 + Math.random() * 0.65
      const speed = (22.0 + Math.random() * 20.0) * radiusScale
      const vel = new vec3(
        Math.cos(angle) * speed * (1.0 - elev * 0.3),
        speed * elev,
        Math.sin(angle) * speed * (1.0 - elev * 0.3)
      )

      const pMat = ProceduralMeshFactory.makeUnlitMaterial(
        this.baseUnlitMat,
        new vec4(primaryColor.x, primaryColor.y, primaryColor.z, 0.9)
      )
      const pObj = ProceduralMeshFactory.createMeshObject("PopCube", this.root, boxMesh, pMat)
      pObj.getTransform().setWorldPosition(worldPos)
      const s = (1.1 + Math.random() * 0.6) * radiusScale
      pObj.getTransform().setLocalScale(new vec3(s, s, s))

      this.particles.push({
        obj: pObj,
        mat: pMat,
        baseColor: primaryColor,
        pos: worldPos,
        vel: vel,
        age: 0,
        lifetime: 0.38 + Math.random() * 0.16,
        baseScale: s
      })
    }
  }

  public spawnCelebration(worldPos: vec3): void {
    this.spawnPopBurst(worldPos, new vec3(1.0, 0.9, 0.45), 8, 1.1)
  }

  public update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]
      p.age += dt
      const u = p.age / p.lifetime
      if (u >= 1.0) {
        p.obj.destroy()
        this.particles.splice(i, 1)
        continue
      }

      p.vel = new vec3(p.vel.x * 0.95, p.vel.y - 110.0 * dt, p.vel.z * 0.95)
      p.pos = p.pos.add(p.vel.uniformScale(dt))
      p.obj.getTransform().setWorldPosition(p.pos)

      const s = p.baseScale * Math.max(0.05, 1.0 - u)
      p.obj.getTransform().setLocalScale(new vec3(s, s, s))
      const pass = p.mat.mainPass as any
      if (pass && pass.baseColor !== undefined) {
        pass.baseColor = new vec4(p.baseColor.x, p.baseColor.y, p.baseColor.z, (1.0 - u) * 0.9)
      }
    }
  }
}
