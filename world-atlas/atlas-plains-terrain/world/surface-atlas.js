import { SurfaceNavigation } from "../engine/surface-navigation.js";
import { tanarius, archipelago } from "./relief-data.js";

// GM direction: Anuta lies far southwest of Tanarius, like Hawaii from California.
// Offsets and relative scale are illustrative; neither map provides a world scale.
export const worldSurface = {
    id: "world",
    center: [0, 0],
    scale: 1,
    size: [1200, 900],
    seed: 1,
    coast: [],
    children: [
        { source: tanarius, origin: [220, -150], scale: 1 },
        { source: archipelago, origin: [-410, 290], scale: 0.38 },
    ],
};
export const surfaceAtlas = new SurfaceNavigation([worldSurface]);
