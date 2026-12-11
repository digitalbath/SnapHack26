/**
 * SkinBatch — draws many independently moving pieces in ONE draw call.
 *
 * Every piece is baked into a single skinned mesh and bound 100% to its own bone (an empty SceneObject).
 * Move / rotate / scale a piece by setting its bone's transform; scale 0 hides it. The bones' inverse
 * bind matrices are identity and the mesh sits at the world origin, so a piece's vertices are simply
 * expressed in its bone's local space.
 *
 * Vertex layout (18 floats): position(3) normal(3) texture0(2) texture1(2) color(4) boneData(4).
 * Keep each batch under ~100 bones.
 */
export const BATCH_STRIDE = 18

export interface PieceGeo {
  /** position(3) normal(3) uv0(2) per vertex */
  verts: number[]
  idx: number[]
  /** optional per-vertex uv1 (2 per vertex); overrides the per-piece uv1 */
  uv1?: number[]
}

export class SkinBatch {
  readonly root: SceneObject
  private skin: Skin
  private rmv: RenderMeshVisual
  private data: number[] = []
  private idx: number[] = []
  private bones: SceneObject[] = []
  private names: string[] = []

  constructor(name: string, material: Material, parent: SceneObject = null) {
    this.root = global.scene.createSceneObject(name)
    if (parent) this.root.setParent(parent)
    const rt = this.root.getTransform()
    rt.setWorldPosition(vec3.zero())
    rt.setWorldRotation(quat.quatIdentity())
    rt.setWorldScale(vec3.one())
    this.skin = this.root.createComponent('Component.Skin') as Skin
    const vis = global.scene.createSceneObject(name + '_Mesh')
    vis.setParent(this.root)
    this.rmv = vis.createComponent('Component.RenderMeshVisual') as RenderMeshVisual
    this.rmv.addMaterial(material)
    const p = material.mainPass
    // bind pose sits at the origin: never cull
    p.frustumCullMode = FrustumCullMode.UserDefinedAABB
    p.frustumCullMin = new vec3(-1e5, -1e5, -1e5)
    p.frustumCullMax = new vec3(1e5, 1e5, 1e5)
  }

  get count(): number {
    return this.bones.length
  }

  /** Keep the batch root at the world origin even when it is parented under a moving object. */
  pinToOrigin(): void {
    const rt = this.root.getTransform()
    rt.setWorldPosition(vec3.zero())
    rt.setWorldRotation(quat.quatIdentity())
    rt.setWorldScale(vec3.one())
  }

  /**
   * Add one piece. `geo` is in the piece's local space. `uv1` and `color` are per-piece shader data.
   * `bone` lets you reuse an existing SceneObject as the bone (e.g. a node in a hierarchy); otherwise a
   * new empty object under the batch root is created. Returns the bone.
   */
  add(geo: PieceGeo, uv1: number[], color: number[], bone: SceneObject = null): SceneObject {
    const i = this.bones.length
    if (!bone) {
      bone = global.scene.createSceneObject('Bone_' + i)
      bone.setParent(this.root)
    }
    const name = this.root.name + '_b' + i
    const b = i + 0.5
    const n = geo.verts.length / 8
    const base = this.data.length / BATCH_STRIDE
    for (let v = 0; v < n; v++) {
      const o = v * 8
      const g = geo.verts
      const u1 = geo.uv1 ? geo.uv1[v * 2] : uv1[0]
      const u2 = geo.uv1 ? geo.uv1[v * 2 + 1] : uv1[1]
      this.data.push(g[o], g[o + 1], g[o + 2], g[o + 3], g[o + 4], g[o + 5], g[o + 6], g[o + 7], u1, u2, color[0], color[1], color[2], color[3], b, b, 0, 0)
    }
    for (const k of geo.idx) this.idx.push(base + k)
    this.bones.push(bone)
    this.names.push(name)
    return bone
  }

  build(): void {
    const mb = new MeshBuilder([
      { name: 'position', components: 3 },
      { name: 'normal', components: 3, normalized: true },
      { name: 'texture0', components: 2 },
      { name: 'texture1', components: 2 },
      { name: 'color', components: 4 },
      { name: 'boneData', components: 4 },
    ])
    mb.topology = MeshTopology.Triangles
    mb.indexType = MeshIndexType.UInt16
    const nv = this.data.length / BATCH_STRIDE
    if (nv > 65535) console.error('[SkinBatch] ' + this.root.name + ': ' + nv + ' vertices exceeds the UInt16 index limit')
    mb.appendVerticesInterleaved(this.data)
    mb.appendIndices(this.idx)
    this.skin.clearBones()
    this.bones.forEach((o, i) => this.skin.setSkinBone(this.names[i], o))
    mb.setBones(
      this.names,
      this.names.map(() => mat4.identity()),
    )
    mb.updateMesh()
    this.rmv.mesh = mb.getMesh()
    this.rmv.setSkin(this.skin)
  }

  get visual(): RenderMeshVisual {
    return this.rmv
  }
}

/** Unit cube faces for a box of `size` centred at the origin, with HoloBoxBatch face data per vertex. */
export function boxPiece(size: vec3, center: vec3 = vec3.zero()): PieceGeo {
  const h = size.uniformScale(0.5)
  const verts: number[] = []
  const idx: number[] = []
  const uv1: number[] = []
  // each face: normal axis, u axis, v axis
  const faces: [vec3, vec3, vec3][] = [
    [new vec3(1, 0, 0), new vec3(0, 0, 1), new vec3(0, 1, 0)],
    [new vec3(-1, 0, 0), new vec3(0, 0, 1), new vec3(0, 1, 0)],
    [new vec3(0, 1, 0), new vec3(1, 0, 0), new vec3(0, 0, 1)],
    [new vec3(0, -1, 0), new vec3(1, 0, 0), new vec3(0, 0, 1)],
    [new vec3(0, 0, 1), new vec3(1, 0, 0), new vec3(0, 1, 0)],
    [new vec3(0, 0, -1), new vec3(1, 0, 0), new vec3(0, 1, 0)],
  ]
  for (const [n, u, v] of faces) {
    const hn = Math.abs(n.dot(h))
    const hu = Math.abs(u.dot(h))
    const hv = Math.abs(v.dot(h))
    const o = verts.length / 8
    for (const [su, sv] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const p = center.add(n.uniformScale(hn)).add(u.uniformScale(su * hu)).add(v.uniformScale(sv * hv))
      verts.push(p.x, p.y, p.z, n.x, n.y, n.z, su * hu, sv * hv)
      uv1.push(hu, hv)
    }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3)
  }
  return { verts, idx, uv1 }
}
