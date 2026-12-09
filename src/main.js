import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { DEFAULT_PIANO_WIDTH } from './core/pianoLayout.js';
import {
  fetchSongList,
  loadSong,
  saveLocalMidiFile,
} from './core/midiLoader.js';
import { PlaybackEngine } from './core/playbackEngine.js';
import { DesktopPiano } from './mr/desktopPiano.js';
import { NoteHighway } from './mr/noteHighway.js';
import {
  Calibrator,
  loadSavedCalibration,
  saveCalibration,
} from './mr/calibrator.js';
import { XRPanel } from './mr/xrPanel.js';

// ============================================================================
// Renderer, Scene, Camera & Desktop Orbit Controls
// ============================================================================
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x0b1118, 1);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  52,
  window.innerWidth / window.innerHeight,
  0.05,
  30
);
camera.position.set(0, 0.68, 0.88);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.22, -0.04);
controls.enableDamping = true;
controls.dampingFactor = 0.14;
controls.minDistance = 0.35;
controls.maxDistance = 3.0;
controls.update();

// Lighting (useful for desktop virtual piano)
const hemiLight = new THREE.HemisphereLight(0xdaf0ff, 0x1c2736, 1.35);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xffffff, 1.15);
dirLight.position.set(0.7, 1.8, 1.4);
scene.add(dirLight);

// ============================================================================
// Piano Root Group & Core Subsystems
// ============================================================================
const pianoGroup = new THREE.Group();
pianoGroup.name = 'PianoRoot';
scene.add(pianoGroup);

const savedCal = loadSavedCalibration();
const initialWidth = savedCal?.width ?? DEFAULT_PIANO_WIDTH;
const initialTilt = typeof savedCal?.tiltDeg === 'number' ? savedCal.tiltDeg : 65;

const desktopPiano = new DesktopPiano();
desktopPiano.setWidth(initialWidth);
pianoGroup.add(desktopPiano.group);

const noteHighway = new NoteHighway();
noteHighway.setWidth(initialWidth);
noteHighway.setTilt(initialTilt);
pianoGroup.add(noteHighway.group);

const playback = new PlaybackEngine();

let currentSession = null;
let songList = [];
let currentSongIndex = 0;

// ============================================================================
// UI Elements
// ============================================================================
const overlayEl = document.getElementById('overlay');
const xrStatusBadge = document.getElementById('xrStatusBadge');
const songSelect = document.getElementById('songSelect');
const btnAddMidi = document.getElementById('btnAddMidi');
const midiFileInput = document.getElementById('midiFileInput');
const btnPlayPause = document.getElementById('btnPlayPause');
const btnRestart = document.getElementById('btnRestart');
const timeLabel = document.getElementById('timeLabel');
const seekSlider = document.getElementById('seekSlider');
const speedSlider = document.getElementById('speedSlider');
const speedValue = document.getElementById('speedValue');
const tiltSlider = document.getElementById('tiltSlider');
const tiltValue = document.getElementById('tiltValue');
const audioCheckbox = document.getElementById('audioCheckbox');
const songMeta = document.getElementById('songMeta');
const btnEnterAR = document.getElementById('btnEnterAR');
const errorBox = document.getElementById('errorBox');

tiltSlider.value = String(initialTilt);
tiltValue.textContent = `${initialTilt}°`;

function showError(msg) {
  if (!msg) {
    errorBox.hidden = true;
    errorBox.textContent = '';
    return;
  }
  errorBox.hidden = false;
  errorBox.textContent = msg;
}

