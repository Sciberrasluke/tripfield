import { PerspectiveCamera, Vector3 } from 'three';
import { clamp } from '../util/clamp';
import type { Vec3 } from './types';

export interface CamState { az: number; pol: number; dist: number }
export interface Bounds { min: readonly [number, number, number]; max: readonly [number, number, number] }
export interface ScreenPoint { x: number; y: number }

const DEG = Math.PI / 180;
const _v = new Vector3();

export function centre(bounds: Bounds): Vec3 {
  return [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
}

export function radius(bounds: Bounds): number {
  const dx = bounds.max[0] - bounds.min[0];
  const dy = bounds.max[1] - bounds.min[1];
  const dz = bounds.max[2] - bounds.min[2];
  return Math.max(0.5, 0.5 * Math.hypot(dx, dy, dz));
}

/** Clamp polar 0..85, distance 0.35..4, wrap azimuth 0..360. */
export function clampCam(cam: CamState): CamState {
  const azFinite = Number.isFinite(cam.az) ? cam.az : 0;
  const polFinite = Number.isFinite(cam.pol) ? cam.pol : 0;
  const distFinite = Number.isFinite(cam.dist) ? cam.dist : 1;
  const az = ((azFinite % 360) + 360) % 360;
  return { az: az === 0 ? 0 : az, pol: clamp(polFinite, 0, 85), dist: clamp(distFinite, 0.35, 4) };
}

/** B.3 camPosition: degrees in, world space out. */
export function camPosition(bounds: Bounds, cam: CamState): { pos: Vec3; target: Vec3; up: Vec3 } {
  const c = centre(bounds);
  const d = radius(bounds) * clamp(cam.dist, 0.35, 4);
  const az = cam.az * DEG;
  const pol = cam.pol * DEG;
  const silent = Math.sin(pol);
  const pos: Vec3 = [
    c[0] + d * silent * Math.sin(az),
    c[1] + d * Math.cos(pol),
    c[2] + d * silent * Math.cos(az),
  ];
  return { pos, target: c, up: cam.pol < 1 ? [0, 0, -1] : [0, 1, 0] };
}

/** B.3 camera object: PerspectiveCamera(42, aspect, 0.01, radius*50). */
export function createCamera(bounds: Bounds, aspect = 1): PerspectiveCamera {
  return new PerspectiveCamera(42, aspect, 0.01, radius(bounds) * 50);
}

/** Portrait framing: zoom out just enough that a width-2 scene fits narrow viewports. */
export function fitZoom(aspect: number): number {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return 1;
  return Math.min(1, aspect * 0.92);
}

/** Tall text cards (RECEIPT) stay readable on portrait screens instead of zooming out with the map fit. */
export function fitZoomText(aspect: number): number {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return 1;
  return Math.min(1, aspect * 1.9);
}

/** Same as createCamera; kept as a named helper for callers that think in bounds. */
export function cameraFor(bounds: Bounds, aspect = 1): PerspectiveCamera {
  return createCamera(bounds, aspect);
}

/** Apply B.3 position/up/lookAt and near/far, optionally looking at a focus point instead of centre. */
export function applyCameraAt(camera: PerspectiveCamera, bounds: Bounds, cam: CamState, focus?: readonly [number, number, number]): void {
  const c = focus ?? centre(bounds);
  const d = radius(bounds) * clamp(cam.dist, 0.35, 4);
  const az = cam.az * DEG;
  const pol = cam.pol * DEG;
  const silent = Math.sin(pol);
  const pos: Vec3 = [
    c[0] + d * silent * Math.sin(az),
    c[1] + d * Math.cos(pol),
    c[2] + d * silent * Math.cos(az),
  ];
  camera.fov = 42;
  camera.near = 0.01;
  camera.far = radius(bounds) * 50;
  camera.position.set(pos[0], pos[1], pos[2]);
  camera.up.set(0, cam.pol < 1 ? 0 : 1, cam.pol < 1 ? -1 : 0);
  camera.lookAt(c[0], c[1], c[2]);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

/** Apply B.3 position/up/lookAt and near/far to an existing PerspectiveCamera. */
export function applyCamera(camera: PerspectiveCamera, bounds: Bounds, cam: CamState): void {
  applyCameraAt(camera, bounds, cam);
}

/** World -> CSS pixel coordinates using the supplied camera. */
export function projectToScreen(v: Vec3 | Vector3, cam: PerspectiveCamera, w: number, h: number): ScreenPoint {
  if (Array.isArray(v)) _v.set(v[0], v[1], v[2]);
  else _v.copy(v);
  _v.project(cam);
  return { x: ((_v.x + 1) / 2) * w, y: ((1 - _v.y) / 2) * h };
}
