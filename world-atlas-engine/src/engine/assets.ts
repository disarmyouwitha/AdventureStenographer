import * as THREE from "three";
import { planToLocal, type PlanFrame } from "./coordinates.js";
import type { Vec2 } from "./types.js";
export const V = (x: number, y: number, z: number) =>
  new THREE.Vector3(x, y, z);
/** Deterministic, per-level procedural asset kit. No globals or renderer ownership. */
export function createAssets(
  root: THREE.Group,
  plan: PlanFrame,
  initialSeed = 38229,
  highRes = false,
) {
  let seed = initialSeed;
  function rng() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const random = (a: number, b: number) => a + (b - a) * rng(),
    pick = <T>(a: readonly T[]): T => a[Math.floor(rng() * a.length)],
    P = (x: number, z: number, y = 0) => V(...planToLocal([x, z], plan, y));
  const color = (c: THREE.ColorRepresentation) => new THREE.Color(c);
  function mat(
    c: THREE.ColorRepresentation,
    roughness = 0.9,
    other: THREE.MeshStandardMaterialParameters = {},
  ) {
    return new THREE.MeshStandardMaterial({ color: c, roughness, ...other });
  }
  // Separate the extra surface detail generator from layout randomness. The
  // same furniture, stock and ship wreckage remain in the same places.
  let surfaceSeed = 52349;
  function surfaceRandom() {
    surfaceSeed = (Math.imul(1664525, surfaceSeed) + 1013904223) >>> 0;
    return surfaceSeed / 4294967296;
  }
  function materialTexture(kind: "stone" | "wood" | "cloth" | "metal") {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1024;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#e9e9e9";
    context.fillRect(0, 0, 1024, 1024);
    const count = kind === "wood" ? 2200 : 18000;
    for (let i = 0; i < count; i++) {
      const x = surfaceRandom() * 1024, y = surfaceRandom() * 1024;
      const value = Math.round(135 + surfaceRandom() * 120);
      context.fillStyle = `rgba(${value},${value},${value},${0.08 + surfaceRandom() * 0.2})`;
      if (kind === "wood")
        context.fillRect(x, y, 1 + surfaceRandom() * 2, 12 + surfaceRandom() * 90);
      else if (kind === "metal")
        context.fillRect(x, y, 2 + surfaceRandom() * 18, 0.7);
      else
        context.fillRect(x, y, 1 + surfaceRandom() * (kind === "stone" ? 7 : 2), 1 + surfaceRandom() * 3);
    }
    if (kind === "cloth") {
      context.fillStyle = "rgba(42,42,42,.15)";
      for (let i = 0; i < 1024; i += 5) {
        context.fillRect(i, 0, .8, 1024);
        context.fillRect(0, i, 1024, .8);
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    return texture;
  }
  const wallM = mat("#b8a58a"),
    capM = mat("#c9b08a"),
    rockM = mat("#9b9e91"),
    woodM = mat("#78512f"),
    darkWood = mat("#4d392a"),
    lightWood = mat("#a88655"),
    iron = mat("#3b4444", 0.6, { metalness: 0.32 }),
    linen = mat("#d9d4bd"),
    straw = mat("#a48a54"),
    bone = mat("#c9c1a4"),
    brass = mat("#b08748", 0.45, { metalness: 0.5 });
  const stoneColors = [
      "#bdaf94",
      "#b5a38a",
      "#a6937a",
      "#c5b69e",
      "#a99b85",
      "#c9bc9e",
    ],
    woodColors = ["#705032", "#80593a", "#926b42", "#99734a", "#63442c"];
  if (highRes) {
    const stone = materialTexture("stone"), wood = materialTexture("wood"),
      cloth = materialTexture("cloth"), metal = materialTexture("metal");
    for (const [materials, texture, bump] of [
      [[wallM, capM, rockM], stone, 0.09],
      [[woodM, darkWood, lightWood], wood, 0.035],
      [[linen, straw], cloth, 0.018],
      [[iron, brass], metal, 0.025],
    ] as const)
      for (const material of materials) {
        material.map = texture;
        material.bumpMap = texture;
        material.bumpScale = bump;
      }
  }
  function beveledBox() {
    const face = new THREE.Shape();
    face.moveTo(-.45, -.45);
    face.lineTo(.45, -.45);
    face.lineTo(.45, .45);
    face.lineTo(-.45, .45);
    face.closePath();
    const geometry = new THREE.ExtrudeGeometry(face, {
      depth: .9, bevelThickness: .05, bevelSize: .05, bevelSegments: 2, steps: 1,
    });
    geometry.translate(0, 0, -.45);
    return geometry;
  }
  function rockGeometry(detail: number) {
    const geometry = new THREE.IcosahedronGeometry(1, detail);
    if (highRes) {
      const vertices = geometry.attributes.position;
      for (let i = 0; i < vertices.count; i++) {
        const x = vertices.getX(i), y = vertices.getY(i), z = vertices.getZ(i);
        const uneven = 1 + .07 * Math.sin(x * 11 + y * 5) * Math.cos(z * 9 - y * 8);
        vertices.setXYZ(i, x * uneven, y * uneven, z * uneven);
      }
      geometry.computeVertexNormals();
    }
    return geometry;
  }
  const boxGeo = highRes ? beveledBox() : new THREE.BoxGeometry(1, 1, 1),
    cylGeo = new THREE.CylinderGeometry(1, 1, 1, highRes ? 36 : 12),
    icoGeo = rockGeometry(highRes ? 2 : 0),
    octGeo = rockGeometry(highRes ? 3 : 1);
  const batches = new Map<
    string,
    {
      geo: THREE.BufferGeometry;
      material: THREE.Material;
      items: [THREE.Matrix4, THREE.ColorRepresentation | null][];
    }
  >();
  const dummy = new THREE.Object3D();
  function inst(
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    pos: THREE.Vector3,
    scale: [number, number, number],
    rotation: number | [number, number, number] = 0,
    col: THREE.ColorRepresentation | null = null,
  ) {
    const key = geo.uuid + material.uuid;
    let b = batches.get(key);
    if (!b) {
      b = { geo, material, items: [] };
      batches.set(key, b);
    }
    dummy.position.copy(pos);
    dummy.scale.set(...scale);
    if (Array.isArray(rotation)) dummy.rotation.set(...rotation);
    else dummy.rotation.set(0, rotation, 0);
    dummy.updateMatrix();
    b.items.push([dummy.matrix.clone(), col]);
  }
  const box = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    m: THREE.Material = woodM,
    r: number | [number, number, number] = 0,
    c: THREE.ColorRepresentation | null = null,
  ) => inst(boxGeo, m, V(x, y, z), [w, h, d], r, c);
  const cyl = (
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    m: THREE.Material = woodM,
    rot: number | [number, number, number] = 0,
    col: THREE.ColorRepresentation | null = null,
    rz = r,
  ) => inst(cylGeo, m, V(x, y, z), [r, h, rz], rot, col);
  function beam(
    a: THREE.Vector3,
    b: THREE.Vector3,
    w: number,
    d: number,
    m: THREE.Material = woodM,
    col: THREE.ColorRepresentation | null = null,
  ) {
    const v = b.clone().sub(a),
      mid = a.clone().add(b).multiplyScalar(0.5);
    dummy.position.copy(mid);
    dummy.scale.set(w, v.length(), d);
    dummy.quaternion.setFromUnitVectors(V(0, 1, 0), v.normalize());
    dummy.updateMatrix();
    const key = boxGeo.uuid + m.uuid;
    let batch = batches.get(key);
    if (!batch) {
      batch = { geo: boxGeo, material: m, items: [] };
      batches.set(key, batch);
    }
    batch.items.push([dummy.matrix.clone(), col]);
  }
  function addMesh(
    geo: THREE.BufferGeometry,
    material: THREE.Material | THREE.Material[],
    pos = V(0, 0, 0),
  ) {
    let m = new THREE.Mesh(geo, material);
    m.position.copy(pos);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
    return m;
  }
  function makeFloorTexture() {
    const can = document.createElement("canvas");
    can.width = highRes ? 2048 : 512;
    can.height = can.width;
    let ctx = can.getContext("2d")!;
    if (highRes) ctx.scale(4, 4);
    ctx.fillStyle = "#8f816c";
    ctx.fillRect(0, 0, 512, 512);
    for (let row = 0; row < 8; row++) {
      for (let x = -1; x < 9; x++) {
        let a = x * 64 + (row % 2) * 32,
          b = row * 64;
        const l = Math.floor(random(142, 186));
        ctx.fillStyle = "rgb(" + l + "," + (l - 13) + "," + (l - 32) + ")";
        ctx.fillRect(a + 1, b + 1, 62, 61);
        ctx.fillStyle = "rgba(245,229,187,.20)";
        ctx.fillRect(a + 2, b + 2, 61, 2);
        ctx.fillStyle = "rgba(65,53,40,.13)";
        ctx.fillRect(a + 1, b + 60, 62, 2);
        for (let n = 0; n < 12; n++) {
          let xx = a + random(2, 60),
            yy = b + random(3, 60);
          ctx.fillStyle =
            rng() > 0.5 ? "rgba(255,239,205,.065)" : "rgba(45,36,31,.075)";
          ctx.fillRect(xx, yy, random(2, 12), random(1, 4));
        }
        if (highRes) {
          for (let n = 0; n < 225; n++) {
            const xx = a + 2 + surfaceRandom() * 60, yy = b + 2 + surfaceRandom() * 60;
            ctx.fillStyle = surfaceRandom() > .5 ? "rgba(242,230,199,.18)" : "rgba(54,45,38,.16)";
            ctx.fillRect(xx, yy, .3 + surfaceRandom() * 1.7, .3 + surfaceRandom() * 1.2);
          }
          ctx.strokeStyle = "rgba(79,65,53,.23)";
          ctx.lineWidth = .35;
          ctx.beginPath();
          ctx.moveTo(a + 3, b + 5 + surfaceRandom() * 50);
          ctx.lineTo(a + 21, b + 7 + surfaceRandom() * 50);
          ctx.lineTo(a + 36, b + 5 + surfaceRandom() * 50);
          if (surfaceRandom() > .62) ctx.stroke();
        }
      }
    }
    const t = new THREE.CanvasTexture(can);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.repeat.set(0.075, 0.075);
    return t;
  }
  const floorTex = makeFloorTexture(),
    floorM = mat("#f4e6cf", 0.99, { map: floorTex, ...(highRes ? { bumpMap: floorTex, bumpScale: .065 } : {}) }),
    sideM = mat("#776655");
  function floor(points: readonly Vec2[], y = 0.5) {
    const shape = new THREE.Shape();
    points.forEach(([x, z], i) => {
      let q = P(x, z);
      i ? shape.lineTo(q.x, -q.z) : shape.moveTo(q.x, -q.z);
    });
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: y + 0.65,
      bevelEnabled: false,
    });
    geo.rotateX(-Math.PI / 2);
    let mesh = addMesh(geo, [floorM, sideM], V(0, -0.65, 0));
    return mesh;
  }
  function masonry(a: Vec2, b: Vec2, h = 2.6, th = 0.85, y = 0.55) {
    const q = P(...a),
      r = P(...b);
    let delta = r.clone().sub(q),
      len = delta.length();
    if (len < 0.15) return;
    let dir = delta.clone().normalize(),
      rot = -Math.atan2(dir.z, dir.x);
    const rows = Math.max(1, Math.round(h / 0.72)),
      rowH = h / rows;
    for (let j = 0; j < rows; j++) {
      const nominal = 1.65;
      let s = 0;
      while (s < len - 0.05) {
        let l = Math.min(
          len - s,
          j % 2 === 0 && s === 0
            ? nominal * 0.53
            : random(nominal * 0.8, nominal * 1.18),
        );
        const p = q.clone().addScaledVector(dir, s + l / 2);
        box(
          p.x,
          y + rowH * (j + 0.5),
          p.z,
          Math.max(0.06, l - 0.028),
          rowH - 0.025,
          th,
          wallM,
          rot,
          pick(stoneColors),
        );
        s += l;
      }
    }
    const mid = q.clone().add(r).multiplyScalar(0.5);
    box(mid.x, y + h + 0.12, mid.z, len + 0.04, 0.24, th + 0.2, capM, rot);
  }
  function pathWall(
    points: readonly Vec2[],
    h: number,
    th: number,
    closed = false,
  ) {
    for (let i = 1; i < points.length; i++)
      masonry(points[i - 1], points[i], h, th);
    if (closed) masonry(points.at(-1)!, points[0], h, th);
  }
  function wallGapped(a: Vec2, b: Vec2, h = 3.1, th = 0.9, gap = 3.0) {
    const q = P(...a),
      r = P(...b);
    let d = q.distanceTo(r);
    if (d < gap + 1) {
      masonry(a, b, h, th);
      return;
    }
    let f = gap / d,
      t = (1 - f) / 2;
    const lerp = (u: number): Vec2 => [
      a[0] + (b[0] - a[0]) * u,
      a[1] + (b[1] - a[1]) * u,
    ];
    masonry(a, lerp(t), h, th);
    masonry(lerp(1 - t), b, h, th);
  }
  function gate(px: number, pz: number, width = 7.3, height = 5.4) {
    const p = P(px, pz),
      r = width * 0.5;
    const base = 0.58,
      straight = height - r;
    for (let side of [-1, 1])
      for (let j = 0; j < 3; j++)
        box(
          p.x + side * r,
          base + ((j + 0.5) * straight) / 3,
          p.z,
          0.8,
          straight / 3 - 0.025,
          1.15,
          wallM,
          0,
          pick(stoneColors),
        );
    const segments = highRes ? 28 : 12;
    for (let k = 0; k < segments; k++) {
      let a = (Math.PI * k) / segments,
        b = (Math.PI * (k + 1)) / segments;
      let A = V(p.x + r * Math.cos(a), base + straight + r * Math.sin(a), p.z),
        B = V(p.x + r * Math.cos(b), base + straight + r * Math.sin(b), p.z);
      beam(A, B, 0.82, 1.15, capM);
    }
    for (let x = -r + 0.38; x < r - 0.3; x += 0.57) {
      let y = straight + Math.sqrt(Math.max(0, (r - 0.4) ** 2 - x * x));
      box(p.x + x, base + y / 2, p.z, 0.55, y, 0.44, darkWood);
    }
    for (let j = 0; j < 3; j++)
      box(
        p.x,
        base + 0.55 + j * 0.78,
        p.z - 0.28,
        width - 0.72,
        0.18,
        0.17,
        brass,
      );
    for (let side of [-1, 1]) {
      box(
        p.x + side * (r - 0.48),
        base + straight * 0.5,
        p.z - 0.32,
        0.18,
        straight,
        0.14,
        brass,
      );
      cyl(p.x + side * (r - 0.42), base + 1.5, p.z - 0.42, 0.17, 0.1, iron, [
        Math.PI / 2,
        0,
        0,
      ]);
    }
  }
  const barrelGeo = highRes ? new THREE.LatheGeometry([
    new THREE.Vector2(.51, -.75), new THREE.Vector2(.56, -.65),
    new THREE.Vector2(.63, -.35), new THREE.Vector2(.66, 0),
    new THREE.Vector2(.63, .35), new THREE.Vector2(.56, .65),
    new THREE.Vector2(.51, .75),
  ], 36) : undefined;
  function barrel(x: number, z: number, s = 1, y = 0.58) {
    if (barrelGeo) inst(barrelGeo, woodM, V(x, y + .75 * s, z), [s, s, s]);
    else {
      cyl(x, y + 0.75 * s, z, 0.56 * s, 1.5 * s, darkWood);
      cyl(x, y + 0.75 * s, z, 0.64 * s, 1.25 * s, woodM);
    }
    cyl(x, y + 1.51 * s, z, 0.51 * s, 0.08 * s, lightWood);
    for (let dy of [0.25, 1.19])
      cyl(x, y + dy * s, z, 0.66 * s, 0.12 * s, iron);
    if (highRes) {
      for (let i = 0; i < 6; i++) {
        const q = (i - 2.5) * .17 * s;
        box(x + q, y + 1.558 * s, z, .012 * s, .012 * s,
          2 * Math.sqrt((.50 * s) ** 2 - q * q), darkWood);
      }
      cyl(x, y + .75 * s, z, .67 * s, .08 * s, iron);
    }
  }
  function crate(x: number, z: number, s = 1, r = 0, y = 0.58) {
    box(x, y + s * 0.46, z, s, s * 0.92, s, woodM, r, pick(woodColors));
    for (let u of [-1, 1]) {
      let dx = Math.cos(r) * u * s * 0.39,
        dz = -Math.sin(r) * u * s * 0.39;
      box(
        x + dx,
        y + s * 0.93,
        z + dz,
        0.12 * s,
        0.09 * s,
        s * 1.04,
        lightWood,
        r,
      );
    }
    box(x, y + s * 0.98, z, s * 1.04, 0.08 * s, 0.11 * s, darkWood, r);
    if (highRes) {
      for (let i = -1; i <= 1; i++) {
        const offset = i * s * .23;
        box(x + Math.cos(r) * offset, y + s * .925, z - Math.sin(r) * offset,
          .012 * s, .012 * s, s * .91, darkWood, r);
      }
    }
  }
  function stock(px: number, pz: number, n = 4) {
    let p = P(px, pz);
    for (let i = 0; i < n; i++) {
      let x = p.x + random(-1.7, 1.7),
        z = p.z + random(-1.7, 1.7);
      rng() < 0.5
        ? barrel(x, z, random(0.72, 1.05))
        : crate(x, z, random(0.65, 1.05), random(0, Math.PI));
    }
  }
  function bed(px: number, pz: number, ang = 0) {
    let p = P(px, pz);
    const loc = (x: number, z: number): Vec2 => [
      p.x + x * Math.cos(ang) + z * Math.sin(ang),
      p.z - x * Math.sin(ang) + z * Math.cos(ang),
    ];
    box(p.x, 0.92, p.z, 2.18, 0.56, 4.05, darkWood, ang);
    box(p.x, 1.28, p.z, 1.92, 0.23, 3.65, linen, ang);
    let [x, z] = loc(0, -1.2);
    box(x, 1.46, z, 1.8, 0.27, 0.73, linen, ang);
    [x, z] = loc(0, 0.85);
    box(x, 1.44, z, 1.96, 0.1, 1.96, matBlanket, ang);
    for (let dx of [-0.94, 0.94])
      for (let dz of [-1.8, 1.8]) {
        const [a, b] = loc(dx, dz);
        box(a, 0.92, b, 0.19, 0.75, 0.19, woodM, ang);
      }
  }
  const matBlanket = mat("#8e957c"),
    matSick = mat("#cabfa4");
  function table(px: number, pz: number, s = 1) {
    let p = P(px, pz);
    cyl(p.x, 1.85, p.z, 1.7 * s, 0.2, woodM);
    cyl(p.x, 1.15, p.z, 0.25, 0.95, darkWood);
    for (let i = 0; i < 6; i++) {
      let a = (i * Math.PI) / 3;
      let x = p.x + 2.14 * s * Math.cos(a),
        z = p.z + 2.14 * s * Math.sin(a);
      box(x, 1.02, z, 0.75, 0.17, 0.75, lightWood, -a);
      box(x, 0.76, z, 0.17, 0.58, 0.17, darkWood, -a);
      cyl(
        p.x + Math.cos(a) * 1.08 * s,
        1.98,
        p.z + Math.sin(a) * 1.08 * s,
        0.19,
        0.06,
        matSick,
      );
    }
  }
  function bench(px: number, pz: number, a = 0, s = 1) {
    let p = P(px, pz);
    box(p.x, 1.55, p.z, 3.2 * s, 0.18, 1.35, woodM, a);
    for (let o of [-1, 1])
      box(
        p.x + Math.cos(a) * o * 1.25 * s,
        1.07,
        p.z - Math.sin(a) * o * 1.25 * s,
        0.2,
        0.8,
        1.15,
        darkWood,
        a,
      );
    for (let j = 0; j < 4; j++)
      box(
        p.x + random(-0.85, 0.85),
        1.7,
        p.z + random(-0.35, 0.35),
        random(0.13, 0.5),
        0.12,
        0.11,
        iron,
        a + random(-0.4, 0.4),
      );
  }
  function anvil(px: number, pz: number) {
    let p = P(px, pz);
    cyl(p.x, 1.05, p.z, 0.67, 0.95, darkWood);
    box(p.x, 1.72, p.z, 0.89, 0.36, 1.38, iron);
    box(p.x, 1.98, p.z, 1.5, 0.25, 1.4, iron);
    const cone = new THREE.ConeGeometry(0.48, 1.0, 4);
    let m = addMesh(cone, iron, V(p.x + 1.02, 1.96, p.z));
    m.rotation.z = -Math.PI / 2;
  }
  function ship(
    px: number,
    pz: number,
    angle: number,
    length = 13,
    width = 5.6,
    broken = false,
  ) {
    const p = P(px, pz);
    const tr = (x: number, y: number, z: number) =>
      V(
        p.x + x * Math.cos(angle) + z * Math.sin(angle),
        y,
        p.z - x * Math.sin(angle) + z * Math.cos(angle),
      );
    beam(
      tr(0, 0.87, -length * 0.47),
      tr(0, 0.87, length * 0.47),
      0.33,
      0.32,
      darkWood,
    );
    let count = broken ? 7 : 9;
    for (let k = 0; k < count; k++) {
      let tz = -length * 0.42 + (k * length * 0.84) / (count - 1),
        f = Math.pow(Math.max(0.07, Math.cos((tz / length) * Math.PI)), 0.62);
      for (let sign of [-1, 1]) {
        if (broken && rng() < 0.13) continue;
        let a = tr(0, 0.97, tz),
          b = tr(sign * width * 0.32 * f, 1.75, tz),
          c = tr(sign * width * 0.5 * f, 2.75, tz);
        if (highRes) {
          const rib = new THREE.CatmullRomCurve3([a, b, c]);
          const points = rib.getPoints(5);
          for (let i = 1; i < points.length; i++)
            beam(points[i - 1], points[i], .24, .24, i < 3 ? woodM : lightWood);
          // Visible iron fastening heads on the join between the lower and
          // upper frames, repeated through the same instancing batches.
          inst(icoGeo, iron, b, [.095, .095, .095]);
        } else {
          beam(a, b, 0.26, 0.26, woodM);
          beam(b, c, 0.24, 0.24, lightWood);
        }
        if (k > 0 && (!broken || rng() > 0.25)) {
          let prev = tz - (length * 0.84) / (count - 1),
            f2 = Math.pow(
              Math.max(0.07, Math.cos((prev / length) * Math.PI)),
              0.62,
            );
          beam(
            tr(sign * width * 0.5 * f2, 2.75, prev),
            c,
            0.22,
            0.22,
            darkWood,
          );
          if (highRes)
            beam(tr(sign * width * .32 * f2, 1.75, prev), b, .16, .18, woodM);
        }
      }
    }
    for (let sign of [-1, 1]) {
      beam(
        tr(sign * width * 0.31, 1.03, -length * 0.42),
        tr(sign * width * 0.31, 1.03, length * 0.42),
        0.25,
        0.4,
        woodM,
      );
      for (let k = 0; k < 4; k++) {
        let tz = -length * 0.37 + k * length * 0.24;
        beam(
          tr(-width * 0.5, 0.59, tz),
          tr(width * 0.5, 0.59, tz),
          0.35,
          0.4,
          darkWood,
        );
      }
    }
  }
  function timber(
    px: number,
    pz: number,
    len: number,
    ang: number,
    base = 0.17,
  ) {
    let p = P(px, pz);
    box(p.x, base, p.z, 0.3, 0.28, len, darkWood, ang, pick(woodColors));
  }
  function rock(
    x: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    y: number,
    shade: THREE.ColorRepresentation,
  ) {
    inst(
      rng() < 0.5 ? icoGeo : octGeo,
      rockM,
      V(x, y, z),
      [sx, sy, sz],
      [random(-0.25, 0.25), random(0, 6.28), random(-0.25, 0.25)],
      shade,
    );
  }
  const rockPalette = [
    "#3b4848",
    "#434d49",
    "#4c514c",
    "#5f6051",
    "#5f5b4d",
    "#333e40",
  ];
  const lightFlames: [THREE.Mesh, THREE.PointLight | null, number][] = [];
  const flameM = new THREE.MeshBasicMaterial({ color: 0xffc25f }),
    glowM = new THREE.MeshBasicMaterial({
      color: 0xffcf85,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
  function lamp(px: number, pz: number, light = false) {
    const p = P(px, pz);
    box(p.x, 1.1, p.z, 0.26, 1.1, 0.26, iron);
    cyl(p.x, 1.72, p.z, 0.34, 0.18, iron);
    let m = addMesh(
      new THREE.IcosahedronGeometry(0.26, highRes ? 3 : 1),
      flameM,
      V(p.x, 2.05, p.z),
    );
    m.scale.y = 1.7;
    const g = addMesh(
      new THREE.SphereGeometry(0.58, highRes ? 24 : 10, highRes ? 16 : 8),
      glowM,
      V(p.x, 1.97, p.z),
    );
    g.castShadow = false;
    g.receiveShadow = false;
    m.castShadow = false;
    if (light) {
      const l = new THREE.PointLight(0xffa84d, 22, 15, 1.6);
      l.position.set(p.x, 3, p.z);
      root.add(l);
      lightFlames.push([m, l, rng() * 6.28]);
    } else lightFlames.push([m, null, rng() * 6.28]);
  }
  function water(
    waterPts: readonly Vec2[],
    camera: THREE.PerspectiveCamera,
    fogColor: THREE.ColorRepresentation,
  ) {
    const waterShape = new THREE.Shape();
    waterPts.forEach(([x, z], i) => {
      const p = P(x, z);
      i ? waterShape.lineTo(p.x, -p.z) : waterShape.moveTo(p.x, -p.z);
    });
    const waterGeo = new THREE.ShapeGeometry(waterShape);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        fogCol: { value: new THREE.Color(fogColor) },
        cam: { value: camera.position },
      },
      vertexShader: `
varying vec3 vWorld; void main(){ vec4 wp=modelMatrix*vec4(position,1.); vWorld=wp.xyz;gl_Position=projectionMatrix*viewMatrix*wp;}`,
      fragmentShader: `
uniform float time; uniform vec3 fogCol;uniform vec3 cam;varying vec3 vWorld;
float waves(vec2 p){return sin(p.x*.73+p.y*1.26+time*.95)*.36+sin(p.x*1.4-p.y*.65+time*.66)*.27+sin(p.x*2.11+p.y*1.5-time*1.12)*.16+sin(p.x*3.8-p.y*.9+time*.71)*.085;}
void main(){vec2 p=vWorld.xz;float w=waves(p);float dx=waves(p+vec2(.075,0.))-w;float dy=waves(p+vec2(0.,.075))-w;vec3 n=normalize(vec3(-dx*1.8,1.,-dy*1.8));vec3 view=normalize(cam-vWorld);float spec=pow(max(dot(reflect(normalize(vec3(-.5,-1.,.35)),n),view),0.),20.);float fres=pow(1.-max(dot(n,view),0.),3.);vec3 col=mix(vec3(.008,.095,.108),vec3(.018,.28,.25),smoothstep(-.3,.75,w));col+=spec*.24;col=mix(col,vec3(.10,.23,.22),fres*.40);float fil=pow(max(0.,sin(w*12.+p.x*.09)),18.)*.019;col+=fil;float f=1.-exp(-pow(length(cam-vWorld)*.0036,2.));gl_FragColor=vec4(mix(col,fogCol,f),1.); #include <tonemapping_fragment>
#include <colorspace_fragment>
}`.replace(" #include", "\n#include"),
    });
    const water = addMesh(waterGeo, waterMat, V(0, -0.1, 0));
    water.receiveShadow = false;
    water.castShadow = false;
    return (time: number) => {
      waterMat.uniforms.time.value = time;
    };
  }
  function finish() {
    for (const { geo, material, items } of batches.values()) {
      const mesh = new THREE.InstancedMesh(geo, material, items.length);
      items.forEach(([m, col], i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, col ? color(col) : new THREE.Color(1, 1, 1));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
    }
    batches.clear();
  }
  function tick(time: number) {
    for (const [m, l, phase] of lightFlames) {
      const f =
        1 +
        0.13 * Math.sin(time * 5.4 + phase) +
        0.07 * Math.sin(time * 11.8 + phase * 2);
      m.scale.y = 1.65 * f;
      if (l) l.intensity = 22 * f;
    }
  }
  return {
    P,
    random,
    rng,
    pick,
    mat,
    box,
    cyl,
    beam,
    addMesh,
    floor,
    masonry,
    pathWall,
    wallGapped,
    gate,
    barrel,
    crate,
    stock,
    bed,
    table,
    bench,
    anvil,
    ship,
    timber,
    rock,
    rockPalette,
    lamp,
    water,
    finish,
    tick,
    woodM,
    darkWood,
    lightWood,
    iron,
  };
}
