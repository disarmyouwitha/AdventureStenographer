import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { v } from "./scene-manager.js";
export class CameraController {
    onChange;
    canMove;
    camera = new THREE.PerspectiveCamera(43, innerWidth / innerHeight, 0.12, 420);
    controls;
    mode = "explore";
    tourRunning = false;
    tourTime = 0;
    tourCaption = "";
    transition;
    path;
    targets;
    tour;
    keys = new Set();
    minHeight = 2.3;
    home;
    elevation = 0;
    surface = false;
    interactionRevision = 0;
    get transitioning() { return !!this.transition; }
    constructor(canvas, onChange, canMove) {
        this.onChange = onChange;
        this.canMove = canMove;
        this.controls = new OrbitControls(this.camera, canvas);
        Object.assign(this.controls, {
            enableDamping: true,
            dampingFactor: 0.08,
            minDistance: 6,
            maxDistance: 230,
            maxPolarAngle: Math.PI * 0.485,
            mouseButtons: { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN },
            touches: { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE },
            screenSpacePanning: false,
            zoomToCursor: true,
        });
        this.controls.addEventListener("start", () => {
            this.interactionRevision++;
            this.transition = undefined;
            if (this.mode === "top")
                this.setMode("explore");
        });
        window.addEventListener("keydown", (e) => {
            if (this.canMove() &&
                [
                    "KeyW",
                    "KeyA",
                    "KeyS",
                    "KeyD",
                    "KeyQ",
                    "KeyE",
                    "ArrowUp",
                    "ArrowDown",
                    "ArrowLeft",
                    "ArrowRight",
                ].includes(e.code) &&
                !(e.target instanceof HTMLInputElement) &&
                !(e.target instanceof HTMLSelectElement) &&
                !(e.target instanceof HTMLTextAreaElement)) {
                this.interactionRevision++;
                this.keys.add(e.code);
                e.preventDefault();
                if (this.mode !== "explore")
                    this.cancel();
                this.transition = undefined;
            }
        });
        window.addEventListener("keyup", (e) => this.keys.delete(e.code));
        window.addEventListener("blur", () => this.keys.clear());
    }
    setScene(def, elevation = 0, options) {
        this.cancel();
        this.home = def.home;
        this.tour = def.tour;
        this.surface = !!options?.surfaceRoot;
        const extent = options?.surfaceRoot ?? def;
        this.controls.maxDistance = extent.maxDistance ?? 230;
        this.controls.minDistance = this.surface ? 0.065 : 6;
        this.camera.near = this.surface ? 0.035 : 0.12;
        this.camera.far = Math.max(420, (extent.maxDistance ?? 230) * 2.4);
        this.camera.updateProjectionMatrix();
        this.minHeight = this.surface ? 0.025 : def.minCameraHeight ?? 2.3;
        this.elevation = elevation;
        this.path = this.tour
            ? new THREE.CatmullRomCurve3(this.tour.points.map(v), false, "catmullrom", 0.4)
            : undefined;
        this.targets = this.tour
            ? new THREE.CatmullRomCurve3(this.tour.targets.map(v), false, "catmullrom", 0.45)
            : undefined;
        if (!options?.preservePose)
            this.jump(def.home, elevation);
    }
    setElevation(e) {
        const diff = e - this.elevation;
        this.camera.position.y += diff;
        this.controls.target.y += diff;
        this.elevation = e;
        this.transition = undefined;
    }
    setMode(m) {
        this.mode = m;
        this.controls.enabled = m !== "fly";
        this.onChange();
    }
    cancel() {
        this.tourRunning = false;
        this.transition = undefined;
        this.setMode("explore");
    }
    jump(view, elevation = this.elevation) {
        this.transition = undefined;
        this.camera.position.copy(v(view.position));
        this.camera.position.y += elevation;
        this.controls.target.copy(v(view.target));
        this.controls.target.y += elevation;
        this.controls.update();
    }
    animate(view, elevation = this.elevation, seconds = 1.2, mode = "explore") {
        this.tourRunning = mode === "fly";
        const to = v(view.position), target = v(view.target);
        to.y += elevation;
        target.y += elevation;
        this.transition = {
            from: this.camera.position.clone(),
            fromTarget: this.controls.target.clone(),
            to,
            toTarget: target,
            start: performance.now(),
            duration: seconds * 1000,
        };
        this.setMode(mode);
    }
    get progress() {
        return this.tour ? Math.min(this.tourTime / this.tour.seconds, 1) : 0;
    }
    toggleTour() {
        if (!this.tour || !this.path || !this.targets)
            return;
        if (this.mode === "fly") {
            this.tourRunning = !this.tourRunning;
            if (this.transition) {
                const now = performance.now();
                if (this.tourRunning && this.transition.pausedAt !== undefined) {
                    this.transition.start += now - this.transition.pausedAt;
                    this.transition.pausedAt = undefined;
                }
                else if (!this.tourRunning)
                    this.transition.pausedAt = now;
            }
            this.onChange();
            return;
        }
        this.tourTime = 0;
        this.tourCaption = this.tour.captions[0];
        this.animate({ position: this.path.getPoint(0).toArray(), target: this.targets.getPoint(0).toArray() }, this.elevation, 1.6, "fly");
    }
    update(now, elapsed) {
        const dt = Math.min(elapsed, 0.1);
        if (this.mode === "fly" && !this.tourRunning)
            return;
        if (this.mode === "fly" && !this.transition) {
            if (this.tour && this.path && this.targets) {
                this.tourTime += elapsed;
                const t = this.progress, look = this.targets.getPoint(t);
                look.y += this.elevation;
                this.camera.position.copy(this.path.getPoint(t));
                this.camera.position.y += this.elevation;
                this.camera.lookAt(look);
                this.controls.target.copy(look);
                this.tourCaption =
                    this.tour.captions[Math.min(this.tour.captions.length - 1, Math.floor(t * this.tour.captions.length))];
                if (t >= 1) {
                    if (this.home)
                        this.animate(this.home, this.elevation, 1.6);
                    else
                        this.cancel();
                }
            }
            return;
        }
        if (this.transition) {
            const a = this.transition, t = Math.min(1, (now - a.start) / a.duration), s = t * t * (3 - 2 * t);
            this.controls.target.lerpVectors(a.fromTarget, a.toTarget, s);
            if (this.surface) {
                // Interpolate orbit distance logarithmically across geographic scales.
                const from = a.from.clone().sub(a.fromTarget), to = a.to.clone().sub(a.toTarget);
                const radius = Math.exp(THREE.MathUtils.lerp(Math.log(Math.max(0.001, from.length())), Math.log(Math.max(0.001, to.length())), s));
                const direction = from.normalize().lerp(to.normalize(), s).normalize();
                this.camera.position.copy(this.controls.target).addScaledVector(direction, radius);
            }
            else
                this.camera.position.lerpVectors(a.from, a.to, s);
            if (t === 1)
                this.transition = undefined;
            if (this.mode === "fly") {
                this.camera.lookAt(this.controls.target);
                return;
            }
        }
        if (this.keys.size && this.canMove()) {
            const f = this.camera.getWorldDirection(new THREE.Vector3());
            f.y = 0;
            f.normalize();
            const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)), m = new THREE.Vector3();
            if (this.keys.has("KeyW") || this.keys.has("ArrowUp"))
                m.add(f);
            if (this.keys.has("KeyS") || this.keys.has("ArrowDown"))
                m.sub(f);
            if (this.keys.has("KeyA") || this.keys.has("ArrowLeft"))
                m.sub(r);
            if (this.keys.has("KeyD") || this.keys.has("ArrowRight"))
                m.add(r);
            if (this.keys.has("KeyQ"))
                m.y--;
            if (this.keys.has("KeyE"))
                m.y++;
            if (m.lengthSq()) {
                const speed = this.surface ? Math.max(0.10, Math.min(35, this.camera.position.distanceTo(this.controls.target) * 0.15)) : 15;
                m.normalize().multiplyScalar(dt * speed);
                if (this.camera.position.y + m.y < this.elevation + this.minHeight)
                    m.y = 0;
                this.controls.target.add(m);
                this.camera.position.add(m);
            }
        }
        this.controls.update();
        if (this.surface) {
            const near = Math.max(0.0015, Math.min(0.12, this.camera.position.distanceTo(this.controls.target) * 0.003));
            if (Math.abs(near - this.camera.near) > this.camera.near * 0.12) {
                this.camera.near = near;
                this.camera.updateProjectionMatrix();
            }
        }
    }
    resize() {
        this.camera.aspect = innerWidth / innerHeight;
        this.camera.updateProjectionMatrix();
    }
}