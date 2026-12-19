import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
register("./three-loader.mjs", import.meta.url);
const THREE = await import("three");
const { SceneManager } = await import("../dist/atlas/engine/scene-manager.js");

const scene = (id, sceneKey = id) => ({
  id, sceneKey, defaultLevel: "surface",
  levels: [{ id: "surface", name: "Surface", elevation: 0, kind: "surface" }],
});

test("high-detail geometry is lazy, and switching back restores the resident standard scene", async () => {
  const built = [];
  const manager = new SceneManager(new THREE.PerspectiveCamera(), {shadowMap: {}}, {
    world: async highRes => ({root, highRes: contextHighRes}) => {
      assert.equal(highRes, contextHighRes);
      built.push(highRes);
      root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, highRes ? 4 : 1),
        new THREE.MeshBasicMaterial()));
    },
  });
  const world = scene("world");
  await manager.load(world);
  const original = manager.scene.getObjectByName("world");
  assert.deepEqual(built, [false]);
  assert.equal(manager.geometryHighRes, false);
  await manager.prepare(world, true);
  assert.equal(manager.scene.getObjectByName("world"), original);
  await manager.changeGeometryQuality(true);
  const upgraded = manager.scene.getObjectByName("world");
  let disposed = false;
  upgraded.children.find(child => child.isMesh).geometry.addEventListener("dispose", () => { disposed = true; });
  assert.notEqual(upgraded, original);
  assert.equal(manager.geometryHighRes, true);
  await manager.changeGeometryQuality(false);
  assert.equal(manager.scene.getObjectByName("world"), original);
  assert.equal(manager.geometryHighRes, false);
  assert.ok(disposed);
  assert.deepEqual(built, [false, true]);
});

test("preparing a portal retains the exterior and returning uses the same geometry", async () => {
  const built = new Map();
  const loader = id => async () => ({ root }) => {
    built.set(id, (built.get(id) ?? 0) + 1);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    mesh.name = id;
    root.add(mesh);
  };
  const renderer = { shadowMap: {}, capabilities: { maxTextureSize: 8192 } };
  const manager = new SceneManager(new THREE.PerspectiveCamera(), renderer, {
    world: loader("world"), windmill: loader("windmill"), "world-preview": loader("preview"),
  });
  const world = scene("world"), windmill = scene("windmill");
  await manager.load(scene("world", "world-preview"));
  const preview = manager.scene.getObjectByName("preview");
  let disposed = false;
  preview.geometry.addEventListener("dispose", () => { disposed = true; });
  await manager.load(world);
  assert.ok(disposed);
  const exterior = manager.scene.getObjectByName("world").children.find(child => child.isMesh);
  const preparing = manager.prepare(windmill);
  assert.equal(preparing, manager.prepare(windmill));
  await preparing;
  assert.equal(manager.active, world);
  assert.equal(manager.scene.getObjectByName("windmill"), undefined);
  await manager.load(windmill);
  assert.equal(manager.active, windmill);
  assert.equal(manager.scene.getObjectByName("world"), undefined);
  await manager.load(world);
  assert.equal(manager.scene.getObjectByName("world").children.find(child => child.isMesh), exterior);
  assert.deepEqual([...built], [["preview",1],["world",1],["windmill",1]]);
  manager.setHighResolution(true);
  assert.equal(manager.scene.children.find(node => node.isDirectionalLight).shadow.mapSize.x, 4096);
  manager.setHighResolution(false);
  assert.equal(manager.scene.children.find(node => node.isDirectionalLight).shadow.mapSize.x, 2048);
});
