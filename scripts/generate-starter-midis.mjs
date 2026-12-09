import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '@tonejs/midi';

const { Midi } = pkg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const songsDir = path.resolve(__dirname, '..', 'public', 'songs');
fs.mkdirSync(songsDir, { recursive: true });

function writeMidi(filename, midi) {
  const outPath = path.join(songsDir, filename);
  fs.writeFileSync(outPath, Buffer.from(midi.toArray()));
  console.log(`Generated ${filename}`);
}

// 1. Two-hand C Major Warmup: Scale + C - F - G - C progression
function buildCMajorWarmup() {
  const midi = new Midi();
  midi.header.setTempo(92);
  const beat = 60 / 92;

  const rh = midi.addTrack();
  rh.name = 'Right Hand';
  const lh = midi.addTrack();
  lh.name = 'Left Hand';

  // Ascending and descending C major scale (C4..C5 in RH, C3..C4 in LH)
  const scaleOffsets = [0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0];
  let t = 0;
  for (const semi of scaleOffsets) {
    rh.addNote({ midi: 60 + semi, time: t, duration: beat * 0.85, velocity: 0.78 });
    lh.addNote({ midi: 48 + semi, time: t, duration: beat * 0.85, velocity: 0.72 });
    t += beat;
  }

  t += beat; // 1-beat breath

  // Chord progression: C - F - G - C
  const chords = [
    { rh: [60, 64, 67], lh: [36, 48] },
    { rh: [60, 65, 69], lh: [41, 53] },
    { rh: [59, 62, 67], lh: [43, 55] },
    { rh: [60, 64, 67, 72], lh: [36, 48] },
  ];

  for (let i = 0; i < chords.length; i++) {
    const dur = i === chords.length - 1 ? beat * 3.6 : beat * 1.85;
    const step = i === chords.length - 1 ? beat * 4 : beat * 2;
    for (const n of chords[i].rh) {
      rh.addNote({ midi: n, time: t, duration: dur, velocity: 0.8 });
    }
    for (const n of chords[i].lh) {
      lh.addNote({ midi: n, time: t, duration: dur, velocity: 0.74 });
    }
    t += step;
  }

  writeMidi('01-c-major-warmup.mid', midi);
}

// 2. Twinkle, Twinkle, Little Star (2-handed beginner arrangement)
function buildTwinkleTwinkle() {
  const midi = new Midi();
  midi.header.setTempo(96);
  const beat = 60 / 96;

  const rh = midi.addTrack();
  rh.name = 'Right Hand';
  const lh = midi.addTrack();
  lh.name = 'Left Hand';

  const melody = [
    // C C G G A A G-
    [60, 1], [60, 1], [67, 1], [67, 1], [69, 1], [69, 1], [67, 2],
    // F F E E D D C-
    [65, 1], [65, 1], [64, 1], [64, 1], [62, 1], [62, 1], [60, 2],
    // G G F F E E D-
    [67, 1], [67, 1], [65, 1], [65, 1], [64, 1], [64, 1], [62, 2],
    // G G F F E E D-
    [67, 1], [67, 1], [65, 1], [65, 1], [64, 1], [64, 1], [62, 2],
    // C C G G A A G-
    [60, 1], [60, 1], [67, 1], [67, 1], [69, 1], [69, 1], [67, 2],
    // F F E E D D C-
    [65, 1], [65, 1], [64, 1], [64, 1], [62, 1], [62, 1], [60, 2],
  ];

  let t = 0;
  for (const [note, beats] of melody) {
    rh.addNote({ midi: note, time: t, duration: beats * beat * 0.88, velocity: 0.82 });
    t += beats * beat;
  }

  // Simple alternating root-fifth Alberti-style LH bass every 2 beats
  const bassPattern = [
    [48, 2], [52, 2], [53, 2], [52, 2],
    [41, 2], [48, 2], [43, 2], [48, 2],
    [43, 2], [47, 2], [48, 2], [43, 2],
    [43, 2], [47, 2], [48, 2], [43, 2],
    [48, 2], [52, 2], [53, 2], [52, 2],
    [41, 2], [48, 2], [43, 2], [48, 2],
  ];

  let bt = 0;
  for (const [note, beats] of bassPattern) {
    lh.addNote({ midi: note, time: bt, duration: beats * beat * 0.9, velocity: 0.68 });
    bt += beats * beat;
  }

  writeMidi('02-twinkle-twinkle.mid', midi);
}

