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

const C4_KEY = getKeyInfo(60);

// High gear ratios: large deliberate hand movement -> tiny, precise virtual key adjustment
const GEAR_PUSH_PULL_Z = 0.10;          // 10 cm push/pull -> 1.0 cm forward/back
const GEAR_PUSH_PULL_X = 0.08;          // 10 cm sideways slide -> 0.8 cm left/right
const GEAR_LEVER_END_Y = 0.10;          // 10 cm lever pull -> 1.0 cm end lift
const GEAR_KNOB_METERS_PER_RAD = 0.010 / Math.PI; // 180° twist -> 1.0 cm (18° -> 1 mm)
const LEVER_NORM_X = 0.44;              // Left/right end lever placement (±44% of width)

export function loadSavedCalibration() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed.width === 'number' ||
      typeof parsed.rollDeg === 'number' ||
      typeof parsed.tiltDeg === 'number'
    ) {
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

function shortestAngleDiff(fromRad, toRad) {
  let d = ((toRad - fromRad + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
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
  ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, sans-serif';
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
    this.pianoGroup.rotation.order = 'YXZ';
    this.onWidthChanged = onWidthChanged;

    this.mode = 'idle'; // 'idle' | 'placeHands' | 'align'
    const saved = loadSavedCalibration();
    this.width = typeof saved?.width === 'number'
      ? THREE.MathUtils.clamp(saved.width, 0.90, 1.45)
      : DEFAULT_PIANO_WIDTH;
    this.rollDeg = typeof saved?.rollDeg === 'number'
      ? THREE.MathUtils.clamp(saved.rollDeg, -10, 10)
      : 0;

    this.statusText = '';

    // Seated hand-placement state
    this.steadyTimer = 0;
    this.steadyProgress = 0;
    this.handsDetectedCount = 0;
    this._steadyAnchorA = null;
    this._steadyAnchorB = null;

    this.hoveredHandleId = null;
    this.activeGrab = null;

    this.alignGroup = new THREE.Group();
    this.alignGroup.name = 'AlignmentOverlay';
    this.alignGroup.visible = false;
    this.pianoGroup.add(this.alignGroup);

    this.ghostStaticGroup = new THREE.Group();
    this.alignGroup.add(this.ghostStaticGroup);

    this.handles = [];
    this._raycaster = new THREE.Raycaster();
    this._invPianoMat = new THREE.Matrix4();

    this._buildGhostBlackKeys();
    this._buildMechanicalControls();
    this.setWidth(this.width);
    this.pianoGroup.rotation.z = THREE.MathUtils.degToRad(this.rollDeg);
  }

  get active() {
    return this.mode !== 'idle';
  }

  get isAlignMode() {
    return this.mode === 'align';
  }

  get isPlacingHands() {
    return this.mode === 'placeHands';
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

    this.labelA0 = makeTextSprite('A0', 'rgba(8, 16, 28, 0.82)', '#5ee6ff');
    this.labelC8 = makeTextSprite('C8', 'rgba(8, 16, 28, 0.82)', '#5ee6ff');
    this.labelA0.scale.set(0.07, 0.022, 1);
    this.labelC8.scale.set(0.07, 0.022, 1);
    this.alignGroup.add(this.labelA0, this.labelC8);
  }

  _createTwistKnob(id, labelText, baseColor, borderHex) {
    const holder = new THREE.Group();

    // Base collar
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.030, 0.033, 0.008, 24),
      new THREE.MeshBasicMaterial({ color: 0x101c2d, transparent: true, opacity: 0.9 })
    );
    collar.rotation.x = Math.PI * 0.5;
    collar.position.z = -0.008;
    holder.add(collar);

    // Rotating fluted dial (faces toward player +Z)
    const dialGroup = new THREE.Group();
    const dialMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.90,
    });
    const dial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.027, 0.022, 16),
      dialMat
    );
    dial.rotation.x = Math.PI * 0.5;
    dialGroup.add(dial);

    // Bright white pointer notch so twisting is visually unmistakable
    const notch = new THREE.Mesh(
      new THREE.BoxGeometry(0.006, 0.020, 0.006),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    notch.position.set(0, 0.011, 0.012);
    dialGroup.add(notch);

    const rim = new THREE.Mesh(
      new THREE.RingGeometry(0.027, 0.032, 28),
      new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
      })
    );
    rim.position.z = 0.002;
    dialGroup.add(rim);

    // Invisible larger hit sphere for comfortable raycast / grab
    const hitSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.038, 12, 12),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    dialGroup.add(hitSphere);
    holder.add(dialGroup);

    const label = makeTextSprite(labelText, 'rgba(10, 18, 30, 0.92)', borderHex);
    label.position.set(0, 0.052, 0);
    holder.add(label);

    this.alignGroup.add(holder);
    return {
      id,
      kind: 'knob',
      baseColor,
      holder,
      visualPart: dialGroup,
      accentMesh: dial,
      ringMesh: rim,
      hitTarget: hitSphere,
      dialAngle: 0,
    };
  }

  _createPushPullHandle() {
    const holder = new THREE.Group();
    const baseColor = 0x38e8ff;

    // Guide rail along local Z
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.006, 0.09),
      new THREE.MeshBasicMaterial({ color: 0x1b334d, transparent: true, opacity: 0.85 })
    );
    rail.position.set(0, -0.014, 0);
    holder.add(rail);

    // Sliding T-bar handle
    const sliderGroup = new THREE.Group();
    const barMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.92,
    });
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.11, 16), barMat);
    bar.rotation.z = Math.PI * 0.5;
    sliderGroup.add(bar);

    const stem = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.022, 0.014),
      new THREE.MeshBasicMaterial({ color: 0x8ef3ff, transparent: true, opacity: 0.85 })
    );
    stem.position.set(0, -0.008, 0);
    sliderGroup.add(stem);

    const hitSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.048, 12, 12),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    sliderGroup.add(hitSphere);
    holder.add(sliderGroup);

    const label = makeTextSprite('PUSH / PULL', 'rgba(10, 18, 30, 0.92)', '#38e8ff');
    label.position.set(0, 0.048, 0);
    holder.add(label);

    this.alignGroup.add(holder);
    return {
      id: 'pushPull',
      kind: 'pushPull',
      baseColor,
      holder,
      visualPart: sliderGroup,
      accentMesh: bar,
      ringMesh: stem,
      hitTarget: hitSphere,
    };
  }

  _createEndLever(id, labelText) {
    const holder = new THREE.Group();
    const baseColor = 0xffaa33;

    // Pivot housing
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.018, 0.022, 16),
      new THREE.MeshBasicMaterial({ color: 0x1c2536, transparent: true, opacity: 0.92 })
    );
    base.rotation.z = Math.PI * 0.5;
    holder.add(base);

    // Lever arm pivoting around X (tilts up/down as you pull/push)
    const armPivot = new THREE.Group();
    const armMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.92,
    });
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.075, 12), armMat);
    rod.rotation.x = Math.PI * 0.5;
    rod.position.set(0, 0, 0.037);
    armPivot.add(rod);

    const tipBall = new THREE.Mesh(new THREE.SphereGeometry(0.020, 18, 18), armMat);
    tipBall.position.set(0, 0, 0.078);
    armPivot.add(tipBall);

    const hitSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.044, 12, 12),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitSphere.position.set(0, 0, 0.078);
    armPivot.add(hitSphere);

    holder.add(armPivot);

    const label = makeTextSprite(labelText, 'rgba(10, 18, 30, 0.92)', '#ffaa33');
    label.position.set(0, 0.052, 0.055);
    holder.add(label);

    this.alignGroup.add(holder);
    return {
      id,
      kind: 'lever',
      baseColor,
      holder,
      visualPart: armPivot,
      accentMesh: tipBall,
      ringMesh: rod,
      hitTarget: hitSphere,
    };
  }

  _buildMechanicalControls() {
    this.handles = [
      this._createPushPullHandle(),
      this._createTwistKnob('knobY', 'TWIST: Y ↑↓', 0x2de2e6, '#2de2e6'),
      this._createTwistKnob('knobZ', 'TWIST: Z ↕', 0x7a8cff, '#7a8cff'),
      this._createEndLever('leverLeft', 'LEFT END ↑↓'),
      this._createEndLever('leverRight', 'RIGHT END ↑↓'),
    ];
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

    const pts = [];
    pts.push(-halfW, y, 0, halfW, y, 0);
    pts.push(halfW, y, 0, halfW, y, DEFAULT_KEY_DEPTH);
    pts.push(halfW, y, DEFAULT_KEY_DEPTH, -halfW, y, DEFAULT_KEY_DEPTH);
    pts.push(-halfW, y, DEFAULT_KEY_DEPTH, -halfW, y, 0);
    pts.push(-halfW, y, BLACK_KEY_DEPTH, halfW, y, BLACK_KEY_DEPTH);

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

    this.c4MarkerMesh.position.set(C4_KEY.normX * w, 0.005, DEFAULT_KEY_DEPTH * 0.5);
    this.c4MarkerMesh.scale.set(C4_KEY.normWidth * w * 0.92, 1, 1);

    this.labelA0.position.set(-halfW + 0.02, 0.025, DEFAULT_KEY_DEPTH + 0.025);
    this.labelC8.position.set(halfW - 0.02, 0.025, DEFAULT_KEY_DEPTH + 0.025);

    // Position mechanical controls cleanly along the front edge of the keybed
    const c4X = C4_KEY.normX * w;
    const frontZ = DEFAULT_KEY_DEPTH + 0.045;
    for (const h of this.handles) {
      if (h.id === 'pushPull') {
        h.holder.position.set(c4X, 0.045, frontZ);
      } else if (h.id === 'knobY') {
        h.holder.position.set(c4X - 0.165, 0.052, DEFAULT_KEY_DEPTH + 0.032);
      } else if (h.id === 'knobZ') {
        h.holder.position.set(c4X + 0.165, 0.052, DEFAULT_KEY_DEPTH + 0.032);
      } else if (h.id === 'leverLeft') {
        h.holder.position.set(-w * LEVER_NORM_X, 0.045, DEFAULT_KEY_DEPTH + 0.012);
      } else if (h.id === 'leverRight') {
        h.holder.position.set(w * LEVER_NORM_X, 0.045, DEFAULT_KEY_DEPTH + 0.012);
      }
    }
  }

  _persist() {
    const existing = loadSavedCalibration() || {};
    saveCalibration({ ...existing, width: this.width, rollDeg: this.rollDeg });
  }

  setWidth(width) {
    this.width = THREE.MathUtils.clamp(width, 0.90, 1.45);
    this._rebuildGhostOutline();
  }

  startHandPlacement() {
    this.mode = 'placeHands';
    this.activeGrab = null;
    this.hoveredHandleId = null;
    this.alignGroup.visible = false;
    this.steadyTimer = 0;
    this.steadyProgress = 0;
    this.handsDetectedCount = 0;
    this._steadyAnchorA = null;
    this._steadyAnchorB = null;
    this.statusText = 'Rest both hands near Middle C';
  }

  start() {
    this.mode = 'align';
    this.activeGrab = null;
    this.hoveredHandleId = null;
    this.alignGroup.visible = true;
    this.statusText = 'Align Mode: Twist knobs, pull levers, or nudge below';
  }

  startAlign() {
    this.start();
  }

  finish() {
    this.mode = 'idle';
    this.activeGrab = null;
    this.hoveredHandleId = null;
    this.alignGroup.visible = false;
    this.statusText = '';
    this._resetHandleVisualOffsets();
    this._updateHandleVisuals();
    this._persist();
  }

  cancel() {
    this.finish();
  }

  _resetHandleVisualOffsets() {
    for (const h of this.handles) {
      if (h.kind === 'pushPull') {
        h.visualPart.position.set(0, 0, 0);
      } else if (h.kind === 'lever') {
        h.visualPart.rotation.x = 0;
      }
    }
  }

  placeOverHands(pointA, pointB, camera) {
    const camPos = new THREE.Vector3();
    const camDir = new THREE.Vector3();
    if (camera) {
      camera.getWorldPosition(camPos);
      camera.getWorldDirection(camDir);
    } else {
      camDir.set(0, 0, -1);
    }

    const flatForward = new THREE.Vector3(camDir.x, 0, camDir.z);
    if (flatForward.lengthSq() < 1e-4) flatForward.set(0, 0, -1);
    else flatForward.normalize();

    const camRight = new THREE.Vector3().crossVectors(flatForward, UP).normalize();
    const camYaw = Math.atan2(-flatForward.x, -flatForward.z);

    let handsMid;
    let yaw = camYaw;

    if (pointA && pointB) {
      let leftPos = pointA;
      let rightPos = pointB;
      const diff = new THREE.Vector3().subVectors(pointB, pointA);
      if (diff.dot(camRight) < 0) {
        leftPos = pointB;
        rightPos = pointA;
      }

      handsMid = new THREE.Vector3().addVectors(leftPos, rightPos).multiplyScalar(0.5);

      const handVec = new THREE.Vector3(rightPos.x - leftPos.x, 0, rightPos.z - leftPos.z);
      if (handVec.length() >= 0.14) {
        const handYaw = Math.atan2(-handVec.z, handVec.x);
        const dYaw = THREE.MathUtils.clamp(
          shortestAngleDiff(camYaw, handYaw),
          THREE.MathUtils.degToRad(-35),
          THREE.MathUtils.degToRad(35)
        );
        yaw = camYaw + dYaw;
      }
    } else if (pointA || pointB) {
      handsMid = (pointA || pointB).clone();
    } else {
      this.bringInFrontOfCamera(camera);
      this.start();
      return;
    }

    const euler = new THREE.Euler(0, yaw, THREE.MathUtils.degToRad(this.rollDeg), 'YXZ');
    const c4KeyLocal = new THREE.Vector3(
      C4_KEY.normX * this.width,
      0.008,
      DEFAULT_KEY_DEPTH * 0.55
    ).applyEuler(euler);

    this.pianoGroup.rotation.set(0, yaw, THREE.MathUtils.degToRad(this.rollDeg), 'YXZ');
    this.pianoGroup.position.copy(handsMid).sub(c4KeyLocal);

    this.start();
  }

  updateHandPlacement(handPos0, handPos1, camera, dt) {
    if (this.mode !== 'placeHands') return false;

    const camPos = new THREE.Vector3();
    if (camera) {
      camera.getWorldPosition(camPos);
    } else {
      camPos.set(0, 1.2, 0);
    }

    const valid0 = Boolean(handPos0 && handPos0.y < camPos.y - 0.12);
    const valid1 = Boolean(handPos1 && handPos1.y < camPos.y - 0.12);

    this.handsDetectedCount = (valid0 ? 1 : 0) + (valid1 ? 1 : 0);

    if (!valid0 || !valid1) {
      this.steadyTimer = 0;
      this.steadyProgress = 0;
      this._steadyAnchorA = null;
      this._steadyAnchorB = null;
      return false;
    }

    if (!this._steadyAnchorA || !this._steadyAnchorB) {
      this._steadyAnchorA = handPos0.clone();
      this._steadyAnchorB = handPos1.clone();
      this.steadyTimer = 0;
      this.steadyProgress = 0;
      return false;
    }

    const moveA = handPos0.distanceTo(this._steadyAnchorA);
    const moveB = handPos1.distanceTo(this._steadyAnchorB);

    if (moveA > 0.032 || moveB > 0.032) {
      this._steadyAnchorA.copy(handPos0);
      this._steadyAnchorB.copy(handPos1);
      this.steadyTimer = 0;
      this.steadyProgress = 0;
      return false;
    }

    this.steadyTimer += dt;
    this.steadyProgress = THREE.MathUtils.clamp(this.steadyTimer / 1.5, 0, 1);

    if (this.steadyTimer >= 1.5) {
      this.placeOverHands(handPos0, handPos1, camera);
      return true;
    }
    return false;
  }

  _updateHandleVisuals() {
    for (const h of this.handles) {
      const grabbed = this.activeGrab?.handleId === h.id;
      const hovered = this.hoveredHandleId === h.id;
      if (grabbed) {
        h.accentMesh.material.color.setHex(0xffffff);
        h.visualPart.scale.setScalar(1.16);
      } else if (hovered) {
        h.accentMesh.material.color.setHex(0xc8f7ff);
        h.visualPart.scale.setScalar(1.08);
      } else {
        h.accentMesh.material.color.setHex(h.baseColor);
        h.visualPart.scale.setScalar(1.0);
      }
    }
  }

  findNearestHandle(worldPos, maxRadius = 0.095) {
    if (this.mode !== 'align' || !worldPos) return null;
    this.pianoGroup.updateMatrixWorld(true);
    const tmp = new THREE.Vector3();
    let best = null;
    let bestDist = maxRadius;

    for (const h of this.handles) {
      h.hitTarget.getWorldPosition(tmp);
      const d = tmp.distanceTo(worldPos);
      if (d < bestDist) {
        bestDist = d;
        best = { handleId: h.id, distance: d, worldPos: tmp.clone() };
      }
    }
    return best;
  }

  raycastHandle(rayOrigin, rayDir) {
    if (this.mode !== 'align') return null;
    this.pianoGroup.updateMatrixWorld(true);
    this._raycaster.set(rayOrigin, rayDir);
    const targets = this.handles.map((h) => h.hitTarget);
    const hits = this._raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;
    const hit = hits[0];
    const matched = this.handles.find((h) => h.hitTarget === hit.object);
    if (!matched) return null;
    return {
      handleId: matched.id,
      distance: hit.distance,
      point: hit.point.clone(),
    };
  }

  _worldToPianoLocal(worldPt) {
    this.pianoGroup.updateMatrixWorld(true);
    this._invPianoMat.copy(this.pianoGroup.matrixWorld).invert();
    return worldPt.clone().applyMatrix4(this._invPianoMat);
  }

  beginGrab(handleId, grabWorldPos, grabberId, rayDistance = null, twistAngle = null) {
    if (this.mode !== 'align') return false;
    const handle = this.handles.find((h) => h.id === handleId);
    if (!handle) return false;

    this.pianoGroup.updateMatrixWorld(true);
    const grabLocal = this._worldToPianoLocal(grabWorldPos);
    const handleLocal = handle.holder.position.clone();
    const orbitAngle = Math.atan2(grabLocal.y - handleLocal.y, grabLocal.x - handleLocal.x);

    // Opposite-end pivot world position for left/right end levers
    const oppNormX = handleId === 'leverLeft' ? LEVER_NORM_X : -LEVER_NORM_X;
    const oppLocal = new THREE.Vector3(oppNormX * this.width, 0, DEFAULT_KEY_DEPTH * 0.5);
    const oppPivotWorld = oppLocal.clone().applyMatrix4(this.pianoGroup.matrixWorld);

    this.activeGrab = {
      handleId,
      kind: handle.kind,
      handle,
      grabberId,
      rayDistance,
      startGrabWorld: grabWorldPos.clone(),
      lastGrabWorld: grabWorldPos.clone(),
      startPianoPos: this.pianoGroup.position.clone(),
      startPianoYaw: this.pianoGroup.rotation.y,
      startRollDeg: this.rollDeg,
      lastTwistAngle: twistAngle,
      lastOrbitAngle: orbitAngle,
      oppLocal,
      oppPivotWorld,
    };
    this._updateHandleVisuals();
    return true;
  }

  updateGrab(grabberId, grabWorldPos, twistAngle = null) {
    if (this.mode !== 'align' || !this.activeGrab) return false;
    if (this.activeGrab.grabberId !== grabberId) return false;

    // Guard against single-frame tracking glitches
    if (grabWorldPos.distanceTo(this.activeGrab.lastGrabWorld) > 0.18) {
      this.endGrab(grabberId);
      return false;
    }
    this.activeGrab.lastGrabWorld.copy(grabWorldPos);

    const g = this.activeGrab;

    if (g.kind === 'pushPull') {
      // Measure hand displacement projected into piano's local X and Z axes
      const deltaWorld = new THREE.Vector3().subVectors(grabWorldPos, g.startGrabWorld);
      const yaw = g.startPianoYaw;
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);

      const localDx = deltaWorld.x * cos - deltaWorld.z * sin;
      const localDz = deltaWorld.x * sin + deltaWorld.z * cos;

      const moveX = localDx * GEAR_PUSH_PULL_X;
      const moveZ = localDz * GEAR_PUSH_PULL_Z;

      this.pianoGroup.position.set(
        g.startPianoPos.x + moveX * cos + moveZ * sin,
        g.startPianoPos.y,
        g.startPianoPos.z - moveX * sin + moveZ * cos
      );

      // Subtle tactile travel on the handle rail
      g.handle.visualPart.position.set(
        THREE.MathUtils.clamp(localDx * 0.25, -0.025, 0.025),
        0,
        THREE.MathUtils.clamp(localDz * 0.35, -0.032, 0.032)
      );
      return true;
    }

    if (g.kind === 'lever') {
      // Moving lever up/down lifts/lowers THAT end by 10:1 while pivoting around the opposite end
      const dyWorld = grabWorldPos.y - g.startGrabWorld.y;
      const endDeltaY = dyWorld * GEAR_LEVER_END_Y;
      const leverSpan = this.width * LEVER_NORM_X * 2;
      const sign = g.handleId === 'leverLeft' ? -1 : 1;
      const deltaRollDeg = THREE.MathUtils.radToDeg(Math.atan2(endDeltaY, leverSpan)) * sign;
      const newRollDeg = THREE.MathUtils.clamp(g.startRollDeg + deltaRollDeg, -10, 10);

      const rollRad = THREE.MathUtils.degToRad(newRollDeg);
      const euler = new THREE.Euler(0, g.startPianoYaw, rollRad, 'YXZ');
      const oppRotated = g.oppLocal.clone().applyEuler(euler);

      this.rollDeg = newRollDeg;
      this.pianoGroup.rotation.set(0, g.startPianoYaw, rollRad, 'YXZ');
      this.pianoGroup.position.copy(g.oppPivotWorld).sub(oppRotated);

      // Visual lever tilt feedback (up/down)
      g.handle.visualPart.rotation.x = THREE.MathUtils.clamp(-dyWorld * 5.0, -0.75, 0.75);
      return true;
    }

    if (g.kind === 'knob') {
      // Combine wrist/controller roll twist OR circular cranking around the dial
      let dAngle = 0;
      if (typeof twistAngle === 'number' && typeof g.lastTwistAngle === 'number') {
        dAngle = shortestAngleDiff(g.lastTwistAngle, twistAngle);
      }
      g.lastTwistAngle = twistAngle;

      // Also check circular cranking around knob center if hand is offset from center
      const grabLocal = this._worldToPianoLocal(grabWorldPos);
      const hPos = g.handle.holder.position;
      const rx = grabLocal.x - hPos.x;
      const ry = grabLocal.y - hPos.y;
      const r = Math.hypot(rx, ry);
      if (r > 0.018) {
        const orbitAngle = Math.atan2(ry, rx);
        const dOrbit = shortestAngleDiff(g.lastOrbitAngle, orbitAngle);
        g.lastOrbitAngle = orbitAngle;
        if (Math.abs(dOrbit) > Math.abs(dAngle)) {
          dAngle = dOrbit;
        }
      }

      // Clamp per-frame angle delta to keep ultra-smooth precision
      dAngle = THREE.MathUtils.clamp(dAngle, -0.35, 0.35);
      if (Math.abs(dAngle) < 0.001) return true;

      g.handle.dialAngle += dAngle;
      g.handle.visualPart.rotation.z = g.handle.dialAngle;

      // Clockwise twist (negative math angle in XY facing +Z) -> positive adjustment
      const deltaMeters = -dAngle * GEAR_KNOB_METERS_PER_RAD;
      if (g.handleId === 'knobY') {
        this.nudgePosition(0, deltaMeters, 0);
      } else if (g.handleId === 'knobZ') {
        this.nudgePosition(0, 0, deltaMeters);
      }
      return true;
    }

    return false;
  }

  endGrab(grabberId) {
    if (!this.activeGrab) return;
    if (grabberId && this.activeGrab.grabberId !== grabberId) return;
    const endedKind = this.activeGrab.kind;
    this.activeGrab = null;
    this._resetHandleVisualOffsets();
    this._updateHandleVisuals();
    if (endedKind === 'lever') {
      this._persist();
    }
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
    this.pianoGroup.position.x += dxLocal * cos + dzLocal * sin;
    this.pianoGroup.position.y += dy;
    this.pianoGroup.position.z += -dxLocal * sin + dzLocal * cos;
  }

  _applyPivotRotation(newYaw, newRollDeg) {
    this.pianoGroup.updateMatrixWorld(true);
    const c4Local = new THREE.Vector3(C4_KEY.normX * this.width, 0, 0.085);
    const pivotWorld = c4Local.clone().applyMatrix4(this.pianoGroup.matrixWorld);

    const rollRad = THREE.MathUtils.degToRad(newRollDeg);
    const euler = new THREE.Euler(0, newYaw, rollRad, 'YXZ');
    const c4Rotated = c4Local.clone().applyEuler(euler);

    this.pianoGroup.rotation.set(0, newYaw, rollRad, 'YXZ');
    this.pianoGroup.position.copy(pivotWorld).sub(c4Rotated);
  }

  nudgeYaw(deltaDeg) {
    const newYaw = this.pianoGroup.rotation.y + THREE.MathUtils.degToRad(deltaDeg);
    this._applyPivotRotation(newYaw, this.rollDeg);
  }

  setRoll(deg) {
    this.rollDeg = THREE.MathUtils.clamp(deg, -10, 10);
    this._applyPivotRotation(this.pianoGroup.rotation.y, this.rollDeg);
    this._persist();
  }

  nudgeRoll(deltaDeg) {
    this.setRoll(this.rollDeg + deltaDeg);
  }

  nudgeWidth(deltaMeters) {
    this.pianoGroup.updateMatrixWorld(true);
    const c4LocalBefore = new THREE.Vector3(C4_KEY.normX * this.width, 0, 0.085);
    const c4World = c4LocalBefore.clone().applyMatrix4(this.pianoGroup.matrixWorld);

    this.setWidth(this.width + deltaMeters);

    const euler = new THREE.Euler(
      0,
      this.pianoGroup.rotation.y,
      THREE.MathUtils.degToRad(this.rollDeg),
      'YXZ'
    );
    const c4RotatedAfter = new THREE.Vector3(C4_KEY.normX * this.width, 0, 0.085).applyEuler(euler);
    this.pianoGroup.position.copy(c4World).sub(c4RotatedAfter);

    this._persist();
    this.onWidthChanged?.(this.width);
  }

  resetWidth() {
    this.nudgeWidth(DEFAULT_PIANO_WIDTH - this.width);
  }

  resetWidthAndLevel() {
    this.rollDeg = 0;
    this.nudgeWidth(DEFAULT_PIANO_WIDTH - this.width);
    this._applyPivotRotation(this.pianoGroup.rotation.y, 0);
    this._persist();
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
    this.pianoGroup.rotation.set(0, yaw, THREE.MathUtils.degToRad(this.rollDeg), 'YXZ');
    this.pianoGroup.position.set(
      camPos.x + flatForward.x * 0.56,
      Math.max(0.45, camPos.y - 0.38),
      camPos.z + flatForward.z * 0.56
    );
  }
}
