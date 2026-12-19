import * as T from "three";
import { riverRefinement, refinedTerrainGeometry, edgeFactor, alignedSubdivision } from "./river-grid.js";
import { sample, xy, rng, composeReliefPlacement, placeReliefPoint, placementWeight, placementBounds, } from "./terrain-math.js";
export { xy, px, rng, sample, inside, } from "./terrain-math.js";
const colors = {
    ocean: new T.Color("#174b62"),
    shallow: new T.Color("#2599a0"),
    reef: new T.Color("#3c9d98"),
    sand: new T.Color("#e3c58a"),
    grass: new T.Color("#819f55"),
    woods: new T.Color("#376f3e"),
    rock: new T.Color("#66665b"),
    snow: new T.Color("#d8d9c6"),
};
export function buildRelief(ctx, s, options) {
    let tileIndex = 0;
    const root = ctx.levelGroups.get("surface");
    // Finer Plains raster preserves narrow branching rivers, and the local town
    // renders a wider surround so the river continues past its authored boundary.
    const surround = s.id === "milltown" ? 2.35 : 1;
    const n = options?.overview ? 112 : s.id === "central-plains" ? 380 : s.id === "milltown" ? 400 : s.id === "tanarius" ? 300 : 214, m = Math.max(100, Math.ceil((n * s.size[1]) / s.size[0]));
    function bounds(p) {
        const b = placementBounds(p);
        const corners = [
            [b.x0, b.z0],
            [b.x0, b.z1],
            [b.x1, b.z0],
            [b.x1, b.z1],
        ].map(([x, z]) => placeReliefPoint(p, [x, 0, z]));
        return {
            x0: Math.min(...corners.map((v) => v[0])),
            x1: Math.max(...corners.map((v) => v[0])),
            z0: Math.min(...corners.map((v) => v[2])),
            z1: Math.max(...corners.map((v) => v[2])),
        };
    }
    function renderGrid(region, children, outer) {
        const { x0, x1, z0, z1, nx, nz } = region;
        const dx = (x1 - x0) / nx, dz = (z1 - z0) / nz;
        const tiles = children
            .map((child) => {
            const b = bounds(child);
            return {
                child,
                x0: Math.max(0, Math.floor((b.x0 - x0) / dx)),
                x1: Math.min(nx, Math.ceil((b.x1 - x0) / dx)),
                z0: Math.max(0, Math.floor((b.z0 - z0) / dz)),
                z1: Math.min(nz, Math.ceil((b.z1 - z0) / dz)),
            };
        })
            .filter((t) => t.x0 < t.x1 && t.z0 < t.z1);
        // Sibling registrations must be non-overlapping on the parent grid.
        // Adjacent rectangles can share an edge, but not cover the same cells.
        for (let i = 0; i < tiles.length; i++)
            for (let j = i + 1; j < tiles.length; j++) {
                const a = tiles[i], b = tiles[j];
                if (Math.max(a.x0, b.x0) < Math.min(a.x1, b.x1) &&
                    Math.max(a.z0, b.z0) < Math.min(a.z1, b.z1))
                    throw new Error("Overlapping relief registrations: " +
                        a.child.source.id +
                        " / " +
                        b.child.source.id);
            }
        region.river = options?.overview ? undefined : riverRefinement(s, region, outer);
        const g = refinedTerrainGeometry(region, tiles);
        addReliefMesh(g, region, outer);
        for (const tile of tiles) {
            const p = tile.child;
            const ref = p.source.flatHeight !== undefined
                ? 96
                : p.source.id === "central-plains"
                    ? 380
                    : p.source.id === "milltown" ? 300 : 214;
            const step = (p.source.size[0] * p.scale) / ref;
            // Integer refinement aligns patch-edge vertices exactly with parent cells.
            const subX = alignedSubdivision(region, tile, Math.max(1, Math.ceil(dx / step))), subZ = alignedSubdivision(region, tile, Math.max(1, Math.ceil(dz / step)));
            const childGrid = {
                x0: x0 + tile.x0 * dx,
                x1: x0 + tile.x1 * dx,
                z0: z0 + tile.z0 * dz,
                z1: z0 + tile.z1 * dz,
                nx: (tile.x1 - tile.x0) * subX,
                nz: (tile.z1 - tile.z0) * subZ,
            };
            renderGrid(childGrid, (p.source.children ?? []).map((c) => composeReliefPlacement(p, c)), region);
        }
    }
    renderGrid({
        x0: (-s.size[0] * surround) / 2,
        x1: (s.size[0] * surround) / 2,
        z0: (-s.size[1] * surround) / 2,
        z1: (s.size[1] * surround) / 2,
        nx: n,
        nz: m,
    }, options?.overview ? [] : s.children ?? []);
    function addReliefMesh(g, region, outer) {
        const pos = g.attributes.position, boundary = [];
        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i), z = pos.getZ(i);
            if (Math.abs(x - region.x0) <= 0.0001 || Math.abs(x - region.x1) <= 0.0001 || Math.abs(z - region.z0) <= 0.0001 || Math.abs(z - region.z1) <= 0.0001)
                boundary.push(i);
        }
        const baked = options?.bake?.[tileIndex++];
        const useBake = baked?.heights.length === pos.count && baked.colors.length === pos.count * 3 && baked.boundaryNormals.length === boundary.length * 3;
        const cs = useBake ? baked.colors : new Float32Array(pos.count * 3);
        if (useBake) {
            for (let i = 0; i < pos.count; i++)
                pos.setY(i, baked.heights[i]);
        }
        else
            for (let i = 0; i < pos.count; i++) {
                const x = pos.getX(i), z = pos.getZ(i);
                const t = sample(s, x, z);
                let y = t.y;
                if (outer) {
                    const onX = Math.abs(x - region.x0) < 0.0001 || Math.abs(x - region.x1) < 0.0001;
                    const onZ = Math.abs(z - region.z0) < 0.0001 || Math.abs(z - region.z1) < 0.0001;
                    if (onX) {
                        const step = (outer.z1 - outer.z0) / outer.nz / edgeFactor(outer, "x", x, z), q = (z - outer.z0) / step, lo = Math.floor(q);
                        const a = outer.z0 + lo * step, f = q - lo;
                        y = sample(s, x, a).y * (1 - f) + sample(s, x, a + step).y * f;
                    }
                    else if (onZ) {
                        const step = (outer.x1 - outer.x0) / outer.nx / edgeFactor(outer, "z", z, x), q = (x - outer.x0) / step, lo = Math.floor(q);
                        const a = outer.x0 + lo * step, f = q - lo;
                        y = sample(s, a, z).y * (1 - f) + sample(s, a + step, z).y * f;
                    }
                }
                pos.setY(i, y);
                let c;
                // Child features keep their own color/altitude bands when viewed at a smaller scale.
                const localY = t.visualAltitude ?? (t.y - (t.detailDatum ?? 0)) / t.detailScale, localShore = t.visualShore ?? t.shore / t.detailScale;
                if (t.y < 0) {
                    c = colors.ocean.clone().lerp(colors.shallow, t.land ? 0.8 : Math.exp(-localShore / 9));
                    if (t.reef)
                        c.lerp(colors.reef, (t.reefCoverage ?? 1) * 0.88);
                }
                else if (localShore < 2.6)
                    c = colors.sand.clone().lerp(colors.grass, localShore / 3);
                else
                    c = colors.grass
                        .clone()
                        .lerp(colors.woods, (t.woodCover ?? Number(t.woods)) * 0.85)
                        .lerp(colors.rock, T.MathUtils.smoothstep(localY, 9, 23))
                        .lerp(colors.snow, T.MathUtils.smoothstep(localY, 21, 36));
                if (t.land && t.y > 0) {
                    if (t.cliff)
                        c.lerp(new T.Color(t.goldenCliff ? "#b98c4e" : "#696354"), Math.min(1, t.cliff * 1.2));
                    if (t.volcanicRock)
                        c.lerp(new T.Color("#322e29"), t.volcanicRock * 0.96);
                    if (t.volcanicHeat)
                        c.lerp(new T.Color("#ff5729"), t.volcanicHeat);
                }
                // Match the unbounded ocean floor beyond the terrain rectangle. Keep
                // coastal depth/reef color while fading deep-water color noise.
                const noiseWeight = !t.land && !t.reef ? Math.exp(-localShore / 7) : 1;
                c.multiplyScalar(1 + t.n * 0.2 * noiseWeight);
                c.toArray(cs, i * 3);
            }
        g.setAttribute("color", new T.BufferAttribute(cs, 3));
        g.computeVertexNormals();
        // Refined and coarse tiles share analytic edge normals; avoid a hard lighting seam.
        const normal = g.attributes.normal;
        const eps = 0.25;
        if (useBake) {
            for (let j = 0; j < boundary.length; j++)
                normal.setXYZ(boundary[j], baked.boundaryNormals[j * 3], baked.boundaryNormals[j * 3 + 1], baked.boundaryNormals[j * 3 + 2]);
        }
        else
            for (const i of boundary) {
                const x = pos.getX(i), z = pos.getZ(i);
                const dx = (sample(s, x + eps, z).y - sample(s, x - eps, z).y) / (2 * eps), dz = (sample(s, x, z + eps).y - sample(s, x, z - eps).y) / (2 * eps), l = Math.hypot(dx, 1, dz);
                normal.setXYZ(i, -dx / l, 1 / l, -dz / l);
            }
        if (options?.recordBake) {
            const heights = new Float32Array(pos.count), boundaryNormals = new Float32Array(boundary.length * 3);
            for (let i = 0; i < pos.count; i++)
                heights[i] = pos.getY(i);
            for (let j = 0; j < boundary.length; j++) {
                const i = boundary[j];
                boundaryNormals.set([normal.getX(i), normal.getY(i), normal.getZ(i)], j * 3);
            }
            options.recordBake({ heights, colors: cs, boundaryNormals });
        }
        const terrain = new T.Mesh(g, new T.MeshStandardMaterial({
            vertexColors: true,
            roughness: 1,
            flatShading: false,
        }));
        terrain.receiveShadow = true;
        terrain.userData.reliefSurface = true;
        root.add(terrain);
    }
    const backdrop = new T.Mesh(new T.PlaneGeometry(s.size[0] * 8, s.size[1] * 8), new T.MeshStandardMaterial({
        color: s.id === "central-plains" || s.id === "milltown"
            ? colors.grass
            : colors.ocean,
        roughness: 1,
    }));
    backdrop.rotation.x = -Math.PI / 2;
    backdrop.position.y =
        s.id === "milltown" ? -3 : s.id === "central-plains" ? -0.7 : -8.1;
    if (!options?.regional)
        root.add(backdrop);
    else {
        backdrop.geometry.dispose();
        backdrop.material.dispose();
    }
    if (!options?.regional) {
        const localWater = s.id === "central-plains" || s.id === "milltown";
        addOceanWater(root, ctx, s.size[0] * (localWater ? surround : 8), s.size[1] * (localWater ? surround : 8));
    }
    if (!options?.overview) {
        buildForests(root, s, () => true, surround);
        if (s.reefs?.length)
            buildSubmergedReefs(root, s);
    }
    return {
        root,
        height: (p) => {
            const [x, , z] = xy(s, p);
            return Math.max(0, sample(s, x, z).y);
        },
    };
}
function buildSubmergedReefs(root, s) {
    const random = rng(s.seed + 1), dummy = new T.Object3D();
    const rocks = [], coral = [], branches = [];
    const palette = ["#649b8d", "#5c8f9f", "#8f8d9c", "#b09e91", "#729b9e"];
    for (let i = 0; i < 12000 && rocks.length + coral.length < 850; i++) {
        const x = (random() - 0.5) * s.size[0], z = (random() - 0.5) * s.size[1];
        const t = sample(s, x, z);
        if (!t.reef || t.land || (t.reefCoverage ?? 0) < 0.45 || t.y > -1)
            continue;
        const r = 0.32 + random() * 0.72;
        const angle = random() * Math.PI * 2;
        if (random() < 0.48) {
            const height = Math.min(r * 0.63, -t.y - 0.45);
            rocks.push({ x, z, y: t.y + height * 0.22, sx: r, sy: height, sz: r * 0.85, angle,
                color: palette[Math.floor(random() * 2)] });
            continue;
        }
        const color = palette[Math.floor(random() * palette.length)];
        const height = Math.min(0.32 + r * 0.62, -t.y - 0.75);
        coral.push({ x, z, y: t.y + height * 0.35, sx: r * 0.70, sy: height * 0.65,
            sz: r * 0.55, angle, color });
        // Small branching coral silhouettes rise from the mound, beneath the
        // surface. The tapered stems are batched to stay inexpensive.
        if (random() < 0.67)
            for (let k = 0; k < 4; k++) {
                const yaw = angle + k * Math.PI / 2 + random() * 0.4;
                const length = Math.min(height * (0.72 + random() * 0.36), -t.y - 0.45);
                const tilt = 0.20 + random() * 0.65;
                branches.push({ x: x + Math.sin(yaw) * length * 0.20,
                    z: z + Math.cos(yaw) * length * 0.20,
                    y: Math.min(-0.40 - length / 2, t.y + height * 0.47 + length / 2),
                    sx: r * 0.13, sy: length, sz: r * 0.13, angle: yaw, tilt, color });
            }
    }
    function deposit(items, geometry) {
        const mesh = new T.InstancedMesh(geometry, new T.MeshStandardMaterial({
            color: 0xffffff, roughness: 0.95,
        }), items.length);
        items.forEach((p, i) => {
            dummy.position.set(p.x, p.y, p.z);
            dummy.rotation.set(0, p.angle, 0);
            if (p.tilt)
                dummy.rotateX(p.tilt);
            dummy.scale.set(p.sx, p.sy, p.sz);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
            mesh.setColorAt(i, new T.Color(p.color));
        });
        root.add(mesh);
    }
    deposit(rocks, new T.IcosahedronGeometry(1, 0));
    deposit(coral, new T.IcosahedronGeometry(1, 1));
    deposit(branches, new T.CylinderGeometry(0.53, 1, 1, 5));
}
export function addOceanWater(root, ctx, width, depth) {
    const water = new T.Mesh(new T.PlaneGeometry(width, depth), new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { time: { value: 0 } },
        vertexShader: `varying vec2 p; void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `varying vec2 p;uniform float time;void main(){float v=sin(p.x*.43+p.y*.72+sin(p.x*.19-p.y*.21)*2.3+time*.85);float v2=sin(p.x*.11-p.y*.85+sin(p.y*.18)*2.7-time*.62);float w=pow(max(0.,v*.66+v2*.34),6.);gl_FragColor=vec4(mix(vec3(.09,.33,.39),vec3(.65,.85,.78),w*.24),.16+w*.15);}`,
    }));
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0;
    water.renderOrder = 1;
    root.add(water);
    ctx.addTick(t => (water.material.uniforms.time.value = t));
}
/** Render an authored child in its local coordinate frame, recursively. */
export function placementGroup(root, child, name) {
    const group = new T.Group();
    group.position.set(child.origin[0], child.elevation ?? 0, child.origin[1]);
    group.rotation.y = child.yaw ?? 0;
    group.scale.setScalar(child.scale);
    group.name = name + ":" + child.source.id;
    root.add(group);
    return group;
}
function buildForests(root, s, accept = () => true, surround = 1) {
    buildForest(root, s, accept, surround);
    for (const child of s.children ?? []) {
        const group = placementGroup(root, child, "forest");
        buildForests(group, child.source, (x, z) => {
            const [px, , pz] = placeReliefPoint(child, [x, 0, z]);
            const ground = sample(s, px, pz);
            return placementWeight(child, x, z) > 0.999 && ground.y > 0.05 &&
                (!ground.woodSourceId || ground.woodSourceId !== s.id) && accept(px, pz);
        });
    }
}
function buildForest(root, s, accept, surround = 1) {
    if ((!s.woods?.length && !s.inheritedGround) || s.treeCount === 0)
        return;
    const count = Math.round((s.treeCount ?? 1200) * Math.min(3.5, surround * surround));
    const random = rng(s.seed), trees = [];
    for (let i = 0; i < count * 14 && trees.length < count; i++) {
        const x = (random() - 0.5) * s.size[0] * surround, z = (random() - 0.5) * s.size[1] * surround, v = sample(s, x, z);
        if ((v.woodSourceId ?? v.sourceId) === s.id &&
            (v.woodCover ?? Number(v.woods)) > random() &&
            v.y > 0.16 &&
            v.y < 13 &&
            accept(x, z))
            trees.push({ x, y: v.y, z, size: 0.75 + random() * 1.1 });
    }
    const trunk = new T.InstancedMesh(new T.CylinderGeometry(0.09, 0.13, 1, 5), new T.MeshStandardMaterial({ color: 0x65513c }), trees.length);
    const canopy = new T.InstancedMesh(new T.IcosahedronGeometry(0.65, 0), new T.MeshStandardMaterial({ color: 0x336f40, roughness: 1 }), trees.length);
    const dummy = new T.Object3D();
    trees.forEach((p, i) => {
        dummy.position.set(p.x, p.y + p.size * 0.42, p.z);
        dummy.scale.setScalar(p.size);
        dummy.rotation.y = random() * 6.28;
        dummy.updateMatrix();
        trunk.setMatrixAt(i, dummy.matrix);
        dummy.position.y = p.y + p.size * 1.17;
        dummy.scale.set(p.size, p.size * 1.2, p.size);
        dummy.updateMatrix();
        canopy.setMatrixAt(i, dummy.matrix);
        canopy.setColorAt(i, new T.Color().setHSL(0.27 + random() * 0.07, 0.32 + random() * 0.18, 0.24 + random() * 0.14));
    });
    root.add(trunk, canopy);
    if (s.forestStyle === "tropical") {
        // Palm crowns punctuate the dense jungle without duplicating tree placement.
        const palmCount = Math.ceil(trees.length / 10), stems = new T.InstancedMesh(new T.CylinderGeometry(0.06, 0.12, 1, 7), new T.MeshStandardMaterial({ color: 0x78604b }), palmCount);
        const fronds = new T.InstancedMesh(new T.SphereGeometry(1, 8, 4), new T.MeshStandardMaterial({ color: 0x427e35, roughness: 1 }), palmCount * 7);
        let k = 0;
        for (let i = 0; i < trees.length; i += 10) {
            const p = trees[i], h = p.size * 2.5;
            dummy.rotation.set(0, 0, 0);
            dummy.position.set(p.x, p.y + h * 0.5, p.z);
            dummy.scale.set(1, h, 1);
            dummy.updateMatrix();
            stems.setMatrixAt(k, dummy.matrix);
            for (let f = 0; f < 7; f++) {
                const a = (f * Math.PI * 2) / 7 + i;
                dummy.rotation.set(0, -a, 0);
                dummy.position.set(p.x + Math.cos(a) * p.size * 0.47, p.y + h, p.z + Math.sin(a) * p.size * 0.47);
                dummy.scale.set(p.size * 0.85, 0.18, p.size * 0.25);
                dummy.updateMatrix();
                fronds.setMatrixAt(k * 7 + f, dummy.matrix);
            }
            k++;
        }
        root.add(stems, fronds);
    }
}