import type {
  LevelDefinition,
  VisibilityMode,
  CameraView,
  Vec3,
} from "./types.js";
export function layoutLevels(
  levels: LevelDefinition[],
  selected: string,
  visibility: VisibilityMode,
) {
  const sorted = [...levels].sort((a, b) => a.elevation - b.elevation),
    active = sorted.findIndex((l) => l.id === selected);
  if (active < 0) throw Error("Unknown level " + selected);
  return sorted.map((l, i) => ({
    id: l.id,
    visible: visibility !== "isolated" || l.id === selected,
    y: l.elevation + (visibility === "exploded" ? (i - active) * 7 : 0),
  }));
}
/** Fit a wider survey camera to a spread of vertically separated floor groups. */
export function fitLevels(
  view: CameraView,
  positions: number[],
  selectedElevation: number,
): CameraView {
  if (positions.length < 2) return view;
  const lo = Math.min(...positions),
    hi = Math.max(...positions),
    center = (hi + lo) / 2 - selectedElevation,
    spread = hi - lo;
  const factor = 1 + Math.min(1.4, spread / 36);
  const target: Vec3 = [
    view.target[0],
    view.target[1] + center,
    view.target[2],
  ];
  return {
    target,
    position: [
      target[0] + (view.position[0] - view.target[0]) * factor,
      target[1] + (view.position[1] - view.target[1]) * factor,
      target[2] + (view.position[2] - view.target[2]) * factor,
    ],
  };
}
