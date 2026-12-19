import * as THREE from "three";
import { layoutLevels, fitLevels } from "./levels.js";
import type {
  SceneBuilder,
  SceneLocation,
  VisibilityMode,
  Vec3,
  CameraView,
} from "./types.js";
export const v = (p: Vec3) => new THREE.Vector3(...p);
type PreparedScene = {
  definition: SceneLocation;
  highRes: boolean;
  root: THREE.Group;
  levels: Map<string, THREE.Group>;
  roofs: THREE.Group;
  ticks: ((time: number) => void)[];
};
export class SceneManager {
  readonly scene = new THREE.Scene();
  private root?: THREE.Group;
  private generation = 0;
  private residents = new Map<string, Promise<PreparedScene>>();
  private highRes = false;
  private levels = new Map<string, THREE.Group>();
  private levelRay = new THREE.Raycaster();
  private roofs?: THREE.Group;
  private ticks: ((time: number) => void)[] = [];
  private definition?: SceneLocation;
  private sun: THREE.DirectionalLight;
  private lightExtent = 0;
  private lightCenter = new THREE.Vector3(Infinity, Infinity, Infinity);
  currentLevel = "";
  visibility: VisibilityMode = "isolated";
  roofVisible = false;
  constructor(
    private camera: THREE.PerspectiveCamera,
    private renderer: THREE.WebGLRenderer,
    private loaders: Record<string, (highRes?: boolean) => Promise<SceneBuilder>>,
  ) {
    this.scene.background = new THREE.Color("#142426");
    this.scene.fog = new THREE.FogExp2("#142426", 0.0036);
    this.scene.add(new THREE.HemisphereLight(0xc3e2df, 0x4f3825, 2.2));
    const sun = (this.sun = new THREE.DirectionalLight(0xffe1af, 2.45));
    sun.position.set(-52, 85, 46);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, {
      left: -78,
      right: 78,
      top: 82,
      bottom: -82,
      near: 1,
      far: 200,
    });
    sun.shadow.bias = -0.00015;
    sun.shadow.normalBias = 0.15;
    this.scene.add(sun, sun.target);
    const rim = new THREE.DirectionalLight(0x77cad0, 0.85);
    rim.position.set(50, 22, -70);
    this.scene.add(rim);
  }
  async load(definition: SceneLocation, highRes = this.highRes): Promise<boolean> {
    const request = ++this.generation;
    if (this.definition?.id === definition.id && this.definition.sceneKey === definition.sceneKey && highRes === this.highRes) return true;
    const prepared = await this.prepare(definition, highRes);
    if (request !== this.generation) return false;
    this.activate(prepared);
    return true;
  }
  private key(definition: SceneLocation, highRes = this.highRes) {
    return definition.id + ":" + definition.sceneKey + (highRes ? ":high" : ":standard");
  }
  hasPrepared(definition: SceneLocation) {
    return this.residents.has(this.key(definition));
  }
  prepare(definition: SceneLocation, highRes = this.highRes): Promise<PreparedScene> {
    const key = this.key(definition, highRes);
    let prepared = this.residents.get(key);
    if (!prepared) {
      prepared = this.build(definition, highRes);
      this.residents.set(key, prepared);
      void prepared.catch(() => {
        if (this.residents.get(key) === prepared) this.residents.delete(key);
      });
    }
    return prepared;
  }
  private async build(definition: SceneLocation, highRes = false): Promise<PreparedScene> {
    const load = this.loaders[definition.sceneKey];
    if (!load) throw Error("No scene builder: " + definition.sceneKey);
    const builder = await load(highRes);
    const root = new THREE.Group();
    root.name = definition.id;
    const levels = new Map<string, THREE.Group>();
    for (const level of definition.levels) {
      const group = new THREE.Group();
      group.name = level.id;
      group.position.y = level.elevation;
      root.add(group);
      levels.set(level.id, group);
    }
    const roofs = new THREE.Group();
    roofs.name = "roofs";
    root.add(roofs);
    const ticks: ((t: number) => void)[] = [];
    try {
      builder({
        highRes,
        root,
        levelGroups: levels,
        roofs,
        camera: this.camera,
        fogColor: "#142426",
        addTick: (t) => ticks.push(t),
      });
    } catch (e) {
      disposeGroup(root);
      throw e;
    }
    return { definition, highRes, root, levels, roofs, ticks };
  }
  private activate({definition, highRes, root, levels, roofs, ticks}: PreparedScene) {
    this.release();
    this.root = root;
    this.levels = levels;
    this.roofs = roofs;
    this.ticks = ticks;
    this.definition = definition;
    this.highRes = highRes;
    const outdoors =
      definition.defaultLevel === "surface" && !definition.underground;
    const fog = this.scene.fog as THREE.FogExp2;
    fog.density = definition.id === "world" ? 0.00014 : outdoors ? 0.00145 : 0.0036;
    // Keep original underground lighting unchanged; cover the larger outdoor terrain with sunlight.
    const extent = outdoors
      ? Math.max(85, (definition.maxDistance ?? 230) * 0.37)
      : 78;
    Object.assign(this.sun.shadow.camera, {
      left: -extent,
      right: extent,
      top: extent,
      bottom: -extent,
      near: 1,
      far: outdoors ? 440 : 200,
    });
    this.sun.position.set(-52, 85, 46);
    this.sun.target.position.set(0, 0, 0);
    this.lightExtent = 0;
    this.lightCenter.set(Infinity, Infinity, Infinity);
    this.sun.shadow.bias = -0.00015;
    this.sun.shadow.normalBias = 0.15;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(root);
    this.currentLevel = definition.defaultLevel;
    this.visibility = "isolated";
    this.roofVisible = false;
    this.refresh();
  }
  // A continent-size shadow map cannot resolve buildings when the camera is
  // zoomed into a tiny registered town. Reframe the light, not the terrain.
  followSurfaceLight(target: THREE.Vector3, distance: number) {
    const desired = Math.max(1.35, Math.min(175, distance * 0.83));
    // Keep each zoom band on a fixed shadow grid. An arbitrary reprojection
    // during camera movement makes thin shadows shimmer along water edges.
    const extent = desired > this.lightExtent || desired < this.lightExtent / 1.23
      ? Math.min(175, 2 ** (Math.ceil(Math.log2(desired) * 4) / 4)) : this.lightExtent;
    if (extent === this.lightExtent && this.lightCenter.distanceTo(target) < extent * 0.18) return;
    this.lightExtent = extent;
    this.lightCenter.copy(target);
    const height = Math.max(9, extent * 1.5);
    const direction = new THREE.Vector3(-0.61, 1, 0.54);
    const right = new THREE.Vector3(direction.z, 0, -direction.x).normalize();
    const up = new THREE.Vector3().crossVectors(direction, right).normalize();
    const texel = 2 * extent / this.sun.shadow.mapSize.x;
    const snapped = this.sun.target.position.copy(target);
    for (const axis of [right, up]) {
      const coordinate = target.dot(axis);
      snapped.addScaledVector(axis, Math.round(coordinate / texel) * texel - coordinate);
    }
    this.sun.position.copy(snapped).addScaledVector(direction, height);
    Object.assign(this.sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 0.05, far: height * 3.5 + extent });
    this.sun.shadow.bias = -0.00012;
    this.sun.shadow.normalBias = Math.max(0.001, extent * 0.0011);
    this.sun.shadow.camera.updateProjectionMatrix();
    this.renderer.shadowMap.needsUpdate = true;
  }
  clear() {
    ++this.generation;
    this.release();
    this.definition = undefined;
    this.currentLevel = "";
    this.renderer.shadowMap.needsUpdate = true;
  }
  private release() {
    if (this.root) {
      this.scene.remove(this.root);
      // The coarse preview is temporary. Detailed roots are retained for fast
      // entry and exit, with only the active root attached to the renderer.
      if (this.definition?.sceneKey === "world-preview") {
        this.residents.delete(this.key(this.definition));
        disposeGroup(this.root);
      }
    }
    this.root = undefined;
    this.levels = new Map();
    this.roofs = undefined;
    this.ticks = [];
  }
  setHighResolution(enabled: boolean) {
    const size = Math.min(enabled ? 4096 : 2048, this.renderer.capabilities.maxTextureSize);
    const shadow = this.sun.shadow;
    if (shadow.mapSize.x !== size) {
      shadow.map?.dispose();
      shadow.map = null;
      shadow.mapSize.set(size, size);
      this.lightExtent = Infinity;
    }
    this.renderer.shadowMap.needsUpdate = true;
  }
  get active(): SceneLocation | undefined {
    return this.definition;
  }
  get geometryHighRes() { return this.highRes; }
  async changeGeometryQuality(highRes: boolean, definition = this.definition) {
    if (!definition) {
      this.highRes = highRes;
      if (!highRes) this.releaseHighRes();
      return true;
    }
    const level = this.currentLevel, visibility = this.visibility, roof = this.roofVisible;
    if (!(await this.load(definition, highRes))) return false;
    if (definition.levels.some(entry => entry.id === level)) this.setLevel(level);
    this.setVisibility(visibility);
    this.setRoof(roof);
    if (!highRes) this.releaseHighRes();
    return true;
  }
  releaseHighRes() {
    for (const [key, prepared] of this.residents) {
      if (!key.endsWith(":high")) continue;
      this.residents.delete(key);
      void prepared.then(scene => {
        if (scene.root !== this.root) disposeGroup(scene.root);
      }, () => {});
    }
  }
  setLayer(id: string, visible: boolean) {
    const layer = this.root?.getObjectByName("layer:" + id);
    if (layer) layer.visible = visible;
  }
  get hasRoof() {
    return !!this.roofs?.children.length;
  }
  elevation(id = this.currentLevel) {
    return this.levels.get(id)?.position.y ?? 0;
  }
  authoredElevation(id = this.currentLevel) {
    return this.definition?.levels.find((l) => l.id === id)?.elevation ?? 0;
  }
  levelVisible(id: string) {
    return !!this.levels.get(id)?.visible;
  }
  pickLevel(point: THREE.Vector2) {
    this.camera.updateMatrixWorld();
    this.levelRay.setFromCamera(point, this.camera);
    let closest = Infinity;
    let picked: string | undefined;
    for (const [id, group] of this.levels) {
      if (!group.visible) continue;
      group.updateMatrixWorld(true);
      const hit = this.levelRay.intersectObject(group, true)[0];
      if (hit && hit.distance < closest) {
        closest = hit.distance;
        picked = id;
      }
    }
    return picked;
  }
  setLevel(id: string) {
    if (!this.levels.has(id)) throw Error("Unknown level " + id);
    this.currentLevel = id;
    this.refresh();
  }
  setVisibility(mode: VisibilityMode) {
    this.visibility = mode;
    this.refresh();
  }
  setRoof(visible: boolean) {
    this.roofVisible = visible;
    this.refresh();
  }
  anchor(p: Vec3, levelId: string) {
    const result = v(p);
    result.y += this.elevation(levelId);
    return result;
  }
  overview(view: CameraView) {
    return fitLevels(
      view,
      [...this.levels.values()]
        .filter((l) => l.visible)
        .map((l) => l.position.y),
      this.elevation(),
    );
  }
  tick(t: number) {
    this.ticks.forEach((fn) => fn(t));
  }
  private refresh() {
    if (!this.definition) return;
    for (const l of layoutLevels(
      this.definition.levels,
      this.currentLevel,
      this.visibility,
    )) {
      const g = this.levels.get(l.id)!;
      g.visible = l.visible;
      g.position.y = l.y;
    }
    if (this.roofs)
      this.roofs.visible =
        this.roofVisible &&
        (this.visibility === "stacked" || this.levels.size === 1);
    this.renderer.shadowMap.needsUpdate = true;
  }
}
function disposeGroup(group: THREE.Group) {
  const geos = new Set<THREE.BufferGeometry>(),
    mats = new Set<THREE.Material>(),
    textures = new Set<THREE.Texture>();
  group.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
      geos.add(o.geometry);
      for (const m of Array.isArray(o.material) ? o.material : [o.material])
        if (m) mats.add(m);
    }
    if (o instanceof THREE.InstancedMesh) o.dispose();
    if (o instanceof THREE.Light && "shadow" in o) {
      const s = (o as THREE.DirectionalLight).shadow;
      s?.dispose();
    }
  });
  for (const m of mats) {
    if (m instanceof THREE.ShaderMaterial)
      for (const uniform of Object.values(m.uniforms))
        if (uniform.value instanceof THREE.Texture) textures.add(uniform.value);
    for (const val of Object.values(m))
      if (val instanceof THREE.Texture) textures.add(val);
    m.dispose();
  }
  textures.forEach((t) => t.dispose());
  geos.forEach((g) => g.dispose());
}
