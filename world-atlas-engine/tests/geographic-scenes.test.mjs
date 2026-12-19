import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
register("./three-loader.mjs", import.meta.url);
const T = await import("three");
const { buildGeography } = await import("../dist/atlas/world/geography.js");
const { buildKiltera } = await import("../dist/atlas/world/kiltera.js");
const { tanarius } = await import("../dist/atlas/world/relief-data.js");
const { xy } = await import("../dist/atlas/engine/terrain-math.js");
const {decodeTerrainBake,encodeTerrainBake}=await import("../dist/atlas/engine/terrain-bake.js");
function ctx() {
  const root = new T.Group(),
    surface = new T.Group(),
    roofs = new T.Group(),
    ticks = [];
  root.add(surface, roofs);
  return {
    root,
    levelGroups: new Map([["surface", surface]]),
    roofs,
    camera: new T.PerspectiveCamera(),
    fogColor: 0,
    addTick: (fn) => ticks.push(fn),
    ticks,
  };
}
for (const [id, children] of [
  ["tanarius", ["golden-coast", "central-plains", "kiltera", "port-la-fureh","milltown"]],
  ["golden-coast", ["kiltera", "port-la-fureh"]],
  ["anuta-archipelago", ["anuta-island", "matangi-bay"]],
  ["anuta-island", ["matangi-bay"]],
  ["central-plains", ["milltown"]],
  ["milltown", []],
  ["port-la-fureh", []],
  ["matangi-bay", []],
]) {
  test("renderable scene composition: " + id, () => {
    const c = ctx();
    buildGeography(c, id);
    c.root.updateMatrixWorld(true);
    if(id==="tanarius"||id==="anuta-archipelago"){
      const start=performance.now(),bake=decodeTerrainBake(gunzipSync(readFileSync(new URL("../dist/atlas/bakes/"+id+".bin.gz",import.meta.url))));
      const cached=ctx();buildGeography(cached,id,bake);
      console.log(id+" baked scene construction (incl. decompression): "+Math.round(performance.now()-start)+" ms");
      const a=c.levelGroups.get("surface").children.filter(n=>n.userData.reliefSurface);
      const b=cached.levelGroups.get("surface").children.filter(n=>n.userData.reliefSurface);
      assert.equal(a.length,bake.length);assert.equal(b.length,a.length);
      const bytes=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength);
      for(let i=0;i<a.length;i++){
        for(const attr of ["position","color","normal"])assert.ok(bytes(a[i].geometry.attributes[attr].array).equals(bytes(b[i].geometry.attributes[attr].array)),id+" baked "+attr+" differs");
        assert.ok(bytes(a[i].geometry.index.array).equals(bytes(b[i].geometry.index.array)));
      }
    }
    for (const child of children) {
      const group = c.root.getObjectByName("shared exterior:" + child);
      assert.ok(group, "missing shared exterior " + child);
      assert.ok(group.scale.x > 0 && group.scale.x < 1);
    }
    let meshes = 0;
    c.root.traverse((n) => {
      if (n.isMesh) {
        meshes++;
        assert.ok(n.matrixWorld.elements.every(Number.isFinite));
      }
    });
    assert.ok(meshes > 0);
    if (id === "tanarius") {
      const terrain=c.levelGroups.get("surface").children.filter(n=>n.userData.reliefSurface);
      const height=(p)=>{
        const [x,,z]=xy(tanarius,p);
        const ray=new T.Raycaster(new T.Vector3(x,100,z),new T.Vector3(0,-1,0));
        const hit=ray.intersectObjects(terrain,false)[0];
        assert.ok(hit,"missing terrain at "+p);
        return hit.point.y;
      };
      // Exercise the actual triangulated mesh, not just the heightfield.
      // The narrow river crosses the Golden Coast crop edge near 865.
      for(const p of [[350,850],[348.5,861],[348.4,865],[348,870],[347,906],[337,928],[341,937],[350,937],[365,936],[1038,220],[1055,687]]) assert.ok(height(p)<0,"rendered channel dry at "+p);
      for(const p of [[344,850],[355,850],[343,865],[354,865],[336,936],[345,936],[353,936],[361,936]]) assert.ok(height(p)>0,"rendered bank submerged at "+p);
    }
    c.ticks.forEach((tick) => tick(2.5));
  });
}
test("Kiltera still has four animated windmills", () => {
  const c = ctx();
  buildKiltera(c);
  assert.equal(c.ticks.length, 4);
  c.ticks.forEach((tick) => tick(1));
});
test("Tanarius politics drapes every refined terrain mesh and starts hidden", () => {
  const c = ctx();
  buildGeography(c, "tanarius");
  const surface = c.levelGroups.get("surface");
  const layer = surface.getObjectByName("layer:factions");
  assert.ok(layer);
  assert.equal(layer.visible, false);
  const relief = surface.children.filter((n) => n.userData.reliefSurface);
  assert.ok(relief.length > 3);
  assert.equal(layer.children.length, relief.length);
  for (const [i, m] of layer.children.entries()) {
    assert.equal(m.geometry, relief[i].geometry);
    assert.ok(m.material.transparent);
    assert.equal(m.material.depthWrite, false);
  }
  assert.ok(layer.children[0].material.uniforms.politics.value.isDataTexture);
});

