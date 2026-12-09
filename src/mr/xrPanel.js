import * as THREE from 'three';

const PANEL_WIDTH = 0.68;
const PANEL_HEIGHT = 0.235;
const CANVAS_W = 1024;
const CANVAS_H = 356;
const SONGS_PER_PAGE = 6;

export class XRPanel {
  constructor(actions) {
    this.actions = actions;
    this.group = new THREE.Group();
    this.group.name = 'XRPanel';
    this.group.position.set(0, 0.72, -0.05);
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

    this.panelMode = 'play'; // 'placeHands' | 'align' | 'play' | 'songs'
    this.hoveredId = null;
    this.lastPokeTime = 0;
    this._stateSignature = '';
    this._raycaster = new THREE.Raycaster();
    this._invMatrix = new THREE.Matrix4();
    this._localPt = new THREE.Vector3();

    this._songs = [];
    this._songPage = 0;
    this._selectedSongIndex = 0;

    this._defineButtons();
  }

  _defineButtons() {
    this.placeHandsButtons = [
      { id: 'placeNow', x: 24, y: 162, w: 540, h: 82, label: 'Place Over Hands Now', accent: '#38e8ff' },
      { id: 'skipToAlign', x: 584, y: 162, w: 416, h: 82, label: 'Skip to Manual Align', accent: '#ffaa33' },
    ];

    const r1y = 112;
    const r2y = 190;
    const r3y = 268;
    const bh = 68;

    this.alignButtons = [
      { id: 'nudgeLeft', x: 20, y: r1y, w: 155, h: bh, label: '← Left' },
      { id: 'nudgeRight', x: 185, y: r1y, w: 155, h: bh, label: 'Right →' },
      { id: 'nudgeUp', x: 350, y: r1y, w: 155, h: bh, label: '↑ Up' },
      { id: 'nudgeDown', x: 515, y: r1y, w: 155, h: bh, label: '↓ Down' },
      { id: 'nudgeBack', x: 680, y: r1y, w: 155, h: bh, label: 'Back' },
      { id: 'nudgeFwd', x: 845, y: r1y, w: 159, h: bh, label: 'Fwd' },

      { id: 'rotLeft', x: 20, y: r2y, w: 155, h: bh, label: 'Yaw ↺' },
      { id: 'rotRight', x: 185, y: r2y, w: 155, h: bh, label: 'Yaw ↻' },
      { id: 'rollLeftUp', x: 350, y: r2y, w: 155, h: bh, label: 'L ↑' },
      { id: 'rollRightUp', x: 515, y: r2y, w: 155, h: bh, label: 'R ↑' },
      { id: 'widthDown', x: 680, y: r2y, w: 155, h: bh, label: 'W -' },
      { id: 'widthUp', x: 845, y: r2y, w: 159, h: bh, label: 'W +' },

      { id: 'placeHands', x: 20, y: r3y, w: 230, h: bh, label: 'Place Hands', accent: '#38e8ff' },
      { id: 'bringHere', x: 262, y: r3y, w: 230, h: bh, label: 'Bring Here', accent: '#38e8ff' },
      { id: 'resetWidth', x: 504, y: r3y, w: 230, h: bh, label: 'Reset W/Lvl' },
      { id: 'doneAlign', x: 746, y: r3y, w: 258, h: bh, label: 'Done / Lock', accent: '#44f59a' },
    ];

    this.playButtons = [
      { id: 'play', x: 20, y: 118, w: 240, h: 84, label: 'Play', accent: '#38e8ff' },
      { id: 'restart', x: 274, y: 118, w: 210, h: 84, label: 'Restart' },
      { id: 'openSongs', x: 498, y: 118, w: 256, h: 84, label: 'Song List', accent: '#38e8ff' },
      { id: 'calibrate', x: 768, y: 118, w: 236, h: 84, label: 'Align Piano', accent: '#ffaa33' },

      { id: 'speedDown', x: 20, y: 226, w: 145, h: 84, label: 'Speed -' },
      { id: 'speedUp', x: 295, y: 226, w: 145, h: 84, label: 'Speed +' },
      { id: 'tiltDown', x: 460, y: 226, w: 135, h: 84, label: 'Tilt -' },
      { id: 'tiltUp', x: 715, y: 226, w: 135, h: 84, label: 'Tilt +' },
      { id: 'audio', x: 866, y: 226, w: 138, h: 84, label: 'Audio' },
    ];

    this.songSlotButtons = [];
    for (let slot = 0; slot < SONGS_PER_PAGE; slot++) {
      const col = slot % 2;
      const row = Math.floor(slot / 2);
      this.songSlotButtons.push({
        id: `song${slot}`,
        slot,
        x: col === 0 ? 20 : 522,
        y: 78 + row * 64,
        w: 482,
        h: 56,
      });
    }

    this.songsFooterButtons = [
      { id: 'closeSongs', x: 864, y: 14, w: 140, h: 48, label: 'Close' },
      { id: 'songPrevPage', x: 20, y: 278, w: 230, h: 60, label: '< Prev Page' },
      { id: 'songNextPage', x: 264, y: 278, w: 230, h: 60, label: 'Next Page >' },
      { id: 'closeSongsBottom', x: 744, y: 278, w: 260, h: 60, label: 'Back to Player', accent: '#38e8ff' },
    ];
  }

