import * as THREE from 'three';

const PANEL_WIDTH = 0.62;
const PANEL_HEIGHT = 0.18;
const CANVAS_W = 1024;
const CANVAS_H = 296;

export class XRPanel {
  constructor(actions) {
    this.actions = actions;
    this.group = new THREE.Group();
    this.group.name = 'XRPanel';
    this.group.position.set(0, 0.68, -0.05);
    this.group.rotation.x = 0.14;
    this.group.visible = false;

    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    const geo = new THREE.PlaneGeometry(PANEL_WIDTH, PANEL_HEIGHT);
    const mat = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.group.add(this.mesh);

    this.buttons = [];
    this.hoveredId = null;
    this.lastPokeTime = 0;
    this._stateSignature = '';
    this._raycaster = new THREE.Raycaster();
    this._invMatrix = new THREE.Matrix4();
    this._localPt = new THREE.Vector3();

    this._defineButtons();
  }

  _defineButtons() {
    // Normalized UV-aligned rectangles in canvas pixel space (1024 x 296)
    // Top strip (y: 0..112) = song title, progress bar, calibration banner
    // Row 1 (y: 122..196): Play/Pause, Restart, Prev, Next, Calibrate
    // Row 2 (y: 206..280): Speed-, Speed+, Tilt-, Tilt+, Audio
    const r1y = 122;
    const r2y = 206;
    const bh = 72;

    this.buttons = [
      { id: 'play', x: 20, y: r1y, w: 196, h: bh, label: 'Play', accent: '#38e8ff' },
      { id: 'restart', x: 228, y: r1y, w: 145, h: bh, label: 'Restart' },
      { id: 'prev', x: 385, y: r1y, w: 135, h: bh, label: '< Prev' },
      { id: 'next', x: 532, y: r1y, w: 135, h: bh, label: 'Next >' },
      { id: 'calibrate', x: 679, y: r1y, w: 325, h: bh, label: 'Calibrate Piano', accent: '#ffaa33' },

      { id: 'speedDown', x: 20, y: r2y, w: 145, h: bh, label: 'Speed -' },
      { id: 'speedUp', x: 295, y: r2y, w: 145, h: bh, label: 'Speed +' },
      { id: 'tiltDown', x: 460, y: r2y, w: 135, h: bh, label: 'Tilt -' },
      { id: 'tiltUp', x: 715, y: r2y, w: 135, h: bh, label: 'Tilt +' },
      { id: 'audio', x: 866, y: r2y, w: 138, h: bh, label: 'Audio' },
    ];
  }

  setVisible(visible) {
    this.group.visible = visible;
  }

  _triggerButton(id) {
    switch (id) {
      case 'play': this.actions.onTogglePlay?.(); break;
      case 'restart': this.actions.onRestart?.(); break;
      case 'prev': this.actions.onPrevSong?.(); break;
      case 'next': this.actions.onNextSong?.(); break;
      case 'calibrate': this.actions.onToggleCalibrate?.(); break;
      case 'speedDown': this.actions.onSpeedDelta?.(-0.1); break;
      case 'speedUp': this.actions.onSpeedDelta?.(0.1); break;
      case 'tiltDown': this.actions.onTiltDelta?.(-5); break;
      case 'tiltUp': this.actions.onTiltDelta?.(5); break;
      case 'audio': this.actions.onToggleAudio?.(); break;
      default: break;
    }
  }

  _hitTestUv(uv) {
    if (!uv) return null;
    const cx = uv.x * CANVAS_W;
    const cy = (1 - uv.y) * CANVAS_H;
    for (const btn of this.buttons) {
      if (cx >= btn.x && cx <= btn.x + btn.w && cy >= btn.y && cy <= btn.y + btn.h) {
        return btn.id;
      }
    }
    return null;
  }

  raycastFromController(rayOrigin, rayDir) {
    if (!this.group.visible) return null;
    this._raycaster.set(rayOrigin, rayDir);
    const hits = this._raycaster.intersectObject(this.mesh, false);
    if (hits.length === 0) return null;
    const hit = hits[0];
    return {
      distance: hit.distance,
      point: hit.point,
      buttonId: this._hitTestUv(hit.uv),
    };
  }

  handleSelect(rayOrigin, rayDir) {
    const hit = this.raycastFromController(rayOrigin, rayDir);
    if (hit && hit.buttonId) {
      this._triggerButton(hit.buttonId);
      return true;
    }
    return false;
  }

  checkHandPoke(worldTipPos, nowMs) {
    if (!this.group.visible || !worldTipPos) return false;
    if (nowMs - this.lastPokeTime < 350) return false;

    this.mesh.updateMatrixWorld();
    this._invMatrix.copy(this.mesh.matrixWorld).invert();
    this._localPt.copy(worldTipPos).applyMatrix4(this._invMatrix);

    // Check proximity to plane (z near 0) and within panel bounds
    if (Math.abs(this._localPt.z) > 0.026) return false;
    const u = this._localPt.x / PANEL_WIDTH + 0.5;
    const v = this._localPt.y / PANEL_HEIGHT + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) return false;