test("Milltown has exactly four animated waterwheels and all named core landmarks",()=>{
 const c=ctx();buildGeography(c,"milltown");
 const names=[];c.root.traverse(o=>names.push(o.name));
 assert.equal(names.filter(n=>n==="animated waterwheel").length,4);
 for(const n of ["Tri-Tower Keep","ancient dwarven fountain","bridge from Tent Town","fortified log gate","market stall","canvas tent"])assert.ok(names.includes(n),n);
 const wheel=c.root.getObjectByName("animated waterwheel");const before=wheel.rotation.z;c.ticks.forEach(t=>t(1.5));assert.notEqual(wheel.rotation.z,before);
});
test("Anuta and Golden Coast contain source-backed unique landmarks",()=>{
 const c=ctx();buildGeography(c,"anuta-island");
 assert.ok(c.root.getObjectByName("Hotochito luminous crater"));
 assert.ok(c.root.getObjectByName("Hotochito ash plume"));
 assert.ok(c.root.getObjectByName("lake lookout tower"));
 const g=ctx();buildGeography(g,"golden-coast");
 for(const n of ["Castle of Eldoria","La Furèh Lighthouse","cliffside silver mine","terrain-following road"])assert.ok(g.root.getObjectByName(n),n);
});

test("terrain bake binary is lossless and rejects invalid data",()=>{
 const t={heights:new Float32Array([0.125,-0.15]),colors:new Float32Array([1,0,0,0,1,0]),boundaryNormals:new Float32Array([0,1,0])};
 const decoded=decodeTerrainBake(encodeTerrainBake([t]))[0];
 for(const key of Object.keys(t))assert.deepEqual(decoded[key],t[key]);
 assert.throws(()=>decodeTerrainBake(new Uint8Array(12)));
});

test("continuous world overview uses one ocean and both regional frames", async () => {
  const {buildWorld} = await import("../dist/atlas/world/geography.js");
  const c=ctx(); buildWorld(c,{},true);
  const regions=c.levelGroups.get("surface").children.filter(n=>n.name.startsWith("world region:"));
  assert.equal(regions.length,2);
  for(const region of regions) {
    assert.equal(region.children.filter(n=>n.userData.reliefSurface).length,1);
    assert.ok(!region.children.some(n=>n.name.startsWith("shared exterior:")));
  }
  assert.equal(c.ticks.length,1);
});
test("harbor terrain tapers beyond both map edges while retaining the dock approaches", async () => {
  const { archipelago, anutaPlacement, golden, goldenPlacement, matangiPlacement, portPlacement } =
    await import("../dist/atlas/world/relief-data.js");
  const { composeReliefPlacement, placeReliefPoint, placementWeight, sample } =
    await import("../dist/atlas/engine/terrain-math.js");
  for (const [root, region, harbor, dock, water] of [
    [tanarius, goldenPlacement, portPlacement, [443, 1012], [700, 867]],
    [archipelago, anutaPlacement, matangiPlacement, [973, 984], [500, 1000]],
  ]) {
    const [width, depth] = harbor.source.size;
    const edge = placementWeight(harbor, width / 2, 0);
    assert.ok(edge > placementWeight(harbor, width / 2, depth / 2));
    assert.ok(placementWeight(harbor, width / 2 + 10, 0) > 0);
    assert.equal(placementWeight(harbor, width / 2 + 100, 0), 0);
    const registration = composeReliefPlacement(region, harbor);
    const height = point => {
      const [x, , z] = placeReliefPoint(registration, xy(harbor.source, point));
      return sample(root, x, z).y;
    };
    assert.ok(height(dock) > 0, harbor.source.id + " dock reaches shore");
    assert.ok(height(water) < 0, harbor.source.id + " navigation channel stays open");
  }
  const waterfrontHeight = z => {
    const point = xy(portPlacement.source, [720, z]);
    const [x, , localZ] = placeReliefPoint(portPlacement, point);
    return sample(golden, x, localZ).y;
  };
  assert.ok(Math.abs(waterfrontHeight(1248) - waterfrontHeight(1246)) < 0.02,
    "Port La Furèh's waterfront grade blends into the inland road approach");
});
test("reef shelf remains submerged and grades into the sea", async () => {
  const {archipelago} = await import("../dist/atlas/world/relief-data.js");
  const {sample} = await import("../dist/atlas/engine/terrain-math.js");
  let covered=0;
  for(let z=-archipelago.size[1]/2;z<archipelago.size[1]/2;z+=2)
    for(let x=-archipelago.size[0]/2;x<archipelago.size[0]/2;x+=2) {
      const t=sample(archipelago,x,z);
      if(t.reef && !t.land) {assert.ok(t.y<0); if(t.reefCoverage>0.5) covered++;}
    }
  assert.ok(covered>0);
});
