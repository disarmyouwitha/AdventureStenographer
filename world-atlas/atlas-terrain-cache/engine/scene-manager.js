import * as THREE from "three";
import { layoutLevels, fitLevels } from "./levels.js";
export const v = (p) => new THREE.Vector3(...p);
export class SceneManager {
    camera;
    renderer;
    loaders;
    scene = new THREE.Scene();
    root;
    generation = 0;
    levels = new Map();
    roofs;
    ticks = [];
    definition;
    sun;
    lightExtent = 0;
    lightCenter = new THREE.Vector3(Infinity, Infinity, Infinity);
    currentLevel = "";
    visibility = "isolated";
    roofVisible = false;
    constructor(camera, renderer, loaders) {
        this.camera = camera;
        this.renderer = renderer;
        this.loaders = loaders;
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
    async load(definition) {
        const request = ++this.generation;
        if (this.definition?.id === definition.id && this.definition.sceneKey === definition.sceneKey)
            return true;
        const load = this.loaders[definition.sceneKey];
        if (!load)
            throw Error("No scene builder: " + definition.sceneKey);
        const builder = await load();
        if (request !== this.generation)
            return false;
        const root = new THREE.Group();
        root.name = definition.id;
        const levels = new Map();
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
        const ticks = [];
        try {
            builder({
                root,
                levelGroups: levels,
                roofs,
                camera: this.camera,
                fogColor: "#142426",
                addTick: (t) => ticks.push(t),
            });
        }
        catch (e) {
            disposeGroup(root);
            throw e;
        }
        this.release();
        this.root = root;
        this.levels = levels;
        this.roofs = roofs;
        this.ticks = ticks;
        this.definition = definition;
        const outdoors = definition.defaultLevel === "surface" && !definition.underground;
        const fog = this.scene.fog;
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
        return true;
    }
    // A continent-size shadow map cannot resolve buildings when the camera is
    // zoomed into a tiny registered town. Reframe the light, not the terrain.
    followSurfaceLight(target, distance) {
        const extent = Math.max(1.35, Math.min(175, distance * 0.83));
        if (Math.abs(extent - this.lightExtent) < extent * 0.14 && this.lightCenter.distanceTo(target) < extent * 0.18)
            return;
        this.lightExtent = extent;
        this.lightCenter.copy(target);
        this.sun.target.position.copy(target);
        const height = Math.max(9, extent * 1.5);
        this.sun.position.copy(target).add(new THREE.Vector3(-0.61, 1, 0.54).multiplyScalar(height));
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
    release() {
        if (this.root) {
            this.scene.remove(this.root);
            disposeGroup(this.root);
        }
        this.root = undefined;
        this.levels.clear();
        this.roofs = undefined;
        this.ticks = [];
    }
    get active() {
        return this.definition;
    }
    setLayer(id, visible) {
        const layer = this.root?.getObjectByName("layer:" + id);
        if (layer)
            layer.visible = visible;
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
    levelVisible(id) {
        return !!this.levels.get(id)?.visible;
    }
    setLevel(id) {
        if (!this.levels.has(id))
            throw Error("Unknown level " + id);
        this.currentLevel = id;
        this.refresh();
    }
    setVisibility(mode) {
        this.visibility = mode;
        this.refresh();
    }
    setRoof(visible) {
        this.roofVisible = visible;
        this.refresh();
    }
    anchor(p, levelId) {
        const result = v(p);
        result.y += this.elevation(levelId);
        return result;
    }
    overview(view) {
        return fitLevels(view, [...this.levels.values()]
            .filter((l) => l.visible)
            .map((l) => l.position.y), this.elevation());
    }
    tick(t) {
        this.ticks.forEach((fn) => fn(t));
    }
    refresh() {
        if (!this.definition)
            return;
        for (const l of layoutLevels(this.definition.levels, this.currentLevel, this.visibility)) {
            const g = this.levels.get(l.id);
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
function disposeGroup(group) {
    const geos = new Set(), mats = new Set(), textures = new Set();
    group.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
            geos.add(o.geometry);
            for (const m of Array.isArray(o.material) ? o.material : [o.material])
                if (m)
                    mats.add(m);
        }
        if (o instanceof THREE.InstancedMesh)
            o.dispose();
        if (o instanceof THREE.Light && "shadow" in o) {
            const s = o.shadow;
            s?.dispose();
        }
    });
    for (const m of mats) {
        if (m instanceof THREE.ShaderMaterial)
            for (const uniform of Object.values(m.uniforms))
                if (uniform.value instanceof THREE.Texture)
                    textures.add(uniform.value);
        for (const val of Object.values(m))
            if (val instanceof THREE.Texture)
                textures.add(val);
        m.dispose();
    }
    textures.forEach((t) => t.dispose());
    geos.forEach((g) => g.dispose());
}
//# sourceMappingURL=scene-manager.js.map