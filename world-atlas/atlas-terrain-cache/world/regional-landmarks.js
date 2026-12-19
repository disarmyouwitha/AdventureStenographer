import * as T from "three";
import { landmarks } from "../engine/landmarks.js";
import { xy, sample, rng, childMapPoint, } from "../engine/terrain-math.js";
import { golden, anuta, milltown, plains, milltownPlacement, plainsFarms, goldenFarms, milltownFarms, } from "./relief-data.js";
function heights(s) {
    return (x, z) => Math.max(0, sample(s, x, z).y);
}
function point(s, p) {
    return xy(s, p);
}
function at(s, p) {
    const [x, , z] = point(s, p);
    return [x, heights(s)(x, z), z];
}
function townRoad(root, s, path, width, color = 0xc1a278) {
    // Every point follows the existing relief, including registered child crops.
    const pos = [], faces = [];
    const step = 0.72;
    const local = path.map((p) => point(s, p)), points = [];
    for (let i = 1; i < local.length; i++) {
        const a = local[i - 1], b = local[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / step));
        for (let j = 0; j < n; j++) {
            const f = j / n;
            points.push(new T.Vector2(a[0] + (b[0] - a[0]) * f, a[2] + (b[2] - a[2]) * f));
        }
    }
    const end = local.at(-1);
    points.push(new T.Vector2(end[0], end[2]));
    for (let i = 0; i < points.length; i++) {
        const p = points[i], a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
        const d = b.clone().sub(a).normalize();
        for (const side of [-1, 1]) {
            const x = p.x - d.y * width * 0.5 * side, z = p.y + d.x * width * 0.5 * side;
            const y = sample(s, x, z).y;
            pos.push(x, y + 0.13, z);
        }
        if (i > 0) {
            const k = 2 * i;
            // Roads terminate at water instead of painting over the channel. Bridge is separate.
            if ([k - 2, k - 1, k, k + 1].every((j) => pos[j * 3 + 1] > 0.21))
                faces.push(k - 2, k - 1, k, k - 1, k + 1, k);
        }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(faces);
    g.computeVertexNormals();
    const mat = new T.MeshStandardMaterial({
        color,
        side: T.DoubleSide,
        roughness: 1,
        polygonOffset: true,
        polygonOffsetFactor: -1,
    });
    const mesh = new T.Mesh(g, mat);
    mesh.name = "terrain-following road";
    mesh.receiveShadow = true;
    root.add(mesh);
}
function town(kit, s, p, count, spread = 16, scale = 0.7) {
    const random = rng(Math.floor(p[0] + p[1]));
    for (let i = 0; i < count; i++) {
        const a = i * 2.39996, r = spread * Math.sqrt((i + 0.8) / count), q = [p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r];
        const [x, y, z] = at(s, q);
        if (y < 0.3)
            continue;
        kit.timberHouse(x, y, z, scale * (2.5 + random() * 1.65), scale * (3.3 + random() * 1.6), scale * (2.2 + random() * 2.0), random() * 0.5);
    }
}
function fields(kit, s, p, w, d, angle = 0, kind = "wheat") {
    const [x, , z] = at(s, p);
    kit.farm(x, z, w, d, heights(s), angle, kind);
}
export function buildGoldenLandmarks(root, ctx) {
    const s = golden, kit = landmarks(root, ctx, 97), a = kit.a;
    // The GM's western road, castle spur, eastward route, and connection to Keithford.
    const north = [
        [584, 38],
        [615, 55],
        [664, 108],
        [683, 204],
        [677, 281],
        [621, 344],
        [549, 398],
        [476, 499],
        [480, 560],
        [467, 610],
        [410, 688],
        [356, 724],
        [356, 764],
        [388, 828],
        [407, 872],
        [430, 944],
        [520, 941],
        [590, 913],
        [677, 891],
    ];
    townRoad(root, s, north, 1.4);
    townRoad(root, s, [
        [394, 561],
        [430, 560],
        [480, 560],
    ], 1.45);
    townRoad(root, s, [
        [480, 560],
        [544, 567],
        [606, 606],
        [658, 622],
        [725, 637],
        [778, 632],
        [840, 657],
        [906, 678],
        [998, 665],
        [1082, 653],
        [1152, 643],
        [1235, 636],
        [1280, 643],
    ], 1.25);
    townRoad(root, s, [
        [677, 891],
        [770, 858],
        [796, 809],
        [768, 746],
        [778, 632],
    ], 0.9);
    townRoad(root, s, [
        [550, 675],
        [533, 636],
        [480, 560],
    ], 0.75);
    townRoad(root, s, [
        [600, 497],
        [570, 505],
        [530, 532],
        [480, 560],
    ], 0.75);
    // Castle on the tall pyrite cliff west of Kiltera (S17).
    const [cx, cy, cz] = at(s, [402, 555]);
    // Set the castle on a stone terrace stepped into the uneven terrain.
    const foundationY = cy - 0.8;
    kit.castle(cx, foundationY, cz, "royal", 0.68, Math.PI / 2);
    const cliffMat = new T.MeshStandardMaterial({
        color: 0xb09667,
        roughness: 1,
        flatShading: true,
    });
    const r = rng(939);
    const rockShape = new T.IcosahedronGeometry(1, 0);
    for (let i = 0; i < 36; i++) {
        const theta = i * 2.39996, radius = Math.sqrt((i + 0.5) / 36);
        const x = cx + Math.cos(theta) * 4.5 * radius;
        const z = cz + Math.sin(theta) * 6.6 * radius;
        const bottom = Math.min(foundationY - 0.5, sample(s, x, z).y - 0.5);
        const rock = new T.Mesh(rockShape, cliffMat);
        rock.position.set(x, (foundationY + bottom) * 0.5 - 0.6, z);
        rock.scale.set(1.9 + r() * 0.7, Math.max(1, (foundationY - bottom) * 0.78), 1.9 + r() * 0.7);
        rock.rotation.y = r() * Math.PI * 2;
        rock.castShadow = true;
        rock.receiveShadow = true;
        root.add(rock);
    }
    // Beryl Harbor: waterfront village with a working pier and moored vessels.
    town(kit, s, [680, 116], 10, 21, 0.7);
    const [bx, , bz] = point(s, [635, 119]);
    a.dock(bx - 0.5, 0.15, bz, 1.9, 12, Math.PI / 2);
    a.dock(bx - 1, 0.15, bz + 4.8, 1.5, 9, Math.PI / 2);
    a.boat(bx - 7, 0.12, bz - 2.7, 7.5, Math.PI / 2);
    a.boat(bx - 5, 0.12, bz + 7.7, 4.9, Math.PI / 2, false);
    town(kit, s, [590, 36], 6, 13, 0.65);
    town(kit, s, [621, 344], 5, 14, 0.65);
    town(kit, s, [600, 497], 3, 9, 0.61);
    town(kit, s, [357, 724], 5, 12, 0.65);
    town(kit, s, [558, 675], 2, 9, 0.62);
    town(kit, s, [677, 891], 9, 23, 0.75);
    for (const f of goldenFarms)
        fields(kit, s, f.center, f.w, f.d, f.angle, f.kind);
    const [lx, ly, lz] = at(s, [39, 934]);
    kit.lighthouse(lx, ly, lz, 0.64);
    a.dock(lx + 2.3, 0.08, lz + 2.1, 1.1, 5, 0.7);
    a.boat(lx + 4, 0.1, lz + 4, 3.8, 0.6, false);
    // S18–19: cliffside silver mine between the castle and Plateau, with twin crane remains.
    const [mx, my, mz] = at(s, [504, 405]);
    const mine = kit.group("cliffside silver mine", mx, my, mz, -Math.PI / 2);
    a.box(0, 0.5, 0, 2.3, 2.3, 0.45, a.wood, 0, mine);
    a.box(0, 1.1, 0.1, 1.85, 1.8, 0.11, new T.MeshStandardMaterial({ color: 0x252e2c }), 0, mine);
    for (const zz of [-2.3, 2.3]) {
        for (const xx of [-0.75, 0.75])
            a.box(xx, 1.8, zz, 0.16, 3.6, 0.16, a.wood, 0, mine);
        a.box(0, 3.4, zz, 1.9, 0.18, 0.18, a.wood, 0, mine);
    }
}
export function buildPlainsLandmarks(root, ctx) {
    const s = plains, kit = landmarks(root, ctx, 39), a = kit.a;
    const townPoint = (p) => childMapPoint(s, milltownPlacement, p);
    const road = (points, w = 1.05) => townRoad(root, s, points, w, 0xc4a77c);
    // Roads are traced from the original survey. Local roads terminate at their
    // registered endpoints: no duplicate road or artificial bridge through the inset.
    road([
        [645, 180],
        [645, 263],
        [649, 390],
        [667, 532],
        [667, 640],
        townPoint([10, -82]),
    ]);
    road([townPoint([23, 82]), [705, 817], [751, 887], [840, 980]]);
    road([
        [0, 620],
        [160, 690],
        [288, 741],
        [470, 763],
        [565, 757],
        townPoint([-78, 0]),
    ]);
    road([
        [551, 407],
        [585, 435],
        [588, 494],
        [625, 532],
        [667, 532],
        [785, 536],
        [920, 582],
        [1050, 633],
        [1280, 698],
    ]);
    road([
        [557, 286],
        [586, 265],
        [645, 263],
        [683, 246],
        [730, 247],
    ], 0.73);
    road([townPoint([78, 13]), [733, 758]], 0.75);
    const fort = (p, name) => {
        const [x, y, z] = at(s, p);
        const g = kit.group(name, x, y, z, 0, 0.8);
        a.box(0, 1.5, 0, 8, 3, 6, a.stone[1], 0, g);
        a.box(0, 3.1, 0, 6.3, 0.3, 4.6, a.stone[0], 0, g);
        for (const xx of [-4, 4])
            for (const zz of [-3, 3]) {
                a.box(xx, 2.2, zz, 1.9, 4.4, 1.9, a.stone[0], 0, g);
                a.box(xx, 4.5, zz, 2.3, 0.4, 2.3, a.stone[2], 0, g);
            }
        for (let i = -3; i <= 3; i++)
            for (const zz of [-3, 3])
                a.box(i, 3.4, zz, 0.53, 0.7, 0.63, a.stone[0], 0, g);
        a.box(0, 1.2, 3.04, 1.3, 2.3, 0.13, a.wood, 0, g);
    };
    fort([557, 286], "Fort Hematite");
    fort([730, 247], "Fort Anthracite");
    const [ix, iy, iz] = at(s, [640, 180]);
    const forge = kit.group("Ignis Forge", ix, iy, iz);
    a.box(0, 2.1, 0, 8, 4.2, 6, a.stone[2], 0, forge);
    a.box(0, 4.3, 0, 8.5, 0.35, 6.5, a.stone[1], 0, forge);
    const hot = new T.MeshStandardMaterial({
        color: 0xffa13e,
        emissive: 0xef6920,
        emissiveIntensity: 0.9,
    });
    a.box(0, 1.5, 3.06, 2.4, 2.2, 0.15, hot, 0, forge);
    for (const [x, z, h] of [
        [-2, -2, 6],
        [1, -2, 8],
        [3, 1, 5],
    ])
        a.cylinder(x, h * 0.5, z, 0.72, h, a.stone[2], forge);
    for (const x of [-4.6, 4.6])
        a.box(x, 1.5, 0, 1.65, 3, 6.2, a.stone[0], 0, forge);
    const [lx, ly, lz] = at(s, [645, 263]);
    a.cylinder(lx, ly + 0.14, lz, 2.8, 0.22, a.stone[1]);
    town(kit, s, [640, 274], 4, 12, 0.65);
    town(kit, s, [550, 410], 5, 15, 0.7);
    town(kit, s, [991, 527], 6, 20, 0.7);
    const [dx, dy, dz] = at(s, [202, 425]);
    const dist = kit.group("Mountain Stream Distillery", dx, dy, dz);
    kit.timberHouse(dx, dy, dz, 5.8, 4.6, 3.6, 0.3);
    a.cylinder(-2.3, 1.6, 1.5, 1.2, 3.2, a.stone[2], dist);
    a.cylinder(-2.3, 3.7, 1.5, 0.36, 1.6, a.stone[2], dist);
    a.cylinder(2.3, 2.5, -1.5, 0.53, 5, a.stone[1], dist);
    // Named agricultural locations sit in clearings, not on top of trees.
    for (const f of plainsFarms)
        fields(kit, s, f.center, f.w, f.d, f.angle, f.kind);
    town(kit, s, [492, 776], 3, 12, 0.73);
    town(kit, s, [797, 447], 3, 10, 0.65);
    town(kit, s, [991, 920], 3, 12, 0.73);
    town(kit, s, [1244, 780], 3, 10, 0.68);
    const [ox, oy, oz] = at(s, [1086, 296]);
    kit.timberHouse(ox + 3, oy, oz - 3, 4, 4, 3.2, 0.1);
    const orchard = kit.group("Honeydew Orchard", ox, oy, oz);
    const tree = new T.IcosahedronGeometry(0.7, 1), flower = new T.MeshStandardMaterial({ color: 0xd4b49a, roughness: 1 });
    for (let i = 0; i < 5; i++)
        for (let j = 0; j < 3; j++) {
            const x = -6 + i * 2.5, z = -3 + j * 2.6, y = sample(s, ox + x, oz + z).y - oy;
            a.cylinder(x, y + 0.6, z, 0.12, 1.2, a.wood, orchard);
            const canopy = new T.Mesh(tree, flower);
            canopy.position.set(x, y + 1.5, z);
            canopy.castShadow = true;
            orchard.add(canopy);
        }
    const [rx, ry, rz] = at(s, [960, 731]);
    const lookout = kit.lookout(rx, ry, rz, 1.05);
    lookout.name = "The Old Raven’s Roost Outpost";
    for (let i = -3; i <= 3; i++)
        for (const z of [-3, 3])
            a.box(rx + i * 0.75, ry + 0.6, rz + z, 0.18, 1.2, 0.18, a.wood);
    const [mx, my, mz] = at(s, [586, 953]);
    kit.timberHouse(mx, my, mz, 5, 4, 3.6, 0.4);
    const logging = kit.group("Mossheart Logging", mx, my, mz);
    for (let i = 0; i < 6; i++) {
        const log = a.cylinder(-4 + i * 0.36, 0.55, 2, 0.25, 3.6, a.wood, logging);
        log.rotation.x = Math.PI / 2;
    }
}
export function buildMilltown(root, ctx) {
    const kit = landmarks(root, ctx, 116), a = kit.a, s = milltown, h = heights(s);
    const g = (x, z) => h(x, z);
    const riverLine = s.rivers[0];
    const riverX = (z) => {
        for (let i = 1; i < riverLine.length; i++) {
            const [ax, az] = riverLine[i - 1], [bx, bz] = riverLine[i];
            if (z >= az && z <= bz)
                return ax + ((bx - ax) * (z - az)) / (bz - az);
        }
        return -25;
    };
    // South-flowing river west of the town, four great mills along its east bank.
    // The layout follows the liked illustration; positions are deliberately interpretive.
    for (const [z, scale] of [
        [-49, 1.18],
        [-23, 1.12],
        [21, 1.16],
        [49, 1.1],
    ]) {
        const x = riverX(z) + 8.1;
        kit.watermill(x, g(x, z), z, scale, -Math.PI / 2);
    }
    // Bridge crosses the river directly to Tent Town, with fortified log gate on town side.
    const bridge = kit.group("bridge from Tent Town", -25, Math.max(g(-36, 0), g(-14, 0)) - 0.2, 0, Math.PI / 2);
    a.box(0, 0.6, 0, 6.6, 0.5, 23, a.wood, 0, bridge);
    for (let k = -10; k <= 10; k += 1) {
        a.box(0, 0.89, k, 6.6, 0.1, 0.07, a.stone[1], 0, bridge);
    }
    for (const x of [-3.1, 3.1]) {
        a.box(x, 1.7, 0, 0.19, 0.18, 23, a.wood, 0, bridge);
        for (let k = -11; k <= 11; k += 2.8)
            a.box(x, 1.3, k, 0.19, 1.4, 0.19, a.wood, 0, bridge);
        for (const k of [-8, 0, 8])
            a.box(x, -0.55, k, 0.6, 2.3, 0.7, a.stone[1], 0, bridge);
    }
    const gate = kit.group("fortified log gate", -9, g(-9, 0), 0);
    for (const z of [-4.3, 4.3]) {
        a.box(0, 1.9, z, 3.0, 3.8, 2.8, a.wood, 0, gate);
        for (let j = 0; j < 5; j++) {
            a.box(-1.56, 1.5, z - 1.0 + j * 0.48, 0.14, 3, 0.15, a.stone[2], 0, gate);
        }
        a.box(0, 4.05, z, 3.5, 0.4, 3.25, a.stone[1], 0, gate);
    }
    a.box(0, 4.25, 0, 3, 1, 7.6, a.wood, 0, gate);
    for (let z = -3.5; z <= 3.5; z += 0.85)
        a.box(-1.53, 4.8, z, 0.21, 1.05, 0.21, a.wood, 0, gate);
    for (const z of [-1, 1]) {
        for (let j = 0; j < 9; j++) {
            let zz = z * (6 + j * 1.05);
            a.box(-9.7, g(-9.7, zz) + 1.35, zz, 0.25, 2.7, 0.28, a.wood);
        }
        a.box(-9.7, g(-9.7, z * 10) + 1.36, z * 10, 0.2, 0.23, 9, a.stone[1]);
    }
    // Two primary town streets, a market square, and winding lanes.
    townRoad(root, s, [
        [-78, 0],
        [-38, 0],
        [-11, 0],
        [6, 0],
        [14, 9],
        [34, 15],
        [54, 15],
        [78, 13],
    ], 5.1, 0xa79579);
    townRoad(root, s, [
        [10, -82],
        [7, -59],
        [10, -38],
        [4, -15],
        [6, 0],
        [6, 21],
        [10, 43],
        [14, 65],
        [23, 82],
    ], 3.6, 0xab997c);
    townRoad(root, s, [
        [37, -75],
        [32, -52],
        [36, -35],
        [34, -15],
        [34, 15],
        [37, 38],
        [43, 57],
        [56, 79],
    ], 3.4, 0xab997c);
    for (const line of [
        [
            [8, -43],
            [35, -43],
            [69, -44],
        ],
        [
            [5, -22],
            [36, -22],
            [68, -18],
        ],
        [
            [8, 30],
            [35, 31],
            [68, 35],
        ],
        [
            [13, 53],
            [43, 55],
            [67, 59],
        ],
    ])
        townRoad(root, s, line, 2.3, 0xab997c);
    // Keep immediately to the right of the town-side entrance; illustration places it prominently on a rise.
    const keepX = 47, keepZ = 27, keepY = g(keepX, keepZ);
    a.box(keepX, keepY + 0.2, keepZ, 20, 0.4, 17, a.stone[1]);
    kit.castle(keepX, keepY + 0.45, keepZ, "tri", 1.08, -Math.PI / 2);
    // Independent ancient fountain and richly striped market stalls.
    const square = kit.group("market square", 17, g(17, 10), 10);
    // small cobble court, slightly raised, surrounded by town lanes
    a.box(0, 0.13, 0, 20, 0.24, 17, a.stone[2], 0, square);
    kit.fountain(19, g(19, 9) + 0.18, 9);
    for (let i = 0; i < 4; i++) {
        kit.marketStall(10 + i * 4.2, g(10 + i * 4.2, 3) + 0.1, 3, i, 0);
        kit.marketStall(10 + i * 4.2, g(10 + i * 4.2, 17) + 0.1, 17, i + 1, Math.PI);
    }
    // Curated lots preserve the silhouettes and avoid a random hamlet.
    const lots = [
        [-5, -66, 6, 6.4, 5, 0.05],
        [5, -67, 6.9, 7.1, 6, 0.04],
        [17, -68, 6, 7, 5.5, -0.04],
        [27, -65, 6.4, 7.2, 5.5, 0.11],
        [-7, -53, 5.8, 6.4, 5.7, 0.08],
        [3, -51, 5.5, 7, 5, 0.12],
        [19, -50, 6.5, 7.2, 5.2, 0],
        [28, -51, 5.8, 6.6, 5.5, 0.05],
        [45, -58, 6.5, 6.9, 5.4, 0.14],
        [56, -52, 6, 6.5, 5, 0.1],
        [64, -60, 5.5, 5.9, 4.6, -0.05],
        [-7, -35, 5.4, 5.8, 5.3, 0.12],
        [17, -33, 6.2, 6.9, 5.4, 0.08],
        [26, -34, 5.8, 6.2, 5.5, 0.01],
        [45, -35, 6.3, 6.2, 5.2, -0.05, "burned"],
        [56, -34, 6.9, 6.8, 5.7, 0.06, "rebuilding"],
        [65, -33, 5.4, 6.1, 4.7, 0.15],
        [-6, -15, 5.6, 6.7, 4.6, 0.12],
        [18, -16, 6, 6, 5.2, 0.08],
        [26, -14, 6.3, 6, 5.1, 0],
        [45, -14, 6, 6.3, 5.7, 0.02],
        [55, -12, 6.6, 6.0, 5.0, 0.09],
        [65, -12, 6.2, 6, 4.9, -0.1],
        [-4, 14, 5.8, 6.8, 5.1, 0.0],
        [3, 24, 5.5, 6, 4.8, 0.12],
        [16, 25, 6.8, 6.3, 5.4, 0.12],
        [26, 25, 6, 6.9, 6, 0.04],
        [62, 24, 5.6, 6.7, 4.8, 0.06],
        [67, 42, 6.3, 6.1, 5.4, 0.15],
        [-4, 34, 5.6, 6.4, 5.5, 0.05],
        [19, 39, 6.4, 6.6, 4.9, 0],
        [29, 39, 6.2, 6.4, 5.6, 0.0],
        [48, 44, 6.5, 6.5, 5.3, 0.08],
        [0, 57, 6.4, 7.1, 5.6, 0.13],
        [23, 61, 6.4, 7.4, 5.3, 0.17],
        [33, 65, 6.8, 7.4, 5.1, 0.1],
        [51, 64, 5.7, 6.4, 5.1, 0.1],
        [62, 59, 6.4, 6.2, 4.8, 0],
        [-7, 69, 5.4, 6.2, 4.6, 0.07],
    ];
    for (const [x, z, w, d, hh, angle, style] of lots) {
        let xx = Math.max(x, riverX(z) + 8.5);
        // A curving channel may intersect the corner of a house despite a dry center.
        for (let i = 0; i < 20; i++) {
            if ([-1, 1].every((u) => [-1, 1].every((v) => sample(s, xx + u * (w * 0.63 + 0.6), z + v * (d * 0.63 + 0.6)).y >
                0.65)))
                break;
            xx += 0.7;
        }
        const y = g(xx, z);
        const rot = angle + Math.sin(x * 2 + z) * 0.15;
        kit.timberHouse(xx, y, z, w, d, hh, rot, style);
        // Foundation fills small downhill gaps rather than floating above the terrain.
        const low = Math.min(...[-1, 1].flatMap((i) => [-1, 1].map((j) => g(xx + i * w * 0.48, z + j * d * 0.48))));
        if (y - low > 0.06)
            a.box(xx, (y + low) / 2, z, w + 0.12, y - low + 0.2, d + 0.12, a.stone[1], rot);
    }
    for (const [x, z, ss, ang] of [
        [-45, -6, 1.1, 0.12],
        [-55, -12, 1.3, -0.2],
        [-64, -7, 0.9, 0.22],
        [-48, 8, 0.9, 0.3],
        [-59, 13, 1.15, -0.1],
        [-43, 15, 0.9, 0.25],
        [-52, 24, 1.15, 0.3],
        [-65, 23, 1, -0.12],
    ])
        kit.tent(x, g(x, z), z, ss, ang);
    // Fields frame the settlement, rather than filling its market or the river.
    for (const f of milltownFarms)
        fields(kit, s, f.center, f.w, f.d, f.angle, f.kind);
    // Rocks along the banks and animated surface foam make the mills read as river-powered.
    const random = rng(1182), rockGeometry = new T.IcosahedronGeometry(1, 0);
    const riverRock = new T.InstancedMesh(rockGeometry, new T.MeshStandardMaterial({
        color: 0x9a9783,
        roughness: 1,
        flatShading: true,
    }), 100);
    const dummy = new T.Object3D();
    for (let i = 0; i < 100; i++) {
        const z = -80 + random() * 160, x = riverX(z) + (i % 2 ? 1 : -1) * (5 + random() * 1.3);
        dummy.position.set(x, Math.max(0.05, sample(s, x, z).y) - 0.15, z);
        dummy.scale.set(0.35 + random() * 0.9, 0.3 + random() * 0.65, 0.4 + random() * 0.85);
        dummy.rotation.set(random(), random() * 6.3, random());
        dummy.updateMatrix();
        riverRock.setMatrixAt(i, dummy.matrix);
    }
    riverRock.castShadow = true;
    root.add(riverRock);
    const foam = new T.InstancedMesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({
        color: 0xdbf5e9,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: T.DoubleSide,
    }), 96);
    foam.name = "running river foam";
    foam.frustumCulled = false;
    root.add(foam);
    const strokes = Array.from({ length: 96 }, () => ({
        z: random() * 164,
        offset: (random() - 0.5) * 8,
        len: 0.4 + random() * 2.1,
        speed: 2 + random() * 2.2,
    }));
    ctx.addTick((t) => {
        strokes.forEach((f, i) => {
            const z = ((f.z + t * f.speed) % 164) - 82;
            dummy.position.set(riverX(z) + f.offset, 0.06, z);
            dummy.rotation.set(-Math.PI / 2, 0, 0.18 * Math.sin(t + i));
            dummy.scale.set(0.09, f.len, 1);
            dummy.updateMatrix();
            foam.setMatrixAt(i, dummy.matrix);
        });
        foam.instanceMatrix.needsUpdate = true;
    });
    // Boats, piled timber and improvised stalls beside the entrance.
    a.boat(riverX(10), 0.08, 10, 4.4, 0, false);
    a.boat(riverX(-34), 0.08, -34, 4.2, 0.12, false);
    for (let i = 0; i < 5; i++)
        a.box(59, g(59, -26) + 0.2 + i * 0.13, -26, 4.4, 0.12, 0.35, a.wood);
}
export function buildAnutaLandmarks(root, ctx) {
    const s = anuta, kit = landmarks(root, ctx, 78), a = kit.a;
    for (const p of [
        [490, 911],
        [509, 903],
        [525, 921],
        [473, 928],
        [516, 934],
    ]) {
        const [x, y, z] = at(s, p);
        kit.hut(x, y, z, 1.1);
    }
    const [hx, , hz] = point(s, [491, 953]);
    a.dock(hx, 0.08, hz, 1.5, 8);
    a.boat(hx - 3, 0.11, hz + 4, 4.5, 0, false);
    a.boat(hx + 3, 0.11, hz + 5, 3.7, 0.1, false);
    // Lookout towers around the lake expressly described in S41.
    for (const p of [
        [441, 555],
        [481, 513],
        [610, 483],
        [645, 550],
        [532, 650],
    ]) {
        const [x, y, z] = at(s, p);
        if (y > 0.15)
            kit.lookout(x, y, z, 0.56);
    }
    // Volcanic rock stacks offshore in the original sketch and illustration.
    const rock = new T.IcosahedronGeometry(1, 1), basalt = new T.MeshStandardMaterial({
        color: 0x66635c,
        roughness: 1,
        flatShading: true,
    }), r = rng(72);
    for (const p of [
        [306, 444],
        [430, 350],
        [483, 340],
        [537, 292],
        [590, 303],
    ]) {
        const [x, , z] = point(s, p);
        for (let i = 0; i < 4; i++) {
            const o = new T.Mesh(rock, basalt);
            o.position.set(x + (r() - 0.5) * 4, 0.3 + r(), z + (r() - 0.5) * 3);
            o.scale.set(1 + r() * 1.4, 1.8 + r() * 2.8, 1 + r() * 1.2);
            o.rotation.set(r() * 0.35, r() * 6, r() * 0.4);
            o.castShadow = true;
            root.add(o);
        }
    }
    // Lava glows in the actual crater. Fissures follow relief north towards the ocean.
    const glow = new T.MeshStandardMaterial({
        color: 0xff5a24,
        emissive: 0xff4613,
        emissiveIntensity: 1.2,
        roughness: 0.8,
    });
    const [vx, , vz] = point(s, [504, 427]);
    const terrain = heights(s), lavaR = 116 * s.scale;
    const pool = new T.BufferGeometry(), positions = [vx, terrain(vx, vz) + 0.13, vz], indices = [];
    for (let i = 0; i <= 48; i++) {
        const theta = (i * Math.PI) / 24, rad = lavaR * 0.105 * (1 + 0.1 * Math.sin(theta * 5));
        const x = vx + Math.cos(theta) * rad, z = vz + Math.sin(theta) * rad;
        positions.push(x, terrain(x, z) + 0.13, z);
        if (i > 0)
            indices.push(0, i + 1, i);
    }
    pool.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    pool.setIndex(indices);
    pool.computeVertexNormals();
    const crater = new T.Mesh(pool, glow);
    crater.name = "Hotochito luminous crater";
    root.add(crater);
    for (const [i, angle] of [-2.09, -1.57, -1.15].entries()) {
        const verts = [], faces = [];
        for (let k = 0; k <= 34; k++) {
            const f = k / 34, rad = lavaR * (0.09 + f * 0.59), theta = angle + 0.07 * Math.sin(f * 18 + i);
            const x = vx + Math.cos(theta) * rad, z = vz + Math.sin(theta) * rad, w = 0.13 + 0.22 * (1 - f);
            for (const side of [-1, 1]) {
                const xx = x + Math.sin(theta) * w * side, zz = z - Math.cos(theta) * w * side;
                verts.push(xx, terrain(xx, zz) + 0.16, zz);
            }
            if (k > 0) {
                let j = k * 2;
                faces.push(j - 2, j - 1, j, j - 1, j + 1, j);
            }
        }
        const geom = new T.BufferGeometry();
        geom.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
        geom.setIndex(faces);
        geom.computeVertexNormals();
        const m = new T.Mesh(geom, glow);
        m.material.side = T.DoubleSide;
        root.add(m);
    }
    const smoke = new T.Group();
    smoke.name = "Hotochito ash plume";
    smoke.userData.animated = true;
    root.add(smoke);
    const smokemat = new T.MeshStandardMaterial({
        color: 0x574e48,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
        roughness: 1,
    });
    const smokeGeometry = new T.IcosahedronGeometry(1, 1);
    const blobs = Array.from({ length: 7 }, () => {
        const b = new T.Mesh(smokeGeometry, smokemat);
        smoke.add(b);
        return b;
    });
    ctx.addTick((t) => {
        glow.emissiveIntensity = 1.1 + Math.sin(t * 1.7) * 0.15;
        blobs.forEach((b, i) => {
            const f = (t * 0.065 + i / 7) % 1;
            b.position.set(vx + Math.sin(f * 6 + i) * 1.2, terrain(vx, vz) + 2 + f * 20, vz - f * 9);
            b.scale.setScalar(0.9 + f * 3.9);
        });
    });
}
//# sourceMappingURL=regional-landmarks.js.map