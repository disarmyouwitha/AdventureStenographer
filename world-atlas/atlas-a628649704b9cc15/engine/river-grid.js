import * as T from "three";
import { xy, riverWidthAt } from "./terrain-math.js";
// The coarse continent remains cheap to render. Only the cells beside source-
// traced waterways need the high sample density that narrow delta channels demand.
export function riverRefinement(s, grid, outer) {
    if (!s.preserveWaterways || (!s.rivers?.length && !s.lakeRefinement?.length))
        return;
    const { x0, z0, nx, nz } = grid;
    const dx = (grid.x1 - x0) / nx, dz = (grid.z1 - z0) / nz;
    const factor = Math.max(2, 2 * Math.ceil(Math.max(dx, dz) / 0.28));
    if (Math.max(dx, dz) <= 0.14)
        return;
    const cells = new Uint8Array(nx * nz);
    function markPath(line, margin, close = false) {
        const count = close ? line.length : line.length - 1;
        for (let k = 0; k < count; k++) {
            const [ax, , az] = xy(s, line[k]), [bx, , bz] = xy(s, line[(k + 1) % line.length]);
            const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - margin - x0) / dx));
            const c1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx) + margin - x0) / dx));
            const r0 = Math.max(0, Math.floor((Math.min(az, bz) - margin - z0) / dz));
            const r1 = Math.min(nz - 1, Math.floor((Math.max(az, bz) + margin - z0) / dz));
            for (let r = r0; r <= r1; r++)
                for (let c = c0; c <= c1; c++)
                    cells[r * nx + c] = 1;
        }
    }
    for (const [i, line] of (s.rivers ?? []).entries())
        markPath(line, riverWidthAt(s, i) + (s.riverBankWidth ?? 1.45) + 0.65);
    for (const index of s.lakeRefinement ?? []) {
        const lake = s.lakes?.[index];
        if (lake)
            markPath(lake, (s.lakeBankWidth ?? 0.75) + 0.65, true);
    }
    // Inset rows meeting a refined parent boundary also expose the fine edge,
    // including the dry shoulder, so water does not disappear at tile seams.
    if (outer?.river) {
        for (let r = 0; r < nz; r++) {
            const z = z0 + (r + 0.5) * dz;
            if (edgeFactor(outer, "x", x0, z) > 1)
                cells[r * nx] = 1;
            if (edgeFactor(outer, "x", grid.x1, z) > 1)
                cells[r * nx + nx - 1] = 1;
        }
        for (let c = 0; c < nx; c++) {
            const x = x0 + (c + 0.5) * dx;
            if (edgeFactor(outer, "z", z0, x) > 1)
                cells[c] = 1;
            if (edgeFactor(outer, "z", grid.z1, x) > 1)
                cells[(nz - 1) * nx + c] = 1;
        }
    }
    return cells.some(Boolean) ? { factor, cells } : undefined;
}
function marked(grid, c, r) {
    return c >= 0 && c < grid.nx && r >= 0 && r < grid.nz && !!grid.river?.cells[r * grid.nx + c];
}
// Resolution on an existing grid edge, on either side of the boundary.
export function edgeFactor(grid, axis, fixed, along) {
    if (!grid.river)
        return 1;
    const dx = (grid.x1 - grid.x0) / grid.nx, dz = (grid.z1 - grid.z0) / grid.nz;
    if (axis === "x") {
        const c = Math.round((fixed - grid.x0) / dx), r = Math.min(grid.nz - 1, Math.floor((along - grid.z0) / dz + 1e-8));
        return marked(grid, c - 1, r) || marked(grid, c, r) ? grid.river.factor : 1;
    }
    const r = Math.round((fixed - grid.z0) / dz), c = Math.min(grid.nx - 1, Math.floor((along - grid.x0) / dx + 1e-8));
    return marked(grid, c, r - 1) || marked(grid, c, r) ? grid.river.factor : 1;
}
// Snap the inset resolution to the parent subdivision only for a tile whose
// boundary contains a river. Usually six root subcells / three inset cells.
export function alignedSubdivision(grid, tile, proposed) {
    if (!grid.river)
        return proposed;
    let touches = false;
    for (let r = tile.z0; r < tile.z1 && !touches; r++)
        touches = marked(grid, tile.x0, r) || marked(grid, tile.x0 - 1, r) || marked(grid, tile.x1 - 1, r) || marked(grid, tile.x1, r);
    for (let c = tile.x0; c < tile.x1 && !touches; c++)
        touches = marked(grid, c, tile.z0) || marked(grid, c, tile.z0 - 1) || marked(grid, c, tile.z1 - 1) || marked(grid, c, tile.z1);
    if (!touches)
        return proposed;
    const f = grid.river.factor;
    for (let n = proposed; n <= f; n++)
        if (f % n === 0)
            return n;
    return Math.ceil(proposed / f) * f;
}
export function refinedTerrainGeometry(grid, tiles) {
    const { x0, x1, z0, z1, nx, nz } = grid;
    const base = new T.PlaneGeometry(x1 - x0, z1 - z0, nx, nz);
    base.rotateX(-Math.PI / 2);
    base.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    if (!grid.river && !tiles.length)
        return base;
    const input = base.index.array, index = [];
    const factor = grid.river?.factor ?? 1;
    const positions = Array.from(base.attributes.position.array);
    const extras = new Map();
    const keyWidth = nx * factor + 1;
    const dx = (x1 - x0) / nx, dz = (z1 - z0) / nz;
    const vertex = (u, v) => {
        if (u % factor === 0 && v % factor === 0)
            return v / factor * (nx + 1) + u / factor;
        const key = v * keyWidth + u;
        let id = extras.get(key);
        if (id === undefined) {
            id = positions.length / 3;
            extras.set(key, id);
            positions.push(x0 + u * dx / factor, 0, z0 + v * dz / factor);
        }
        return id;
    };
    for (let r = 0; r < nz; r++)
        for (let c = 0; c < nx; c++) {
            if (tiles.some(t => c >= t.x0 && c < t.x1 && r >= t.z0 && r < t.z1))
                continue;
            const fine = marked(grid, c, r);
            const u = c * factor, v = r * factor;
            if (fine) {
                for (let j = 0; j < factor; j++)
                    for (let i = 0; i < factor; i++) {
                        const a = vertex(u + i, v + j), b = vertex(u + i, v + j + 1), d = vertex(u + i + 1, v + j), e = vertex(u + i + 1, v + j + 1);
                        index.push(a, b, d, b, e, d);
                    }
            }
            else {
                const left = marked(grid, c - 1, r), bottom = marked(grid, c, r + 1), right = marked(grid, c + 1, r), top = marked(grid, c, r - 1);
                if (left || bottom || right || top) {
                    // A conforming fan shares each fine boundary vertex with its neighbor.
                    // It avoids cracks/T-junctions without refining the rest of the map.
                    const border = [];
                    const edge = (a, b, du, dv, sub) => {
                        const count = sub ? factor : 1;
                        for (let j = 0; j < count; j++)
                            border.push(vertex(a + du * j / count, b + dv * j / count));
                    };
                    edge(u, v, 0, factor, left);
                    edge(u, v + factor, factor, 0, bottom);
                    edge(u + factor, v + factor, 0, -factor, right);
                    edge(u + factor, v, -factor, 0, top);
                    const center = vertex(u + factor / 2, v + factor / 2);
                    for (let k = 0; k < border.length; k++)
                        index.push(center, border[k], border[(k + 1) % border.length]);
                }
                else {
                    const off = (r * nx + c) * 6;
                    for (let k = 0; k < 6; k++)
                        index.push(input[off + k]);
                }
            }
        }
    // Remove vertices hidden beneath registered child patches before sampling.
    const remap = new Int32Array(positions.length / 3).fill(-1), compact = [];
    for (let i = 0; i < index.length; i++) {
        const old = index[i];
        if (remap[old] === -1) {
            remap[old] = compact.length / 3;
            compact.push(positions[old * 3], positions[old * 3 + 1], positions[old * 3 + 2]);
        }
        index[i] = remap[old];
    }
    base.dispose();
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(compact, 3));
    geometry.setIndex(index);
    return geometry;
}