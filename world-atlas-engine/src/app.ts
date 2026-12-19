import * as THREE from "three";
import { CameraController } from "./engine/camera-controller.js";
import { SceneManager, v } from "./engine/scene-manager.js";
import { RenderQuality } from "./engine/render-quality.js";
import { releaseHighResTerrainBakes } from "./engine/terrain-bake.js";
import type {
  AreaLocation,
  Location,
  Portal,
  SceneLocation,
  Vec3,
  VisibilityMode,
  CameraView,
  MapReference,
} from "./engine/types.js";
import { registry } from "./world/manifest.js";
import { builderLoaders } from "./world/builders.js";
import { surfaceAtlas } from "./world/surface-atlas.js";
import { sample } from "./engine/terrain-math.js";
const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const stage = $("stage"),
  dialog = $<HTMLDialogElement>("mapDialog"),
  atlasDialog = $<HTMLDialogElement>("atlasDialog"),
  floorSelect = $<HTMLSelectElement>("floorSelect"),
  visibilitySelect = $<HTMLSelectElement>("visibilitySelect");
let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
} catch (e) {
  $("loading").textContent =
    "WebGL 2 is unavailable. Enable hardware acceleration or try another browser.";
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.4;
stage.prepend(renderer.domElement);
stage.setAttribute("aria-label", "Interactive three-dimensional World Atlas");
type Route = {
  id: string;
  level?: string;
  visibility?: VisibilityMode;
  roof?: boolean;
  factions?: boolean;
};
const DEFAULT_LOCATION_ID = "world";
let route: Route = { id: DEFAULT_LOCATION_ID },
  activeLocation: Location = registry.get(DEFAULT_LOCATION_ID),
  selected: AreaLocation | undefined,
  labelsOn = true,
  seq = 0,
  ready = false;
type Marker = {
  el: HTMLElement;
  political?: boolean;
  anchor: Vec3;
  level: string;
  area?: AreaLocation;
};
let markers: Marker[] = [];
let manualRevision = 0, scopeCheckAt = 0, preparingTransition = false;
function focusedScene(): SceneLocation | undefined {
  return activeLocation.kind === "area" ? registry.scene(activeLocation.sceneId) : activeLocation.kind === "scene" ? activeLocation : undefined;
}
function rootScene(def: SceneLocation): SceneLocation {
  const root = surfaceAtlas.root(def.id);
  return root ? registry.scene(root) : def;
}
function focusView(def: SceneLocation, view: CameraView): CameraView {
  const transformed = surfaceAtlas.view(def.id, view);
  if (def.id !== "world" || innerWidth >= innerHeight) return transformed;
  return scaleView(transformed, innerHeight / innerWidth);
}
function surfacePoint(def: SceneLocation, point: Vec3): Vec3 {
  return surfaceAtlas.point(def.id, point);
}
function scaleView(view: CameraView, factor: number): CameraView {
  const [x, y, z] = view.target;
  return { target: view.target, position: [
    x + (view.position[0] - x) * factor,
    y + (view.position[1] - y) * factor,
    z + (view.position[2] - z) * factor,
  ] };
}
function windmillExteriorView(city: SceneLocation): CameraView {
  const entrance = registry.portalsFrom(city.id).find((p) => p.id === "mill-drilldown")!;
  const [x, y, z] = entrance.from.anchor;
  const { position, target } = scaleView(city.home, 0.26);
  return focusView(city, {
    position: [x + position[0] - target[0], y + position[1] - target[1], z + position[2] - target[2]],
    target: entrance.from.anchor,
  });
}
const cameraController = new CameraController(
  renderer.domElement,
  updateControls,
  () =>
    ready &&
    activeLocation.kind !== "catalog" &&
    !dialog.open &&
    !atlasDialog.open,
);
const manager = new SceneManager(
  cameraController.camera,
  renderer,
  builderLoaders,
);
const quality = new RenderQuality(renderer, manager.scene, cameraController.camera,
  enabled => manager.setHighResolution(enabled));
const qualityToggle = $<HTMLButtonElement>("highRes");
qualityToggle.onclick = async () => {
  const enabled = !quality.enabled;
  const token = seq;
  const definition = manager.active?.sceneKey === "world-preview" ? registry.scene("world") : manager.active;
  qualityToggle.disabled = true;
  qualityToggle.textContent = enabled ? "Preparing HighRes…" : "Returning to standard…";
  let outgoing: HTMLCanvasElement | undefined;
  try {
    if (definition) await manager.prepare(definition, enabled);
    if (token !== seq) return;
    await quality.setEnabled(enabled);
    if (token !== seq) {
      await quality.setEnabled(!enabled);
      return;
    }
    if (definition) outgoing = captureScene();
    if (!(await manager.changeGeometryQuality(enabled, definition))) {
      outgoing?.remove();
      await quality.setEnabled(manager.geometryHighRes);
      return;
    }
    if (focusedScene()) refreshSceneUI(focusedScene()!);
    if (outgoing) revealScene(outgoing);
    $("detail-loading").hidden = true;
    if (focusedScene()) warmConnectedScene(focusedScene()!);
  } catch (error) {
    console.error("Could not switch Atlas detail", error);
    outgoing?.remove();
    await quality.setEnabled(manager.geometryHighRes);
  } finally {
    if (!manager.geometryHighRes) {
      manager.releaseHighRes();
      releaseHighResTerrainBakes();
    }
    qualityToggle.setAttribute("aria-pressed", String(manager.geometryHighRes));
    qualityToggle.textContent = "HighRes graphics";
    qualityToggle.disabled = false;
  }
};

/** Blend the outgoing frame over the newly activated scene's moving camera. */
function captureScene() {
  $("scene-transition")?.remove();
  quality.draw();
  const image = document.createElement("canvas");
  image.id = "scene-transition";
  image.width = renderer.domElement.width;
  image.height = renderer.domElement.height;
  image.getContext("2d")?.drawImage(renderer.domElement, 0, 0);
  stage.append(image);
  return image;
}
function revealScene(image: HTMLCanvasElement) {
  quality.draw();
  const fade = image.animate([{opacity: 1}, {opacity: 0}], {
    duration: 420, easing: "ease-in-out", fill: "forwards",
  });
  fade.onfinish = () => image.remove();
}

// Prepare relevant interiors only after the currently visible scene has rendered.
// Direct links to an interior also warm the world for its eventual exit.
function warmConnectedScene(def: SceneLocation) {
  const target = def.id === "kiltera" ? registry.scene("kiltera-mill")
    : def.id === "anuta-island" ? registry.scene("hotochito")
    : def.id === "kiltera-mill" || def.id === "hotochito" ? registry.scene("world")
    : undefined;
  if (!target || manager.hasPrepared(target)) return;
  const token = seq;
  const warm = () => {
    if (token !== seq || preparingTransition || manager.hasPrepared(target)) return;
    void manager.prepare(target).catch(error => console.warn("Unable to warm " + target.id, error));
  };
  if ("requestIdleCallback" in window) window.requestIdleCallback(warm, {timeout: 1000});
  else setTimeout(warm, 250);
}
function updateControls() {
  const mode = cameraController?.mode ?? "explore";
  for (const id of ["explore", "fly", "top"]) {
    $(id).classList.toggle("active", mode === id);
    $(id).setAttribute("aria-pressed", String(mode === id));
  }
  $("modeText").textContent =
    activeLocation.kind === "catalog"
      ? "Location directory"
      : mode === "explore"
        ? "Free exploration"
        : mode === "top"
          ? "Overhead survey"
          : cameraController.tourRunning
            ? "Cinematic tour"
            : "Tour paused";
  $("tourProgress").classList.toggle("visible", mode === "fly");
  $("fly").querySelector("span")!.textContent =
    mode === "fly"
      ? cameraController.tourRunning
        ? "Pause tour"
        : "Resume tour"
      : "Fly-through";
}
function readRoute(): Route {
  const p = new URLSearchParams(location.hash.slice(1));
  const id = p.get("loc") || DEFAULT_LOCATION_ID;
  const vis = p.get("view");
  return {
    id: registry.nodes.has(id) ? id : DEFAULT_LOCATION_ID,
    level: p.get("level") ?? undefined,
    visibility: vis === "stacked" || vis === "exploded" || vis === "isolated"
      ? vis : p.has("level") ? "isolated" : undefined,
    roof: p.get("roof") === "1",
    factions: p.get("factions") === "1",
  };
}
function writeRoute(next: Route, replace = false) {
  const p = new URLSearchParams({ loc: next.id });
  if (next.level) p.set("level", next.level);
  if (next.visibility && next.visibility !== "isolated")
    p.set("view", next.visibility);
  if (next.roof) p.set("roof", "1");
  if (next.factions) p.set("factions", "1");
  const url = "#" + p.toString();
  if (location.hash !== url)
    history[replace ? "replaceState" : "pushState"]({}, "", url);
}
function navigate(next: Route, view?: CameraView) {
  const dest = registry.get(next.id);
  const scene = dest.kind === "area" ? registry.scene(dest.sceneId) : dest;
  if (
    scene.kind === "scene" &&
    rootScene(scene).id === manager.active?.id &&
    next.factions === undefined
  )
    next.factions = route.factions;
  writeRoute(next);
  void open(next, view);
}
function clearMarkers() {
  for (const m of markers) m.el.remove();
  markers = [];
}
function marker(
  name: string,
  anchor: Vec3,
  level: string,
  click: () => void,
  area?: AreaLocation,
  source?: SceneLocation,
) {
  const el = document.createElement("button");
  el.className = "label" + (area ? "" : " portal");
  el.textContent = name;
  el.title = area ? "Focus " + name : source && surfaceAtlas.root(source.id) ? "Go to " + name : "Traverse " + name;
  el.onclick = click;
  stage.append(el);
  markers.push({ el, anchor: source ? surfacePoint(source, anchor) : anchor, level, area });
}
function createLocationButton(
  text: string,
  click: () => void,
  direction?: string,
  active = false,
) {
  const b = document.createElement("button");
  b.className = "loc" + (active ? " active" : "");
  const dot = document.createElement("span");
  dot.className = "dot";
  b.append(dot, document.createTextNode(text));
  if (direction) {
    const small = document.createElement("small");
    small.textContent = direction;
    b.append(small);
  }
  b.onclick = click;
  return b;
}
function traverse(p: Portal) {
  navigate({ id: p.to.locationId, level: p.to.levelId }, p.to.view);
}
function crumbs(loc: Location) {
  const el = $("crumbs");
  el.replaceChildren();
  const chain = registry.breadcrumbs(loc.id);
  const level = loc.kind === "scene" && loc.defaultVisibility === "exploded" &&
    route.visibility === "isolated" && loc.id === route.id
    ? loc.levels.find((entry) => entry.id === route.level)
    : undefined;
  chain.forEach((n, i) => {
    if (i) {
      const div = document.createElement("span");
      div.textContent = "/";
      el.append(div);
    }
    if (i === chain.length - 1 && !level) {
      const span = document.createElement("span");
      span.className = "current";
      span.setAttribute("aria-current", "page");
      span.textContent = n.name;
      el.append(span);
    } else {
      const b = document.createElement("button");
      b.textContent = n.name;
      b.onclick = () => navigate({ id: n.id });
      el.append(b);
    }
  });
  if (level) {
    const separator = document.createElement("span");
    separator.textContent = "/";
    const current = document.createElement("span");
    current.className = "current";
    current.setAttribute("aria-current", "page");
    current.textContent = level.name;
    el.append(separator, current);
  }
}
window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.repeat || event.defaultPrevented ||
    !ready || dialog.open || atlasDialog.open) return;
  const parent = $("crumbs").querySelector<HTMLButtonElement>("button:last-of-type");
  if (parent) {
    event.preventDefault();
    parent.click();
  }
});
function renderCatalog(loc: Location) {
  clearMarkers();
  manager.clear();
  cameraController.cancel();
  $("catalog").hidden = false;
  $("catalogTitle").textContent = loc.name;
  $("catalogType").textContent =
    loc.canonical === "demo"
      ? "Technical demonstration · not canon"
      : "World Atlas";
  $("sceneTitle").textContent = loc.name;
  document.title = loc.id === "world" ? "World Atlas" : "World Atlas · " + loc.name;
  $("sceneSubtitle").textContent = "Location directory";
  $("referencePanel").hidden = true;
  $("factionPanel").hidden = true;
  $("locationPanel").hidden = true;
  $("levelPanel").hidden = true;
  $("portalPanel").hidden = true;
  document.querySelector<HTMLElement>(".toolbar")!.hidden = true;
  document.querySelector<HTMLElement>(".compass")!.hidden = true;
  document.querySelector<HTMLElement>(".hint")!.hidden = true;
  $("labLink").textContent =
    loc.id === "atlas-lab" ? "Return to Hotochito" : "Engine laboratory";
  $("catalogChildren").replaceChildren();
  for (const n of registry.children(loc.id)) {
    const b = document.createElement("button");
    b.className = "catalog-card";
    const title = document.createElement("strong");
    title.textContent = n.name;
    b.append(title);
    b.onclick = () => navigate({ id: n.id });
    $("catalogChildren").append(b);
  }
  updateControls();
}
function refreshSceneUI(def: SceneLocation) {
  $("catalog").hidden = true;
  $("locationPanel").hidden = false;
  $("levelPanel").hidden = !!surfaceAtlas.root(def.id);
  document.querySelector<HTMLElement>(".toolbar")!.hidden = false;
  document.querySelector<HTMLElement>(".compass")!.hidden = false;
  document.querySelector<HTMLElement>(".hint")!.hidden = false;
  document.title = "World Atlas · " + def.name;
  $("sceneTitle").textContent =
    def.id === "hotochito" ? "Dry Docks of Hotochito" : def.name;
  $("sceneSubtitle").textContent =
    def.id === "world" ? "Anuta lies far southwest of Tanarius · approximate placement"
      : surfaceAtlas.root(def.id) ? "Continuous surface atlas · illustrative geography" : def.canonical === "demo"
      ? "Engine laboratory · non-canonical"
      : def.underground
        ? "Beneath the mountain"
        : def.canonical === "interpretation"
          ? "Map-based reconstruction · illustrative terrain / architecture"
          : "World Atlas";
  $("labLink").textContent =
    def.canonical === "demo" ? "Return to Hotochito" : "Engine laboratory";
  $("referencePanel").hidden = !def.referenceMaps?.length;
  $("mapThumb").setAttribute(
    "aria-label",
    "Open reference map for " + def.name,
  );
  $("mapOpen").setAttribute("aria-label", "Open reference map for " + def.name);
  const primaryMap = def.referenceMaps?.[0];
  if (primaryMap) {
    $("mapThumb").querySelector("img")!.src = primaryMap.src;
    $("mapThumb").querySelector("img")!.alt = def.name + " reference map";
  }
  $("fly").hidden = !def.tour;
  floorSelect.replaceChildren(
    ...def.levels
      .slice()
      .sort((a, b) => b.elevation - a.elevation)
      .map((l) => {
        const opt = document.createElement("option");
        opt.value = l.id;
        opt.textContent =
          l.name +
          (def.levels.length > 1
            ? " (" + (l.elevation > 0 ? "+" : "") + l.elevation + " m)"
            : "");
        return opt;
      }),
  );
  floorSelect.value = manager.currentLevel;
  const level = def.levels.find((l) => l.id === manager.currentLevel)!;
  $("levelKind").textContent = level.kind;
  $("floorOptions").hidden = def.levels.length < 2 && !manager.hasRoof;
  visibilitySelect.value = manager.visibility;
  $("roofToggle").hidden = !manager.hasRoof;
  $("roofToggle").setAttribute("aria-pressed", String(manager.roofVisible));
  $("roofToggle").textContent = manager.roofVisible ? "Hide roof" : "Show roof";
  ($("roofToggle") as HTMLButtonElement).disabled =
    manager.visibility !== "stacked" && def.levels.length > 1;
  $("locations").replaceChildren();
  $("portals").replaceChildren();
  clearMarkers();
  const portals = registry.portalsFrom(def.id);
  const showPortalMarker = (portal: Portal) =>
    (!portal.markerAreaId || portal.markerAreaId === selected?.id) &&
    (def.id !== "kiltera-mill" || portal.kind !== "stairs");
  for (const area of registry
    .areas(def.id)
    .filter((n) => manager.levelVisible(n.levelId))) {
    const focus = () =>
      navigate({ id: area.id, level: area.levelId, visibility: "isolated" });
    $("locations").append(
      createLocationButton(
        area.name,
        focus,
        area.direction,
        selected?.id === area.id,
      ),
    );
    const colocated = portals.some(
      (p) =>
        showPortalMarker(p) && p.from.mapAnchor && area.mapAnchor &&
        Math.hypot(
          p.from.mapAnchor[0] - area.mapAnchor[0],
          p.from.mapAnchor[1] - area.mapAnchor[1],
        ) < 0.015,
    );
    if (!colocated) marker(area.name, area.anchor, area.levelId, focus, area, def);
  }
  for (const portal of portals.filter((p) => manager.levelVisible(p.from.levelId))) {
    const fn = () => traverse(portal);
    const b = createLocationButton(portal.name, fn);
    if (!portal.listInLocations) b.classList.add("portaltext");
    $(portal.listInLocations ? "locations" : "portals").append(b);
    if (showPortalMarker(portal))
      marker(portal.name, portal.from.anchor, portal.from.levelId, fn, undefined, def);
  }
  // Unregistered child scenes still appear in the directory; portals alone carry map coordinates.
  const linked = new Set(
    portals.map((p) => p.to.locationId),
  );
  for (const child of registry
    .children(def.id)
    .filter((n) => n.kind === "scene" && !linked.has(n.id))) {
    $("portals").append(
      createLocationButton(child.name, () => navigate({ id: child.id })),
    );
  }
  $("portalPanel").hidden = !$("portals").childElementCount;
  $("locationPanel").hidden = !$("locations").childElementCount;
  refreshPoliticalLayer(def);
  updateControls();
}
function refreshPoliticalLayer(def: SceneLocation) {
  const root = rootScene(def);
  const layer = root.politicalLayer;
  $("factionPanel").hidden = !layer;
  const on = !!layer && !!route.factions;
  $("factions").setAttribute("aria-pressed", String(on));
  $("factionLegend").hidden = !on;
  $("factionLegend").replaceChildren();
  markers = markers.filter((m) => {
    if (m.political) {
      m.el.remove();
      return false;
    }
    return true;
  });
  if (!layer) return;
  manager.setLayer(layer.id, on);
  if (!on) return;
  for (const region of layer.regions) {
    const row = document.createElement("div");
    row.className = "faction-key";
    const swatch = document.createElement("span");
    swatch.className = "faction-swatch";
    swatch.style.background = region.color;
    row.append(swatch, document.createTextNode(region.name));
    $("factionLegend").append(row);
    const anchor = (def.id === "world" || def.id === "tanarius") ? root.politicalLabelAnchors?.[region.id] : undefined;
    if (anchor) {
      const el = document.createElement("span");
      el.className = "faction-label";
      el.textContent = region.name;
      stage.append(el);
      markers.push({ el, anchor, level: def.defaultLevel, political: true });
    }
  }
  const note = document.createElement("div");
  note.className = "faction-caption";
  note.textContent =
    "Approximate borders traced from the GM’s faction map. Regional map placements still need GM confirmation.";
  $("factionLegend").append(note);
}
$("factions").onclick = () => {
  if (!ready || !manager.active?.politicalLayer) return;
  route.factions = !route.factions;
  writeRoute(route);
  refreshPoliticalLayer(focusedScene() ?? manager.active);
};
async function open(next: Route, portalView?: CameraView) {
  const previousId = route.id,
    previousVisibility = route.visibility;
  const token = ++seq;
  const loc = registry.get(next.id);
  const def = loc.kind === "area" ? registry.scene(loc.sceneId) : loc;
  const from = ready ? focusedScene() : undefined;
  const enteringWindmill = from?.id === "kiltera" && def.id === "kiltera-mill";
  const leavingWindmill = from?.id === "kiltera-mill" && def.id === "kiltera";
  const enteringDrydocks = from?.id === "anuta-island" && def.id === "hotochito";
  const surfacingAtHotochito = from?.id === "hotochito" && loc.id === "mount-hotochito";
  preparingTransition = false;
  $("detail-loading").hidden = true;
  $("detail-loading").textContent = " · Loading terrain detail…";
  if (loc.kind === "catalog") {
    activeLocation = loc;
    selected = undefined;
    route = next;
    crumbs(loc);
    renderCatalog(loc);
    ready = true;
    $("loading").classList.add("hidden");
    return;
  }
  if (def.kind !== "scene") return;
  const root = rootScene(def);
  const surface = !!surfaceAtlas.root(def.id);
  const same = manager.active?.id === root.id;
  const preview = def.id === "world" && !manager.active && !manager.hasPrepared(root);
  const initialScene = preview ? {...root, sceneKey: "world-preview"} : root;
  const crossing = !!from && !same;
  let outgoing: HTMLCanvasElement | undefined;
  manualRevision = cameraController.interactionRevision;
  if (!same && !crossing) {
    $("loading").textContent = "Loading " + root.name + "…";
    $("loading").classList.remove("hidden");
  }
  try {
    // Build detached geometry while the outgoing scene is still live. Cached
    // roots retain their geometry/materials and need no rebuild on return.
    preparingTransition = true;
    const prepared = manager.prepare(initialScene);
    if (from && (enteringWindmill || leavingWindmill || enteringDrydocks || surfacingAtHotochito)) {
      if (enteringWindmill)
        cameraController.animate(windmillExteriorView(from), 0, 0.85);
      else if (enteringDrydocks) {
        const mountain = registry.get("mount-hotochito");
        if (mountain.kind === "area")
          cameraController.animate(scaleView(focusView(from, mountain.focus), 0.45), 0, 0.85);
      } else {
        const factor = leavingWindmill ? 1.65 : 1.35;
        cameraController.animate(scaleView(manager.overview(from.home), factor), manager.elevation(), 0.75);
      }
      while (token === seq && cameraController.transitioning)
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    if (token !== seq) return;
    await prepared;
    if (token !== seq) return;
    if (crossing) outgoing = captureScene();
    ready = false;
    activeLocation = loc;
    selected = loc.kind === "area" ? loc : undefined;
    if (!(await manager.load(initialScene)) || token !== seq) return;
    const level = surface ? root.defaultLevel : selected?.levelId ??
      (def.levels.some((l) => l.id === next.level) ? next.level! : def.defaultLevel);
    const oldElevation = manager.elevation();
    manager.setLevel(level);
    manager.setVisibility(surface ? "isolated" : next.visibility ??
      (next.level ? "isolated" : def.defaultVisibility ?? "isolated"));
    manager.setRoof(!surface && !!next.roof);
    const elevation = manager.elevation();
    route = { id: loc.id, level, visibility: manager.visibility, roof: manager.roofVisible,
      factions: !!root.politicalLayer && !!next.factions };
    if (surface) {
      const viewDef = {...surfaceAtlas.scene(def), home: focusView(def, def.home)};
      const destination = focusView(def, portalView ?? selected?.focus ?? def.home);
      cameraController.setScene(viewDef, 0, { preservePose: same || leavingWindmill, surfaceRoot: root });
      if (leavingWindmill) {
        cameraController.jump(windmillExteriorView(def), 0);
        cameraController.animate(destination, 0, 1.35);
      } else if (surfacingAtHotochito) {
        cameraController.jump(scaleView(destination, 0.6), 0);
        cameraController.animate(destination, 0, 1.35);
      } else if (same) cameraController.animate(destination, 0, 1.65);
      else cameraController.jump(destination, 0);
    } else {
      if (!same) {
        cameraController.setScene(def, elevation);
        if (enteringWindmill || enteringDrydocks) {
          const destination = manager.overview(def.home);
          cameraController.jump(scaleView(destination, enteringWindmill ? 1.65 : 1.35), elevation);
          cameraController.animate(destination, elevation, 1);
        } else if (selected) cameraController.jump(selected.focus, elevation);
        else if (manager.visibility !== "isolated") cameraController.jump(manager.overview(def.home), elevation);
      } else {
        cameraController.cancel();
        cameraController.setElevation(elevation, def.defaultVisibility === "exploded");
        if (selected) cameraController.animate(selected.focus, elevation);
        else if (oldElevation !== elevation || next.id !== previousId || previousVisibility !== manager.visibility)
          cameraController.animate(manager.overview(def.home), elevation);
      }
      if (portalView) cameraController.jump(portalView, elevation);
    }
    crumbs(loc);
    refreshSceneUI(def);
    ready = true;
    writeRoute(route, true);
    $("loading").classList.add("hidden");
    if (outgoing) revealScene(outgoing);
    if (preview) {
      $("detail-loading").hidden = false;
      requestAnimationFrame(() => requestAnimationFrame(() => void fillWorldDetail(root, token)));
    } else warmConnectedScene(def);
  } catch (e) {
    outgoing?.remove();
    if (token !== seq) return;
    console.error(e);
    $("loading").textContent =
      "Could not load scene. Reload the page to try again.";
    $("loading").classList.remove("hidden");
  } finally {
    if (token === seq) preparingTransition = false;
  }
}
async function fillWorldDetail(root: SceneLocation, token: number) {
  if (token !== seq || manager.active?.sceneKey !== "world-preview") return;
  try {
    await manager.prepare(root);
    if (token !== seq || manager.active?.sceneKey !== "world-preview") return;
    const loaded = await manager.load(root);
    if (!loaded || token !== seq) return;
    if (focusedScene()) refreshSceneUI(focusedScene()!);
    $("detail-loading").hidden = true;
    if (focusedScene()) warmConnectedScene(focusedScene()!);
  } catch (error) {
    if (token !== seq) return;
    $("detail-loading").textContent = "Detailed terrain unavailable. Select a region to retry.";
    console.warn("Detailed world terrain could not be loaded.", error);
  }
}
$("explore").onclick = () => {
  cameraController.cancel();
  const def = focusedScene();
  if (selected && def) navigate({ id: def.id, level: manager.currentLevel, visibility: manager.visibility });
};
function overviewCurrent(mode: "top" | "explore") {
  const def = focusedScene();
  if (!def) return;
  selected = undefined;
  activeLocation = def;
  route.id = def.id;
  writeRoute(route);
  crumbs(def);
  refreshSceneUI(def);
  const view = mode === "top" ? def.overhead : def.home;
  const surface = !!surfaceAtlas.root(def.id);
  manualRevision = cameraController.interactionRevision;
  cameraController.animate(surface ? focusView(def, view) : manager.overview(view), surface ? 0 : manager.elevation(), 1.25, mode);
}
$("top").onclick = () => overviewCurrent("top");
$("reset").onclick = () => overviewCurrent("explore");
$("fly").onclick = () => {
  const def = focusedScene();
  if (!def) return;
  if (selected) {
    selected = undefined;
    activeLocation = def;
    route.id = def.id;
    writeRoute(route);
    crumbs(def);
    refreshSceneUI(def);
  }
  manualRevision = cameraController.interactionRevision;
  cameraController.toggleTour();
};
$("labels").classList.add("active");
$("labels").onclick = () => {
  labelsOn = !labelsOn;
  $("labels").classList.toggle("active", labelsOn);
  $("labels").setAttribute("aria-pressed", String(labelsOn));
};
$("fold").onclick = () => {
  $("locations").hidden = !$("locations").hidden;
  $("fold").textContent = $("locations").hidden ? "+" : "−";
};
const referenceLabels: Record<MapReference["kind"], string> = {
  drawing: "DM Drawing",
  illustration: "Illustrated Plan",
  "regional-drawing": "Regional DM Drawing",
  "faction-drawing": "DM Faction Drawing",
  "faction-illustration": "Illustrated Factions",
};
let selectedReference = 0;
function renderReference() {
  const def = focusedScene();
  const ref = def?.referenceMaps?.[selectedReference];
  if (!def || !ref) return;
  const img = dialog.querySelector("img")!;
  img.src = ref.src;
  img.alt = def.name + " · " + referenceLabels[ref.kind];
  $("mapTitle").textContent = def.name + " · reference";
  for (const [index, button] of Array.from($("mapReferenceOptions").children).entries()) {
    button.setAttribute("aria-pressed", String(index === selectedReference));
  }
  $("mapCanvas")
    .querySelectorAll(".mapPin")
    .forEach((e) => e.remove());
  let count = 0;
  function pin(
    p: readonly [number, number],
    title: string,
    fn: () => void,
    area = false,
  ) {
    const b = document.createElement("button");
    b.className = "mapPin" + (area ? " areaPin" : "");
    b.textContent = area ? "•" : "↗";
    b.style.left = p[0] * 100 + "%";
    b.style.top = p[1] * 100 + "%";
    b.title = title;
    b.dataset.label = title;
    b.setAttribute("aria-label", title);
    b.onclick = () => {
      dialog.close();
      fn();
    };
    $("mapCanvas").append(b);
    count++;
  }
  if (ref.pins) {
    for (const a of registry.areas(def.id))
      if (
        a.mapAnchor &&
        !registry
          .portalsFrom(def.id)
          .some(
            (p) =>
              p.from.mapAnchor &&
              Math.hypot(
                p.from.mapAnchor[0] - a.mapAnchor![0],
                p.from.mapAnchor[1] - a.mapAnchor![1],
              ) < 0.015,
          )
      )
        pin(
          a.mapAnchor,
          a.name,
          () => navigate({ id: a.id, level: a.levelId }),
          true,
        );
    for (const p of registry.portalsFrom(def.id))
      if (p.from.mapAnchor) pin(p.from.mapAnchor, p.name, () => traverse(p));
  }
  $("mapHelp").textContent = count
    ? "Gold pins focus landmarks; green arrows open linked locations."
    : ref.kind === "regional-drawing"
      ? "Central Plains regional map · no standalone Milltown DM plan available."
      : ref.kind === "illustration" || ref.kind === "faction-illustration"
        ? "Illustrated reference · artistic interpretation."
        : "Original DM drawing.";
}
$("mapOpen").onclick = $("mapThumb").onclick = () => {
  const refs = focusedScene()?.referenceMaps;
  if (!refs?.length) return;
  selectedReference = 0;
  const options = $("mapReferenceOptions");
  options.replaceChildren();
  for (const [index, ref] of refs.entries()) {
    const button = document.createElement("button");
    button.textContent = referenceLabels[ref.kind];
    button.type = "button";
    button.setAttribute("aria-pressed", String(index === selectedReference));
    button.onclick = () => {
      selectedReference = index;
      renderReference();
    };
    options.append(button);
  }
  renderReference();
  dialog.showModal();
};
function atlasResults() {
  const q = $<HTMLInputElement>("atlasSearch").value.trim().toLowerCase();
  const results = [...registry.nodes.values()].filter(
    (n) =>
      n.canonical !== "demo" &&
      n.kind !== "catalog" && n.id !== "world" &&
      (q
        ? (
            n.name +
            " " +
            registry
              .breadcrumbs(n.id)
              .map((p) => p.name)
              .join(" ")
          )
            .toLowerCase()
            .includes(q)
        : n.kind === "scene"),
  );
  $("atlasResults").replaceChildren();
  if (!results.length) {
    const p = document.createElement("p");
    p.textContent = "No mapped location matches that search.";
    $("atlasResults").append(p);
    return;
  }
  for (const n of results) {
    const b = document.createElement("button"),
      strong = document.createElement("strong"),
      small = document.createElement("small");
    strong.textContent = n.name;
    small.textContent = registry
      .breadcrumbs(n.id)
      .slice(0, -1)
      .map((p) => p.name)
      .join(" / ");
    b.append(strong, small);
    b.onclick = () => {
      atlasDialog.close();
      navigate({ id: n.id });
    };
    $("atlasResults").append(b);
  }
}
$("browseAtlas").onclick = () => {
  $<HTMLInputElement>("atlasSearch").value = "";
  atlasResults();
  atlasDialog.showModal();
};
$("closeAtlas").onclick = () => atlasDialog.close();
$("atlasOverview").onclick = () => {
  atlasDialog.close();
  navigate({ id: "world" });
};
$("atlasSearch").addEventListener("input", atlasResults);
$("closeMap").onclick = () => dialog.close();
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close();
});
$("labLink").onclick = () =>
  navigate({
    id: activeLocation.canonical === "demo" ? "hotochito" : "atlas-lab",
  });
