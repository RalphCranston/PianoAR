import * as THREE from 'three';
import {
  ALL_KEYS,
  DEFAULT_KEY_DEPTH,
  BLACK_KEY_DEPTH,
  DEFAULT_PIANO_WIDTH,
  getKeyInfo,
} from '../core/pianoLayout.js';

const STORAGE_KEY = 'piano-ar-calibration-v1';
const UP = new THREE.Vector3(0, 1, 0);

const C2_KEY = getKeyInfo(36);
const C4_KEY = getKeyInfo(60);
const C6_KEY = getKeyInfo(84);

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

function makeTextSprite(text, bgColor = 'rgba(10, 20, 34, 0.88)', borderColor = '#38e8ff') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(4, 4, 248, 56, 14);
  ctx.fill();

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, 248, 56, 14);
  ctx.stroke();

  ctx.fillStyle = '#f2fbff';
  ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.13, 0.032, 1);
  return sprite;
}

export class Calibrator {
  constructor(scene, pianoGroup, onWidthChanged) {
    this.scene = scene;
    this.pianoGroup = pianoGroup;
    this.onWidthChanged = onWidthChanged;

    this.active = false;
    this.width = DEFAULT_PIANO_WIDTH;
    this.statusText = '';

    this.hoveredHandleId = null;
    this.activeGrab = null; // { handleId, grabberId, rayDistance, grabOffset, pivotWorld, grabStartHandleWorld, pianoStartPos }

    this.alignGroup = new THREE.Group();
    this.alignGroup.name = 'AlignmentOverlay';
    this.alignGroup.visible = false;
    this.pianoGroup.add(this.alignGroup);

    this.ghostStaticGroup = new THREE.Group();
    this.alignGroup.add(this.ghostStaticGroup);

    this.handles = [];
    this._raycaster = new THREE.Raycaster();

    this._buildGhostBlackKeys();
    this._buildGrabHandles();
    this.setWidth(this.width);
  }

  _buildGhostBlackKeys() {
    const blackKeys = ALL_KEYS.filter((k) => k.isBlack);
    const geo = new THREE.PlaneGeometry(1, BLACK_KEY_DEPTH);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x38f2ff,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ghostBlackMesh = new THREE.InstancedMesh(geo, mat, blackKeys.length);
    this.ghostBlackMesh.frustumCulled = false;
    this.alignGroup.add(this.ghostBlackMesh);

    // Highlight Middle C (C4) keybed footprint
    const c4Geo = new THREE.PlaneGeometry(1, DEFAULT_KEY_DEPTH);
    const c4Mat = new THREE.MeshBasicMaterial({
      color: 0x5ee6ff,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.c4MarkerMesh = new THREE.Mesh(c4Geo, c4Mat);
    this.c4MarkerMesh.rotation.x = -Math.PI * 0.5;
    this.alignGroup.add(this.c4MarkerMesh);

    // Landmark labels along the keys
    this.labelA0 = makeTextSprite('A0', 'rgba(8, 16, 28, 0.82)', '#5ee6ff');
    this.labelC8 = makeTextSprite('C8', 'rgba(8, 16, 28, 0.82)', '#5ee6ff');
    this.labelA0.scale.set(0.07, 0.022, 1);
    this.labelC8.scale.set(0.07, 0.022, 1);
    this.alignGroup.add(this.labelA0, this.labelC8);
  }

  _buildGrabHandles() {
    const configs = [
      { id: 'move', key: C4_KEY, label: 'MOVE (C4)', color: 0x38e8ff, radius: 0.024 },
      { id: 'rotLeft', key: C2_KEY, label: 'ROTATE (C2)', color: 0xffaa33, radius: 0.021 },
      { id: 'rotRight', key: C6_KEY, label: 'ROTATE (C6)', color: 0xffaa33, radius: 0.021 },
    ];

    for (const cfg of configs) {
      const holder = new THREE.Group();
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(cfg.radius, 20, 20),
        new THREE.MeshBasicMaterial({
          color: cfg.color,
          transparent: true,
          opacity: 0.90,
        })
      );
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(cfg.radius * 1.25, cfg.radius * 1.55, 28),
        new THREE.MeshBasicMaterial({
          color: cfg.color,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
        })
      );
      ring.rotation.x = -Math.PI * 0.5;
      ring.position.y = -0.02;

      const label = makeTextSprite(
        cfg.label,
        'rgba(10, 18, 30, 0.90)',
        cfg.id === 'move' ? '#38e8ff' : '#ffaa33'
      );
      label.position.set(0, 0.044, 0);

      holder.add(sphere, ring, label);
      this.alignGroup.add(holder);

      this.handles.push({
        id: cfg.id,
        key: cfg.key,
        baseColor: cfg.color,
        holder,
        sphere,
        ring,
      });
    }
  }

