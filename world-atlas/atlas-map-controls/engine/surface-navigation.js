import { composeReliefPlacement, placeReliefPoint, unplaceReliefPoint } from "./terrain-math.js";
export class SurfaceNavigation {
    frames = new Map();
    constructor(roots) {
        for (const root of roots) {
            const visit = (placement, parentId, depth = 0) => {
                const id = placement.source.id;
                if (this.frames.has(id))
                    throw new Error("Duplicate surface registration: " + id);
                this.frames.set(id, { rootId: root.id, parentId, depth, placement });
                for (const child of placement.source.children ?? [])
                    visit(composeReliefPlacement(placement, child), id, depth + 1);
            };
            visit({ source: root, origin: [0, 0], scale: 1 });
        }
    }
    root(id) { return this.frames.get(id)?.rootId; }
    point(id, point) {
        const f = this.frames.get(id);
        return f ? placeReliefPoint(f.placement, point) : point;
    }
    view(id, view) {
        return { position: this.point(id, view.position), target: this.point(id, view.target) };
    }
    scene(def) {
        return { ...def, home: this.view(def.id, def.home), overhead: this.view(def.id, def.overhead), tour: def.tour && {
                ...def.tour, points: def.tour.points.map(p => this.point(def.id, p)), targets: def.tour.targets.map(p => this.point(def.id, p)),
            } };
    }
    /** Choose a local reference pane without changing the loaded mesh or camera.
     * Hysteresis prevents scope flicker near the zoom thresholds. */
    scope(rootId, target, distance, currentId) {
        let best = this.frames.get(rootId);
        for (const [id, f] of this.frames) {
            if (f.rootId !== rootId || f.depth <= best.depth)
                continue;
            const [x, , z] = unplaceReliefPoint(f.placement, target);
            const [w, d] = f.placement.source.size;
            const retain = id === currentId || this.isAncestor(id, currentId);
            const bound = retain ? 0.62 : 0.51;
            const limit = Math.max(w, d) * f.placement.scale * (retain ? 1.85 : 1.46);
            if (Math.abs(x) < w * bound && Math.abs(z) < d * bound && distance < limit)
                best = f;
        }
        return best.placement.source.id;
    }
    isAncestor(parent, child) {
        let id = child;
        while (id) {
            if (id === parent)
                return true;
            id = this.frames.get(id)?.parentId;
        }
        return false;
    }
}
//# sourceMappingURL=surface-navigation.js.map