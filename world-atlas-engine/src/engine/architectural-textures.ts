import * as T from "three";
import type { SceneBuildContext } from "./types.js";

type Surface = "masonry" | "plaster" | "timber" | "tiles" | "fabric" | "earth";
type TexturePair = { color: T.DataTexture; bump: T.DataTexture };
// All the builders invoked during one scene construction share the same tick
// callback. Reuse their texture atlas, while keeping disposal scene-local.
const scenes = new WeakMap<SceneBuildContext["addTick"], Map<Surface, TexturePair>>();

function noise(x: number, y: number) {
  let n = Math.imul(x, 1597334677) ^ Math.imul(y, 3812015801);
  n = Math.imul(n ^ n >>> 16, 2246822519);
  return ((n ^ n >>> 13) >>> 0) / 4294967295;
}
function texturePair(surface: Surface): TexturePair {
  const size = 512, color = new Uint8Array(size * size * 4), bump = new Uint8Array(color.length);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const grain = noise(x, y), fine = noise(x >> 2, y >> 2);
    let brightness = 0.91 + grain * .07, height = .5;
    if (surface === "masonry" || surface === "tiles") {
      const rows = surface === "masonry" ? 8 : 12, columns = surface === "masonry" ? 6 : 10;
      const row = Math.floor(y * rows / size);
      const block = ((x * columns / size + (row % 2) * .5) % 1);
      const joint = Math.min(block, 1-block);
      const vertical = (y * rows / size) % 1;
      const horizontal = Math.min(vertical, 1-vertical);
      const edge = Math.min(joint, horizontal);
      brightness = edge < .035 ? .65 : .82 + noise(Math.floor(x * columns / size + row % 2 * .5) % columns,row) * .14 + grain * .035;
      height = Math.min(1, edge * 11) * .78 + grain * .06;
      if (surface === "tiles" && edge > .035) {
        const curve = Math.sin(block * Math.PI);
        brightness = brightness * (.78 + curve * .22);
        height = height * (.55 + curve * .45);
      }
    } else if (surface === "timber") {
      const plank = x * 7 / size % 1;
      const stripe = .5 + .5 * Math.sin(x * .87 + Math.sin(y * .028) * 3);
      brightness = Math.min(plank, 1-plank) < .025 ? .47 : .75 + stripe * .19 + fine * .045;
      height = Math.min(plank, 1-plank) < .025 ? .12 : .63 + stripe * .12;
    } else if (surface === "fabric") {
      brightness -= ((x + y) % 4 < 2 ? .1 : 0);
      height = .42 + ((x + y) % 4 < 2 ? .13 : 0);
    } else {
      brightness = .79 + fine * .10 + grain * .09;
      height = .42 + fine * .12 + grain * .11;
    }
    const i = (y * size + x) * 4;
    color[i] = color[i + 1] = color[i + 2] = brightness * 255;
    bump[i] = bump[i + 1] = bump[i + 2] = height * 255;
    color[i + 3] = bump[i + 3] = 255;
  }
  const make = (data: Uint8Array, isColor: boolean) => {
    const t = new T.DataTexture(data, size, size);
    t.colorSpace = isColor ? T.SRGBColorSpace : T.NoColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.magFilter = T.LinearFilter;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  return { color: make(color, true), bump: make(bump, false) };
}
export function architectureMaterial(ctx: SceneBuildContext, color: number, surface: Surface, roughness = .88) {
  const m = new T.MeshStandardMaterial({ color, roughness });
  if (!ctx.highRes) return m;
  let atlas = scenes.get(ctx.addTick);
  if (!atlas) { atlas = new Map(); scenes.set(ctx.addTick, atlas); }
  let pair = atlas.get(surface);
  if (!pair) { pair = texturePair(surface); atlas.set(surface, pair); }
  m.map = pair.color;
  m.bumpMap = pair.bump;
  m.bumpScale = surface === "fabric" ? .025 : surface === "plaster" ? .045 : .10;
  return m;
}
