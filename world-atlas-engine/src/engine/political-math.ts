import type { Vec2 } from "./types.js";
import { inside, type ReliefSpec } from "./terrain-math.js";

export interface PoliticalRegion {
  id: string;
  name: string;
  color: string;
  anchor: Vec2;
  polygon: Vec2[];
}
export interface PoliticalLayer {
  id: string;
  name: string;
  referenceMap: string;
  regions: PoliticalRegion[];
}
export function regionAt(layer: PoliticalLayer, p: Vec2) {
  return layer.regions.find((region) => inside(p, region.polygon));
}

// Rasterize arbitrary authored regions in map-local coordinates. Scanline filling
// avoids repeatedly testing every terrain vertex, and works at all mesh resolutions.
export function rasterizePolitics(
  layer: PoliticalLayer,
  s: Pick<ReliefSpec, "size" | "center" | "scale">,
  width = 1024,
) {
  const height = Math.ceil((width * s.size[1]) / s.size[0]);
  const x0 = s.center[0] - s.size[0] / (2 * s.scale);
  const z0 = s.center[1] - s.size[1] / (2 * s.scale);
  const dx = s.size[0] / (s.scale * width),
    dz = s.size[1] / (s.scale * height);
  const ids = new Uint8Array(width * height);
  layer.regions.forEach((r, i) => {
    for (let row = 0; row < height; row++) {
      const y = z0 + (row + 0.5) * dz,
        hits: number[] = [];
      for (let j = 0, k = r.polygon.length - 1; j < r.polygon.length; k = j++) {
        const a = r.polygon[k],
          b = r.polygon[j];
        if (a[1] > y !== b[1] > y)
          hits.push(
            (a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]) - x0) / dx -
              0.5,
          );
      }
      hits.sort((a, b) => a - b);
      for (let j = 0; j + 1 < hits.length; j += 2) {
        const lo = Math.max(0, Math.ceil(hits[j])),
          hi = Math.min(width - 1, Math.floor(hits[j + 1]));
        for (let x = lo; x <= hi; x++) ids[row * width + x] = i + 1;
      }
    }
  });
  const colors = layer.regions.map((r) => parseInt(r.color.slice(1), 16));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = y * width + x,
        id = ids[k];
      if (!id) continue;
      const c = colors[id - 1];
      const border =
        (x > 1 && ids[k - 2] && ids[k - 2] !== id) ||
        (x < width - 2 && ids[k + 2] && ids[k + 2] !== id) ||
        (y > 1 && ids[k - 2 * width] && ids[k - 2 * width] !== id) ||
        (y < height - 2 && ids[k + 2 * width] && ids[k + 2 * width] !== id);
      const shade = border ? 0.56 : 1;
      data[k * 4] = ((c >> 16) & 255) * shade;
      data[k * 4 + 1] = ((c >> 8) & 255) * shade;
      data[k * 4 + 2] = (c & 255) * shade;
      data[k * 4 + 3] = border ? 245 : 147;
    }
  return { data, width, height, ids };
}
