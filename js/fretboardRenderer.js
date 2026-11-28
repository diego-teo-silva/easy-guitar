/**
 * Animated Guitar Fretboard Renderer (HTML5 Canvas)
 * Draws a luthier-crafted rosewood fretboard with graduated strings,
 * real-time damped string vibration physics, expanding attack ripples,
 * active note markers, and upcoming-note anticipation rings.
 */

import { STANDARD_TUNING, getNoteInfo } from './tabParser.js';

const INLAY_FRETS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
const DOUBLE_INLAY_FRETS = new Set([12]);

export class FretboardRenderer {
  constructor(canvas, onInteractivePluck = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onInteractivePluck = onInteractivePluck;

    this.numFrets = 16;
    this.tuning = STANDARD_TUNING;

    // Layout geometry (computed on resize)
    this.width = 0;
    this.height = 0;
    this.dpr = window.devicePixelRatio || 1;
    this.paddingLeft = 56; // headstock / nut area
    this.paddingRight = 22;
    this.paddingTop = 26;
    this.paddingBottom = 34;
    this.fretX = []; // x-coordinate of each fret wire (0 = nut, 1..numFrets)
    this.stringY = []; // y-coordinate of each string (0 = high e, 5 = low E)

    // Animation state
    this.activeNotes = []; // { string, fret, muted, pitchClass, noteName, technique, triggeredAt }
    this.nextNotes = [];   // preview ghost notes for upcoming step
    this.ripples = [];     // { x, y, createdAt, color }
    this.stringVibrations = Array.from({ length: 6 }, () => ({
      amplitude: 0,
      phase: 0,
      freq: 26,
      fret: 0,
    }));

    this.lastFrameTime = performance.now();
    this.rafId = null;

    this.setupResize();
    this.setupInteraction();
    this.startLoop();
  }

  setConfig({ numFrets, tuning }) {
    if (numFrets) {
      this.numFrets = Math.max(12, Math.min(22, numFrets));
    }
    if (tuning) {
      this.tuning = tuning;
    }
    this.computeGeometry();
  }

