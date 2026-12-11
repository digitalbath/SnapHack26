import {ItemUploader} from "./Upload/ItemUploader"
import {GATEWAY_TOKENS} from "../Secrets/GatewayTokens"

/** One mesh out of a generated GLB, ready to put on a bone */
export interface GeneratedPart {
  mesh: RenderMesh
  material: Material
}

/**
 * Photo -> 3D mesh, straight from the lens. Three engines:
 *  - "comfy" (default): one Comfy Cloud workflow (cloud.comfy.org, needs a paid Comfy Cloud plan): Nano Banana 3
 *    cuts the object out, TRELLIS.2 builds it, the mesh is decimated to comfyFaces and its texture baked
 *    (~60 s, ~1.5 MB). Upload photo -> submit workflow -> poll -> download the GLB. Token: 'comfyUI'.
 *    Jobs that run at once depend on the Comfy plan (Standard 1, Creator 3, Pro 5); extra ones queue.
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
const CUTOUT_PROMPT =
  "Cut out the single most prominent object in this photo - the one the person framed - including what it sits in " +
  "or is attached to (a plant with its pot, a mug with its handle). Keep the object exactly as it is: same shape, " +
  "colours, texture, size and position in the frame. Remove everything else, including the floor or table it stands " +
  "on: put it on a plain, flat, pure white background with no shadow."

/** Cut-out plus clean-up: the same object, but a sharp, evenly lit, complete product shot that TRELLIS turns into a
 *  cleaner mesh and texture (no baked-in shadows, glare or blur, no fingers, nothing cut off by the frame) */
const ENHANCE_PROMPT =
  "Turn this photo into a clean studio product shot of the single most prominent object in it - the one the person " +
  "framed - including what it sits in or is attached to (a plant with its pot, a mug with its handle). It must stay " +
  "the very same object: same shape, proportions, colours, materials, patterns, printed text and logos, seen from the " +
  "same angle. Improve the image quality: make it sharp and in focus, remove motion blur, noise and compression " +
  "artefacts, and bring out fine surface detail. Relight it with soft, even, neutral white studio light: no harsh " +
  "shadows, no glare or bright reflections, no colour cast, true-to-life colours. Remove any hands or fingers holding " +
  "it and anything in front of it, and complete any part that is hidden or cut off by the edge of the photo so the " +
  "whole object is visible. Centre it so it fills about 80% of the frame. Remove everything else, including the floor " +
  "or table it stands on: put it on a plain, flat, pure white background with no shadow."

const COMFY = "https://cloud.comfy.org"

@component
export class MeshGenerator extends BaseScriptComponent {
  @input
  @hint("Template material for the GLB: an unlit glTF material (ENABLE_GLTF_LIGHTING off), or the meshes come out near black")
  gltfMaterial: Material

  @input
  @allowUndefined
  @hint("Optional unlit material with baseTex (e.g. PhotoDisplayMat): if set, scanned meshes show their baked colours as-is instead of being lit, which reads brighter on Spectacles")
  unlitMaterial: Material

  @input
  @hint("Engine: 'comfy' = Nano Banana 3 + TRELLIS.2 on Comfy Cloud, 'replicate' = Nano Banana + TRELLIS on Replicate, 'sf3d' = Stable Fast 3D via Comfy (fastest, roughest)")
  engine: string = "comfy"

  @input
  @hint("Comfy TRELLIS.2: triangle count the mesh is decimated to")
  comfyFaces: number = 8000

  @input
  @hint("Comfy TRELLIS.2: baked texture size (512 / 1024 / 2048)")
  comfyTexture: number = 1024

  @input
  @hint("Comfy TRELLIS.2: smoothing passes on the rebuilt surface (was 20: blurred detail and pulled the surface off the colours it bakes from)")
  comfySmoothIters: number = 2

