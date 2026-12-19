import type {
  Location,
  Portal,
  SceneLocation,
  AreaLocation,
  Vec3,
} from "./types.js";
import { toParent, fromParent } from "./coordinates.js";
export class WorldRegistry {
  readonly nodes: Map<string, Location>;
  readonly portals: Map<string, Portal>;
  constructor(locations: Location[], portals: Portal[]) {
    this.nodes = new Map(locations.map((n) => [n.id, n]));
    this.portals = new Map(portals.map((p) => [p.id, p]));
    if (
      this.nodes.size !== locations.length ||
      this.portals.size !== portals.length
    )
      throw Error("Duplicate IDs");
    for (const n of locations) {
      if (n.parentId && !this.nodes.has(n.parentId))
        throw Error("Missing parent: " + n.id);
      if (
        n.frame &&
        (!Number.isFinite(n.frame.metersPerUnit) ||
          n.frame.metersPerUnit <= 0 ||
          !Number.isFinite(n.frame.yaw) ||
          n.frame.origin.some((x) => !Number.isFinite(x)))
      )
        throw Error("Invalid frame: " + n.id);
      this.breadcrumbs(n.id);
      if (n.kind === "scene") {
        if (
          new Set(n.levels.map((l) => l.id)).size !== n.levels.length ||
          !n.levels.every((l) => Number.isFinite(l.elevation)) ||
          !n.levels.some((l) => l.id === n.defaultLevel)
        )
          throw Error("Invalid levels: " + n.id);
      }
      if (n.kind === "area") {
        const scene = this.scene(n.sceneId);
        if (
          !scene.levels.some((l) => l.id === n.levelId) ||
          !this.breadcrumbs(n.id).some((x) => x.id === scene.id)
        )
          throw Error("Invalid area: " + n.id);
      }
    }
    for (const p of portals) {
      const a = this.scene(p.from.sceneId);
      if (!a.levels.some((l) => l.id === p.from.levelId))
        throw Error("Invalid portal source " + p.id);
      const n = this.get(p.to.locationId);
      if (n.kind === "catalog") throw Error("Portal cannot target catalog");
      const dest = n.kind === "area" ? this.scene(n.sceneId) : n;
      if (p.to.levelId && !dest.levels.some((l) => l.id === p.to.levelId))
        throw Error("Invalid portal destination " + p.id);
    }
  }
  get(id: string): Location {
    const n = this.nodes.get(id);
    if (!n) throw Error("Unknown location " + id);
    return n;
  }
  scene(id: string): SceneLocation {
    const n = this.get(id);
    if (n.kind !== "scene") throw Error("Not a scene " + id);
    return n;
  }
  children(id: string): Location[] {
    return [...this.nodes.values()].filter((n) => n.parentId === id);
  }
  breadcrumbs(id: string): Location[] {
    const result: Location[] = [];
    const seen = new Set<string>();
    let current: string | undefined = id;
    while (current) {
      if (seen.has(current)) throw Error("Containment cycle: " + current);
      seen.add(current);
      const n = this.get(current);
      result.unshift(n);
      current = n.parentId;
    }
    return result;
  }
  areas(sceneId: string): AreaLocation[] {
    return [...this.nodes.values()].filter(
      (n): n is AreaLocation => n.kind === "area" && n.sceneId === sceneId,
    );
  }
  portalsFrom(sceneId: string, levelId?: string): Portal[] {
    return [...this.portals.values()].filter(
      (p) =>
        p.from.sceneId === sceneId && (!levelId || p.from.levelId === levelId),
    );
  }
  // Missing frame means unknown geographic registration, not a zero transform.
  toAncestor(point: Vec3, from: string, ancestor: string): Vec3 | undefined {
    let p = point,
      id = from;
    while (id !== ancestor) {
      const n = this.get(id);
      if (!n.parentId || !n.frame) return undefined;
      p = toParent(p, n.frame);
      id = n.parentId;
    }
    return p;
  }
  fromAncestor(point: Vec3, to: string, ancestor: string): Vec3 | undefined {
    let id = to;
    const frames = [];
    while (id !== ancestor) {
      const n = this.get(id);
      if (!n.parentId || !n.frame) return undefined;
      frames.unshift(n.frame);
      id = n.parentId;
    }
    return frames.reduce((p, f) => fromParent(p, f), point);
  }
}