  _activeButtons() {
    if (this.panelMode === 'placeHands') return this.placeHandsButtons;
    if (this.panelMode === 'align') return this.alignButtons;
    if (this.panelMode === 'songs') {
      const start = this._songPage * SONGS_PER_PAGE;
      const visibleSlots = this.songSlotButtons.filter(
        (btn) => start + btn.slot < this._songs.length
      );
      return [...visibleSlots, ...this.songsFooterButtons];
    }
    return this.playButtons;
  }

  setVisible(visible) {
    this.group.visible = visible;
  }

  _triggerButton(id) {
    if (id.startsWith('song') && id.length === 5) {
      const slot = Number(id.slice(4));
      const idx = this._songPage * SONGS_PER_PAGE + slot;
      if (idx >= 0 && idx < this._songs.length) {
        this.actions.onSelectSong?.(idx);
      }
      return;
    }

    switch (id) {
      case 'placeNow': this.actions.onPlaceHandsNow?.(); break;
      case 'skipToAlign': this.actions.onSkipToAlign?.(); break;

      case 'play': this.actions.onTogglePlay?.(); break;
      case 'restart': this.actions.onRestart?.(); break;
      case 'openSongs': this.actions.onOpenSongs?.(); break;
      case 'closeSongs':
      case 'closeSongsBottom':
        this.actions.onCloseSongs?.();
        break;
      case 'songPrevPage': this.actions.onSongPageDelta?.(-1); break;
      case 'songNextPage': this.actions.onSongPageDelta?.(1); break;

      case 'calibrate': this.actions.onToggleCalibrate?.(); break;
      case 'speedDown': this.actions.onSpeedDelta?.(-0.1); break;
      case 'speedUp': this.actions.onSpeedDelta?.(0.1); break;
      case 'tiltDown': this.actions.onTiltDelta?.(-5); break;
      case 'tiltUp': this.actions.onTiltDelta?.(5); break;
      case 'audio': this.actions.onToggleAudio?.(); break;

      // Precision 2 mm & 0.25° nudges
      case 'nudgeLeft': this.actions.onNudgePos?.(-0.002, 0, 0); break;
      case 'nudgeRight': this.actions.onNudgePos?.(0.002, 0, 0); break;
      case 'nudgeUp': this.actions.onNudgePos?.(0, 0.002, 0); break;
      case 'nudgeDown': this.actions.onNudgePos?.(0, -0.002, 0); break;
      case 'nudgeBack': this.actions.onNudgePos?.(0, 0, -0.002); break;
      case 'nudgeFwd': this.actions.onNudgePos?.(0, 0, 0.002); break;
      case 'rotLeft': this.actions.onNudgeYaw?.(0.25); break;
      case 'rotRight': this.actions.onNudgeYaw?.(-0.25); break;
      case 'rollLeftUp': this.actions.onNudgeRoll?.(-0.25); break;
      case 'rollRightUp': this.actions.onNudgeRoll?.(0.25); break;
      case 'widthDown': this.actions.onNudgeWidth?.(-0.002); break;
      case 'widthUp': this.actions.onNudgeWidth?.(0.002); break;
      case 'placeHands': this.actions.onStartPlaceHands?.(); break;
      case 'resetWidth': this.actions.onResetWidth?.(); break;
      case 'bringHere': this.actions.onBringHere?.(); break;
      case 'doneAlign': this.actions.onFinishAlign?.(); break;
      default: break;
    }
  }