  _rebuildGhostOutline() {
    while (this.ghostStaticGroup.children.length > 0) {
      const child = this.ghostStaticGroup.children.pop();
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }

    const w = this.width;
    const halfW = w * 0.5;
    const y = 0.004;

    // Outer perimeter of 88-key keybed + white key dividers
    const pts = [];
    // Outer rectangle (z = 0 to DEFAULT_KEY_DEPTH)
    pts.push(-halfW, y, 0, halfW, y, 0);
    pts.push(halfW, y, 0, halfW, y, DEFAULT_KEY_DEPTH);
    pts.push(halfW, y, DEFAULT_KEY_DEPTH, -halfW, y, DEFAULT_KEY_DEPTH);
    pts.push(-halfW, y, DEFAULT_KEY_DEPTH, -halfW, y, 0);

    // Front line of black keys
    pts.push(-halfW, y, BLACK_KEY_DEPTH, halfW, y, BLACK_KEY_DEPTH);

    // White key boundary ticks along front edge & full lines at every C
    for (const key of ALL_KEYS) {
      if (key.isBlack) continue;
      const leftX = (key.normX - key.normWidth * 0.5) * w;
      if (key.semitone === 0) {
        pts.push(leftX, y, 0, leftX, y, DEFAULT_KEY_DEPTH);
      } else {
        pts.push(leftX, y, BLACK_KEY_DEPTH, leftX, y, DEFAULT_KEY_DEPTH);
      }
    }

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x62f2ff,
      transparent: true,
      opacity: 0.72,
    });
    this.ghostStaticGroup.add(new THREE.LineSegments(lineGeo, lineMat));

    // Update ghost black keys
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const key of ALL_KEYS) {
      if (!key.isBlack) continue;
      dummy.position.set(key.normX * w, 0.015, BLACK_KEY_DEPTH * 0.5);
      dummy.rotation.set(-Math.PI * 0.5, 0, 0);
      dummy.scale.set(key.normWidth * w * 0.96, 1, 1);
      dummy.updateMatrix();
      this.ghostBlackMesh.setMatrixAt(idx, dummy.matrix);
      idx += 1;
    }
    this.ghostBlackMesh.instanceMatrix.needsUpdate = true;

    // Update C4 marker & endpoint labels
    this.c4MarkerMesh.position.set(C4_KEY.normX * w, 0.005, DEFAULT_KEY_DEPTH * 0.5);
    this.c4MarkerMesh.scale.set(C4_KEY.normWidth * w * 0.92, 1, 1);

    this.labelA0.position.set(-halfW + 0.02, 0.025, DEFAULT_KEY_DEPTH + 0.025);
    this.labelC8.position.set(halfW - 0.02, 0.025, DEFAULT_KEY_DEPTH + 0.025);

    // Update handle local positions
    for (const h of this.handles) {
      h.holder.position.set(h.key.normX * w, 0.048, 0.085);
    }
  }

  setWidth(width) {
    this.width = THREE.MathUtils.clamp(width, 0.90, 1.45);
    this._rebuildGhostOutline();
  }

  start() {
    this.active = true;
    this.activeGrab = null;
    this.hoveredHandleId = null;
    this.alignGroup.visible = true;
    this.statusText = 'Align Mode: Drag orbs or nudge below';
  }

  finish() {
    this.active = false;
    this.activeGrab = null;
    this.hoveredHandleId = null;
    this.alignGroup.visible = false;
    this.statusText = '';
    const existing = loadSavedCalibration() || {};
    saveCalibration({ ...existing, width: this.width });
  }

  cancel() {
    this.finish();
  }

  _updateHandleVisuals() {
    for (const h of this.handles) {
      const grabbed = this.activeGrab?.handleId === h.id;
      const hovered = this.hoveredHandleId === h.id;
      if (grabbed) {
        h.sphere.material.color.setHex(0xffffff);
        h.sphere.scale.setScalar(1.28);
        h.ring.material.opacity = 0.95;
      } else if (hovered) {
        h.sphere.material.color.setHex(0xc8f7ff);
        h.sphere.scale.setScalar(1.16);
        h.ring.material.opacity = 0.85;
      } else {
        h.sphere.material.color.setHex(h.baseColor);
        h.sphere.scale.setScalar(1.0);
        h.ring.material.opacity = 0.55;
      }
    }
  }

  findNearestHandle(worldPos, maxRadius = 0.095) {
    if (!this.active || !worldPos) return null;
    this.pianoGroup.updateMatrixWorld(true);
    const tmp = new THREE.Vector3();
    let best = null;
    let bestDist = maxRadius;

    for (const h of this.handles) {
      h.sphere.getWorldPosition(tmp);
      const d = tmp.distanceTo(worldPos);
      if (d < bestDist) {
        bestDist = d;
        best = { handleId: h.id, distance: d, worldPos: tmp.clone() };
      }
    }
    return best;
  }

  raycastHandle(rayOrigin, rayDir) {
    if (!this.active) return null;
    this.pianoGroup.updateMatrixWorld(true);
    this._raycaster.set(rayOrigin, rayDir);
    const spheres = this.handles.map((h) => h.sphere);
    const hits = this._raycaster.intersectObjects(spheres, false);
    if (hits.length === 0) return null;
    const hit = hits[0];
    const matched = this.handles.find((h) => h.sphere === hit.object);
    if (!matched) return null;
    return {
      handleId: matched.id,
      distance: hit.distance,
      point: hit.point.clone(),
    };
  }

  beginGrab(handleId, grabWorldPos, grabberId, rayDistance = null) {
    if (!this.active) return false;
    const handle = this.handles.find((h) => h.id === handleId);
    if (!handle) return false;

    this.pianoGroup.updateMatrixWorld(true);
    const handleWorld = handle.sphere.getWorldPosition(new THREE.Vector3());
    const grabOffset = handleWorld.clone().sub(grabWorldPos);

    // Pivot world point around C4 key surface
    const c4Local = new THREE.Vector3(C4_KEY.normX * this.width, 0, 0.085);
    const pivotWorld = c4Local.clone().applyMatrix4(this.pianoGroup.matrixWorld);

    this.activeGrab = {
      handleId,
      grabberId,
      rayDistance,
      grabOffset,
      pivotWorld,
      grabStartHandleWorld: handleWorld,
      pianoStartPos: this.pianoGroup.position.clone(),
    };
    this._updateHandleVisuals();
    return true;
  }

  updateGrab(grabberId, grabWorldPos) {
    if (!this.active || !this.activeGrab) return false;
    if (this.activeGrab.grabberId !== grabberId) return false;

    const targetWorld = grabWorldPos.clone().add(this.activeGrab.grabOffset);

    if (this.activeGrab.handleId === 'move') {
      const delta = targetWorld.sub(this.activeGrab.grabStartHandleWorld);
      this.pianoGroup.position.copy(this.activeGrab.pianoStartPos).add(delta);
      return true;
    }

    // Rotate around C4 pivot horizontally while keeping keyboard level & rigid width
    const pivot = this.activeGrab.pivotWorld;
    const v = new THREE.Vector3(targetWorld.x - pivot.x, 0, targetWorld.z - pivot.z);
    if (v.lengthSq() < 0.008) return true;

    const xDir = v.normalize();
    if (this.activeGrab.handleId === 'rotLeft') {
      xDir.negate();
    }

    const newYaw = Math.atan2(-xDir.z, xDir.x);
    const c4LocalRotated = new THREE.Vector3(C4_KEY.normX * this.width, 0, 0.085)
      .applyAxisAngle(UP, newYaw);

    this.pianoGroup.rotation.set(0, newYaw, 0);
    this.pianoGroup.position.copy(pivot).sub(c4LocalRotated);
    return true;
  }

  endGrab(grabberId) {
    if (!this.activeGrab) return;
    if (grabberId && this.activeGrab.grabberId !== grabberId) return;
    this.activeGrab = null;
    this._updateHandleVisuals();
  }

  setHoveredHandle(handleId) {
    if (this.hoveredHandleId !== handleId) {
      this.hoveredHandleId = handleId;
      this._updateHandleVisuals();
    }
  }

  nudgePosition(dxLocal, dy, dzLocal) {
    const yaw = this.pianoGroup.rotation.y;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    // localXWorld = (cos, 0, -sin), localZWorld = (sin, 0, cos)
    this.pianoGroup.position.x += dxLocal * cos + dzLocal * sin;
    this.pianoGroup.position.y += dy;
    this.pianoGroup.position.z += -dxLocal * sin + dzLocal * cos;
  }

  nudgeYaw(deltaDeg) {
    this.pianoGroup.updateMatrixWorld(true);
    const c4Local = new THREE.Vector3(C4_KEY.normX * this.width, 0, 0.085);
    const pivotWorld = c4Local.clone().applyMatrix4(this.pianoGroup.matrixWorld);

    const newYaw = this.pianoGroup.rotation.y + THREE.MathUtils.degToRad(deltaDeg);
    const c4Rotated = c4Local.clone().applyAxisAngle(UP, newYaw);

    this.pianoGroup.rotation.set(0, newYaw, 0);
    this.pianoGroup.position.copy(pivotWorld).sub(c4Rotated);
  }

  nudgeWidth(deltaMeters) {
    this.pianoGroup.updateMatrixWorld(true);
    const c4LocalBefore = new THREE.Vector3(C4_KEY.normX * this.width, 0, 0.085);
    const c4World = c4LocalBefore.clone().applyMatrix4(this.pianoGroup.matrixWorld);

    this.setWidth(this.width + deltaMeters);

    const yaw = this.pianoGroup.rotation.y;
    const c4RotatedAfter = new THREE.Vector3(C4_KEY.normX * this.width, 0, 0.085)
      .applyAxisAngle(UP, yaw);
    this.pianoGroup.position.copy(c4World).sub(c4RotatedAfter);

    const existing = loadSavedCalibration() || {};
    saveCalibration({ ...existing, width: this.width });
    this.onWidthChanged?.(this.width);
  }

  resetWidth() {
    this.nudgeWidth(DEFAULT_PIANO_WIDTH - this.width);
  }

  bringInFrontOfCamera(camera) {
    if (!camera) return;
    const camPos = new THREE.Vector3();
    const camDir = new THREE.Vector3();
    camera.getWorldPosition(camPos);
    camera.getWorldDirection(camDir);

    const flatForward = new THREE.Vector3(camDir.x, 0, camDir.z);
    if (flatForward.lengthSq() < 1e-4) {
      flatForward.set(0, 0, -1);
    } else {
      flatForward.normalize();
    }

    const yaw = Math.atan2(-flatForward.x, -flatForward.z);
    this.pianoGroup.rotation.set(0, yaw, 0);
    this.pianoGroup.position.set(
      camPos.x + flatForward.x * 0.56,
      Math.max(0.45, camPos.y - 0.38),
      camPos.z + flatForward.z * 0.56
    );
  }
}
