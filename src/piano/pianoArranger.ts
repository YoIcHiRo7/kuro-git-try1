import {
  clampMidiToGrandPiano,
  clampMidiToKeyboard,
  type ClassicalPiece,
  type ScoreNote,
  type ScoreStep,
} from './pianoAudio';
import { resolvePianoLocale } from './pianoPieceI18n';
import { pt } from './pianoUiI18n';

// =============================================================================
// KuroCat Standalone Concert Grand Auto-Arranger ("kurocat-piano-v2")
// 100% Standalone — zero edits to production desktop/Android code!
//
// Why v2 exists:
// Asking an LLM to hand-write 1,500+ raw two-hand MIDI notes often burns tokens,
// causes hand-crossings, or produces robotic left-hand patterns.
// With `kurocat-piano-v2`, an AI Agent only supplies:
//   - key / bpm / timeSig / accompaniment style
//   - per-bar chord symbol(s) (e.g. "Gbmaj7", "Dbmaj7/F", "Ebm9", "Ab13")
//   - compact right-hand melody tuples [["Eb5", 0.5], ["F5", 0.5], ...]
// This engine automatically arranges lush, zero-hand-crossing 88-key Concert
// Grand left-hand voicings, inner RH chord cushions, phrase dynamics, harmony-
// aware virtual sustain pedaling, and a tender rolled tonic finale!
// =============================================================================

export const KCSCORE_V2_FORMAT = 'kurocat-piano-v2' as const;

export type PianoAccompanimentStyle =
  | 'waltz'     // 3/4 healing lyrical waltz (Time Machine / Howl's Moving Castle)
  | 'ballad'    // 4/4 warm pop/R&B broken-chord ballad (Jay Chou / K-Pop ballads)
  | 'arpeggio'  // sweeping cinematic wide arpeggio (Hisaishi / Sakamoto / Interstellar)
  | 'pop'       // 4/4 modern rhythmic piano pulse
  | 'musicbox'; // delicate crystalline upper-register lullaby

/**
 * Compact melody event tuple inside a bar:
 * - [pitchOrRest, beats] or [pitchOrRest, beats, velocity0to1]
 * - pitchOrRest: "Eb5", 75, ["E5","G5"], or null / "R" / "-" for rest
 */
export type MelodyEventInput =
  | readonly [string | number | ReadonlyArray<string | number> | null, number]
  | readonly [string | number | ReadonlyArray<string | number> | null, number, number]
  | {
      p?: string | number | ReadonlyArray<string | number> | null;
      n?: string | number | ReadonlyArray<string | number> | null;
      beats?: number;
      t?: number;
      v?: number;
      bliss?: boolean;
    };

export interface KcScoreV2BarJson {
  /** Primary chord symbol for this bar, e.g. "Gbmaj7", "Fm7", "Dbmaj7/F", "N.C." */
  chord?: string;
  /** Optional split-bar chords, e.g. ["Ebm7", "Ab7"] (each spans half the bar!) */
  chords?: string[];
  /** Right-hand melody events across this bar */
  mel?: MelodyEventInput[];
  /** Optional per-bar style override (e.g. switch to 'musicbox' on bridge!) */
  style?: PianoAccompanimentStyle;
  /** Optional section dynamic hint: "pp" | "p" | "mp" | "mf" | "f" */
  dyn?: 'pp' | 'p' | 'mp' | 'mf' | 'f';
  /** Optional subtle bar ritardando multiplier (e.g. 1.15 for poetic outro slow-down) */
  rit?: number;
  /** Phrase cadence marker -> cat gently closes eyes in musical bliss */
  bliss?: boolean;
}

export interface KcScoreV2Json {
  format: typeof KCSCORE_V2_FORMAT;
  id?: string;
  title: string;
  composer?: string;
  bpm?: number;
  timeSig?: '3/4' | '4/4' | '3/8';
  keySignature?: string;
  style?: PianoAccompanimentStyle;
  /** If true (default), appends a warm rolled resolution chord if the final bar ends abruptly */
  autoFinale?: boolean;
  bars: KcScoreV2BarJson[];
}

export interface PianoScoreAudit {
  format: 'kurocat-piano-v2' | 'kurocat-piano-v1' | 'midi';
  barCount: number;
  stepCount: number;
  noteCount: number;
  durationSec: number;
  pitchRange: [number, number];
  handCrossings: number;
  warnings: string[];
}

