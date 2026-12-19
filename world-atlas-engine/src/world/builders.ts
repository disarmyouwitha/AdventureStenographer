import type { SceneBuilder } from "../engine/types.js";
import {loadTerrainBake} from "../engine/terrain-bake.js";
// Scene implementations are lazy loaded rather than bundled into the engine.
export const builderLoaders: Record<string, (highRes?: boolean) => Promise<SceneBuilder>> = {
  "world-preview": () => import("./geography.js").then(m => ctx => m.buildWorld(ctx, {}, true)),
  world: (highRes) => Promise.all([import("./geography.js"), loadTerrainBake("tanarius", highRes), loadTerrainBake("anuta-archipelago", highRes)])
    .then(([m, tanarius, archipelago]) => ctx => m.buildWorld(ctx, {tanarius, "anuta-archipelago": archipelago})),
  ...Object.fromEntries(
    [
      "tanarius",
      "anuta-archipelago",
      "anuta-island",
      "golden-coast",
      "central-plains",
      "milltown",
      "port-la-fureh",
      "matangi-bay",
    ].map((id) => [
      id,
      (highRes?: boolean) =>
        Promise.all([import("./geography.js"),loadTerrainBake(id, highRes)]).then(
          ([m,bake]) => ((ctx) => m.buildGeography(ctx,id,bake)) as SceneBuilder,
        ),
    ]),
  ),
  kiltera: () => import("./kiltera.js").then((m) => m.buildKiltera),
  "kiltera-mill": () => import("./kiltera.js").then((m) => m.buildMillInterior),
  hotochito: () => import("./hotochito.js").then((m) => m.buildHotochito),
  "demo-tower": () => import("./demo.js").then((m) => m.buildDemoTower),
  "demo-chamber": () => import("./demo.js").then((m) => m.buildDemoChamber),
};
