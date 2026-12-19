import test from "node:test";
import assert from "node:assert/strict";
import { registry, locations, portals } from "../dist/atlas/world/manifest.js";
import {
  reliefs,
  anuta,
  archipelago,
} from "../dist/atlas/world/relief-data.js";
import { xy, px, sample, inside } from "../dist/atlas/engine/terrain-math.js";
import { builderLoaders } from "../dist/atlas/world/builders.js";
test("every authored scene has a lazy builder and valid camera routes", () => {
  for (const n of locations.filter((n) => n.kind === "scene")) {
    assert.equal(typeof builderLoaders[n.sceneKey], "function");
    if (n.tour) {
      assert.equal(n.tour.points.length, n.tour.targets.length);
      assert.ok(n.tour.seconds > 0);
    }
  }
});
test("map projection is reversible, north up after archipelago rotation", () => {
  for (const s of Object.values(reliefs)) {
    const p = [s.center[0] + 27, s.center[1] - 51];
    const a = xy(s, p);
    const q = px(s, a[0], a[2]);
    assert.ok(Math.abs(p[0] - q[0]) < 1e-8);
    assert.ok(Math.abs(p[1] - q[1]) < 1e-8);
  }
  assert.ok(inside([321, 754], archipelago.coast[0]));
});
test("Anuta relief distinguishes mountain, lake and surrounding sea", () => {
  const at = (p) => {
    const [x, , z] = xy(anuta, p);
    return sample(anuta, x, z);
  };
  assert.ok(at([506, 427]).y > 8);
  assert.ok(at([534, 558]).y < 0);
  assert.equal(at([10, 10]).land, false);
});
test("native-reference map pins lie within their map images", () => {
  for (const a of locations.filter((n) => n.kind === "area" && n.mapAnchor))
    assert.ok(
      a.mapAnchor.every((v) => v >= 0 && v <= 1),
      a.id,
    );
  for (const p of portals.filter((p) => p.from.mapAnchor))
    assert.ok(
      p.from.mapAnchor.every((v) => v >= 0 && v <= 1),
      p.id,
    );
});
test("island to underground and city to interior are navigable", () => {
  const entrance = registry.portalsFrom("anuta-island").find((p) => p.id === "anuta-drydocks");
  assert.equal(entrance.to.locationId, "hotochito");
  assert.equal(entrance.markerAreaId, "mount-hotochito");
  const exit = registry.portalsFrom("hotochito").find((p) => p.id === "drydock-surface");
  assert.equal(exit.to.locationId, registry.get("hotochito").parentId);
  assert.equal(registry.scene("kiltera-mill").levels.length, 3);
  assert.ok(
    registry
      .portalsFrom("kiltera")
      .some((p) => p.to.locationId === "kiltera-mill"),
  );
  assert.deepEqual(
    registry.breadcrumbs("kiltera-mill").map((x) => x.id),
    ["world", "tanarius", "golden-coast", "kiltera", "kiltera-mill"],
  );
});

test("archipelago Anuta is a registered copy of the detailed source", async () => {
  const { anutaPlacement } = await import("../dist/atlas/world/relief-data.js");
  const { placeReliefPoint, childMapPoint } =
    await import("../dist/atlas/engine/terrain-math.js");
  assert.equal(archipelago.children[0].source, anuta);
  assert.ok(anutaPlacement.scale > 0 && anutaPlacement.scale < 1);
  for (const point of [
    [534, 558],
    [506, 427],
    [575, 675],
    [510, 765],
    [345, 650],
    [498, 908],
  ]) {
    const local = xy(anuta, point);
    const detail = sample(anuta, local[0], local[2]);
    assert.ok(detail.land, `expected source land at ${point}`);
    const [x, , z] = placeReliefPoint(anutaPlacement, local);
    const overview = sample(archipelago, x, z);
    assert.equal(overview.sourceId, detail.sourceId);
    for (const key of ["land", "lake", "woods"])
      assert.equal(overview[key], detail[key], key + " at " + point);
    assert.ok(
      Math.abs(overview.y - detail.y * anutaPlacement.scale) < 1e-7,
      "scaled terrain height",
    );
    const mapped = childMapPoint(archipelago, anutaPlacement, point);
    const projected = xy(archipelago, mapped);
    assert.ok(
      Math.hypot(projected[0] - x, projected[2] - z) < 1e-7,
      "map alignment",
    );
  }
  // All projected coastline points match the exact source outline.
  assert.deepEqual(
    archipelago.coast[0],
    anuta.coast[0].map((p) => childMapPoint(archipelago, anutaPlacement, p)),
  );
});

