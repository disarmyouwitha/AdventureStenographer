import * as THREE from "three";
import { createAssets } from "../engine/assets.js";
import type { SceneBuilder, Vec2 } from "../engine/types.js";
const plan = { origin: [0, 0] as Vec2, metersPerPixel: 1 };
export const buildDemoTower: SceneBuilder = (ctx) => {
  for (const [id, group] of ctx.levelGroups) {
    const a = createAssets(group, plan, 38229 + group.position.y);
    a.floor(
      [
        [-10, -8],
        [10, -8],
        [10, 8],
        [-10, 8],
      ],
      0.58,
    );
    a.pathWall(
      [
        [-10, -8],
        [10, -8],
        [10, 8],
      ],
      3,
      0.8,
    );
    a.pathWall(
      [
        [10, 8],
        [-10, 8],
        [-10, -8],
      ],
      1.15,
      0.8,
    );
    a.wallGapped([0, -8], [0, -2], 2.3, 0.65, 2);
    if (id === "ground") {
      a.table(-4, -3);
      a.bench(4, -3);
      a.stock(-6, 5, 3);
    }
    if (id === "upper") {
      a.bed(-4, -3);
      a.bed(4, -3, Math.PI / 2);
      a.stock(6, 4, 3);
    }
    if (id === "basement") {
      for (const x of [-7, -3, 2, 5]) a.stock(x, -4, 3);
      a.gate(8, -7, 3.2, 3.2);
    }
    if (id !== "upper")
      for (let step = 0; step < 8; step++)
        a.box(
          6,
          0.58 + step * 0.31,
          5 - step * 0.48,
          1.8,
          0.32,
          0.48,
          a.lightWood,
        );
    if (id !== "basement")
      for (let step = 0; step < 8; step++)
        a.box(
          -6,
          0.58 + step * 0.31,
          5 - step * 0.48,
          1.8,
          0.32,
          0.48,
          a.lightWood,
        );
    a.lamp(-8, -5, true);
    a.lamp(8, 6, true);
    a.finish();
    ctx.addTick(a.tick);
  }
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(21, 0.55, 17),
    new THREE.MeshStandardMaterial({ color: "#635444", roughness: 0.8 }),
  );
  roof.position.set(0, 10, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  ctx.roofs.add(roof);
  const groundLine = new THREE.GridHelper(31, 16, "#6d8d83", "#364b47");
  groundLine.position.y = -0.75;
  ctx.root.add(groundLine);
};
export const buildDemoChamber: SceneBuilder = (ctx) => {
  const group = ctx.levelGroups.get("chamber")!,
    a = createAssets(group, plan, 994);
  a.floor(
    [
      [-8, -6],
      [8, -6],
      [8, 6],
      [-8, 6],
    ],
    0.58,
  );
  a.pathWall(
    [
      [-8, 6],
      [-8, -6],
      [8, -6],
      [8, 6],
    ],
    2.8,
    0.8,
  );
  a.masonry([-8, 6], [8, 6], 1.15, 0.8);
  a.gate(-6, -5, 3, 3);
  a.table(0, 0, 0.8);
  a.stock(5, -4, 4);
  a.stock(-4, 3, 3);
  a.lamp(-6, -4, true);
  a.lamp(5, 4, true);
  a.finish();
  ctx.addTick(a.tick);
};
