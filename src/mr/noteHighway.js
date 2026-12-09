import * as THREE from 'three';
import {
  ALL_KEYS,
  DEFAULT_PIANO_WIDTH,
  DEFAULT_KEY_DEPTH,
  BLACK_KEY_DEPTH,
  getKeyInfo,
} from '../core/pianoLayout.js';

const MAX_INSTANCES = 512;
const HIGHWAY_LENGTH = 0.58; // meters
const LOOKAHEAD_SECONDS = 3.0;

const COLOR_RH_WHITE = new THREE.Color('#38e8ff');
const COLOR_RH_BLACK = new THREE.Color('#1485ff');
const COLOR_LH_WHITE = new THREE.Color('#ffaa33');
const COLOR_LH_BLACK = new THREE.Color('#ff477e');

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
    this._buildHighwaySurface();
    this._buildNoteInstances();
    this._buildKeyGlowInstances();
    this._rebuildGrid();
    this.setTilt(this.tiltDeg);
  }

  _buildHighwaySurface() {
    const backdropGeo = new THREE.PlaneGeometry(1, HIGHWAY_LENGTH);
    const backdropMat = new THREE.MeshBasicMaterial({
      color: 0x060b14,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.backdrop = new THREE.Mesh(backdropGeo, backdropMat);
    this.backdrop.position.set(0, HIGHWAY_LENGTH * 0.5, 0);
    this.tiltPivot.add(this.backdrop);

    const hitLineGeo = new THREE.BoxGeometry(1, 0.005, 0.006);
    const hitLineMat = new THREE.MeshBasicMaterial({
      color: 0x72f2ff,
      transparent: true,
      opacity: 0.85,
    });
    this.hitLine = new THREE.Mesh(hitLineGeo, hitLineMat);
    this.hitLine.position.set(0, 0, 0.004);
    this.tiltPivot.add(this.hitLine);
  }

  _buildNoteInstances() {
    const noteGeo = new THREE.BoxGeometry(1, 1, 0.012);
    const noteMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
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

  _buildKeyGlowInstances() {
    const glowGeo = new THREE.BoxGeometry(1, 0.004, 1);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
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

    // Vertical guide lines at every C (C1..C8) plus A0 outer border
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x6ba7d6,
      transparent: true,
      opacity: 0.28,
    });

    const positions = [];
    for (const key of ALL_KEYS) {
      if (key.semitone === 0 && !key.isBlack) {
        const leftEdge = (key.normX - key.normWidth * 0.5) * this.width;
        positions.push(leftEdge, 0, 0.002, leftEdge, HIGHWAY_LENGTH, 0.002);
      }
    }
    // Left and right outer edges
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

  update(song, currentTime) {
    if (!song || !song.notes || song.notes.length === 0) {
      this.noteMesh.count = 0;
      this.keyGlowMesh.count = 0;
      return;
    }

    const windowEnd = currentTime + LOOKAHEAD_SECONDS;
    const notes = song.notes;

    let noteCount = 0;
    let glowCount = 0;
    const activeGlowByMidi = new Map();

    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (n.time > windowEnd) break;
      const nEnd = n.time + n.duration;
      if (nEnd < currentTime) continue;

      const key = getKeyInfo(n.midi);
      if (!key) continue;

      const color = this._getNoteColor(n);

      // Active key glow if note is currently being held
      if (n.time <= currentTime && nEnd >= currentTime) {
        activeGlowByMidi.set(n.midi, { key, color });
      }

      if (noteCount < MAX_INSTANCES) {
        const tStart = Math.max(n.time, currentTime);
        const tEnd = Math.min(nEnd, windowEnd);

        const y0 = ((tStart - currentTime) / LOOKAHEAD_SECONDS) * HIGHWAY_LENGTH;
        const y1 = ((tEnd - currentTime) / LOOKAHEAD_SECONDS) * HIGHWAY_LENGTH;
        const h = Math.max(0.007, y1 - y0 - 0.004);
        const yCenter = y0 + h * 0.5;
        const w = key.normWidth * this.width * (key.isBlack ? 0.92 : 0.86);

        this._dummy.position.set(key.normX * this.width, yCenter, key.isBlack ? 0.011 : 0.007);
        this._dummy.scale.set(w, h, 1);
        this._dummy.updateMatrix();

        this.noteMesh.setMatrixAt(noteCount, this._dummy.matrix);
        this.noteMesh.setColorAt(noteCount, color);
        noteCount += 1;
      }
    }

    this.noteMesh.count = noteCount;
    this.noteMesh.instanceMatrix.needsUpdate = true;
    if (this.noteMesh.instanceColor) {
      this.noteMesh.instanceColor.needsUpdate = true;
    }

    for (const { key, color } of activeGlowByMidi.values()) {
      if (glowCount >= ALL_KEYS.length) break;
      const depth = key.isBlack ? BLACK_KEY_DEPTH * 0.65 : DEFAULT_KEY_DEPTH * 0.45;
      const y = key.isBlack ? 0.015 : 0.003;
      const w = key.normWidth * this.width * (key.isBlack ? 0.95 : 0.88);

      this._dummy.position.set(key.normX * this.width, y, depth * 0.5 + 0.002);
      this._dummy.scale.set(w, 1, depth);
      this._dummy.updateMatrix();

      this.keyGlowMesh.setMatrixAt(glowCount, this._dummy.matrix);
      this.keyGlowMesh.setColorAt(glowCount, color);
      glowCount += 1;
    }

    this.keyGlowMesh.count = glowCount;
    this.keyGlowMesh.instanceMatrix.needsUpdate = true;
    if (this.keyGlowMesh.instanceColor) {
      this.keyGlowMesh.instanceColor.needsUpdate = true;
    }
  }
}
