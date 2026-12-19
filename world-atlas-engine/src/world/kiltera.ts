import * as T from "three";
import { batchStaticMeshes } from "../engine/instancing.js";
import { settlement } from "../engine/settlement.js";
import type { SceneBuildContext, Vec2, Vec3 } from "../engine/types.js";
export const cityPoint = ([x, z]: Vec2, y = 0): Vec3 => [
  (x - 480) * 0.19,
  y,
  (z - 490) * 0.19,
];
export function buildKiltera(ctx: SceneBuildContext) {
  const root = ctx.levelGroups.get("surface")!;
  buildKilteraExterior(root, ctx);
  batchStaticMeshes(root);
}
export function buildKilteraExterior(
  root: T.Group,
  ctx: SceneBuildContext,
  embedded = false,
) {
  const a = settlement(root, ctx, 43);
  if (!embedded) {
    const ground = new T.Mesh(
      new T.CircleGeometry(116, 80),
      new T.MeshStandardMaterial({ color: 0x73845a, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.15;
    ground.receiveShadow = true;
    root.add(ground);
  }
  const circle = new T.Mesh(
    new T.CylinderGeometry(62, 62, 0.6, 96),
    new T.MeshStandardMaterial({ color: 0xb6a587, roughness: 0.96 }),
  );
  circle.position.y = -0.15;
  circle.receiveShadow = true;
  root.add(circle);
  const inside = new T.Mesh(
    new T.CircleGeometry(54.6, 80),
    new T.MeshStandardMaterial({ color: 0xc3b69a, roughness: 1 }),
  );
  inside.rotation.x = -Math.PI / 2;
  inside.position.y = 0.18;
  inside.receiveShadow = true;
  root.add(inside);
  for (let i = 0; i < 100; i++) {
    const q = (i * Math.PI * 2) / 100;
    if (Math.abs(Math.sin(q) * Math.cos(q)) < 0.095) continue;
    const x = Math.cos(q) * 59.6,
      z = Math.sin(q) * 59.6;
    a.box(x, 2.7, z, 4.2, 5.4, 3.6, a.stone[i % 4], -q + Math.PI / 2);
    a.box(x, 5.65, z, 2.5, 1.4, 2.2, a.stone[0], -q + Math.PI / 2);
  }
  // Four crossing roads and gates, preserving the numbered quadrants.
  a.road([-92, 0], [92, 0], 0.25, 5.3);
  a.road([0, -92], [0, 92], 0.26, 5.3);
  const gate = (angle: number) => {
    const g = new T.Group();
    g.rotation.y = angle;
    root.add(g);
    a.box(-4, 3.7, -59, 3.5, 7.4, 5.5, a.stone[0], 0, g);
    a.box(4, 3.7, -59, 3.5, 7.4, 5.5, a.stone[0], 0, g);
    a.box(0, 6.6, -59, 8, 2.3, 4.2, a.stone[1], 0, g);
    for (let i = -4; i < 5; i += 2)
      a.box(i, 8.1, -59, 1.15, 1, 4.1, a.stone[0], 0, g);
  };
  for (let i = 0; i < 4; i++) gate((i * Math.PI) / 2);
  for (const [x, z] of [
    [275, 268],
    [750, 343],
    [261, 688],
    [685, 718],
  ]) {
    const [lx, , lz] = cityPoint([x, z]);
    a.tower(lx, 0, lz, 9, 5.5);
    a.windmill(lx, 5.5, lz, 4.2, 21, Math.atan2(lx, lz));
  }
  // Buildings are hand-traced from the unlabeled DM drawing. Their identities are deliberately unspecified.
  const lots = [
    // IV - northwest
    [400, 270, 59, 35, -0.6],
    [418, 329, 40, 51, 0.25],
    [458, 322, 25, 54, 0],
    [289, 385, 37, 64, 0.5],
    [330, 405, 54, 38, 0.45],
    [410, 397, 43, 47, -0.35],
    [459, 393, 23, 49, 0],
    [326, 440, 61, 30, 0],
    [397, 438, 42, 27, 0],
    [457, 456, 27, 48, 0],
    [298, 479, 48, 23, 0],
    [359, 478, 49, 25, 0],
    [411, 470, 33, 27, 0],
    [245, 456, 32, 22, -0.5],
    // I - northeast
    [505, 270, 25, 42, 0],
    [556, 284, 40, 27, 0],
    [597, 296, 34, 27, 0],
    [508, 333, 27, 46, 0],
    [551, 334, 39, 52, 0],
    [585, 354, 41, 27, 0],
    [637, 322, 45, 23, 0],
    [638, 362, 46, 25, 0],
    [511, 403, 27, 38, 0],
    [543, 395, 26, 26, 0],
    [571, 396, 24, 24, 0],
    [599, 398, 29, 24, 0],
    [647, 397, 29, 35, 0],
    [654, 436, 25, 35, 0],
    [700, 427, 32, 26, 0],
    [700, 452, 37, 24, 0],
    [511, 465, 27, 29, 0],
    [554, 480, 46, 20, 0],
    [608, 482, 42, 22, 0],
    [659, 483, 41, 22, 0],
    [709, 481, 44, 23, 0],
    [543, 426, 26, 22, 0],
    [573, 427, 25, 22, 0],
    [602, 426, 23, 22, 0],
    [618, 455, 19, 22, 0],
    [548, 455, 27, 22, 0],
    [576, 452, 26, 20, 0],
    // III - southwest
    [260, 538, 40, 51, -0.45],
    [312, 534, 37, 44, 0.57],
    [290, 581, 30, 32, -0.5],
    [365, 561, 53, 48, 0.6],
    [411, 518, 43, 24, 0],
    [454, 546, 28, 54, 0],
    [415, 573, 33, 40, 0.3],
    [453, 605, 42, 25, 0],
    [398, 624, 35, 32, 0.4],
    [447, 654, 46, 33, 0.57],
    [395, 677, 56, 43, 0.5],
    [447, 712, 25, 26, 0.4],
    // II - southeast
    [523, 520, 51, 31, 0],
    [577, 519, 45, 23, 0],
    [631, 520, 45, 25, 0],
    [715, 520, 26, 23, 0.35],
    [704, 550, 36, 29, 0.5],
    [501, 564, 28, 38, 0],
    [609, 553, 25, 32, 0.3],
    [648, 558, 31, 35, 0],
    [615, 593, 34, 33, 0.5],
    [673, 594, 36, 57, -0.6],
    [579, 630, 35, 36, 0.5],
    [510, 644, 35, 42, 0],
    [533, 665, 36, 30, 0],
    [501, 722, 31, 41, 0.41],
    [527, 709, 29, 39, 0.42],
    [555, 696, 29, 39, 0.5],
    [583, 681, 31, 35, 0.6],
  ];
  for (const [x, z, w, d, rot] of lots) {
    const [lx, , lz] = cityPoint([x, z]);
    a.house(lx, 0.28, lz, w * 0.19, d * 0.19, 3.2 + a.random() * 5.2, rot);
  }
  // Round plazas and distinctive oval feature from the plan.
  for (const [x, z, r] of [
    [380, 299, 2.2],
    [360, 323, 3.3],
    [346, 516, 2.5],
    [579, 425, 4.5],
    [623, 666, 5.6],
    [558, 582, 6.4],
  ]) {
    const [lx, , lz] = cityPoint([x, z]);
    a.cylinder(lx, 0.45, lz, r, 0.4, a.stone[0]);
    a.cylinder(lx, 0.7, lz, r * 0.62, 0.6, a.stone[2]);
  }
  if (!embedded) {
    // A small amount of rural detail gives the city's silhouette context without inventing more districts.
    const treeGeo = new T.ConeGeometry(1.1, 3.2, 7);
    const trees = new T.InstancedMesh(
      treeGeo,
      new T.MeshStandardMaterial({ color: 0x4a643a }),
      140,
    );
    const dummy = new T.Object3D();
    for (let i = 0; i < 140; i++) {
      const t = a.random() * 6.283,
        r = 73 + a.random() * 38;
      dummy.position.set(Math.cos(t) * r, 1.25, Math.sin(t) * r);
      dummy.scale.setScalar(0.65 + a.random() * 0.7);
      dummy.updateMatrix();
      trees.setMatrixAt(i, dummy.matrix);
    }
    root.add(trees);
  }
}
export function buildMillInterior(ctx: SceneBuildContext) {
  // Reusable three-level cutaway. The original map does not document mill interiors.
  for (const level of ["cellar", "ground", "mill"]) {
    const g = ctx.levelGroups.get(level)!;
    const a = settlement(g, ctx, level.length * 23);
    const woodLight = ctx.highRes ? a.wood.clone() : a.wood;
    if (ctx.highRes) woodLight.color.setHex(0x926b42);
    a.cylinder(0, -0.25, 0, 6.2, 0.5, a.stone[1]);
    if (ctx.highRes) {
      // Preserve the open cutaway arc but render individual stone courses.
      const stones = 36, rows = 7;
      for (let row = 0; row < rows; row++) for (let i = 0; i < stones; i++) {
        if (i >= 6 && i < 10) continue;
        const ang = (i + (row % 2 ? .3 : 0)) * Math.PI * 2 / stones;
        a.box(Math.cos(ang) * 5.9, (row + .5) * 4 / rows,
          Math.sin(ang) * 5.9, .65, 4 / rows - .025, 1.04,
          a.stone[(i * 3 + row) % 4], -ang);
      }
      for (let i = 0; i < 22; i++) {
        const x = (i - 10.5) * .49;
        const length = 2 * Math.sqrt(Math.max(0, 5.5 ** 2 - x ** 2));
        a.box(x, .04, 0, .47, .08, length, i % 3 === 0 ? a.wood : woodLight);
      }
    } else {
      for (let i = 0; i < 18; i++) {
        const ang = (i * Math.PI) / 9;
        if (i === 3 || i === 4) continue;
        a.box(
          Math.cos(ang) * 5.9,
          2.0,
          Math.sin(ang) * 5.9,
          0.65,
          4,
          2.06,
          a.stone[i % 4],
          -ang,
        );
      }
    }
    for (let i = 0; i < 8; i++)
      a.box(-3.2, 0.18 + i * 0.41, 2.6 - i * 0.55, 1.35, 0.34, 0.65, a.wood);
    if (level === "mill") {
      a.cylinder(0, 0.42, 0, 2.3, 0.58, a.stone[0]);
      a.cylinder(0, 2.45, 0, 0.32, 4.9, a.wood);
      const cog = new T.Group();
      cog.userData.animated = true;
      cog.position.y = 3.1;
      g.add(cog);
      a.cylinder(0, 0, 0, 2.0, 0.3, a.wood, cog);
      for (let i = 0; i < 16; i++) {
        let q = (i * Math.PI) / 8;
        a.box(
          Math.cos(q) * 2.05,
          0,
          Math.sin(q) * 2.05,
          0.6,
          0.3,
          0.38,
          a.wood,
          -q,
          cog,
        );
      }
      if (ctx.highRes) {
        // Carved wood spokes and a metal collar turn with the existing gear.
        for (let i = 0; i < 8; i++) {
          const ang = i * Math.PI / 4;
          a.box(Math.cos(ang), .21, Math.sin(ang), 1.45, .16, .19, woodLight, -ang, cog);
        }
        a.cylinder(0, .2, 0, .45, .24, a.stone[2], cog);
      }
      ctx.addTick((t) => (cog.rotation.y = t * 0.4));
    } else {
      for (let i = 0; i < 5; i++)
        a.box(-2.5 + i * 1.2, 0.7, 3.8, 1.1, 1.4, 1.1, a.wood);
      if (level === "ground") {
        a.box(0, 0.56, -2.5, 3.3, 0.19, 1.5, a.wood);
      }
    }
    batchStaticMeshes(g);
  }
  const a = settlement(ctx.roofs, ctx, 13);
  const r = new T.Mesh(new T.ConeGeometry(6.5, 5, ctx.highRes ? 48 : 18), a.roofs[0]);
  r.position.y = 14.5;
  ctx.roofs.add(r);
}
