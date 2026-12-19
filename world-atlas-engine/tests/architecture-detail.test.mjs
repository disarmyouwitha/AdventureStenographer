import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
register("./three-loader.mjs", import.meta.url);
const T = await import("three");
const { settlement } = await import("../dist/atlas/engine/settlement.js");
const { landmarks } = await import("../dist/atlas/engine/landmarks.js");
function fixture(highRes) {
  const root = new T.Group(), level = new T.Group();
  root.add(level);
  const ctx = { root, levelGroups: new Map([["surface", level]]), roofs: new T.Group(),
    camera: new T.PerspectiveCamera(), fogColor: 0, highRes, addTick: () => {} };
  return { root, level, ctx };
}
function stats(root) {
  const textures = new Set();
  let triangles = 0, meshes = 0;
  root.traverse(obj => {
    if (!obj.isMesh) return;
    meshes++;
    triangles += (obj.geometry.index?.count ?? obj.geometry.getAttribute("position").count) / 3;
    if (obj.material.map) textures.add(obj.material.map);
  });
  return { triangles, meshes, textures };
}
test("optional architectural detail increases polygon count and adds material textures without relocating structures", () => {
  const build = highRes => {
    const { root, level, ctx } = fixture(highRes);
    const a = settlement(level, ctx, 43);
    a.house(8, 2, -4, 5, 7, 5);
    a.windmill(11, 0, 16);
    const detail = landmarks(level, ctx);
    const house = detail.timberHouse(-10, 0, 6);
    const castle = detail.castle(30, 0, 25, "royal");
    return { ...stats(root), house: house.position.toArray(), castle: castle.position.toArray() };
  };
  const standard = build(false), high = build(true);
  assert.equal(standard.textures.size, 0);
  assert.ok(high.textures.size >= 4);
  for (const texture of high.textures) {
    assert.equal(texture.image.width, 512);
    assert.equal(texture.generateMipmaps, true);
  }
  assert.ok(high.triangles > standard.triangles * 1.6, `standard=${standard.triangles} high=${high.triangles}`);
  assert.ok(high.meshes > standard.meshes);
  assert.deepEqual(high.house, standard.house);
  assert.deepEqual(high.castle, standard.castle);
  console.log("Architecture fixture triangles", standard.triangles, high.triangles);
});
test("architectural textures are shared within one scene and distinct across scene disposal boundaries", () => {
  const a = fixture(true), b = fixture(true);
  const first = settlement(a.level, a.ctx);
  const second = settlement(a.root, { ...a.ctx });
  const third = settlement(b.level, b.ctx);
  assert.equal(first.stone[0].map, second.stone[0].map);
  assert.notEqual(first.stone[0].map, third.stone[0].map);
  assert.equal(first.stone[0].bumpMap, first.stone[1].bumpMap);
});