test("all five additional geographic links share canonical relief and local transforms", async () => {
  const d = await import("../dist/atlas/world/relief-data.js");
  const {
    placeReliefPoint,
    unplaceReliefPoint,
    composeReliefPlacement,
    placementWeight,
  } = await import("../dist/atlas/engine/terrain-math.js");
  const links = [
    [
      d.anuta,
      d.matangiPlacement,
      [
        [500, 865],
        [500, 600],
        [598, 219],
      ],
    ],
    [
      d.golden,
      d.portPlacement,
      [
        [400, 513],
        [650, 955],
        [620, 740],
      ],
    ],
    [
      d.golden,
      d.kilteraPlacement,
      [
        [480, 490],
        [275, 268],
        [685, 718],
      ],
    ],
    [
      d.tanarius,
      d.goldenPlacement,
      [
        [480, 558],
        [432, 931],
        [1041, 422],
      ],
    ],
    [
      d.tanarius,
      d.plainsPlacement,
      [
        [400, 430],
        [960, 400],
        [610, 667],
        [645, 180],
      ],
    ],
  ];
  for (const [parent, child, points] of links) {
    assert.ok(parent.children.includes(child), child.source.id);
    for (const p of points) {
      const local = xy(child.source, p);
      if (placementWeight(child, local[0], local[2]) < 0.9999) continue;
      const [x, y, z] = placeReliefPoint(child, local);
      const roundtrip = unplaceReliefPoint(child, [x, y, z]);
      assert.ok(roundtrip.every((v, i) => Math.abs(v - local[i]) < 1e-8));
      // Only compare within the authored parent viewport.
      if (Math.abs(x) > parent.size[0] / 2 || Math.abs(z) > parent.size[1] / 2)
        continue;
      const detail = sample(child.source, local[0], local[2]),
        overview = sample(parent, x, z);
      assert.equal(overview.sourceId, detail.sourceId, p.toString());
      for (const key of ["land", "lake", "woods"])
        assert.equal(overview[key], detail[key], key + " " + p);
      assert.ok(
        Math.abs(
          overview.y - (detail.y * child.scale + (child.elevation ?? 0)),
        ) < 1e-7,
        p.toString(),
      );
    }
  }
  for (const [root, ancestor, child, p] of [
    [d.archipelago, d.anutaPlacement, d.matangiPlacement, [500, 865]],
    [d.tanarius, d.goldenPlacement, d.kilteraPlacement, [480, 490]],
    [d.tanarius, d.goldenPlacement, d.portPlacement, [650, 850]],
  ]) {
    const local = xy(child.source, p);
    const combined = composeReliefPlacement(ancestor, child);
    const a = placeReliefPoint(combined, local),
      b = placeReliefPoint(ancestor, placeReliefPoint(child, local));
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-8));
    assert.equal(sample(root, a[0], a[2]).sourceId, child.source.id);
  }
});

