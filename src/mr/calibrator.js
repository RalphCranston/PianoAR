import * as THREE from 'three';
import { DEFAULT_KEY_DEPTH, DEFAULT_PIANO_WIDTH } from '../core/pianoLayout.js';

const STORAGE_KEY = 'piano-ar-calibration-v1';

export function loadSavedCalibration() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed.width === 'number') {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveCalibration(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

export class Calibrator {
  constructor(scene, pianoGroup, onCalibrated) {
    this.scene = scene;
    this.pianoGroup = pianoGroup;
    this.onCalibrated = onCalibrated;

    this.active = false;
    this.step = 0; // 0 = idle, 1 = waiting A0 (left edge), 2 = waiting C8 (right edge)
    this.pointA0 = new THREE.Vector3();
    this.liveTip = new THREE.Vector3();
    this.hasLiveTip = false;
    this.measuredWidth = DEFAULT_PIANO_WIDTH;

    this.visualGroup = new THREE.Group();
    this.visualGroup.visible = false;
    this.scene.add(this.visualGroup);

    const markerGeo = new THREE.SphereGeometry(0.012, 16, 16);
    this.markerA0 = new THREE.Mesh(
      markerGeo,
      new THREE.MeshBasicMaterial({ color: 0x38e8ff })
    );
    this.markerCursor = new THREE.Mesh(
      markerGeo,
      new THREE.MeshBasicMaterial({ color: 0xffaa33 })
    );
    this.visualGroup.add(this.markerA0, this.markerCursor);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    this.previewLine = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: 0x72f2ff })
    );
    this.visualGroup.add(this.previewLine);

    this.statusText = '';
  }

  start() {
    this.active = true;
    this.step = 1;
    this.visualGroup.visible = true;
    this.markerA0.visible = false;
    this.markerCursor.visible = false;
    this.previewLine.visible = false;
    this.statusText = 'Step 1/2: Touch front-left edge of A0 (lowest key) & pinch/trigger';
  }

  cancel() {
    this.active = false;
    this.step = 0;
    this.visualGroup.visible = false;
    this.statusText = '';
  }

  setLiveTip(worldPos) {
    if (!this.active || !worldPos) return;
    this.liveTip.copy(worldPos);
    this.hasLiveTip = true;
    this.markerCursor.visible = true;
    this.markerCursor.position.copy(worldPos);

    if (this.step === 2) {
      this.previewLine.visible = true;
      const posAttr = this.previewLine.geometry.getAttribute('position');
      posAttr.setXYZ(0, this.pointA0.x, this.pointA0.y, this.pointA0.z);
      posAttr.setXYZ(1, worldPos.x, worldPos.y, worldPos.z);
      posAttr.needsUpdate = true;
    }
  }

  capturePoint(worldPos) {
    if (!this.active || !worldPos) return false;

    if (this.step === 1) {
      this.pointA0.copy(worldPos);
      this.markerA0.visible = true;
      this.markerA0.position.copy(worldPos);
      this.step = 2;
      this.statusText = 'Step 2/2: Touch front-right edge of C8 (highest key) & pinch/trigger';
      return true;
    }

    if (this.step === 2) {
      const p1 = this.pointA0;
      const p2 = worldPos;

      const v = new THREE.Vector3(p2.x - p1.x, 0, p2.z - p1.z);
      const rawDist = v.length();
      if (rawDist < 0.25) {
        this.statusText = 'Too close! Touch the far right edge of C8 and try again.';
        return true;
      }

      const measuredWidth = THREE.MathUtils.clamp(rawDist, 0.70, 1.50);
      const yaw = Math.atan2(-v.z, v.x);

      const frontMid = new THREE.Vector3(
        (p1.x + p2.x) * 0.5,
        (p1.y + p2.y) * 0.5,
        (p1.z + p2.z) * 0.5
      );

      // pianoGroup origin sits at the back edge of the keys (DEFAULT_KEY_DEPTH behind front edge)
      const localZWorld = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const backMid = frontMid.clone().addScaledVector(localZWorld, -DEFAULT_KEY_DEPTH);

      this.pianoGroup.position.copy(backMid);
      this.pianoGroup.rotation.set(0, yaw, 0);

      this.measuredWidth = measuredWidth;
      this.active = false;
      this.step = 0;
      this.visualGroup.visible = false;
      this.statusText = `Calibrated (${Math.round(measuredWidth * 100)} cm)`;

      const existing = loadSavedCalibration() || {};
      saveCalibration({ ...existing, width: measuredWidth });

      if (this.onCalibrated) {
        this.onCalibrated(measuredWidth);
      }
      return true;
    }

    return false;
  }
}