export interface CompiledV2Result {
  piece: ClassicalPiece;
  audit: PianoScoreAudit;
}

const NOTE_BASE_PC: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const DYN_VEL_MAP: Record<'pp' | 'p' | 'mp' | 'mf' | 'f', { lh: number; rh: number }> = {
  pp: { lh: 0.36, rh: 0.56 },
  p:  { lh: 0.42, rh: 0.65 },
  mp: { lh: 0.48, rh: 0.74 },
  mf: { lh: 0.54, rh: 0.81 },
  f:  { lh: 0.60, rh: 0.88 },
};

function resolveDynVel(raw?: string | null): { lh: number; rh: number } {
  const k = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (k === 'ppp' || k === 'pp') return DYN_VEL_MAP.pp;
  if (k === 'p') return DYN_VEL_MAP.p;
  if (k === 'mp') return DYN_VEL_MAP.mp;
  if (k === 'mf') return DYN_VEL_MAP.mf;
  if (k === 'f' || k === 'ff' || k === 'fff' || k === 'sfz' || k === 'fp') return DYN_VEL_MAP.f;
  return DYN_VEL_MAP.mp;
}

export interface ParsedChord {
  symbol: string;
  rootPc: number;
  bassPc: number;
  intervals: number[]; // sorted unique semitone intervals above rootPc
  isRest: boolean;
}

