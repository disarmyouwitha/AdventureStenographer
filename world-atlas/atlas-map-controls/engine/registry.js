import { toParent, fromParent } from "./coordinates.js";
export class WorldRegistry {
    nodes;
    portals;
    constructor(locations, portals) {
        this.nodes = new Map(locations.map((n) => [n.id, n]));
        this.portals = new Map(portals.map((p) => [p.id, p]));
        if (this.nodes.size !== locations.length ||
            this.portals.size !== portals.length)
            throw Error("Duplicate IDs");
        for (const n of locations) {
            if (n.parentId && !this.nodes.has(n.parentId))
                throw Error("Missing parent: " + n.id);
            if (n.frame &&
                (!Number.isFinite(n.frame.metersPerUnit) ||
                    n.frame.metersPerUnit <= 0 ||
                    !Number.isFinite(n.frame.yaw) ||
                    n.frame.origin.some((x) => !Number.isFinite(x))))
                throw Error("Invalid frame: " + n.id);
            this.breadcrumbs(n.id);
            if (n.kind === "scene") {
                if (new Set(n.levels.map((l) => l.id)).size !== n.levels.length ||
                    !n.levels.every((l) => Number.isFinite(l.elevation)) ||
                    !n.levels.some((l) => l.id === n.defaultLevel))
                    throw Error("Invalid levels: " + n.id);
            }
            if (n.kind === "area") {
                const scene = this.scene(n.sceneId);
                if (!scene.levels.some((l) => l.id === n.levelId) ||
                    !this.breadcrumbs(n.id).some((x) => x.id === scene.id))
                    throw Error("Invalid area: " + n.id);
            }
        }
        for (const p of portals) {
            const a = this.scene(p.from.sceneId);
            if (!a.levels.some((l) => l.id === p.from.levelId))
                throw Error("Invalid portal source " + p.id);
            const n = this.get(p.to.locationId);
            if (n.kind === "catalog")
                throw Error("Portal cannot target catalog");
            const dest = n.kind === "area" ? this.scene(n.sceneId) : n;
            if (p.to.levelId && !dest.levels.some((l) => l.id === p.to.levelId))
                throw Error("Invalid portal destination " + p.id);
        }
    }
    get(id) {
        const n = this.nodes.get(id);
        if (!n)
            throw Error("Unknown location " + id);
        return n;
    }
    scene(id) {
        const n = this.get(id);
        if (n.kind !== "scene")
            throw Error("Not a scene " + id);
        return n;
    }
    children(id) {
        return [...this.nodes.values()].filter((n) => n.parentId === id);
    }
    breadcrumbs(id) {
        const result = [];
        const seen = new Set();
        let current = id;
        while (current) {
            if (seen.has(current))
                throw Error("Containment cycle: " + current);
            seen.add(current);
            const n = this.get(current);
            result.unshift(n);
            current = n.parentId;
        }
        return result;
    }
    areas(sceneId) {
        return [...this.nodes.values()].filter((n) => n.kind === "area" && n.sceneId === sceneId);
    }
    portalsFrom(sceneId, levelId) {
        return [...this.portals.values()].filter((p) => p.from.sceneId === sceneId && (!levelId || p.from.levelId === levelId));
    }
    // Missing frame means unknown geographic registration, not a zero transform.
    toAncestor(point, from, ancestor) {
        let p = point, id = from;
        while (id !== ancestor) {
            const n = this.get(id);
            if (!n.parentId || !n.frame)
                return undefined;
            p = toParent(p, n.frame);
            id = n.parentId;
        }
        return p;
    }
    fromAncestor(point, to, ancestor) {
        let id = to;
        const frames = [];
        while (id !== ancestor) {
            const n = this.get(id);
            if (!n.parentId || !n.frame)
                return undefined;
            frames.unshift(n.frame);
            id = n.parentId;
        }
        return frames.reduce((p, f) => fromParent(p, f), point);
    }
}
//# sourceMappingURL=registry.js.map