import type { Vec2, Vec3 } from "./types.js";
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export interface ReliefSpec {
  id: string;
  center: Vec2;
  scale: number; // local display units per reference-map pixel; not a surveyed distance
  size: Vec2;
  coast: Vec2[][];
  woods?: Vec2[][];
  clearings?: Vec2[][];
  grading?: { center: Vec2; radius: number; blend: number; height: number }[];
  gradedPaths?: { line: Vec2[]; heights: number[]; radius: number; blend: number }[];
  // Local view may zoom into a continuous parent ground surface instead of replacing it.
  inheritedGround?: (x: number, z: number) => ReliefSample;
  lakes?: Vec2[][];
  reefs?: Vec2[][];
  rivers?: Vec2[][];
  riverWidth?: number; // local display units from centerline
  riverWidths?: readonly number[]; // optional per-channel half widths
  lakeBankWidth?: number;
  lakeBasins?: {index: number; width: number}[];
  lakeRefinement?: number[];
  regionalTransitions?: {placement: ReliefPlacement; width: number; preserveNorth?: boolean}[];
  regionalRiverValleys?: {line: Vec2[]; width: number; bankHeight: number}[];
  // Preserve original forest in specific woodland polygons through inset crops.
  preserveWoodlands?: Vec2[][];
  // Protect a continent-scale traced drainage network from smaller inset patches.
  preserveWaterways?: boolean;
  baseHeight?: number;
  riverBankWidth?: number;
  riverValley?: { width: number; bankHeight: number };
  cliffs?: { line: Vec2[]; height: number; inland: number }[];
  forestStyle?: "tropical";
  geology?: "golden";
  mountains?: { p: Vec2; h: number; r: number; crater?: boolean }[];
  seed: number;
  treeCount?: number;
  // Nested geographic relief uses the same child definition, not a second approximation.
  // Placement is an illustrative local registration, not a surveyed world coordinate.
  children?: readonly ReliefPlacement[];
  // A flat, above-ground building site, represented by its shared exterior geometry.
  flatHeight?: number;
}
export interface ReliefPlacement {
  source: ReliefSpec;
  origin: Vec2;
  scale: number;
  yaw?: number;
  elevation?: number;
  // Islands contribute only their land; inset map crops also contribute water.
  mode?: "island" | "patch";
  feather?: number; // fraction of the local half extent used for edge blending
  // Extra room around a coastal crop for its shore to meet the parent's coast.
  coastalApron?: number;
  // Shore distances in child units where inland terrain returns to the parent.
  coastalInlandFade?: Vec2;
  // Extend a cropped map beyond its printed edges where features are cut off.
  padding?: readonly [west: number, east: number, north: number, south: number];
}
export interface ReliefSample {
  y: number;
  land: boolean;
  reef: boolean;
  reefCoverage?: number;
  lake: boolean;
  woods: boolean;
  woodCover?: number;
  woodSourceId?: string;
  clearing?: boolean;
  shore: number;
  n: number;
  detailScale: number;
  detailDatum?: number;
  visualShore?: number;
  visualAltitude?: number;
  sourceId: string;
  cliff?: number; // exposed cliff-face intensity
  volcanicRock?: number;
  volcanicHeat?: number;
  goldenCliff?: boolean;
}
export function placeReliefPoint(
  placement: ReliefPlacement,
  point: Vec3,
): Vec3 {
  const c = Math.cos(placement.yaw ?? 0),
    q = Math.sin(placement.yaw ?? 0);
  return [
    placement.origin[0] + (point[0] * c + point[2] * q) * placement.scale,
    (placement.elevation ?? 0) + point[1] * placement.scale,
    placement.origin[1] + (-point[0] * q + point[2] * c) * placement.scale,
  ];
}
export function childMapPoint(
  parent: Pick<ReliefSpec, "center" | "scale">,
  placement: ReliefPlacement,
  point: Vec2,
): Vec2 {
  const [x, , z] = placeReliefPoint(placement, xy(placement.source, point));
  return px(parent, x, z);
}
export const xy = (
  s: Pick<ReliefSpec, "center" | "scale">,
  p: Vec2,
  y = 0,
): Vec3 => [(p[0] - s.center[0]) * s.scale, y, (p[1] - s.center[1]) * s.scale];
export const px = (
  s: Pick<ReliefSpec, "center" | "scale">,
  x: number,
  z: number,
): Vec2 => [x / s.scale + s.center[0], z / s.scale + s.center[1]];
// Reference paths are static. Cache segment metrics and bound queries so distant
// map features need not be scanned or evaluated with a square root per segment.
type Bounds={minX:number;minY:number;maxX:number;maxY:number};
type Segment=Bounds&{ax:number;ay:number;dx:number;dy:number;length2:number};
type Node=Bounds&{segments?:Segment[];left?:Node;right?:Node};
const closedPaths=new WeakMap<Vec2[],Node>(),openPaths=new WeakMap<Vec2[],Node>();
function tree(segments:Segment[]):Node {
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const a of segments){minX=Math.min(minX,a.minX);minY=Math.min(minY,a.minY);maxX=Math.max(maxX,a.maxX);maxY=Math.max(maxY,a.maxY);}
  const bounds={minX,minY,maxX,maxY};
  if(segments.length<=8)return {...bounds,segments};
  segments.sort(maxX-minX>=maxY-minY?(a,b)=>a.minX+a.maxX-b.minX-b.maxX:(a,b)=>a.minY+a.maxY-b.minY-b.maxY);
  const m=segments.length>>1;return {...bounds,left:tree(segments.slice(0,m)),right:tree(segments.slice(m))};
}
function compiled(points:Vec2[],closed:boolean):Node {
  const cache=closed?closedPaths:openPaths;let result=cache.get(points);if(result)return result;
  const segments:Segment[]=[];
  for(let i=0;i<(closed?points.length:points.length-1);i++){
    const [ax,ay]=points[i],[bx,by]=points[(i+1)%points.length],dx=bx-ax,dy=by-ay;
    segments.push({ax,ay,dx,dy,length2:dx*dx+dy*dy,minX:Math.min(ax,bx),minY:Math.min(ay,by),maxX:Math.max(ax,bx),maxY:Math.max(ay,by)});
  }
  result=tree(segments);cache.set(points,result);return result;
}
function boundsDistance2(b:Bounds,x:number,y:number){
  const dx=x<b.minX?b.minX-x:x>b.maxX?x-b.maxX:0,dy=y<b.minY?b.minY-y:y>b.maxY?y-b.maxY:0;
  return dx*dx+dy*dy;
}
function closest2(n:Node,x:number,y:number,best:number):number{
  if(boundsDistance2(n,x,y)>=best)return best;
  if(n.segments){for(const s of n.segments){const rx=x-s.ax,ry=y-s.ay,u=s.length2?clamp((rx*s.dx+ry*s.dy)/s.length2,0,1):0,dx=rx-u*s.dx,dy=ry-u*s.dy;best=Math.min(best,dx*dx+dy*dy);}}
  else {const a=n.left!,b=n.right!;if(boundsDistance2(a,x,y)<=boundsDistance2(b,x,y)){best=closest2(a,x,y,best);best=closest2(b,x,y,best);}else{best=closest2(b,x,y,best);best=closest2(a,x,y,best);}}
  return best;
}
export function inside(p:Vec2,poly:Vec2[]){
  const b=compiled(poly,true),x=p[0],y=p[1];if(x<b.minX||x>b.maxX||y<b.minY||y>b.maxY)return false;
  let yes=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const a=poly[i],b=poly[j];if(a[1]>y!==b[1]>y&&x<((b[0]-a[0])*(y-a[1]))/(b[1]-a[1])+a[0])yes=!yes;
  }return yes;
}
function pathDistance(p:Vec2,points:Vec2[],closed:boolean,max=Infinity):number{
  if(points.length<(closed?1:2))return max;
  const cap=max*max,best=closest2(compiled(points,closed),p[0],p[1],cap);return best===cap?max:Math.sqrt(best);
}
function edge(p:Vec2,poly:Vec2[],max=Infinity){return pathDistance(p,poly,true,max);}
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}
function noise(x: number, z: number, seed: number) {
  return (
    Math.sin(x * 0.12 + Math.cos(z * 0.16) + seed) * 0.5 +
    Math.cos(x * 0.31 - z * 0.22 + seed) * 0.22 +
    Math.sin(x * 0.55 + z * 0.37) * 0.12
  );
}
const inAny = (p: Vec2, polys?: Vec2[][]) =>
  !!polys?.some((poly) => inside(p, poly));