function formatTime(sec) {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function updateDesktopControls() {
  btnPlayPause.textContent = playback.isPlaying ? 'Pause' : 'Play';
  const dur = playback.song?.duration || 0;
  timeLabel.textContent = `${formatTime(playback.currentTime)} / ${formatTime(dur)}`;
  if (document.activeElement !== seekSlider) {
    seekSlider.max = String(Math.max(1, dur));
    seekSlider.value = String(playback.currentTime);
  }
}

function setTiltAngle(deg) {
  noteHighway.setTilt(deg);
  const rounded = Math.round(noteHighway.tiltDeg);
  tiltSlider.value = String(rounded);
  tiltValue.textContent = `${rounded}°`;
  const existing = loadSavedCalibration() || {};
  saveCalibration({ ...existing, tiltDeg: rounded });
}

function setPlaybackSpeed(speed) {
  playback.setSpeed(speed);
  const pct = Math.round(playback.speed * 100);
  speedSlider.value = String(pct);
  speedValue.textContent = `${pct}%`;
}

// ============================================================================
// Calibrator & Floating XR Panel
// ============================================================================
const calibrator = new Calibrator(scene, pianoGroup, (newWidth) => {
  desktopPiano.setWidth(newWidth);
  noteHighway.setWidth(newWidth);
});

const xrPanel = new XRPanel({
  onTogglePlay: () => {
    playback.togglePlay();
    updateDesktopControls();
  },
  onRestart: () => {
    playback.restart();
    updateDesktopControls();
  },
  onPrevSong: () => selectSongByOffset(-1),
  onNextSong: () => selectSongByOffset(1),
  onSpeedDelta: (delta) => setPlaybackSpeed(playback.speed + delta),
  onTiltDelta: (delta) => setTiltAngle(noteHighway.tiltDeg + delta),
  onToggleAudio: () => {
    playback.setAudioEnabled(!playback.audioEnabled);
    audioCheckbox.checked = playback.audioEnabled;
  },
  onToggleCalibrate: () => {
    if (calibrator.active) calibrator.cancel();
    else calibrator.start();
  },
});
pianoGroup.add(xrPanel.group);

// ============================================================================
// Song Loading & Selection
// ============================================================================
function populateSongSelect() {
  songSelect.innerHTML = '';
  songList.forEach((entry, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx);
    opt.textContent = entry.isLocal ? `${entry.title} (Local)` : entry.title;
    songSelect.appendChild(opt);
  });
  songSelect.value = String(currentSongIndex);
}

async function activateSong(index) {
  if (songList.length === 0) return;
  const safeIdx = ((index % songList.length) + songList.length) % songList.length;
  currentSongIndex = safeIdx;
  songSelect.value = String(safeIdx);
  const entry = songList[safeIdx];

  try {
    showError('');
    const parsed = await loadSong(entry);
    playback.setSong(parsed);
    songMeta.textContent = `${parsed.notes.length} notes • ${parsed.bpm} BPM`;
    updateDesktopControls();
  } catch (err) {
    showError(`Could not load "${entry.title}": ${err.message || err}`);
  }
}

function selectSongByOffset(offset) {
  if (songList.length === 0) return;
  activateSong(currentSongIndex + offset);
}

async function initSongs() {
  songList = await fetchSongList();
  populateSongSelect();
  if (songList.length > 0) {
    await activateSong(0);
  } else {
    songMeta.textContent = 'No songs found';
  }
}

songSelect.addEventListener('change', () => {
  activateSong(Number(songSelect.value));
});

btnAddMidi.addEventListener('click', () => {
  midiFileInput.click();
});

midiFileInput.addEventListener('change', async () => {
  const files = Array.from(midiFileInput.files || []);
  if (files.length === 0) return;
  let lastAddedIdx = currentSongIndex;

  for (const file of files) {
    try {
      const saved = await saveLocalMidiFile(file);
      songList.push(saved);
      lastAddedIdx = songList.length - 1;
    } catch (err) {
      showError(`Failed to save ${file.name}: ${err.message || err}`);
    }
  }
  midiFileInput.value = '';
  populateSongSelect();
  await activateSong(lastAddedIdx);
});

btnPlayPause.addEventListener('click', () => {
  playback.togglePlay();
  updateDesktopControls();
});

btnRestart.addEventListener('click', () => {
  playback.restart();
  updateDesktopControls();
});

seekSlider.addEventListener('input', () => {
  playback.seek(Number(seekSlider.value));
  updateDesktopControls();
});

speedSlider.addEventListener('input', () => {
  setPlaybackSpeed(Number(speedSlider.value) / 100);
});

