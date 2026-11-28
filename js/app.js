/**
 * Easy Guitar — Main Application Controller
 * Coordinates tablature upload/parsing, fretboard animation, Web Audio playback,
 * and synchronized tablature scrolling.
 */

import { parseTablature, TECHNIQUE_LABELS } from './tabParser.js';
import { GuitarAudioEngine } from './guitarAudio.js';
import { FretboardRenderer } from './fretboardRenderer.js';
import { SAMPLE_TABS } from './sampleTabs.js';

class EasyGuitarApp {
  constructor() {
    this.audio = new GuitarAudioEngine();
    this.song = null;
    this.rawTabText = '';

    // Playback state
    this.isPlaying = false;
    this.currentStepIdx = -1; // index inside this.playableSteps
    this.playableSteps = [];
    this.bpm = 100;
    this.speedMultiplier = 1;
    this.loopEnabled = true;
    this.metronomeEnabled = false;
    this.lastMetronomeBeat = -1;

    // Timing clock
    this.currentBeat = 0;
    this.lastTickTime = 0;
    this.schedulerRaf = null;

    // Cached DOM elements
    this.els = {
      canvas: document.getElementById('fretboardCanvas'),
      sampleSelect: document.getElementById('sampleSelect'),
      openUploadBtn: document.getElementById('openUploadBtn'),
      quickFileInput: document.getElementById('quickFileInput'),

      songTitle: document.getElementById('songTitle'),
      tuningTag: document.getElementById('tuningTag'),
      songMeta: document.getElementById('songMeta'),
      readoutNotes: document.getElementById('readoutNotes'),
      readoutFrets: document.getElementById('readoutFrets'),
      techniquePill: document.getElementById('techniquePill'),

      playPauseBtn: document.getElementById('playPauseBtn'),
      playPauseLabel: document.getElementById('playPauseLabel'),
      playIcon: document.getElementById('playIcon'),
      pauseIcon: document.getElementById('pauseIcon'),
      restartBtn: document.getElementById('restartBtn'),
      prevStepBtn: document.getElementById('prevStepBtn'),
      nextStepBtn: document.getElementById('nextStepBtn'),
      loopBtn: document.getElementById('loopBtn'),
      metronomeBtn: document.getElementById('metronomeBtn'),
      muteBtn: document.getElementById('muteBtn'),

      bpmSlider: document.getElementById('bpmSlider'),
      bpmValue: document.getElementById('bpmValue'),
      volumeSlider: document.getElementById('volumeSlider'),
      speedPills: document.querySelectorAll('.speed-pill'),

      progressTrack: document.getElementById('progressTrack'),
      progressFill: document.getElementById('progressFill'),
      currentTimeLabel: document.getElementById('currentTimeLabel'),
      totalTimeLabel: document.getElementById('totalTimeLabel'),

      tabTimelineViewport: document.getElementById('tabTimelineViewport'),
      tabTimelineGrid: document.getElementById('tabTimelineGrid'),

      // Upload / Paste Modal
      uploadModal: document.getElementById('uploadModal'),
      closeModalBtn: document.getElementById('closeModalBtn'),
      cancelModalBtn: document.getElementById('cancelModalBtn'),
      applyTabBtn: document.getElementById('applyTabBtn'),
      dropzone: document.getElementById('dropzone'),
      modalFileInput: document.getElementById('modalFileInput'),
      tabTitleInput: document.getElementById('tabTitleInput'),
      tabTextInput: document.getElementById('tabTextInput'),
      modalError: document.getElementById('modalError'),
      downloadExampleBtn: document.getElementById('downloadExampleBtn'),

      toast: document.getElementById('toast'),
    };

    this.fretboard = new FretboardRenderer(this.els.canvas, (note) => {
      this.audio.playNote(note, 0.85, 0);
      this.updateLiveReadout([note]);
    });

    this.populateSamples();
    this.bindEvents();

    // Load initial sample so the stage is immediately alive
    this.loadSampleById(SAMPLE_TABS[0].id);
  }

  populateSamples() {
    this.els.sampleSelect.innerHTML = '';
    for (const sample of SAMPLE_TABS) {
      const opt = document.createElement('option');
      opt.value = sample.id;
      opt.textContent = sample.title;
      this.els.sampleSelect.appendChild(opt);
    }
  }

