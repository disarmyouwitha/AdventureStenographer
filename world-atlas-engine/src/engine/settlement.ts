import * as T from "three";
import { rng } from "./terrain.js";
import type { SceneBuildContext } from "./types.js";
import { architectureMaterial } from "./architectural-textures.js";
export function settlement(root: T.Group, ctx: SceneBuildContext, seed = 31) {
  const rnd = rng(seed);
  const stone = [0xd1c6ac, 0xc0b69d, 0xb3a38a, 0xe2d0b1].map(c => architectureMaterial(ctx, c, "masonry"));
  const roofs = [0x9e5136, 0x865043, 0x9c7654, 0x5b7274, 0x777264].map(c => architectureMaterial(ctx, c, "tiles"));
  const wood = architectureMaterial(ctx, 0x694c35, "timber"),
    iron = new T.MeshStandardMaterial({color: 0x2c3635, roughness: .88}),
    canvas = architectureMaterial(ctx, 0xe6d4ad, "fabric");
  const unitBox = new T.BoxGeometry(1, 1, 1);
  const unitCyl = new T.CylinderGeometry(1, 1, 1, ctx.highRes ? 32 : 12);
  const unitCone = new T.ConeGeometry(1, 1, ctx.highRes ? 40 : 12);
  const shape = new T.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0, 1);
  shape.closePath();
  const unitRoof = new T.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: false,
  });
  unitRoof.translate(0, 0, -0.5);
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    m: T.Material,
    rot = 0,
    parent: T.Object3D = root,
  ) {
    const obj = new T.Mesh(unitBox, m);
    obj.position.set(x, y, z);
    obj.scale.set(w, h, d);
    obj.rotation.y = rot;
    obj.castShadow = true;
    obj.receiveShadow = true;
    parent.add(obj);
    return obj;
  }
  function cylinder(
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    m: T.Material,
    parent: T.Object3D = root,
  ) {
    const obj = new T.Mesh(unitCyl, m);
    obj.position.set(x, y, z);
    obj.scale.set(r, h, r);
    obj.castShadow = true;
    obj.receiveShadow = true;
    parent.add(obj);
    return obj;
  }
  function roof(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    m: T.Material,
    parent: T.Object3D,
  ) {
    const mesh = new T.Mesh(unitRoof, m);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.castShadow = true;
    parent.add(mesh);
  }
  function house(
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    h: number,
    a = 0,
    style: "house" | "rubble" | "fortified" = "house",
  ) {
    const g = new T.Group();
    g.position.set(x, y, z);
    g.rotation.y = a;
    root.add(g);
    if (style === "rubble") {
      box(0, 0.12, 0, w * 0.91, 0.23, d * 0.91, iron, 0, g);
      const len = Math.min(w, d);
      for (let i = 0; i < 31; i++) {
        const r = 0.35 + rnd() * Math.min(2.3, len * 0.27);
        box(
          (rnd() - 0.5) * w,
          0.2 + rnd() * 0.8,
          (rnd() - 0.5) * d,
          r,
          r * 0.55,
          r * 0.8,
          stone[i % 4],
          rnd() * 3,
          g,
        );
      }
      return g;
    }
    const walls = stone[Math.floor(rnd() * stone.length)];
    box(0, h / 2, 0, w, h, d, walls, 0, g);
    box(0, 0.2, 0, w + 0.22, 0.4, d + 0.22, stone[1], 0, g);
    roof(
      0,
      h,
      0,
      w + 0.5,
      Math.min(w, d) * 0.39,
      d + 0.5,
      roofs[Math.floor(rnd() * roofs.length)],
      g,
    );
    box(w * 0.24, h + 0.85, 0, 0.48, 1.7, 0.55, stone[2], 0, g);
    if (ctx.highRes) {
      box(w * .24, h + 1.68, 0, .72, .17, .75, stone[1], 0, g);
      box(w * .24, h + 1.78, 0, .32, .04, .34, iron, 0, g);
      for (const side of [-1, 1]) {
        box(side * w * .51, h - .06, 0, .15, .19, d + .48, wood, 0, g);
        if (side === 1) box(0, h + Math.min(w,d) * .39, 0, .15, .14, d + .55, roofs[0], 0, g);
        for (const end of [-1, 1]) {
          box(side * (w / 2 + .025), h * .67, end * d * .22, .05, .8, .8, wood, 0, g);
          box(side * (w / 2 + .06), h * .67, end * d * .22, .04, .62, .58, iron, 0, g);
          box(side * (w / 2 + .09), h * .67 - .36, end * d * .22, .18, .12, .96, stone[1], 0, g);
        }
      }
    }
    const ny = Math.max(1, Math.floor(w / 2.4));
    for (let i = 0; i < ny; i++) {
      const xv = (w * (i + 1)) / (ny + 1) - w / 2;
      box(xv, h * 0.72, d / 2 + 0.018, 0.62, 0.8, 0.05, wood, 0, g);
      box(xv, h * 0.72, -d / 2 - 0.018, 0.62, 0.8, 0.05, iron, 0, g);
      box(xv, h * 0.72, d / 2 + 0.051, 0.065, 0.84, 0.035, stone[0], 0, g);
      if (ctx.highRes) for (const side of [-1, 1]) {
        box(xv, h * .72 - .45, side * (d / 2 + .10), .86, .12, .25, stone[1], 0, g);
        box(xv, h * .72 + .43, side * (d / 2 + .08), .84, .13, .20, stone[1], 0, g);
      }
    }
    box(0, 0.75, d / 2 + 0.04, 0.78, 1.5, 0.09, wood, 0, g);
    if (ctx.highRes) {
      for (const side of [-1,1]) box(side * .43,.8,d / 2 + .08,.11,1.6,.14,stone[1],0,g);
      box(0,1.6,d / 2 + .10,1,.14,.19,stone[1],0,g);
      box(0,.08,d / 2 + .24,1.1,.16,.55,stone[2],0,g);
    }
    if (style === "fortified") {
      for (let i = 0; i < 5; i++)
        box(
          -w * 0.4 + i * w * 0.2,
          0.58,
          d / 2 + 0.5,
          0.18,
          1.15,
          0.24,
          wood,
          0,
          g,
        );
      box(0, 0.76, d / 2 + 0.5, w, 0.17, 0.18, wood, 0, g);
    }
    return g;
  }
  function tower(x: number, y: number, z: number, r: number, h: number) {
    cylinder(x, y + h / 2, z, r, h, stone[0]);
    cylinder(x, y + h - 0.25, z, r + 0.45, 0.8, stone[1]);
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      box(
        x + Math.cos(a) * r,
        y + h + 0.4,
        z + Math.sin(a) * r,
        1.15,
        1.0,
        1.15,
        stone[0],
        -a,
      );
    }
  }
  function windmill(x: number, y: number, z: number, r = 3, h = 18, angle = 0) {
    const g = new T.Group();
    g.position.set(x, y, z);
    g.rotation.y = angle;
    root.add(g);
    const body = new T.Mesh(
      new T.CylinderGeometry(r * 0.72, r, h, ctx.highRes ? 40 : 16),
      stone[0],
    );
    body.position.y = h / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    const cap = new T.Mesh(unitCone, roofs[0]);
    cap.position.y = h + 2;
    cap.scale.set(r * 0.94, 4.5, r * 0.94);
    cap.castShadow = true;
    g.add(cap);
    if (ctx.highRes) {
      for (const fraction of [.045,.32,.64,.95]) {
        const bandRadius = r * (1 - fraction * .28);
        cylinder(0,h*fraction,0,bandRadius+.10,.15,stone[1],g);
      }
      for (let j = 0; j < 3; j++)
        for (const side of [-1,1])
          box(side*.43,3+j*4,r*(1-j*.04)+.04,.14,1.6,.13,stone[1],0,g);
    }
    for (let j = 0; j < 3; j++)
      box(0, 3 + j * 4, r * (1 - j * 0.04) + 0.02, 0.7, 1.25, 0.08, iron, 0, g);
    const rotor = new T.Group();
    rotor.userData.animated = true;
    rotor.position.set(0, h - 2, r * 0.9 + 0.1);
    g.add(rotor);
    const hub = new T.Mesh(new T.SphereGeometry(0.85, ctx.highRes ? 24 : 12, ctx.highRes ? 16 : 8), wood);
    rotor.add(hub);
    for (let i = 0; i < 4; i++) {
      const blade = new T.Group();
      blade.rotation.z = (i * Math.PI) / 2;
      rotor.add(blade);
      box(0, 5, 0, 0.24, 11, 0.23, wood, 0, blade);
      box(0.8, 6.3, 0, 1.75, 7.0, 0.08, canvas, 0, blade);
      for (let t = 0; t < 6; t++)
        box(0.7, 3.1 + t * 1.2, 0.1, 2.0, 0.095, 0.15, wood, 0, blade);
      box(1.7, 6.3, 0.08, 0.12, 7.5, 0.14, wood, 0, blade);
    }
    ctx.addTick((t) => (rotor.rotation.z = t * 0.48 + angle));
  }
  function dock(x: number, y: number, z: number, w: number, d: number, a = 0) {
    const g = new T.Group();
    g.position.set(x, y, z);
    g.rotation.y = a;
    root.add(g);
    box(0, 0.22, 0, w, 0.44, d, wood, 0, g);
    for (let i = -d / 2; i < d / 2; i += 1.0)
      box(0, 0.46, i, w, 0.09, 0.07, stone[2], 0, g);
    for (const side of [-1, 1])
      for (let i = -d / 2; i <= d / 2; i += 3)
        cylinder(side * w * 0.43, -0.35, i, 0.16, 1.9, wood, g);
  }
  function boat(
    x: number,
    y: number,
    z: number,
    len: number,
    a: number,
    sail = true,
  ) {
    const g = new T.Group();
    g.userData.animated = true;
    g.position.set(x, y, z);
    g.rotation.y = a;
    root.add(g);
    const hull = new T.Mesh(new T.SphereGeometry(1, ctx.highRes ? 36 : 14, ctx.highRes ? 20 : 8), wood);
    hull.scale.set(len * 0.18, len * 0.08, len * 0.5);
    g.add(hull);
    box(0, len * 0.045, 0, len * 0.29, 0.12, len * 0.72, stone[2], 0, g);
    if (sail) {
      const mast = len * 0.7;
      cylinder(0, mast / 2, 0, 0.09, mast, wood, g);
      box(0, mast * 0.7, 0, len * 0.55, 0.11, 0.1, wood, 0, g);
      box(0, mast * 0.51, 0.1, len * 0.53, mast * 0.49, 0.065, canvas, 0, g);
    }
    const by = y;
    ctx.addTick((t) => {
      g.position.y = by + Math.sin(t * 1.2 + x) * 0.12;
      g.rotation.z = Math.sin(t * 0.8 + z) * 0.035;
    });
  }
  function road(a: [number, number], b: [number, number], y: number, w = 3) {
    const dx = b[0] - a[0],
      dz = b[1] - a[1];
    box(
      (a[0] + b[0]) / 2,
      y,
      (a[1] + b[1]) / 2,
      w,
      0.045,
      Math.hypot(dx, dz),
      stone[2],
      Math.atan2(dx, dz),
    );
  }
  function fire(x: number, y: number, z: number) {
    const g = new T.Group();
    g.userData.animated = true;
    g.position.set(x, y, z);
    root.add(g);
    const flame = new T.Mesh(
      new T.ConeGeometry(1.35, 4.2, 7),
      new T.MeshBasicMaterial({ color: 0xff9d35 }),
    );
    flame.position.y = 1;
    g.add(flame);
    const smokeMat = new T.MeshBasicMaterial({
      color: 0x675b50,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    const smoke = Array.from({ length: 5 }, () => {
      const p = new T.Mesh(new T.IcosahedronGeometry(1, 1), smokeMat);
      g.add(p);
      return p;
    });
    ctx.addTick((t) => {
      flame.scale.set(
        0.75 + Math.sin(t * 7 + x) * 0.25,
        0.9 + Math.sin(t * 6 + z) * 0.27,
        0.9,
      );
      smoke.forEach((p, i) => {
        let a = (t * 0.35 + i * 0.2) % 1;
        p.position.set(a * 3, 3 + a * 13, Math.sin(a * 2 + i) * 0.9);
        p.scale.setScalar(0.85 + a * 3.8);
      });
    });
  }
  return {
    box,
    cylinder,
    house,
    tower,
    windmill,
    dock,
    boat,
    road,
    fire,
    stone,
    wood,
    roofs,
    random: rnd,
  };
}
