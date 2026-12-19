import { WorldRegistry } from "../engine/registry.js";
import { planToLocal } from "../engine/coordinates.js";
import { geographyNodes, geographyPortals } from "./geography-manifest.js";
import { rooms, plan } from "./hotochito-data.js";
const drydocks = {
    id: "hotochito",
    parentId: "mount-hotochito",
    kind: "scene",
    sceneKey: "hotochito",
    name: "Drydocks of Hotochito",
    description: "Map-based reconstruction of the underground shipyard.",
    canonical: "reference",
    underground: true,
    levels: [
        {
            id: "dock",
            name: "Dock level",
            elevation: 0,
            kind: "underground",
            description: "Local datum; absolute depth below the mountain is not known.",
        },
    ],
    defaultLevel: "dock",
    home: { position: [53, 104, 111], target: [0, 0, 4] },
    overhead: { position: [0, 163, 3.2], target: [0, 0, 3] },
    referenceMaps: [
        { src: "reference.webp", kind: "illustration", pins: true },
        { src: "maps/hotochito-drydocks.jpg", kind: "drawing" },
    ],
    minCameraHeight: 2.3,
    maxDistance: 230,
    tour: {
        seconds: 36,
        points: [
            [1.3, 4.5, 68],
            [0, 4.3, 50],
            [0, 4.1, 26],
            [1, 5.5, 9],
            [7.5, 6, -2],
            [6.5, 9, -10],
            [-6, 10, -14],
            [-16, 13, -6],
            [-21, 19, 10],
            [-9, 30, 26],
            [31, 50, 54],
            [53, 104, 111],
        ],
        targets: [
            [0, 2, 29],
            [0, 2, 7],
            [0, 2, -12],
            [7, 2, -16],
            [28, 2, -29],
            [10, 2, -42],
            [-19, 2, -23],
            [-30, 2, -13],
            [-26, 2, 26],
            [21, 3, 25],
            [0, 1, 0],
            [0, 0, 4],
        ],
        captions: [
            "Approaching from the southern channel",
            "Entering the underground shipyard",
            "Past the shipbuilding frames",
            "Crossing the central basin",
            "The northeastern workshops",
            "The northern vault lock",
            "The western wings",
            "Sick bay and mess hall",
            "The southwestern berth",
            "Rising over the barracks",
            "The full shipyard",
        ],
    },
};
const drydockAreas = rooms.map((r) => {
    const point = planToLocal(r.point, plan, 1), offset = r.id === "vault"
        ? [14, 27, 24]
        : r.id === "basin"
            ? [20, 35, 29]
            : r.id === "channel"
                ? [21, 37, 34]
                : [10, 22, 24];
    return {
        id: "hotochito-" + r.id,
        parentId: "hotochito",
        sceneId: "hotochito",
        levelId: "dock",
        name: r.name,
        description: r.desc,
        direction: r.dir,
        mapAnchor: [r.point[0] / 1075, r.point[1] / 1462],
        kind: "area",
        canonical: "interpretation",
        frame: { origin: [point[0], 0, point[2]], yaw: 0, metersPerUnit: 1 },
        anchor: planToLocal(r.point, plan, r.id === "basin" || r.id === "channel" ? 1.8 : 4.25),
        focus: {
            position: [
                point[0] + offset[0],
                point[1] + offset[1],
                point[2] + offset[2],
            ],
            target: point,
        },
    };
});
const demo = {
    kind: "scene",
    id: "demo-tower",
    parentId: "atlas-lab",
    sceneKey: "demo-tower",
    name: "Multi-level test structure",
    description: "Non-canonical engine test: a three-level structure, underground storage, roof and connected chamber.",
    canonical: "demo",
    home: { position: [26, 26, 33], target: [0, 1, 0] },
    overhead: { position: [0, 54, 0.1], target: [0, 0, 0] },
    levels: [
        { id: "basement", name: "B1 · Cellar", elevation: -6, kind: "underground" },
        { id: "ground", name: "L1 · Ground", elevation: 0, kind: "surface" },
        { id: "upper", name: "L2 · Upper", elevation: 6, kind: "above" },
    ],
    defaultLevel: "ground",
    minCameraHeight: 1,
    maxDistance: 110,
};
const chamber = {
    id: "demo-chamber",
    kind: "scene",
    parentId: "demo-tower",
    name: "Detached underground chamber",
    description: "Non-canonical independent scene, reached through the cellar portal.",
    canonical: "demo",
    sceneKey: "demo-chamber",
    frame: { origin: [26, -6, 0], yaw: Math.PI / 2, metersPerUnit: 1 },
    underground: true,
    levels: [
        { id: "chamber", name: "B1 · Chamber", elevation: 0, kind: "underground" },
    ],
    defaultLevel: "chamber",
    home: { position: [20, 18, 25], target: [0, 1, 0] },
    overhead: { position: [0, 39, 0.1], target: [0, 0, 0] },
    maxDistance: 100,
};
const demoArea = (id, name, levelId, anchor, description) => ({
    id,
    parentId: "demo-tower",
    kind: "area",
    sceneId: "demo-tower",
    levelId,
    name,
    description,
    canonical: "demo",
    frame: {
        origin: [
            anchor[0],
            demo.levels.find((l) => l.id === levelId).elevation,
            anchor[2],
        ],
        yaw: 0,
        metersPerUnit: 1,
    },
    anchor,
    focus: {
        position: [anchor[0] + 9, 18, anchor[2] + 14],
        target: [anchor[0], 1, anchor[2]],
    },
});
export const locations = [
    ...geographyNodes,
    drydocks,
    ...drydockAreas,
    {
        id: "atlas-lab",
        kind: "catalog",
        name: "Engine laboratory",
        description: "Non-canonical technical demonstrations. Not part of the campaign.",
        canonical: "demo",
    },
    demo,
    demoArea("demo-ground-hall", "Ground hall", "ground", [0, 3, 0], "Reusable tables, walls and stairs."),
    demoArea("demo-upper-room", "Upper room", "upper", [0, 3, -3], "Separate level, reusable beds and furnishings."),
    demoArea("demo-cellar-storage", "Cellar storage", "basement", [-4, 3, 0], "Below the local surface datum."),
    chamber,
];
export const portals = [
    ...geographyPortals,
    {
        id: "upstairs",
        name: "Stairs to upper floor",
        kind: "stairs",
        from: { sceneId: "demo-tower", levelId: "ground", anchor: [6, 2, 3] },
        to: { locationId: "demo-tower", levelId: "upper" },
    },
    {
        id: "downstairs",
        name: "Stairs to ground floor",
        kind: "stairs",
        from: { sceneId: "demo-tower", levelId: "upper", anchor: [6, 2, 3] },
        to: { locationId: "demo-tower", levelId: "ground" },
    },
    {
        id: "cellar-stairs",
        name: "Stairs down to cellar",
        kind: "stairs",
        from: { sceneId: "demo-tower", levelId: "ground", anchor: [-6, 2, 3] },
        to: { locationId: "demo-tower", levelId: "basement" },
    },
    {
        id: "cellar-return",
        name: "Stairs up to ground floor",
        kind: "stairs",
        from: { sceneId: "demo-tower", levelId: "basement", anchor: [-6, 2, 3] },
        to: { locationId: "demo-tower", levelId: "ground" },
    },
    {
        id: "chamber-door",
        name: "Enter detached chamber",
        kind: "door",
        from: { sceneId: "demo-tower", levelId: "basement", anchor: [8, 2, -7] },
        to: { locationId: "demo-chamber" },
    },
    {
        id: "chamber-return",
        name: "Return to cellar",
        kind: "door",
        from: { sceneId: "demo-chamber", levelId: "chamber", anchor: [-6, 2, -5] },
        to: { locationId: "demo-tower", levelId: "basement" },
    },
];
export const registry = new WorldRegistry(locations, portals);
//# sourceMappingURL=manifest.js.map