  @input
  @hint("Comfy TRELLIS.2: how far the rebuilt surface snaps back onto TRELLIS's own surface (0 = not at all, 1 = fully: keeps its detail and colours lined up)")
  comfyProjectBack: number = 1

  @input
  @hint("Comfy TRELLIS.2: edges sharper than this angle keep hard shading (180 = smooth everything into blobs)")
  comfyCreaseAngle: number = 60

  @input
  @hint("Comfy: if a job isn't done after this many seconds, send a second copy and take whichever finishes first (normal: 35-75 s)")
  comfyBackupAfter: number = 75

  @input
  @hint("Comfy: give up on a scan after this many seconds")
  comfyJobTimeout: number = 420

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

  @input
  @hint("Nano Banana also cleans the photo up (sharpens, relights evenly, removes fingers, completes cut-off parts) before the 3D model; off = plain cut-out, kept exactly as photographed")
  enhanceCutout: boolean = true

  private get cutoutPrompt(): string {
    return this.enhanceCutout ? ENHANCE_PROMPT : CUTOUT_PROMPT
  }

  private internet: InternetModule = require("LensStudio:InternetModule") as InternetModule
  private remoteMedia: RemoteMediaModule = require("LensStudio:RemoteMediaModule") as RemoteMediaModule
  private holder: SceneObject = null
  private throttleLogged = false

  /**
   * Make a mesh from the part of the photo inside crop (-1..1 on both axes, like PhotoCaptureController's).
   * Resolves with the GLB's meshes (usually one).
   */
  private runGen: {[tag: string]: number} = {}
  private runJobs: {[tag: string]: string[]} = {}

  /** Stop the scan running under this tag (e.g. its photo was deleted): its Comfy jobs are cancelled so they
   * stop costing money and free a job place. The generate() call for it then throws "cancelled". */
  cancel(tag: string) {
    this.runGen[tag] = (this.runGen[tag] || 0) + 1
    const jobs = this.runJobs[tag] || []
    delete this.runJobs[tag]
    if (jobs.length) {
      print(`[MeshGenerator]${tag} cancelling Comfy job(s) ${jobs.map((j) => j.substring(0, 8)).join(", ")}`)
      this.comfyCancel(jobs)
    }
  }

