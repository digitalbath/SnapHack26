@component
export class HandSignVisibilityController extends BaseScriptComponent {
    @input
    startVisible: boolean = true;

    @input
    maximumOpacity: number = 1.0;

    @input
    fadeInDuration: number = 0.5;

    @input
    fadeOutDuration: number = 0.5;

    @input
    fadeOutOnInteraction: boolean = true;

    @input
    interactionFadeDelay: number = 0.0;

    private readonly renderers: RenderMeshVisual[] = [];
    private readonly passes: Pass[] = [];
    private opacity = 0;
    private targetOpacity = 0;
    private fadeStart = 0;
    private fadeDuration = 0;
    private fadeElapsed = 0;
    private interactionDelayRemaining: number | null = null;

    onAwake(): void {
        this.collectRenderers(this.getSceneObject(), new Map<Material, Material>());
        this.setOpacity(this.startVisible ? this.maximumOpacity : 0);
        this.createEvent("UpdateEvent").bind(() => this.update(getDeltaTime()));
    }

    public show(): void {
        this.fadeTo(this.clampOpacity(this.maximumOpacity), this.fadeInDuration);
    }

    public hide(): void {
        this.fadeTo(0, this.fadeOutDuration);
    }

    public setOpacity(value: number): void {
        this.interactionDelayRemaining = null;
        this.fadeDuration = 0;
        this.targetOpacity = this.clampOpacity(value);
        this.applyOpacity(this.targetOpacity);
    }

    public onInteractionComplete(): void {
        if (!this.fadeOutOnInteraction || !this.isVisible()) {
            return;
        }
        const delay = this.nonNegative(this.interactionFadeDelay);
        if (delay === 0) {
            this.hide();
        } else {
            this.interactionDelayRemaining = delay;
        }
    }

    /** Reports the requested visibility, including while a fade is in progress. */
    public isVisible(): boolean {
        return this.targetOpacity > 0;
    }

    private collectRenderers(object: SceneObject, clones: Map<Material, Material>): void {
        for (const renderer of object.getComponents("Component.RenderMeshVisual")) {
            let managed = false;
            const materials = renderer.materials.map((material) => {
                if (!material?.mainPass || typeof material.mainPass.globalOpacity !== "number") {
                    return material;
                }
                managed = true;
                let clone = clones.get(material);
                if (!clone) {
                    clone = material.clone();
                    clones.set(material, clone);
                    this.passes.push(clone.mainPass);
                }
                return clone;
            });
            if (managed) {
                renderer.materials = materials;
                this.renderers.push(renderer);
            }
        }
        for (let i = 0; i < object.getChildrenCount(); i++) {
            this.collectRenderers(object.getChild(i), clones);
        }
    }

    private fadeTo(target: number, duration: number): void {
        this.interactionDelayRemaining = null;
        if (this.targetOpacity === target && this.fadeDuration > 0) {
            return;
        }
        this.targetOpacity = target;
        this.fadeStart = this.opacity;
        this.fadeElapsed = 0;
        this.fadeDuration = this.nonNegative(duration);
        if (this.fadeDuration === 0 || target === this.opacity) {
            this.fadeDuration = 0;
            this.applyOpacity(target);
        } else if (target > 0) {
            this.setRenderingEnabled(true);
        }
    }

    private update(delta: number): void {
        if (this.interactionDelayRemaining !== null) {
            if (delta < this.interactionDelayRemaining) {
                this.interactionDelayRemaining -= delta;
            } else {
                const timeAfterDelay = delta - this.interactionDelayRemaining;
                this.advanceFade(this.interactionDelayRemaining);
                this.hide();
                delta = timeAfterDelay;
            }
        }
        this.advanceFade(delta);
    }

    private advanceFade(delta: number): void {
        if (this.fadeDuration === 0) {
            return;
        }
        this.fadeElapsed += delta;
        const t = Math.min(1, this.fadeElapsed / this.fadeDuration);
        if (t === 1) {
            this.fadeDuration = 0;
            this.applyOpacity(this.targetOpacity);
            return;
        }
        const eased = t * t * (3 - 2 * t);
        this.applyOpacity(this.fadeStart + (this.targetOpacity - this.fadeStart) * eased);
    }

    private applyOpacity(value: number): void {
        const wasRendering = this.opacity > 0;
        this.opacity = value;
        for (const pass of this.passes) {
            pass.globalOpacity = value;
        }
        if (value === 0 || !wasRendering) {
            this.setRenderingEnabled(value > 0);
        }
    }

    private setRenderingEnabled(enabled: boolean): void {
        for (const renderer of this.renderers) {
            renderer.enabled = enabled;
        }
    }

    private clampOpacity(value: number): number {
        const maximum = Math.min(1, this.nonNegative(this.maximumOpacity));
        return Math.min(maximum, this.nonNegative(value));
    }

    private nonNegative(value: number): number {
        return Number.isFinite(value) ? Math.max(0, value) : 0;
    }
}
