import * as THREE from 'three';
import {
  ALL_KEYS,
  DEFAULT_PIANO_WIDTH,
  DEFAULT_KEY_DEPTH,
  BLACK_KEY_DEPTH,
} from '../core/pianoLayout.js';

export class DesktopPiano {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'DesktopPiano';
    this.width = DEFAULT_PIANO_WIDTH;
    this._build();
  }

  _build() {
    const whiteMat = new THREE.MeshStandardMaterial({
      color: 0xf4f6fb,
      roughness: 0.28,
      metalness: 0.05,
    });
    const blackMat = new THREE.MeshStandardMaterial({
      color: 0x161b24,
      roughness: 0.35,
      metalness: 0.12,
    });
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x121824,
      roughness: 0.55,
      metalness: 0.2,
    });
    const feltMat = new THREE.MeshStandardMaterial({
      color: 0x6e1828,
      roughness: 0.9,
    });

    const totalW = DEFAULT_PIANO_WIDTH;
    const whiteHeight = 0.022;
    const blackHeight = 0.013;

    // Keybed & back chassis around origin (0,0,0) = back edge at top of white keys
    const keybed = new THREE.Mesh(
      new THREE.BoxGeometry(totalW + 0.04, 0.032, DEFAULT_KEY_DEPTH + 0.06),
      bodyMat
    );
    keybed.position.set(0, -whiteHeight - 0.016, (DEFAULT_KEY_DEPTH - 0.04) * 0.5);
    this.group.add(keybed);

    const fallboard = new THREE.Mesh(
      new THREE.BoxGeometry(totalW + 0.04, 0.06, 0.05),
      bodyMat
    );
    fallboard.position.set(0, 0.004, -0.027);
    this.group.add(fallboard);

    // Side cheeks
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(
        new THREE.BoxGeometry(0.02, 0.045, DEFAULT_KEY_DEPTH + 0.04),
        bodyMat
      );
      cheek.position.set(side * (totalW * 0.5 + 0.01), -0.004, DEFAULT_KEY_DEPTH * 0.5 - 0.01);
      this.group.add(cheek);
    }

    // Thin red felt strip along back of keys
    const felt = new THREE.Mesh(
      new THREE.BoxGeometry(totalW, 0.004, 0.005),
      feltMat
    );
    felt.position.set(0, 0.001, 0.0025);
    this.group.add(felt);

    // White & black keys via InstancedMesh (2 draw calls)
    const whiteKeys = ALL_KEYS.filter((k) => !k.isBlack);
    const blackKeys = ALL_KEYS.filter((k) => k.isBlack);

    const whiteGeo = new THREE.BoxGeometry(1, whiteHeight, DEFAULT_KEY_DEPTH);
    const whiteMesh = new THREE.InstancedMesh(whiteGeo, whiteMat, whiteKeys.length);
    const dummy = new THREE.Object3D();

    whiteKeys.forEach((key, idx) => {
      const kw = key.normWidth * totalW * 0.94;
      dummy.position.set(key.normX * totalW, -whiteHeight * 0.5, DEFAULT_KEY_DEPTH * 0.5);
      dummy.scale.set(kw, 1, 1);
      dummy.updateMatrix();
      whiteMesh.setMatrixAt(idx, dummy.matrix);
    });
    whiteMesh.instanceMatrix.needsUpdate = true;
    this.group.add(whiteMesh);

    const blackGeo = new THREE.BoxGeometry(1, blackHeight, BLACK_KEY_DEPTH);
    const blackMesh = new THREE.InstancedMesh(blackGeo, blackMat, blackKeys.length);

    blackKeys.forEach((key, idx) => {
      const kw = key.normWidth * totalW;
      dummy.position.set(key.normX * totalW, blackHeight * 0.5 - 0.001, BLACK_KEY_DEPTH * 0.5);
      dummy.scale.set(kw, 1, 1);
      dummy.updateMatrix();
      blackMesh.setMatrixAt(idx, dummy.matrix);
    });
    blackMesh.instanceMatrix.needsUpdate = true;
    this.group.add(blackMesh);
  }

  setWidth(width) {
    this.width = width;
    this.group.scale.x = width / DEFAULT_PIANO_WIDTH;
  }

  setVisible(visible) {
    this.group.visible = visible;
  }
}
