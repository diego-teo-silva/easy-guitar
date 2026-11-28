/**
 * ASCII Guitar Tablature Parser
 * Converts standard 6-string ASCII tablature text into a structured timeline
 * of playable steps, chords, techniques, and exact musical pitches.
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Standard tuning MIDI numbers from string 0 (high e) to string 5 (low E)
// E4=64, B3=59, G3=55, D3=50, A2=45, E2=40
export const STANDARD_TUNING = [
  { label: 'e', midi: 64 },
  { label: 'B', midi: 59 },
  { label: 'G', midi: 55 },
  { label: 'D', midi: 50 },
  { label: 'A', midi: 45 },
  { label: 'E', midi: 40 },
];

export const TECHNIQUE_LABELS = {
  h: 'Hammer-on',
  p: 'Pull-off',
  '/': 'Slide ↑',
  '\\': 'Slide ↓',
  b: 'Bend',
  '~': 'Vibrato',
  x: 'Abafada (Mute)',
};

/**
 * Convert a MIDI note number to frequency in Hz.
 */
export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Convert a MIDI note number to note name with octave (e.g. "E2", "G#3").
 */
export function midiToNoteName(midi) {
  const note = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${note}${octave}`;
}

/**
 * Convert a MIDI note number to pitch class only (e.g. "E", "G#").
 */
export function midiToPitchClass(midi) {
  return NOTE_NAMES[((midi % 12) + 12) % 12];
}

/**
 * Get note info for a given string index (0..5) and fret (0..24).
 */
export function getNoteInfo(stringIndex, fret, tuning = STANDARD_TUNING) {
  const base = tuning[stringIndex] || STANDARD_TUNING[stringIndex];
  const midi = base.midi + fret;
  return {
    midi,
    freq: midiToFreq(midi),
    noteName: midiToNoteName(midi),
    pitchClass: midiToPitchClass(midi),
  };
}

/**
 * Determine if a single line of text looks like a guitar tablature string line.
 */
function isTabLine(rawLine) {
  const line = rawLine.trim();
  if (line.length < 6) return false;

  // Must contain hyphens (representing the string)
  const dashCount = (line.match(/-/g) || []).length;
  if (dashCount < 3) return false;

  // Typical format: optional tuning label + pipe/colon + tab symbols
  // Or pure tab symbols containing dashes, digits, pipes, and technique markers
  const prefixMatch = line.match(/^([A-Ga-g][#b]?|[1-6])?\s*[\|:]\s*(.+)$/);
  const body = prefixMatch ? prefixMatch[2] : line;

  // Check ratio of valid tab characters in the body
  const validChars = body.replace(/[^0-9\-|hp\/\\b~xX()^v.*s\s]/g, '');
  return validChars.length / body.length >= 0.78;
}

/**
 * Extract the optional string label and the aligned content body from a tab line.
 */
function splitTabLine(rawLine) {
  const trimmed = rawLine.trim();
  const match = trimmed.match(/^([A-Ga-g][#b]?|[1-6])?\s*[\|:](.*)$/);
  if (match) {
    return {
      label: match[1] ? match[1] : null,
      body: match[2],
    };
  }
  return {
    label: null,
    body: trimmed,
  };
}

/**
 * Infer tuning from the 6 labels if provided (e.g., Drop D).
 */
function inferTuning(labels) {
  const tuning = STANDARD_TUNING.map((s) => ({ ...s }));
  const pitchToOffset = {
    C: 0, 'C#': 1, Db: 1,
    D: 2, 'D#': 3, Eb: 3,
    E: 4,
    F: 5, 'F#': 6, Gb: 6,
    G: 7, 'G#': 8, Ab: 8,
    A: 9, 'A#': 10, Bb: 10,
    B: 11,
  };

  for (let i = 0; i < 6; i++) {
    const raw = labels[i];
    if (!raw) continue;
    const normalized = raw.charAt(0).toUpperCase() + raw.slice(1);
    if (pitchToOffset[normalized] === undefined) continue;

    const stdMidi = STANDARD_TUNING[i].midi;
    const stdPitch = stdMidi % 12;
    const targetPitch = pitchToOffset[normalized];
    let diff = targetPitch - stdPitch;
    if (diff > 6) diff -= 12;
    if (diff < -6) diff += 12;

    tuning[i] = {
      label: raw,
      midi: stdMidi + diff,
    };
  }

  return tuning;
}

/**
 * Group lines of text into blocks of 6 consecutive tab lines.
 */
function extractTabBlocks(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let current = [];

  for (const line of lines) {
    if (isTabLine(line)) {
      current.push(splitTabLine(line));
      if (current.length === 6) {
        blocks.push(current);
        current = [];
      }
    } else {
      if (current.length === 6) {
        blocks.push(current);
      }
      current = [];
    }
  }

  if (current.length === 6) {
    blocks.push(current);
  }

  return blocks;
}

/**
 * Parse an ASCII guitar tablature string into a structured song object.
 *
 * @param {string} rawText - ASCII tablature text
 * @param {object} options - Optional metadata ({ title, bpm })
 * @returns {{
 *   title: string,
 *   bpm: number,
 *   tuning: Array<{label: string, midi: number}>,
 *   steps: Array<object>,
 *   maxFret: number,
 *   totalNotes: number
 * }}
 */
export function parseTablature(rawText, options = {}) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('O conteúdo da tablatura está vazio.');
  }

  const blocks = extractTabBlocks(rawText);
  if (blocks.length === 0) {
    throw new Error(
      'Nenhuma tablatura de 6 cordas foi encontrada. Verifique se o arquivo contém blocos de 6 linhas (ex: e|---, B|---, G|---, D|---, A|---, E|---).'
    );
  }

  // Detect tuning from the first block
  const tuning = inferTuning(blocks[0].map((l) => l.label));

  // Try to detect BPM in header comments if not explicitly provided
  let detectedBpm = options.bpm || 100;
  if (!options.bpm) {
    const bpmMatch = rawText.match(/(?:bpm|tempo)\s*[:=]?\s*(\d{2,3})/i);
    if (bpmMatch) {
      const parsedBpm = parseInt(bpmMatch[1], 10);
      if (parsedBpm >= 40 && parsedBpm <= 240) {
        detectedBpm = parsedBpm;
      }
    }
  }

  const rawEvents = [];
  let maxFret = 12;
  let totalNotes = 0;

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    const maxLen = Math.max(...block.map((l) => l.body.length));
    const padded = block.map((l) => l.body.padEnd(maxLen, '-'));

    // Track consumed character cells (for 2-digit frets like "12")
    const consumed = Array.from({ length: 6 }, () => new Set());
    let emptyRun = 0;

    for (let col = 0; col < maxLen; col++) {
      // Check if this column is a bar line across most strings
      let pipeCount = 0;
      for (let s = 0; s < 6; s++) {
        if (padded[s][col] === '|') pipeCount++;
      }

      if (pipeCount >= 4) {
        // Avoid duplicate consecutive bar lines or leading bar line
        const prev = rawEvents[rawEvents.length - 1];
        if (prev && !prev.isBar) {
          rawEvents.push({ isBar: true, notes: [], duration: 0 });
        }
        emptyRun = 0;
        continue;
      }

      // Collect notes starting at this column
      const colNotes = [];

      for (let s = 0; s < 6; s++) {
        if (consumed[s].has(col)) continue;

        const ch = padded[s][col];
        if (ch >= '0' && ch <= '9') {
          let fretStr = ch;
          let endCol = col;
          const nextCh = padded[s][col + 1];
          if (nextCh >= '0' && nextCh <= '9') {
            fretStr += nextCh;
            consumed[s].add(col + 1);
            endCol = col + 1;
          }

          const fret = parseInt(fretStr, 10);
          if (fret > 24) continue;
          if (fret > maxFret) maxFret = fret;

          // Look ahead or behind for technique symbol
          let technique = null;
          const prevCh = col > 0 ? padded[s][col - 1] : '';
          const afterCh = endCol + 1 < maxLen ? padded[s][endCol + 1] : '';

          if (TECHNIQUE_LABELS[prevCh]) {
            technique = prevCh;
          } else if (TECHNIQUE_LABELS[afterCh]) {
            technique = afterCh;
          }

          const info = getNoteInfo(s, fret, tuning);
          colNotes.push({
            string: s,
            fret,
            muted: false,
            technique,
            display: fretStr,
            ...info,
          });
        } else if (ch === 'x' || ch === 'X') {
          colNotes.push({
            string: s,
            fret: 0,
            muted: true,
            technique: 'x',
            display: 'x',
            midi: tuning[s].midi,
            freq: midiToFreq(tuning[s].midi),
            noteName: 'Mute',
            pitchClass: 'X',
          });
        }
      }

      if (colNotes.length > 0) {
        // If there were empty dashes before this note, adjust previous playable step's duration
        if (rawEvents.length > 0 && emptyRun > 0) {
          // Find last playable step before any bar lines
          for (let k = rawEvents.length - 1; k >= 0; k--) {
            if (!rawEvents[k].isBar) {
              // Map dashes to rhythmic subdivisions (roughly 2-3 dashes = 1 eighth note)
              const extraUnits = Math.min(3, Math.floor(emptyRun / 3));
              rawEvents[k].duration = Math.max(rawEvents[k].duration, 1 + extraUnits * 0.5);
              break;
            }
          }
        }

        rawEvents.push({
          isBar: false,
          notes: colNotes,
          duration: 1, // in 8th-note steps (1 = half beat)
        });
        totalNotes += colNotes.length;
        emptyRun = 0;
      } else {
        emptyRun++;
      }
    }

    // Add a measure separator between blocks
    if (bIdx < blocks.length - 1) {
      const prev = rawEvents[rawEvents.length - 1];
      if (prev && !prev.isBar) {
        rawEvents.push({ isBar: true, notes: [], duration: 0 });
      }
    }
  }

  // Filter out trailing bar lines
  while (rawEvents.length > 0 && rawEvents[rawEvents.length - 1].isBar) {
    rawEvents.pop();
  }

  if (totalNotes === 0) {
    throw new Error('A tablatura foi lida, mas nenhuma nota (números de casas) foi encontrada.');
  }

  // Assign step indices and cumulative beat offsets
  let beatCursor = 0;
  let playableIndex = 0;
  const steps = rawEvents.map((ev, index) => {
    const step = {
      id: index,
      playableIndex: ev.isBar ? -1 : playableIndex,
      isBar: ev.isBar,
      notes: ev.notes,
      duration: ev.duration,
      startBeat: beatCursor,
    };
    if (!ev.isBar) {
      beatCursor += ev.duration * 0.5; // 1 duration unit = 1 eighth note (0.5 beat)
      playableIndex++;
    }
    return step;
  });

  return {
    title: options.title || 'Tablatura Carregada',
    bpm: detectedBpm,
    tuning,
    steps,
    playableStepsCount: playableIndex,
    totalBeats: beatCursor,
    maxFret: Math.min(22, Math.max(15, maxFret + 2)),
    totalNotes,
  };
}
