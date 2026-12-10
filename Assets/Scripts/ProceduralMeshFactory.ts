/**
 * ProceduralMeshFactory.ts
 * Generates clean, smooth procedural RenderMeshes using Lens Studio's MeshBuilder
 * and provides helper utilities for cloning PBR/Unlit materials with custom colors.
 */

export class ProceduralMeshFactory {
  private static sphereCache: Map<string, RenderMesh> = new Map()
  private static cylinderCache: Map<string, RenderMesh> = new Map()
  private static torusCache: Map<string, RenderMesh> = new Map()
  private static boxCache: RenderMesh | null = null

  /**
   * Creates a PBR material clone with baseColor, roughness, metallic, and optional emissive.
   */
  public static makePBRMaterial(
    baseMat: Material,
    color: vec4,
    roughness: number = 0.45,
    metallic: number = 0.05,
    emissive?: vec3
  ): Material {
    const mat = baseMat.clone()
    const pass = mat.mainPass as any
    if (pass) {
      if (pass.baseColor !== undefined) {
        pass.baseColor = color
      }
      if (pass.roughness !== undefined) {
        pass.roughness = roughness
      }
      if (pass.metallic !== undefined) {
        pass.metallic = metallic
      }
      if (emissive && pass.emissiveColor !== undefined) {
        pass.emissiveColor = emissive
      }
    }
    return mat
  }

  /**
   * Creates an Unlit glowing/transparent material clone.
   */
  public static makeUnlitMaterial(baseUnlitMat: Material, color: vec4): Material {
    const mat = baseUnlitMat.clone()
    const pass = mat.mainPass as any
    if (pass) {
      if (pass.baseColor !== undefined) {
        pass.baseColor = color
      }
    }
    return mat
  }

  /**
   * Helper to attach a RenderMeshVisual with mesh and material to a new child SceneObject.
   */
  public static createMeshObject(
    name: string,
    parent: SceneObject,
    mesh: RenderMesh,
    material: Material
  ): SceneObject {
    const obj = global.scene.createSceneObject(name)
    obj.setParent(parent)
    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = mesh
    rmv.mainMaterial = material
    return obj
  }