export function unplaceReliefPoint(
  placement: ReliefPlacement,
  point: Vec3,
): Vec3 {
  const c = Math.cos(placement.yaw ?? 0),
    q = Math.sin(placement.yaw ?? 0);
  const x = (point[0] - placement.origin[0]) / placement.scale;
  const z = (point[2] - placement.origin[1]) / placement.scale;
  return [
    x * c - z * q,
    (point[1] - (placement.elevation ?? 0)) / placement.scale,
    x * q + z * c,
  ];
}
export function placementBounds(placement: ReliefPlacement) {
  const [w, d] = placement.source.size, [west, east, north, south] = placement.padding ?? [0, 0, 0, 0];
  const apron = placement.coastalApron ?? 0;
  return { x0: -w / 2 - west - apron, x1: w / 2 + east + apron, z0: -d / 2 - north - apron, z1: d / 2 + south + apron };
}
export function placementWeight(placement: ReliefPlacement, x: number, z: number) {
  const b = placementBounds(placement);
  const halfX = placement.source.size[0] / 2, halfZ = placement.source.size[1] / 2;
  if (placement.coastalApron) {
    const feather = placement.feather ?? 0.13;
    const outsideX = Math.max(0, Math.abs(x) - halfX * (1 - feather));
    const outsideZ = Math.max(0, Math.abs(z) - halfZ * (1 - feather));
    const f = Math.min(1, Math.hypot(outsideX / (placement.coastalApron + halfX * feather),
      outsideZ / (placement.coastalApron + halfZ * feather)));
    return 1 - f * f * (3 - 2 * f);
  }
  const edge = Math.min((x-b.x0)/halfX,(b.x1-x)/halfX,(z-b.z0)/halfZ,(b.z1-z)/halfZ);
  if (edge <= 0) return 0;
  if (placement.mode !== "patch") return 1;
  const f = clamp(edge / (placement.feather ?? 0.13), 0, 1);
  return f * f * (3 - 2 * f);
}
// Compose registrations instead of re-authoring grandchild maps.
export function composeReliefPlacement(
  parent: ReliefPlacement,
  child: ReliefPlacement,
): ReliefPlacement {
  const [x, y, z] = placeReliefPoint(parent, [
    child.origin[0],
    child.elevation ?? 0,
    child.origin[1],
  ]);
  return {
    ...child,
    origin: [x, z],
    elevation: y,
    yaw: (parent.yaw ?? 0) + (child.yaw ?? 0),
    scale: parent.scale * child.scale,
  };
}
export function sample(s: ReliefSpec, x: number, z: number): ReliefSample {
  let result = sampleNested(s, x, z);
  if (!s.preserveWaterways && !s.preserveWoodlands) return result;
  const point = px(s, x, z);
  if (!inAny(point, s.coast)) return result;
  if (s.preserveWoodlands && !result.clearing && result.land && result.sourceId !== s.id) {
    // The GM depicts one connected woodland here. Keep it through a regional
    // crop even if that crop does not describe the forest beyond its fields.
    const coverage = woodlandCover(s, point, s.preserveWoodlands);
    if (coverage > (result.woodCover ?? 0))
      result = { ...result, woods: coverage > 0.5, woodCover: coverage, woodSourceId: s.id };
  }
  if (!s.preserveWaterways) return result;
  const hydro = waterwayDistances(s, point);
  const bank = s.riverBankWidth ?? 1.45, lakeBank = s.lakeBankWidth ?? 7;
  if (!hydro.lake && hydro.lakeside >= lakeBank && hydro.riverEdge >= bank) return result;
  let y = result.y;
  const f = clamp(hydro.riverEdge / bank, 0, 1);
  const lakeF = clamp(hydro.lakeside / lakeBank, 0, 1);
  if (hydro.lake) y = Math.min(y, -0.22);
  else if (lakeF < 1) y = Math.min(y, -0.15 + (y + 0.15) * lakeF * lakeF * (3 - 2 * lakeF));
  if (f < 1) y = Math.min(y, -0.15 + (y + 0.15) * f * f * (3 - 2 * f));
  return { ...result, y, lake: hydro.lake || result.lake, land: result.land || hydro.lake || hydro.riverEdge < 0, woods: y > 0.16 && result.woods, woodCover: y > 0.16 ? result.woodCover : 0, visualAltitude: y };
}
function woodlandCover(s: ReliefSpec, point: Vec2, polygons: Vec2[][]) {
  let coverage = 0;
  for (const poly of polygons) {
    const d = edge(point, poly, 1.5 / s.scale) * s.scale;
    coverage = Math.max(coverage, clamp(0.5 + (inside(point, poly) ? d : -d) / 3, 0, 1));
  }
  return coverage;
}
export function riverWidthAt(s: ReliefSpec, index: number): number {
  return s.riverWidths?.[index] ?? s.riverWidth ?? 0.65;
}
// Signed distance from the actual water edge; negative means inside a channel.
// Per-line widths preserve fine branches while keeping the same water datum.
export function riverEdgeDistance(s:ReliefSpec,point:Vec2,max=Infinity):number {
  let result=max;
  for(const [i,line] of (s.rivers??[]).entries()){
    const width=riverWidthAt(s,i);if(result<=-width)continue;
    const limit=(result+width)/s.scale,distance=pathDistance(point,line,false,limit);
    if(distance<limit)result=Math.min(result,distance*s.scale-width);
  }return result;
}
function waterwayDistances(s:ReliefSpec,p:Vec2){
  let lake=false,lakeside=s.lakeBankWidth??7;
  for(const poly of s.lakes??[]){
    lake||=inside(p,poly);const limit=lakeside/s.scale,distance=edge(p,poly,limit);
    if(distance<limit)lakeside=Math.min(lakeside,distance*s.scale);
  }return {lake,lakeside,riverEdge:riverEdgeDistance(s,p,s.riverBankWidth??1.45)};
}
function sampleNested(s: ReliefSpec, x: number, z: number): ReliefSample {
  for (const child of s.children ?? []) {
    const [cx, , cz] = unplaceReliefPoint(child, [x, 0, z]);
    let weight = placementWeight(child, cx, cz);
    if (!weight) continue;
    const t = sample(child.source, cx, cz);
    if (t.land && child.coastalInlandFade) {
      const [start, end] = child.coastalInlandFade;
      const f = clamp((t.shore - start) / (end - start), 0, 1);
      weight *= 1 - f * f * (3 - 2 * f);
      if (!weight) continue;
    }
    if (!t.land && child.mode !== "patch" && t.sourceId === child.source.id)
      continue;
    const projected = {
      ...t,
      y: (child.elevation ?? 0) + t.y * child.scale,
      shore: t.shore * child.scale,
      detailScale: t.detailScale * child.scale,
      detailDatum: (child.elevation ?? 0) + (t.detailDatum ?? 0) * child.scale,
      visualShore: t.visualShore ?? t.shore / t.detailScale,
      visualAltitude:
        t.visualAltitude ?? (t.y - (t.detailDatum ?? 0)) / t.detailScale,
    };
    if (weight >= 1) return projected;
    const base = sampleBase(s, x, z);
    const dominant = weight >= 0.5 ? projected : base;
    let y = base.y + (projected.y - base.y) * weight;
    let coast: Partial<ReliefSample> = {};
    if (child.coastalApron) {
      // Blend the shore's horizontal position independently of cliff height.
      // A tall parent bluff otherwise pushes sea level right up to the crop edge.
      const minimum = child.scale * 0.8;
      const a = Math.max(base.shore, minimum) * (base.y < 0 ? -1 : 1);
      const b = Math.max(projected.shore, minimum) * (projected.y < 0 ? -1 : 1);
      const shore = a + (b - a) * weight;
      const grade = (base.y / a) * (1 - weight) + (projected.y / b) * weight;
      const nearShore = 1 - clamp(Math.abs(shore) / (child.scale * 18), 0, 1);
      y = Math.sign(shore) * (Math.abs(y) * (1 - nearShore) + Math.abs(shore * grade) * nearShore);
      if (base.y > 0 && s.gradedPaths?.length) {
        const point = px(s, x, z);
        let roadWeight = 0;
        for (const { line, radius, blend } of s.gradedPaths) {
          const distance = pathDistance(point, line, false, (radius + blend) / s.scale) * s.scale;
          const f = clamp((distance - radius) / blend, 0, 1);
          roadWeight = Math.max(roadWeight, 1 - f * f * (3 - 2 * f));
        }
        // Fade out the regional road grade before the detailed harbor takes
        // over, so the inner edge of the blend cannot form a step.
        const gradeFade = clamp((1 - weight) / 0.18, 0, 1);
        y += (base.y - y) * roadWeight * gradeFade * gradeFade * (3 - 2 * gradeFade);
      }
      coast = {
        sourceId: projected.sourceId,
        woodSourceId: dominant.woodSourceId ?? dominant.sourceId,
        land: y >= 0,
        shore: Math.abs(shore),
        cliff: (base.cliff ?? 0) * (1 - weight) + (projected.cliff ?? 0) * weight,
      };
    }
    return {
      ...dominant,
      ...coast,
      y,
      visualShore: base.shore + (projected.visualShore - base.shore) * weight,
      visualAltitude: base.y + (projected.visualAltitude - base.y) * weight,
      n: base.n + (projected.n - base.n) * weight,
      woodCover:
        (base.woodCover ?? Number(base.woods)) * (1 - weight) +
        (projected.woodCover ?? Number(projected.woods)) * weight,
    };
  }
  return sampleBase(s, x, z);
}
export function sampleBase(s: ReliefSpec, x: number, z: number): ReliefSample {
  if (s.inheritedGround) return s.inheritedGround(x, z);
  if (s.flatHeight !== undefined)
    return {
      y: s.flatHeight,
      land: true,
      reef: false,
      lake: false,
      woods: false,
      shore: 100,
      n: 0,
      detailScale: 1,
      sourceId: s.id,
    };
  const p = px(s, x, z);
  let d = Infinity;
  let land = false;
  for (const poly of s.coast) {
    d = Math.min(d, edge(p, poly, d/s.scale) * s.scale);
    land ||= inside(p, poly);
  }
  const reef=inAny(p,s.reefs),n=noise(x,z,s.seed);
    if (!land) {
        const oceanDepth = -Math.min(8, 0.35 + d * 0.4);
        // The blue-hatched GM zones are submerged shelves. Ease their perimeter
        // into deeper water, retaining irregular relief entirely below sea level.
        let reefCoverage = 0;
        if (reef) {
            const depth = Math.max(0, ...(s.reefs ?? []).filter(poly => inside(p, poly))
                .map(poly => edge(p, poly, 4 / s.scale) * s.scale));
            const f = clamp(depth / 4, 0, 1);
            reefCoverage = f * f * (3 - 2 * f);
        }
        const shelf = -2.35 + n * 0.52;
        const y = oceanDepth + (Math.max(oceanDepth, shelf) - oceanDepth) * reefCoverage;
        return { y, land, reef, reefCoverage, lake: false, woods: false, shore: d, n, detailScale: 1, sourceId: s.id };
    }
  const lake=inAny(p,s.lakes),isClearing=inAny(p,s.clearings);
  let woodCover=isClearing?0:woodlandCover(s,p,s.woods??[]);
  if(woodCover>0)for(const poly of s.clearings??[])woodCover*=clamp(edge(p,poly,1.1/s.scale)*s.scale/1.1,0,1);
  let y =
    s.baseHeight !== undefined
      ? s.baseHeight + n * 0.62
      : Math.min(3.5, d * 0.26 + 0.12) +
        Math.max(0, Math.min(1, d / 5)) * n * 1.6;
  let cliff = 0;
  for (const part of s.cliffs ?? []) {
    const distance=pathDistance(p,part.line,false)*s.scale;
    const taper = Math.exp(-Math.pow(distance / part.inland, 2));
    const rise = clamp(d / 2.15, 0, 1);
    y += part.height * taper * Math.pow(rise, 0.82);
    cliff = Math.max(cliff, taper * (1 - clamp((d - 1.3) / 4.7, 0, 1)));
  }
  let volcanicRock = 0,
    volcanicHeat = 0;
  let high = 0,
    second = 0;
  for (const m of s.mountains ?? []) {
    const dx=p[0]-m.p[0],dy=p[1]-m.p[1],dist2=dx*dx+dy*dy;
    if(dist2<(1.27*m.r)**2){
      const q=Math.sqrt(dist2)/m.r,angle=Math.atan2(dy,dx);
      const ragged =
        1 + 0.12 * Math.cos(angle * 5 + s.seed) + 0.08 * Math.sin(angle * 9);
      let peak = Math.pow(Math.max(0, 1 - q / (1.2 * ragged)), 1.36) * m.h;
      if (m.crater) {
        // The original map and Session 42 establish the crater and seaward breach.
        // Local -Z points north; cut the crater's ocean-facing rim, not the lake slope.
        const north = Math.max(0, -Math.sin(angle));
        const breach =
          Math.pow(north, 24) * Math.exp(-Math.pow((q - 0.24) / 0.32, 2));
        peak -= (Math.exp(-q * q * 72) * 0.49 + breach * 0.22) * m.h;
        volcanicRock = Math.max(volcanicRock, clamp((0.77 - q) / 0.34, 0, 1));
        const floor = clamp((0.15 - q) / 0.04, 0, 1);
        const vein =
          q < 0.71 && q > 0.1
            ? Math.pow(Math.max(0, Math.cos(angle * 8 + q * 12)), 18) *
              Math.pow(north, 4) *
              clamp((0.71 - q) / 0.2, 0, 1)
            : 0;
        volcanicHeat = Math.max(volcanicHeat, floor, vein * 0.85);
      }
      peak *= (0.95 + n * 0.2) * Math.min(1, d / 3);
      if (peak > high) {
        second = high;
        high = peak;
      } else second = Math.max(second, peak);
    }
  }
  y += high + second * 0.15;
    // Regional relief edges inherit a gradual transition into the continent.
    // Match the nearest authored edge, then fade into the continental relief.
    for (const transition of s.regionalTransitions ?? []) {
        const placement = transition.placement;
        const [cx, , cz] = unplaceReliefPoint(placement, [x, 0, z]);
        const [w, d] = placement.source.size;
        const ex = clamp(cx, -w / 2, w / 2), ez = clamp(cz, -d / 2, d / 2);
        const outside = Math.hypot(cx - ex, cz - ez);
        const edge = outside || Math.min(w / 2 - Math.abs(cx), d / 2 - Math.abs(cz));
        const f = clamp(edge * placement.scale / transition.width, 0, 1);
        if (f >= 1) continue;
        const regional = sampleBase(placement.source, ex, ez);
        const edgeHeight = (placement.elevation ?? 0) + regional.y * placement.scale;
        // Preserve the original northern mountain chain, gradually blending the
        // transition into the western, eastern and southern plains below it.
        const north = transition.preserveNorth
            ? clamp((cz + d / 2 - d * 0.08) / (d * 0.28), 0, 1)
            : 1;
        y += (edgeHeight - y) * (1 - f * f * (3 - 2 * f)) * north * north * (3 - 2 * north);
    }
    // Maintain a low, broad valley along an illustrative downstream extension.
    for (const valley of s.regionalRiverValleys ?? []) {
        const distance = pathDistance(p, valley.line, false, valley.width / s.scale) * s.scale;
        const f = clamp(distance / valley.width, 0, 1);
        y = Math.min(y, valley.bankHeight + (y - valley.bankHeight) * f * f * (3 - 2 * f));
    }
  // Building sites use a level core with gently graded natural slopes, not a rectangular patch.
  for (const g of s.grading ?? []) {
    const dist = Math.hypot(p[0] - g.center[0], p[1] - g.center[1]) * s.scale;
    const f = clamp((dist - g.radius) / g.blend, 0, 1);
    const weight = 1 - f * f * (3 - 2 * f);
    y = y + (g.height - y) * weight;
  }
  let gradeWeight = 0, gradeHeight = 0, gradeInfluence = 0;
  for (const { line, heights, radius, blend } of s.gradedPaths ?? []) {
    const limit = (radius + blend) / s.scale;
    if (pathDistance(p, line, false, limit) === limit) continue;
    let distance2 = limit * limit, height = y;
    for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1], [bx, bz] = line[i];
      const dx = bx - ax, dz = bz - az, rx = p[0] - ax, rz = p[1] - az;
      const t = clamp((rx * dx + rz * dz) / (dx * dx + dz * dz), 0, 1);
      const d2 = (rx - t * dx) ** 2 + (rz - t * dz) ** 2;
      if (d2 >= distance2) continue;
      distance2 = d2;
      height = heights[i - 1] + (heights[i] - heights[i - 1]) * t;
    }
    const f = clamp((Math.sqrt(distance2) * s.scale - radius) / blend, 0, 1);
    const weight = 1 - f * f * (3 - 2 * f);
    // At a junction, blend nearby profiles instead of stepping between them.
    const influence = weight / (1 + distance2 * s.scale ** 2);
    gradeWeight = Math.max(gradeWeight, weight);
    gradeHeight += height * influence;
    gradeInfluence += influence;
  }
  if (gradeInfluence > 0) y += (gradeHeight / gradeInfluence - y) * gradeWeight;
  woodCover *= 1 - gradeWeight;
  if (s.geology === "golden") woodCover *= 1 - cliff;
    // Lakes in mountain valleys need a broader approach than the shoreline
    // itself. Gradually lower only the surrounding basin, preserving the ridge.
    if (!lake) for (const basin of s.lakeBasins ?? []) {
        const distance = edge(p, s.lakes![basin.index], basin.width / s.scale) * s.scale;
        const f = clamp(distance / basin.width, 0, 1);
        const floor = 0.25 + distance * 0.10;
        y = Math.min(y, floor + (y - floor) * f * f * (3 - 2 * f));
    }
  // Blend into a water body instead of cutting sheer vertical walls around it.
  let lakeside=s.lakeBankWidth??7;
  if(!lake)for(const poly of s.lakes??[]){
    const limit=lakeside/s.scale,distance=edge(p,poly,limit);
    if(distance<limit)lakeside=Math.min(lakeside,distance*s.scale);
  }
  if (lake) y = -0.22;
  else if (lakeside < (s.lakeBankWidth ?? 7)) {
    const f = clamp(lakeside / (s.lakeBankWidth ?? 7), 0, 1);
    y = -0.15 + (y + 0.15) * f * f * (3 - 2 * f);
  }
  const riverEdge = riverEdgeDistance(s, p, Math.max(s.riverBankWidth ?? 1.45, s.riverValley?.width ?? 0));
  const bankWidth = s.riverBankWidth ?? 1.45;
  if (s.riverValley) {
    const f = clamp(riverEdge / s.riverValley.width, 0, 1);
    y = Math.min(
      y,
      s.riverValley.bankHeight +
        (y - s.riverValley.bankHeight) * f * f * (3 - 2 * f),
    );
  }
  if (riverEdge < bankWidth) {
    const f = clamp(riverEdge / bankWidth, 0, 1);
    y = -0.15 + (y + 0.15) * f * f * (3 - 2 * f);
  }
  return {
    y,
    land,
    reef,
    lake,
    woods: woodCover > 0.5,
    woodCover,
    clearing: isClearing,
    shore: d,
    n,
    detailScale: 1,
    sourceId: s.id,
    cliff,
    volcanicRock,
    volcanicHeat,
    goldenCliff: s.geology === "golden",
  };
}
