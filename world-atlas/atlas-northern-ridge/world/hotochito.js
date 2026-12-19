import * as THREE from "three";
import { createAssets } from "../engine/assets.js";
import { plan, ringOuter, ringInner, pens, radial, rooms, } from "./hotochito-data.js";
export const buildHotochito = (ctx) => {
    const root = ctx.levelGroups.get("dock");
    const a = createAssets(root, plan);
    const { P, random, rng, pick, mat, box, cyl, floor, masonry, pathWall, wallGapped, gate, stock, bed, table, bench, anvil, ship, timber, rock, rockPalette, lamp, darkWood, lightWood, } = a;
    // Encircling access promenade follows the reference's two distinct rim lines.
    for (let i = 1; i < ringOuter.length; i++)
        floor([ringOuter[i - 1], ringOuter[i], ringInner[i], ringInner[i - 1]], 0.72);
    // Low stone curb keeps the radial rooms visible in the cutaway.
    for (let i = 1; i < ringInner.length; i++) {
        if (i === 14)
            continue;
        const a = ringInner[i - 1], b = ringInner[i];
        if (i % 2 === 0)
            wallGapped(a, b, 1.25, 0.6, 2.15);
        else
            masonry(a, b, 1.25, 0.6);
    }
    // Radial dry berths and central lock passage.
    pens.forEach((poly, i) => floor(poly, i === 1 || i === 8 ? 0.26 : 0.46));
    radial.forEach(([a, b], i) => masonry(a, b, 1.1, 0.83));
    rooms.forEach((r) => {
        if (r.poly)
            floor(r.poly, 0.58);
    });
    // Outer walls: trace only external edges, leaving the inner promenade clear.
    pathWall([
        [457, 396],
        [457, 174],
        [519, 174],
    ], 3.25, 1.05);
    pathWall([
        [589, 174],
        [647, 174],
        [647, 396],
    ], 3.25, 1.05);
    pathWall([
        [457, 396],
        [515, 396],
    ], 2.6, 1);
    pathWall([
        [592, 396],
        [647, 396],
    ], 2.6, 1);
    pathWall([
        [675, 416],
        [782, 287],
        [832, 332],
        [903, 404],
        [950, 478],
        [997, 558],
        [857, 637],
    ], 3.15, 1);
    pathWall([
        [851, 801],
        [967, 862],
        [928, 963],
        [844, 1062],
        [737, 1130],
        [691, 1140],
        [648, 1020],
    ], 3.15, 1);
    pathWall([
        [195, 750],
        [59, 750],
        [77, 842],
        [120, 923],
        [207, 1032],
        [318, 1119],
        [462, 1171],
        [488, 1030],
    ], 3.15, 1);
    pathWall([
        [202, 674],
        [74, 640],
        [105, 554],
        [161, 435],
        [293, 314],
        [408, 429],
    ], 3.15, 1);
    // Partition walls, with walk-through doors.
    wallGapped([235, 372], [350, 492], 2.15, 0.8, 3.4);
    wallGapped([149, 944], [289, 883], 2.05, 0.8, 3.2);
    wallGapped([268, 1071], [353, 966], 2.05, 0.8, 3.1);
    wallGapped([831, 332], [784, 385], 1.7, 0.75, 2.5);
    // The south channel's two quays are visible in the original plan.
    const leftQuay = [
        [488, 853],
        [488, 1238],
        [458, 1277],
        [427, 1300],
        [427, 1371],
        [412, 1371],
        [412, 1291],
        [445, 1265],
        [470, 1230],
        [470, 853],
    ];
    const rightQuay = [
        [584, 853],
        [584, 1238],
        [610, 1277],
        [640, 1300],
        [640, 1371],
        [657, 1371],
        [657, 1291],
        [625, 1265],
        [607, 1230],
        [607, 853],
    ];
    floor(leftQuay, 0.58);
    floor(rightQuay, 0.58);
    pathWall([
        [470, 853],
        [470, 1230],
        [445, 1265],
        [412, 1291],
        [412, 1371],
    ], 1.7, 0.95);
    pathWall([
        [607, 853],
        [607, 1230],
        [625, 1265],
        [657, 1291],
        [657, 1371],
    ], 1.7, 0.95);
    pathWall([
        [488, 853],
        [488, 1238],
        [458, 1277],
        [427, 1300],
        [427, 1371],
    ], 0.83, 0.62);
    pathWall([
        [584, 853],
        [584, 1238],
        [610, 1277],
        [640, 1300],
        [640, 1371],
    ], 0.83, 0.62);
    // Vault gate, built from an actual arched surround, vertical plank door and brass banding.
    gate(553, 174, 7);
    gate(553, 398, 8.1);
    [
        [603, 225],
        [504, 271],
        [573, 273],
        [499, 328],
        [610, 316],
        [579, 574],
        [535, 565],
    ].forEach(([x, z]) => stock(x, z, x === 579 ? 3 : 4));
    [
        [207, 502],
        [153, 592],
        [198, 583],
    ].forEach(([x, z]) => table(x, z, 0.91));
    stock(166, 549, 4);
    bench(169, 630, 0.08, 0.8);
    bench(305, 373, -0.75, 0.8);
    [
        [831, 390, 0.6],
        [874, 422, 0.7],
        [937, 537, 0],
        [923, 561, 0],
        [748, 415, 0.7],
    ].forEach(([x, z, a]) => bench(x, z, a, 1));
    anvil(794, 340);
    anvil(871, 520);
    stock(845, 591, 3);
    stock(935, 513, 3);
    [
        [105, 770, 1.45],
        [100, 817, -0.28],
        [111, 865, -0.4],
        [188, 949, -0.8],
        [233, 985, -0.85],
        [272, 1015, -0.85],
        [327, 1084, -0.55],
        [376, 1049, -0.55],
        [428, 1090, -0.3],
    ].forEach(([x, z, a]) => bed(x, z, a));
    [
        [97, 747],
        [203, 839],
        [263, 1043],
        [440, 1148],
        [174, 912],
    ].forEach(([x, z]) => stock(x, z, 2));
    [
        [906, 909, 0.4],
        [873, 967, 0.6],
        [819, 1033, 0.72],
        [754, 1095, 0.7],
        [706, 1057, 0.25],
    ].forEach(([x, z, a]) => bed(x, z, a));
    [
        [846, 868],
        [838, 922],
        [784, 988],
        [722, 1085],
        [731, 1025],
    ].forEach(([x, z]) => stock(x, z, 3));
    [
        [267, 655],
        [325, 640],
        [437, 472],
        [446, 548],
        [650, 468],
        [679, 535],
        [785, 655],
        [744, 786],
        [788, 825],
        [628, 949],
        [657, 978],
        [395, 892],
        [465, 917],
        [307, 849],
        [269, 782],
    ].forEach(([x, z]) => stock(x, z, 2));
    [
        [345, 641, 0.6],
        [435, 549, 1.0],
        [680, 520, 0.8],
        [745, 833, -0.5],
        [460, 929, 0.65],
        [390, 945, 0.7],
        [281, 667, 0],
    ].forEach(([x, z, a]) => bench(x, z, a, 0.67));
    // Wooden hull frames and the slipways from the battle map.
    ship(385, 589, -0.72, 12.2, 5.3, false);
    ship(689, 865, -0.7, 15.3, 6.3, false);
    ship(736, 624, 0.87, 13, 5.0, true);
    ship(327, 844, 0.91, 12, 5.3, true);
    for (let i = 0; i < 27; i++) {
        let x = random(455, 654), z = random(639, 821);
        if (i % 4 === 0)
            x += random(-30, 37);
        timber(x, z, random(1.5, 7), random(-1.5, 1.5), 0.06);
    }
    for (let i = 0; i < 15; i++) {
        timber(random(273, 362), random(704, 761), random(1, 3), random(0, Math.PI), 0.73);
    }
    // Bollards and mooring ropes.
    for (let i = 0; i < radial.length; i++) {
        const p = P(...radial[i][1]);
        cyl(p.x, 1.32, p.z, 0.32, 1.15, darkWood);
        cyl(p.x, 1.84, p.z, 0.41, 0.17, lightWood);
    }
    for (let z = 920; z < 1300; z += 73) {
        for (let x of [487, 585]) {
            let p = P(x, z);
            cyl(p.x, 1.28, p.z, 0.32, 1.16, darkWood);
            cyl(p.x, 1.84, p.z, 0.38, 0.15, lightWood);
        }
    }
    // Subterranean bedrock: coarse faceted cliff relief outside the excavated chambers.
    const rockPaths = [
        [
            [435, 150],
            [435, 389],
        ],
        [
            [435, 150],
            [655, 150],
        ],
        [
            [670, 157],
            [671, 397],
        ],
        [
            [282, 291],
            [49, 638],
        ],
        [
            [46, 741],
            [88, 908],
            [202, 1054],
            [463, 1192],
        ],
        [
            [787, 264],
            [1017, 544],
        ],
        [
            [1004, 849],
            [944, 994],
            [847, 1085],
            [690, 1164],
        ],
        [
            [445, 1187],
            [437, 1257],
            [398, 1297],
            [395, 1365],
        ],
        [
            [621, 1178],
            [637, 1254],
            [670, 1295],
            [676, 1365],
        ],
    ];
    for (const arr of rockPaths) {
        for (let i = 1; i < arr.length; i++) {
            let a = P(...arr[i - 1]), b = P(...arr[i]), dist = a.distanceTo(b), n = Math.ceil(dist / 3);
            for (let j = 0; j <= n; j++) {
                let p = a.clone().lerp(b, j / n), h = random(2.4, 5.9);
                rock(p.x + random(-1, 1), p.z + random(-1, 1), random(2.0, 3.0), h * 0.72, random(2.0, 3.2), h * 0.24 - 1, pick(rockPalette));
            }
        }
    }
    for (let i = 0; i < 100; i++) {
        let a = random(0, Math.PI * 2), rad = random(62, 85), x = Math.sin(a) * rad, z = Math.cos(a) * rad;
        if (z > 45 && Math.abs(x) < 16)
            continue;
        let h = random(3, 10);
        rock(x, z, random(5, 13), h, random(5, 12), h * 0.35 - 3, pick(rockPalette));
    }
    const bedrock = mat("#26302e");
    const base = new THREE.Mesh(new THREE.PlaneGeometry(640, 640), bedrock);
    base.rotation.x = -Math.PI / 2;
    base.position.y = -1.8;
    base.receiveShadow = true;
    root.add(base);
    // Water fills the wet center, channel and ocean mouth rather than the land rooms.
    const waterPts = [
        [490, 615],
        [607, 615],
        [673, 687],
        [656, 777],
        [580, 849],
        [580, 1238],
        [609, 1278],
        [640, 1300],
        [640, 1363],
        [2500, 1425],
        [3600, 4500],
        [-2500, 4500],
        [-1500, 1425],
        [426, 1363],
        [426, 1300],
        [456, 1278],
        [492, 1238],
        [492, 849],
        [431, 809],
        [416, 784],
        [413, 694],
    ];
    [
        [491, 1002],
        [584, 1005],
        [235, 682],
        [366, 483],
        [491, 428],
        [609, 428],
        [721, 479],
        [824, 651],
        [820, 793],
        [709, 952],
        [355, 960],
        [232, 811],
        [491, 620],
        [609, 620],
        [484, 1180],
        [585, 1180],
        [553, 210],
        [218, 526],
        [837, 460],
        [280, 978],
        [841, 970],
    ].forEach(([x, z], i) => lamp(x, z, [0, 2, 5, 7, 10, 16, 17, 18, 19, 20].includes(i)));
    ctx.addTick(a.water(waterPts, ctx.camera, ctx.fogColor));
    a.finish();
    ctx.addTick(a.tick);
};
//# sourceMappingURL=hotochito.js.map