tiltSlider.addEventListener('input', () => {
  setTiltAngle(Number(tiltSlider.value));
});

audioCheckbox.addEventListener('change', () => {
  playback.setAudioEnabled(audioCheckbox.checked);
});

window.addEventListener('keydown', (e) => {
  if (currentSession) return;
  if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (e.code === 'Space') {
    e.preventDefault();
    playback.togglePlay();
    updateDesktopControls();
  } else if (e.code === 'KeyR') {
    playback.restart();
    updateDesktopControls();
  }
});

// ============================================================================
// WebXR Controllers & Hand Tracking Input
// ============================================================================
const controllers = [];
const hands = [];
const handTipMarkers = [];

const rayLineGeo = new THREE.BufferGeometry().setFromPoints([
  new THREE.Vector3(0, 0, 0),
  new THREE.Vector3(0, 0, -2),
]);
const tipGeo = new THREE.SphereGeometry(0.008, 12, 12);

const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _rayQuat = new THREE.Quaternion();
const _tipWorldPos = new THREE.Vector3();
const _ctrlWorldPos = new THREE.Vector3();

function getBestCalibrationPoint(inputSource, controller) {
  if (inputSource?.hand) {
    const tip = inputSource.hand.get('index-finger-tip');
    // Match against XRHand object for world position
    for (const handObj of hands) {
      const joint = handObj.joints?.['index-finger-tip'];
      if (joint && joint.visible) {
        joint.getWorldPosition(_tipWorldPos);
        return _tipWorldPos.clone();
      }
    }
    if (tip) {
      controller.getWorldPosition(_ctrlWorldPos);
      return _ctrlWorldPos.clone();
    }
  }
  controller.getWorldPosition(_ctrlWorldPos);
  return _ctrlWorldPos.clone();
}

for (let i = 0; i < 2; i++) {
  const ctrl = renderer.xr.getController(i);
  const rayMat = new THREE.LineBasicMaterial({
    color: 0x5ee6ff,
    transparent: true,
    opacity: 0.65,
  });
  const rayLine = new THREE.Line(rayLineGeo, rayMat);
  rayLine.name = 'ControllerRay';
  ctrl.add(rayLine);
  scene.add(ctrl);

  ctrl.addEventListener('selectstart', (ev) => {
    if (!currentSession) return;
    const inputSource = ev.data;

    if (calibrator.active) {
      const pt = getBestCalibrationPoint(inputSource, ctrl);
      calibrator.capturePoint(pt);
      return;
    }

    ctrl.getWorldPosition(_rayOrigin);
    ctrl.getWorldQuaternion(_rayQuat);
    _rayDir.set(0, 0, -1).applyQuaternion(_rayQuat).normalize();
    xrPanel.handleSelect(_rayOrigin, _rayDir);
  });

  controllers.push({ ctrl, rayLine });

  // Hand tracking index-finger tip dot (clean over real keys in passthrough)
  const hand = renderer.xr.getHand(i);
  scene.add(hand);
  hands.push(hand);

  const marker = new THREE.Mesh(
    tipGeo,
    new THREE.MeshBasicMaterial({
      color: 0x72f2ff,
      transparent: true,
      opacity: 0.85,
    })
  );
  marker.visible = false;
  scene.add(marker);
  handTipMarkers.push(marker);
}

// ============================================================================
// WebXR Session Entry / Exit
// ============================================================================
async function checkWebXRSupport() {
  if (!navigator.xr) {
    xrStatusBadge.textContent = 'Desktop Preview';
    btnEnterAR.disabled = true;
    btnEnterAR.textContent = 'WebXR Unavailable (Desktop Preview)';
    return;
  }
  try {
    const supported = await navigator.xr.isSessionSupported('immersive-ar');
    if (supported) {
      xrStatusBadge.textContent = 'AR Ready';
      btnEnterAR.disabled = false;
    } else {
      xrStatusBadge.textContent = 'Desktop Preview';
      btnEnterAR.disabled = true;
      btnEnterAR.textContent = 'AR Unsupported on This Browser';
    }
  } catch {
    xrStatusBadge.textContent = 'Desktop Preview';
    btnEnterAR.disabled = true;
  }
}

