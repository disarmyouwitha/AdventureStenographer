/** Reusable, named architectural primitives for authored landmark scenes. */
import * as T from "three";
import { settlement } from "./settlement.js";
import { rng } from "./terrain-math.js";
import type { SceneBuildContext } from "./types.js";
import { architectureMaterial } from "./architectural-textures.js";
export type Ground = (x: number, z: number) => number;
export function landmarks(root: T.Group, ctx: SceneBuildContext, seed = 42) {
  const mat = (color: number) => new T.MeshStandardMaterial({ color, roughness: 0.88 });
  const masonry = (color: number) => architectureMaterial(ctx, color, "masonry");
  const timber = (color: number) => architectureMaterial(ctx, color, "timber");
  const tiles = (color: number) => architectureMaterial(ctx, color, "tiles");
  const a = settlement(root, ctx, seed),
    random = rng(seed + 7);
  const stone = masonry(0xd1c0a2),
    light = masonry(0xf0ddbe),
    mortar = masonry(0xa39178);
  const plaster = architectureMaterial(ctx, 0xe6cf9e, "plaster"),
    dark = timber(0x594332),
    iron = mat(0x313a38),
    door = timber(0x6e492b),
    water = mat(0x32969e);
  const red = tiles(0xa6543a),
    red2 = tiles(0x864536),
    blue = tiles(0x496b82),
    blue2 = tiles(0x395468),
    gold = mat(0xb4a05b),
    wheat = mat(0xb6a044),
    soil = mat(0x84663d),
    crop = mat(0x69863d);
  const canvas = [0xe0c7a0, 0xb85a3e, 0x738e60, 0xdba449].map(c => architectureMaterial(ctx, c, "fabric"));
  const cone = new T.ConeGeometry(1, 1, ctx.highRes ? 40 : 16),
    sphere = new T.SphereGeometry(1, ctx.highRes ? 28 : 12, ctx.highRes ? 18 : 8);
  const wheelRim = new T.TorusGeometry(1, 0.065, ctx.highRes ? 12 : 6, ctx.highRes ? 64 : 24),
    wheelSpoke = new T.CylinderGeometry(0.055, 0.055, 1, ctx.highRes ? 12 : 5);
  function group(
    name: string,
    x: number,
    y: number,
    z: number,
    angle = 0,
    scale = 1,
  ) {
    const g = new T.Group();
    g.name = name;
    g.position.set(x, y, z);
    g.rotation.y = angle;
    g.scale.setScalar(scale);
    root.add(g);
    return g;
  }
  function mesh(
    g: T.Object3D,
    geometry: T.BufferGeometry,
    material: T.Material,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
  ) {
    const m = new T.Mesh(geometry, material);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  }
  function B(
    g: T.Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    m: T.Material,
    rot = 0,
  ) {
    return a.box(x, y, z, w, h, d, m, rot, g);
  }
  function C(
    g: T.Object3D,
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    m: T.Material,
  ) {
    return a.cylinder(x, y, z, r, h, m, g);
  }
  function beam(
    g: T.Object3D,
    from: T.Vector3,
    to: T.Vector3,
    width: number,
    m: T.Material,
    depth = width,
  ) {
    const v = to.clone().sub(from),
      mid = from.clone().add(to).multiplyScalar(0.5);
    const b = B(g, mid.x, mid.y, mid.z, width, v.length(), depth, m);
    b.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize());
  }
  const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
  function gable(
    g: T.Group,
    w: number,
    d: number,
    h: number,
    rise: number,
    roofMat: T.Material,
    damaged = false,
  ) {
    const slope = Math.atan2(rise, w / 2),
      len = Math.hypot(w / 2, rise);
    for (const side of [-1, 1]) {
      const sl = B(
        g,
        (side * w) / 4,
        h + rise / 2,
        0,
        len + 0.28,
        0.17,
        d + 0.7,
        roofMat,
      );
      sl.rotation.z = -side * slope;
      if (!damaged)
        for (let k = 1; k < Math.ceil(d / 0.82); k++) {
          const z = -d / 2 + k * 0.82;
          const strip = B(
            g,
            (side * w) / 4,
            h + rise / 2 + 0.1,
            z,
            len + 0.18,
            0.075,
            0.055,
            roofMat === blue ? blue2 : red2,
          );
          strip.rotation.z = -side * slope;
        }
    }
    beam(
      g,
      V(0, h + rise, -d / 2 - 0.35),
      V(0, h + rise, d / 2 + 0.35),
      0.21,
      roofMat,
    );
  }
  function timberHouse(
    x: number,
    y: number,
    z: number,
    w = 5,
    d = 6,
    h = 5,
    angle = 0,
    style: "intact" | "rebuilding" | "burned" = "intact",
  ) {
    const g = group("timber house", x, y, z, angle);
    const roofMat = random() < 0.22 ? blue : red;
    B(g, 0, 0.35, 0, w + 0.25, 0.7, d + 0.25, stone);
    if (style === "burned") {
      for (let i = 0; i < 13; i++)
        B(
          g,
          (random() - 0.5) * w,
          random() * 0.45 + 0.22,
          (random() - 0.5) * d,
          0.7 + random() * 0.65,
          0.45 + random() * 0.8,
          0.5 + random() * 0.7,
          i % 2 ? stone : dark,
          random() * 3,
        );
      for (const side of [-1, 1])
        beam(
          g,
          V(side * w * 0.44, 0.55, -d * 0.44),
          V(side * w * 0.44, 2.5, -d * 0.44),
          0.21,
          iron,
        );
      return g;
    }
    const floors = h > 4.5 ? 2 : 1,
      floorh = h / floors;
    B(g, 0, h / 2 + 0.6, 0, w, h, d, plaster);
    const rise = w * 0.46;
    // Half-timbering, cross braces, leaded windows and overhanging eaves.
    for (const side of [-1, 1]) {
      const zz = side * (d / 2 + 0.025);
      for (let i = 0; i <= 2; i++)
        B(g, -w / 2 + (i * w) / 2, h / 2 + 0.6, zz, 0.16, h, 0.15, dark);
      for (let i = 0; i <= floors; i++)
        B(g, 0, 0.6 + i * floorh, zz, w, 0.17, 0.17, dark);
      for (let i = 0; i < floors; i++)
        for (const end of [-1, 1]) {
          const cx = end * w * 0.26,
            cy = 0.6 + i * floorh + floorh * 0.57;
          B(g, cx, cy, zz + side * 0.06, 0.73, 0.88, 0.07, dark);
          B(g, cx, cy, zz + side * 0.107, 0.55, 0.67, 0.04, iron);
          B(g, cx, cy, zz + side * 0.14, 0.07, 0.74, 0.06, light);
          B(g, cx, cy, zz + side * 0.14, 0.61, 0.07, 0.05, light);
          if (i > 0)
            beam(
              g,
              V(cx - end * w * 0.17, 0.6 + i * floorh, zz),
              V(cx + end * w * 0.17, 0.6 + (i + 1) * floorh, zz),
              0.13,
              dark,
              0.12,
            );
        }
      const gableHeight = h + 0.6;
      // triangular roof facade, with a central timber attic beam
      const shp = new T.Shape();
      shp.moveTo(-w / 2, 0);
      shp.lineTo(w / 2, 0);
      shp.lineTo(0, rise);
      shp.closePath();
      const geo = new T.ShapeGeometry(shp);
      const panel = new T.Mesh(
        geo,
        new T.MeshStandardMaterial({
          color: 0xe6cf9e,
          roughness: 1,
          side: T.DoubleSide,
        }),
      );
      panel.position.set(0, gableHeight, zz);
      g.add(panel);
      B(
        g,
        0,
        gableHeight + rise * 0.5,
        zz + side * 0.04,
        0.15,
        rise,
        0.12,
        dark,
      );
      beam(
        g,
        V(-w / 2, gableHeight, zz),
        V(0, gableHeight + rise, zz),
        0.14,
        dark,
      );
      beam(
        g,
        V(w / 2, gableHeight, zz),
        V(0, gableHeight + rise, zz),
        0.14,
        dark,
      );
    }
    for (const side of [-1, 1]) {
      const xx = side * (w / 2 + 0.025);
      B(g, xx, h / 2 + 0.6, 0, 0.15, h, 0.16, dark);
      for (let i = 0; i <= floors; i++)
        B(g, xx, 0.6 + i * floorh, 0, 0.16, 0.16, d, dark);
      for (const zz of [-d * 0.25, d * 0.25])
        B(g, xx, h * 0.6 + 0.6, zz, 0.13, 0.86, 0.76, dark);
    }
    B(g, 0, 1.4, d / 2 + 0.07, 1.02, 1.62, 0.17, door);
    if (ctx.highRes) {
      for (const side of [-1, 1]) {
        const zz = side * (d / 2 + .11);
        for (let i = 0; i < floors; i++)
          for (const end of [-1, 1]) {
            const cx = end * w * .26, cy = .6 + i * floorh + floorh * .57;
            B(g,cx,cy-.52,zz,.95,.12,.37,stone);
            B(g,cx,cy+.51,zz,.89,.14,.22,dark);
            for (const shutter of [-1, 1])
              B(g,cx+shutter*.49,cy,zz,.21,.87,.12,door);
          }
      }
      B(g,0,.44,d / 2+.26,1.34,.25,.66,stone);
      for (const side of [-1,1]) {
        B(g,side*.58,1.44,d/2+.12,.14,1.84,.21,dark);
        if (style === "intact")
          B(g,side * w / 2,h+.57,0,.19,.20,d+.65,dark);
      }
      B(g,0,2.34,d/2+.16,1.33,.22,.32,dark);
    }
    if (style === "rebuilding") {
      for (let i = 0; i < 4; i++) {
        const zz = -d / 2 + (i * d) / 3;
        beam(g, V(-w / 2, h + 0.6, zz), V(0, h + 0.6 + rise, zz), 0.2, dark);
        beam(g, V(w / 2, h + 0.6, zz), V(0, h + 0.6 + rise, zz), 0.2, dark);
      }
      for (let i = 0; i < 5; i++)
        B(g, -w * 0.6, 0.25 + i * 0.12, 0, w * 0.9, 0.1, 0.22, dark);
      for (const xx of [-w * 0.7, w * 0.7])
        for (const zz of [-d * 0.45, d * 0.45])
          B(g, xx, h * 0.61, zz, 0.16, h * 1.2, 0.16, dark);
    } else {
      gable(g, w, d, h + 0.6, rise, roofMat);
      B(g, w * 0.25, h + rise * 0.67 + 0.8, -d * 0.22, 0.58, 2.1, 0.64, stone);
      if (ctx.highRes) {
        B(g,w*.25,h+rise*.67+1.89,-d*.22,.83,.18,.86,mortar);
        B(g,w*.25,h+rise*.67+1.99,-d*.22,.36,.06,.4,iron);
      }
    }
    return g;
  }
  function castle(
    x: number,
    y: number,
    z: number,
    variant: "royal" | "tri",
    scale = 1,
    angle = 0,
  ) {
    const g = group(
      variant === "tri" ? "Tri-Tower Keep" : "Castle of Eldoria",
      x,
      y,
      z,
      angle,
      scale,
    );
    const roofMat = variant === "tri" ? blue : red;
    const radius = variant === "tri" ? 2.55 : 2.05,
      keepH = variant === "tri" ? 9.3 : 10.8;
    const footprint = variant === "tri" ? 12 : 16;
    B(g, 0, -0.6, 0, footprint + 3, 1.2, 11.5, mortar);
    B(g, 0, keepH * 0.37, 0, footprint - 3, keepH * 0.74, 7.8, stone);
    B(g, 0, keepH * 0.77, 0, footprint - 2, 0.45, 8.2, light);
    for (let x = -footprint / 2 + 1.7; x < footprint / 2 - 1.2; x += 1.4)
      for (const zz of [-3.9, 3.9])
        B(g, x, keepH * 0.82, zz, 0.78, 0.9, 0.75, stone);
    B(g, 0, 1.55, 4.0, 1.95, 3.05, 0.16, dark);
    const archShape = new T.Shape();
    archShape.moveTo(-0.98, 0);
    archShape.lineTo(-0.98, 1.7);
    archShape.absarc(0, 1.7, 0.98, Math.PI, 0, true);
    archShape.lineTo(0.98, 0);
    archShape.closePath();
    const arch = new T.Mesh(new T.ShapeGeometry(archShape), door);
    arch.position.set(0, 0.05, 4.12);
    g.add(arch);
    for (let k = -2; k <= 2; k++)
      B(g, k * 0.29, 1.24, 4.16, 0.035, 2.34, 0.03, dark);
    B(g, 0, 1.14, 4.17, 1.8, 0.09, 0.05, iron);
    // Forward flanking towers and one taller central tower; royal variant has rear pair.
    const towers =
      variant === "tri"
        ? [
            [-5.0, 2.8, 9.6],
            [5.0, 2.8, 9.6],
            [0, -2.4, 13.3],
          ]
        : [
            [-7, -3.8, 11],
            [7, -3.8, 11],
            [-7, 4.1, 9],
            [7, 4.1, 11],
            [0, -2.5, 14.8],
          ];
    for (const [tx, tz, h] of towers) {
      C(g, tx, h * 0.5, tz, radius, h, stone);
      C(g, tx, 0.4, tz, radius + 0.21, 0.8, mortar);
      for (let yy = 2; yy < h - 1; yy += 2.6) {
        C(g, tx, yy, tz, radius + 0.055, 0.12, mortar);
      }
      C(g, tx, h - 0.3, tz, radius + 0.26, 0.65, light);
      for (let k = 0; k < 8; k++) {
        const ang = (k * Math.PI) / 4;
        const xx = tx + Math.cos(ang) * radius,
          zz = tz + Math.sin(ang) * radius;
        B(g, xx, h - 1.4, zz, 0.28, 1.12, 0.13, iron, -ang + Math.PI / 2);
      }
      mesh(
        g,
        cone,
        roofMat,
        tx,
        h + radius * 0.95,
        tz,
        radius * 1.2,
        radius * 2.1,
        radius * 1.2,
      );
      C(g, tx, h + radius * 2.1, tz, 0.08, 0.75, dark);
      if (ctx.highRes) {
        for (const fraction of [.2,.44,.67])
          C(g,tx,h+radius*2.1*fraction,tz,radius*1.2*(1-fraction)+.03,.075,roofMat);
        C(g,tx,h+.10,tz,radius*1.19,.22,mortar);
        mesh(g,sphere,gold,tx,h+radius*2.1+.38,tz,.14,.14,.14);
      }
    }
    for (const tx of [-3, 3]) {
      B(g, tx, 4.2, 3.98, 0.83, 1.42, 0.16, iron);
      const flag = variant === "tri" ? red : gold;
      B(g, tx, 5.8, 4.15, 0.75, 2.1, 0.09, flag);
    }
    // ceremonial stair and gate courtyard
    for (let i = 0; i < 5; i++)
      B(
        g,
        0,
        -0.5 + i * 0.13,
        8.5 - i * 0.63,
        3.6,
        0.3 + i * 0.18,
        0.77,
        stone,
      );
    return g;
  }
  function watermill(
    x: number,
    y: number,
    z: number,
    scale = 1,
    angle = -Math.PI / 2,
  ) {
    const g = group("watermill", x, y, z, angle, scale);
    const childKit = landmarks(g, ctx, 18 + Math.floor(z * 3));
    childKit.timberHouse(0, 0, 0, 7.2, 6.7, 5.6, 0);
    const rotor = new T.Group();
    rotor.name = "animated waterwheel";
    rotor.userData.animated = true;
    // Wheel rim dips into the actual water surface at local Y=0.
    const axleHeight = Math.max(0.65, 3.3 - y / scale - 0.22);
    rotor.position.set(0, axleHeight, 4.2);
    g.add(rotor);
    const r = 3.3;
    for (const zz of [-0.55, 0.55]) {
      mesh(rotor, wheelRim, dark, 0, 0, zz, r, r, r);
      mesh(rotor, wheelRim, dark, 0, 0, zz, r * 0.83, r * 0.83, r * 0.83);
      for (let j = 0; j < 10; j++) {
        const t = (j * Math.PI) / 5;
        const sp = mesh(
          rotor,
          wheelSpoke,
          light,
          Math.cos(t) * r * 0.47,
          Math.sin(t) * r * 0.47,
          zz,
          1,
          r * 0.94,
          1,
        );
        sp.rotation.z = t - Math.PI / 2;
      }
    }
    for (let i = 0; i < 18; i++) {
      const t = (i * Math.PI) / 9;
      const paddle = B(
        rotor,
        Math.cos(t) * r * 0.98,
        Math.sin(t) * r * 0.98,
        0,
        0.58,
        0.24,
        1.4,
        door,
      );
      paddle.rotation.z = t - Math.PI / 2;
    }
    const axle = C(g, 0, axleHeight, 3.5, 0.34, 3.4, dark);
    axle.rotation.x = Math.PI / 2;
    ctx.addTick((t) => (rotor.rotation.z = -t * 0.48 + z * 0.1));
    B(g, 0, -0.42, 0, 7.05, 0.84, 6.65, stone);
    // wet stone millrace abutment
    B(g, -3.2, -0.25, 4.2, 1, 0.75, 3, stone);
    B(g, 3.2, -0.25, 4.2, 1, 0.75, 3, stone);
    return g;
  }
  function tent(x: number, y: number, z: number, s = 1, angle = 0) {
    const g = group("canvas tent", x, y, z, angle, s);
    const m = canvas[0];
    const slope = Math.atan2(2.5, 2);
    for (const side of [-1, 1]) {
      const sl = B(g, side, 1.34, 0, 3.2, 0.07, 4.5, m);
      sl.rotation.z = -side * slope;
    }
    for (const zz of [-2.2, 2.2])
      beam(g, V(0, 0, zz), V(0, 2.7, zz), 0.09, dark);
    B(g, 0, 0.1, 0, 3.7, 0.12, 4.3, soil);
    for (const zz of [-2.1, 2.1])
      for (const xx of [-1.9, 1.9])
        beam(g, V(xx, 1, zz), V(xx * 1.65, 0.05, zz * 1.2), 0.035, dark);
    return g;
  }
  function marketStall(x: number, y: number, z: number, i: number, angle = 0) {
    const g = group("market stall", x, y, z, angle);
    B(g, 0, 0.75, 0, 3.1, 0.36, 1.35, door);
    for (const xx of [-1.58, 1.58])
      for (const zz of [-0.75, 0.75]) B(g, xx, 1.6, zz, 0.11, 3.2, 0.11, dark);
    for (let k = 0; k < 7; k++) {
      const cloth = B(
        g,
        -1.5 + k * 0.5,
        3.05,
        0,
        0.5,
        0.1,
        2.25,
        canvas[k % 2 === 0 ? 0 : 1 + (i % 3)],
      );
      cloth.rotation.x = 0.1;
    }
    for (let k = 0; k < 6; k++) {
      const col = [crop, red, gold, light][(i + k) % 4];
      mesh(g, sphere, col, -1.2 + k * 0.47, 1.03, 0, 0.19, 0.14, 0.19);
    }
  }
  function fountain(x: number, y: number, z: number) {
    const g = group("ancient dwarven fountain", x, y, z);
    C(g, 0, 0.25, 0, 3.2, 0.5, stone);
    C(g, 0, 0.57, 0, 2.8, 0.18, water);
    C(g, 0, 0.7, 0, 0.74, 1.4, light);
    for (let i = 0; i < 12; i++) {
      let t = (i * Math.PI) / 6;
      B(
        g,
        Math.cos(t) * 2.98,
        0.67,
        Math.sin(t) * 2.98,
        0.87,
        0.42,
        0.4,
        light,
        -t + Math.PI / 2,
      );
    }
    B(g, 0, 1.6, 0, 1.2, 0.39, 1.0, stone);
    B(g, 0, 2.32, 0, 0.8, 1.15, 0.59, stone);
    mesh(g, sphere, stone, 0, 3.13, 0, 0.42, 0.49, 0.4);
    B(g, -0.45, 2.45, 0, 0.29, 0.95, 0.34, stone, 0.18);
    B(g, 0.45, 2.45, 0, 0.29, 0.95, 0.34, stone, -0.18);
    // Water arcs are deliberately stylistic; source fountain is independent of river.
    for (let i = 0; i < 4; i++) {
      let t = (i * Math.PI) / 2;
      const points = [];
      for (let j = 0; j <= 10; j++) {
        const f = j / 10;
        points.push(
          V(
            Math.cos(t) * f * 1.65,
            1.9 + 0.7 * Math.sin(f * Math.PI) - f * 1.35,
            Math.sin(t) * f * 1.65,
          ),
        );
      }
      const curve = new T.CatmullRomCurve3(points);
      mesh(
        g,
        new T.TubeGeometry(curve, 12, 0.046, 4, false),
        new T.MeshBasicMaterial({
          color: 0x9de4e4,
          transparent: true,
          opacity: 0.83,
        }),
        0,
        0,
        0,
        1,
        1,
        1,
      );
    }
    return g;
  }
  function farm(
    x: number,
    z: number,
    w: number,
    d: number,
    ground: Ground,
    angle = 0,
    kind: "wheat" | "vegetable" = "wheat",
  ) {
    const cos = Math.cos(angle),
      sin = Math.sin(angle);
    // Drape each furrow individually to the ground; no floating rectangular patch.
    const rows = Math.max(4, Math.floor(w / 0.88)),
      columns = Math.max(4, Math.ceil(d / 2.4));
    const groundMat = kind === "wheat" ? wheat : crop;
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < columns; j++) {
        const u = ((i + 0.5) * w) / rows - w / 2,
          v = ((j + 0.5) * d) / columns - d / 2;
        const xx = x + u * cos + v * sin,
          zz = z - u * sin + v * cos,
          yy = ground(xx, zz);
        if (yy < 0.2) continue;
        a.box(
          xx,
          yy + 0.1,
          zz,
          (w / rows) * 0.88,
          0.2,
          (d / columns) * 0.98,
          i % 4 === 0 ? soil : groundMat,
          angle,
        );
      }
  }
  function lighthouse(x: number, y: number, z: number, s = 1) {
    const g = group("La Furèh Lighthouse", x, y, z, 0, s);
    const body = new T.Mesh(new T.CylinderGeometry(1.0, 1.65, 9, ctx.highRes ? 40 : 12), light);
    body.position.y = 4.5;
    body.castShadow = true;
    g.add(body);
    C(g, 0, 8.85, 0, 1.6, 0.6, stone);
    C(
      g,
      0,
      9.65,
      0,
      0.85,
      1.3,
      new T.MeshStandardMaterial({
        color: 0xffcf67,
        emissive: 0xffaf37,
        emissiveIntensity: 1.2,
        roughness: 0.3,
      }),
    );
    for (let i = 0; i < 8; i++) {
      let t = (i * Math.PI) / 4;
      B(g, Math.cos(t) * 1.2, 9.7, Math.sin(t) * 1.2, 0.11, 1.65, 0.11, iron);
    }
    mesh(g, cone, red, 0, 11.05, 0, 1.55, 1.6, 1.55);
    B(g, 0, 1.0, 1.45, 0.7, 1.5, 0.1, door);
    for (let i = 0; i < 3; i++)
      B(g, 0, 3.2 + i * 1.6, 1.29 - i * 0.06, 0.34, 0.62, 0.08, iron);
    return g;
  }
  function hut(x: number, y: number, z: number, s = 1) {
    const g = group("thatched coastal hut", x, y, z, random() * 6, s);
    C(g, 0, 1.15, 0, 1.65, 2.3, door);
    mesh(g, cone, architectureMaterial(ctx, 0xc5a46a, "fabric"), 0, 3.05, 0, 2.1, 2.5, 2.1);
    B(g, 0, 1, 1.64, 0.7, 1.65, 0.12, dark);
    for (const xx of [-1.1, 1.1])
      for (const zz of [-1.1, 1.1]) C(g, xx, -0.14, zz, 0.1, 1.2, dark);
    return g;
  }
  function lookout(x: number, y: number, z: number, s = 1) {
    const g = group("lake lookout tower", x, y, z, 0, s);
    for (const xx of [-0.75, 0.75])
      for (const zz of [-0.75, 0.75]) {
        beam(g, V(xx, 0, zz), V(xx * 0.68, 4, zz * 0.68), 0.16, dark);
        beam(g, V(xx, 0, zz), V(-xx * 0.68, 3.8, zz * 0.68), 0.1, door);
      }
    B(g, 0, 4.1, 0, 2.15, 0.24, 2.15, dark);
    for (const xx of [-0.93, 0.93]) B(g, xx, 4.55, 0, 0.1, 0.7, 2.1, door);
    for (const zz of [-0.93, 0.93]) B(g, 0, 4.55, zz, 2.1, 0.7, 0.1, door);
    mesh(g, cone, gold, 0, 5.7, 0, 1.57, 1.55, 1.57);
    return g;
  }
  return {
    a,
    castle,
    timberHouse,
    watermill,
    tent,
    marketStall,
    fountain,
    farm,
    lighthouse,
    hut,
    lookout,
    group,
  };
}