/** Parse a pitch name ("Eb5", "F#4", "C#3", "Bb4") or MIDI number (21..108). Returns null on rest/invalid. */
export function parsePitchOrRest(tok: string | number | null | undefined): number | null {
  if (tok === null || tok === undefined) return null;
  if (typeof tok === 'number') {
    if (!Number.isFinite(tok) || tok <= 0) return null;
    return clampMidiToGrandPiano(Math.round(tok));
  }
  const s = tok.trim();
  if (!s || s === '-' || s === '_' || s === '~' || /^r(est)?$/i.test(s)) return null;
  if (/^\d+$/.test(s)) {
    const n = parseInt(s, 10);
    return n > 0 ? clampMidiToGrandPiano(n) : null;
  }
  const m = /^([A-Ga-g])([#♯b♭]{0,2})(-?\d)$/.exec(s);
  if (!m) return null;
  let pc = NOTE_BASE_PC[m[1].toUpperCase()] ?? 0;
  for (const ch of m[2]) {
    if (ch === '#' || ch === '♯') pc += 1;
    else if (ch === 'b' || ch === '♭') pc -= 1;
  }
  const oct = parseInt(m[3], 10);
  return clampMidiToGrandPiano((oct + 1) * 12 + pc);
}

/** Parse standard jazz/pop/classical chord symbols including slash bass (e.g. "Dbmaj7/F", "Am9", "G7sus4"). */
export function parseChordSymbol(raw?: string | null): ParsedChord {
  const sym = (raw ?? '').trim();
  if (!sym || /^(n\.?c\.?|none|rest|-|_)$/i.test(sym)) {
    return { symbol: 'N.C.', rootPc: 0, bassPc: 0, intervals: [], isRest: true };
  }

  // Preserve 6/9 chords (e.g. "Eb6/9") so "/9" is not mistaken for slash bass
  let hasSixNine = false;
  let normalizedSym = sym;
  if (/6\s*\/\s*9/i.test(normalizedSym)) {
    hasSixNine = true;
    normalizedSym = normalizedSym.replace(/6\s*\/\s*9/i, '6add9');
  }

  const [mainPart, bassPart] = normalizedSym.split('/');
  const mRoot = /^([A-Ga-g])([#♯b♭]?)(.*)$/.exec(mainPart.trim());
  if (!mRoot) {
    return { symbol: sym, rootPc: 0, bassPc: 0, intervals: [0, 4, 7], isRest: false };
  }

  const parsePc = (letter: string, acc: string): number => {
    let pc = NOTE_BASE_PC[letter.toUpperCase()] ?? 0;
    if (acc === '#' || acc === '♯') pc += 1;
    else if (acc === 'b' || acc === '♭') pc -= 1;
    return ((pc % 12) + 12) % 12;
  };

  const rootPc = parsePc(mRoot[1], mRoot[2]);
  const qual = mRoot[3].trim();
  const qLower = qual.toLowerCase();

  let bassPc = rootPc;
  if (bassPart) {
    const mBass = /^([A-Ga-g])([#♯b♭]?)$/.exec(bassPart.trim());
    if (mBass) {
      bassPc = parsePc(mBass[1], mBass[2]);
    }
  }

  // Quality intervals: triad core + jazz/pop color extensions
  let third = 4;
  let fifth = 7;
  const extras: number[] = [];

  const isHalfDim = qual.startsWith('ø') || qual.startsWith('Ø') || qLower.includes('m7b5') || qLower.includes('m7(b5)') || qLower.includes('min7b5');
  if (isHalfDim) {
    third = 3;
    fifth = 6;
    extras.push(10);
  } else if (qLower.startsWith('dim') || qLower.startsWith('o') || qual.startsWith('°')) {
    third = 3;
    fifth = 6;
    if (qLower.includes('7')) extras.push(9);
  } else if (qLower.startsWith('aug') || qLower.startsWith('+')) {
    third = 4;
    fifth = 8;
  } else if (qLower.includes('sus2')) {
    third = 2;
  } else if (qLower.includes('sus4') || qLower.includes('sus')) {
    third = 5;
  } else if (
    (qLower.startsWith('m') && !qLower.startsWith('maj')) ||
    qLower.startsWith('min') ||
    qLower.startsWith('-')
  ) {
    third = 3;
  }

  // Altered fifths anywhere in quality (e.g. "Gm7b5", "G7b5", "C7#5", "C7+5", "G7aug")
  if (qLower.includes('b5') || qLower.includes('♭5') || qLower.includes('-5')) {
    fifth = 6;
  } else if (qLower.includes('#5') || qLower.includes('♯5') || qLower.includes('+5') || qLower.includes('aug')) {
    fifth = 8;
  }

  if (qLower.includes('maj7') || qLower.includes('maj9') || qLower.includes('maj13') || qual.includes('Δ') || qual.startsWith('M7')) {
    extras.push(11);
  } else if (qLower.includes('7') || qLower.includes('9') || qLower.includes('11') || qLower.includes('13') || qLower.includes('alt')) {
    if (!qLower.includes('add9') && !qLower.includes('add2') && !qLower.includes('add11')) {
      if (!qLower.startsWith('dim') && !isHalfDim) extras.push(10);
    }
  }

  if (qLower.includes('alt')) {
    fifth = 8;
    extras.push(13); // b9
  }
  if (hasSixNine || qLower.includes('6')) extras.push(9);
  const hasFlat9 = qLower.includes('b9') || qLower.includes('♭9');
  const hasSharp9 = qLower.includes('#9') || qLower.includes('♯9');
  const hasFlat13 = qLower.includes('b13') || qLower.includes('♭13');
  const hasNat13 = qLower.includes('13') && !hasFlat13;
  if (hasSixNine || qLower.includes('add9') || qLower.includes('add2') || qLower.includes('9') || hasNat13) {
    if (!hasFlat9 && !hasSharp9) extras.push(14);
  }
  if (hasFlat9) extras.push(13);
  if (hasSharp9) extras.push(15);
  if (qLower.includes('11') && !qLower.includes('#11') && !qLower.includes('♯11')) extras.push(17);
  if (qLower.includes('#11') || qLower.includes('♯11')) extras.push(18);
  if (hasFlat13) extras.push(20);
  if (hasNat13) extras.push(21);

  const intervals = Array.from(new Set([0, third, fifth, ...extras])).sort((a, b) => a - b);
  return { symbol: sym, rootPc, bassPc, intervals, isRest: false };
}

/**
 * Build an idiomatic Concert Grand left-hand voicing (low bass + rich open-5th/7th/10th spread)
 * anchored naturally in the warm cello/piano lower register (C2=36 .. F4=65).
 */
function buildLeftHandVoicing(chord: ParsedChord): {
  bass: number;
  fifth: number;
  color1: number;
  color2: number;
  top: number;
  rhCushions: number[];
} {
  // Anchor bass warmly in D2(38)..C#3(49) range so it never gets muddy or tinny
  let bass = 36 + chord.bassPc;
  if (bass < 37) bass += 12; // C2(36) is fine, keep 36..47
  if (bass > 47) bass -= 12;

  let rootMid = 48 + chord.rootPc;
  if (rootMid - bass < 5) rootMid += 12;

  const thirdInt = chord.intervals[1] ?? 4;
  const fifthInt = chord.intervals[2] ?? 7;
  const extInt = chord.intervals[3] ?? 12;
  const ext2Int = chord.intervals[4] ?? (thirdInt + 12);

  // Classic open-10th / lush pianist left-hand spread: bass -> 5th -> 7th/octave -> 10th -> upper color
  let fifth = bass + fifthInt;
  if (chord.bassPc !== chord.rootPc) {
    // Slash chord: step up cleanly to root in octave 3
    fifth = rootMid;
  }
  while (fifth <= bass + 4) fifth += 12;
  while (fifth > 58) fifth -= 12;

  let color1 = 48 + ((chord.rootPc + extInt) % 12);
  while (color1 <= fifth) color1 += 12;
  while (color1 > 62) color1 -= 12;

  let color2 = 48 + ((chord.rootPc + thirdInt) % 12);
  while (color2 <= fifth + 2) color2 += 12;
  while (color2 > 64) color2 -= 12;
  if (color2 === color1) color2 = Math.min(65, color1 + 3);

  let top = 48 + ((chord.rootPc + ext2Int) % 12);
  while (top <= Math.max(color1, color2)) top += 12;
  if (top > 68) {
    top = top - 12 > fifth ? top - 12 : Math.max(color1, color2);
  }

  // Inner RH harmony tones in octave 4 (C4=60..G4=67) strictly tucked under melody
  const rhCushions = [0, thirdInt, fifthInt, extInt]
    .map((iv) => {
      let m = 60 + ((chord.rootPc + iv) % 12);
      if (m > 69) m -= 12;
      return m;
    })
    .filter((v, i, a) => a.indexOf(v) === i)
    .sort((a, b) => a - b);

  return { bass, fifth, color1, color2, top, rhCushions };
}

interface RawTimedNote {
  st: number;
  et: number;
  midi: number;
  hand: 0 | 1;
  vel: number;
  bliss?: boolean;
}

function generateLeftHandSlot(
  chord: ParsedChord,
  style: PianoAccompanimentStyle,
  slotStartSec: number,
  slotBeats: number,
  beatSec: number,
  baseVel: number,
  isFirstSlotOfBar: boolean,
): RawTimedNote[] {
  if (chord.isRest || slotBeats <= 0.1) return [];
  const v = buildLeftHandVoicing(chord);
  const out: RawTimedNote[] = [];

  const push = (beatOff: number, midi: number, durBeats: number, velDelta: number): void => {
    if (beatOff >= slotBeats - 0.02) return;
    const st = slotStartSec + beatOff * beatSec;
    const dur = Math.max(0.18, Math.min(slotBeats - beatOff + 0.35, durBeats) * beatSec);
    out.push({
      st,
      et: st + dur,
      midi: clampMidiToGrandPiano(midi),
      hand: 0,
      vel: Math.max(0.28, Math.min(0.76, baseVel + velDelta)),
    });
  };

  if (style === 'waltz') {
    // Authentic 3/4 Concert Waltz (or gentle 6-eighth harp roll)
    push(0, v.bass, slotBeats, 0.05);
    if (slotBeats >= 2.5) {
      push(0.5, v.fifth, slotBeats - 0.5, -0.05);
      push(1.0, v.color1, slotBeats - 1.0, -0.02);
      push(1.5, v.color2, slotBeats - 1.5, -0.04);
      push(2.0, v.top, Math.max(1.0, slotBeats - 2.0), -0.01);
      push(2.5, v.color2, 0.7, -0.06);
    } else if (slotBeats >= 1.4) {
      push(0.5, v.fifth, slotBeats - 0.5, -0.04);
      push(1.0, v.color2, slotBeats - 1.0, -0.03);
    }
    return out;
  }

  if (style === 'arpeggio') {
    // Sweeping cinematic 8th-note wide harp arpeggio
    const seq = [v.bass, v.fifth, v.color1, v.color2, v.top, v.color2, v.color1, v.fifth];
    const stepB = 0.5;
    const count = Math.max(1, Math.round(slotBeats / stepB));
    for (let i = 0; i < count; i++) {
      const m = seq[i % seq.length];
      const delta = i === 0 ? 0.06 : i % 2 === 0 ? -0.02 : -0.06;
      push(i * stepB, m, Math.max(1.2, slotBeats - i * stepB), delta);
    }
    return out;
  }

  if (style === 'pop') {
    // Warm modern rhythmic piano pulse: beat 1 bass + beat 2/4 soft chord cushion
    push(0, v.bass, slotBeats, 0.06);
    if (slotBeats >= 3.5) {
      push(0.5, v.fifth, 1.5, -0.05);
      push(1.0, v.color1, 1.2, -0.02);
      push(1.0, v.color2, 1.2, -0.04);
      push(2.0, v.bass, 2.0, 0.01);
      push(2.5, v.fifth, 1.5, -0.05);
      push(3.0, v.color1, 1.1, -0.03);
      push(3.0, v.color2, 1.1, -0.05);
    } else if (slotBeats >= 1.8) {
      push(0.5, v.fifth, 1.4, -0.05);
      push(1.0, v.color1, 1.1, -0.03);
      push(1.0, v.color2, 1.1, -0.05);
    }
    return out;
  }

  if (style === 'musicbox') {
    // Delicate upper-register crystalline music-box accompaniment
    const hiBass = v.bass < 48 ? v.bass + 12 : v.bass;
    const hiFifth = v.fifth < 52 ? v.fifth + 12 : v.fifth;
    push(0, hiBass, slotBeats, -0.04);
    if (slotBeats >= 2.0) {
      push(1.0, hiFifth, slotBeats - 1.0, -0.08);
      push(2.0, v.color2, Math.max(1.0, slotBeats - 2.0), -0.09);
    } else if (slotBeats >= 1.2) {
      push(0.5, hiFifth, slotBeats - 0.5, -0.08);
    }
    return out;
  }

  // Default: 'ballad' (4/4 lyrical pop-piano broken chord with warm breathing pocket)
  push(0, v.bass, slotBeats, isFirstSlotOfBar ? 0.06 : 0.03);
  if (slotBeats >= 3.5) {
    push(0.5, v.fifth, 3.2, -0.05);
    push(1.0, v.color1, 2.8, -0.03);
    push(1.5, v.color2, 2.3, -0.05);
    push(2.0, v.top, 1.9, -0.02);
    push(2.5, v.color1, 1.4, -0.06);
    push(3.0, v.color2, 1.0, -0.04);
    push(3.5, v.fifth, 0.6, -0.07);
  } else if (slotBeats >= 1.8) {
    push(0.5, v.fifth, 1.5, -0.05);
    push(1.0, v.color1, 1.1, -0.03);
    push(1.5, v.color2, 0.7, -0.06);
  } else if (slotBeats >= 0.9) {
    push(0.5, v.fifth, 0.6, -0.06);
  }
  return out;
}

/**
 * Compile a compact `kurocat-piano-v2` (chord + melody) score into a full 88-key
 * expressive 2-hand Concert Grand `ClassicalPiece` with automatic audit metrics!
 */
export function compileChordMelodyScoreV2(input: KcScoreV2Json): CompiledV2Result {
  const isZhLoc = resolvePianoLocale().startsWith('zh');
  if (!input || !Array.isArray(input.bars) || input.bars.length === 0) {
    throw new Error(
      isZhLoc
        ? 'kurocat-piano-v2 曲谱至少需要 1 个有效小节（bars 数组为空）。'
        : 'kurocat-piano-v2 score requires at least 1 valid bar ("bars" is empty).',
    );
  }
  if (input.bars.length > 320) {
    throw new Error(
      isZhLoc
        ? '小节数量超出上限（最多 320 小节）。'
        : 'Too many bars (maximum 320 bars).',
    );
  }

  const title = (typeof input.title === 'string' && input.title.trim()) || pt('defaultAiPieceTitle');
  const composer = (typeof input.composer === 'string' && input.composer.trim()) || pt('defaultArrangerComposer');
  const bpm = Math.max(40, Math.min(220, Number(input.bpm) || 96));
  const timeSig: '3/4' | '4/4' | '3/8' =
    input.timeSig === '3/4' || input.timeSig === '3/8' ? input.timeSig : '4/4';
  const beatsPerBar = timeSig === '3/4' ? 3 : timeSig === '3/8' ? 1.5 : 4;
  const defaultStyle: PianoAccompanimentStyle =
    input.style ?? (timeSig === '3/4' ? 'waltz' : 'ballad');

  const baseBeatSec = 60 / bpm;
  const rawNotes: RawTimedNote[] = [];
  const pedalCuts: number[] = [0];
  const warnings: string[] = [];

  let cursorSec = 0;
  let lastValidChord: ParsedChord = parseChordSymbol('C');

  for (let bi = 0; bi < input.bars.length; bi++) {
    const bar = input.bars[bi];
    const barStyle: PianoAccompanimentStyle = bar.style ?? defaultStyle;
    const dyn = resolveDynVel(bar.dyn);
    const rit = Math.max(0.75, Math.min(1.65, Number(bar.rit) || 1.0));
    const beatSec = baseBeatSec * rit;
    const barStartSec = cursorSec;
    const barDurSec = beatsPerBar * beatSec;

    // Gentle musical phrase breath across every 4-bar arc
    const phraseLift = Math.sin(((bi % 4) / 3) * Math.PI) * 0.04;

    // Resolve chord slots (1 chord across bar, or split chords e.g. ["Ebm7", "Ab7"])
    const rawChordList =
      Array.isArray(bar.chords) && bar.chords.length > 0
        ? bar.chords
        : [bar.chord ?? (bi === 0 ? 'C' : lastValidChord.symbol)];
    const parsedSlots = rawChordList.map((c) => {
      const p = parseChordSymbol(c);
      if (!p.isRest) lastValidChord = p;
      return p;
    });
    const slotBeats = beatsPerBar / parsedSlots.length;

    // 1) Generate Left-Hand concert accompaniment per chord slot
    for (let si = 0; si < parsedSlots.length; si++) {
      const slotStartSec = barStartSec + si * slotBeats * beatSec;
      if (bi > 0 || si > 0) pedalCuts.push(slotStartSec);
      const lhNotes = generateLeftHandSlot(
        parsedSlots[si],
        barStyle,
        slotStartSec,
        slotBeats,
        beatSec,
        dyn.lh + phraseLift * 0.5,
        si === 0,
      );
      rawNotes.push(...lhNotes);
    }

    // 2) Render Right-Hand melody events across this bar
    let melBeat = 0;
    const melList = Array.isArray(bar.mel) ? bar.mel : [];
    for (let mi = 0; mi < melList.length; mi++) {
      const item = melList[mi];
      let rawPitch: string | number | ReadonlyArray<string | number> | null | undefined;
      let durBeats = 1;
      let customVel: number | undefined;
      let evBliss = false;

      if (Array.isArray(item)) {
        rawPitch = item[0];
        durBeats = Number(item[1]) || 1;
        customVel = typeof item[2] === 'number' ? item[2] : undefined;
      } else if (item && typeof item === 'object') {
        const obj = item as {
          p?: string | number | ReadonlyArray<string | number> | null;
          n?: string | number | ReadonlyArray<string | number> | null;
          beats?: number;
          t?: number;
          v?: number;
          bliss?: boolean;
        };
        rawPitch = obj.p !== undefined ? obj.p : obj.n;
        durBeats = Number(obj.beats ?? obj.t) || 1;
        customVel = typeof obj.v === 'number' ? obj.v : undefined;
        evBliss = Boolean(obj.bliss);
      }

      durBeats = Math.max(0.125, Math.min(beatsPerBar * 2, durBeats));
      const st = barStartSec + melBeat * beatSec;
      const durSec = Math.max(0.12, durBeats * beatSec * 0.96);

      const pitchTokens = Array.isArray(rawPitch) ? rawPitch : [rawPitch];
      const midis = pitchTokens
        .map((tk) => parsePitchOrRest(tk))
        .filter((m): m is number => m !== null)
        .sort((a, b) => a - b);

      if (midis.length > 0) {
        const topMidi = midis[midis.length - 1];
        const beatAccent = melBeat < 0.05 ? 0.04 : Math.abs(melBeat - Math.round(melBeat)) > 0.1 ? -0.03 : 0;
        const highLift = topMidi >= 79 ? 0.03 : 0;
        const baseRhVel = customVel ?? dyn.rh + phraseLift + beatAccent + highLift;

        for (const m of midis) {
          const vel = m === topMidi ? baseRhVel : baseRhVel - 0.10;
          rawNotes.push({
            st,
            et: st + durSec,
            midi: m,
            hand: 1,
            vel: Math.max(0.32, Math.min(0.93, vel)),
            bliss: evBliss || (bar.bliss && mi === melList.length - 1),
          });
        }

        // Subtle warm inner RH chord cushion on strong bar downbeat (keeps solo piano lush without muddying runs)
        if (
          melBeat < 0.05 &&
          midis.length === 1 &&
          durBeats >= 0.95 &&
          barStyle !== 'musicbox' &&
          !parsedSlots[0].isRest
        ) {
          const voicing = buildLeftHandVoicing(parsedSlots[0]);
          const cushion = voicing.rhCushions.filter((c) => c <= topMidi - 3 && c >= topMidi - 11).pop();
          if (cushion !== undefined) {
            rawNotes.push({
              st,
              et: st + Math.min(barDurSec * 0.85, durSec + beatSec),
              midi: cushion,
              hand: 1,
              vel: Math.max(0.30, baseRhVel - 0.17),
            });
          }
        }
      }

      melBeat += durBeats;
    }

    if (melBeat > beatsPerBar + 0.35) {
      warnings.push(`第 ${bi + 1} 小节旋律总拍数 (${melBeat.toFixed(2)}) 略超 ${timeSig} (${beatsPerBar} 拍)，已自动向后顺延。`);
      cursorSec += melBeat * beatSec;
    } else {
      cursorSec += barDurSec;
    }
  }

  // Optional poetic rolled tonic finale chord so the ending rings naturally on the Concert Grand
  const autoFinale = input.autoFinale !== false;
  if (autoFinale && !lastValidChord.isRest && rawNotes.length > 0) {
    const v = buildLeftHandVoicing(lastValidChord);
    const finStart = cursorSec;
    pedalCuts.push(finStart);
    const rootHi = clampMidiToGrandPiano(72 + lastValidChord.rootPc);
    const roll: Array<[number, 0 | 1, number]> = [
      [v.bass, 0, 0.48],
      [v.fifth, 0, 0.44],
      [v.color1, 0, 0.42],
      [v.color2, 0, 0.43],
      [rootHi - 12, 1, 0.50],
      [rootHi, 1, 0.64],
    ];
    for (let ri = 0; ri < roll.length; ri++) {
      const [m, h, vel] = roll[ri];
      rawNotes.push({
        st: finStart + ri * 0.08,
        et: finStart + 3.6,
        midi: m,
        hand: h,
        vel,
        bliss: ri === roll.length - 1,
      });
    }
  }

  if (rawNotes.length === 0) {
    throw new Error(
      isZhLoc
        ? '未解析出任何有效音符，请检查 bars 中的 chord 或 mel 字段。'
        : 'No valid notes parsed; check "chord" and "mel" fields in "bars".',
    );
  }

  // Apply harmony-aware virtual sustain pedal + clean same-pitch restrike cutoffs
  rawNotes.sort((a, b) => a.st - b.st || a.midi - b.midi);
  const t0 = rawNotes[0].st;
  for (const n of rawNotes) {
    n.st -= t0;
    n.et -= t0;
  }
  const cuts = Array.from(new Set(pedalCuts.map((c) => Math.max(0, c - t0)))).sort((a, b) => a - b);
  const totalEnd = rawNotes.reduce((mx, n) => Math.max(mx, n.et), 0);
  cuts.push(totalEnd + 0.4);

  const byPitch = new Map<number, number[]>();
  for (const n of rawNotes) {
    const arr = byPitch.get(n.midi) ?? [];
    arr.push(n.st);
    byPitch.set(n.midi, arr);
  }
  for (const arr of byPitch.values()) arr.sort((a, b) => a - b);

  const upperBound = (arr: number[], x: number): number => {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] <= x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  for (const n of rawNotes) {
    const ci = upperBound(cuts, n.st + 0.04);
    const nextCut = ci < cuts.length ? cuts[ci] : totalEnd;
    if (n.hand === 0) {
      n.et = Math.max(n.et, Math.min(nextCut - 0.03, n.st + 2.4));
    } else if (n.et - n.st >= 0.40) {
      n.et = Math.max(n.et, Math.min(nextCut - 0.03, n.st + 1.9));
    }
    const ps = byPitch.get(n.midi)!;
    const pi = upperBound(ps, n.st + 0.015);
    if (pi < ps.length) {
      n.et = Math.min(n.et, Math.max(n.st + 0.10, ps[pi] - 0.02));
    }
    n.et = Math.max(n.st + 0.12, Math.min(n.st + 4.1, n.et));
  }

  // Bucket into simultaneous playback steps (24ms window) + enforce zero hand crossings!
  const buckets: Array<{ st: number; items: RawTimedNote[] }> = [];
  for (const n of rawNotes) {
    const prev = buckets[buckets.length - 1];
    if (prev && Math.abs(n.st - prev.st) <= 0.024) {
      prev.items.push(n);
    } else {
      buckets.push({ st: n.st, items: [n] });
    }
  }

  const steps: ScoreStep[] = [];
  let rollingHarmony = [64, 67, 72, 76];
  let totalNotes = 0;
  let minMidi = 108;
  let maxMidi = 21;
  let handCrossings = 0;

  for (let i = 0; i < buckets.length; i++) {
    const cur = buckets[i];
    const stepSec =
      i + 1 < buckets.length
        ? Math.max(0.045, Math.min(3.6, buckets[i + 1].st - cur.st))
        : 3.4;

    // Deduplicate same pitch within step (keep louder / RH)
    const byMidi = new Map<number, RawTimedNote>();
    for (const it of cur.items) {
      const ex = byMidi.get(it.midi);
      if (!ex || it.vel > ex.vel) byMidi.set(it.midi, it);
    }
    let chosen = Array.from(byMidi.values());
    if (chosen.length > 8) {
      chosen.sort((a, b) => (b.vel + (b.hand ? 0.25 : 0)) - (a.vel + (a.hand ? 0.25 : 0)));
      chosen = chosen.slice(0, 8);
    }
    chosen.sort((a, b) => a.midi - b.midi);

    // Strictly guarantee max(LH) <= min(RH) (zero crossed cat arms!)
    const rhMidis = chosen.filter((x) => x.hand === 1).map((x) => x.midi);
    const minRh = rhMidis.length > 0 ? Math.min(...rhMidis) : 127;
    const notes: ScoreNote[] = chosen.map((x) => {
      let hand: 'L' | 'R' = x.hand === 0 ? 'L' : 'R';
      if (hand === 'L' && x.midi > minRh) {
        hand = 'R';
      }
      minMidi = Math.min(minMidi, x.midi);
      maxMidi = Math.max(maxMidi, x.midi);
      return {
        midi: x.midi,
        hand,
        vel: Math.max(0.28, Math.min(0.94, x.vel)),
        durSec: Math.max(0.12, Math.min(4.1, x.et - x.st)),
      };
    });

    const lhCheck = notes.filter((n) => n.hand === 'L').map((n) => n.midi);
    const rhCheck = notes.filter((n) => n.hand === 'R').map((n) => n.midi);
    if (lhCheck.length && rhCheck.length && Math.max(...lhCheck) > Math.min(...rhCheck)) {
      handCrossings += 1;
    }

    totalNotes += notes.length;

    const pcs = Array.from(new Set(notes.map((n) => ((n.midi % 12) + 12) % 12)));
    const pool: number[] = [];
    for (const pc of pcs) {
      let m = 60 + pc;
      if (m < 64) m += 12;
      if (m > 76) m -= 12;
      pool.push(clampMidiToKeyboard(m));
    }
    if (pool.length === 1) {
      pool.push(clampMidiToKeyboard(pool[0] + 7));
      pool.push(clampMidiToKeyboard(pool[0] + 12));
    }
    const harmonyMidis = pool.length ? Array.from(new Set(pool)).slice(0, 5) : rollingHarmony;
    rollingHarmony = harmonyMidis;

    const maxDur = notes.reduce((mx, n) => Math.max(mx, n.durSec ?? 0), 0);
    const anyBliss = cur.items.some((x) => x.bliss);
    steps.push({
      notes,
      beats: stepSec / baseBeatSec,
      stepSec,
      harmonyMidis,
      phraseEnd: anyBliss || stepSec >= 0.82 || maxDur >= 2.0,
    });
  }

  const durationSec = steps.reduce((acc, s) => acc + (s.stepSec ?? 0.4), 0);
  const piece: ClassicalPiece = {
    id: 'fur-elise',
    title,
    composer,
    tempoBpm: bpm,
    timeSig,
    keySignature: (typeof input.keySignature === 'string' && input.keySignature.trim()) || 'Custom',
    steps,
  };

  return {
    piece,
    audit: {
      format: KCSCORE_V2_FORMAT,
      barCount: input.bars.length,
      stepCount: steps.length,
      noteCount: totalNotes,
      durationSec: Math.round(durationSec * 10) / 10,
      pitchRange: [minMidi, maxMidi],
      handCrossings,
      warnings,
    },
  };
}
