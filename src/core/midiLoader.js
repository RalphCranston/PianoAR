import pkg from '@tonejs/midi';
import { FIRST_MIDI, LAST_MIDI, isBlackKey, midiToNoteName } from './pianoLayout.js';

const { Midi } = pkg;

const DB_NAME = 'piano-ar-db';
const DB_VERSION = 1;
const STORE_NAME = 'songs';

function openSongsDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function listLocalMidiEntries() {
  try {
    const db = await openSongsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result || []).map((row) => ({
          id: row.id,
          title: row.title,
          isLocal: true,
          addedAt: row.addedAt || 0,
        }));
        items.sort((a, b) => a.addedAt - b.addedAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function getLocalMidiBuffer(id) {
  const db = await openSongsDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => {
      if (!req.result || !req.result.data) {
        reject(new Error(`Local song not found: ${id}`));
        return;
      }
      resolve(req.result.data);
    };
    req.onerror = () => reject(req.error);
  });
}

function cleanTitleFromFilename(name) {
  const cleaned = name
    .replace(/\.(mid|midi)$/i, '')
    .replace(/^\d+[-_\s]*/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  if (!cleaned) return name;
  return cleaned
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export async function saveLocalMidiFile(file) {
  const buffer = await file.arrayBuffer();
  const title = cleanTitleFromFilename(file.name);
  const id = `local:${file.name}:${Date.now()}`;
  const entry = {
    id,
    title,
    data: buffer,
    addedAt: Date.now(),
  };

  const db = await openSongsDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(entry);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });

  return {
    id,
    title,
    isLocal: true,
    addedAt: entry.addedAt,
  };
}

