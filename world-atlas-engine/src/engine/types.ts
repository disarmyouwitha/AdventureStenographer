import type { Group, PerspectiveCamera, ColorRepresentation } from "three";
import type { PoliticalLayer } from "./political-math.js";
export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
export type Frame = { origin: Vec3; yaw: number; metersPerUnit: number };
export type SiteKind = "catalog" | "scene" | "area";
export type LevelDefinition = {
  id: string;
  name: string;
  elevation: number;
  kind: "surface" | "above" | "underground";
  description?: string;
};
export type CameraView = { position: Vec3; target: Vec3 };
export type TourDefinition = {
  points: Vec3[];
  targets: Vec3[];
  captions: string[];
  seconds: number;
};
export interface LocationBase {
  id: string;
  name: string;
  description: string;
  parentId?: string;
  frame?: Frame;
  entityId?: string;
  canonical: "reference" | "interpretation" | "demo";
}
export interface CatalogLocation extends LocationBase {
  kind: "catalog";
}
export type MapReference = {
  src: string;
  kind: "drawing" | "illustration" | "regional-drawing" | "faction-drawing" | "faction-illustration";
  // Pins are authored against this exact source image, not an alternate drawing.
  pins?: boolean;
};
export interface SceneLocation extends LocationBase {
  kind: "scene";
  sceneKey: string;
  levels: LevelDefinition[];
  defaultLevel: string;
  defaultVisibility?: VisibilityMode;
  home: CameraView;
  overhead: CameraView;
  tour?: TourDefinition;
  referenceMaps?: readonly MapReference[];
  politicalLayer?: PoliticalLayer;
  politicalLabelAnchors?: Record<string, Vec3>;
  underground?: boolean;
  minCameraHeight?: number;
  maxDistance?: number;
}
export interface AreaLocation extends LocationBase {
  kind: "area";
  sceneId: string;
  levelId: string;
  anchor: Vec3;
  focus: CameraView;
  direction?: string;
  mapAnchor?: Vec2;
}
export type Location = CatalogLocation | SceneLocation | AreaLocation;
export interface Portal {
  id: string;
  name: string;
  from: { sceneId: string; levelId: string; anchor: Vec3; mapAnchor?: Vec2 };
  to: { locationId: string; levelId?: string; view?: CameraView };
  kind: "stairs" | "ladder" | "door" | "waterway" | "transition";
  listInLocations?: boolean;
  markerAreaId?: string;
}
export interface SceneBuildContext {
  highRes?: boolean;
  root: Group;
  levelGroups: Map<string, Group>;
  roofs: Group;
  camera: PerspectiveCamera;
  fogColor: ColorRepresentation;
  addTick: (tick: (time: number) => void) => void;
}
export type SceneBuilder = (ctx: SceneBuildContext) => void;
export type VisibilityMode = "isolated" | "stacked" | "exploded";
