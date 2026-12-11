/**
 * ItemUploader — sends each finished scan (image + GLB) to Max's inventory backend as one item.
 *
 * POST {serverUrl}/api/items, multipart/form-data: image (file), glb (file), label, client_time.
 * Lens has no FormData, so the body is built by hand; file parts must carry a filename or the server
 * reads them as text and answers 422. Runs in the background: the caller never waits on it.
 * On failure it logs, retries once after 3 s, then gives up. The inventory panel polls /api/library,
 * so the item shows up there within ~10 s.
 */

// tiny test item (8x8 orange PNG, one-triangle GLB) for testUploadOnStart
const TEST_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGP43yOHFTEMLQkAvG9qQfTq0SIAAAAASUVORK5CYII="
const TEST_GLB =
  "Z2xURgIAAACQAQAAUAEAAEpTT057ImFzc2V0Ijp7InZlcnNpb24iOiIyLjAifSwic2NlbmUiOjAsInNjZW5lcyI6W3sibm9kZXMiOlswXX1dLCJub2RlcyI6W3sibWVzaCI6MH1dLCJtZXNoZXMiOlt7InByaW1pdGl2ZXMiOlt7ImF0dHJpYnV0ZXMiOnsiUE9TSVRJT04iOjB9fV19XSwiYnVmZmVycyI6W3siYnl0ZUxlbmd0aCI6MzZ9XSwiYnVmZmVyVmlld3MiOlt7ImJ1ZmZlciI6MCwiYnl0ZU9mZnNldCI6MCwiYnl0ZUxlbmd0aCI6MzZ9XSwiYWNjZXNzb3JzIjpbeyJidWZmZXJWaWV3IjowLCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6MywidHlwZSI6IlZFQzMiLCJtaW4iOlswLDAsMF0sIm1heCI6WzEsMSwwXX1dfSAkAAAAQklOAAAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAA=="

@component
export class ItemUploader extends BaseScriptComponent {
  @input
  @hint("Inventory backend (same value as InventoryPanel.serverUrl in Max's SpecsHack project)")
  serverUrl: string = "https://web-production-3df27f50.up.railway.app"

  @input
  @hint("Upload every finished scan")
  uploadScans: boolean = true

  @input
  @hint("Testing only: upload one tiny 'upload test' item at start (the backend can't delete it - keep off)")
  testUploadOnStart: boolean = false

  static instance: ItemUploader | null = null
  private internet: InternetModule = require("LensStudio:InternetModule") as InternetModule

  onAwake() {
    ItemUploader.instance = this
    if (this.testUploadOnStart)
      this.createEvent("OnStartEvent").bind(() => {
        this.upload(Base64.decode(TEST_PNG), "png", Base64.decode(TEST_GLB), "upload test")
      })
  }

  /** Upload one item. Resolves with the server's item name, or null if it failed twice. Never throws. */
  async upload(image: Uint8Array, imageType: "png" | "jpeg", glb: Uint8Array, label?: string): Promise<string | null> {
    if (!this.uploadScans || !this.serverUrl) return null
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await this.sleep(3)
      try {
        const name = await this.send(image, imageType, glb, label)
        print(`[Upload] ok ${name}`)
        return name
      } catch (e) {
        print(`[Upload] failed: ${e}${attempt == 0 ? " (retrying in 3 s)" : ""}`)
      }
    }
    return null
  }

  private async send(image: Uint8Array, imageType: "png" | "jpeg", glb: Uint8Array, label?: string): Promise<string> {
    const b = "----lensUpload" + Math.floor(Math.random() * 1e12)
    const enc = new TextEncoder()
    const text = (name: string, value: string) =>
      enc.encode(`--${b}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
    const file = (name: string, filename: string, type: string) =>
      enc.encode(`--${b}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`)
    const parts: Uint8Array[] = [
      file("image", imageType == "png" ? "image.png" : "image.jpg", imageType == "png" ? "image/png" : "image/jpeg"),
      image,
      enc.encode("\r\n"),
      file("glb", "model.glb", "model/gltf-binary"),
      glb,
      enc.encode("\r\n"),
      text("client_time", this.localTime())
    ]
    if (label) parts.push(text("label", label.substring(0, 60)))
    parts.push(enc.encode(`--${b}--\r\n`))
    const body = this.concat(parts)
    const res: any = await this.internet.fetch(this.serverUrl.replace(/\/+$/, "") + "/api/items", {
      method: "POST",
      headers: {"Content-Type": "multipart/form-data; boundary=" + b},
      body: body
    } as any)
    const reply = await res.text()
    if (res.status !== 200) throw `${res.status} ${reply}`.substring(0, 300)
    const json = JSON.parse(reply)
    return json.name
  }

  /** Local time as YYYY-MM-DDTHH:MM:SS, no timezone */
  private localTime(): string {
    const d = new Date()
    const p = (n: number) => (n < 10 ? "0" : "") + n
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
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

  private sleep(s: number): Promise<void> {
    return new Promise((ok) => {
      const e = this.createEvent("DelayedCallbackEvent")
      e.bind(() => ok())
      e.reset(s)
    })
  }
}