  /**
   * Generates a UV sphere of unit radius (diameter = 2).
   */
  public static getSphereMesh(latSegments: number = 14, lonSegments: number = 18): RenderMesh {
    const key = `${latSegments}x${lonSegments}`
    const cached = this.sphereCache.get(key)
    if (cached) {
      return cached
    }

    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []

    for (let lat = 0; lat <= latSegments; lat++) {
      const v = lat / latSegments
      const theta = v * Math.PI
      const sinTheta = Math.sin(theta)
      const cosTheta = Math.cos(theta)

      for (let lon = 0; lon <= lonSegments; lon++) {
        const u = lon / lonSegments
        const phi = u * Math.PI * 2
        const x = Math.cos(phi) * sinTheta
        const y = cosTheta
        const z = Math.sin(phi) * sinTheta
        verts.push(x, y, z, x, y, z, u, v)
      }
    }

    const row = lonSegments + 1
    for (let lat = 0; lat < latSegments; lat++) {
      for (let lon = 0; lon < lonSegments; lon++) {
        const a = lat * row + lon
        const b = a + row
        const c = b + 1
        const d = a + 1
        indices.push(a, d, b)
        indices.push(d, c, b)
      }
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    const mesh = builder.getMesh()
    this.sphereCache.set(key, mesh)
    return mesh
  }

  /**
   * Generates a Y-aligned cylinder of radius 1, height 1 (from y = -0.5 to +0.5), with top/bottom caps.
   */
  public static getCylinderMesh(radialSegments: number = 28): RenderMesh {
    const key = `${radialSegments}`
    const cached = this.cylinderCache.get(key)
    if (cached) {
      return cached
    }

    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []

    // Side wall
    for (let i = 0; i <= radialSegments; i++) {
      const u = i / radialSegments
      const a = u * Math.PI * 2
      const nx = Math.cos(a)
      const nz = Math.sin(a)
      // Bottom ring
      verts.push(nx, -0.5, nz, nx, 0, nz, u, 0)
      // Top ring
      verts.push(nx, 0.5, nz, nx, 0, nz, u, 1)
    }
    for (let i = 0; i < radialSegments; i++) {
      const base = i * 2
      indices.push(base, base + 1, base + 2)
      indices.push(base + 2, base + 1, base + 3)
    }

    // Top cap (+Y)
    const topCenterIdx = verts.length / 8
    verts.push(0, 0.5, 0, 0, 1, 0, 0.5, 0.5)
    for (let i = 0; i <= radialSegments; i++) {
      const a = (i / radialSegments) * Math.PI * 2
      const x = Math.cos(a)
      const z = Math.sin(a)
      verts.push(x, 0.5, z, 0, 1, 0, 0.5 + x * 0.5, 0.5 + z * 0.5)
    }
    for (let i = 0; i < radialSegments; i++) {
      indices.push(topCenterIdx, topCenterIdx + 1 + i + 1, topCenterIdx + 1 + i)
    }

    // Bottom cap (-Y)
    const botCenterIdx = verts.length / 8
    verts.push(0, -0.5, 0, 0, -1, 0, 0.5, 0.5)
    for (let i = 0; i <= radialSegments; i++) {
      const a = (i / radialSegments) * Math.PI * 2
      const x = Math.cos(a)
      const z = Math.sin(a)
      verts.push(x, -0.5, z, 0, -1, 0, 0.5 + x * 0.5, 0.5 + z * 0.5)
    }
    for (let i = 0; i < radialSegments; i++) {
      indices.push(botCenterIdx, botCenterIdx + 1 + i, botCenterIdx + 1 + i + 1)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    const mesh = builder.getMesh()
    this.cylinderCache.set(key, mesh)
    return mesh
  }

  /**
   * Generates a horizontal torus lying in the XZ plane, majorRadius = 1, minorRadius = tubeRatio.
   */
  public static getTorusMesh(
    tubeRatio: number = 0.08,
    majorSegments: number = 32,
    minorSegments: number = 12
  ): RenderMesh {
    const key = `${tubeRatio.toFixed(3)}_${majorSegments}_${minorSegments}`
    const cached = this.torusCache.get(key)
    if (cached) {
      return cached
    }

    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const verts: number[] = []
    const indices: number[] = []

    for (let i = 0; i <= majorSegments; i++) {
      const u = i / majorSegments
      const theta = u * Math.PI * 2
      const cosT = Math.cos(theta)
      const sinT = Math.sin(theta)

      for (let j = 0; j <= minorSegments; j++) {
        const v = j / minorSegments
        const phi = v * Math.PI * 2
        const cosP = Math.cos(phi)
        const sinP = Math.sin(phi)

        const r = 1.0 + tubeRatio * cosP
        const x = r * cosT
        const y = tubeRatio * sinP
        const z = r * sinT

        const nx = cosP * cosT
        const ny = sinP
        const nz = cosP * sinT

        verts.push(x, y, z, nx, ny, nz, u, v)
      }
    }

    const stride = minorSegments + 1
    for (let i = 0; i < majorSegments; i++) {
      for (let j = 0; j < minorSegments; j++) {
        const a = i * stride + j
        const b = (i + 1) * stride + j
        const c = b + 1
        const d = a + 1
        indices.push(a, b, d)
        indices.push(b, c, d)
      }
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    const mesh = builder.getMesh()
    this.torusCache.set(key, mesh)
    return mesh
  }

  /**
   * Generates a unit box centered at origin (-0.5 to +0.5 on each axis).
   */
  public static getBoxMesh(): RenderMesh {
    if (this.boxCache) {
      return this.boxCache
    }

    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const faces: Array<{n: number[]; corners: number[][]}> = [
      {n: [0, 0, 1], corners: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]]},
      {n: [0, 0, -1], corners: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]]},
      {n: [0, 1, 0], corners: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]]},
      {n: [0, -1, 0], corners: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]]},
      {n: [1, 0, 0], corners: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]]},
      {n: [-1, 0, 0], corners: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]]}
    ]

    const verts: number[] = []
    const indices: number[] = []
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]]

    for (let f = 0; f < faces.length; f++) {
      const base = f * 4
      const face = faces[f]
      for (let k = 0; k < 4; k++) {
        const c = face.corners[k]
        verts.push(c[0], c[1], c[2], face.n[0], face.n[1], face.n[2], uvs[k][0], uvs[k][1])
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }

    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    builder.updateMesh()
    this.boxCache = builder.getMesh()
    return this.boxCache
  }
}
