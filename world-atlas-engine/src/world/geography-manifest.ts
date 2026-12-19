import { worldSurface, surfaceAtlas } from "./surface-atlas.js";
import { tanariusPolitics } from "./tanarius-politics.js";
import type {
  AreaLocation,
  Location,
  Portal,
  SceneLocation,
  Vec2,
  Vec3,
} from "../engine/types.js";
import {
  sample,
  xy,
  childMapPoint,
  type ReliefSpec,
} from "../engine/terrain-math.js";
import {
  reliefs,
  anuta,
  archipelago,
  anutaPlacement,
  goldenPlacement,
  plainsPlacement,
  matangiPlacement,
  kilteraPlacement,
  portPlacement,
  golden,
  goldenMineEntrance,
  plains,
  port,
  matangi,
  tanarius,
  milltown,
  milltownPlacement,
} from "./relief-data.js";
const cityPoint = ([x, z]: Vec2, y = 0): Vec3 => [
  (x - 480) * 0.19,
  y,
  (z - 490) * 0.19,
];
const mineAnchor = xy(golden, goldenMineEntrance);
const mineHeight = sample(golden, mineAnchor[0], mineAnchor[2]).y;
const surface = {
  id: "surface",
  name: "Surface",
  elevation: 0,
  kind: "surface" as const,
  description:
    "Map-local relief. Heights and horizontal distances are illustrative, not measured campaign geography.",
};
const mapSize: Record<string, Vec2> = {
  tanarius: [1280, 983],
  "anuta-island": [1027, 1280],
  "anuta-archipelago": [979, 1280],
  "golden-coast": [1280, 976],
  "central-plains": [1280, 980],
  "port-la-fureh": [1015, 1280],
  "matangi-bay": [1000, 1280],
  kiltera: [960, 1280],
};
const names: Record<string, string> = {
  tanarius: "Tanarius",
  "anuta-island": "Anuta Island",
  "anuta-archipelago": "Anuta Archipelago",
  "golden-coast": "Golden Coast of Eldoria",
  "central-plains": "Central Plains of Aetherland",
  "port-la-fureh": "Port La Furèh",
  "matangi-bay": "Matangi Bay · after the battle",
  milltown: "Milltown · The Four Watermills",
};
const parents: Record<string, string> = {
  tanarius: "world",
  "anuta-archipelago": "world",
  "anuta-island": "anuta-archipelago",
  "golden-coast": "tanarius",
  "central-plains": "tanarius",
  milltown: "central-plains",
  "port-la-fureh": "golden-coast",
  "matangi-bay": "anuta-island",
};
const captions: Record<string, string[]> = {
  tanarius: [
    "The western coastal range",
    "Northern mountains",
    "Eastern forests",
    "The continent from above",
  ],
  "anuta-island": [
    "Matangi Bay",
    "The northern volcanic ridge",
    "Lake Anuta and the jungle",
    "The island from above",
  ],
  "anuta-archipelago": [
    "Southern shoals",
    "The island chain",
    "Northern coral reefs",
    "The archipelago from above",
  ],
  "golden-coast": [
    "Port La Furèh",
    "Kiltera and Eldoria",
    "Beryl Harbor",
    "The Golden Coast",
  ],
  "central-plains": [
    "Milltown and the river",
    "The mountain frontier",
    "The central lake country",
    "The Central Plains",
  ],
  "port-la-fureh": [
    "Harbor approach",
    "The breakwater",
    "The harbor islands",
    "Waterfront district",
  ],
  milltown: [
    "The four watermills",
    "Tent Town and the fortified bridge",
    "Tri-Tower Keep and the marketplace",
    "The river valley",
  ],
  "matangi-bay": [
    "The bay and docks",
    "The waterfront",
    "The damaged settlement",
    "Post-battle map overview",
  ],
};
function orbitTour(
  radius: number,
  labels: string[],
  h = 38,
): SceneLocation["tour"] {
  const r = radius;
  return {
    seconds: 30,
    points: [
      [-r * 0.7, h, r * 0.65],
      [-r * 0.9, h + 12, -r * 0.35],
      [r * 0.25, h + 18, -r * 0.9],
      [r * 0.85, h + 14, r * 0.25],
      [r * 0.42, r * 0.85, r * 0.9],
    ],
    targets: [
      [0, 3, 0],
      [0, 5, 0],
      [0, 4, 0],
      [0, 3, 0],
      [0, 0, 0],
    ],
    captions: labels,
  };
}
const reliefNodes: SceneLocation[] = Object.values(reliefs).map((s) => {
  const r = Math.max(...s.size);
  return {
    id: s.id,
    name: names[s.id],
    parentId: parents[s.id],
    kind: "scene",
    sceneKey: s.id,
    description:
      s.id === "milltown"
        ? "Four animated watermills, Tri-Tower Keep, the ancient dwarven fountain, fortified bridge and Tent Town. Based on the GM-liked illustration and Sessions 2, 8, 9 and 12. The town plan and exact facades are interpretive; rebuilding depicts the Session 9 era."
        : s.id === "matangi-bay"
          ? "Post-battle drawing: X-marked structures rendered as rubble, O-marked structures fortified, and fires at the castle and southeastern waterfront. Map extent only."
          : s.id === "anuta-archipelago"
            ? "Anuta and Matangi Bay use their shared detailed terrain and exterior models at archipelago scale. The surrounding islands follow the DM drawing. Blue-hatched zones are shallow submerged beds of rocks and coral reefs, as confirmed by the GM; scale and elevations are illustrative."
            : s.id === "tanarius"
              ? "The Golden Coast and Central Plains reuse their detailed relief; Kiltera and Port La Furèh are embedded recursively. The original maps are not georeferenced, so placement and relative scale are estimates."
              : s.id === "golden-coast"
                ? "The gold-bearing cliff coast, Castle of Eldoria, Beryl Harbor, farms, roads, lighthouse and shared Kiltera / Port La Furèh models. Original GM map fixes landmarks; buildings and distances are illustrative."
                : s.id === "anuta-island"
                  ? "Volcanic Hotochito, its oceanward-breached crater, north cliffs, Lake Anuta lookout towers, Matangi Jungle and Hutuna fishing village. Volcano depicts a scenic pre-/during-eruption state; the later eruption changed its shape. Matangi remains the separate post-battle reference."
                  : s.id === "central-plains"
                    ? "The Central Plains of Aetherland, as corrected by the GM. Original map fixes locations; the illustration clarifies the wooded eastern region, lake outflows, farmland and outposts. Milltown and the river share one heightfield at every scale. The downstream river continuation beyond the drawing is illustrative."
                    : s.id === "port-la-fureh"
                      ? "Regional map extent, not an island boundary. Layout follows the DM drawing; terrain heights and architecture are illustrative."
                      : "Terrain reconstruction based on the original DM drawing. Layout follows the map; elevations, vegetation and architecture are artistic interpretations.",
    canonical: "interpretation",
    levels: [surface],
    defaultLevel: "surface",
    home: {
      position:
        s.id === "tanarius"
          ? [0, r * 0.8, r * Math.hypot(0.27, 0.82)]
          : s.id === "anuta-archipelago"
            ? [0, r * 0.67, r * Math.hypot(0.23, 0.68)]
            : s.id === "milltown"
              ? [-r * 0.49, r * 0.84, r * 0.91]
              : s.id === "golden-coast"
                ? [-r * 0.33, r * 0.69, r * 0.73]
                : [r * 0.23, r * 0.67, r * 0.68],
      target: [0, 2, 0],
    },
    overhead: {
      position: [0, r * (s.id === "tanarius" ? 1.3 : 1.03), 0.1],
      target: [0, 0, 0],
    },
    maxDistance: r * 1.78,
    minCameraHeight: 2.5,
    referenceMaps: s.id === "milltown"
      ? [
          { src: "maps/milltown-illustrated.jpg", kind: "illustration" },
          { src: "maps/central-plains.jpg", kind: "regional-drawing" },
        ]
      : [
          { src: "maps/" + s.id + ".jpg", kind: "drawing", pins: true },
          { src: "maps/" + s.id + "-illustrated.jpg", kind: "illustration" },
          ...(s.id === "tanarius" ? [
            { src: tanariusPolitics.referenceMap, kind: "faction-drawing" as const },
            { src: "maps/tanarius-factions-illustrated.jpg", kind: "faction-illustration" as const },
          ] : []),
        ],
    ...(s.id === "tanarius"
      ? {
          politicalLayer: tanariusPolitics,
          politicalLabelAnchors: Object.fromEntries(
            tanariusPolitics.regions.map((region) => {
              const [x, , z] = xy(s, region.anchor);
              return [
                region.id,
                [x, Math.max(0, sample(s, x, z).y) + 2.5, z] as Vec3,
              ];
            }),
          ),
        }
      : {}),
    tour: orbitTour(r * 0.59, captions[s.id], Math.max(31, r * 0.21)),
  };
});
const kiltera: SceneLocation = {
  id: "kiltera",
  parentId: "golden-coast",
  kind: "scene",
  sceneKey: "kiltera",
  name: "Kiltera · City of Windmills",
  description:
    "Circular fortified city with four monumental windmills, four gates and numbered quadrants, traced from the original DM drawing. Individual structures are unnamed.",
  canonical: "interpretation",
  referenceMaps: [
    { src: "maps/kiltera.jpg", kind: "drawing", pins: true },
    { src: "maps/kiltera-illustrated.jpg", kind: "illustration" },
  ],
  levels: [
    {
      ...surface,
      description:
        "The four quadrants and street pattern follow the drawing. Building heights, facades and interiors are interpretations.",
    },
  ],
  defaultLevel: "surface",
  home: { position: [71, 120, 139], target: [0, 2, 0] },
  overhead: { position: [0, 190, 0.1], target: [0, 0, 0] },
  maxDistance: 310,
  tour: orbitTour(
    105,
    [
      "The southern gate",
      "The northwestern windmill",
      "Across the four quadrants",
      "The walls and eastern gate",
    ],
    48,
  ),
};
const mill: SceneLocation = {
  id: "kiltera-mill",
  parentId: "kiltera",
  kind: "scene",
  sceneKey: "kiltera-mill",
  name: "Northwest windmill interior",
  description:
    "Illustrative interior, not a documented campaign layout. Inspect the three floors and working gear assembly.",
  canonical: "interpretation",
  levels: [
    { id: "cellar", name: "Cellar", kind: "underground", elevation: -5 },
    { id: "ground", name: "Ground floor", kind: "surface", elevation: 0 },
    { id: "mill", name: "Milling floor", kind: "above", elevation: 5 },
  ],
  defaultLevel: "ground",
  defaultVisibility: "exploded",
  home: { position: [17, 16, 21], target: [0, 2, 0] },
  overhead: { position: [0, 35, 0.1], target: [0, 0, 0] },
  maxDistance: 85,
};
const norm = (id: string, p: Vec2): Vec2 => [
  p[0] / mapSize[id][0],
  p[1] / mapSize[id][1],
];
const anchor = (s: ReliefSpec, p: Vec2, pad = 3): Vec3 => {
  const [x, , z] = xy(s, p);
  return [x, Math.max(0, sample(s, x, z).y) + pad, z];
};
const focus = (a: Vec3, dist = 24) => ({
  position: [a[0] + dist * 0.55, a[1] + dist * 0.8, a[2] + dist] as Vec3,
  target: [a[0], a[1] - 2, a[2]] as Vec3,
});
const area = (
  s: ReliefSpec,
  id: string,
  name: string,
  p: Vec2,
  description: string,
  dir?: string,
): AreaLocation => {
  const a = anchor(s, p);
  return {
    id,
    name,
    parentId: s.id,
    kind: "area",
    sceneId: s.id,
    levelId: "surface",
    canonical: "interpretation",
    description,
    anchor: a,
    focus:
      id === "eldoria-castle"
        ? {
            position: [a[0] + 26, a[1] + 17, a[2] + 19],
            target: [a[0], a[1] + 1, a[2]],
          }
        : focus(a, s.id === "anuta-island" ? 31 : 35),
    mapAnchor: norm(s.id, p),
    direction: dir,
  };
};
const areas: AreaLocation[] = [
  {
    ...area(
      anuta,
      "mount-hotochito",
      "Mount Hotochito",
      [506, 427],
      "The volcanic peak above the underground drydocks. The supplied atlas pin marks this location; the absolute relationship between the surface and underground elevations is not known.",
      "North",
    ),
    // Keep the floating label on the near slope, below the header on arrival.
    anchor: anchor(anuta, [478, 485], 2),
  },
  area(
    anuta,
    "lake-anuta",
    "Lake Anuta",
    [534, 558],
    "Lake shown at the center of the original island drawing.",
    "Interior",
  ),
  area(
    anuta,
    "matangi-jungle",
    "Matangi Jungle",
    [575, 675],
    "Forested interior and river valley shown on the map.",
    "Interior",
  ),
  area(
    plains,
    "ignis-forge",
    "Ignis Forge",
    [645, 180],
    "Map pin at the northern mountain frontier.",
  ),
  area(
    plains,
    "lake-crossing",
    "Lake Crossing",
    [645, 263],
    "Map pin near the northern crossing.",
  ),
  area(
    plains,
    "distillery",
    "Mountain Stream Distillery",
    [202, 424],
    "Original atlas pin near the western lake.",
  ),
  ...(
    [
      [
        "fort-hematite",
        "Fort Hematite",
        [557, 286],
        "Northern fort on the original map; exterior illustrative.",
      ],
      [
        "fort-anthracite",
        "Fort Anthracite",
        [730, 247],
        "Northern fort on the original map; exterior illustrative.",
      ],
      [
        "river-brown",
        "River Brown",
        [550, 410],
        "Settlement on the original map near the western lake and its outflows.",
      ],
      [
        "honeydew-orchard",
        "Honeydew Orchard",
        [1086, 296],
        "Orchard in the northeastern woodland clearing.",
      ],
      [
        "wild-wheat-fields",
        "Wild Wheat Fields",
        [797, 462],
        "Open agricultural land east of the central road.",
      ],
      [
        "bloomwood",
        "Bloomwood",
        [991, 527],
        "Settlement beside the eastern woodland.",
      ],
      [
        "mccormick-farms",
        "McCormick Farms",
        [492, 776],
        "Farmland southwest of Milltown and Tent Town.",
      ],
      [
        "ravens-roost",
        "The Old Raven’s Roost Outpost",
        [960, 731],
        "Map-marked outpost on a hill; tower shown in the illustration.",
      ],
      [
        "hilltop-haven",
        "Hilltop Haven",
        [1244, 780],
        "The eastern hill settlement.",
      ],
      [
        "sun-meadow-farm",
        "Sun Meadow Farm",
        [991, 920],
        "Southern farm shown on the original map.",
      ],
      [
        "mossheart-logging",
        "Mossheart Logging",
        [586, 953],
        "Logging site in southern woodland.",
      ],
    ] as [string, string, Vec2, string][]
  ).map(([id, name, p, desc]) => area(plains, id, name, p, desc)),
  area(
    golden,
    "beryl-harbor",
    "Beryl Harbor",
    [664, 108],
    "Northern waterfront village, with docks and boats, reconstructed from the original and illustrated references.",
  ),
  area(
    golden,
    "eldoria-castle",
    "Castle of Eldoria",
    [394, 561],
    "The royal castle atop the tall, iron-pyrite coastal cliffs west of Kiltera (Session 17). Exterior inspired by the illustrated reference; detailed floor plan is unknown.",
  ),
  area(
    golden,
    "sandville",
    "Sandville",
    [584, 38],
    "Northern village; name is a provisional reading of the handwritten map.",
  ),
  area(
    golden,
    "plateau",
    "Plateau",
    [621, 344],
    "Open upland inland of the pyrite cliffs, along the north–south road.",
  ),
  area(
    golden,
    "forest-edge-farms",
    "Forest’s Edge Farms",
    [600, 497],
    "Farmsteads and fields at the edge of the forest.",
  ),
  area(
    golden,
    "south-town-fields",
    "South Town Fields",
    [356, 724],
    "Small farming village on the road south from Kiltera (Session 22).",
  ),
  area(
    golden,
    "rudys",
    "Rudy’s",
    [558, 675],
    "Illustrated farmstead; name is a provisional reading of the handwritten map.",
  ),
  area(
    golden,
    "keithford",
    "Keithford",
    [677, 891],
    "Hillside settlement with a winding road; exact town plan remains unknown.",
  ),
  area(
    golden,
    "la-fureh-lighthouse",
    "La Furèh Lighthouse",
    [39, 934],
    "Lighthouse on its rocky offshore islet, with landing and small boat (Sessions 30–31).",
  ),
  { ...area(
    golden,
    "cliffside-silver-mine",
    "Cliffside silver mine",
    goldenMineEntrance,
    "Silver mine between Plateau and Castle of Eldoria, with remnants of two crane towers (Sessions 18–19). Placement estimated.",
  ), focus: {
    position: [mineAnchor[0] - 12, mineHeight + 6, mineAnchor[2] - 14],
    target: [mineAnchor[0], mineHeight + 1, mineAnchor[2]],
  } },
  area(
    anuta,
    "hutuna",
    "Hutuna · fishing village",
    [498, 916],
    "Southern village at the river mouth. Spelling follows the GM drawing approximately (transcripts vary).",
  ),
  area(
    port,
    "port-breakwater",
    "Stone breakwater",
    [238, 788],
    "Curving breakwater shown on the original harbor drawing.",
  ),
  area(
    port,
    "port-island",
    "Harbor island",
    [400, 513],
    "Small fortified island within the bay.",
  ),
  area(
    port,
    "port-waterfront",
    "Waterfront district",
    [650, 1020],
    "Docks and streets along the curved harbor.",
  ),
  area(
    matangi,
    "matangi-docks",
    "Matangi docks",
    [303, 944],
    "Map-marked harbor and piers.",
  ),
  area(
    matangi,
    "matangi-castle",
    "Castle",
    [602, 218],
    "Castle on the original post-battle drawing; fire locations are visual interpretations of the marks.",
  ),
];
for (const [id, name, p, description] of [
  [
    "milltown-watermills",
    "Four watermills",
    [-15, -23],
    "Four large water-powered mills line the river. Wheel design approximates the liked illustration.",
  ],
  [
    "milltown-keep",
    "Tri-Tower Keep",
    [47, 27],
    "Three-towered keep, established in dialogue and recreated from the approved visual reference; interior unknown.",
  ],
  [
    "milltown-market",
    "Marketplace",
    [19, 9],
    "Market stalls and the ancient dwarven fountain, whose water is not linked to the river (Session 2).",
  ],
  [
    "milltown-tent-town",
    "Tent Town",
    [-55, 9],
    "Tent Town directly across the bridge from Milltown.",
  ],
  [
    "milltown-bridge",
    "Fortified bridge and log gate",
    [-24, 0],
    "The log entry gate and bridge, described in Sessions 8–9.",
  ],
  [
    "milltown-rebuilding",
    "Rebuilding quarter",
    [55, -34],
    "Burned and damaged houses with ongoing rebuilding in Session 9.",
  ],
] as [string, string, Vec2, string][]) {
  const a = anchor(milltown, p, 3.8);
  areas.push({
    id,
    name,
    description,
    parentId: "milltown",
    kind: "area",
    sceneId: "milltown",
    levelId: "surface",
    canonical: "interpretation",
    anchor: a,
    focus:
      id === "milltown-watermills"
        ? {
            position: [a[0] - 33, a[1] + 18, a[2] + 32],
            target: [a[0] + 2, a[1], a[2] + 6],
          }
        : focus(a, 20),
  });
}
for (const [q, p] of [
  ["I", [610, 380]],
  ["II", [610, 600]],
  ["III", [360, 610]],
  ["IV", [360, 380]],
] as [string, Vec2][]) {
  const a = cityPoint(p, 5);
  areas.push({
    id: "kiltera-quadrant-" + q.toLowerCase(),
    name: "Quadrant " + q,
    parentId: "kiltera",
    kind: "area",
    sceneId: "kiltera",
    levelId: "surface",
    canonical: "reference",
    description:
      "Original numbered district. The building key has not been established.",
    anchor: a,
    focus: focus(a, 36),
    mapAnchor: norm("kiltera", p),
  });
}
function link(
  s: ReliefSpec,
  p: Vec2,
  id: string,
  name: string,
  to: string,
  modelPoint: Vec2 = p,
): Portal {
  return {
    id,
    name,
    kind: "transition",
    from: {
      sceneId: s.id,
      levelId: "surface",
      anchor: anchor(s, modelPoint, 6),
      mapAnchor: norm(s.id, p),
    },
    to: { locationId: to },
  };
}
export const geographyNodes: Location[] = [
  {
    id: "world",
    name: "World Atlas",
    kind: "scene",
    sceneKey: "world",
    canonical: "interpretation",
    description: "Tanarius and Anuta share a continuous ocean. The GM places Anuta far southwest, comparing the separation to Hawaii and California. Distances and relative scale are illustrative.",
    levels: [surface],
    defaultLevel: "surface",
    home: {position: [0, 1250, 320], target: [0, 0, 60]},
    overhead: {position: [0, 1400, 60.1], target: [0, 0, 60]},
    maxDistance: 4200,
    politicalLayer: tanariusPolitics,
    politicalLabelAnchors: Object.fromEntries(Object.entries(reliefNodes.find(node => node.id === "tanarius")!.politicalLabelAnchors!)
      .map(([id, point]) => [id, surfaceAtlas.point("tanarius", point)])),
  },
  ...reliefNodes,
  kiltera,
  mill,
  ...areas,
];
export const geographyPortals: Portal[] = [
  ...(worldSurface.children ?? []).map(({source, origin}): Portal => ({
    id: "world-" + source.id, name: names[source.id], kind: "transition",
    from: {sceneId: "world", levelId: "surface", anchor: [origin[0], 12, origin[1]]},
    to: {locationId: source.id},
  })),
  link(
    tanarius,
    [290, 620],
    "tanarius-golden",
    "Golden Coast of Eldoria",
    "golden-coast",
    childMapPoint(tanarius, goldenPlacement, [480, 558]),
  ),
  link(
    tanarius,
    [635, 469],
    "tanarius-plains",
    "Central Plains",
    "central-plains",
    childMapPoint(tanarius, plainsPlacement, plains.center),
  ),
  link(
    archipelago,
    childMapPoint(archipelago, anutaPlacement, [506, 427]),
    "archipelago-anuta",
    "Anuta Island",
    "anuta-island",
  ),
  link(
    anuta,
    [356, 659],
    "anuta-matangi",
    "Matangi Bay",
    "matangi-bay",
    childMapPoint(anuta, matangiPlacement, [500, 740]),
  ),
  {
    ...link(anuta, [506, 427], "anuta-drydocks", "Drydocks beneath Mt. Hotochito", "hotochito"),
    markerAreaId: "mount-hotochito",
  },
  link(
    plains,
    [651, 751],
    "plains-milltown",
    "Explore Milltown",
    "milltown",
    childMapPoint(plains, milltownPlacement, [26, 0]),
  ),
  {
    id: "milltown-plains-return",
    name: "Return to Central Plains",
    kind: "transition",
    from: { sceneId: "milltown", levelId: "surface", anchor: [64, 4, 63] },
    to: { locationId: "central-plains" },
  },
  link(
    golden,
    [480, 558],
    "golden-kiltera",
    "Kiltera",
    "kiltera",
    childMapPoint(golden, kilteraPlacement, kilteraPlacement.source.center),
  ),
  link(
    golden,
    [432, 931],
    "golden-port",
    "Port La Furèh",
    "port-la-fureh",
    childMapPoint(golden, portPlacement, [650, 955]),
  ),
  {
    id: "mill-drilldown",
    name: mill.name,
    kind: "transition",
    listInLocations: true,
    from: {
      sceneId: "kiltera",
      levelId: "surface",
      anchor: cityPoint([275, 268], 4),
      mapAnchor: norm("kiltera", [275, 268]),
    },
    to: { locationId: "kiltera-mill" },
  },
  {
    id: "mill-exit",
    name: "Return to Kiltera",
    kind: "door",
    from: { sceneId: "kiltera-mill", levelId: "ground", anchor: [0, 2, 5] },
    to: { locationId: "kiltera" },
  },
  {
    id: "mill-stairs-up",
    name: "Stairs to milling floor",
    kind: "stairs",
    from: {
      sceneId: "kiltera-mill",
      levelId: "ground",
      anchor: [-3.2, 2, 0.5],
    },
    to: { locationId: "kiltera-mill", levelId: "mill" },
  },
  {
    id: "mill-stairs-down",
    name: "Stairs to cellar",
    kind: "stairs",
    from: {
      sceneId: "kiltera-mill",
      levelId: "ground",
      anchor: [-3.2, 2, 2.6],
    },
    to: { locationId: "kiltera-mill", levelId: "cellar" },
  },
  {
    id: "mill-return-from-top",
    name: "Stairs to ground floor",
    kind: "stairs",
    from: { sceneId: "kiltera-mill", levelId: "mill", anchor: [-3.2, 2, 2.6] },
    to: { locationId: "kiltera-mill", levelId: "ground" },
  },
  {
    id: "mill-return-from-cellar",
    name: "Stairs to ground floor",
    kind: "stairs",
    from: {
      sceneId: "kiltera-mill",
      levelId: "cellar",
      anchor: [-3.2, 2, 0.5],
    },
    to: { locationId: "kiltera-mill", levelId: "ground" },
  },
  {
    id: "drydock-surface",
    name: "Zoom out to Mount Hotochito",
    kind: "transition",
    from: { sceneId: "hotochito", levelId: "dock", anchor: [0, 4, 56] },
    to: { locationId: "mount-hotochito" },
  },
];
