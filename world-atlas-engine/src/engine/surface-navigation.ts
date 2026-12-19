import type { CameraView, SceneLocation, Vec3 } from "./types.js";
import { composeReliefPlacement, placeReliefPoint, unplaceReliefPoint, type ReliefPlacement, type ReliefSpec } from "./terrain-math.js";

/** Visual registrations are intentionally separate from surveyed world frames. */
export type SurfaceFrame = { rootId: string; parentId?: string; placement: ReliefPlacement; depth: number };
export class SurfaceNavigation {
  readonly frames = new Map<string, SurfaceFrame>();
  constructor(roots: ReliefSpec[]) {
    for (const root of roots) {
      const visit = (placement: ReliefPlacement, parentId?: string, depth = 0) => {
        const id = placement.source.id;
        if (this.frames.has(id)) throw new Error("Duplicate surface registration: " + id);
        this.frames.set(id, { rootId: root.id, parentId, depth, placement });
        for (const child of placement.source.children ?? []) visit(composeReliefPlacement(placement, child), id, depth + 1);
      };
      visit({ source: root, origin: [0, 0], scale: 1 });
    }
  }
  root(id: string) { return this.frames.get(id)?.rootId; }
  point(id: string, point: Vec3): Vec3 {
    const f = this.frames.get(id);
    return f ? placeReliefPoint(f.placement, point) : point;
  }
  view(id: string, view: CameraView): CameraView {
    return { position: this.point(id, view.position), target: this.point(id, view.target) };
  }
  scene(def: SceneLocation): SceneLocation {
    return { ...def, home: this.view(def.id, def.home), overhead: this.view(def.id, def.overhead), tour: def.tour && {
      ...def.tour, points: def.tour.points.map(p => this.point(def.id, p)), targets: def.tour.targets.map(p => this.point(def.id, p)),
    } };
  }
  /** Choose a local reference pane without changing the loaded mesh or camera.
   * Hysteresis prevents scope flicker near the zoom thresholds. */
  scope(rootId: string, target: Vec3, distance: number, currentId: string): string {
    let best = this.frames.get(rootId)!;
    for (const [id, f] of this.frames) {
      if (f.rootId !== rootId || f.depth <= best.depth) continue;
      const [x, , z] = unplaceReliefPoint(f.placement, target);
      const [w, d] = f.placement.source.size;
      const retain = id === currentId || this.isAncestor(id, currentId);
      const bound = retain ? 0.62 : 0.51;
      const limit = Math.max(w, d) * f.placement.scale * (retain ? 1.85 : 1.46);
      if (Math.abs(x) < w * bound && Math.abs(z) < d * bound && distance < limit) best = f;
    }
    return best.placement.source.id;
  }
  private isAncestor(parent: string, child: string): boolean {
    let id: string | undefined = child;
    while (id) { if (id === parent) return true; id = this.frames.get(id)?.parentId; }
    return false;
  }
}
