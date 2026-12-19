import * as THREE from "three";
import type { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import type { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import type { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { OutputPass } from "three/addons/postprocessing/OutputPass.js";

/** Optional cinematic rendering, with a bounded pixel budget for large screens. */
export class RenderQuality {
  enabled = false;
  private composer?: EffectComposer;
  private ao?: GTAOPass;
  private bloom?: UnrealBloomPass;
  private output?: OutputPass;
  private revision = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private setShadows: (enabled: boolean) => void,
  ) {}

  async setEnabled(enabled: boolean) {
    const revision = ++this.revision;
    if (enabled === this.enabled) return;
    if (enabled && this.renderer.extensions.has("EXT_color_buffer_float")) {
      try {
        const [{ EffectComposer }, { RenderPass }, { GTAOPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
          import("three/addons/postprocessing/EffectComposer.js"),
          import("three/addons/postprocessing/RenderPass.js"),
          import("three/addons/postprocessing/GTAOPass.js"),
          import("three/addons/postprocessing/UnrealBloomPass.js"),
          import("three/addons/postprocessing/OutputPass.js"),
        ]);
        if (revision !== this.revision) return;
        this.composer = new EffectComposer(this.renderer);
        this.ao = new GTAOPass(this.scene, this.camera);
        this.ao.updateGtaoMaterial({ radius: 0.24, screenSpaceRadius: true, samples: 16 });
        this.ao.blendIntensity = 0.8;
        this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.38, 0.35, 1.15);
        this.output = new OutputPass();
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        this.composer.addPass(this.ao);
        this.composer.addPass(this.bloom);
        this.composer.addPass(this.output);
      } catch (error) {
        console.warn("HighRes ambient occlusion unavailable", error);
        this.releaseEffects();
      }
    } else this.releaseEffects();
    if (revision !== this.revision) return;
    this.enabled = enabled;
    this.renderer.toneMappingExposure = enabled ? 1.32 : 1.4;
    this.setShadows(enabled);
    this.resize();
  }

  resize() {
    const width = innerWidth, height = innerHeight;
    const ratio = this.enabled
      ? Math.min(Math.max(2, devicePixelRatio), 2.5, Math.sqrt(4_500_000 / (width * height)),
          this.renderer.capabilities.maxTextureSize / Math.max(width, height))
      : Math.min(devicePixelRatio, 1.6);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setPixelRatio(ratio);
      this.composer.setSize(width, height);
    }
  }

  draw() {
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  private releaseEffects() {
    if (this.ao) {
      this.ao.dispose();
      this.ao.gtaoMaterial.dispose();
      this.ao.blendMaterial.dispose();
    }
    this.output?.dispose();
    this.bloom?.dispose();
    this.composer?.dispose();
    this.ao = undefined;
    this.bloom = undefined;
    this.output = undefined;
    this.composer = undefined;
  }
}
