const MAGIC = 0x41544c53, VERSION = 1;
export function encodeTerrainBake(tiles) {
    const words = 3 + tiles.reduce((n, t) => n + 3 + t.heights.length + t.colors.length + t.boundaryNormals.length, 0);
    const data = new ArrayBuffer(words * 4), u = new Uint32Array(data), f = new Float32Array(data);
    u.set([MAGIC, VERSION, tiles.length]);
    let at = 3;
    for (const t of tiles) {
        const arrays = [t.heights, t.colors, t.boundaryNormals];
        for (const a of arrays)
            u[at++] = a.length;
        for (const a of arrays) {
            f.set(a, at);
            at += a.length;
        }
    }
    // Split bytes into planes for better compression without quantization.
    const bytes = new Uint8Array(data), shuffled = new Uint8Array(bytes.length);
    for (let i = 0; i < words; i++)
        for (let b = 0; b < 4; b++)
            shuffled[b * words + i] = bytes[i * 4 + b];
    return shuffled;
}
export function decodeTerrainBake(bytes) {
    if (bytes.length % 4 !== 0 || bytes.length < 12)
        throw Error("Invalid terrain attribute length");
    const words = bytes.length / 4, raw = new Uint8Array(bytes.length);
    for (let i = 0; i < words; i++)
        for (let b = 0; b < 4; b++)
            raw[i * 4 + b] = bytes[b * words + i];
    const ints = new Uint32Array(raw.buffer);
    if (ints[0] !== MAGIC || ints[1] !== VERSION || ints[2] > 100)
        throw Error("Unsupported terrain bake");
    let at = 3;
    const result = [];
    for (let i = 0; i < ints[2]; i++) {
        if (at + 3 > words)
            throw Error("Incomplete terrain header");
        const n = ints[at++], c = ints[at++], b = ints[at++];
        if (!n || c !== 3 * n || b % 3 !== 0 || b > c || at + n + c + b > words)
            throw Error("Invalid terrain tile size");
        const heights = new Float32Array(raw.buffer, 4 * at, n);
        at += n;
        const colors = new Float32Array(raw.buffer, 4 * at, c);
        at += c;
        const boundaryNormals = new Float32Array(raw.buffer, 4 * at, b);
        at += b;
        result.push({ heights, colors, boundaryNormals });
    }
    if (at !== words)
        throw Error("Unexpected trailing terrain data");
    return result;
}
const cache = new Map();
export function loadTerrainBake(id) {
    if (id !== "tanarius" && id !== "anuta-archipelago")
        return Promise.resolve(undefined);
    let request = cache.get(id);
    if (!request) {
        request = (async () => {
            try {
                const response = await fetch(new URL("../bakes/" + id + ".bin.gz", import.meta.url));
                if (!response.ok)
                    throw Error("HTTP " + response.status);
                const compressed = new Uint8Array(await response.arrayBuffer());
                const unpacked = compressed[0] === 0x1f && compressed[1] === 0x8b ? new Uint8Array(await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()) : compressed;
                return decodeTerrainBake(unpacked);
            }
            catch (e) {
                console.warn("Terrain cache unavailable for " + id + "; using procedural generation.", e);
                return undefined;
            }
        })();
        cache.set(id, request);
    }
    return request;
}
//# sourceMappingURL=terrain-bake.js.map