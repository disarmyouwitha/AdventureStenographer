import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
register("./three-loader.mjs", import.meta.url);
const { RenderQuality } = await import("../dist/atlas/engine/render-quality.js");

globalThis.innerWidth = 1100;
globalThis.innerHeight = 760;
globalThis.devicePixelRatio = 1;

function createQuality() {
  let scale;
  const renderer = {
    extensions: { has: () => false },
    capabilities: { maxTextureSize: 4096 },
    setPixelRatio: ratio => { scale = ratio; },
    setSize: () => {},
  };
  const quality = new RenderQuality(renderer, null, null, () => {});
  function measure(fps, seconds) {
    for (let frame = 0; frame < fps * seconds; frame++) {
      quality.observeFrame(1 / fps);
    }
  }
  return { quality, measure, scale: () => scale };
}

test("HighRes lowers render resolution under load and recovers after sustained fast frames", async () => {
  const { quality, measure, scale } = createQuality();
  await quality.setEnabled(true);
  assert.equal(scale(), 1.5);
  measure(30, 3);
  assert.equal(scale(), 1);
  measure(60, 5);
  assert.equal(scale(), 1);
  measure(60, 31);
  assert.equal(scale(), 1.5);
  await quality.setEnabled(false);
  measure(30, 2);
  assert.equal(scale(), 1);
  await quality.setEnabled(true);
  assert.equal(scale(), 1.5);
});

test("a suspended frame resets the performance sample", async () => {
  const { quality, measure, scale } = createQuality();
  await quality.setEnabled(true);
  for (let frame = 0; frame < 27; frame++) quality.observeFrame(1 / 30);
  quality.observeFrame(2);
  for (let frame = 0; frame < 6; frame++) quality.observeFrame(1 / 30);
  assert.equal(scale(), 1.5);
  measure(30, 1);
  assert.equal(scale(), 1.25);
});
