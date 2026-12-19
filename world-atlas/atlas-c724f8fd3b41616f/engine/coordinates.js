export const IDENTITY_FRAME = {
    origin: [0, 0, 0],
    yaw: 0,
    metersPerUnit: 1,
};
export function planToLocal(point, plan, elevation = 0) {
    return [
        (point[0] - plan.origin[0]) * plan.metersPerPixel,
        elevation,
        (point[1] - plan.origin[1]) * plan.metersPerPixel,
    ];
}
export function toParent(point, frame) {
    const [x, y, z] = point.map((n) => n * frame.metersPerUnit), c = Math.cos(frame.yaw), s = Math.sin(frame.yaw);
    return [
        frame.origin[0] + x * c + z * s,
        frame.origin[1] + y,
        frame.origin[2] - x * s + z * c,
    ];
}
export function fromParent(point, frame) {
    const x = point[0] - frame.origin[0], y = point[1] - frame.origin[1], z = point[2] - frame.origin[2], c = Math.cos(frame.yaw), s = Math.sin(frame.yaw), k = frame.metersPerUnit;
    return [(x * c - z * s) / k, y / k, (x * s + z * c) / k];
}
//# sourceMappingURL=coordinates.js.map