  _hitTestUv(uv) {
    if (!uv) return null;
    const cx = uv.x * CANVAS_W;
    const cy = (1 - uv.y) * CANVAS_H;
    for (const btn of this._activeButtons()) {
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
    if (nowMs - this.lastPokeTime < 300) return false;

    this.mesh.updateMatrixWorld();
    this._invMatrix.copy(this.mesh.matrixWorld).invert();
    this._localPt.copy(worldTipPos).applyMatrix4(this._invMatrix);

    if (Math.abs(this._localPt.z) > 0.028) return false;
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
    this.panelMode = state.panelMode || (state.calibrating ? 'align' : 'play');
    this._songs = state.songs || [];
    this._songPage = state.songPage || 0;
    this._selectedSongIndex = state.currentSongIndex || 0;

    const sig = [
      this.panelMode,
      state.songTitle,
      state.isPlaying ? 1 : 0,
      Math.round((state.currentTime || 0) * 4),
      Math.round(state.duration || 0),
      Math.round((state.speed || 1) * 100),
      Math.round(state.tiltDeg || 65),
      Math.round((state.pianoWidth || 1.224) * 1000),
      Math.round((state.rollDeg || 0) * 100),
      Math.round((state.steadyProgress || 0) * 50),
      state.handsDetectedCount || 0,
      this._songs.length,
      this._songPage,
      this._selectedSongIndex,
      state.audioEnabled ? 1 : 0,
      this.hoveredId || '',
    ].join('|');

    if (sig === this._stateSignature) return;
    this._stateSignature = sig;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

    // Background card
    ctx.fillStyle = 'rgba(10, 17, 28, 0.93)';
    this._roundRect(ctx, 4, 4, CANVAS_W - 8, CANVAS_H - 8, 22);
    ctx.fill();

    let borderCol = 'rgba(56, 232, 255, 0.58)';
    if (this.panelMode === 'align') borderCol = '#ffaa33';
    else if (this.panelMode === 'placeHands') borderCol = '#38e8ff';

    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 3;
    this._roundRect(ctx, 4, 4, CANVAS_W - 8, CANVAS_H - 8, 22);
    ctx.stroke();

    if (this.panelMode === 'placeHands') {
      this._renderPlaceHandsHeader(ctx, state);
    } else if (this.panelMode === 'align') {
      this._renderAlignHeader(ctx, state);
    } else if (this.panelMode === 'songs') {
      this._renderSongsHeader(ctx);
    } else {
      this._renderPlayHeader(ctx, state);
    }

    const totalPages = Math.max(1, Math.ceil(this._songs.length / SONGS_PER_PAGE));

    for (const btn of this._activeButtons()) {
      const hovered = this.hoveredId === btn.id;
      let label = btn.label;
      let fill = hovered ? 'rgba(56, 232, 255, 0.28)' : 'rgba(255, 255, 255, 0.08)';
      let stroke = btn.accent || 'rgba(148, 198, 230, 0.36)';
      let alignLeft = false;

      if (btn.id.startsWith('song') && btn.slot !== undefined) {
        const idx = this._songPage * SONGS_PER_PAGE + btn.slot;
        const entry = this._songs[idx];
        const isSelected = idx === this._selectedSongIndex;
        label = `${isSelected ? '✓ ' : ''}${entry.title}`.slice(0, 32);
        alignLeft = true;
        if (isSelected) {
          fill = hovered ? 'rgba(56, 232, 255, 0.38)' : 'rgba(56, 232, 255, 0.22)';
          stroke = '#38e8ff';
        }
      } else if (btn.id === 'play') {
        label = state.isPlaying ? 'Pause' : 'Play';
        if (state.isPlaying) {
          fill = hovered ? 'rgba(56, 232, 255, 0.42)' : 'rgba(56, 232, 255, 0.22)';
        }
      } else if (btn.id === 'audio') {
        label = state.audioEnabled ? 'Audio: ON' : 'Audio: OFF';
        stroke = state.audioEnabled ? '#38e8ff' : 'rgba(148, 198, 230, 0.36)';
      } else if (btn.id === 'doneAlign') {
        fill = hovered ? 'rgba(68, 245, 154, 0.36)' : 'rgba(68, 245, 154, 0.18)';
      } else if (btn.id === 'placeNow' || btn.id === 'bringHere' || btn.id === 'openSongs') {
        fill = hovered ? 'rgba(56, 232, 255, 0.34)' : 'rgba(56, 232, 255, 0.16)';
      } else if (btn.id === 'songPrevPage' && this._songPage <= 0) {
        fill = 'rgba(255, 255, 255, 0.03)';
        stroke = 'rgba(148, 198, 230, 0.18)';
      } else if (btn.id === 'songNextPage' && this._songPage >= totalPages - 1) {
        fill = 'rgba(255, 255, 255, 0.03)';
        stroke = 'rgba(148, 198, 230, 0.18)';
      }

      ctx.fillStyle = fill;
      this._roundRect(ctx, btn.x, btn.y, btn.w, btn.h, 13);
      ctx.fill();

      ctx.strokeStyle = hovered ? '#ffffff' : stroke;
      ctx.lineWidth = hovered ? 3 : 2;
      this._roundRect(ctx, btn.x, btn.y, btn.w, btn.h, 13);
      ctx.stroke();

      ctx.fillStyle = '#f2faff';
      ctx.font = `bold ${this.panelMode === 'align' ? 21 : 23}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textBaseline = 'middle';
      if (alignLeft) {
        ctx.textAlign = 'left';
        ctx.fillText(label, btn.x + 18, btn.y + btn.h * 0.5);
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(label, btn.x + btn.w * 0.5, btn.y + btn.h * 0.5);
      }
    }

    this.texture.needsUpdate = true;
  }

  _renderPlaceHandsHeader(ctx, state) {
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#5ee6ff';
    ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('STEP 1: PLACE HANDS ON PIANO', 24, 38);

    ctx.fillStyle = '#d7effc';
    ctx.font = '500 22px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('Rest both hands on the keys near Middle C and hold still (1.5s)', 24, 78);

    // Progress bar & live detection label
    const barX = 24;
    const barY = 108;
    const barW = CANVAS_W - 48;
    const barH = 18;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    this._roundRect(ctx, barX, barY, barW, barH, 9);
    ctx.fill();

    const pct = state.steadyProgress || 0;
    if (pct > 0) {
      ctx.fillStyle = '#44f59a';
      this._roundRect(ctx, barX, barY, Math.max(18, barW * pct), barH, 9);
      ctx.fill();
    }

    ctx.textAlign = 'right';
    ctx.font = '600 22px -apple-system, BlinkMacSystemFont, sans-serif';
    if (pct > 0.02) {
      ctx.fillStyle = '#44f59a';
      ctx.fillText(`Hold steady... ${Math.round(pct * 100)}%`, CANVAS_W - 24, 38);
    } else if (state.handsDetectedCount === 1) {
      ctx.fillStyle = '#ffcf70';
      ctx.fillText('1 hand seen — rest both hands', CANVAS_W - 24, 38);
    } else {
      ctx.fillStyle = '#9ec2d8';
      ctx.fillText('Waiting for hands...', CANVAS_W - 24, 38);
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = '#8cb2c9';
    ctx.font = '500 20px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(
      'Seated facing the piano • Virtual keys will lock directly over your hands for fine tuning',
      CANVAS_W * 0.5,
      298
    );
  }

  _renderAlignHeader(ctx, state) {
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffcf70';
    ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('ALIGN PIANO', 24, 34);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#9ceeff';
    ctx.font = '600 22px -apple-system, BlinkMacSystemFont, sans-serif';
    const widthCm = ((state.pianoWidth || 1.224) * 100).toFixed(1);
    const roll = state.rollDeg || 0;
    const rollSign = roll >= 0 ? '+' : '';
    ctx.fillText(`W: ${widthCm} cm  •  Lvl: ${rollSign}${roll.toFixed(2)}°`, CANVAS_W - 24, 34);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#cce5f2';
    ctx.font = '500 20px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(
      'Top knob: turn • Center handle: fwd/back/up/down • End levers: left/right height',
      24,
      74
    );
  }

  _renderSongsHeader(ctx) {
    const totalPages = Math.max(1, Math.ceil(this._songs.length / SONGS_PER_PAGE));
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#5ee6ff';
    ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(`SONG LIST (A–Z) • ${this._songs.length} Songs`, 24, 38);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#9ec2d8';
    ctx.font = '600 22px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(`Page ${this._songPage + 1} / ${totalPages}`, 844, 38);
  }

  _renderPlayHeader(ctx, state) {
    ctx.fillStyle = '#e8f7ff';
    ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const title = state.songTitle || 'No Song Loaded';
    ctx.fillText(title.slice(0, 36), 24, 38);

    ctx.textAlign = 'right';
    ctx.font = '600 24px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = '#9ec2d8';
    ctx.fillText(
      `${this._fmtTime(state.currentTime)} / ${this._fmtTime(state.duration)}`,
      CANVAS_W - 24,
      38
    );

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

    ctx.fillStyle = '#d9f2ff';
    ctx.font = 'bold 25px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(state.speed * 100)}%`, 230, 268);
    ctx.fillText(`${Math.round(state.tiltDeg)}°`, 655, 268);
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
