// From Max's SpecsHack inventory (Hack26/src/SpecsHack). Combined lens changes are marked "Combined:".
import {Interactable, TargetingPriority} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {HandInteractor} from "InteractionKit.lspkg/Core/HandInteractor/HandInteractor"
import {Interactor, InteractorInputType, InteractorTriggerType, TargetingMode} from "InteractionKit.lspkg/Core/Interactor/Interactor"
import {InteractorEvent} from "InteractionKit.lspkg/Core/Interactor/InteractorEvent"
import {Frame} from "UIKit.lspkg/Scripts/Components/Frame/Frame"
import {GridItem} from "UIKit.lspkg/Scripts/Components/Layout2D/Grid/GridItem"
import {GridLayout} from "UIKit.lspkg/Scripts/Components/Layout2D/Grid/GridLayout"
import {ContentHorizontalAlignment, ContentVerticalAlignment} from "UIKit.lspkg/Scripts/Components/Layout2D/LayoutTypes"
import {ScrollWindow} from "UIKit.lspkg/Scripts/Components/ScrollWindow/ScrollWindow"
import {FontWeight} from "UIKit.lspkg/Scripts/Components/TextStylePresets/TextStylePresets"
import {RoundedRectangle, RoundedRectBlendMode} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {IMAGE_MATERIAL_ASSET} from "UIKit.lspkg/Scripts/Utility/Assets"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import {RetroUI, RETRO} from "../RetroUI"
import {setTextRect} from "UIKit.lspkg/Scripts/Utility/UIKitUtilities"
import {VisibilityGroup} from "UIKit.lspkg/Scripts/Utility/VisibilityGroup"
import {WorldCard} from "./WorldCard"

type Item = {name: string; label: string; png: string; glb?: string | null; taken?: string; place?: string | null}
/** Combined: what a pulled-out card carries, so GameFlow can put the item's 3D model in an empty slot */
export type PulledItem = Item & {glbUrl: string | null}
type Fade = {value: number; from: number; to: number; time: number; duration: number}
type Tile = {item: Item; obj: SceneObject; gridItem: GridItem; cutout: SceneObject; slot: RoundedRectangle; glow: Fade}
type Gesture = {
  tile: Tile
  interactor: Interactor
  mode: TargetingMode
  distance: number // ray length to the tile at pinch start (indirect)
  start: vec3 | null
  decided: "scroll" | "drag" | null
  card: WorldCard | null
  tapFrom: vec3 | null // where a tap started (fingertip for poke), to tell a tap from a swipe
}

const DECIDE_CM = 1.5 // hand travel before a pinch is classified as scroll vs drag-out (ScrollWindow waits 2.5 cm)
const LABEL_CM = 0 // no place/date lines under the slots any more
/** the tiles' resting cyan rim; it lights white on hover */
const SLOT_RIM = new vec4(0.27, 0.85, 1, 0.45)
const CUTOUT_FILL = 0.94 // cutout fits inside this share of the slot
const GLOW_IN = 0.15 // hover rim fade in / out, s (ease-out)
const GLOW_OUT = 0.2
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/**
 * Inventory of cutouts from the backend's /api/library, in a movable panel with a
 * vertically scrolling grid.
 *  - Pinch an item with the ray and pull it sideways or toward you: a copy follows your hand
 *    and stays where you let go. Pinch-dragging up/down scrolls the grid instead.
 *  - Pinch an item up close (fingers on the slot): a copy comes out with your pinch in any
 *    direction and stays where you let go. A fingertip swipe still scrolls.
 *  - Tap an item (poke, or pinch and let go without pulling): it slides out and goes in like a quick pinch-out.
 * The original always stays in the inventory. New photos show up on the next poll.
 * Each item sits in a glass slot with where and when it was photographed underneath;
 * hovering a slot fades in a white rim.
 */
