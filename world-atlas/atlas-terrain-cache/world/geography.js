import * as T from "three";
import { worldSurface } from "./surface-atlas.js";
import { buildAnutaLandmarks, buildGoldenLandmarks, buildPlainsLandmarks, buildMilltown, } from "./regional-landmarks.js";
import { buildPoliticalLayer } from "../engine/political-layer.js";
import { tanariusPolitics } from "./tanarius-politics.js";
import { batchStaticMeshes } from "../engine/instancing.js";
import { addOceanWater, buildRelief, xy, sample, placementGroup, } from "../engine/terrain.js";
import { settlement } from "../engine/settlement.js";
import { buildKilteraExterior } from "./kiltera.js";
import { reliefs, port, matangi } from "./relief-data.js";
export function buildWorld(ctx, bakes, overview = false) {
    const root = ctx.levelGroups.get("surface");
    const ocean = new T.Mesh(new T.PlaneGeometry(12000, 12000), new T.MeshStandardMaterial({
        color: "#174b62", roughness: 1,
    }));
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -8.2;
    root.add(ocean);
    addOceanWater(root, ctx, 12000, 12000);
    for (const placement of worldSurface.children) {
        const group = placementGroup(root, placement, "world region");
        const regionalContext = { ...ctx, levelGroups: new Map([["surface", group]]) };
        buildGeography(regionalContext, placement.source.id, bakes[placement.source.id], true, overview);
    }
}
export function buildGeography(ctx, id, bake, regional = false, overview = false) {
    const s = reliefs[id];
    const { root } = buildRelief(ctx, s, { bake, regional, overview });
    if (id === "tanarius")
        buildPoliticalLayer(root, s, tanariusPolitics);
    if (!overview) {
        buildDetails(root, ctx, s);
        batchStaticMeshes(root);
    }
}
function buildDetails(root, ctx, s) {
    const id = s.id;
    if (id === "kiltera") {
        buildKilteraExterior(root, ctx, true);
        return;
    }
    const height = (p) => {
        const [x, , z] = xy(s, p);
        return Math.max(0, sample(s, x, z).y);
    };
    const a = settlement(root, ctx, s.seed);
    if (id === "anuta-island")
        buildAnutaLandmarks(root, ctx);
    if (id === "golden-coast")
        buildGoldenLandmarks(root, ctx);
    if (id === "central-plains")
        buildPlainsLandmarks(root, ctx);
    if (id === "milltown")
        buildMilltown(root, ctx);
    if (id === "port-la-fureh") {
        // Masonry breakwater follows the narrow curved arm in the original harbor sketch.
        const breakwater = [
            [267, 932],
            [251, 888],
            [240, 848],
            [222, 807],
            [218, 770],
            [216, 737],
            [226, 700],
            [244, 670],
            [266, 653],
        ];
        for (let i = 1; i < breakwater.length; i++) {
            const pa = breakwater[i - 1], pb = breakwater[i];
            const [x, , z] = xy(port, pa), [xx, , zz] = xy(port, pb);
            a.box((x + xx) / 2, Math.max(height(pa), height(pb)) + 0.18, (z + zz) / 2, 3.1, 0.8, Math.hypot(xx - x, zz - z) + 0.45, a.stone[i % 4], Math.atan2(xx - x, zz - z));
        }
        const points = [
            [406, 1032, 32, 42, -0.17],
            [399, 1078, 24, 28, 0],
            [395, 1122, 25, 32, 0],
            [393, 1160, 24, 26, 0],
            [392, 1200, 24, 29, 0],
            [475, 1043, 25, 44, 0],
            [531, 1041, 36, 45, 0],
            [455, 1099, 34, 31, 0],
            [517, 1091, 51, 28, 0],
            [484, 1143, 28, 27, 0],
            [535, 1131, 40, 38, 0],
            [602, 1070, 41, 65, -0.4],
            [665, 1027, 44, 43, -0.4],
            [640, 1110, 39, 37, -0.5],
            [713, 1068, 37, 56, -0.6],
            [753, 991, 46, 34, -0.7],
            [690, 945, 37, 46, -0.68],
            [736, 907, 28, 35, -0.7],
            [788, 860, 32, 40, -0.7],
            [818, 815, 49, 32, -0.8],
            [798, 955, 40, 50, -0.65],
            [870, 851, 32, 25, -0.3],
            [916, 860, 27, 30, 0],
            [956, 870, 27, 30, 0],
            [897, 949, 39, 45, 0.3],
            [869, 1010, 31, 36, -0.5],
            [911, 1035, 28, 26, 0.5],
            [952, 1061, 25, 32, 0.5],
            [981, 1100, 26, 28, 0.5],
            [864, 1090, 30, 33, 0.3],
            [831, 1114, 32, 26, 0],
            [746, 1140, 33, 30, 0],
            [686, 1160, 36, 40, 0],
            [601, 1182, 38, 35, 0],
            [551, 1201, 35, 31, 0],
            [483, 1199, 37, 34, 0],
            [434, 1200, 23, 28, 0],
            [973, 530, 43, 48, -0.65],
            [951, 627, 45, 50, -0.6],
        ];
        for (const [x, y, w, d, r] of points) {
            const pp = [x, y];
            const [lx, , lz] = xy(port, pp);
            a.house(lx, height(pp), lz, w * 0.16, d * 0.16, 2.8 + a.random() * 3, r);
        }
        for (const [x, y, r] of [
            [439, 946, 0],
            [541, 953, -0.3],
            [615, 896, -0.6],
            [720, 804, -0.75],
            [755, 781, -0.8],
        ]) {
            const [lx, , lz] = xy(port, [x, y]);
            a.dock(lx, 0.3, lz, 2.5, 13, r);
            a.boat(lx - 4, 0.1, lz - 4, 10, r);
        }
        for (const [x, y] of [
            [400, 513],
            [119, 111],
        ]) {
            const [lx, , lz] = xy(port, [x, y]);
            a.tower(lx, height([x, y]), lz, 3, 9);
        }
    }
    if (id === "matangi-bay") {
        // The supplied drawing explicitly marks destroyed buildings with X and reinforced buildings with O.
        const lots = [
            [[82, 897], 95, 85, -0.65, "rubble"],
            [[174, 837], 62, 86, -0.7, "rubble"],
            [[389, 685], 122, 73, -0.3, "rubble"],
            [[506, 630], 53, 108, 0, "rubble"],
            [[809, 784], 63, 65, -0.6, "rubble"],
            [[165, 575], 65, 85, -0.65, "rubble"],
            [[229, 450], 44, 92, 0, "fortified"],
            [[379, 516], 39, 65, 0, "fortified"],
            [[400, 394], 48, 65, -0.55, "fortified"],
            [[926, 345], 71, 64, -0.55, "fortified"],
            [[895, 936], 58, 58, -0.5, "fortified"],
            [[85, 260], 140, 195, 0, "house"],
            [[570, 387], 145, 75, 0, "house"],
            [[75, 702], 100, 91, -0.5, "house"],
            [[277, 733], 90, 110, -0.65, "house"],
            [[610, 660], 79, 38, 0, "house"],
            [[756, 699], 96, 82, -0.6, "house"],
            [[783, 517], 57, 67, 0.25, "house"],
            [[925, 521], 56, 102, 0.3, "house"],
            [[916, 861], 42, 45, -0.6, "house"],
        ];
        for (const [p, w, d, r, st] of lots) {
            const [x, , z] = xy(matangi, p);
            a.house(x, height(p), z, w * 0.16, d * 0.16, 4 + a.random() * 2, r, st);
        }
        const [cx, , cz] = xy(matangi, [598, 219]);
        a.box(cx, height([598, 219]) + 3, cz, 27, 6, 18, a.stone[1]);
        for (const [x, z] of [
            [-15, -10],
            [15, -10],
            [-15, 10],
            [15, 10],
        ])
            a.tower(cx + x, 3, cz + z, 3, 9);
        for (const [x, z] of [
            [-8, -3],
            [8, -3],
            [4, 8],
        ])
            a.fire(cx + x, 9, cz + z);
        const fp = [818, 871];
        const [fx, , fz] = xy(matangi, fp);
        a.fire(fx, height(fp) + 1, fz);
        for (const [x, y, d] of [
            [300, 946, 34],
            [388, 1067, 26],
            [794, 1021, 27],
        ]) {
            const [lx, , lz] = xy(matangi, [x, y]);
            a.dock(lx, 0.25, lz, 4, d);
            a.boat(lx + 5, 0.1, lz, 11, 0.1, false);
        }
    }
    for (const child of s.children ?? []) {
        const group = placementGroup(root, child, "shared exterior");
        buildDetails(group, ctx, child.source);
    }
}
//# sourceMappingURL=geography.js.map