function selectFloor(level: string) {
  const def = focusedScene();
  if (def && manager.active)
    navigate({
      id: def.id,
      level,
      visibility: def.defaultVisibility === "exploded" ? "isolated" : manager.visibility,
      roof: manager.roofVisible,
    });
}
floorSelect.onchange = () => selectFloor(floorSelect.value);
const canvas = renderer.domElement;
canvas.addEventListener("wheel", (event) => {
  const scene = manager.active;
  // OrbitControls applies the wheel input before this listener runs.
  if (event.deltaY <= 0 || !event.defaultPrevented || !ready || preparingTransition || !scene) return;
  const distance = cameraController.controls.getDistance();
  if (scene.id === "kiltera-mill" && manager.visibility === "isolated") {
    const floorDistance = v(scene.home.position).distanceTo(v(scene.home.target));
    if (distance >= 1.45 * floorDistance) navigate({ id: scene.id });
  } else if (distance >= 0.9 * cameraController.controls.maxDistance) {
    const exitId = scene.id === "hotochito" ? "drydock-surface"
      : scene.id === "kiltera-mill" ? "mill-exit" : undefined;
    if (exitId) {
      const exit = registry.portalsFrom(scene.id).find((portal) => portal.id === exitId);
      if (exit) traverse(exit);
    }
  }
}, { passive: true });
const canPickFloor = () => ready && manager.active?.defaultVisibility === "exploded" &&
  manager.visibility === "exploded";
