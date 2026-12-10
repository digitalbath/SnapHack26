import {GATEWAY_TOKENS} from "../Secrets/GatewayTokens"

/** One mesh out of a generated GLB, ready to put on a bone */
export interface GeneratedPart {
  mesh: RenderMesh
  material: Material
}

/**
 * Photo -> 3D mesh, straight from the lens. Two engines:
 *  - "sf3d": Stability's Stable Fast 3D through Comfy's Stability-compatible API (stability.comfy.org).
 *    One call: it removes the background itself and answers with a textured GLB (~8-20 s, ~0.4 MB at 4000 verts).
 *    Token: GatewayTokens.ts 'comfyUI' (a Comfy workspace API key). Needs a photo of at least 640 px a side.
 *  - "replicate" (default): Nano Banana cut-out + TRELLIS, below. Slower, but better meshes.
 *
 * Replicate route straight from the lens (logic from the SpectaclesTest capture project):
 *  1. Nano Banana 3 cuts the framed object out onto plain white (not transparent: TRELLIS then builds
 *     a floor plate under it),
 *  2. TRELLIS turns that into a textured GLB,
 *  3. the GLB is loaded and its mesh + material handed back.
 * Token: Assets/Secrets/GatewayTokens.ts 'replicate' (git-ignored; see GatewayTokens.example.ts).
 */
@component
export class MeshGenerator extends BaseScriptComponent {
  @input
  @hint("Template material for the GLB: an unlit glTF material (ENABLE_GLTF_LIGHTING off), or the meshes come out near black")
  gltfMaterial: Material

  @input
  @hint("Engine: 'sf3d' = Stable Fast 3D via Comfy (fast, one call), 'replicate' = Nano Banana cut-out + TRELLIS")
  engine: string = "replicate"

  @input
  @hint("Stable Fast 3D: target vertex count (remeshed; -1 = the model's own, much bigger file)")
  sf3dVertices: number = 4000

  @input
  @hint("Stable Fast 3D: texture size (512 / 1024 / 2048)")
  sf3dTexture: number = 1024

  @input
  @hint("Stable Fast 3D: how much of the image the object should fill (0.1-1)")
  sf3dForeground: number = 0.85

  @input
  @hint("TRELLIS model version (firtoz/trellis)")
  trellisVersion: string = "e8f6c45206993f297372f5436b90350817bd9b4a0d52d2a76df50c1c8afa2b3c"

  @input
  @hint("TRELLIS texture size (512 / 1024 / 2048)")
  trellisTexture: number = 1024

  @input
  @hint("TRELLIS mesh simplification (0.9-0.98, higher = fewer faces)")
  trellisSimplify: number = 0.95

  @input
  @hint("Skip the Nano Banana cut-out and send the plain crop (TRELLIS removes the background itself, less cleanly)")
  skipCutout: boolean = false

  private internet: InternetModule = require("LensStudio:InternetModule") as InternetModule
  private remoteMedia: RemoteMediaModule = require("LensStudio:RemoteMediaModule") as RemoteMediaModule
  private holder: SceneObject = null
  private throttleLogged = false