@component
export class InventoryPanel extends BaseScriptComponent {
  /** Combined: GameFlow hooks these up to MeshGenerator's model cache */
  static prefetchModels: ((urls: string[]) => void) | null = null
  static cachedModel: ((url: string) => {mesh: RenderMesh; material: Material} | null) | null = null

  @input serverUrl: string = "https://web-production-3df27f50.up.railway.app"
  @input @hint("Seconds between library polls") refreshSeconds: number = 10
  @input columns: number = 3
  @input @hint("Rows visible without scrolling") visibleRows: number = 3
  @input @hint("Slot size, cm (the place/date lines go under it)") tileSize: number = 7
  @input @hint("Gap between tiles, cm") gap: number = 1
  @input @hint("Size of a copy placed in the world, cm") cardSize: number = 15
  @input @allowUndefined @hint("Loading / empty / error message, shown over the grid") statusText: Text
  @input
  @hint("Combined, testing only: this many seconds after the inventory first loads, pull its first item out as if by hand (0 = off)")
  testPullSeconds: number = 0
  private testPulled = false

  private internet: InternetModule = require("LensStudio:InternetModule")
  private media: RemoteMediaModule = require("LensStudio:RemoteMediaModule")
  private textures: Record<string, Texture> = {}
  private scroll: ScrollWindow
  private grid: GridLayout
  private tiles: Tile[] = []
  private shownKey: string | null = null
  private gesture: Gesture | null = null
  private pollEvent: DelayedCallbackEvent
  private loading = false
  private visibility: VisibilityGroup | null = null

  /** True while a tile is held (pinch or poke in progress, or a copy being dragged out). */
  get busy(): boolean {
    // Combined: only while the finger / pinch is really still on (a drag-out card counts until it is let go)
    const g = this.gesture
    return g !== null && (g.card !== null || g.interactor.currentTrigger !== InteractorTriggerType.None)
  }

  /** Combined: the hand carrying the panel (0 left, 1 right, -1 none); its own fingers can't grab tiles */
  carryHand = -1
  private staleTime = 0

  /** Combined: a hold whose finger let go without the tile hearing it (hand turned away, tracking lost) is dropped */
  private clearStaleGesture() {
    const g = this.gesture
    if (!g || g.card || g.interactor.currentTrigger !== InteractorTriggerType.None) {
      this.staleTime = 0
      return
    }
    this.staleTime += getDeltaTime()
    if (this.staleTime < 0.3) return
    this.staleTime = 0
    this.gesture = null
    this.scroll.scrollingPaused = false
  }