let floorPress: { id: number; x: number; y: number } | undefined;
canvas.addEventListener("pointerdown", (event) => {
  floorPress = canPickFloor() && event.isPrimary && event.button === 0 &&
    !event.shiftKey && !event.ctrlKey && !event.metaKey
    ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
});
canvas.addEventListener("pointermove", (event) => {
  if (floorPress && Math.hypot(event.clientX - floorPress.x, event.clientY - floorPress.y) > 5)
    floorPress = undefined;
});
canvas.addEventListener("pointercancel", () => { floorPress = undefined; });
canvas.addEventListener("pointerup", (event) => {
  const press = floorPress;
  floorPress = undefined;
  if (press?.id !== event.pointerId || !canPickFloor() ||
    Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) return;
  const { left, top, width, height } = canvas.getBoundingClientRect();
  const level = manager.pickLevel(new THREE.Vector2(
    ((event.clientX - left) / width) * 2 - 1,
    1 - ((event.clientY - top) / height) * 2,
  ));
  if (level) selectFloor(level);
});
visibilitySelect.onchange = () => {
  if (manager.active)
    navigate({
      id: focusedScene()?.id ?? manager.active.id,
      level: manager.currentLevel,
      visibility: visibilitySelect.value as VisibilityMode,
      roof: manager.roofVisible,
    });
};
$("roofToggle").onclick = () => {
  if (manager.active)
    navigate({
      id: focusedScene()?.id ?? manager.active.id,
      level: manager.currentLevel,
      visibility: manager.visibility,
      roof: !manager.roofVisible,
    });
};
window.addEventListener("hashchange", () => {
  const n = readRoute();
  if (
    n.id !== route.id ||
    n.level !== route.level ||
    n.visibility !== route.visibility ||
    !!n.roof !== !!route.roof ||
    !!n.factions !== !!route.factions
  )
    void open(n);
});
window.addEventListener("resize", () => {
  cameraController.resize();
  quality.resize();
});
let last = performance.now(),
  total = 0;
