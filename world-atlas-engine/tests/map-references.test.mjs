import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registry, locations } from "../dist/atlas/world/manifest.js";

const mapped = ["tanarius", "anuta-archipelago", "anuta-island", "golden-coast", "central-plains", "port-la-fureh", "matangi-bay", "kiltera", "hotochito"];
test("every archived map pair has a drawing and an illustration", () => {
  for (const id of mapped) {
    const refs = registry.scene(id).referenceMaps;
    assert.ok(refs?.some(r => r.kind === "drawing"), id);
    assert.ok(refs?.some(r => r.kind === "illustration"), id);
  }
  assert.equal(locations.filter(n => n.kind === "scene" && n.referenceMaps?.length).length, mapped.length + 1);
});
test("every reference image exists and only the registered image gets pins", () => {
  for (const scene of locations.filter(n => n.kind === "scene" && n.referenceMaps)) {
    const refs = scene.referenceMaps;
    assert.equal(new Set(refs.map(r => r.kind)).size, refs.length, scene.id);
    for (const ref of refs) {
      assert.ok(existsSync(new URL("../dist/" + ref.src, import.meta.url)), ref.src);
      if (ref.pins) assert.equal(ref, refs[0], scene.id);
    }
    const pins = refs.filter(r => r.pins);
    if (scene.id === "milltown") assert.equal(pins.length, 0);
    else assert.equal(pins.length, 1);
  }
  assert.equal(registry.scene("hotochito").referenceMaps[0].src, "reference.webp");
  assert.equal(registry.scene("anuta-archipelago").referenceMaps[0].src, "maps/anuta-archipelago.jpg");
});
test("Tanarius exposes both faction images, and Milltown labels its regional source", () => {
  assert.deepEqual(registry.scene("tanarius").referenceMaps.map(r => r.kind), ["drawing", "illustration", "faction-drawing", "faction-illustration"]);
  assert.equal(registry.scene("tanarius").referenceMaps.find(r => r.kind === "faction-drawing").src, registry.scene("tanarius").politicalLayer.referenceMap);
  assert.deepEqual(registry.scene("milltown").referenceMaps.map(r => r.kind), ["illustration", "regional-drawing"]);
  assert.equal(registry.scene("milltown").referenceMaps[1].src, "maps/central-plains.jpg");
});
