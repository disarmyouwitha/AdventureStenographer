import * as T from "three";
import { rasterizePolitics } from "./political-math.js";
// A terrain-conforming, optional layer. Share the relief geometry, including
// every refined child mesh, so the boundaries remain attached while orbiting.
export function buildPoliticalLayer(root, s, def) {
    const bitmap = rasterizePolitics(def, s);
    const texture = new T.DataTexture(bitmap.data, bitmap.width, bitmap.height, T.RGBAFormat);
    texture.colorSpace = T.SRGBColorSpace;
    texture.magFilter = T.LinearFilter;
    texture.minFilter = T.LinearFilter;
    texture.needsUpdate = true;
    const material = new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        uniforms: {
            politics: { value: texture },
            extent: { value: new T.Vector2(...s.size) },
        },
        vertexShader: `varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `uniform sampler2D politics;uniform vec2 extent;varying vec3 p;
      void main(){if(p.y<=0.025)discard;vec4 v=texture2D(politics,p.xz/extent+0.5);
      if(v.a<0.01)discard;gl_FragColor=v;
      #include <colorspace_fragment>
      }`,
    });
    const group = new T.Group();
    group.name = "layer:" + def.id;
    group.visible = false;
    for (const child of root.children) {
        if (child instanceof T.Mesh && child.userData.reliefSurface) {
            const mesh = new T.Mesh(child.geometry, material);
            mesh.renderOrder = 2;
            group.add(mesh);
        }
    }
    root.add(group);
    return group;
}
//# sourceMappingURL=political-layer.js.map