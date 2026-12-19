import test from "node:test";
import assert from "node:assert/strict";
import { surfaceAtlas, worldSurface } from "../dist/atlas/world/surface-atlas.js";
import { registry } from "../dist/atlas/world/manifest.js";
import { tanarius, golden, goldenPlacement, goldenHarborRoad, goldenHarborSpur, goldenPortRoad, goldenMineBench, goldenMineEntrance, plainsPlacement, milltownPlacement, kilteraPlacement, anutaPlacement } from "../dist/atlas/world/relief-data.js";
import { sample, xy, placeReliefPoint, composeReliefPlacement, placementWeight } from "../dist/atlas/engine/terrain-math.js";
const approx = (a,b) => a.forEach((v,i)=>assert.ok(Math.abs(v-b[i]) < 1e-7));
test("one continuous surface world, no invented interior registration", () => {
  for(const id of ["tanarius","golden-coast","kiltera","port-la-fureh","central-plains","milltown"]) assert.equal(surfaceAtlas.root(id),"world");
  for(const id of ["anuta-archipelago","anuta-island","matangi-bay"]) assert.equal(surfaceAtlas.root(id),"world");
  for(const id of ["hotochito","kiltera-mill","demo-tower"]) assert.equal(surfaceAtlas.root(id),undefined);
});
test("camera poses, markers, and tour paths use the same recursive geometry transform", () => {
  const local = [3,4,5];
  approx(surfaceAtlas.point("kiltera",local),placeReliefPoint(worldSurface.children[0],placeReliefPoint(goldenPlacement,placeReliefPoint(kilteraPlacement,local))));
  approx(surfaceAtlas.point("milltown",local),placeReliefPoint(worldSurface.children[0],placeReliefPoint(plainsPlacement,placeReliefPoint(milltownPlacement,local))));
  const def = registry.scene("kiltera"), projected = surfaceAtlas.scene(def);
  approx(projected.home.position,surfaceAtlas.point("kiltera",def.home.position));
  approx(projected.tour.points[2],surfaceAtlas.point("kiltera",def.tour.points[2]));
  approx(surfaceAtlas.point("anuta-island",local),placeReliefPoint(worldSurface.children[1],placeReliefPoint(anutaPlacement,local)));
});
test("Tanarius and the Anuta Archipelago open facing world north", () => {
  for (const id of ["tanarius", "anuta-archipelago"]) {
    const { position, target } = surfaceAtlas.scene(registry.scene(id)).home;
    assert.equal(position[0], target[0], id);
    assert.ok(position[2] > target[2], id);
  }
});
test("manual zoom selects progressively closer reference scopes without changing geometry", () => {
  const target = surfaceAtlas.point("kiltera",[0,2,0]);
  assert.equal(surfaceAtlas.scope("world",target,300,"kiltera"),"tanarius");
  assert.equal(surfaceAtlas.scope("world",target,45,"tanarius"),"golden-coast");
  assert.equal(surfaceAtlas.scope("world",target,4,"golden-coast"),"kiltera");
  const island = surfaceAtlas.point("anuta-island",[0,0,0]);
  assert.equal(surfaceAtlas.scope("world",island,35 * worldSurface.children[1].scale,"anuta-archipelago"),"anuta-island");
});
test("lighthouse is on the same emerged offshore island at continent scale", () => {
  const p = xy(golden,[39,934]);
  assert.equal(placementWeight(goldenPlacement,p[0],p[2]),1);
  const a = sample(golden,p[0],p[2]);
  const q = placeReliefPoint(goldenPlacement,p);
  const b = sample(tanarius,q[0],q[2]);
  assert.ok(a.land && b.land && b.y>0.2);
  assert.ok(Math.abs(b.y-a.y*goldenPlacement.scale)<1e-7);
  const sea=placeReliefPoint(goldenPlacement,xy(golden,[83,934]));
  assert.ok(sample(tanarius,sea[0],sea[2]).y<0);
});
test("Golden Coast harbor roads stay on the same dry ground at regional and continental scale", () => {
  for (const route of [goldenHarborRoad, goldenHarborSpur, goldenPortRoad]) {
    for (let i = 1; i < route.length; i++) {
      const [ax, az] = route[i - 1], [bx, bz] = route[i];
      const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
      const steps = Math.ceil(length * golden.scale / 0.5);
      for (const offset of [-0.7, 0, 0.7]) {
        let previous;
        for (let j = 0; j <= steps; j++) {
          const point = xy(golden, [
            ax + dx * j / steps - dz / length * offset / golden.scale,
            az + dz * j / steps + dx / length * offset / golden.scale,
          ]);
          const local = sample(golden, point[0], point[2]);
          const [x, , z] = placeReliefPoint(goldenPlacement, point);
          const terrain = sample(tanarius, x, z);
          assert.ok(terrain.land && terrain.y > 0.05, `Wet road at ${point}`);
          assert.ok(Math.abs(terrain.y - local.y * goldenPlacement.scale) < 0.01,
            `Road is detached from continental ground at ${point}`);
          if (previous !== undefined)
            assert.ok(Math.abs(local.y - previous) / (length * golden.scale / steps) < 0.8,
              `Road runs up a cliff at ${point}`);
          previous = local.y;
        }
      }
    }
  }
});
test("the silver mine has a level foothold against the rising cliff", () => {
  const at = (point) => {
    const [x, , z] = xy(golden, point);
    return sample(golden, x, z).y;
  };
  const bench = at(goldenMineBench), entrance = at(goldenMineEntrance);
  assert.ok(bench > 0 && Math.abs(entrance - bench) < 0.2);
  assert.ok(at([530, 420]) - entrance > 4);
});
test("original GM continent waterways remain wet at their traced landmarks", () => {
  for (const p of [[325,620],[311,650],[325,727],[350,853],[350,943],[1005,246],[1038,220],[1055,687],[341,607],[447,550],[393,740]]) {
    const [x,,z]=xy(tanarius,p); assert.ok(sample(tanarius,x,z).y<0,"dry at "+p);
  }
  for(const p of [[341,607],[447,550],[393,740]]) {
    const [x,,z]=xy(tanarius,p); assert.ok(sample(tanarius,x,z).lake,"lost lake at "+p);
  }
});