function render(now: number) {
  const elapsed = (now - last) / 1000;
  last = now;
  if (dialog.open || atlasDialog.open) {
    quality.resetFrameTiming();
    requestAnimationFrame(render);
    return;
  }
  total += Math.min(elapsed, 0.1);
  if (ready && activeLocation.kind !== "catalog") {
    manager.tick(total);
    cameraController.update(now, elapsed);
    const c = cameraController.camera, controls = cameraController.controls;
    // Scroll/pan changes reference focus only; never reload or reposition the map.
    const rootId = manager.active?.id;
    const surface = rootId && surfaceAtlas.frames.get(rootId);
    if (surface) {
      const distance = c.position.distanceTo(controls.target);
      if (cameraController.mode !== "fly" && !cameraController.transitioning) {
        const ground = sample(surface.placement.source, c.position.x, c.position.z).y;
        c.position.y = Math.max(c.position.y, Math.max(0, ground) + 0.035);
      }
      manager.followSurfaceLight(controls.target, distance);
      if (!preparingTransition && cameraController.mode === "explore" && !cameraController.transitioning && cameraController.interactionRevision !== manualRevision && now > scopeCheckAt) {
        scopeCheckAt = now + 220;
        const current = focusedScene()!;
        const point = controls.target.toArray() as Vec3;
        const id = surfaceAtlas.scope(rootId!, point, distance, current.id);
        if (id !== current.id) {
          const def = registry.scene(id);
          selected = undefined; activeLocation = def; route.id = id;
          cameraController.setScene(surfaceAtlas.scene(def), 0, { preservePose: true, surfaceRoot: manager.active });
          writeRoute(route, true); crumbs(def); refreshSceneUI(def);
          warmConnectedScene(def);
        }
      }
    }
    if (preparingTransition || qualityToggle.disabled || document.hidden) quality.resetFrameTiming();
    else quality.observeFrame(elapsed);
    quality.draw();
    const ang = Math.atan2(
      c.position.x - controls.target.x,
      c.position.z - controls.target.z,
    );
    $("needle").style.transform = "rotate(" + (-ang * 180) / Math.PI + "deg)";
    $("tourBar").style.width = cameraController.progress * 100 + "%";
    $("tourCaption").textContent = cameraController.tourCaption;
    for (const m of markers) {
      const pos = manager.anchor(m.anchor, m.level),
        projection = pos.clone().project(c),
        x = (projection.x * 0.5 + 0.5) * innerWidth,
        y = (-projection.y * 0.5 + 0.5) * innerHeight;
      let visible =
        labelsOn &&
        cameraController.mode !== "fly" &&
        projection.z < 1 &&
        projection.z > -1 &&
        // Prevent labels from entering the header, side panels or controls.
        (manager.active?.underground || y > 185) &&
        x > 12 &&
        x < innerWidth - 12 &&
        y > 0 &&
        y < innerHeight;
      if (
        m.area &&
        manager.active?.underground &&
        cameraController.mode === "explore" &&
        c.position.distanceTo(pos) < 16
      )
        visible = false;
      if (
        selected &&
        manager.active?.underground &&
        m.area &&
        selected.id !== m.area.id &&
        c.position.distanceTo(pos) > 60
      )
        visible = false;
      m.el.classList.toggle("hide", !visible);
      m.el.style.left = x + "px";
      m.el.style.top = y + "px";
    }
  } else if (ready) quality.draw();
  requestAnimationFrame(render);
}
void open(readRoute());
requestAnimationFrame(render);
