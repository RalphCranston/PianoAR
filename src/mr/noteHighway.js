import * as THREE from 'three';
import {
  ALL_KEYS,
  DEFAULT_PIANO_WIDTH,
  DEFAULT_KEY_DEPTH,
  BLACK_KEY_DEPTH,
  getKeyInfo,
} from '../core/pianoLayout.js';

const MAX_INSTANCES = 512;
const MAX_BEAT_LINES = 32;
const HIGHWAY_LENGTH = 0.58; // meters
const LOOKAHEAD_SECONDS = 3.0;

const COLOR_RH_WHITE = new THREE.Color('#48f0ff');
const COLOR_RH_BLACK = new THREE.Color('#2688ff');
const COLOR_LH_WHITE = new THREE.Color('#ffb845');
const COLOR_LH_BLACK = new THREE.Color('#ff4f8b');

const COLOR_BEAT = new THREE.Color('#4f8ec4');
const COLOR_MEASURE = new THREE.Color('#9cd8ff');

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function createBackdropTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  // Canvas top (y=0) maps to UV v=1 (top of highway); bottom (y=256) maps to v=0 (keys)
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0.0, 'rgba(6, 12, 24, 0.0)');
  grad.addColorStop(0.28, 'rgba(6, 12, 24, 0.16)');
  grad.addColorStop(0.75, 'rgba(6, 12, 24, 0.36)');
  grad.addColorStop(1.0, 'rgba(6, 12, 24, 0.52)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createNoteTexture() {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, w, h);

  // Rounded capsule fill with vertical gradient (hotter near bottom leading edge y=h)
  ctx.save();
  roundRectPath(ctx, 4, 4, w - 8, h - 8, 22);
  ctx.clip();

  const bodyGrad = ctx.createLinearGradient(0, 0, 0, h);
  bodyGrad.addColorStop(0.0, 'rgba(215, 225, 235, 0.80)');
  bodyGrad.addColorStop(0.55, 'rgba(242, 248, 255, 0.92)');
  bodyGrad.addColorStop(0.92, 'rgba(255, 255, 255, 1.0)');
  bodyGrad.addColorStop(1.0, 'rgba(255, 255, 255, 1.0)');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(4, 4, w - 8, h - 8);

  // Glossy left-center highlight stripe
  const shineGrad = ctx.createLinearGradient(12, 0, w * 0.55, 0);
  shineGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  shineGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.42)');
  shineGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = shineGrad;
  ctx.fillRect(10, 6, w * 0.5, h - 12);

  // Subtle dark inner vignette near side edges for crisp definition
  const edgeGrad = ctx.createLinearGradient(0, 0, w, 0);
  edgeGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.25)');
  edgeGrad.addColorStop(0.18, 'rgba(0, 0, 0, 0.0)');
  edgeGrad.addColorStop(0.82, 'rgba(0, 0, 0, 0.0)');
  edgeGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.25)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(4, 4, w - 8, h - 8);
  ctx.restore();

  // Bright luminous border rim
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 4;
  roundRectPath(ctx, 6, 6, w - 12, h - 12, 20);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGlowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const cx = size * 0.5;
  const grad = ctx.createRadialGradient(cx, cx, 2, cx, cx, cx);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.65)');
  grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.18)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createKeyGlowTexture() {
  const w = 64;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Horizontal soft side edges + vertical fade toward front of key (y=h)
  const vGrad = ctx.createLinearGradient(0, 0, 0, h);
  vGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  vGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.78)');
  vGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = vGrad;
  roundRectPath(ctx, 6, 2, w - 12, h - 4, 12);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class NoteHighway {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'NoteHighway';

    this.width = DEFAULT_PIANO_WIDTH;
    this.tiltDeg = 65;

    // Tilt pivot sits right at the back edge of the keys
    this.tiltPivot = new THREE.Group();
    this.tiltPivot.position.set(0, 0.004, 0);
    this.group.add(this.tiltPivot);

    this.gridGroup = new THREE.Group();
    this.tiltPivot.add(this.gridGroup);

    this._dummy = new THREE.Object3D();
    this._tempColor = new THREE.Color();

    this._backdropTex = createBackdropTexture();
    this._noteTex = createNoteTexture();
    this._glowTex = createGlowTexture();
    this._keyGlowTex = createKeyGlowTexture();

    this._buildHighwaySurface();
    this._buildBlackLaneInstances();
    this._buildBeatLineInstances();
    this._buildNoteGlowInstances();
    this._buildNoteInstances();
    this._buildHitFlareInstances();
    this._buildKeyGlowInstances();
    this._rebuildGrid();
    this.setTilt(this.tiltDeg);
  }

  _buildHighwaySurface() {
    const backdropGeo = new THREE.PlaneGeometry(1, HIGHWAY_LENGTH);
    const backdropMat = new THREE.MeshBasicMaterial({
      map: this._backdropTex,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.backdrop = new THREE.Mesh(backdropGeo, backdropMat);
    this.backdrop.position.set(0, HIGHWAY_LENGTH * 0.5, 0);
    this.tiltPivot.add(this.backdrop);

    // Core glowing hit line
    const hitLineGeo = new THREE.PlaneGeometry(1, 0.006);
    const hitLineMat = new THREE.MeshBasicMaterial({
      color: 0x9ef7ff,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.hitLine = new THREE.Mesh(hitLineGeo, hitLineMat);
    this.hitLine.position.set(0, 0, 0.004);
    this.tiltPivot.add(this.hitLine);

    // Wide soft additive bloom under the hit line
    const hitBloomGeo = new THREE.PlaneGeometry(1, 0.036);
    const hitBloomMat = new THREE.MeshBasicMaterial({
      map: this._glowTex,
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.hitBloom = new THREE.Mesh(hitBloomGeo, hitBloomMat);
    this.hitBloom.position.set(0, 0.002, 0.003);
    this.tiltPivot.add(this.hitBloom);
  }

  _buildBlackLaneInstances() {
    const blackCount = ALL_KEYS.filter((k) => k.isBlack).length;
    const laneGeo = new THREE.PlaneGeometry(1, HIGHWAY_LENGTH);
    const laneMat = new THREE.MeshBasicMaterial({
      color: 0x040812,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.blackLaneMesh = new THREE.InstancedMesh(laneGeo, laneMat, blackCount);
    this.blackLaneMesh.frustumCulled = false;
    this.tiltPivot.add(this.blackLaneMesh);
  }

  _buildBeatLineInstances() {
    const beatGeo = new THREE.PlaneGeometry(1, 0.0025);
    const beatMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.beatLinesMesh = new THREE.InstancedMesh(beatGeo, beatMat, MAX_BEAT_LINES);
    this.beatLinesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beatLinesMesh.frustumCulled = false;
    for (let i = 0; i < MAX_BEAT_LINES; i++) {
      this.beatLinesMesh.setColorAt(i, COLOR_BEAT);
    }
    this.beatLinesMesh.instanceColor.needsUpdate = true;
    this.beatLinesMesh.count = 0;
    this.tiltPivot.add(this.beatLinesMesh);
  }

  _buildNoteGlowInstances() {
    const glowGeo = new THREE.PlaneGeometry(1, 1);
    const glowMat = new THREE.MeshBasicMaterial({
      map: this._glowTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.noteGlowMesh = new THREE.InstancedMesh(glowGeo, glowMat, MAX_INSTANCES);
    this.noteGlowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.noteGlowMesh.frustumCulled = false;

    const initColor = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_INSTANCES; i++) {
      this.noteGlowMesh.setColorAt(i, initColor);
    }
    this.noteGlowMesh.instanceColor.needsUpdate = true;
    this.noteGlowMesh.count = 0;
    this.tiltPivot.add(this.noteGlowMesh);
  }

  _buildNoteInstances() {
    const noteGeo = new THREE.PlaneGeometry(1, 1);
    const noteMat = new THREE.MeshBasicMaterial({
      map: this._noteTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.noteMesh = new THREE.InstancedMesh(noteGeo, noteMat, MAX_INSTANCES);
    this.noteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.noteMesh.frustumCulled = false;

    const initColor = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_INSTANCES; i++) {
      this.noteMesh.setColorAt(i, initColor);
    }
    this.noteMesh.instanceColor.needsUpdate = true;
    this.noteMesh.count = 0;
    this.tiltPivot.add(this.noteMesh);
  }

  _buildHitFlareInstances() {
    const flareGeo = new THREE.PlaneGeometry(1, 1);
    const flareMat = new THREE.MeshBasicMaterial({
      map: this._glowTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.hitFlareMesh = new THREE.InstancedMesh(flareGeo, flareMat, ALL_KEYS.length);
    this.hitFlareMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.hitFlareMesh.frustumCulled = false;

    const initColor = new THREE.Color(0xffffff);
    for (let i = 0; i < ALL_KEYS.length; i++) {
      this.hitFlareMesh.setColorAt(i, initColor);
    }
    this.hitFlareMesh.instanceColor.needsUpdate = true;
    this.hitFlareMesh.count = 0;
    this.tiltPivot.add(this.hitFlareMesh);
  }

  _buildKeyGlowInstances() {
    const glowGeo = new THREE.PlaneGeometry(1, 1);
    const glowMat = new THREE.MeshBasicMaterial({
      map: this._keyGlowTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.keyGlowMesh = new THREE.InstancedMesh(glowGeo, glowMat, ALL_KEYS.length);
    this.keyGlowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.keyGlowMesh.frustumCulled = false;

    const initColor = new THREE.Color(0xffffff);
    for (let i = 0; i < ALL_KEYS.length; i++) {
      this.keyGlowMesh.setColorAt(i, initColor);
    }
    this.keyGlowMesh.instanceColor.needsUpdate = true;
    this.keyGlowMesh.count = 0;
    this.group.add(this.keyGlowMesh);
  }

  _rebuildGrid() {
    while (this.gridGroup.children.length > 0) {
      const child = this.gridGroup.children.pop();
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }

    this.backdrop.scale.x = this.width;
    this.hitLine.scale.x = this.width;
    this.hitBloom.scale.x = this.width;

    // Update black-key lane strip transforms
    let bIdx = 0;
    for (const key of ALL_KEYS) {
      if (!key.isBlack) continue;
      this._dummy.position.set(key.normX * this.width, HIGHWAY_LENGTH * 0.5, 0.001);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(key.normWidth * this.width, 1, 1);
      this._dummy.updateMatrix();
      this.blackLaneMesh.setMatrixAt(bIdx, this._dummy.matrix);
      bIdx += 1;
    }
    this.blackLaneMesh.instanceMatrix.needsUpdate = true;

    // Vertical guide lines at every C (C1..C8) plus A0/C8 outer borders
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x82c7f5,
      transparent: true,
      opacity: 0.30,
    });

    const positions = [];
    for (const key of ALL_KEYS) {
      if (key.semitone === 0 && !key.isBlack) {
        const leftEdge = (key.normX - key.normWidth * 0.5) * this.width;
        positions.push(leftEdge, 0, 0.002, leftEdge, HIGHWAY_LENGTH, 0.002);
      }
    }
    positions.push(-this.width * 0.5, 0, 0.002, -this.width * 0.5, HIGHWAY_LENGTH, 0.002);
    positions.push(this.width * 0.5, 0, 0.002, this.width * 0.5, HIGHWAY_LENGTH, 0.002);

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const lines = new THREE.LineSegments(lineGeo, lineMat);
    this.gridGroup.add(lines);
  }

  setWidth(width) {
    this.width = width;
    this._rebuildGrid();
  }

  setTilt(deg) {
    this.tiltDeg = THREE.MathUtils.clamp(deg, 10, 90);
    // 90° = vertical wall; 10° = nearly flat Guitar Hero runway streaming toward player
    this.tiltPivot.rotation.x = -THREE.MathUtils.degToRad(90 - this.tiltDeg);
  }

  _getNoteColor(note) {
    if (note.hand === 'left') {
      return note.isBlack ? COLOR_LH_BLACK : COLOR_LH_WHITE;
    }
    return note.isBlack ? COLOR_RH_BLACK : COLOR_RH_WHITE;
  }

  _updateBeatLines(song, currentTime) {
    const bpm = song?.bpm > 20 ? song.bpm : 120;
    const beatSec = 60 / bpm;
    const firstBeatIdx = Math.ceil(currentTime / beatSec);
    const windowEnd = currentTime + LOOKAHEAD_SECONDS;

    let count = 0;
    for (let idx = firstBeatIdx; count < MAX_BEAT_LINES; idx++) {
      const bt = idx * beatSec;
      if (bt > windowEnd) break;
      if (bt < 0) continue;

      const y = ((bt - currentTime) / LOOKAHEAD_SECONDS) * HIGHWAY_LENGTH;
      const isMeasure = idx % 4 === 0;

      this._dummy.position.set(0, y, 0.0025);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(this.width, isMeasure ? 1.8 : 0.9, 1);
      this._dummy.updateMatrix();

      this.beatLinesMesh.setMatrixAt(count, this._dummy.matrix);
      this.beatLinesMesh.setColorAt(count, isMeasure ? COLOR_MEASURE : COLOR_BEAT);
      count += 1;
    }

    this.beatLinesMesh.count = count;
    this.beatLinesMesh.instanceMatrix.needsUpdate = true;
    if (this.beatLinesMesh.instanceColor) {
      this.beatLinesMesh.instanceColor.needsUpdate = true;
    }
  }

  update(song, currentTime) {
    if (!song || !song.notes || song.notes.length === 0) {
      this.noteMesh.count = 0;
      this.noteGlowMesh.count = 0;
      this.hitFlareMesh.count = 0;
      this.keyGlowMesh.count = 0;
      this.beatLinesMesh.count = 0;
      return;
    }

    this._updateBeatLines(song, currentTime);

    const windowEnd = currentTime + LOOKAHEAD_SECONDS;
    const notes = song.notes;

    let noteCount = 0;
    let glowCount = 0;
    const activeByMidi = new Map();

    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (n.time > windowEnd) break;
      const nEnd = n.time + n.duration;
      if (nEnd < currentTime) continue;

      const key = getKeyInfo(n.midi);
      if (!key) continue;

      const baseColor = this._getNoteColor(n);

      // Track currently sounding notes for hit flares and key glow
      if (n.time <= currentTime && nEnd >= currentTime) {
        activeByMidi.set(n.midi, {
          key,
          color: baseColor,
          age: currentTime - n.time,
        });
      }

      if (noteCount < MAX_INSTANCES) {
        const tStart = Math.max(n.time, currentTime);
        const tEnd = Math.min(nEnd, windowEnd);

        const y0 = ((tStart - currentTime) / LOOKAHEAD_SECONDS) * HIGHWAY_LENGTH;
        const y1 = ((tEnd - currentTime) / LOOKAHEAD_SECONDS) * HIGHWAY_LENGTH;
        const h = Math.max(0.011, y1 - y0 - 0.003);
        const yCenter = y0 + h * 0.5;
        const w = key.normWidth * this.width * (key.isBlack ? 0.94 : 0.86);

        // Brighten slightly as the note reaches the hit line
        const distSec = Math.max(0, n.time - currentTime);
        const proximityBoost = distSec < 0.35 ? 1.0 - distSec / 0.35 : 0;
        if (proximityBoost > 0) {
          this._tempColor.setRGB(
            Math.min(1, baseColor.r + 0.25 * proximityBoost),
            Math.min(1, baseColor.g + 0.25 * proximityBoost),
            Math.min(1, baseColor.b + 0.25 * proximityBoost)
          );
        } else {
          this._tempColor.copy(baseColor);
        }

        const zNote = key.isBlack ? 0.009 : 0.0065;
        this._dummy.position.set(key.normX * this.width, yCenter, zNote);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(w, h, 1);
        this._dummy.updateMatrix();

        this.noteMesh.setMatrixAt(noteCount, this._dummy.matrix);
        this.noteMesh.setColorAt(noteCount, this._tempColor);

        // Soft additive glow halo right behind each note
        this._dummy.position.set(key.normX * this.width, yCenter, zNote - 0.002);
        this._dummy.scale.set(w * 2.1, h + 0.036, 1);
        this._dummy.updateMatrix();

        this.noteGlowMesh.setMatrixAt(noteCount, this._dummy.matrix);
        this.noteGlowMesh.setColorAt(noteCount, baseColor);

        noteCount += 1;
      }
    }

    this.noteMesh.count = noteCount;
    this.noteMesh.instanceMatrix.needsUpdate = true;
    this.noteMesh.instanceColor.needsUpdate = true;

    this.noteGlowMesh.count = noteCount;
    this.noteGlowMesh.instanceMatrix.needsUpdate = true;
    this.noteGlowMesh.instanceColor.needsUpdate = true;

    // Active hit flares + glowing key overlays
    for (const { key, color, age } of activeByMidi.values()) {
      if (glowCount >= ALL_KEYS.length) break;

      // Hit flare on the hit line (burst on attack, steady pulse while held)
      const attackBurst = age < 0.16 ? 1.0 + (1.0 - age / 0.16) * 0.75 : 1.0;
      const flareW = key.normWidth * this.width * 3.1 * attackBurst;
      const flareH = 0.068 * attackBurst;

      this._dummy.position.set(key.normX * this.width, 0.003, 0.013);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(flareW, flareH, 1);
      this._dummy.updateMatrix();

      this.hitFlareMesh.setMatrixAt(glowCount, this._dummy.matrix);
      this.hitFlareMesh.setColorAt(glowCount, color);

      // Key aura laid flat over the key surface (-PI/2 around X so plane lies on XZ)
      const depth = key.isBlack ? BLACK_KEY_DEPTH * 0.78 : DEFAULT_KEY_DEPTH * 0.62;
      const yKey = key.isBlack ? 0.015 : 0.003;
      const wKey = key.normWidth * this.width * (key.isBlack ? 1.05 : 0.94);

      this._dummy.position.set(key.normX * this.width, yKey, depth * 0.5 + 0.002);
      this._dummy.rotation.set(-Math.PI * 0.5, 0, 0);
      this._dummy.scale.set(wKey, depth, 1);
      this._dummy.updateMatrix();

      this.keyGlowMesh.setMatrixAt(glowCount, this._dummy.matrix);
      this.keyGlowMesh.setColorAt(glowCount, color);

      glowCount += 1;
    }

    this.hitFlareMesh.count = glowCount;
    this.hitFlareMesh.instanceMatrix.needsUpdate = true;
    this.hitFlareMesh.instanceColor.needsUpdate = true;

    this.keyGlowMesh.count = glowCount;
    this.keyGlowMesh.instanceMatrix.needsUpdate = true;
    this.keyGlowMesh.instanceColor.needsUpdate = true;
  }
}