test("southwestern river is narrow and flanked by the same wooded banks through the regional inset", () => {
  const at = (p) => {const [x,,z]=xy(tanarius,p);return sample(tanarius,x,z);};
  for (const [x,z] of [[347,800],[350,830],[349,851],[348,874],[346,895]]) {
    assert.ok(at([x,z]).y<0, "channel " + [x,z]);
    for (const dx of [-5,5]) {
      const bank=at([x+dx,z]);
      assert.ok(bank.y>0.16, "dry bank "+[x+dx,z]);
      assert.ok(bank.woodCover>0.5, "wooded bank "+[x+dx,z]);
    }
  }
  // The hand-drawn delta is a fan of narrow, individually traceable channels,
  // not a uniformly submerged clearing across the entire mouth.
  for (const p of [[337,928],[341,937],[350,937],[358,939],[365,936]]) assert.ok(at(p).y<0, "wet branch "+p);
  for (const p of [[336,936],[345,936],[353,936],[361,936]]) assert.ok(at(p).y>0, "dry inter-channel bar "+p);
});

test("Anuta is southwest of Tanarius and both retain correct world portals", () => {
  const [a,b]=worldSurface.children; assert.ok(b.origin[0]<a.origin[0] && b.origin[1]>a.origin[1]);
  assert.deepEqual(registry.portalsFrom("world").filter(p=>p.id.startsWith("world-")).map(p=>p.to.locationId), ["tanarius","anuta-archipelago"]);
});
