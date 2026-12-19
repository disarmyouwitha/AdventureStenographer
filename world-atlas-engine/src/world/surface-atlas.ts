import { SurfaceNavigation } from "../engine/surface-navigation.js";
import { tanarius, archipelago } from "./relief-data.js";
import type { ReliefSpec } from "../engine/terrain-math.js";
// GM: Anuta lies far southwest of Tanarius. Scale and offsets remain illustrative.
export const worldSurface: ReliefSpec = {
  id: "world", center: [0, 0], scale: 1, size: [1200, 900], seed: 1, coast: [],
  children: [
    {source: tanarius, origin: [220, -150], scale: 1},
    {source: archipelago, origin: [-410, 290], scale: 0.38},
  ],
};
export const surfaceAtlas = new SurfaceNavigation([worldSurface]);
