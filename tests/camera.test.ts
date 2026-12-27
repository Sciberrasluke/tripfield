import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyCamera, cameraFor, camPosition, centre, clampCam, createCamera, fitZoom, fitZoomText, projectToScreen, radius } from '../src/render/camera';
import type { CamState } from '../src/render/camera';
import type { Vec3 } from '../src/render/types';

const bounds = { min: [-1, -0.5, -2] as Vec3, max: [3, 1.5, 2] as Vec3 };

describe('M2 camera', () => {
  it('centre is the midpoint and radius is half the diagonal with a 0.5 floor', () => {
    expect(centre(bounds)).toEqual([1, 0.5, 0]);
    expect(radius(bounds)).toBeCloseTo(3, 12);
    expect(radius({ min: [0, 0, 0], max: [0.1, 0.1, 0.1] })).toBe(0.5);
    expect(radius({ min: [0, 0, 0], max: [0, 0, 0] })).toBe(0.5);
  });

  it('clampCam wraps azimuth, clamps polar to 0..85 and distance to 0.35..4', () => {
    expect(clampCam({ az: -10, pol: 120, dist: 9 })).toEqual({ az: 350, pol: 85, dist: 4 });
    expect(clampCam({ az: 370, pol: -5, dist: 0.1 })).toEqual({ az: 10, pol: 0, dist: 0.35 });
    expect(clampCam({ az: 360, pol: 85, dist: 4 })).toEqual({ az: 0, pol: 85, dist: 4 });
    expect(clampCam({ az: Number.NaN, pol: Number.NaN, dist: Number.NaN })).toEqual({ az: 0, pol: 0, dist: 1 });
  });

  it('fitZoom keeps landscape at 1 and fits portrait width', () => {
    expect(fitZoom(1.6)).toBe(1);
    expect(fitZoom(1)).toBeCloseTo(0.92, 12);
    expect(fitZoom(390 / 844)).toBeCloseTo((390 / 844) * 0.92, 12);
    expect(fitZoom(0)).toBe(1);
    expect(fitZoom(Number.NaN)).toBe(1);
    expect(fitZoomText(1.6)).toBe(1);
    expect(fitZoomText(0.3)).toBeCloseTo(0.57, 12);
    expect(fitZoomText(Number.NaN)).toBe(1);
  });

  it('camPosition at polar 0 sits directly above the centre with up = [0,0,-1]', () => {
    const p = camPosition(bounds, { az: 137, pol: 0, dist: 1 });
    expect(p.pos[0]).toBeCloseTo(1, 12);
    expect(p.pos[1]).toBeCloseTo(3.5, 12);
    expect(p.pos[2]).toBeCloseTo(0, 12);
    expect(p.up).toEqual([0, 0, -1]);
    expect(p.target).toEqual([1, 0.5, 0]);
  });

  it('camPosition follows B.3, clamps distance only, and switches up at polar >= 1', () => {
    const cam: CamState = { az: 30, pol: 20, dist: 2.4 };
    const p = camPosition(bounds, cam);
    const az = (30 * Math.PI) / 180;
    const pol = (20 * Math.PI) / 180;
    const d = 3 * 2.4;
    expect(p.pos[0]).toBeCloseTo(1 + d * Math.sin(pol) * Math.sin(az), 10);
    expect(p.pos[1]).toBeCloseTo(0.5 + d * Math.cos(pol), 10);
    expect(p.pos[2]).toBeCloseTo(0 + d * Math.sin(pol) * Math.cos(az), 10);
    expect(p.up).toEqual([0, 1, 0]);
    const far = camPosition(bounds, { az: 0, pol: 20, dist: 99 });
    expect(Math.hypot(far.pos[0] - 1, far.pos[1] - 0.5, far.pos[2] - 0)).toBeCloseTo(3 * 4, 10);
    const near = camPosition(bounds, { az: 0, pol: 20, dist: 0 });
    expect(Math.hypot(near.pos[0] - 1, near.pos[1] - 0.5, near.pos[2] - 0)).toBeCloseTo(3 * 0.35, 10);
    expect(camPosition(bounds, { az: 0, pol: 0.999, dist: 1 }).up).toEqual([0, 0, -1]);
    expect(camPosition(bounds, { az: 0, pol: 1, dist: 1 }).up).toEqual([0, 1, 0]);
  });

  it('createCamera / applyCamera match B.3 and projectToScreen maps to CSS pixels', () => {
    const cam = createCamera(bounds, 2);
    expect(cam).toBeInstanceOf(THREE.PerspectiveCamera);
    applyCamera(cam, bounds, { az: 30, pol: 20, dist: 2.4 });
    const expected = camPosition(bounds, { az: 30, pol: 20, dist: 2.4 });
    expect(cam.fov).toBe(42);
    expect(cam.near).toBe(0.01);
    expect(cam.far).toBeCloseTo(150, 10);
    expect(cam.aspect).toBe(2);
    expect(cam.position.x).toBeCloseTo(expected.pos[0], 10);
    expect(cam.position.y).toBeCloseTo(expected.pos[1], 10);
    expect(cam.position.z).toBeCloseTo(expected.pos[2], 10);
    expect(cam.up.toArray()).toEqual([0, 1, 0]);

    // Top-down view: the centre lands mid-screen; +x is screen right and -z is screen up.
    applyCamera(cam, bounds, { az: 0, pol: 0, dist: 1 });
    cam.aspect = 200 / 100;
    cam.updateProjectionMatrix();
    const mid = projectToScreen([1, 0.5, 0], cam, 200, 100);
    expect(mid.x).toBeCloseTo(100, 9);
    expect(mid.y).toBeCloseTo(50, 9);
    const right = projectToScreen([1.5, 0.5, 0], cam, 200, 100);
    expect(right.x).toBeGreaterThan(100);
    expect(right.y).toBeCloseTo(50, 6);
    const up = projectToScreen([1, 0.5, -0.5], cam, 200, 100);
    expect(up.y).toBeLessThan(50);
    expect(up.x).toBeCloseTo(100, 6);
    expect(cameraFor).toBeTypeOf('function');
  });
});