  /**
   * onCutout (comfy engine only): called with the transparent cut-out as soon as Comfy has it, well before the
   * mesh - good for a stand-in while TRELLIS.2 works.
   */
  async generate(
    photo: Texture,
    crop: Rect,
    tag: string = "",
    onCutout: ((tex: Texture) => void) | null = null
  ): Promise<GeneratedPart[]> {
    if (this.engine === "sf3d") return this.generateSf3d(photo, crop, tag)
    if (this.engine === "comfy") return this.generateComfy(photo, crop, tag, onCutout)
    if (!GATEWAY_TOKENS.replicate) throw "no Replicate token (Assets/Secrets/GatewayTokens.ts 'replicate')"
    const t0 = getTime()
    const jpeg = await this.cropJpeg(photo, crop, 768)
    const photoUri = "data:image/jpeg;base64," + jpeg
    let cutUrl: string | null = null
    let tCut = 0
    if (!this.skipCutout) {
      try {
        const nb = await this.replicate("models/google/nano-banana-3/predictions", {
          prompt: this.cutoutPrompt,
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

  /** Comfy Cloud: photo -> Nano Banana 3 cut-out -> TRELLIS.2 -> low-poly textured GLB, as one workflow */
  private async generateComfy(
    photo: Texture,
    crop: Rect,
    tag: string,
    onCutout: ((tex: Texture) => void) | null
  ): Promise<GeneratedPart[]> {
    const key = (GATEWAY_TOKENS as any).comfyUI
    if (!key) throw "no Comfy API key (Assets/Secrets/GatewayTokens.ts 'comfyUI')"
    const auth = {Authorization: "Bearer " + key}
    const t0 = getTime()

    const myGen = this.runGen[tag] || 0
    const live = () => (this.runGen[tag] || 0) === myGen
    // 1. upload the square crop
    const jpeg = Base64.decode(await this.cropJpeg(photo, crop, 768, 640))
    const boundary = "----lens" + Math.floor(Math.random() * 1e12)
    const name = "scan_" + Math.floor(Math.random() * 1e12) + ".jpg"
    const body = this.concat([
      this.ascii(
        `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${name}"\r\nContent-Type: image/jpeg\r\n\r\n`
      ),
      jpeg,
      this.ascii(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n--${boundary}--\r\n`)
    ])
    const up = await this.comfyJson("/api/upload/image", {
      method: "POST",
      headers: {...auth, "Content-Type": "multipart/form-data; boundary=" + boundary},
      body: body
    })
    const image = up.subfolder ? up.subfolder + "/" + up.name : up.name

    // 2-3. submit and wait. Now and then Comfy puts a job on a cold server that first loads the models (can take
    // minutes), so after comfyBackupAfter s a second copy goes in; whichever finishes first wins, the other is cancelled.
    if (!live()) throw "cancelled"
    const jobs: string[] = []
    this.runJobs[tag] = jobs
    jobs.push(await this.comfySubmit(image, key, auth, tag, t0))
    const seen: {[id: string]: string} = {}
    let id = ""
    let backupSent = false
    let cutoutAsked = false
    const cut: {png: Uint8Array | null} = {png: null}
    const start = getTime()
    while (!id) {
      if (!live()) {
        this.comfyCancel(jobs) // a job submitted while cancel() ran
        throw "cancelled"
      }
      if (getTime() - start > this.comfyJobTimeout) throw `Comfy didn't finish in ${this.comfyJobTimeout} s`
      await this.sleep(2)
      for (const j of jobs.slice()) {
        const st = await this.comfyJson(`/api/job/${j}/status`, {method: "GET", headers: auth}, true)
        if (!live()) break // deleted meanwhile: the check at the top of the loop cancels and stops
        if (!st) continue
        if (st.status !== seen[j]) {
          seen[j] = st.status
          if (st.status !== "success")
            print(`[MeshGenerator]${tag} Comfy job ${j.substring(0, 8)} ${st.status} at ${(getTime() - t0).toFixed(0)} s`)
        }
        if (st.status === "success" || st.status === "completed") {
          id = j
          break
        }
        if (st.status === "error" || st.status === "failed" || st.status === "cancelled") {
          jobs.splice(jobs.indexOf(j), 1)
          if (jobs.length == 0 && backupSent) throw "Comfy job " + st.status + ": " + JSON.stringify(st).substring(0, 300)
          if (jobs.length == 0) {
            jobs.push(await this.comfySubmit(image, key, auth, tag, t0))
            backupSent = true
          }
        }
      }
      if (!id && onCutout && !cutoutAsked && live()) {
        const got = await this.comfyCutoutLink(jobs, auth)
        if (got) {
          cutoutAsked = true
          this.loadCutout(got, tag, t0, cut).then((tex) => {
            if (tex && live()) onCutout(tex)
          })
        }
      }
      if (!id && live() && !backupSent && getTime() - start > this.comfyBackupAfter) {
        print(`[MeshGenerator]${tag} Comfy job slow (${this.comfyBackupAfter} s), sending a backup copy`)
        jobs.push(await this.comfySubmit(image, key, auth, tag, t0))
        backupSent = true
      }
    }
    if (this.runJobs[tag] === jobs) delete this.runJobs[tag]
    this.comfyCancel(jobs.filter((j) => j !== id))
    if (!live()) throw "cancelled"

    // 4. find and download the GLB
    let hist = await this.comfyJson(`/api/history_v2/${id}`, {method: "GET", headers: auth})
    if (hist && hist[id]) hist = hist[id]
    const files = hist && hist.outputs && hist.outputs["32"] && hist.outputs["32"]["3d"]
    if (!files || !files.length) throw "Comfy job has no GLB: " + JSON.stringify(hist).substring(0, 300)
    const f = files[0]
    // ask for the signed storage link as JSON (redirect=false), then fetch it without the key
    const view = await this.comfyJson(
      `/api/view?filename=${encodeURIComponent(f.filename)}` +
        `&subfolder=${encodeURIComponent(f.subfolder || "")}&type=${f.type || "output"}&redirect=false`,
      {method: "GET", headers: auth}
    )
    if (!view || !view.url) throw "Comfy gave no GLB link: " + JSON.stringify(view).substring(0, 200)
    const res: any = await this.withTimeout(this.internet.fetch(view.url, {method: "GET"} as any), 60, "GLB download timed out")
    if (res.status !== 200) throw `Comfy GLB download ${res.status}`
    const glb = await res.bytes()
    const tNet = getTime() - t0
    const gltf = await new Promise<GltfAsset>((ok, fail) =>
      this.remoteMedia.loadResourceAsGltfAsset(DynamicResource.createWithBuffer(glb), ok, (e) => fail("GLB load: " + e))
    )
    const parts = this.extract(gltf)
    print(
      `[MeshGenerator]${tag} Comfy TRELLIS.2 mesh: ${(glb.length / 1024).toFixed(0)} KB in ${tNet.toFixed(1)} s, ` +
        `total ${(getTime() - t0).toFixed(1)} s, ${parts.length} mesh(es)`
    )
    if (parts.length == 0) throw "the GLB had no mesh"
    // send the pair to the inventory backend in the background (never delays showing the mesh)
    if (ItemUploader.instance)
      ItemUploader.instance.upload(cut.png || jpeg, cut.png ? "png" : "jpeg", glb, "scan")
    return parts
  }

  /** A ready-made GLB (e.g. an inventory item) -> its meshes, like a finished scan but with no generation */
  /** Inventory models already downloaded (url -> parts), so a pulled item shows its 3D model at once */
  private glbCache: {[url: string]: Promise<GeneratedPart[]>} = {}
  private glbReady: {[url: string]: GeneratedPart[]} = {}
  private prefetchQueue: string[] = []
  private prefetching = false

  /** The cached model for url, or null if it isn't downloaded yet */
  cachedGlb(url: string): GeneratedPart[] | null {
    return (url && this.glbReady[url]) || null
  }

  /** Download inventory models in the background, one at a time */
  prefetchGlbs(urls: string[]) {
    for (const u of urls) if (u && !this.glbCache[u] && this.prefetchQueue.indexOf(u) < 0) this.prefetchQueue.push(u)
    this.pumpPrefetch()
  }

  private pumpPrefetch() {
    if (this.prefetching) return
    const u = this.prefetchQueue.shift()
    if (!u) return
    this.prefetching = true
    this.fromGlbUrl(u, " prefetch")
      .catch((e) => print("[MeshGenerator] prefetch failed: " + e))
      .then(() => {
        this.prefetching = false
        this.pumpPrefetch()
      })
  }

  /** A saved model by URL; downloaded once, then served from the cache */
  fromGlbUrl(url: string, tag: string = ""): Promise<GeneratedPart[]> {
    if (!this.glbCache[url]) {
      const p = this.downloadGlb(url, tag)
      this.glbCache[url] = p
      p.then(
        (parts) => (this.glbReady[url] = parts),
        () => delete this.glbCache[url] // failed: try again next time
      )
    }
    return this.glbCache[url]
  }

  private async downloadGlb(url: string, tag: string): Promise<GeneratedPart[]> {
    const t0 = getTime()
    const res: any = await this.withTimeout(this.internet.fetch(url, {method: "GET"} as any), 60, "GLB download timed out")
    if (res.status !== 200) throw `GLB download ${res.status}`
    const glb = await res.bytes()
    const gltf = await new Promise<GltfAsset>((ok, fail) =>
      this.remoteMedia.loadResourceAsGltfAsset(DynamicResource.createWithBuffer(glb), ok, (e) => fail("GLB load: " + e))
    )
    const parts = this.extract(gltf)
    print(`[MeshGenerator]${tag} saved GLB: ${(glb.length / 1024).toFixed(0)} KB in ${(getTime() - t0).toFixed(1)} s, ${parts.length} mesh(es)`)
    if (parts.length == 0) throw "the GLB had no mesh"
    return parts
  }

  /** Signed link to the cut-out PNG of one of these jobs, once Comfy has saved it (assets appear mid-job) */
  private async comfyCutoutLink(jobs: string[], auth: any): Promise<string | null> {
    // the job_id filter is ignored by Comfy today (newest assets come back), so match job ids here too
    const list = await this.comfyJson(`/api/assets?job_id=${jobs[0]}`, {method: "GET", headers: auth}, true)
    const assets: any[] = (list && list.assets) || []
    const a = assets.find((x) => jobs.indexOf(x.job_id) >= 0 && /^cutout/.test(x.display_name || ""))
    if (!a) return null
    const file = a.hash && a.hash.indexOf(":") < 0 ? a.hash : a.loader_path
    const view = await this.comfyJson(
      `/api/view?filename=${encodeURIComponent(file)}&subfolder=&type=output&redirect=false`,
      {method: "GET", headers: auth},
      true
    )
    return view && view.url ? view.url : null
  }

  private async loadCutout(url: string, tag: string, t0: number, keep: {png: Uint8Array | null} = null): Promise<Texture | null> {
    try {
      const res: any = await this.withTimeout(this.internet.fetch(url, {method: "GET"} as any), 30, "cut-out download timed out")
      if (res.status !== 200) throw "status " + res.status
      const png = await res.bytes()
      if (keep) keep.png = png
      const tex = await new Promise<Texture>((ok, fail) =>
        this.remoteMedia.loadResourceAsImageTexture(DynamicResource.createWithBuffer(png), ok, fail)
      )
      print(`[MeshGenerator]${tag} cut-out ready at ${(getTime() - t0).toFixed(1)} s`)
      return tex
    } catch (e) {
      print(`[MeshGenerator]${tag} cut-out failed (the mesh still comes): ${e}`)
      return null
    }
  }

  private comfyCancel(jobs: string[]) {
    if (!jobs.length) return
    this.comfyJson(
      "/api/queue",
      {
        method: "POST",
        headers: {Authorization: "Bearer " + GATEWAY_TOKENS.comfyUI, "Content-Type": "application/json"},
        body: JSON.stringify({delete: jobs})
      },
      true
    )
  }

  private async comfySubmit(image: string, key: string, auth: any, tag: string, t0: number): Promise<string> {
    const job = await this.comfyJson("/api/prompt", {
      method: "POST",
      headers: {...auth, "Content-Type": "application/json"},
      body: JSON.stringify({prompt: this.comfyWorkflow(image), extra_data: {api_key_comfy_org: key}})
    })
    if (!job.prompt_id) throw "Comfy gave no job id: " + JSON.stringify(job).substring(0, 200)
    print(`[MeshGenerator]${tag} Comfy job ${job.prompt_id} submitted at ${(getTime() - t0).toFixed(1)} s`)
    return job.prompt_id
  }

  /** JSON from a Comfy Cloud call, with a few retries on 429 / 5xx. soft: return null instead of throwing */
  private async comfyJson(path: string, opts: any, soft = false): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const res: any = await this.withTimeout(this.internet.fetch(COMFY + path, opts), 60, "Comfy gave no answer in 60 s")
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        await this.sleep(2 + attempt * 2 + Math.random())
        continue
      }
      const text = await res.text()
      if (res.status !== 200) {
        if (soft) return null
        throw `Comfy ${path.split("?")[0]} ${res.status}: ${text}`.substring(0, 300)
      }
      return JSON.parse(text)
    }
  }

  /** The API-format workflow (node ids matter: "32" is the GLB output) */
  private comfyWorkflow(image: string): any {
    const seed = Math.floor(Math.random() * 1e9)
    const ks = (model: string, seed: number, steps: number, cfg: number, sched: string, cond: string, latent: any[]) => ({
      class_type: "KSampler",
      inputs: {
        model: [model, 0], seed: seed, steps: steps, cfg: cfg, sampler_name: "euler", scheduler: sched,
        positive: [cond, 0], negative: [cond, 1], latent_image: latent, denoise: 1
      }
    })
    const tex = Math.round(this.comfyTexture)
    return {
      "1": {class_type: "LoadImage", inputs: {image: image}},
      "2": {
        class_type: "GeminiNanoBanana3",
        inputs: {
          "images.image_1": ["1", 0], prompt: this.cutoutPrompt, resolution: "1K", "resolution.aspect_ratio": "1:1",
          background: "opaque", thinking_level: "MINIMAL", seed: seed, response_modalities: "IMAGE"
        }
      },
      "3": {class_type: "LoadBackgroundRemovalModel", inputs: {bg_removal_name: "birefnet.safetensors"}},
      "4": {class_type: "RemoveBackground", inputs: {bg_removal_model: ["3", 0], image: ["2", 0]}},
      "5": {
        class_type: "ImageCropToMask",
        inputs: {images: ["2", 0], masks: ["4", 0], width: 1024, height: 1024, pad_factor: 1.1, grow_mask: 0, background: "#000000"}
      },
      "6": {class_type: "CLIPVisionLoader", inputs: {clip_name: "dino_v3_vit_l.safetensors"}},
      "7": {class_type: "Trellis2Conditioning", inputs: {clip_vision_model: ["6", 0], image: ["5", 0]}},
      "8": {class_type: "UNETLoader", inputs: {unet_name: "trellis_2_int8_convrot.safetensors", weight_dtype: "default"}},
      "9": {class_type: "VAELoader", inputs: {vae_name: "trellis_2_shape_vae_bf16.safetensors"}},
      "10": {class_type: "VAELoader", inputs: {vae_name: "trellis_2_texture_vae_bf16.safetensors"}},
      // sparse structure
      "11": {class_type: "CFGOverride", inputs: {model: ["8", 0], cfg: 1, start_percent: 0.667, end_percent: 1}},
      "12": {class_type: "RescaleCFG", inputs: {model: ["11", 0], multiplier: 0.7}},
      "13": {class_type: "ModelSamplingSD3", inputs: {model: ["12", 0], shift: 5}},
      "14": {class_type: "EmptyTrellis2LatentStructure", inputs: {batch_size: 1}},
      "15": ks("13", 56, 12, 7.5, "normal", "7", ["14", 0]),
      "16": {class_type: "VaeDecodeStructureTrellis2", inputs: {samples: ["15", 0], vae: ["9", 0], resolution: "32"}},
      // shape
      "17": {class_type: "Trellis2ShapeStage", inputs: {positive: ["7", 0], negative: ["7", 1], voxel: ["16", 0]}},
      "18": {class_type: "CFGOverride", inputs: {model: ["8", 0], cfg: 1, start_percent: 0.769, end_percent: 1}},
      "19": {class_type: "RescaleCFG", inputs: {model: ["18", 0], multiplier: 0.5}},
      "20": ks("19", 42, 20, 7.5, "normal", "17", ["17", 2]),
      "21": {
        class_type: "Trellis2UpsampleStage",
        inputs: {positive: ["17", 0], negative: ["17", 1], shape_latent: ["20", 0], vae: ["9", 0], target_resolution: 1536}
      },
      "22": ks("19", 42, 12, 7.5, "simple", "21", ["21", 2]),
      "23": {class_type: "VaeDecodeShapeTrellis", inputs: {samples: ["22", 0], vae: ["9", 0]}},
      // texture
      "24": {class_type: "Trellis2TextureStage", inputs: {positive: ["21", 0], negative: ["21", 1], shape_latent: ["22", 0]}},
      "25": ks("8", 43, 12, 1, "normal", "24", ["24", 2]),
      "26": {class_type: "VaeDecodeTextureTrellis", inputs: {samples: ["25", 0], vae: ["10", 0], shape_subdivides: ["23", 1]}},
      // low-poly for Spectacles, texture baked from the voxels
      // the cut-out with alpha, saved early so the lens can show it while the mesh is built
      "41": {class_type: "InvertMask", inputs: {mask: ["4", 0]}},
      "42": {class_type: "JoinImageWithAlpha", inputs: {image: ["2", 0], alpha: ["41", 0]}},
      "43": {
        class_type: "ImageScale",
        inputs: {image: ["42", 0], upscale_method: "bilinear", width: 512, height: 512, crop: "disabled"}
      },
      "44": {class_type: "SaveImage", inputs: {images: ["43", 0], filename_prefix: "cutout"}},
      // TRELLIS.2's raw surface has double shells: rebuild one closed mesh first, or decimating tears holes in it
      "40": {
        class_type: "RemeshMesh",
        inputs: {
          mesh: ["23", 0], resolution: 512, sign_mode: "solid", "sign_mode.fill": 20.0, "sign_mode.qef": false, band: 1.0,
          project_back: this.comfyProjectBack, fix_poles: false, smooth_iters: Math.max(0, Math.round(this.comfySmoothIters)), drop_small_components: 0.01, precluster_max_verts: 20000000
        }
      },
      "27": {
        class_type: "DecimateMesh",
        inputs: {mesh: ["40", 0], target_face_count: Math.round(this.comfyFaces), placement_mode: "midpoint"}
      },
      "28": {class_type: "MeshSmoothNormals", inputs: {mesh: ["27", 0], crease_angle: this.comfyCreaseAngle}},
      "29": {class_type: "UnwrapMesh", inputs: {mesh: ["28", 0], segmenter: "pec", resolution: tex, padding: 1, weld_distance: 0.0002}},
      "30": {
        class_type: "BakeTextureFromVoxel",
        inputs: {mesh: ["29", 0], voxel_colors: ["26", 0], reference_mesh: ["23", 0], texture_size: tex}
      },
      "31": {class_type: "ApplyTextureToMesh", inputs: {mesh: ["29", 0], base_color: ["30", 0]}},
      "32": {class_type: "SaveGLB", inputs: {mesh: ["31", 0], filename_prefix: "3d/scan"}}
    }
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
  /** The GLB's own (lit) material, or an unlit copy showing its base colour texture */
  private unlitOr(lit: Material): Material {
    if (!this.unlitMaterial) return lit
    const tex = (lit.mainPass as any).baseColorTexture
    if (!tex) return lit
    const m = this.unlitMaterial.clone()
    m.mainPass.baseTex = tex
    m.mainPass.baseColor = new vec4(1, 1, 1, 1)
    m.mainPass.blendMode = BlendMode.Disabled // solid mesh: nothing shows through its dark texels
    return m
  }

  private extract(gltf: GltfAsset): GeneratedPart[] {
    if (!this.holder) {
      this.holder = global.scene.createSceneObject("MeshGenerator GLBs")
      this.holder.setParent(this.getSceneObject())
    }
    const root = gltf.tryInstantiate(this.holder, this.gltfMaterial)
    const out: GeneratedPart[] = []
    const walk = (o: SceneObject) => {
      const v = o.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (v && v.mesh && v.mainMaterial) out.push({mesh: v.mesh, material: this.unlitOr(v.mainMaterial)})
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
