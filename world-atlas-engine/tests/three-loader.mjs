// The browser uses an import map for the checked-in Three.js distribution.
// Resolve the same version in headless scene construction tests.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "three")
    return {
      url: new URL("../dist/vendor/three.module.js", import.meta.url).href,
      shortCircuit: true,
    };
  if (specifier === "three/addons/controls/OrbitControls.js") return {url:new URL("../dist/vendor/OrbitControls.js", import.meta.url).href,shortCircuit:true};
  return nextResolve(specifier, context);
}