  /** 0..1 fade of the whole panel: frame, tiles and status text. */
  set opacity(value: number) {
    // Combined: our retro panel is left out of UIKit's VisibilityGroup and faded here. After a fade to 0 and
    // back, the group's override left it invisible (the panel lost its frame after the first hide/show).
    if (!this.visibility)
      this.visibility = new VisibilityGroup(this.sceneObject, {excludeIf: (o) => o.name === "InventoryRetroPanel"})
    this.visibility.opacity = value
    if (this.retroPanel) {
      if (!this.retroColors) {
        this.retroColors = []
        this.forRetroParts((v) => this.retroColors!.push(v.mainPass.baseColor))
      }
      let i = 0
      this.forRetroParts((v) => {
        const c = this.retroColors![i++]
        if (c) v.mainPass.baseColor = new vec4(c.x, c.y, c.z, c.w * value)
      })
    }
  }
  private retroColors: vec4[] | null = null
  private forRetroParts(fn: (v: RenderMeshVisual) => void) {
    const walk = (o: SceneObject) => {
      for (const v of o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]) fn(v)
      for (let i = 0; i < o.getChildrenCount(); i++) walk(o.getChild(i))
    }
    if (this.retroPanel) walk(this.retroPanel)
  }

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.start())
    this.createEvent("UpdateEvent").bind(() => {
      this.tickDrag()
      this.clearStaleGesture()
      this.tickGlow()
    })
    this.pollEvent = this.createEvent("DelayedCallbackEvent")
    this.pollEvent.bind(() => this.refresh())
    // Polling pauses while the panel is hidden; catch up as soon as it is shown again.
    this.createEvent("OnEnableEvent").bind(() => {
      if (this.scroll && !this.loading) this.pollEvent.reset(0)
    })
  }

  private start() {
    const cols = Math.max(1, this.columns)
    const rows = Math.max(1, this.visibleRows)
    const width = cols * this.tileSize + (cols - 1) * this.gap
    const height = rows * this.cellHeight + (rows - 1) * this.gap

    const frame = this.sceneObject.createComponent(Frame.getTypeName()) as Frame
    frame.autoScaleContent = false
    frame.allowScaling = false
    frame.allowTranslation = false // the hand carries the panel (InventoryHandFollow)
    frame.onInitialized.add(() => {
      const pad = 0.8
      const head = 2.4 // room for the INVENTORY title above the grid
      const foot = 2.0 // Combined: room for the DRAG OBJECT INTO SCENE hint under it
      const w = width + pad,
        h = height + pad + head + foot
      frame.innerSize = new vec2(w, h)
      new CanvasController(this.sceneObject).ensure(new vec2(w, h))
      this.retroChrome(frame, w, h)
      this.addTitle(frame.content, h / 2 - head / 2 - pad / 4, w)
      this.addTitle(frame.content, -h / 2 + foot / 2 + pad / 4, w * 0.8, "Drag object into scene", 1.5)

      const scrollObj = createChildSceneObjectWithParentLayer("InventoryScroll", frame.content)
      scrollObj.getTransform().setLocalPosition(new vec3(0, (foot - head) / 2, 0.2)) // between title and hint; one +Z lift off the frame body
      this.scroll = scrollObj.createComponent(ScrollWindow.getTypeName()) as ScrollWindow
      this.scroll.contentOrigin = "TopLeft"
      this.scroll.windowSize = new vec2(width, height)
      this.scroll.vertical = true
      this.scroll.horizontal = false
      this.scroll.initialize()

      const gridObj = createChildSceneObjectWithParentLayer("InventoryGrid", scrollObj)
      this.grid = gridObj.createComponent(GridLayout.getTypeName()) as GridLayout
      this.grid.width = width
      this.grid.horizontalAlignment = ContentHorizontalAlignment.Left
      this.grid.verticalAlignment = ContentVerticalAlignment.Top
      this.grid.templateColumns = `repeat(${cols}, ${this.tileSize}cm)`
      this.grid.templateRows = ""
      this.grid.autoRows = `${this.cellHeight}cm`
      this.grid.columnGap = this.gap
      this.grid.rowGap = this.gap
      this.scroll.addObject(gridObj)
      this.scroll.scrollDimensions = new vec2(width, height)

      this.setStatus("Loading inventory…")
      this.refresh()
    })
  }

  /** Hide UIKit's grey frame (panel, drawer, shadow) and put the game's retro HUD panel behind the grid instead */
  private retroFrame: Frame | null = null

  private retroChrome(frame: Frame, w: number, h: number) {
    this.retroFrame = frame
    try {
      frame.hasShadow = false
    } catch (e) {}
    this.retroSize = new vec2(w, h)
    this.buildRetroPanel()
    this.hideChrome()
    // UIKit can build or re-enable parts of its frame later (theme, drawer, shadow; timing differs on device):
    // hide again a few times, and whenever the panel is shown
    for (const t of [0.1, 0.5, 1.5, 4]) {
      const ev = this.createEvent("DelayedCallbackEvent")
      ev.bind(() => this.hideChrome())
      ev.reset(t)
    }
    // Combined: on every show UIKit turns its own (see-through) panel back on AFTER this runs; it sits just in
    // front of the retro panel and hid it. Keep hiding the chrome for the first frames after each show.
    this.createEvent("OnEnableEvent").bind(() => {
      this.hideChrome()
      this.chromeFrames = 15
    })
    this.createEvent("LateUpdateEvent").bind(() => {
      if (this.chromeFrames <= 0) return
      this.chromeFrames--
      this.hideChrome()
    })
  }
  private chromeFrames = 0

  private retroSize: vec2 | null = null
  private buildRetroPanel() {
    const frame = this.retroFrame
    if (!frame || !this.retroSize || !RetroUI.instance) return
    if (this.retroPanel) this.retroPanel.destroy()
    this.retroColors = null
    this.retroPanel = RetroUI.panel(frame.content, this.retroSize.x, this.retroSize.y, RETRO.secondary, 10, "InventoryRetroPanel")
    if (this.visibility) this.opacity = this.visibility.opacity
  }

  /** "INVENTORY" across the top of the panel, in the buttons' font and colours */
  private addTitle(parent: SceneObject, y: number, w: number, label = "Inventory", h = 2.6) {
    if (!RetroUI.instance) return
    const o = createChildSceneObjectWithParentLayer("InventoryTitle", parent)
    o.getTransform().setLocalPosition(new vec3(0, y, 0.25))
    const t = o.createComponent("Component.Text") as Text
    t.text = label
    RetroUI.styleLabel(t, w, h, [label])
    t.setRenderOrder(40)
    const p = RETRO.secondary
    t.textFill.color = p.text
    if (t.outlineSettings && t.outlineSettings.fill)
      t.outlineSettings.fill.color = new vec4((p.text.x + p.glow.x) / 2, (p.text.y + p.glow.y) / 2, (p.text.z + p.glow.z) / 2, 1)
  }

  /** Turn off every visual of UIKit's frame (everything on this panel outside its content) */
  private retroPanel: SceneObject | null = null

  private hideChrome() {
    const frame = this.retroFrame
    if (!frame) return
    const content = frame.content
    const hide = (o: SceneObject) => {
      // isSame, not ===: the engine can hand back a different wrapper for the same object,
      // and then the retro panel inside content was hidden too (it vanished after a hide/show)
      if (o.isSame(content) || o.name === "InventoryRetroPanel") return
      for (const v of o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]) v.enabled = false
      for (let i = 0; i < o.getChildrenCount(); i++) hide(o.getChild(i))
    }
    for (const v of this.sceneObject.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]) v.enabled = false
    for (let i = 0; i < this.sceneObject.getChildrenCount(); i++) hide(this.sceneObject.getChild(i))
    // and make sure the game's own panel is on
    const show = (o: SceneObject) => {
      for (const v of o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]) v.enabled = true
      for (let i = 0; i < o.getChildrenCount(); i++) show(o.getChild(i))
    }
    if (this.retroPanel) show(this.retroPanel)
  }

  // ─── Backend ─────────────────────────────────────────────────────────

  private async refresh() {
    if (this.loading) return
    this.loading = true
    try {
      const res = await this.internet.fetch(this.serverUrl + "/api/library", {method: "GET"})
      if (res.status !== 200) throw new Error("HTTP " + res.status)
      const rawItems: Item[] = (await res.json()).items || []
      const items = this.dedupe(rawItems)
      // Combined: start downloading every item's 3D model now, so pulling one out is instant
      if (InventoryPanel.prefetchModels)
        InventoryPanel.prefetchModels(items.filter((i) => i.glb).map((i) => this.serverUrl + i.glb))
      const key = items.map((i) => i.name).join(",")
      // Never rebuild under a hand that is holding a tile; the next poll catches up.
      if (key !== this.shownKey && !this.gesture) {
        await Promise.all(items.filter((i) => !this.textures[i.name]).map((i) => this.loadTexture(i)))
        const ready = items.filter((i) => this.textures[i.name])
        if (!this.gesture) {
          this.rebuild(ready)
          if (ready.length === items.length) this.shownKey = key // else retry the missing ones next poll
        }
      }
    } catch (e) {
      print("[Inventory] library fetch failed: " + e)
      if (this.tiles.length === 0) this.setStatus("Can't reach the inventory server")
    }
    this.loading = false
    this.pollEvent.reset(Math.max(1, this.refreshSeconds))
  }

  /** Skip items already present (by name, png, glb, or non-generic label). */
  private dedupe(items: Item[]): Item[] {
    const seenIds = new Set<string>()
    const seenLabels = new Set<string>()
    return items.filter((item) => {
      const id = item.name || item.png || item.glb
      if (!id || seenIds.has(id)) return false
      if (item.png && seenIds.has(item.png)) return false
      const normLabel = (item.label || "").trim().toLowerCase()
      if (normLabel && normLabel !== "scan" && seenLabels.has(normLabel)) return false
      seenIds.add(id)
      if (item.png) seenIds.add(item.png)
      if (normLabel && normLabel !== "scan") seenLabels.add(normLabel)
      return true
    })
  }

  private loadTexture(item: Item): Promise<void> {
    return new Promise((resolve) => {
      const resource = this.internet.makeResourceFromUrl(this.serverUrl + item.png)
      this.media.loadResourceAsImageTexture(
        resource,
        (tex) => {
          this.textures[item.name] = tex
          resolve()
        },
        (err) => {
          print("[Inventory] image failed for " + item.name + ": " + err)
          resolve()
        }
      )
    })
  }

  // ─── Grid ────────────────────────────────────────────────────────────

  private rebuild(items: Item[]) {
    this.grid.removeItems(this.tiles.map((t) => t.gridItem))
    this.tiles.forEach((t) => t.obj.destroy())
    this.tiles = items.map((item) => this.createTile(item))
    this.grid.addItems(this.tiles.map((t) => t.gridItem))

    const cols = Math.max(1, this.columns)
    const rows = Math.max(Math.max(1, this.visibleRows), Math.ceil(items.length / cols))
    // Also refreshes ScrollWindow's managed collider set, so the new tiles are targetable.
    this.scroll.scrollDimensions = new vec2(this.grid.width, rows * this.cellHeight + (rows - 1) * this.gap)
    this.visibility?.refresh() // new tiles join the current fade
    this.setStatus(items.length ? "" : "No items yet.\nTake some photos!")
    print("[Inventory] showing " + items.length + " items")
    if (this.testPullSeconds > 0 && !this.testPulled && this.tiles.length) {
      this.testPulled = true
      const tile = this.tiles.find((t) => t.item.glb) || this.tiles[0]
      const ev = this.createEvent("DelayedCallbackEvent")
      ev.bind(() => {
        print("[Inventory] test pull of " + tile.item.label + " (" + tile.item.name + ")")
        this.spawnCard(tile, tile.cutout.getTransform().getWorldPosition()).release()
      })
      ev.reset(this.testPullSeconds)
    }
  }

  private get cellHeight(): number {
    return this.tileSize + LABEL_CM
  }

  /**
   * Item_<name>   box collider + GridItem + Interactable; the grid sizes the box to the cell and only moves the object
   *  ├─ Slot      glass rounded rectangle; its inset border is the hover rim
   *  ├─ Cutout    the photo cutout, lifted toward the viewer
   *  ├─ Place     neighbourhood
   *  └─ Date      "Dec 10"
   */
  private createTile(item: Item): Tile {
    const obj = createChildSceneObjectWithParentLayer("Item_" + item.name, this.grid.sceneObject)
    const slotY = this.cellHeight / 2 - this.tileSize / 2 // slot at the top of the cell, labels below

    const slotObj = createChildSceneObjectWithParentLayer("Slot", obj)
    slotObj.getTransform().setLocalPosition(new vec3(0, slotY, 0))
    const slot = slotObj.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
    slot.size = new vec2(this.tileSize, this.tileSize)
    slot.cornerRadius = 0.25
    slot.blendMode = RoundedRectBlendMode.Normal
    slot.backgroundColor = new vec4(0.27, 0.85, 1, 0.1) // a faint cyan well, like the HUD
    slot.border = true
    slot.borderSize = 0.12
    slot.borderColor = SLOT_RIM // brightens on hover (tickGlow)
    slot.initialize() // build the mesh now so the panel's fade group sees it

    const cutout = createChildSceneObjectWithParentLayer("Cutout", obj)
    const ct = cutout.getTransform()
    ct.setLocalPosition(new vec3(0, slotY, 0.3))
    ct.setLocalScale(vec3.one().uniformScale(this.tileSize * CUTOUT_FILL))
    const image = cutout.createComponent("Component.Image") as Image
    image.mainMaterial = IMAGE_MATERIAL_ASSET.clone()
    image.mainPass.baseTex = this.textures[item.name]
    image.stretchMode = StretchMode.Fit


    const collider = obj.createComponent("Physics.ColliderComponent") as ColliderComponent
    const box = Shape.createBoxShape()
    box.size = new vec3(this.tileSize, this.cellHeight, 0.5)
    collider.shape = box
    const gridItem = obj.createComponent(GridItem.getTypeName()) as GridItem
    gridItem.overrideWidth = this.tileSize
    gridItem.overrideHeight = this.cellHeight

    const tile: Tile = {item, obj, gridItem, cutout, slot, glow: {value: 0, from: 0, to: 0, time: 0, duration: 0}}
    const interactable = obj.createComponent(Interactable.getTypeName()) as Interactable
    interactable.targetingMode = TargetingMode.All // default excludes poke
    // A fingertip touch must pick the tile, not the ScrollWindow's collider in the same plane.
    interactable.targetingPriority = TargetingPriority.High
    // Fires on the first hand/ray to arrive and the last to leave, so two hands can't leave it lit.
    interactable.onHoverEnter.add(() => setFade(tile.glow, 1, GLOW_IN))
    interactable.onHoverExit.add(() => setFade(tile.glow, 0, GLOW_OUT))
    interactable.onTriggerStart.add((e) => this.onTileStart(tile, e))
    interactable.onTriggerUpdate.add((e) => this.onTileUpdate(tile, e))
    interactable.onTriggerEnd.add(() => this.onTileEnd(tile, false))
    interactable.onTriggerEndOutside.add(() => this.onTileEnd(tile, false))
    interactable.onTriggerCanceled.add(() => this.onTileEnd(tile, true))
    return tile
  }

  /**
   * Centered small text whose top edge is at `top`, wrapping to at most `maxLines` lines
   * (shrinking if it still doesn't fit). Returns the height it actually takes, cm.
   * Em height in cm = size / 43.886.
   */
  private label(parent: SceneObject, s: string, top: number, size: number, grey: number, weight: FontWeight, maxLines: number): number {
    const lineH = (size / 43.886) * 1.3
    const boxH = lineH * maxLines
    const o = createChildSceneObjectWithParentLayer("Label", parent)
    o.getTransform().setLocalPosition(new vec3(0, top - boxH / 2, 0.05))
    const t = o.createComponent("Component.Text") as Text
    t.text = s
    t.size = size
    t.weight = weight
    t.horizontalAlignment = HorizontalAlignment.Center
    t.verticalAlignment = VerticalAlignment.Top
    t.horizontalOverflow = HorizontalOverflow.Wrap
    t.verticalOverflow = VerticalOverflow.Shrink
    t.textFill.color = new vec4(grey, grey, grey, 1)
    t.depthTest = true
    setTextRect(t, o, this.tileSize, boxH)
    return t.getBoundingBox().getSize().y
  }

  private tickGlow() {
    const dt = getDeltaTime()
    for (const tile of this.tiles) {
      if (stepFade(tile.glow, dt)) {
        const k = tile.glow.value
        tile.slot.borderColor = new vec4(
          SLOT_RIM.x + (1 - SLOT_RIM.x) * k,
          SLOT_RIM.y + (1 - SLOT_RIM.y) * k,
          SLOT_RIM.z + (1 - SLOT_RIM.z) * k,
          SLOT_RIM.w + (1 - SLOT_RIM.w) * k
        )
      }
    }
  }

  // ─── Tile gestures ───────────────────────────────────────────────────

  private onTileStart(tile: Tile, e: InteractorEvent) {
    if (this.gesture) return
    const interactor = e.interactor
    // Combined: the hand the panel rides on would poke its own tiles when the arm turns
    if (this.carryHand >= 0 && (interactor.inputType & (this.carryHand === 0 ? InteractorInputType.LeftHand : InteractorInputType.RightHand)) !== 0) return
    const tilePos = tile.obj.getTransform().getWorldPosition()
    const g: Gesture = {
      tile,
      interactor,
      mode: interactor.activeTargetingMode,
      distance: interactor.startPoint ? interactor.startPoint.distance(interactor.targetHitPosition ?? tilePos) : 0,
      start: null,
      decided: null,
      card: null,
      tapFrom: null
    }
    g.start = this.pointer(g)
    g.tapFrom = g.mode === TargetingMode.Poke ? interactor.endPoint : g.start
    this.gesture = g
    if (g.mode === TargetingMode.Direct) this.scroll.scrollingPaused = true // close pinch = drag-out only
  }

  private onTileUpdate(tile: Tile, e: InteractorEvent) {
    const g = this.gesture
    if (!g || g.tile !== tile || g.decided === "scroll") return
    if (g.mode === TargetingMode.Poke) {
      // A close pinch starts as a poke (the fingertip touches first); IK reports the pinch
      // closing as an update on the same trigger, never a new start. Promote it here.
      if ((g.interactor.currentTrigger & InteractorTriggerType.Pinch) === 0) return
      g.mode = TargetingMode.Direct
      g.start = this.pointer(g)
      g.tapFrom = g.start
      // ScrollWindow tracks the fingertip itself and ignores stopPropagation, so pause it outright.
      this.scroll.scrollingPaused = true
      print("[Inventory] close pinch on " + tile.item.label)
      return
    }
    // Until decided, hold the event back from the ScrollWindow so it can't start scrolling first.
    e.stopPropagation()
    if (g.decided === "drag") return

    const p = this.pointer(g)
    if (!p || !g.start) return
    const delta = p.sub(g.start)
    if (delta.length < DECIDE_CM) return
    if (g.mode !== TargetingMode.Direct) {
      // Ray pinch: up/down scrolls, anything else pulls the item out.
      const t = this.getTransform()
      const vertical = Math.abs(delta.dot(t.up))
      const other = Math.max(Math.abs(delta.dot(t.right)), Math.abs(delta.dot(t.forward)))
      if (vertical >= other) {
        g.decided = "scroll" // let the next update through to the ScrollWindow
        return
      }
    }
    g.decided = "drag"
    this.scroll.scrollingPaused = true
    const tilePos = tile.cutout.getTransform().getWorldPosition()
    g.card = this.spawnCard(tile, tilePos)
    g.card.followPoint(() => this.pointer(g))
    print("[Inventory] dragging out " + tile.item.label)
  }

  private onTileEnd(tile: Tile, canceled: boolean) {
    const g = this.gesture
    if (!g || g.tile !== tile) return
    // A drag-out ends when the hand lets go (tickDrag), not here: the tile can lose the
    // interactor early once the ray leaves the window and ScrollWindow turns its collider off.
    if (g.card) return
    this.gesture = null
    if (g.mode === TargetingMode.Direct) this.scroll.scrollingPaused = false // close pinch let go without pulling
    // Combined: a tap (poke, or a pinch let go before it pulled or scrolled) acts like a quick pinch-out
    if (!canceled && g.decided === null && !this.movedFar(g)) this.tapOut(tile)
  }

  /** Combined: did the finger / pinch travel far enough that this was a swipe (scroll), not a tap? */
  private movedFar(g: Gesture): boolean {
    const tip = (): vec3 | null => (g.mode === TargetingMode.Poke ? g.interactor.endPoint : this.pointer(g))
    if (!g.tapFrom) return false
    const now = tip()
    return !!now && now.distance(g.tapFrom) > DECIDE_CM
  }

  /** Combined: the item slides out of its tile toward you, then is let go (into a free slot, like a pinch-out) */
  private tapOut(tile: Tile) {
    const from = tile.cutout.getTransform().getWorldPosition()
    const t = this.getTransform()
    const to = from.add(t.forward.uniformScale(this.cardSize * 1.6)).add(t.up.uniformScale(this.cardSize * 0.3))
    const card = this.spawnCard(tile, from)
    let k = 0
    const dur = 0.28
    card.followPoint(() => {
      k = Math.min(1, k + getDeltaTime() / dur)
      const e = 1 - Math.pow(1 - k, 3)
      return vec3.lerp(from, to, e)
    })
    const done = this.createEvent("DelayedCallbackEvent")
    done.bind(() => card.release())
    done.reset(dur + 0.05)
    print("[Inventory] tap: pulling out " + tile.item.label)
  }

  private tickDrag() {
    const g = this.gesture
    if (!g || !g.card || g.interactor.currentTrigger !== InteractorTriggerType.None) return
    this.gesture = null
    g.card.release()
    this.scroll.scrollingPaused = false
    print("[Inventory] placed " + g.tile.item.label)
  }

  /** Combined: a world copy of the tile that knows its item (and its GLB) */
  private spawnCard(tile: Tile, pos: vec3): WorldCard {
    const glbUrl = tile.item.glb ? this.serverUrl + tile.item.glb : null
    // Combined: the 3D model when it's cached, else the cut-out photo
    const model = glbUrl && InventoryPanel.cachedModel ? InventoryPanel.cachedModel(glbUrl) : null
    const card = WorldCard.spawn(this.textures[tile.item.name], this.cardSize, pos, this.sceneObject.layer, model)
    card.item = {...tile.item, glbUrl}
    return card
  }

  /** Where the held item should be: the pinch point (close) or the ray at its grab distance (indirect/mouse). */
  private pointer(g: Gesture): vec3 | null {
    const i = g.interactor
    if (g.mode === TargetingMode.Direct) {
      // Between thumb and index tips; IK's endPoint is the index tip alone.
      if (i instanceof HandInteractor) return i.hand.indexTip.position.add(i.hand.thumbTip.position).uniformScale(0.5)
      return i.endPoint
    }
    if (!i.startPoint || !i.direction) return null
    return i.startPoint.add(i.direction.uniformScale(g.distance))
  }

  private setStatus(msg: string) {
    if (!this.statusText) return
    this.statusText.text = msg
    this.statusText.sceneObject.enabled = msg.length > 0
  }
}

/** "2026-12-10T14:32:00" -> "Dec 10" */
function formatDate(iso?: string): string | null {
  const m = iso && /^\d{4}-(\d\d)-(\d\d)/.exec(iso)
  return m ? MONTHS[parseInt(m[1], 10) - 1] + " " + parseInt(m[2], 10) : null
}

/** Start an ease-out fade toward `to`; a reversal mid-fade starts from the current value and takes proportionally less time. */
function setFade(f: Fade, to: number, seconds: number) {
  if (f.to === to) return
  f.from = f.value
  f.to = to
  f.time = 0
  f.duration = seconds * Math.abs(to - f.value)
}

/** Advance a fade; true if the value changed. */
function stepFade(f: Fade, dt: number): boolean {
  if (f.value === f.to) return false
  f.time += dt
  const x = f.duration > 0 ? Math.min(1, f.time / f.duration) : 1
  f.value = x >= 1 ? f.to : f.from + (f.to - f.from) * (1 - Math.pow(1 - x, 3))
  return true
}
