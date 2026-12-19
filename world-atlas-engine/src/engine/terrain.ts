import * as T from "three";
import type { TerrainBake, TerrainBakeTile } from "./terrain-bake.js";
import { riverRefinement, refinedTerrainGeometry, edgeFactor, alignedSubdivision, type TerrainGrid } from "./river-grid.js";
import type { SceneBuildContext, Vec2 } from "./types.js";
import {
  sample,
  xy,
  rng,
  composeReliefPlacement,
  placeReliefPoint,
  placementWeight,
  placementBounds,
  type ReliefSpec,
  type ReliefPlacement,
} from "./terrain-math.js";
export {
  xy,
  px,
  rng,
  sample,
  inside,
  type ReliefSpec,
} from "./terrain-math.js";
const colors = {
  ocean: new T.Color("#174b62"),
  shallow: new T.Color("#2599a0"),
  reef: new T.Color("#3c9d98"),
  sand: new T.Color("#e3c58a"),
  grass: new T.Color("#819f55"),
  woods: new T.Color("#376f3e"),
  rock: new T.Color("#66665b"),
  snow: new T.Color("#d8d9c6"),
};
type Bounds = Pick<TerrainGrid, "x0" | "x1" | "z0" | "z1">;
const harborFeather = 3;

export function buildRelief(ctx: SceneBuildContext, s: ReliefSpec, options?: {bake?:TerrainBake;recordBake?:(tile:TerrainBakeTile)=>void; bakeOnly?: boolean; regional?: boolean; overview?: boolean; coastalDetail?: ReliefPlacement}) {
  let tileIndex=0;
  const root = ctx.levelGroups.get("surface")!;
  // Sample one shoreline for all the render tiles, including the Golden Coast.
  const coastTint = options?.regional && !options.bakeOnly
    ? buildCoastTint(s) : undefined;
  const detail = ctx.highRes && !options?.overview ? 1.5 : 1;
  // Finer Plains raster preserves narrow branching rivers, and the local town
  // renders a wider surround so the river continues past its authored boundary.
  const surround = s.id === "milltown" ? 2.35 : 1;
  const n = Math.round(detail * (options?.overview ? 112 : s.id === "central-plains" ? 380 : s.id === "milltown" ? 400 : s.id === "tanarius" ? 300 : 214)),
    m = Math.max(100, Math.ceil((n * s.size[1]) / s.size[0]));
  // Recursively refine the overview at every registered child, including
  // grandchildren. Each patch is clipped to its parent and replaces its cells.
  // The outer edge is stitched to the surrounding coarser mesh.
  type Grid = TerrainGrid;
  function bounds(p: ReliefPlacement): Bounds {
    const b = placementBounds(p);
    const corners = [
      [b.x0, b.z0],
      [b.x0, b.z1],
      [b.x1, b.z0],
      [b.x1, b.z1],
    ].map(([x, z]) => placeReliefPoint(p, [x, 0, z]));
    return {
      x0: Math.min(...corners.map((v) => v[0])),
      x1: Math.max(...corners.map((v) => v[0])),
      z0: Math.min(...corners.map((v) => v[2])),
      z1: Math.max(...corners.map((v) => v[2])),
    };
  }
  const coastalDetail = options?.regional && options.coastalDetail && !options.overview && !options.bakeOnly
    ? bounds(options.coastalDetail) : undefined;
  const harborBounds = coastalDetail ? {
    x0: coastalDetail.x0 - harborFeather, x1: coastalDetail.x1 + harborFeather,
    z0: coastalDetail.z0 - harborFeather, z1: coastalDetail.z1 + harborFeather,
  } : undefined;
  const harbor = harborBounds && { bounds: harborBounds, texture: buildCoastTint(s, harborBounds, 1.1) };
  function renderGrid(
    region: Grid,
    children: readonly ReliefPlacement[],
    outer?: Grid,
  ) {
    const { x0, x1, z0, z1, nx, nz } = region;
    const dx = (x1 - x0) / nx,
      dz = (z1 - z0) / nz;
    const tiles = children
      .map((child) => {
        const b = bounds(child);
        return {
          child,
          x0: Math.max(0, Math.floor((b.x0 - x0) / dx)),
          x1: Math.min(nx, Math.ceil((b.x1 - x0) / dx)),
          z0: Math.max(0, Math.floor((b.z0 - z0) / dz)),
          z1: Math.min(nz, Math.ceil((b.z1 - z0) / dz)),
        };
      })
      .filter((t) => t.x0 < t.x1 && t.z0 < t.z1);
    // Sibling registrations must be non-overlapping on the parent grid.
    // Adjacent rectangles can share an edge, but not cover the same cells.
    for (let i = 0; i < tiles.length; i++)
      for (let j = i + 1; j < tiles.length; j++) {
        const a = tiles[i],
          b = tiles[j];
        if (
          Math.max(a.x0, b.x0) < Math.min(a.x1, b.x1) &&
          Math.max(a.z0, b.z0) < Math.min(a.z1, b.z1)
        )
          throw new Error(
            "Overlapping relief registrations: " +
              a.child.source.id +
              " / " +
              b.child.source.id,
          );
      }
    region.river = options?.overview ? undefined : riverRefinement(s, region, outer);
    const g = refinedTerrainGeometry(region, tiles);
    addReliefMesh(g, region, outer);
    for (const tile of tiles) {
      const p = tile.child;
      const ref = detail * (
        p.source.flatHeight !== undefined
          ? 96
          : p.source.id === "central-plains"
            ? 380
            : p.source.id === "milltown" ? 300 : 214);
      const step = (p.source.size[0] * p.scale) / ref;
      // Integer refinement aligns patch-edge vertices exactly with parent cells.
      const subX = alignedSubdivision(region, tile, Math.max(1, Math.ceil(dx / step))),
        subZ = alignedSubdivision(region, tile, Math.max(1, Math.ceil(dz / step)));
      const childGrid: Grid = {
        x0: x0 + tile.x0 * dx,
        x1: x0 + tile.x1 * dx,
        z0: z0 + tile.z0 * dz,
        z1: z0 + tile.z1 * dz,
        nx: (tile.x1 - tile.x0) * subX,
        nz: (tile.z1 - tile.z0) * subZ,
      };
      renderGrid(
        childGrid,
        (p.source.children ?? []).map((c) => composeReliefPlacement(p, c)),
        region,
      );
    }
  }
  renderGrid(
    {
      x0: (-s.size[0] * surround) / 2,
      x1: (s.size[0] * surround) / 2,
      z0: (-s.size[1] * surround) / 2,
      z1: (s.size[1] * surround) / 2,
      nx: n,
      nz: m,
    },
    options?.overview ? [] : s.children ?? [],
  );
  function addReliefMesh(g: T.BufferGeometry, region: Grid, outer?: Grid) {
    const pos=g.attributes.position,boundary:number[]=[];
    for(let i=0;i<pos.count;i++){const x=pos.getX(i),z=pos.getZ(i);if(Math.abs(x-region.x0)<=0.0001||Math.abs(x-region.x1)<=0.0001||Math.abs(z-region.z0)<=0.0001||Math.abs(z-region.z1)<=0.0001)boundary.push(i);}
    const baked=options?.bake?.[tileIndex++];
    const useBake=baked?.heights.length===pos.count&&baked.colors.length===pos.count*3&&baked.boundaryNormals.length===boundary.length*3;
    const cs=useBake?baked!.colors:new Float32Array(pos.count*3);
    if(useBake){for(let i=0;i<pos.count;i++)pos.setY(i,baked!.heights[i]);}
    else for(let i=0;i<pos.count;i++){
      const x = pos.getX(i),
        z = pos.getZ(i);
      const t = sample(s, x, z);
      let y = t.y;
      if (outer) {
        const onX =
          Math.abs(x - region.x0) < 0.0001 || Math.abs(x - region.x1) < 0.0001;
        const onZ =
          Math.abs(z - region.z0) < 0.0001 || Math.abs(z - region.z1) < 0.0001;
        if (onX) {
          const step = (outer.z1 - outer.z0) / outer.nz / edgeFactor(outer, "x", x, z),
            q = (z - outer.z0) / step,
            lo = Math.floor(q);
          const a = outer.z0 + lo * step,
            f = q - lo;
          y = sample(s, x, a).y * (1 - f) + sample(s, x, a + step).y * f;
        } else if (onZ) {
          const step = (outer.x1 - outer.x0) / outer.nx / edgeFactor(outer, "z", z, x),
            q = (x - outer.x0) / step,
            lo = Math.floor(q);
          const a = outer.x0 + lo * step,
            f = q - lo;
          y = sample(s, a, z).y * (1 - f) + sample(s, a + step, z).y * f;
        }
      }
      pos.setY(i, y);
      let c: T.Color;
      // Child features keep their own color/altitude bands when viewed at a smaller scale.
      const localY =
          t.visualAltitude ?? (t.y - (t.detailDatum ?? 0)) / t.detailScale,
        localShore = t.visualShore ?? t.shore / t.detailScale;
      if (t.y < 0) {
        c = colors.ocean.clone().lerp(colors.shallow, t.land ? 0.8 : Math.exp(-localShore / 9));
        if (t.reef) c.lerp(colors.reef, (t.reefCoverage ?? 1) * 0.88);
      }
      else if (localShore < 2.6)
        c = colors.sand.clone().lerp(colors.grass, localShore / 3);
      else
        c = colors.grass
          .clone()
          .lerp(colors.woods, (t.woodCover ?? Number(t.woods)) * 0.85)
          .lerp(colors.rock, T.MathUtils.smoothstep(localY, 9, 23))
          .lerp(colors.snow, T.MathUtils.smoothstep(localY, 21, 36));
      if (t.land && t.y > 0) {
        if (t.cliff)
          c.lerp(
            new T.Color(t.goldenCliff ? "#b98c4e" : "#696354"),
            Math.min(1, t.cliff * 1.2),
          );
        if (t.volcanicRock)
          c.lerp(new T.Color("#322e29"), t.volcanicRock * 0.96);
        if (t.volcanicHeat) c.lerp(new T.Color("#ff5729"), t.volcanicHeat);
      }
      // Match the unbounded ocean floor beyond the terrain rectangle. Keep
      // coastal depth/reef color while fading deep-water color noise.
      const noiseWeight = !t.land && !t.reef ? Math.exp(-localShore / 7) : 1;
      c.multiplyScalar(1 + t.n * 0.2 * noiseWeight);
      c.toArray(cs, i * 3);
    }
    g.setAttribute("color", new T.BufferAttribute(cs, 3));
    g.computeVertexNormals();
    // Refined and coarse tiles share analytic edge normals; avoid a hard lighting seam.
    const normal = g.attributes.normal;
    const eps = 0.25;
    if(useBake){for(let j=0;j<boundary.length;j++)normal.setXYZ(boundary[j],baked!.boundaryNormals[j*3],baked!.boundaryNormals[j*3+1],baked!.boundaryNormals[j*3+2]);}
    else for(const i of boundary){
      const x=pos.getX(i),z=pos.getZ(i);
      const dx=(sample(s,x+eps,z).y-sample(s,x-eps,z).y)/(2*eps),dz=(sample(s,x,z+eps).y-sample(s,x,z-eps).y)/(2*eps),l=Math.hypot(dx,1,dz);
      normal.setXYZ(i,-dx/l,1/l,-dz/l);
    }
    if(options?.recordBake){
      const heights=new Float32Array(pos.count),boundaryNormals=new Float32Array(boundary.length*3);
      for(let i=0;i<pos.count;i++)heights[i]=pos.getY(i);
      for(let j=0;j<boundary.length;j++){const i=boundary[j];boundaryNormals.set([normal.getX(i),normal.getY(i),normal.getZ(i)],j*3);}
      options.recordBake({heights,colors:cs,boundaryNormals});
    }
    if (options?.bakeOnly) {
      g.dispose();
      return;
    }
    const material = new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      flatShading: false,
    });
    if (ctx.highRes) detailGroundMaterial(material);
    if (options?.regional) blendOceanFloor(material, s.size, coastTint, harbor, Boolean(s.reefs?.length));
    if (!outer && (coastTint || harbor)) material.addEventListener("dispose", () => {
      coastTint?.dispose();
      harbor?.texture.dispose();
    });
    const terrain = new T.Mesh(
      g,
      material,
    );
    terrain.receiveShadow = true;
    if (options?.regional) terrain.renderOrder = -1;
    terrain.userData.reliefSurface = true;
    root.add(terrain);
  }
  const backdrop = new T.Mesh(
    new T.PlaneGeometry(s.size[0] * 8, s.size[1] * 8),
    new T.MeshStandardMaterial({
      color:
        s.id === "central-plains" || s.id === "milltown"
          ? colors.grass
          : colors.ocean,
      roughness: 1,
    }),
  );
  backdrop.rotation.x = -Math.PI / 2;
  backdrop.position.y =
    s.id === "milltown" ? -3 : s.id === "central-plains" ? -0.7 : -8.1;
  if (!options?.regional && !options?.bakeOnly) root.add(backdrop);
    else { backdrop.geometry.dispose(); backdrop.material.dispose(); }
    if (!options?.regional && !options?.bakeOnly) {
        const localWater = s.id === "central-plains" || s.id === "milltown";
        addOceanWater(root, ctx, s.size[0] * (localWater ? surround : 8),
            s.size[1] * (localWater ? surround : 8));
    }
    if (!options?.overview && !options?.bakeOnly) {
        buildForests(root, s, () => true, surround, ctx.highRes);
        if (s.reefs?.length) buildSubmergedReefs(root, s, ctx.highRes);
    }
    return {
        root,
        height: (p: Vec2) => {
            const [x, , z] = xy(s, p);
            return Math.max(0, sample(s, x, z).y);
        },
    };
}
// Rasterize the final land silhouette, then propagate distance from it. This
// keeps the coastal tint continuous across tiles with different map scales.
function buildCoastTint(s: ReliefSpec, limits?: Bounds, falloff = 9) {
  const { x0, x1, z0, z1 } = limits ?? { x0: -s.size[0] / 2, x1: s.size[0] / 2, z0: -s.size[1] / 2, z1: s.size[1] / 2 };
  const w = x1 - x0, d = z1 - z0, width = 128, height = Math.round(width * d / w);
  const dx = w / width, dz = d / height, diagonal = Math.hypot(dx, dz);
  const distance = new Float32Array(width * height);
  const tint = new Uint8Array(distance.length * 2);
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const terrain = sample(s, x0 + (x + 0.5) * dx, z0 + (z + 0.5) * dz);
      const index = z * width + x;
      distance[index] = terrain.y >= 0 ? 0 : Infinity;
      tint[index * 2 + 1] = Math.round(255 * (terrain.reefCoverage ?? 0));
    }
  }
  for (const step of [1, -1]) {
    for (let i = step > 0 ? 0 : distance.length - 1; i >= 0 && i < distance.length; i += step) {
      const x = i % width, z = Math.floor(i / width);
      if (x - step >= 0 && x - step < width) distance[i] = Math.min(distance[i], distance[i - step] + dx);
      if (z - step < 0 || z - step >= height) continue;
      const row = i - width * step;
      distance[i] = Math.min(distance[i], distance[row] + dz);
      if (x > 0) distance[i] = Math.min(distance[i], distance[row - 1] + diagonal);
      if (x < width - 1) distance[i] = Math.min(distance[i], distance[row + 1] + diagonal);
    }
  }
  for (let i = 0; i < distance.length; i++) tint[i * 2] = Math.round(255 * Math.exp(-distance[i] / falloff));
  const texture = new T.DataTexture(tint, width, height, T.RGFormat);
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Regional meshes share the world ocean. Feather submerged shading while
// retaining geometry, shoreline silhouettes and cached terrain attributes.
function blendOceanFloor(material: T.MeshStandardMaterial, size: Vec2, coastTint?: T.DataTexture,
  harbor?: { bounds: Bounds; texture: T.DataTexture }, reefAware = false) {
  const compile = material.onBeforeCompile;
  const detailKey = material.customProgramCacheKey();
  const localEye = new T.Vector3();
  material.transparent = true;
  if (harbor || reefAware) {
    material.onBeforeRender = (_renderer, _scene, camera, _geometry, mesh) => {
      mesh.worldToLocal(camera.getWorldPosition(localEye));
    };
  }
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.reliefHalfSize = { value: new T.Vector2(size[0] / 2, size[1] / 2) };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 oceanFloorPoint;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\noceanFloorPoint = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 oceanFloorPoint;\nuniform vec2 reliefHalfSize;")
      .replace("#include <opaque_fragment>", `
vec2 distanceToEdge = reliefHalfSize - abs(oceanFloorPoint.xz);
float edgeFade = smoothstep(0., 12., min(distanceToEdge.x, distanceToEdge.y));
float depthFade = ${coastTint ? "smoothstep(.035, .32, coastTint)" : "smoothstep(-7.5, -3., oceanFloorPoint.y)"};
float coastFade = smoothstep(-2., -.2, oceanFloorPoint.y);
${harbor ? "coastFade = mix(coastFade, 1. - harborSeabed, harborWeight);" : ""}
${reefAware ? `
depthFade = mix(depthFade, smoothstep(-7.5, -3., oceanFloorPoint.y), reefWeight);
coastFade = mix(smoothstep(-.08, 0., oceanFloorPoint.y), coastFade, reefWeight);
` : ""}
diffuseColor.a *= mix(edgeFade * depthFade, 1., coastFade);
if (diffuseColor.a <= .001) discard;
#include <opaque_fragment>`);
    if (coastTint || harbor) {
      if (coastTint) shader.uniforms.coastTintMap = { value: coastTint };
      shader.uniforms.deepSeaColor = { value: colors.ocean };
      shader.uniforms.shallowSeaColor = { value: colors.shallow };
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D coastTintMap;\nuniform vec3 deepSeaColor;\nuniform vec3 shallowSeaColor;\nuniform vec3 localEye;")
        .replace("#include <color_fragment>", `#include <color_fragment>
// Use the point where the view ray crosses the sea surface so the same water
// tint continues across both shallow and deep parts of the harbor mouth.
${harbor || reefAware ? `
float eyeHeight = max(.001, localEye.y);
vec2 waterPoint = mix(localEye.xz, oceanFloorPoint.xz, eyeHeight / (eyeHeight + max(0., -oceanFloorPoint.y)));
` : ""}
vec2 shoreSample = texture2D(coastTintMap, .5 + ${reefAware ? "waterPoint" : "oceanFloorPoint.xz"} / (2. * reliefHalfSize)).rg;
float coastTint = shoreSample.r;
float reefWeight = ${reefAware ? "smoothstep(.015, .35, shoreSample.g)" : "0."};
float seabed = ${reefAware ? "1. - smoothstep(-.32, -.06, oceanFloorPoint.y)" : "1. - smoothstep(-1.2, -.35, oceanFloorPoint.y)"};
float waterTint = coastTint;
${harbor ? `
vec2 fromHarborEdge = min(waterPoint - harborBounds.xy, harborBounds.zw - waterPoint);
float harborWeight = smoothstep(0., ${harborFeather.toFixed(1)}, min(fromHarborEdge.x, fromHarborEdge.y));
float harborSeabed = 1. - smoothstep(-.08, 0., oceanFloorPoint.y);
if (harborWeight > 0.) {
    vec2 harborUV = (waterPoint - harborBounds.xy) / (harborBounds.zw - harborBounds.xy);
    float surfaceTint = ${coastTint ? "texture2D(coastTintMap, .5 + waterPoint / (2. * reliefHalfSize)).r" : "coastTint"};
    coastTint = mix(coastTint, surfaceTint, harborWeight);
    float localTint = texture2D(harborTintMap, harborUV).r;
    waterTint = mix(coastTint, ${reefAware ? "max(coastTint, localTint)" : "localTint"}, .75 * harborWeight);
    seabed = mix(seabed, harborSeabed, harborWeight);
}` : ""}
seabed *= 1. - reefWeight;
diffuseColor.rgb = mix(diffuseColor.rgb, mix(deepSeaColor, shallowSeaColor, waterTint), seabed);`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
normal = normalize(mix(normal, mat3(viewMatrix) * vec3(0., 1., 0.), seabed));`);
    }
    if (harbor || reefAware) shader.uniforms.localEye = { value: localEye };
    if (harbor) {
      const { x0, z0, x1, z1 } = harbor.bounds;
      shader.uniforms.harborBounds = { value: new T.Vector4(x0, z0, x1, z1) };
      shader.uniforms.harborTintMap = { value: harbor.texture };
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>",
        "#include <common>\nuniform vec4 harborBounds;\nuniform sampler2D harborTintMap;");
    }
  };
  material.customProgramCacheKey = () => detailKey + "-ocean-floor-" + Boolean(coastTint) + "-" + Boolean(harbor) + "-" + reefAware;
}

/** Multi-scale ground texture in local map units, including striated cliff rock. */
function detailGroundMaterial(material: T.MeshStandardMaterial) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 terrainPoint; varying vec3 terrainNormal;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nterrainPoint = position; terrainNormal = normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec3 terrainPoint;
varying vec3 terrainNormal;
float groundHash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float groundNoise(vec2 p) {
    vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(groundHash(i),groundHash(i+vec2(1.,0.)),f.x),
      mix(groundHash(i+vec2(0.,1.)),groundHash(i+1.),f.x),f.y);
}
float groundGrain(vec2 p) {
    float fade=1.-smoothstep(.45,1.6,max(length(dFdx(p)),length(dFdy(p))));
    return (groundNoise(p)-.5)*fade;
}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
float landDetail = smoothstep(-.1,.25,terrainPoint.y);
vec2 soil = terrainPoint.xz;
float broad = groundGrain(soil*.9);
float speckle = groundGrain(soil*16.);
float grit = groundGrain(soil*54.);
float slope = 1.-smoothstep(.4,.85,abs(normalize(terrainNormal).y));
float strata = groundGrain(vec2(terrainPoint.x*2.+terrainPoint.z*.5,terrainPoint.y*11.));
float detail = (broad*.26 + speckle*.24 + grit*.25 + slope*strata*.45) * landDetail;
diffuseColor.rgb *= 1.+detail;`);
  };
  material.customProgramCacheKey = () => "atlas-ground-highres-v1";
}
type ReefInstance = {x:number; y:number; z:number; sx:number; sy:number; sz:number; angle:number; color:string; tilt?:number};
function buildSubmergedReefs(root: T.Group, s: ReliefSpec, highRes = false) {
    const random = rng(s.seed + 1), dummy = new T.Object3D();
    const rocks: ReefInstance[] = [], coral: ReefInstance[] = [], branches: ReefInstance[] = [];
    const palette = ["#649b8d", "#5c8f9f", "#8f8d9c", "#b09e91", "#729b9e"];
    for (let i = 0; i < 12000 && rocks.length + coral.length < 850; i++) {
        const x = (random() - 0.5) * s.size[0], z = (random() - 0.5) * s.size[1];
        const t = sample(s, x, z);
        if (!t.reef || t.land || (t.reefCoverage ?? 0) < 0.45 || t.y > -1)
            continue;
        const r = 0.32 + random() * 0.72;
        const angle = random() * Math.PI * 2;
        if (random() < 0.48) {
            const height = Math.min(r * 0.63, -t.y - 0.45);
            rocks.push({ x, z, y: t.y + height * 0.22, sx: r, sy: height, sz: r * 0.85, angle,
                color: palette[Math.floor(random() * 2)] });
            continue;
        }
        const color = palette[Math.floor(random() * palette.length)];
        const height = Math.min(0.32 + r * 0.62, -t.y - 0.75);
        coral.push({ x, z, y: t.y + height * 0.35, sx: r * 0.70, sy: height * 0.65,
            sz: r * 0.55, angle, color });
        // Small branching coral silhouettes rise from the mound, beneath the
        // surface. The tapered stems are batched to stay inexpensive.
        if (random() < 0.67) for (let k = 0; k < 4; k++) {
            const yaw = angle + k * Math.PI / 2 + random() * 0.4;
            const length = Math.min(height * (0.72 + random() * 0.36), -t.y - 0.45);
            const tilt = 0.20 + random() * 0.65;
            branches.push({ x: x + Math.sin(yaw) * length * 0.20,
                z: z + Math.cos(yaw) * length * 0.20,
                y: Math.min(-0.40 - length / 2, t.y + height * 0.47 + length / 2),
                sx: r * 0.13, sy: length, sz: r * 0.13, angle: yaw, tilt, color });
        }
    }
    function deposit(items: ReefInstance[], geometry: T.BufferGeometry) {
        const mesh = new T.InstancedMesh(geometry, new T.MeshStandardMaterial({
            color: 0xffffff, roughness: 0.95,
        }), items.length);
        items.forEach((p, i) => {
            dummy.position.set(p.x, p.y, p.z);
            dummy.rotation.set(0, p.angle, 0);
            if (p.tilt) dummy.rotateX(p.tilt);
            dummy.scale.set(p.sx, p.sy, p.sz);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
            mesh.setColorAt(i, new T.Color(p.color));
        });
        root.add(mesh);
    }
    deposit(rocks, new T.IcosahedronGeometry(1, highRes ? 1 : 0));
    deposit(coral, new T.IcosahedronGeometry(1, highRes ? 2 : 1));
    deposit(branches, new T.CylinderGeometry(0.53, 1, 1, highRes ? 9 : 5));
}
export function addOceanWater(root: T.Group, ctx: SceneBuildContext, width: number, depth: number) {
    const water = new T.Mesh(new T.PlaneGeometry(width, depth), new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        allowOverride: false,
        uniforms: { time: { value: 0 }, geometryPass: { value: false } },
        vertexShader: `varying vec2 p; void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `
varying vec2 p;
uniform float time;
uniform bool geometryPass;
float filteredWave(float phase) {
    return sin(phase) * (1. - smoothstep(.45, 2.8, fwidth(phase)));
}
void main() {
    if (geometryPass) discard;
    float swell=filteredWave(p.x*.43+p.y*.72+sin(p.x*.19-p.y*.21)*2.3+time*.85);
    float crossWave=filteredWave(p.x*.11-p.y*.85+sin(p.y*.18)*2.7-time*.62);
    ${ctx.highRes ? `
    float ripple=filteredWave(p.x*13.+p.y*8.+sin(p.y*1.7-time)*2.+time*2.5);
    float glint=pow(max(0.,swell*.52+crossWave*.28+ripple*.20),7.);
    float streak=pow(max(0.,swell*.64+crossWave*.36),3.);
    vec3 water=mix(vec3(.055,.27,.34),vec3(.44,.68,.68),streak*.34);
    water=mix(water,vec3(.78,.95,.9),glint*.8);
    gl_FragColor=vec4(water,.14+streak*.11+glint*.25);
    ` : `
    float crest=pow(max(0.,swell*.66+crossWave*.34),6.);
    gl_FragColor=vec4(mix(vec3(.09,.33,.39),vec3(.65,.85,.78),crest*.24),.16+crest*.15);
    `}
}`,
    }));
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0;
    water.renderOrder = 1;
    // The HighRes normal/depth pass must see the seabed rather than a flat,
    // opaque water plane intersecting every shore and riverbank.
    water.onBeforeRender = (_renderer, scene) => {
        water.material.uniforms.geometryPass.value = scene.overrideMaterial !== null;
        water.material.uniformsNeedUpdate = true;
    };
    root.add(water);
    ctx.addTick(t => (water.material.uniforms.time.value = t));
}
/** Render an authored child in its local coordinate frame, recursively. */
export function placementGroup(
  root: T.Group,
  child: ReliefPlacement,
  name: string,
) {
  const group = new T.Group();
  group.position.set(child.origin[0], child.elevation ?? 0, child.origin[1]);
  group.rotation.y = child.yaw ?? 0;
  group.scale.setScalar(child.scale);
  group.name = name + ":" + child.source.id;
  root.add(group);
  return group;
}
function buildForests(
  root: T.Group,
  s: ReliefSpec,
  accept: (x: number, z: number) => boolean = () => true,
  surround = 1,
  highRes = false,
) {
  buildForest(root, s, accept, surround, highRes);
  for (const child of s.children ?? []) {
    const group = placementGroup(root, child, "forest");
    buildForests(group, child.source, (x, z) => {
      const [px, , pz] = placeReliefPoint(child, [x, 0, z]);
      const ground = sample(s, px, pz);
      return placementWeight(child, x, z) > 0.999 && ground.y > 0.05 &&
        (!ground.woodSourceId || ground.woodSourceId !== s.id) && accept(px, pz);
    }, 1, highRes);
  }
}
function buildForest(
  root: T.Group,
  s: ReliefSpec,
  accept: (x: number, z: number) => boolean,
  surround = 1,
  highRes = false,
) {
  if ((!s.woods?.length && !s.inheritedGround) || s.treeCount === 0) return;
  const count = Math.round(
    (s.treeCount ?? 1200) * Math.min(3.5, surround * surround),
  );
  const random = rng(s.seed),
    trees: { x: number; y: number; z: number; size: number }[] = [];
  for (let i = 0; i < count * 14 && trees.length < count; i++) {
    const x = (random() - 0.5) * s.size[0] * surround,
      z = (random() - 0.5) * s.size[1] * surround,
      v = sample(s, x, z);
    if (
      (v.woodSourceId ?? v.sourceId) === s.id &&
      (v.woodCover ?? Number(v.woods)) > random() &&
      v.y > 0.16 &&
      v.y < 13 &&
      accept(x, z)
    )
      trees.push({ x, y: v.y, z, size: 0.75 + random() * 1.1 });
  }
  const trunk = new T.InstancedMesh(
    new T.CylinderGeometry(0.09, 0.13, 1, highRes ? 10 : 5),
    new T.MeshStandardMaterial({ color: 0x65513c }),
    trees.length,
  );
  const canopy = new T.InstancedMesh(
    highRes ? treeCrown() : new T.IcosahedronGeometry(0.65, 0),
    new T.MeshStandardMaterial({ color: 0x336f40, roughness: 1 }),
    trees.length,
  );
  const dummy = new T.Object3D();
  const secondary = highRes ? new T.InstancedMesh(
    treeCrown(), canopy.material, trees.length * 2,
  ) : undefined;
  trees.forEach((p, i) => {
    dummy.position.set(p.x, p.y + p.size * 0.42, p.z);
    dummy.scale.setScalar(p.size);
    dummy.rotation.y = random() * 6.28;
    dummy.updateMatrix();
    trunk.setMatrixAt(i, dummy.matrix);
    dummy.position.y = p.y + p.size * 1.17;
    dummy.scale.set(p.size, p.size * 1.2, p.size);
    dummy.updateMatrix();
    canopy.setMatrixAt(i, dummy.matrix);
    canopy.setColorAt(
      i,
      new T.Color().setHSL(
        0.27 + random() * 0.07,
        0.32 + random() * 0.18,
        0.24 + random() * 0.14,
      ),
    );
    if (secondary) {
      const angle = i * 2.399963;
      for (let lobe = 0; lobe < 2; lobe++) {
        const a = angle + Math.PI * lobe;
        dummy.position.set(p.x + Math.cos(a) * p.size * .33,
          p.y + p.size * (1.02 + lobe * .22), p.z + Math.sin(a) * p.size * .33);
        dummy.scale.set(p.size * .65, p.size * .78, p.size * .65);
        dummy.updateMatrix();
        secondary.setMatrixAt(i * 2 + lobe, dummy.matrix);
        secondary.setColorAt(i * 2 + lobe, new T.Color().setHSL(
          .29 + .03 * Math.sin(i), .48, .25 + .05 * lobe,
        ));
      }
    }
  });
  root.add(trunk, canopy);
  if (secondary) root.add(secondary);
  if (s.forestStyle === "tropical") {
    // Palm crowns punctuate the dense jungle without duplicating tree placement.
    const palmCount = Math.ceil(trees.length / 10),
      stems = new T.InstancedMesh(
        new T.CylinderGeometry(0.06, 0.12, 1, highRes ? 12 : 7),
        new T.MeshStandardMaterial({ color: 0x78604b }),
        palmCount,
      );
    const fronds = new T.InstancedMesh(
        new T.SphereGeometry(1, highRes ? 18 : 8, highRes ? 10 : 4),
      new T.MeshStandardMaterial({ color: 0x427e35, roughness: 1 }),
      palmCount * 7,
    );
    let k = 0;
    for (let i = 0; i < trees.length; i += 10) {
      const p = trees[i],
        h = p.size * 2.5;
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(p.x, p.y + h * 0.5, p.z);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      stems.setMatrixAt(k, dummy.matrix);
      for (let f = 0; f < 7; f++) {
        const a = (f * Math.PI * 2) / 7 + i;
        dummy.rotation.set(0, -a, 0);
        dummy.position.set(
          p.x + Math.cos(a) * p.size * 0.47,
          p.y + h,
          p.z + Math.sin(a) * p.size * 0.47,
        );
        dummy.scale.set(p.size * 0.85, 0.18, p.size * 0.25);
        dummy.updateMatrix();
        fronds.setMatrixAt(k * 7 + f, dummy.matrix);
      }
      k++;
    }
    root.add(stems, fronds);
  }
}
function treeCrown() {
  const geometry = new T.IcosahedronGeometry(.65, 1);
  const points = geometry.attributes.position;
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), y = points.getY(i), z = points.getZ(i);
    const radius = 1 + .15 * Math.sin(x * 13 + z * 9) * Math.cos(y * 11 - z * 7);
    points.setXYZ(i, x * radius, y * radius, z * radius);
  }
  geometry.computeVertexNormals();
  return geometry;
}
