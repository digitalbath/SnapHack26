export type ModeChangedCallback = (index: number, id: string, label: string) => void

@component
export class InteractionModeManager extends BaseScriptComponent {
  @input
  @hint("Main scene camera")
  camera!: Camera

  @input
  @hint("Unique mode identifiers matching modeControllers order")
  modeIds: string[] = ["cloud_pull", "two_pinch", "finger_snap"]

  @input
  @hint("Display labels shown on the hand selector menu")
  modeLabels: string[] = ["Cloud Pull", "Two-Pinch", "Finger Snap"]

  @input
  @hint("ScriptComponents for each interaction mode (1-to-1 with modeIds)")
  modeControllers: ScriptComponent[] = []

  @input
  @hint("Default active mode index at startup")
  defaultModeIndex: number = 0

  private activeModeIndex: number = 0
  private menuOpen: boolean = false
  private listeners: ModeChangedCallback[] = []

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
  }

  private onStart(): void {
    const count = this.getModeCount()
    if (count === 0) {
      print("[InteractionModeManager] Warning: no modeControllers configured")
      return
    }
    const startIdx = Math.max(0, Math.min(count - 1, Math.floor(this.defaultModeIndex)))
    this.setActiveMode(startIdx)
  }

  public getCamera(): Camera {
    return this.camera
  }

  public getModeCount(): number {
    return Math.min(this.modeIds.length, this.modeLabels.length, this.modeControllers.length)
  }

  public getActiveModeIndex(): number {
    return this.activeModeIndex
  }

  public getActiveModeId(): string {
    return this.modeIds[this.activeModeIndex] || ""
  }

  public getActiveModeLabel(): string {
    return this.modeLabels[this.activeModeIndex] || ""
  }

  public getModeLabel(index: number): string {
    if (index < 0 || index >= this.modeLabels.length) {
      return ""
    }
    return this.modeLabels[index]
  }

  public isMenuOpen(): boolean {
    return this.menuOpen
  }

  public setMenuOpen(open: boolean): void {
    if (this.menuOpen === open) {
      return
    }
    this.menuOpen = open
    if (open) {
      // Gently reset active interaction visuals while user picks a mode
      const current = this.modeControllers[this.activeModeIndex] as any
      if (current && typeof current.onInteractionPaused === "function") {
        current.onInteractionPaused()
      }
    }
  }

  public addModeChangedListener(cb: ModeChangedCallback): void {
    this.listeners.push(cb)
  }

  public setActiveMode(index: number): void {
    const count = this.getModeCount()
    if (index < 0 || index >= count) {
      return
    }

    this.activeModeIndex = index

    for (let i = 0; i < this.modeControllers.length; i++) {
      const ctrl = this.modeControllers[i] as any
      if (!ctrl) {
        continue
      }
      const shouldEnable = i === index
      if (!shouldEnable && typeof ctrl.onInteractionDeactivated === "function") {
        ctrl.onInteractionDeactivated()
      }
      ctrl.enabled = shouldEnable
    }

    const id = this.getActiveModeId()
    const label = this.getActiveModeLabel()
    print("[InteractionModeManager] Active mode -> " + label + " (" + id + ")")

    for (let i = 0; i < this.listeners.length; i++) {
      this.listeners[i](index, id, label)
    }
  }
}
