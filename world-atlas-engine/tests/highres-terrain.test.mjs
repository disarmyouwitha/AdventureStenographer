import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
register("./three-loader.mjs",import.meta.url);
const T = await import("three");
const { buildRelief } = await import("../dist/atlas/engine/terrain.js");
const { decodeTerrainBake, loadTerrainBake, releaseHighResTerrainBakes } = await import("../dist/atlas/engine/terrain-bake.js");
const { terrainVersions, highResTerrainVersions } = await import("../dist/atlas/terrain-versions.js");

const tiles = (id, highRes = false) => {
  const version = (highRes ? highResTerrainVersions : terrainVersions)[id];
  const name = (highRes ? "highres-" : "") + id + ".bin.gz";
  return decodeTerrainBake(gunzipSync(readFileSync(new URL("../dist/" + version + "/bakes/" + name, import.meta.url))));
};
test("high-resolution bakes add sampled terrain vertices and preserve the standard releases", () => {
  for (const id of ["tanarius", "anuta-archipelago"]) {
    const standard = tiles(id);
    const high = tiles(id, true);
    assert.equal(standard.length, high.length);
    assert.ok(high.reduce((n,t) => n+t.heights.length,0) > 1.4*standard.reduce((n,t) => n+t.heights.length,0));
    assert.notEqual(terrainVersions[id], highResTerrainVersions[id]);
  }
});

test("high detail adds terrain samples, procedural ground finish and higher-poly trees", () => {
  const s = {
    id:"test", center:[0,0], scale:1, size:[10,10], baseHeight:1.85,
    coast:[[[-20,-20],[20,-20],[20,20],[-20,20]]],
    woods:[[[-5,-5],[5,-5],[5,5],[-5,5]]], treeCount:8, seed:12,
  };
  const build = highRes => {
    const root=new T.Group(),surface=new T.Group(),roofs=new T.Group();
    root.add(surface,roofs);
    buildRelief({root,levelGroups:new Map([["surface",surface]]),roofs,camera:new T.PerspectiveCamera(),fogColor:"#142426",addTick:()=>{},highRes},s);
    return surface.children;
  };
  const standard=build(false), high=build(true);
  const relief = children => children.filter(child=>child.userData.reliefSurface);
  assert.ok(relief(high)[0].geometry.attributes.position.count > 2*relief(standard)[0].geometry.attributes.position.count);
  assert.equal(relief(high)[0].material.customProgramCacheKey(),"atlas-ground-highres-v1");
  const instances = children => children.filter(child => child.isInstancedMesh);
  assert.equal(instances(standard).length,2);
  assert.ok(instances(high).length>instances(standard).length);
  const triangles = children => instances(children).reduce((sum,mesh) => sum + mesh.count*(mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count)/3,0);
  assert.ok(triangles(high)>2*triangles(standard));
});

test("opting into high-res terrain requests a separate URL and disabling frees only its decoded cache", async () => {
  const originalFetch = globalThis.fetch, requested=[];
  try {
    globalThis.fetch=async url=>{
      requested.push(url.href);
      return new Response(readFileSync(new URL(url.href)));
    };
    // Browser builds live at dist/atlas-<revision>. The unit test module's
    // compiled dist/atlas path has the same relative URL layout.
    await loadTerrainBake("anuta-archipelago");
    await loadTerrainBake("anuta-archipelago");
    assert.equal(requested.length,1);
    await loadTerrainBake("anuta-archipelago",true);
    assert.equal(requested.length,2);
    assert.match(requested[1],/highres-anuta-archipelago\.bin\.gz$/);
    releaseHighResTerrainBakes();
    await loadTerrainBake("anuta-archipelago");
    assert.equal(requested.length,2);
    await loadTerrainBake("anuta-archipelago",true);
    assert.equal(requested.length,3);
  } finally {
    globalThis.fetch=originalFetch;
    releaseHighResTerrainBakes();
  }
});
