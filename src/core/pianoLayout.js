export const FIRST_MIDI = 21; // A0
export const LAST_MIDI = 108; // C8
export const WHITE_KEY_COUNT = 52;
export const DEFAULT_PIANO_WIDTH = 1.224; // meters (standard 88-key acoustic)
export const DEFAULT_KEY_DEPTH = 0.148; // meters (white key depth)
export const BLACK_KEY_DEPTH = 0.095; // meters (black key depth)

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);

// Slight horizontal offsets relative to the boundary between adjacent white keys
// (as a fraction of 1 white-key width) matching real acoustic piano key spacing.
const BLACK_KEY_BOUNDARY_OFFSETS = {
  1: -0.08, // C#
  3: 0.08,  // D#
  6: -0.10, // F#
  8: 0.0,   // G#
  10: 0.10, // A#
};

export function isBlackKey(midi) {
  return BLACK_SEMITONES.has(((midi % 12) + 12) % 12);
}

export function midiToNoteName(midi) {
  const semitone = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[semitone]}${octave}`;
}

function buildLayout() {
  const whiteNormWidth = 1 / WHITE_KEY_COUNT;
  const blackNormWidth = whiteNormWidth * 0.62;
  const keys = [];
  const byMidi = new Map();

  let whiteIndex = 0;

  for (let midi = FIRST_MIDI; midi <= LAST_MIDI; midi++) {
    const semitone = midi % 12;
    const octave = Math.floor(midi / 12) - 1;
    const black = isBlackKey(midi);
    const name = midiToNoteName(midi);

    let normX;
    let normWidth;
    let keyWhiteIndex;

    if (!black) {
      keyWhiteIndex = whiteIndex;
      normWidth = whiteNormWidth;
      normX = -0.5 + (whiteIndex + 0.5) * whiteNormWidth;
      whiteIndex += 1;
    } else {
      // Boundary is right after the previous white key (at index `whiteIndex`)
      keyWhiteIndex = whiteIndex - 1;
      const offset = BLACK_KEY_BOUNDARY_OFFSETS[semitone] ?? 0;
      normWidth = blackNormWidth;
      normX = -0.5 + (whiteIndex + offset) * whiteNormWidth;
    }

    const entry = Object.freeze({
      midi,
      name,
      octave,
      semitone,
      isBlack: black,
      whiteIndex: keyWhiteIndex,
      normX,
      normWidth,
    });

    keys.push(entry);
    byMidi.set(midi, entry);
  }

  return {
    ALL_KEYS: Object.freeze(keys),
    KEY_BY_MIDI: byMidi,
  };
}

export const { ALL_KEYS, KEY_BY_MIDI } = buildLayout();

export function getKeyInfo(midi) {
  return KEY_BY_MIDI.get(midi) ?? null;
}
