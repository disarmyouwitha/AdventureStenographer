import * as T from "three";
// Bake repeated static prop geometry into GPU instances. Animated subtrees and
// already-instanced, translucent or multi-material geometry remain independent.
export function batchStaticMeshes(root) {
    const groups = new Map();
    root.updateWorldMatrix(true, true);
    root.traverse((node) => {
        if (!(node instanceof T.Mesh) ||
            node instanceof T.InstancedMesh ||
            Array.isArray(node.material) ||
            node.material.transparent ||
            node.material instanceof T.ShaderMaterial)
            return;
        for (let p = node; p && p !== root; p = p.parent)
            if (p.userData.animated)
                return;
        const key = [
            node.geometry.uuid,
            node.material.uuid,
            +node.castShadow,
            +node.receiveShadow,
        ].join(":");
        const list = groups.get(key) ?? [];
        list.push(node);
        groups.set(key, list);
    });
    const inv = root.matrixWorld.clone().invert();
    for (const list of groups.values()) {
        if (list.length < 3)
            continue;
        const first = list[0], material = first.material;
        const inst = new T.InstancedMesh(first.geometry, material, list.length);
        inst.castShadow = first.castShadow;
        inst.receiveShadow = first.receiveShadow;
        for (let i = 0; i < list.length; i++) {
            inst.setMatrixAt(i, inv.clone().multiply(list[i].matrixWorld));
            list[i].removeFromParent();
        }
        inst.computeBoundingSphere();
        root.add(inst);
    }
}
//# sourceMappingURL=instancing.js.map