  setupResize() {
    const handleResize = () => {
      const rect = this.canvas.getBoundingClientRect();
      this.dpr = window.devicePixelRatio || 1;
      this.width = rect.width;
      this.height = rect.height;
      this.canvas.width = Math.max(1, Math.round(rect.width * this.dpr));
      this.canvas.height = Math.max(1, Math.round(rect.height * this.dpr));
      this.computeGeometry();
    };

    handleResize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(handleResize);
      this.resizeObserver.observe(this.canvas);
    } else {
      window.addEventListener('resize', handleResize);
    }
  }

  /**
   * Compute fret wire X positions (subtle realistic guitar taper) and string Y positions.
   */
  computeGeometry() {
    const boardLeft = this.paddingLeft;
    const boardRight = this.width - this.paddingRight;
    const boardWidth = Math.max(100, boardRight - boardLeft);

    // Subtle logarithmic taper (less extreme than 1/17.817 so upper frets remain comfortable to read)
    const ratio = 0.962;
    const weights = [];
    let totalWeight = 0;
    for (let f = 1; f <= this.numFrets; f++) {
      const w = Math.pow(ratio, f - 1);
      weights.push(w);
      totalWeight += w;
    }

    this.fretX = [boardLeft];
    let cursor = boardLeft;
    for (let f = 0; f < this.numFrets; f++) {
      cursor += (weights[f] / totalWeight) * boardWidth;
      this.fretX.push(cursor);
    }

    const boardTop = this.paddingTop;
    const boardBottom = this.height - this.paddingBottom;
    const innerTop = boardTop + 18;
    const innerBottom = boardBottom - 18;
    const stepY = (innerBottom - innerTop) / 5;

    this.stringY = [];
    for (let s = 0; s < 6; s++) {
      this.stringY.push(innerTop + s * stepY);
    }
  }

  /**
   * Get the center X coordinate for placing a finger marker on a given fret.
   */
  getFretCenterX(fret) {
    if (fret <= 0) {
      return this.fretX[0] - 18;
    }
    const clamped = Math.min(fret, this.numFrets);
    const xLeft = this.fretX[clamped - 1];
    const xRight = this.fretX[clamped];
    return xLeft + (xRight - xLeft) * 0.54;
  }

  /**
   * Trigger notes on the fretboard with string vibration and ripple shockwaves.
   */
  triggerNotes(notes, nextNotes = []) {
    const now = performance.now();
    this.activeNotes = notes.map((n) => ({
      ...n,
      triggeredAt: now,
    }));
    this.nextNotes = nextNotes || [];

    for (const note of notes) {
      const s = note.string;
      if (s < 0 || s > 5) continue;

      const x = this.getFretCenterX(note.fret);
      const y = this.stringY[s];

      // Excite string physics (thicker bass strings vibrate with wider amplitude & lower visual freq)
      this.stringVibrations[s] = {
        amplitude: note.muted ? 2.2 : 4.2 + s * 0.55,
        phase: 0,
        freq: 38 - s * 3.5,
        fret: note.muted ? 0 : Math.min(note.fret, this.numFrets),
      };

      const rippleColor = note.muted
        ? 'rgba(180, 170, 158, 0.7)'
        : note.fret === 0
          ? 'rgba(92, 184, 132, 0.85)'
          : 'rgba(242, 180, 74, 0.9)';

      this.ripples.push({
        x,
        y,
        createdAt: now,
        color: rippleColor,
      });
    }
  }

  /**
   * Set preview ghost notes without triggering sound/vibration.
   */
  setPreviewNotes(nextNotes = []) {
    this.nextNotes = nextNotes;
  }

  clearActive() {
    this.activeNotes = [];
  }

  /**
   * Allow clicking directly on any string/fret to audition a note.
   */
  setupInteraction() {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.onInteractivePluck) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      // Find closest string
      let closestString = 0;
      let minDist = Infinity;
      for (let s = 0; s < 6; s++) {
        const d = Math.abs(y - this.stringY[s]);
        if (d < minDist) {
          minDist = d;
          closestString = s;
        }
      }
      if (minDist > 26) return;

      // Find fret
      let fret = 0;
      if (x >= this.fretX[0]) {
        for (let f = 1; f <= this.numFrets; f++) {
          if (x <= this.fretX[f]) {
            fret = f;
            break;
          }
        }
        if (x > this.fretX[this.numFrets]) fret = this.numFrets;
      }

      const info = getNoteInfo(closestString, fret, this.tuning);
      const note = {
        string: closestString,
        fret,
        muted: false,
        technique: null,
        display: String(fret),
        ...info,
      };

      this.triggerNotes([note], this.nextNotes);
      this.onInteractivePluck(note);
    });
  }

  startLoop() {
    const tick = (now) => {
      const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
      this.lastFrameTime = now;
      this.updatePhysics(dt, now);
      this.draw(now);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  updatePhysics(dt, now) {
    for (let s = 0; s < 6; s++) {
      const v = this.stringVibrations[s];
      if (v.amplitude > 0.04) {
        v.phase += dt * v.freq * Math.PI * 2;
        v.amplitude *= Math.pow(0.08, dt); // smooth exponential damping
      } else {
        v.amplitude = 0;
      }
    }

    // Expire completed ripples (520ms)
    this.ripples = this.ripples.filter((r) => now - r.createdAt < 520);
  }

  draw(now) {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.clearRect(0, 0, this.width, this.height);

    const boardLeft = this.fretX[0];
    const boardRight = this.fretX[this.numFrets];
    const boardTop = this.paddingTop;
    const boardBottom = this.height - this.paddingBottom;
    const boardHeight = boardBottom - boardTop;

    // 1. Headstock dark walnut strip on the left
    const headGrad = ctx.createLinearGradient(0, boardTop, boardLeft, boardTop);
    headGrad.addColorStop(0, '#181310');
    headGrad.addColorStop(1, '#231a14');
    ctx.fillStyle = headGrad;
    ctx.fillRect(0, boardTop, boardLeft, boardHeight);

    // 2. Rosewood fingerboard surface
    const woodGrad = ctx.createLinearGradient(0, boardTop, 0, boardBottom);
    woodGrad.addColorStop(0, '#332219');
    woodGrad.addColorStop(0.5, '#2b1c14');
    woodGrad.addColorStop(1, '#231610');
    ctx.fillStyle = woodGrad;
    ctx.fillRect(boardLeft, boardTop, boardRight - boardLeft, boardHeight);

    // Subtle longitudinal wood grain lines
    ctx.save();
    ctx.beginPath();
    ctx.rect(boardLeft, boardTop, boardRight - boardLeft, boardHeight);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 224, 190, 0.032)';
    ctx.lineWidth = 1;
    for (let y = boardTop + 6; y < boardBottom; y += 9) {
      ctx.beginPath();
      ctx.moveTo(boardLeft, y);
      ctx.bezierCurveTo(
        boardLeft + (boardRight - boardLeft) * 0.35,
        y + Math.sin(y) * 2.5,
        boardLeft + (boardRight - boardLeft) * 0.7,
        y - Math.cos(y) * 2.5,
        boardRight,
        y
      );
      ctx.stroke();
    }
    ctx.restore();

    // Ivory neck binding along top & bottom edges
    ctx.fillStyle = 'rgba(235, 222, 198, 0.22)';
    ctx.fillRect(boardLeft, boardTop, boardRight - boardLeft, 2.5);
    ctx.fillRect(boardLeft, boardBottom - 2.5, boardRight - boardLeft, 2.5);

    // 3. Pearloid fret inlays
    const midY = (boardTop + boardBottom) / 2;
    for (let f = 1; f <= this.numFrets; f++) {
      const cx = (this.fretX[f - 1] + this.fretX[f]) / 2;
      if (INLAY_FRETS.has(f)) {
        this.drawInlay(ctx, cx, midY, 5.2);
      } else if (DOUBLE_INLAY_FRETS.has(f)) {
        const offset = boardHeight * 0.25;
        this.drawInlay(ctx, cx, midY - offset, 5.2);
        this.drawInlay(ctx, cx, midY + offset, 5.2);
      }
    }

    // 4. Fret wires (brushed nickel)
    for (let f = 1; f <= this.numFrets; f++) {
      const x = this.fretX[f];
      // Shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(x + 1.5, boardTop + 2, 2, boardHeight - 4);
      // Metallic wire
      const wireGrad = ctx.createLinearGradient(x - 1, 0, x + 2, 0);
      wireGrad.addColorStop(0, '#8d857c');
      wireGrad.addColorStop(0.5, '#ded8ce');
      wireGrad.addColorStop(1, '#756e66');
      ctx.fillStyle = wireGrad;
      ctx.fillRect(x - 1, boardTop + 2, 2.6, boardHeight - 4);
    }

    // 5. Nut (Pestana) — warm bone ivory
    const nutX = this.fretX[0];
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(nutX + 2, boardTop, 3, boardHeight);
    const nutGrad = ctx.createLinearGradient(nutX - 4, 0, nutX + 3, 0);
    nutGrad.addColorStop(0, '#c8bba4');
    nutGrad.addColorStop(0.5, '#f2e8d5');
    nutGrad.addColorStop(1, '#b5a78f');
    ctx.fillStyle = nutGrad;
    ctx.fillRect(nutX - 4, boardTop, 6.5, boardHeight);

    // 6. Fret numbers below the board
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let f = 1; f <= this.numFrets; f++) {
      const cx = (this.fretX[f - 1] + this.fretX[f]) / 2;
      const isMarked = INLAY_FRETS.has(f) || DOUBLE_INLAY_FRETS.has(f);
      ctx.fillStyle = isMarked ? 'rgba(240, 228, 210, 0.78)' : 'rgba(180, 168, 154, 0.42)';
      ctx.fillText(String(f), cx, boardBottom + 16);
    }

    // 7. Guitar strings with real-time damped sine vibration
    for (let s = 0; s < 6; s++) {
      const y = this.stringY[s];
      const thickness = 1.15 + s * 0.48;
      const isWound = s >= 3;
      const vib = this.stringVibrations[s];

      // String label on headstock
      const label = this.tuning[s] ? this.tuning[s].label : STANDARD_TUNING[s].label;
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = vib.amplitude > 0.3 ? '#f4c063' : 'rgba(218, 206, 190, 0.72)';
      ctx.fillText(label, 18, y);

      // Determine where the string starts vibrating (at the pressed fret or nut)
      const anchorX = vib.fret > 0 ? this.fretX[vib.fret] : nutX;

      // Subtle string shadow on fretboard
      ctx.beginPath();
      ctx.moveTo(32, y + 2.5);
      ctx.lineTo(boardRight, y + 2.5);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.lineWidth = thickness;
      ctx.stroke();

      // Draw string itself
      ctx.beginPath();
      ctx.moveTo(32, y);

      if (vib.amplitude > 0.08) {
        // Unvibrating part behind finger
        ctx.lineTo(anchorX, y);

        // Vibrating sounding length from anchorX to bridge (boardRight)
        const span = Math.max(1, boardRight - anchorX);
        const segments = 32;
        const osc = Math.sin(vib.phase);
        for (let i = 1; i <= segments; i++) {
          const t = i / segments;
          const px = anchorX + t * span;
          // Standing wave envelope: pinned at fret & bridge
          const envelope = Math.sin(Math.PI * t);
          const py = y + osc * vib.amplitude * envelope;
          ctx.lineTo(px, py);
        }
      } else {
        ctx.lineTo(boardRight, y);
      }

      if (vib.amplitude > 0.25) {
        ctx.strokeStyle = '#f6cb78';
      } else {
        ctx.strokeStyle = isWound ? '#c6a77d' : '#d5d1c8';
      }
      ctx.lineWidth = thickness;
      ctx.stroke();
    }

    // 8. Expanding attack ripples
    for (const r of this.ripples) {
      const progress = (now - r.createdAt) / 520;
      const radius = 12 + progress * 28;
      const alpha = Math.max(0, 1 - progress);
      ctx.save();
      ctx.beginPath();
      ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = alpha * 0.75;
      ctx.lineWidth = 2.2 * (1 - progress * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    // 9. Upcoming/next notes preview (dashed ghost rings)
    for (const n of this.nextNotes) {
      if (n.string < 0 || n.string > 5) continue;
      // Don't draw ghost directly underneath an identical active note
      const isSameAsActive = this.activeNotes.some(
        (a) => a.string === n.string && a.fret === n.fret
      );
      if (isSameAsActive) continue;

      const cx = this.getFretCenterX(n.fret);
      const cy = this.stringY[n.string];

      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([4, 3]);
      ctx.arc(cx, cy, 11.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(245, 240, 232, 0.42)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '600 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(245, 240, 232, 0.5)';
      ctx.fillText(n.muted ? 'x' : String(n.fret), cx, cy + 0.5);
      ctx.restore();
    }

    // 10. Active notes markers
    for (const n of this.activeNotes) {
      if (n.string < 0 || n.string > 5) continue;
      const cx = this.getFretCenterX(n.fret);
      const cy = this.stringY[n.string];
      const age = Math.min(1, (now - n.triggeredAt) / 140);
      // Slight pop-in scale on attack
      const scale = 1 + Math.sin(age * Math.PI) * 0.14;
      const radius = 13.5 * scale;

      ctx.save();
      // Soft ambient glow behind the note marker
      ctx.shadowColor = n.muted
        ? 'rgba(150, 145, 138, 0.35)'
        : n.fret === 0
          ? 'rgba(92, 184, 132, 0.55)'
          : 'rgba(232, 164, 62, 0.6)';
      ctx.shadowBlur = 14;

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);

      if (n.muted) {
        ctx.fillStyle = '#524b45';
      } else if (n.fret === 0) {
        ctx.fillStyle = '#4fa673';
      } else {
        const dotGrad = ctx.createRadialGradient(
          cx - 3,
          cy - 3,
          2,
          cx,
          cy,
          radius
        );
        dotGrad.addColorStop(0, '#f8cf76');
        dotGrad.addColorStop(1, '#d67b24');
        ctx.fillStyle = dotGrad;
      }
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(255, 248, 236, 0.85)';
      ctx.stroke();

      // Pitch class label inside the dot (e.g. "G", "C#", "X")
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = n.muted ? '#f5f0e8' : '#1b140d';
      ctx.fillText(n.muted ? 'X' : n.pitchClass, cx, cy + 0.5);
      ctx.restore();
    }

    ctx.restore();
  }

  drawInlay(ctx, x, y, radius) {
    const grad = ctx.createRadialGradient(x - 1.5, y - 1.5, 0.5, x, y, radius);
    grad.addColorStop(0, 'rgba(248, 244, 236, 0.85)');
    grad.addColorStop(1, 'rgba(196, 188, 172, 0.55)');
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
  }

  destroy() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.resizeObserver) this.resizeObserver.disconnect();
  }
}