// 3. Für Elise Opening A-Section (Beethoven) - 3/8 time feel
function buildFurEliseOpening() {
  const midi = new Midi();
  midi.header.setTempo(112); // eighth-note pulse at ~112
  const eighth = 60 / 112 / 2; // 16th-note grid = eighth / 2
  const s = eighth; // 16th note unit

  const rh = midi.addTrack();
  rh.name = 'Right Hand';
  const lh = midi.addTrack();
  lh.name = 'Left Hand';

  // Helper: add sequence of [midiOrNull, unitsOf16th, sustainUnits?]
  function addSeq(track, seq, startUnit, vel = 0.78) {
    let u = startUnit;
    for (const item of seq) {
      const [note, stepUnits, durUnits] = item;
      if (note !== null) {
        const d = (durUnits ?? stepUnits * 0.9) * s;
        track.addNote({ midi: note, time: u * s, duration: d, velocity: vel });
      }
      u += stepUnits;
    }
    return u;
  }

  // Classic opening motif (2 phrases)
  // Pickup: E5 D#5 | E5 D#5 E5 B4 D5 C5 | A4 (rest) C4 E4 A4 | B4 (rest) E4 G#4 B4 | C5 (rest) E4
  const rhSeq1 = [
    [76, 1], [75, 1],
    [76, 1], [75, 1], [76, 1], [71, 1], [74, 1], [72, 1],
    [69, 2, 2.2], [null, 1], [60, 1], [64, 1], [69, 1],
    [71, 2, 2.2], [null, 1], [64, 1], [68, 1], [71, 1],
    [72, 2, 2.2], [null, 1], [64, 1],
  ];

  // Repeat pickup & second ending to A4
  const rhSeq2 = [
    [76, 1], [75, 1],
    [76, 1], [75, 1], [76, 1], [71, 1], [74, 1], [72, 1],
    [69, 2, 2.2], [null, 1], [60, 1], [64, 1], [69, 1],
    [71, 2, 2.2], [null, 1], [64, 1], [72, 1], [71, 1],
    [69, 4, 3.8],
  ];

  // LH arpeggios aligned on bar boundaries (bar 1 starts at unit 2, each 3/8 bar = 6 sixteenth units)
  // Bar 1 (u=2..8): empty LH
  // Bar 2 (u=8..14): A2 E3 A3
  // Bar 3 (u=14..20): E2 E3 G#3
  // Bar 4 (u=20..26): A2 E3 A3
  const lhSeq1 = [
    [null, 2],
    [null, 6],
    [45, 1, 2.8], [52, 1, 2.0], [57, 1, 1.4], [null, 3],
    [40, 1, 2.8], [52, 1, 2.0], [56, 1, 1.4], [null, 3],
    [45, 1, 2.8], [52, 1, 2.0], [57, 1, 1.4], [null, 1],
  ];

  const lhSeq2 = [
    [null, 6],
    [45, 1, 2.8], [52, 1, 2.0], [57, 1, 1.4], [null, 3],
    [40, 1, 2.8], [52, 1, 2.0], [56, 1, 1.4], [null, 3],
    [45, 1, 3.8], [52, 1, 3.0], [57, 2, 2.4],
  ];

  let endU = addSeq(rh, rhSeq1, 0, 0.8);
  endU = addSeq(rh, rhSeq2, endU, 0.8);

  let lhEndU = addSeq(lh, lhSeq1, 0, 0.68);
  addSeq(lh, lhSeq2, lhEndU, 0.68);

  writeMidi('03-fur-elise-opening.mid', midi);
}

buildCMajorWarmup();
buildTwinkleTwinkle();
buildFurEliseOpening();