  bindEvents() {
    // Sample switcher
    this.els.sampleSelect.addEventListener('change', (e) => {
      this.loadSampleById(e.target.value);
    });

    // Transport buttons
    this.els.playPauseBtn.addEventListener('click', () => this.togglePlay());
    this.els.restartBtn.addEventListener('click', () => this.restart());
    this.els.prevStepBtn.addEventListener('click', () => this.stepBy(-1));
    this.els.nextStepBtn.addEventListener('click', () => this.stepBy(1));

    // Loop toggle
    this.els.loopBtn.addEventListener('click', () => {
      this.loopEnabled = !this.loopEnabled;
      this.els.loopBtn.classList.toggle('is-active', this.loopEnabled);
      this.els.loopBtn.setAttribute('aria-pressed', String(this.loopEnabled));
      this.showToast(this.loopEnabled ? 'Repetição ativada' : 'Repetição desativada');
    });

    // Metronome toggle
    this.els.metronomeBtn.addEventListener('click', () => {
      this.metronomeEnabled = !this.metronomeEnabled;
      this.els.metronomeBtn.classList.toggle('is-active', this.metronomeEnabled);
      this.els.metronomeBtn.setAttribute('aria-pressed', String(this.metronomeEnabled));
      this.showToast(this.metronomeEnabled ? 'Metrônomo ativado' : 'Metrônomo desativado');
    });

    // Mute toggle
    this.els.muteBtn.addEventListener('click', () => {
      const nextMuted = !this.audio.muted;
      this.audio.setMuted(nextMuted);
      this.els.muteBtn.classList.toggle('is-active', nextMuted);
      this.els.muteBtn.setAttribute('aria-pressed', String(nextMuted));
      this.els.muteBtn.title = nextMuted ? 'Ativar som' : 'Silenciar som';
    });

    // BPM slider
    this.els.bpmSlider.addEventListener('input', (e) => {
      this.bpm = parseInt(e.target.value, 10);
      this.els.bpmValue.textContent = String(this.bpm);
      this.updateTimeLabels();
    });

    // Volume slider
    this.els.volumeSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      this.audio.setVolume(val);
      if (this.audio.muted && val > 0) {
        this.audio.setMuted(false);
        this.els.muteBtn.classList.remove('is-active');
      }
    });

    // Speed pills
    this.els.speedPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        this.speedMultiplier = parseFloat(pill.dataset.speed);
        this.els.speedPills.forEach((p) => p.classList.toggle('is-active', p === pill));
        this.updateTimeLabels();
      });
    });

    // Progress bar click-to-seek
    this.els.progressTrack.addEventListener('pointerdown', (e) => {
      if (!this.song || this.song.totalBeats <= 0) return;
      const rect = this.els.progressTrack.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const targetBeat = ratio * this.song.totalBeats;
      this.seekToBeat(targetBeat);
    });

    // Upload modal open/close
    this.els.openUploadBtn.addEventListener('click', () => this.openModal());
    this.els.closeModalBtn.addEventListener('click', () => this.closeModal());
    this.els.cancelModalBtn.addEventListener('click', () => this.closeModal());
    this.els.uploadModal.addEventListener('click', (e) => {
      if (e.target === this.els.uploadModal) this.closeModal();
    });

    // Dropzone & file input inside modal
    this.els.dropzone.addEventListener('click', () => this.els.modalFileInput.click());
    this.els.modalFileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this.readUploadedFile(file, false);
      e.target.value = '';
    });

    // Drag & drop on modal dropzone
    ['dragenter', 'dragover'].forEach((evt) => {
      this.els.dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        this.els.dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      this.els.dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        this.els.dropzone.classList.remove('is-dragover');
      });
    });
    this.els.dropzone.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) this.readUploadedFile(file, false);
    });

    // Global drag & drop anywhere on window for frictionless upload
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      if (this.els.uploadModal.classList.contains('is-open')) return;
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) this.readUploadedFile(file, true);
    });

    // Apply pasted/uploaded tab
    this.els.applyTabBtn.addEventListener('click', () => {
      const text = this.els.tabTextInput.value;
      const title = this.els.tabTitleInput.value.trim() || 'Minha Tablatura';
      try {
        this.loadTabFromText(text, { title });
        this.closeModal();
        this.showToast(`Tablatura "${title}" carregada!`);
      } catch (err) {
        this.showModalError(err.message);
      }
    });

    // Download example .txt file
    this.els.downloadExampleBtn.addEventListener('click', () => {
      const blob = new Blob([this.rawTabText || SAMPLE_TABS[0].tab], {
        type: 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'exemplo-tablatura.txt';
      a.click();
      URL.revokeObjectURL(url);
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      // Ignore shortcuts while typing in inputs/textarea
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        this.togglePlay();
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        this.restart();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        this.stepBy(1);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        this.stepBy(-1);
      } else if (e.code === 'Escape' && this.els.uploadModal.classList.contains('is-open')) {
        this.closeModal();
      }
    });
  }

  readUploadedFile(file, autoLoad = false) {
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      const cleanName = file.name.replace(/\.[^.]+$/, '');
      this.els.tabTitleInput.value = cleanName;
      this.els.tabTextInput.value = content;
      this.clearModalError();

      if (autoLoad) {
        try {
          this.loadTabFromText(content, { title: cleanName });
          this.showToast(`Arquivo "${file.name}" carregado!`);
        } catch (err) {
          this.openModal();
          this.showModalError(err.message);
        }
      } else {
        // Validate right away and load directly if valid
        try {
          this.loadTabFromText(content, { title: cleanName });
          this.closeModal();
          this.showToast(`Arquivo "${file.name}" carregado!`);
        } catch (err) {
          this.showModalError(err.message);
        }
      }
    };
    reader.onerror = () => {
      this.showModalError('Não foi possível ler o arquivo selecionado.');
    };
    reader.readAsText(file, 'utf-8');
  }

  loadSampleById(id) {
    const sample = SAMPLE_TABS.find((s) => s.id === id) || SAMPLE_TABS[0];
    this.loadTabFromText(sample.tab, { title: sample.title, bpm: sample.bpm });
  }

  loadTabFromText(rawText, options = {}) {
    this.pause();
    const parsed = parseTablature(rawText, options);
    this.song = parsed;
    this.rawTabText = rawText;
    this.playableSteps = parsed.steps.filter((s) => !s.isBar);

    this.bpm = parsed.bpm;
    this.els.bpmSlider.value = String(this.bpm);
    this.els.bpmValue.textContent = String(this.bpm);

    // Update header metadata
    this.els.songTitle.textContent = parsed.title;
    const tuningStr = parsed.tuning
      .slice()
      .reverse()
      .map((t) => t.label)
      .join('-');
    this.els.tuningTag.textContent = `Afinação ${tuningStr}`;
    this.els.songMeta.textContent = `${parsed.totalNotes} notas • ${parsed.playableStepsCount} eventos`;

    // Configure fretboard
    this.fretboard.setConfig({
      numFrets: parsed.maxFret,
      tuning: parsed.tuning,
    });
    this.fretboard.clearActive();
    if (this.playableSteps.length > 0) {
      this.fretboard.setPreviewNotes(this.playableSteps[0].notes);
    }

    // Build synchronized tablature timeline DOM
    this.renderTabTimeline();

    // Reset playback position
    this.currentBeat = 0;
    this.currentStepIdx = -1;
    this.lastMetronomeBeat = -1;
    this.updateLiveReadout([]);
    this.updateProgressUI();
    this.updateTimeLabels();
  }

  renderTabTimeline() {
    const grid = this.els.tabTimelineGrid;
    grid.innerHTML = '';

    // Sticky left column with string labels
    const labelsCol = document.createElement('div');
    labelsCol.className = 'tab-string-labels';
    for (let s = 0; s < 6; s++) {
      const lbl = document.createElement('div');
      lbl.className = 'tab-string-label';
      lbl.textContent = this.song.tuning[s].label;
      labelsCol.appendChild(lbl);
    }
    grid.appendChild(labelsCol);

    // Columns for each step / bar
    this.stepColumns = new Map();

    for (const step of this.song.steps) {
      const col = document.createElement('div');
      col.className = step.isBar ? 'tab-step-col is-bar' : 'tab-step-col';

      const noteMap = new Map();
      for (const n of step.notes) {
        noteMap.set(n.string, n);
      }

      for (let s = 0; s < 6; s++) {
        const cell = document.createElement('div');
        cell.className = 'tab-cell';
        const note = noteMap.get(s);
        if (note) {
          const badge = document.createElement('span');
          badge.className = 'tab-cell-note';
          badge.textContent = note.technique && !note.muted
            ? `${note.display}${note.technique}`
            : note.display;
          cell.appendChild(badge);
        }
        col.appendChild(cell);
      }

      if (!step.isBar) {
        col.dataset.playableIndex = String(step.playableIndex);
        col.addEventListener('click', () => {
          this.jumpToPlayableStep(step.playableIndex, true);
        });
        this.stepColumns.set(step.playableIndex, col);
      }

      grid.appendChild(col);
    }

    this.els.tabTimelineViewport.scrollLeft = 0;
  }

  togglePlay() {
    if (!this.song || this.playableSteps.length === 0) return;
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  play() {
    if (!this.song || this.playableSteps.length === 0) return;
    this.audio.ensureContext();

    // If at the end, restart from beginning
    if (this.currentBeat >= this.song.totalBeats - 0.01) {
      this.currentBeat = 0;
      this.currentStepIdx = -1;
      this.lastMetronomeBeat = -1;
    }

    this.isPlaying = true;
    this.lastTickTime = performance.now();
    this.updatePlayButtonUI();

    const loop = (now) => {
      if (!this.isPlaying) return;
      const dtSec = Math.min(0.08, (now - this.lastTickTime) / 1000);
      this.lastTickTime = now;

      const effectiveBpm = this.bpm * this.speedMultiplier;
      const beatsPerSec = effectiveBpm / 60;
      this.currentBeat += dtSec * beatsPerSec;

      // Metronome click on every integer beat
      if (this.metronomeEnabled) {
        const beatFloor = Math.floor(this.currentBeat);
        if (beatFloor > this.lastMetronomeBeat) {
          this.lastMetronomeBeat = beatFloor;
          this.audio.playMetronomeClick(beatFloor % 4 === 0);
        }
      }

      // Advance through any playable steps whose startBeat <= currentBeat
      while (
        this.currentStepIdx + 1 < this.playableSteps.length &&
        this.playableSteps[this.currentStepIdx + 1].startBeat <= this.currentBeat
      ) {
        this.currentStepIdx++;
        this.activateStep(this.currentStepIdx, true);
      }

      this.updateProgressUI();

      // Check end of song
      if (this.currentBeat >= this.song.totalBeats) {
        if (this.loopEnabled) {
          this.currentBeat = 0;
          this.currentStepIdx = -1;
          this.lastMetronomeBeat = -1;
          this.clearTimelineHighlights();
        } else {
          this.pause();
          this.currentBeat = this.song.totalBeats;
          this.updateProgressUI();
          return;
        }
      }

      this.schedulerRaf = requestAnimationFrame(loop);
    };

    this.schedulerRaf = requestAnimationFrame(loop);
  }

  pause() {
    this.isPlaying = false;
    if (this.schedulerRaf) {
      cancelAnimationFrame(this.schedulerRaf);
      this.schedulerRaf = null;
    }
    this.updatePlayButtonUI();
  }

  restart() {
    const wasPlaying = this.isPlaying;
    this.pause();
    this.currentBeat = 0;
    this.currentStepIdx = -1;
    this.lastMetronomeBeat = -1;
    this.clearTimelineHighlights();
    this.fretboard.clearActive();
    if (this.playableSteps.length > 0) {
      this.fretboard.setPreviewNotes(this.playableSteps[0].notes);
    }
    this.updateLiveReadout([]);
    this.updateProgressUI();
    this.els.tabTimelineViewport.scrollTo({ left: 0, behavior: 'smooth' });
    if (wasPlaying) {
      this.play();
    }
  }

  stepBy(delta) {
    if (!this.song || this.playableSteps.length === 0) return;
    this.pause();
    const target = Math.max(
      0,
      Math.min(this.playableSteps.length - 1, this.currentStepIdx + delta)
    );
    this.jumpToPlayableStep(target, true);
  }

  jumpToPlayableStep(playableIndex, triggerSound = true) {
    if (playableIndex < 0 || playableIndex >= this.playableSteps.length) return;
    const step = this.playableSteps[playableIndex];
    this.currentStepIdx = playableIndex;
    this.currentBeat = step.startBeat;
    this.lastMetronomeBeat = Math.floor(this.currentBeat);
    this.activateStep(playableIndex, triggerSound);
    this.updateProgressUI();
  }

  seekToBeat(targetBeat) {
    this.currentBeat = Math.max(0, Math.min(this.song.totalBeats, targetBeat));
    this.lastMetronomeBeat = Math.floor(this.currentBeat);

    // Find latest step at or before targetBeat
    let foundIdx = -1;
    for (let i = 0; i < this.playableSteps.length; i++) {
      if (this.playableSteps[i].startBeat <= this.currentBeat) {
        foundIdx = i;
      } else {
        break;
      }
    }

    this.currentStepIdx = foundIdx;
    if (foundIdx >= 0) {
      this.activateStep(foundIdx, !this.isPlaying);
    } else {
      this.clearTimelineHighlights();
      this.fretboard.clearActive();
      if (this.playableSteps.length > 0) {
        this.fretboard.setPreviewNotes(this.playableSteps[0].notes);
      }
    }
    this.updateProgressUI();
  }

  activateStep(playableIndex, triggerSound) {
    const step = this.playableSteps[playableIndex];
    if (!step) return;

    const nextStep = this.playableSteps[playableIndex + 1] || (this.loopEnabled ? this.playableSteps[0] : null);
    this.fretboard.triggerNotes(step.notes, nextStep ? nextStep.notes : []);

    if (triggerSound) {
      this.audio.playStepNotes(step.notes);
    }

    this.updateLiveReadout(step.notes);
    this.highlightTimelineColumn(playableIndex);
  }

  highlightTimelineColumn(activeIdx) {
    this.stepColumns.forEach((col, idx) => {
      col.classList.toggle('is-current', idx === activeIdx);
      col.classList.toggle('is-played', idx < activeIdx);
    });

    const activeCol = this.stepColumns.get(activeIdx);
    if (activeCol) {
      const viewport = this.els.tabTimelineViewport;
      const targetLeft =
        activeCol.offsetLeft - viewport.clientWidth * 0.35 + activeCol.offsetWidth / 2;
      viewport.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: this.isPlaying ? 'smooth' : 'auto',
      });
    }
  }

  clearTimelineHighlights() {
    if (!this.stepColumns) return;
    this.stepColumns.forEach((col) => {
      col.classList.remove('is-current', 'is-played');
    });
  }

  updateLiveReadout(notes) {
    if (!notes || notes.length === 0) {
      this.els.readoutNotes.textContent = '—';
      this.els.readoutFrets.textContent = '—';
      this.els.techniquePill.classList.remove('is-visible');
      return;
    }

    const noteNames = notes.map((n) => (n.muted ? 'Mute' : n.noteName)).join(' · ');
    const fretSummary = notes
      .map((n) => `${n.string + 1}ª:${n.muted ? 'x' : n.fret}`)
      .join(' ');

    this.els.readoutNotes.textContent = noteNames;
    this.els.readoutFrets.textContent = fretSummary;

    const techNote = notes.find((n) => n.technique && TECHNIQUE_LABELS[n.technique]);
    if (techNote) {
      this.els.techniquePill.textContent = TECHNIQUE_LABELS[techNote.technique];
      this.els.techniquePill.classList.add('is-visible');
    } else {
      this.els.techniquePill.classList.remove('is-visible');
    }
  }

  updatePlayButtonUI() {
    this.els.playIcon.style.display = this.isPlaying ? 'none' : 'block';
    this.els.pauseIcon.style.display = this.isPlaying ? 'block' : 'none';
    this.els.playPauseLabel.textContent = this.isPlaying ? 'Pausar' : 'Tocar';
  }

  updateProgressUI() {
    if (!this.song || this.song.totalBeats <= 0) {
      this.els.progressFill.style.width = '0%';
      return;
    }
    const pct = Math.max(0, Math.min(100, (this.currentBeat / this.song.totalBeats) * 100));
    this.els.progressFill.style.width = `${pct}%`;
    this.updateTimeLabels();
  }

  updateTimeLabels() {
    if (!this.song) return;
    const effectiveBpm = this.bpm * this.speedMultiplier;
    const curSec = (this.currentBeat / effectiveBpm) * 60;
    const totalSec = (this.song.totalBeats / effectiveBpm) * 60;
    this.els.currentTimeLabel.textContent = this.formatTime(curSec);
    this.els.totalTimeLabel.textContent = this.formatTime(totalSec);
  }

  formatTime(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  openModal() {
    this.clearModalError();
    if (!this.els.tabTextInput.value && this.rawTabText) {
      this.els.tabTextInput.value = this.rawTabText;
    }
    this.els.uploadModal.classList.add('is-open');
    this.els.uploadModal.setAttribute('aria-hidden', 'false');
  }

  closeModal() {
    this.els.uploadModal.classList.remove('is-open');
    this.els.uploadModal.setAttribute('aria-hidden', 'true');
  }

  showModalError(msg) {
    this.els.modalError.textContent = msg;
    this.els.modalError.classList.add('is-visible');
  }

  clearModalError() {
    this.els.modalError.textContent = '';
    this.els.modalError.classList.remove('is-visible');
  }

  showToast(message) {
    this.els.toast.textContent = message;
    this.els.toast.classList.add('is-visible');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.els.toast.classList.remove('is-visible');
    }, 2600);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new EasyGuitarApp();
});