export async function deleteLocalMidiFile(id) {
  const db = await openSongsDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function detectGitHubRepo() {
  if (typeof window === 'undefined' || !window.location) return null;
  const host = window.location.hostname || '';
  if (!host.endsWith('.github.io')) return null;
  const owner = host.replace(/\.github\.io$/i, '');
  const parts = (window.location.pathname || '').split('/').filter(Boolean);
  const repo = parts[0] || 'PianoAR';
  if (!owner || !repo) return null;
  return { owner, repo };
}

async function fetchGitHubFolderMidis(owner, repo, folderPath, preferRelativePagesUrl) {
  try {
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${folderPath}`;
    const res = await fetch(apiUrl, { cache: 'no-store' });
    if (!res.ok) return [];
    const items = await res.json();
    if (!Array.isArray(items)) return [];

    return items
      .filter((item) => item && item.type === 'file' && /\.(mid|midi)$/i.test(item.name))
      .map((item) => ({
        id: `builtin:${item.name}`,
        filename: item.name,
        title: cleanTitleFromFilename(item.name),
        file: preferRelativePagesUrl
          ? `./songs/${encodeURIComponent(item.name)}`
          : item.download_url,
        fallbackUrl: item.download_url || null,
        isLocal: false,
      }));
  } catch {
    return [];
  }
}

export async function fetchSongList() {
  const byKey = new Map();

  const addEntry = (entry, overwrite = false) => {
    const rawName = entry.filename || decodeURIComponent((entry.file || '').split('/').pop() || entry.id || entry.title);
    const key = rawName.toLowerCase();
    if (!byKey.has(key) || overwrite) {
      byKey.set(key, entry);
    }
  };

  // 1. Fast static manifest (works offline, in local dev, or if GitHub API is rate-limited)
  try {
    const res = await fetch('./songs.json', { cache: 'no-store' });
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json)) {
        for (const item of json) {
          addEntry({ ...item, isLocal: false }, false);
        }
      }
    }
  } catch {
    // ignore manifest error
  }

  // 2. Live GitHub Contents API auto-discovery when hosted on GitHub Pages:
  // picks up any .mid/.midi files dropped into public/songs or docs/songs without rebuilding!
  const gh = detectGitHubRepo();
  if (gh) {
    const [docsResult, publicResult] = await Promise.allSettled([
      fetchGitHubFolderMidis(gh.owner, gh.repo, 'docs/songs', true),
      fetchGitHubFolderMidis(gh.owner, gh.repo, 'public/songs', false),
    ]);

    if (docsResult.status === 'fulfilled') {
      for (const item of docsResult.value) {
        addEntry(item, true);
      }
    }
    if (publicResult.status === 'fulfilled') {
      for (const item of publicResult.value) {
        // Prefer docs/songs relative URL if already present; otherwise stream directly from GitHub raw URL
        addEntry(item, false);
      }
    }
  }

  const local = await listLocalMidiEntries();
  return [...byKey.values(), ...local].sort((a, b) =>
    a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
  );
}

export function parseMidiArrayBuffer(arrayBuffer, meta = {}) {
  const midi = new Midi(arrayBuffer);

  // Filter out empty tracks and channel-9 percussion tracks
  const pitchedTracks = midi.tracks
    .map((track, idx) => {
      const playableNotes = track.notes.filter(
        (n) => n.midi >= FIRST_MIDI && n.midi <= LAST_MIDI && n.duration > 0
      );
      return {
        idx,
        name: (track.name || '').toLowerCase(),
        channel: track.channel,
        notes: playableNotes,
      };
    })
    .filter((t) => t.channel !== 9 && t.notes.length > 0);

  const notes = [];

  if (pitchedTracks.length >= 2) {
    // Compute mean MIDI pitch per track so higher tracks default to right hand
    const withMeans = pitchedTracks.map((t) => {
      const sum = t.notes.reduce((acc, n) => acc + n.midi, 0);
      return { ...t, meanMidi: sum / t.notes.length };
    });

    let splitThreshold = 60;
    if (withMeans.length === 2) {
      splitThreshold = (withMeans[0].meanMidi + withMeans[1].meanMidi) * 0.5;
    } else {
      const sortedMeans = [...withMeans].sort((a, b) => a.meanMidi - b.meanMidi);
      const mid = Math.floor(sortedMeans.length / 2);
      splitThreshold = (sortedMeans[mid - 1].meanMidi + sortedMeans[mid].meanMidi) * 0.5;
    }

    for (const track of withMeans) {
      let hand = track.meanMidi >= splitThreshold ? 'right' : 'left';
      if (/\bleft\b|\blh\b|\bbass\b/.test(track.name)) hand = 'left';
      else if (/\bright\b|\brh\b|\btreble\b|\bmelody\b/.test(track.name)) hand = 'right';

      for (const n of track.notes) {
        notes.push({
          midi: n.midi,
          time: n.time,
          duration: Math.max(0.05, n.duration),
          velocity: n.velocity ?? 0.75,
          hand,
          isBlack: isBlackKey(n.midi),
          name: midiToNoteName(n.midi),
        });
      }
    }
  } else if (pitchedTracks.length === 1) {
    for (const n of pitchedTracks[0].notes) {
      notes.push({
        midi: n.midi,
        time: n.time,
        duration: Math.max(0.05, n.duration),
        velocity: n.velocity ?? 0.75,
        hand: n.midi >= 60 ? 'right' : 'left',
        isBlack: isBlackKey(n.midi),
        name: midiToNoteName(n.midi),
      });
    }
  }

  notes.sort((a, b) => a.time - b.time || a.midi - b.midi);

  let maxEnd = 0;
  for (const n of notes) {
    const end = n.time + n.duration;
    if (end > maxEnd) maxEnd = end;
  }

  const primaryTempo =
    midi.header.tempos && midi.header.tempos.length > 0
      ? Math.round(midi.header.tempos[0].bpm)
      : 120;

  return {
    id: meta.id || 'unknown',
    title: meta.title || midi.name || 'Untitled Song',
    duration: Math.max(maxEnd, midi.duration || 0),
    bpm: primaryTempo,
    notes,
  };
}

export async function loadSong(entry) {
  let buffer;
  if (entry.isLocal) {
    buffer = await getLocalMidiBuffer(entry.id);
  } else {
    let res = await fetch(entry.file);
    if (!res.ok && entry.fallbackUrl) {
      res = await fetch(entry.fallbackUrl);
    }
    if (!res.ok) {
      throw new Error(`Failed to fetch ${entry.file} (${res.status})`);
    }
    buffer = await res.arrayBuffer();
  }
  return parseMidiArrayBuffer(buffer, entry);
}