test("Milltown drills down through the regional map and shares the authored river detail", async () => {
  const d = await import("../dist/atlas/world/relief-data.js");
  const { placeReliefPoint } =
    await import("../dist/atlas/engine/terrain-math.js");
  assert.equal(registry.scene("milltown").parentId, "central-plains");
  assert.equal(
    registry
      .portalsFrom("central-plains")
      .find((p) => p.id === "plains-milltown").to.locationId,
    "milltown",
  );
  assert.ok(
    registry
      .portalsFrom("milltown")
      .some((p) => p.to.locationId === "central-plains"),
  );
  assert.ok(d.plains.children.includes(d.milltownPlacement));
  const local = xy(d.milltown, [-25, 0]);
  const [x, , z] = placeReliefPoint(d.milltownPlacement, local);
  const detail = sample(d.milltown, local[0], local[2]),
    regional = sample(d.plains, x, z);
  assert.ok(detail.y < 0);
  assert.equal(regional.sourceId, "milltown");
  assert.ok(regional.y < 0);
});
test("Hotochito crater and seaward breach are shared with the archipelago", async () => {
  const { anutaPlacement } = await import("../dist/atlas/world/relief-data.js");
  const { placeReliefPoint } =
    await import("../dist/atlas/engine/terrain-math.js");
  const center = xy(anuta, [504, 427]);
  const crater = sample(anuta, center[0], center[2]);
  assert.ok(crater.volcanicHeat > 0.7);
  const [x, , z] = placeReliefPoint(anutaPlacement, center);
  assert.ok(sample(archipelago, x, z).volcanicHeat > 0.7);
  const north = xy(anuta, [504, 400]),
    south = xy(anuta, [504, 454]);
  assert.ok(
    sample(anuta, north[0], north[2]).y < sample(anuta, south[0], south[2]).y,
  );
});

test("Milltown inset is the regional heightfield: no height step at any edge", async () => {
  const d = await import("../dist/atlas/world/relief-data.js");
  const { placeReliefPoint, sampleBase } =
    await import("../dist/atlas/engine/terrain-math.js");
  for (let z = -85; z <= 85; z += 5)
    for (let x = -83; x <= 83; x += 5) {
      const [px, , pz] = placeReliefPoint(d.milltownPlacement, [x, 0, z]);
      const regional = sample(d.plains, px, pz),
        base = sampleBase(d.plains, px, pz),
        local = sample(d.milltown, x, z);
      assert.ok(
        Math.abs(base.y - regional.y) < 1e-7,
        "inset modifies underlying terrain",
      );
      assert.ok(
        Math.abs(base.y - local.y * d.milltownPlacement.scale) < 1e-7,
        "local and parent differ",
      );
    }
});
test("Milltown river remains connected through both ends, with dry banks", async () => {
  const d = await import("../dist/atlas/world/relief-data.js");
  const { placeReliefPoint } =
    await import("../dist/atlas/engine/terrain-math.js");
  const river = d.milltown.rivers[0];
  for (let i = 1; i < river.length; i++)
    for (let j = 0; j <= 10; j++) {
      const f = j / 10,
        x = river[i - 1][0] * (1 - f) + river[i][0] * f,
        z = river[i - 1][1] * (1 - f) + river[i][1] * f;
      const [px, , pz] = placeReliefPoint(d.milltownPlacement, [x, 0, z]);
      assert.ok(sample(d.plains, px, pz).y < 0, "regional river gap");
      assert.ok(sample(d.milltown, x, z).y < 0, "local river gap");
      assert.ok(sample(d.milltown, x + 11, z).y > 0, "dry east bank");
    }
});
test("Central Plains has one lake and woodland, farm clearings, and no tree cover within fields", async () => {
  const d = await import("../dist/atlas/world/relief-data.js");
  assert.equal(d.plains.lakes.length, 1);
  const [x, , z] = xy(d.plains, [975, 427]);
  assert.ok(sample(d.plains, x, z).woods);
  assert.ok(!sample(d.plains, x, z).lake);
  for (const [s, plots] of [
    [d.plains, d.plainsFarms],
    [d.golden, d.goldenFarms],
    [d.milltown, d.milltownFarms],
  ])
    for (const f of plots) {
      const [x, , z] = xy(s, f.center);
      assert.equal(sample(s, x, z).woodCover, 0);
    }
});
test("Kiltera core stays level and joins the regional terrain continuously", async () => {
  const d = await import("../dist/atlas/world/relief-data.js");
  const { placeReliefPoint, sampleBase } =
    await import("../dist/atlas/engine/terrain-math.js");
  for (let z = -105; z <= 105; z += 15)
    for (let x = -105; x <= 105; x += 15) {
      const [px, , pz] = placeReliefPoint(d.kilteraPlacement, [x, 0, z]);
      assert.ok(
        Math.abs(sample(d.golden, px, pz).y - sampleBase(d.golden, px, pz).y) <
          1e-7,
      );
    }
});
