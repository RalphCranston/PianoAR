const LEAD_IN_SECONDS = -2.0;

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

class ReferenceSynth {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.activeVoices = new Set();
  }

  ensureContext() {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.28;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  triggerNote(midi, durationSec, velocity = 0.75) {
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return;

    const now = ctx.currentTime;
    const dur = Math.min(Math.max(durationSec, 0.08), 3.5);
    const freq = midiToFreq(midi);

    const oscMain = ctx.createOscillator();
    const oscHarm = ctx.createOscillator();
    const env = ctx.createGain();

    oscMain.type = 'triangle';
    oscMain.frequency.setValueAtTime(freq, now);

    oscHarm.type = 'sine';
    oscHarm.frequency.setValueAtTime(freq * 2, now);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.18, now);

    const peak = Math.min(0.42, Math.max(0.08, velocity * 0.36));
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + 0.014);
    env.gain.exponentialRampToValueAtTime(peak * 0.45, now + Math.min(0.18, dur * 0.5));
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur + 0.12);

    oscMain.connect(env);
    oscHarm.connect(harmGain);
    harmGain.connect(env);
    env.connect(this.master);

    const stopAt = now + dur + 0.15;
    oscMain.start(now);
    oscHarm.start(now);
    oscMain.stop(stopAt);
    oscHarm.stop(stopAt);

    const voice = { oscMain, oscHarm, env };
    this.activeVoices.add(voice);

    oscMain.onended = () => {
      this.activeVoices.delete(voice);
      try {
        oscMain.disconnect();
        oscHarm.disconnect();
        harmGain.disconnect();
        env.disconnect();
      } catch {
        // ignore already disconnected nodes
      }
    };
  }

  stopAll() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const voice of this.activeVoices) {
      try {
        voice.env.gain.cancelScheduledValues(now);
        voice.env.gain.setValueAtTime(Math.max(0.0001, voice.env.gain.value), now);
        voice.env.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
        voice.oscMain.stop(now + 0.04);
        voice.oscHarm.stop(now + 0.04);
      } catch {
        // ignore stopped oscillators
      }
    }
    this.activeVoices.clear();
  }
}

export class PlaybackEngine {
  constructor() {
    this.song = null;
    this.isPlaying = false;
    this.currentTime = LEAD_IN_SECONDS;
    this.speed = 1.0;
    this.audioEnabled = true;
    this.synth = new ReferenceSynth();
    this._nextNoteIdx = 0;
  }

  setSong(song) {
    this.song = song;
    this.isPlaying = false;
    this.currentTime = LEAD_IN_SECONDS;
    this._nextNoteIdx = 0;
    this.synth.stopAll();
  }

  play() {
    if (!this.song) return;
    if (this.currentTime >= this.song.duration + 0.5) {
      this.restart();
    }
    if (this.audioEnabled) {
      this.synth.ensureContext();
    }
    this.isPlaying = true;
  }

  pause() {
    this.isPlaying = false;
    this.synth.stopAll();
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
    return this.isPlaying;
  }

  restart() {
    this.currentTime = LEAD_IN_SECONDS;
    this._nextNoteIdx = 0;
    this.synth.stopAll();
  }

  seek(timeSeconds) {
    if (!this.song) return;
    const clamped = Math.max(LEAD_IN_SECONDS, Math.min(this.song.duration + 0.5, timeSeconds));
    this.currentTime = clamped;
    this.synth.stopAll();
    this._syncNoteIndex();
  }

  setSpeed(speed) {
    this.speed = Math.max(0.25, Math.min(1.25, speed));
  }

  setAudioEnabled(enabled) {
    this.audioEnabled = Boolean(enabled);
    if (!this.audioEnabled) {
      this.synth.stopAll();
    }
  }

  _syncNoteIndex() {
    if (!this.song) {
      this._nextNoteIdx = 0;
      return;
    }
    const notes = this.song.notes;
    let i = 0;
    while (i < notes.length && notes[i].time < this.currentTime) {
      i += 1;
    }
    this._nextNoteIdx = i;
  }

  update(dt) {
    if (!this.song || !this.isPlaying) return;

    const prevTime = this.currentTime;
    this.currentTime += dt * this.speed;

    const notes = this.song.notes;
    while (this._nextNoteIdx < notes.length && notes[this._nextNoteIdx].time <= this.currentTime) {
      const note = notes[this._nextNoteIdx];
      this._nextNoteIdx += 1;
      if (this.audioEnabled && note.time >= prevTime - 0.05) {
        this.synth.triggerNote(note.midi, note.duration / this.speed, note.velocity);
      }
    }

    if (this.currentTime >= this.song.duration + 1.0) {
      this.isPlaying = false;
      this.synth.stopAll();
    }
  }
}
