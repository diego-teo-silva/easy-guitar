/**
 * Guitar Audio Synthesizer (Web Audio API)
 * Generates realistic plucked string tones using Karplus-Strong physical modeling
 * with subtle body filtering, muted string percussive thumps, and a studio metronome.
 */

export class GuitarAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.bodyFilter = null;
    this.muted = false;
    this.volume = 0.72;
    this.bufferCache = new Map();
  }

  /**
   * Lazily initialize or resume the AudioContext on user gesture.
   */
  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      // Subtle guitar cabinet / acoustic body warmth
      this.bodyFilter = this.ctx.createBiquadFilter();
      this.bodyFilter.type = 'lowpass';
      this.bodyFilter.frequency.value = 4200;
      this.bodyFilter.Q.value = 0.7;

      this.bodyFilter.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.masterGain && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setMuted(isMuted) {
    this.muted = Boolean(isMuted);
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.02
      );
    }
  }

  /**
   * Synthesize a Karplus-Strong plucked guitar string buffer for a given frequency.
   */
  getPluckBuffer(freq, durationSec = 2.0) {
    const cacheKey = `${Math.round(freq * 10)}_${durationSec}`;
    if (this.bufferCache.has(cacheKey)) {
      return this.bufferCache.get(cacheKey);
    }

    const sampleRate = this.ctx.sampleRate;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const buffer = this.ctx.createBuffer(1, totalSamples, sampleRate);
    const data = buffer.getChannelData(0);

    const period = Math.max(2, Math.round(sampleRate / freq));
    const ring = new Float32Array(period);

    // Filtered noise burst simulating a pick pluck
    let prevNoise = 0;
    for (let i = 0; i < period; i++) {
      const white = Math.random() * 2 - 1;
      // Gentle smoothing so the attack isn't overly harsh
      const smoothed = 0.55 * white + 0.45 * prevNoise;
      prevNoise = smoothed;
      ring[i] = smoothed;
    }

    // Karplus-Strong low-pass feedback loop
    // Higher notes decay slightly faster, lower bass strings sustain longer
    const decay = freq < 140 ? 0.9965 : freq < 260 ? 0.995 : 0.9925;
    let idx = 0;

    for (let i = 0; i < totalSamples; i++) {
      const current = ring[idx];
      const next = ring[(idx + 1) % period];
      data[i] = current;
      ring[idx] = 0.5 * (current + next) * decay;
      idx = (idx + 1) % period;
    }

    // Apply a smooth fade-out at the very end to avoid clicks
    const fadeLen = Math.min(2048, totalSamples);
    for (let i = 0; i < fadeLen; i++) {
      const factor = 1 - i / fadeLen;
      data[totalSamples - fadeLen + i] *= factor;
    }

    // Keep cache bounded
    if (this.bufferCache.size > 96) {
      const firstKey = this.bufferCache.keys().next().value;
      this.bufferCache.delete(firstKey);
    }
    this.bufferCache.set(cacheKey, buffer);
    return buffer;
  }

  /**
   * Play a single guitar note or muted string.
   */
  playNote(note, velocity = 0.85, delaySec = 0) {
    if (this.muted) return;
    this.ensureContext();

    const now = this.ctx.currentTime + delaySec;

    if (note.muted) {
      this.playMutedThump(now, velocity * 0.55);
      return;
    }

    const buffer = this.getPluckBuffer(note.freq, 1.9);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(velocity * 0.65, now);

    // Subtle pitch bend if technique === 'b'
    if (note.technique === 'b') {
      src.playbackRate.setValueAtTime(1.0, now);
      src.playbackRate.exponentialRampToValueAtTime(Math.pow(2, 2 / 12), now + 0.16);
    } else if (note.technique === '/') {
      src.playbackRate.setValueAtTime(Math.pow(2, -2 / 12), now);
      src.playbackRate.exponentialRampToValueAtTime(1.0, now + 0.09);
    } else if (note.technique === '\\') {
      src.playbackRate.setValueAtTime(Math.pow(2, 2 / 12), now);
      src.playbackRate.exponentialRampToValueAtTime(1.0, now + 0.09);
    }

    src.connect(gain);
    gain.connect(this.bodyFilter);

    src.start(now);
    src.stop(now + 1.9);
  }

  /**
   * Play a chord or simultaneous notes with a subtle natural strum micro-delay.
   */
  playStepNotes(notes) {
    if (!notes || notes.length === 0 || this.muted) return;
    this.ensureContext();

    // Sort from lowest pitch string (5) to highest (0) for a natural downstroke feel
    const ordered = [...notes].sort((a, b) => b.string - a.string);
    const perNoteGain = ordered.length > 1 ? Math.min(0.85, 1.35 / Math.sqrt(ordered.length)) : 0.9;

    ordered.forEach((note, idx) => {
      const strumOffset = ordered.length > 1 ? idx * 0.014 : 0;
      this.playNote(note, perNoteGain, strumOffset);
    });
  }

  /**
   * Short percussive muted-string sound ("chk").
   */
  playMutedThump(startTime, gainVal) {
    const sampleRate = this.ctx.sampleRate;
    const len = Math.floor(sampleRate * 0.06);
    const buffer = this.ctx.createBuffer(1, len, sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / (sampleRate * 0.012));
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 520;
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainVal, startTime);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(startTime);
  }

  /**
   * Crisp wooden studio metronome tick.
   */
  playMetronomeClick(accent = false) {
    if (this.muted) return;
    this.ensureContext();

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(accent ? 1320 : 940, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.03);

    gain.gain.setValueAtTime(accent ? 0.18 : 0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    osc.stop(now + 0.05);
  }
}