  /**
   * Make a mesh from the part of the photo inside crop (-1..1 on both axes, like PhotoCaptureController's).
   * Resolves with the GLB's meshes (usually one).
   */
  async generate(photo: Texture, crop: Rect, tag: string = ""): Promise<GeneratedPart[]> {
    if (this.engine === "sf3d") return this.generateSf3d(photo, crop, tag)
    if (!GATEWAY_TOKENS.replicate) throw "no Replicate token (Assets/Secrets/GatewayTokens.ts 'replicate')"
    const t0 = getTime()
    const jpeg = await this.cropJpeg(photo, crop, 768)
    const photoUri = "data:image/jpeg;base64," + jpeg
    let cutUrl: string | null = null
    let tCut = 0
    if (!this.skipCutout) {
      try {
        const nb = await this.replicate("models/google/nano-banana-3/predictions", {
          prompt:
            "Cut out the single most prominent object in this photo - the one the person framed - including what it sits in " +
            "or is attached to (a plant with its pot, a mug with its handle). Keep the object exactly as it is: same shape, " +
            "colours, texture, size and position in the frame. Remove everything else, including the floor or table it stands " +
            "on: put it on a plain, flat, pure white background with no shadow.",
          image_input: [photoUri],
          transparent_background: false,
          output_format: "jpg",
          resolution: "1K",
          aspect_ratio: "1:1",
          thinking_level: "minimal"
        })
        cutUrl = typeof nb.output === "string" ? nb.output : nb.output[0]
        tCut = getTime() - t0
        print(`[MeshGenerator]${tag} Nano Banana cut-out in ${tCut.toFixed(1)} s`)
      } catch (e) {
        print(`[MeshGenerator]${tag} Nano Banana failed, sending the plain crop: ${e}`)
      }
    }
    const tr = await this.replicate(
      "predictions",
      {
        images: [cutUrl || photoUri],
        generate_model: true,
        generate_color: false,
        texture_size: this.trellisTexture,
        mesh_simplify: this.trellisSimplify
      },
      this.trellisVersion
    )
    if (!tr.output || !tr.output.model_file) throw "TRELLIS gave no model file"
    const gltf = await this.loadGlb(tr.output.model_file)
    const parts = this.extract(gltf)
    print(
      `[MeshGenerator]${tag} mesh ${tr.id}: cut-out ${tCut.toFixed(1)} s, total ${(getTime() - t0).toFixed(1)} s, ` +
        `${parts.length} mesh(es)`
    )
    if (parts.length == 0) throw "the GLB had no mesh"
    return parts
  }