btnEnterAR.addEventListener('click', async () => {
  if (!navigator.xr || currentSession) return;
  showError('');

  try {
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['hand-tracking', 'plane-detection'],
    });
    currentSession = session;

    session.addEventListener('end', () => {
      currentSession = null;
      calibrator.cancel();
      desktopPiano.setVisible(true);
      xrPanel.setVisible(false);
      pianoGroup.position.set(0, 0, 0);
      pianoGroup.rotation.set(0, 0, 0);
      renderer.setClearColor(0x0b1118, 1);
      overlayEl.style.display = 'flex';
      handTipMarkers.forEach((m) => { m.visible = false; });
      playback.setAudioEnabled(audioCheckbox.checked);
    });

    try { renderer.xr.setFramebufferScaleFactor(0.85); } catch {}
    await renderer.xr.setSession(session);
    try { renderer.xr.setFoveation(1.0); } catch {}

    renderer.setClearColor(0x000000, 0);
    overlayEl.style.display = 'none';
    desktopPiano.setVisible(false);
    xrPanel.setVisible(true);

    // Default initial tabletop/piano placement in front of standing/seated player
    pianoGroup.position.set(0, 0.74, -0.58);
    pianoGroup.rotation.set(0, 0, 0);

    // Mute reference synth by default in AR over acoustic piano (toggleable on XRPanel)
    playback.setAudioEnabled(false);
    audioCheckbox.checked = false;
  } catch (err) {
    showError(`Could not start Mixed Reality session:\n${err.message || err}`);
  }
});

// ============================================================================
// Main Loop
// ============================================================================
const clock = new THREE.Clock();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function updateXRInputs(nowMs) {
  let hoveredBtn = null;
  let hasHandTip = false;

  for (let i = 0; i < hands.length; i++) {
    const hand = hands[i];
    const marker = handTipMarkers[i];
    const tipJoint = hand.joints?.['index-finger-tip'];

    if (tipJoint && tipJoint.visible) {
      tipJoint.getWorldPosition(_tipWorldPos);
      marker.visible = true;
      marker.position.copy(_tipWorldPos);
      hasHandTip = true;

      if (calibrator.active) {
        calibrator.setLiveTip(_tipWorldPos);
      } else {
        xrPanel.checkHandPoke(_tipWorldPos, nowMs);
      }
    } else {
      marker.visible = false;
    }
  }

  for (let i = 0; i < controllers.length; i++) {
    const { ctrl, rayLine } = controllers[i];
    rayLine.visible = !calibrator.active;

    ctrl.getWorldPosition(_rayOrigin);
    ctrl.getWorldQuaternion(_rayQuat);
    _rayDir.set(0, 0, -1).applyQuaternion(_rayQuat).normalize();

    if (calibrator.active && !hasHandTip) {
      // Only update live calibration cursor from a controller that has an active pose
      if (_rayOrigin.lengthSq() > 0.0001) {
        calibrator.setLiveTip(_rayOrigin);
      }
    } else if (!calibrator.active) {
      const hit = xrPanel.raycastFromController(_rayOrigin, _rayDir);
      if (hit && hit.buttonId) {
        hoveredBtn = hit.buttonId;
      }
    }
  }

  xrPanel.hoveredId = hoveredBtn;
}

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  playback.update(dt);
  noteHighway.update(playback.song, playback.currentTime);

  if (currentSession) {
    updateXRInputs(performance.now());
    xrPanel.render({
      songTitle: playback.song?.title || 'No Song Loaded',
      isPlaying: playback.isPlaying,
      currentTime: playback.currentTime,
      duration: playback.song?.duration || 0,
      speed: playback.speed,
      tiltDeg: noteHighway.tiltDeg,
      audioEnabled: playback.audioEnabled,
      calibrating: calibrator.active,
      statusText: calibrator.statusText,
    });
  } else {
    controls.update();
    updateDesktopControls();
  }

  renderer.render(scene, camera);
});

checkWebXRSupport();
initSongs();