    const btnId = this._hitTestUv({ x: u, y: v });
    if (btnId) {
      this.lastPokeTime = nowMs;
      this._triggerButton(btnId);
      return true;
    }
    return false;
  }

  render(state) {
    const sig = [
      state.songTitle,
      state.isPlaying ? 1 : 0,
      Math.round(state.currentTime * 4),
      Math.round(state.duration),
      Math.round(state.speed * 100),
      Math.round(state.tiltDeg),
      state.audioEnabled ? 1 : 0,
      state.calibrating ? 1 : 0,
      state.statusText || '',
      this.hoveredId || '',
    ].join('|');

    if (sig === this._stateSignature) return;
    this._stateSignature = sig;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

    // Background card
    ctx.fillStyle = 'rgba(10, 17, 28, 0.90)';
    this._roundRect(ctx, 4, 4, CANVAS_W - 8, CANVAS_H - 8, 22);
    ctx.fill();

    ctx.strokeStyle = state.calibrating ? '#ffaa33' : 'rgba(56, 232, 255, 0.55)';
    ctx.lineWidth = 3;
    this._roundRect(ctx, 4, 4, CANVAS_W - 8, CANVAS_H - 8, 22);
    ctx.stroke();

    // Header: Song Title & Status
    ctx.fillStyle = '#e8f7ff';
    ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const title = state.songTitle || 'No Song Loaded';
    ctx.fillText(title.slice(0, 38), 24, 38);

    // Status or Time on top right
    ctx.textAlign = 'right';
    ctx.font = '600 22px -apple-system, BlinkMacSystemFont, sans-serif';
    if (state.statusText) {
      ctx.fillStyle = state.calibrating ? '#ffcf70' : '#72f2ff';
      ctx.fillText(state.statusText, CANVAS_W - 24, 38);
    } else {
      ctx.fillStyle = '#9ec2d8';
      ctx.fillText(
        `${this._fmtTime(state.currentTime)} / ${this._fmtTime(state.duration)}`,
        CANVAS_W - 24,
        38
      );
    }

    // Progress bar
    const barX = 24;
    const barY = 74;
    const barW = CANVAS_W - 48;
    const barH = 14;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    this._roundRect(ctx, barX, barY, barW, barH, 7);
    ctx.fill();

    const pct = state.duration > 0 ? Math.max(0, Math.min(1, state.currentTime / state.duration)) : 0;
    if (pct > 0) {
      ctx.fillStyle = '#38e8ff';
      this._roundRect(ctx, barX, barY, Math.max(12, barW * pct), barH, 7);
      ctx.fill();
    }

    // Dynamic labels & values between +/- buttons
    ctx.fillStyle = '#d9f2ff';
    ctx.font = 'bold 25px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(state.speed * 100)}%`, 230, r2Mid());
    ctx.fillText(`${Math.round(state.tiltDeg)}°`, 655, r2Mid());

    function r2Mid() {
      return 206 + 36;
    }

    // Buttons
    for (const btn of this.buttons) {
      const hovered = this.hoveredId === btn.id;
      let label = btn.label;
      let fill = hovered ? 'rgba(56, 232, 255, 0.28)' : 'rgba(255, 255, 255, 0.08)';
      let stroke = btn.accent || 'rgba(148, 198, 230, 0.35)';

      if (btn.id === 'play') {
        label = state.isPlaying ? 'Pause' : 'Play';
        if (state.isPlaying) {
          fill = hovered ? 'rgba(56, 232, 255, 0.42)' : 'rgba(56, 232, 255, 0.22)';
        }
      } else if (btn.id === 'calibrate') {
        label = state.calibrating ? 'Cancel Calibrate' : 'Calibrate Piano';
        if (state.calibrating) {
          fill = 'rgba(255, 170, 51, 0.26)';
        }
      } else if (btn.id === 'audio') {
        label = state.audioEnabled ? 'Audio: ON' : 'Audio: OFF';
        stroke = state.audioEnabled ? '#38e8ff' : 'rgba(148, 198, 230, 0.35)';
      }

      ctx.fillStyle = fill;
      this._roundRect(ctx, btn.x, btn.y, btn.w, btn.h, 14);
      ctx.fill();

      ctx.strokeStyle = hovered ? '#ffffff' : stroke;
      ctx.lineWidth = hovered ? 3 : 2;
      this._roundRect(ctx, btn.x, btn.y, btn.w, btn.h, 14);
      ctx.stroke();

      ctx.fillStyle = '#f2faff';
      ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, btn.x + btn.w * 0.5, btn.y + btn.h * 0.5);
    }

    this.texture.needsUpdate = true;
  }

  _fmtTime(sec) {
    const clamped = Math.max(0, Math.floor(sec));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