  /** Stable Fast 3D through Comfy: one multipart POST, the answer is the GLB itself */
  private async generateSf3d(photo: Texture, crop: Rect, tag: string): Promise<GeneratedPart[]> {
    const key = (GATEWAY_TOKENS as any).comfyUI
    if (!key) throw "no Comfy API key (Assets/Secrets/GatewayTokens.ts 'comfyUI')"
    const t0 = getTime()
    const jpeg = Base64.decode(await this.cropJpeg(photo, crop, 768, 640))
    const boundary = "----lens" + Math.floor(Math.random() * 1e12)
    const field = (name: string, value: string) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    const head =
      field("texture_resolution", "" + this.sf3dTexture) +
      field("foreground_ratio", "" + this.sf3dForeground) +
      (this.sf3dVertices > 0 ? field("remesh", "triangle") + field("vertex_count", "" + Math.round(this.sf3dVertices)) : "") +
      `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="photo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
    const body = this.concat([this.ascii(head), jpeg, this.ascii(`\r\n--${boundary}--\r\n`)])
    let res: any
    for (let attempt = 0; ; attempt++) {
      res = await this.withTimeout(
        this.internet.fetch("https://stability.comfy.org/v2beta/3d/stable-fast-3d", {
          method: "POST",
          headers: {Authorization: "Bearer " + key, "Content-Type": "multipart/form-data; boundary=" + boundary},
          body: body
        } as any),
        120,
        "Stable Fast 3D gave no answer in 120 s"
      )
      // busy / throttled / a hiccup on their side: wait a moment and try again
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        print(`[MeshGenerator]${tag} Stable Fast 3D ${res.status}, retrying`)
        await this.sleep(2 + attempt * 2 + Math.random())
        continue
      }
      break
    }
    if (res.status !== 200) {
      const why = await res.text()
      throw `Stable Fast 3D ${res.status}: ${why}`.substring(0, 240)
    }
    const glb = await res.bytes()
    const tNet = getTime() - t0
    const gltf = await new Promise<GltfAsset>((ok, fail) =>
      this.remoteMedia.loadResourceAsGltfAsset(DynamicResource.createWithBuffer(glb), ok, (e) => fail("GLB load: " + e))
    )
    const parts = this.extract(gltf)
    print(
      `[MeshGenerator]${tag} Stable Fast 3D mesh: ${(glb.length / 1024).toFixed(0)} KB in ${tNet.toFixed(1)} s, ` +
        `total ${(getTime() - t0).toFixed(1)} s, ${parts.length} mesh(es)`
    )
    if (parts.length == 0) throw "the GLB had no mesh"
    return parts
  }

  private ascii(s: string): Uint8Array {
    const out = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff
    return out
  }

  private concat(parts: Uint8Array[]): Uint8Array {
    let n = 0
    for (const p of parts) n += p.length
    const out = new Uint8Array(n)
    let o = 0
    for (const p of parts) {
      out.set(p, o)
      o += p.length
    }
    return out
  }

  /** Instantiate the GLB out of sight and take its meshes + materials */
  private extract(gltf: GltfAsset): GeneratedPart[] {
    if (!this.holder) {
      this.holder = global.scene.createSceneObject("MeshGenerator GLBs")
      this.holder.setParent(this.getSceneObject())
    }
    const root = gltf.tryInstantiate(this.holder, this.gltfMaterial)
    const out: GeneratedPart[] = []
    const walk = (o: SceneObject) => {
      const v = o.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (v && v.mesh && v.mainMaterial) out.push({mesh: v.mesh, material: v.mainMaterial})
      for (let i = 0; i < o.getChildrenCount(); i++) walk(o.getChild(i))
    }
    if (root) {
      walk(root)
      root.enabled = false // keep it (it owns the material), just don't show it
    }
    return out
  }

  /** Runs a Replicate prediction and waits for it: create (holding up to 60 s), then poll until done. */
  private async replicate(path: string, input: any, version: string | null = null, maxSeconds = 240): Promise<any> {
    const headers = {Authorization: "Bearer " + GATEWAY_TOKENS.replicate, "Content-Type": "application/json"}
    const body: any = {input}
    if (version) body.version = version
    const t = getTime()
    let res: any, p: any
    for (let attempt = 0; ; attempt++) {
      res = await this.withTimeout(
        this.internet.fetch("https://api.replicate.com/v1/" + path, {
          method: "POST",
          headers: {...headers, Prefer: "wait=60"},
          body: JSON.stringify(body)
        }),
        75,
        "Replicate gave no answer in 75 s"
      )
      p = await res.json()
      // throttled (Replicate limits how often predictions can be created): wait as told, plus a little
      // jitter so parallel scans don't all retry at the same moment
      if (res.status === 429 && attempt < 15) {
        if (!this.throttleLogged) {
          this.throttleLogged = true
          print(`[MeshGenerator] Replicate throttle: ${JSON.stringify(p).substring(0, 240)}`)
        }
        const wait = Math.min(12, Math.max(1, (p && p.retry_after) || 3)) + Math.random()
        print(`[MeshGenerator] throttled, retrying in ${wait.toFixed(1)} s`)
        await this.sleep(wait)
        continue
      }
      break
    }
    if (!res.ok) throw `Replicate ${res.status}: ${(p && (p.detail || p.title)) || ""}`.substring(0, 200)
    while (p.status !== "succeeded") {
      if (p.status === "failed" || p.status === "canceled") throw `Replicate ${p.status}: ${p.error || ""}`.substring(0, 200)
      if (getTime() - t > maxSeconds) throw `Replicate still ${p.status} after ${maxSeconds} s`
      await this.sleep(1.5)
      const r = await this.withTimeout(this.internet.fetch(p.urls.get, {method: "GET", headers}), 20, "Replicate poll timed out")
      p = await r.json()
    }
    return p
  }

  private async loadGlb(url: string): Promise<GltfAsset> {
    const req = RemoteServiceHttpRequest.create()
    req.url = url
    const resource = await new Promise<DynamicResource>((ok, fail) =>
      this.internet.performHttpRequest(req, (r) => (r.statusCode === 200 ? ok(r.asResource()) : fail("GLB download " + r.statusCode)))
    )
    return await new Promise<GltfAsset>((ok, fail) =>
      this.remoteMedia.loadResourceAsGltfAsset(resource, ok, (e) => fail("GLB load: " + e))
    )
  }

  /** Square crop around the crop rect's centre, as JPEG base64 (shrunk to maxSide, or grown to minSide) */
  private cropJpeg(photo: Texture, crop: Rect, maxSide: number, minSide = 0): Promise<string> {
    const W = photo.getWidth()
    const H = photo.getHeight()
    const u0 = Math.max(0, (crop.left + 1) / 2),
      u1 = Math.min(1, (crop.right + 1) / 2)
    const v0 = Math.max(0, (crop.bottom + 1) / 2),
      v1 = Math.min(1, (crop.top + 1) / 2)
    const cx = ((u0 + u1) / 2) * W
    const cy = ((v0 + v1) / 2) * H // from the bottom, like getPixels
    let side = Math.max((u1 - u0) * W, (v1 - v0) * H)
    side = Math.round(Math.max(32, Math.min(side, W, H)))
    const x0 = Math.round(Math.min(Math.max(cx - side / 2, 0), W - side))
    const y0 = Math.round(Math.min(Math.max(cy - side / 2, 0), H - side))
    const src = ProceduralTextureProvider.createFromTexture(photo).control as ProceduralTextureProvider
    const px = new Uint8Array(side * side * 4)
    src.getPixels(x0, y0, side, side, px)
    const n = side > maxSide ? maxSide : side < minSide ? minSide : side
    let outPx = px
    if (n != side) {
      outPx = new Uint8Array(n * n * 4)
      const f = side / n
      for (let y = 0; y < n; y++) {
        const ya = Math.floor(y * f),
          yb = Math.max(ya + 1, Math.floor((y + 1) * f))
        for (let x = 0; x < n; x++) {
          const xa = Math.floor(x * f),
            xb = Math.max(xa + 1, Math.floor((x + 1) * f))
          let r = 0,
            g = 0,
            b = 0,
            c = 0
          for (let yy = ya; yy < yb; yy += 2)
            for (let xx = xa; xx < xb; xx += 2) {
              const i = (yy * side + xx) * 4
              r += px[i]
              g += px[i + 1]
              b += px[i + 2]
              c++
            }
          const o = (y * n + x) * 4
          outPx[o] = r / c
          outPx[o + 1] = g / c
          outPx[o + 2] = b / c
          outPx[o + 3] = 255
        }
      }
    }
    const out = ProceduralTextureProvider.createWithFormat(n, n, TextureFormat.RGBA8Unorm)
    ;(out.control as ProceduralTextureProvider).setPixels(0, 0, n, n, outPx)
    return new Promise<string>((ok, fail) =>
      Base64.encodeTextureAsync(out, ok, () => fail("jpeg encode failed"), CompressionQuality.HighQuality, EncodingType.Jpg)
    )
  }

  private sleep(seconds: number): Promise<void> {
    return new Promise<void>((ok) => {
      const timer = this.createEvent("DelayedCallbackEvent")
      timer.bind(() => ok())
      timer.reset(seconds)
    })
  }

  private withTimeout<T>(p: Promise<T>, seconds: number, why: string): Promise<T> {
    return new Promise<T>((ok, fail) => {
      const timer = this.createEvent("DelayedCallbackEvent")
      timer.bind(() => fail(why))
      timer.reset(seconds)
      p.then(
        (v) => {
          timer.enabled = false
          ok(v)
        },
        (e) => {
          timer.enabled = false
          fail(e)
        }
      )
    })
  }
}
