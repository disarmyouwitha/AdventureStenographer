import test from "node:test";
import assert from "node:assert/strict";
import {
  planToLocal,
  toParent,
  fromParent,
} from "../dist/atlas/engine/coordinates.js";
import { WorldRegistry } from "../dist/atlas/engine/registry.js";
import { layoutLevels, fitLevels } from "../dist/atlas/engine/levels.js";
import { registry, locations, portals } from "../dist/atlas/world/manifest.js";
import { plan } from "../dist/atlas/world/hotochito-data.js";
const close = (a, b) =>
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-8));
test("map origin and scale preserved", () => {
  close(planToLocal([540, 735], plan), [0, 0, 0]);
  close(planToLocal([552, 280], plan, 1), [1.2, 1, -45.5]);
});
test("frame translation, rotation and scale round trip", () => {
  const f = { origin: [10, -6, 17], yaw: Math.PI / 3, metersPerUnit: 2.7 };
  close(fromParent(toParent([8, 4, -2], f), f), [8, 4, -2]);
});
test("hierarchy and seven original areas", () => {
  assert.deepEqual(
    registry.breadcrumbs("hotochito-vault").map((n) => n.id),
    [
      "world",
      "anuta-archipelago",
      "anuta-island",
      "mount-hotochito",
      "hotochito",
      "hotochito-vault",
    ],
  );
  assert.equal(registry.areas("hotochito").length, 7);
});
test("unknown absolute geographic registration is not fabricated", () => {
  assert.equal(
    registry.toAncestor([0, 0, 0], "hotochito", "tanarius"),
    undefined,
  );
  close(
    registry.toAncestor([0, 0, 0], "hotochito-vault", "hotochito"),
    [1.2, 0, -45.5],
  );
});
test("registered nested frame transforms both directions", () => {
  const p = [3, 5, 9];
  const q = registry.toAncestor(p, "demo-chamber", "demo-tower");
  close(registry.fromAncestor(q, "demo-chamber", "demo-tower"), p);
});
test("invalid containment and duplicate IDs rejected", () => {
  assert.throws(() => new WorldRegistry([...locations, locations[0]], portals));
  const bad = locations.map((l) =>
    l.id === "world" ? { ...l, parentId: "hotochito-vault" } : l,
  );
  assert.throws(() => new WorldRegistry(bad, portals), /cycle/);
});
test("portal graph differs from spatial containment and supports return", () => {
  const p = registry
    .portalsFrom("demo-tower", "basement")
    .find((p) => p.id === "chamber-door");
  assert.equal(p.to.locationId, "demo-chamber");
  assert.equal(
    registry.portalsFrom("demo-chamber", "chamber")[0].to.levelId,
    "basement",
  );
  assert.throws(
    () =>
      new WorldRegistry(locations, [
        { ...p, to: { locationId: "demo-tower", levelId: "missing" } },
      ]),
    /destination/,
  );
});
test("level isolation, stacking and exploded spacing", () => {
  const levels = registry.scene("demo-tower").levels;
  assert.deepEqual(
    layoutLevels(levels, "basement", "isolated")
      .filter((x) => x.visible)
      .map((x) => x.id),
    ["basement"],
  );
  assert.deepEqual(
    layoutLevels(levels, "ground", "stacked").map((x) => x.y),
    [-6, 0, 6],
  );
  assert.deepEqual(
    layoutLevels(levels, "ground", "exploded").map((x) => x.y),
    [-13, 0, 13],
  );
});
test("survey fit does not alter Hotochito camera or local level datum", () => {
  const v = registry.scene("hotochito").home;
  assert.equal(fitLevels(v, [0], 0), v);
  const adjusted = fitLevels(v, [-13, 0, 13], 0);
  assert.ok(adjusted.position[1] > v.position[1]);
});
