import test from "node:test";
import assert from "node:assert/strict";
import { tanariusPolitics as layer } from "../dist/atlas/world/tanarius-politics.js";
import {
  regionAt,
  rasterizePolitics,
} from "../dist/atlas/engine/political-math.js";
import { tanarius } from "../dist/atlas/world/relief-data.js";
import { inside } from "../dist/atlas/engine/terrain-math.js";
test("six original map factions have valid and correctly attributed labels", () => {
  assert.equal(layer.regions.length, 6);
  for (const region of layer.regions) {
    assert.equal(regionAt(layer, region.anchor)?.id, region.id);
    assert.ok(
      tanarius.coast.some((poly) => inside(region.anchor, poly)),
      region.name + " label on land",
    );
    assert.match(region.color, /^#[a-f0-9]{6}$/i);
  }
});
test("political layer raster has all six territories, plus transparent background and border pixels", () => {
  const { data, width, height, ids } = rasterizePolitics(layer, tanarius, 512);
  assert.equal(data.length, width * height * 4);
  for (let id = 1; id <= 6; id++) assert.ok(ids.includes(id));
  assert.ok(ids.includes(0));
  assert.ok(data.some((v, i) => i % 4 === 3 && v === 245));
});
