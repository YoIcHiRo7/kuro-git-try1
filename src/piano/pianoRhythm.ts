import type { ClassicalPianoPerformance, ClassicalPiece, ScoreNote } from './pianoAudio';
import { pt } from './pianoUiI18n';

// =============================================================================
// KuroCat Piano — Starlight Rhythm Engine (4K · 2K Staff Scroll · 6K Highway)
// 100% Standalone — auto-charts all built-in pieces & imported MIDI/JSON!
// Modes:
//  - 4K / 6K 星河瀑布 (Default 4K · Deemo style):
//      3D-perspective vertical highway with dual-color left/right hand lanes
//      (Ice-Blue L: D/F vs Champagne-Gold R: J/K).
//  - 2K 蓝金卷轴 (Muse Dash / Taiko style):
//      Horizontal 5-line glowing musical staff docked below the unobstructed 3D
//      grand piano! Constant-speed right-to-left reading, pure 2-color reflex.
// Shared features:
//  - 4 Curated Difficulties: 🌸 轻松 (default) / 🎵 1拍2音 / 🎹 标准 / 🔥 大师
//  - Zero-delay Sync-Beat Cat Assist (🛡️ 护航): music stays 100% locked on beat
//    even on wrong/missed keys with zero double-strikes!
// =============================================================================

export type RhythmLaneCount = 2 | 4 | 6;
export type RhythmKeymap = 'dfjk' | 'qwer' | 'wasd';
export type RhythmDifficulty = 'easy' | 'halfbeat' | 'normal' | 'master';
export type RhythmClipMode = 'highlight' | 'full';
export type RhythmJudgeKind = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS';

export interface RhythmCoopOptions {
  enabled: boolean;
  role: 'host' | 'guest';
  partnerNick: string;
  demoAutoPartner?: boolean;
  onLocalLaneHit?: (
    lane: number,
    judge: RhythmJudgeKind,
    noteId: number,
    acc: number,
    combo: number,
  ) => void;
  onLocalLaneMiss?: (lane: number, noteId: number, acc: number) => void;
  onCoopHoldEnd?: (
    lane: number,
    noteId: number,
    completed: boolean,
    acc: number,
    combo: number,
  ) => void;
  onPartnerNoteVisual?: (lane: number, midi: number, holdMs?: number) => void;
  onPartnerHoldRelease?: (lane: number) => void;
}
export type PianoRhythmCoopOptions = RhythmCoopOptions;
export type RhythmGrade = 'S+' | 'S' | 'A' | 'B' | 'C';

export interface RhythmNote {
  id: number;
  stepIndex: number;
  timeSec: number;
  lane: number;
  /** 0 or 1 sub-key visual hint inside 2K blue/gold orbs (e.g. D/F or J/K, Q/W or E/R) */
  subKeySlot: 0 | 1;
  pitchNorm: number; // 0..1 normalized melodic height for 2K horizontal staff vertical contour
  holdSec: number;
  isChord: boolean;
  chordGroupId: number; // >0 links simultaneous double-chord notes
  audioNotes: ScoreNote[];
  audioFired: boolean;
  /**
   * 🛡️ 护航 beat-locked keysound: set when the player judged this note EARLY, so the update loop
   * fires its audio exactly on `timeSec` (same clock as backing events) with the player's velocity.
   */
  hitVelScale?: number;
  state: 'pending' | 'holding' | 'done' | 'missed';
  holdPulseAt: number;
  holdHeldSec: number;
}

export interface RhythmBackingEvent {
  stepIndex: number;
  timeSec: number;
  notes: ScoreNote[];
  played: boolean;
}

export interface RhythmBeatLine {
  timeSec: number;
  isMeasure: boolean;
}

export interface RhythmChart {
  pieceTitle: string;
  composer: string;
  laneCount: RhythmLaneCount;
  difficulty: RhythmDifficulty;
  clipMode: RhythmClipMode;
  isClipped: boolean;
  fullDurationSec: number;
  notes: RhythmNote[];
  backingEvents: RhythmBackingEvent[];
  beatLines: RhythmBeatLine[];
  durationSec: number;
  stepTimes: number[];
}

export interface PianoRhythmSnapshot {
  active: boolean;
  paused: boolean;
  finished: boolean;
  laneCount: RhythmLaneCount;
  keymap: RhythmKeymap;
  difficulty: RhythmDifficulty;
  clipMode: RhythmClipMode;
  isClipped: boolean;
  fullDurationSec: number;
  speedMult: number;
  /** Whether Sync-Beat Cat Assist (🛡️ 护航) is active. */
  catAssist: boolean;
  /** Alias of `catAssist` for Result Card / Poster & host controller convenience. */
  assistOn: boolean;
  score: number;
  combo: number;
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  totalNotes: number;
  judgedNotes: number;
  /** Accuracy percentage in the range [0, 100] (e.g. 96.8 means 96.8%). */
  accuracy: number;
  grade: RhythmGrade;
  /** True when all judged notes were hit with zero misses (and full chart cleared on finish). */
  fullCombo: boolean;
  progress: number;
  songTime: number;
  durationSec: number;
  pieceTitle: string;
  composer: string;
}

export type RhythmSnapshot = PianoRhythmSnapshot;

export interface PianoRhythmOptions {
  onSnapshot?: (snap: PianoRhythmSnapshot) => void;
  onUpdate?: (snap: PianoRhythmSnapshot) => void;
  onFinish?: (snap: PianoRhythmSnapshot) => void;
  /**
   * Fired when a started run is abandoned before the end (switch song / restart / leave Rhythm /
   * close piano) after at least `ABANDON_MIN_JUDGED` judged notes, so partial runs can be recorded.
   */
  onAbandon?: (snap: PianoRhythmSnapshot) => void;
  /** Optional callback fired when user left-drags on empty cat/background area above the rhythm lanes. */
  onBackgroundDragRequested?: () => void;
  /** Optional top clearance in CSS px (e.g. docked desktop toolbar + quick bar height). */
  topInset?: number;
  laneCount?: RhythmLaneCount;
  difficulty?: RhythmDifficulty;
  keymap?: RhythmKeymap;
  clipMode?: RhythmClipMode;
}

interface HitSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
}

interface HitRing {
  lane: number;
  age: number;
  life: number;
  color: string;
}

const LANE_KEY_CODES_4K_DFJK = ['KeyD', 'KeyF', 'KeyJ', 'KeyK'] as const;
const LANE_KEY_LABELS_4K_DFJK = ['D', 'F', 'J', 'K'] as const;
const LANE_KEY_CODES_4K_QWER = ['KeyQ', 'KeyW', 'KeyE', 'KeyR'] as const;
const LANE_KEY_LABELS_4K_QWER = ['Q', 'W', 'E', 'R'] as const;
const LANE_KEY_LABELS_4K_WASD = ['← A', '↓ S', '↑ W', '→ D'] as const;
const LANE_KEY_CODES_6K = ['KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL'] as const;
const LANE_KEY_LABELS_6K = ['S', 'D', 'F', 'J', 'K', 'L'] as const;

const LEAD_IN_SEC = 1.65;
/** Minimum judged notes before an unfinished run is worth recording in 「历史战绩」. */
const ABANDON_MIN_JUDGED = 8;

export function getLaneKeyLabels(lanes: RhythmLaneCount, keymap: RhythmKeymap = 'dfjk'): readonly string[] {
  if (lanes === 6) return LANE_KEY_LABELS_6K;
  if (lanes === 2) {
    if (keymap === 'qwer') return ['Q/W', 'E/R'] as const;
    if (keymap === 'wasd') return ['A/S ←↓', 'W/D ↑→'] as const;
    return ['D/F', 'J/K'] as const;
  }
  if (keymap === 'qwer') return LANE_KEY_LABELS_4K_QWER;
  if (keymap === 'wasd') return LANE_KEY_LABELS_4K_WASD;
  return LANE_KEY_LABELS_4K_DFJK;
}

export function get2KOrbKeys(keymap: RhythmKeymap): { left: readonly [string, string]; right: readonly [string, string] } {
  if (keymap === 'qwer') return { left: ['Q', 'W'] as const, right: ['E', 'R'] as const };
  if (keymap === 'wasd') return { left: ['←', '↓'] as const, right: ['↑', '→'] as const };
  return { left: ['D', 'F'] as const, right: ['J', 'K'] as const };
}

export function getKeymapLabel(keymap: RhythmKeymap, locale?: string): string {
  if (keymap === 'qwer') return pt('kmQwer', locale);
  if (keymap === 'wasd') return pt('kmWasd', locale);
  return pt('kmDfjk', locale);
}

export function getModeShortLabel(lanes: RhythmLaneCount, locale?: string): string {
  if (lanes === 2) return pt('lane2kLabel', locale);
  return pt('laneFallLabel', locale, { lanes });
}

export function getDifficultyLabel(diff: RhythmDifficulty, locale?: string): string {
  if (diff === 'easy') return pt('diffEasy', locale);
  if (diff === 'halfbeat') return pt('diffHalfbeat', locale);
  if (diff === 'normal') return pt('diffNormal', locale);
  return pt('diffMaster', locale);
}

function getJudgeWindows(diff: RhythmDifficulty): {
  perfect: number;
  great: number;
  earlyGood: number;
  lateGood: number;
  good: number;
} {
  if (diff === 'easy' || diff === 'halfbeat') {
    return { perfect: 0.090, great: 0.145, earlyGood: 0.165, lateGood: 0.205, good: 0.205 };
  }
  if (diff === 'normal') {
    return { perfect: 0.078, great: 0.130, earlyGood: 0.150, lateGood: 0.180, good: 0.180 };
  }
  return { perfect: 0.062, great: 0.105, earlyGood: 0.125, lateGood: 0.150, good: 0.150 };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function keyCodeToLane(code: string, lanes: RhythmLaneCount, keymap: RhythmKeymap): number {
  if (lanes === 2) {
    if (keymap === 'qwer') {
      if (code === 'KeyQ' || code === 'KeyW') return 0;
      if (code === 'KeyE' || code === 'KeyR') return 1;
      return -1;
    }
    if (keymap === 'wasd') {
      if (code === 'KeyA' || code === 'KeyS' || code === 'ArrowLeft' || code === 'ArrowDown') return 0;
      if (code === 'KeyW' || code === 'KeyD' || code === 'ArrowUp' || code === 'ArrowRight') return 1;
      return -1;
    }
    if (code === 'KeyD' || code === 'KeyF') return 0;
    if (code === 'KeyJ' || code === 'KeyK') return 1;
    return -1;
  }
  if (lanes === 4 && keymap === 'wasd') {
    // Classic DDR / StepMania / FNF 4-direction layout: Left (A/←), Down (S/↓), Up (W/↑), Right (D/→)
    if (code === 'KeyA' || code === 'ArrowLeft') return 0;
    if (code === 'KeyS' || code === 'ArrowDown') return 1;
    if (code === 'KeyW' || code === 'ArrowUp') return 2;
    if (code === 'KeyD' || code === 'ArrowRight') return 3;
    return -1;
  }
  const codes: readonly string[] =
    lanes === 6 ? LANE_KEY_CODES_6K : keymap === 'qwer' ? LANE_KEY_CODES_4K_QWER : LANE_KEY_CODES_4K_DFJK;
  return codes.indexOf(code);
}

/**
 * Automatically compiles ANY KuroCat concert piano piece into a joyful,
 * musical, ear-matched 2K (Muse Dash / Taiko horizontal staff) or 4K / 6K chart!
 */
export function buildRhythmChart(
  piece: ClassicalPiece,
  laneCount: RhythmLaneCount = 4,
  difficulty: RhythmDifficulty = 'easy',
  clipMode: RhythmClipMode = 'highlight',
): RhythmChart {
  const allSteps = piece.steps;
  const bpm = Math.max(40, piece.tempoBpm || 100);
  const secPerBeat = 60 / bpm;
  const beatsPerMeasure = piece.timeSig === '3/4' ? 3 : piece.timeSig === '3/8' ? 3 : 4;
  const barSec = beatsPerMeasure * secPerBeat;

  // 1) Compute exact cumulative timestamps & note ring-out envelopes for the full piece
  const onset: number[] = new Array<number>(allSteps.length);
  const stepDt: number[] = new Array<number>(allSteps.length);
  const maxDur: number[] = new Array<number>(allSteps.length);
  const ringEnd: number[] = new Array<number>(allSteps.length);
  let fullCursor = 0;
  let allFinalRingEnd = 0;
  let fullHasAnyRh = false;
  for (let i = 0; i < allSteps.length; i++) {
    const s = allSteps[i];
    const dt =
      typeof s.stepSec === 'number' && s.stepSec > 0
        ? Math.max(0.005, s.stepSec)
        : Math.max(0.05, s.beats * secPerBeat);
    let md = 0.18;
    for (const n of s.notes) {
      if (n.hand === 'R') fullHasAnyRh = true;
      const nd =
        typeof n.durSec === 'number' && n.durSec > 0
          ? n.durSec
          : Math.max(0.12, (n.durBeats ?? (s.beats > 0 ? s.beats : 0.5)) * secPerBeat);
      if (nd > md) md = nd;
    }
    onset[i] = fullCursor;
    stepDt[i] = dt;
    maxDur[i] = md;
    const re = fullCursor + md;
    ringEnd[i] = re;
    if (re > allFinalRingEnd) allFinalRingEnd = re;
    fullCursor += dt;
  }

  const lastFullOnset = allSteps.length > 0 ? onset[allSteps.length - 1] : 0;
  const fullDurationSec =
    allSteps.length === 0
      ? 2.0
      : Math.max(2.0, fullCursor + 1.2, Math.min(lastFullOnset + 4.0, allFinalRingEnd + 0.5));

  // 1b) Smart Musical Phrase & Measure-Aligned Highlight Slicer (default ~60-72s, never mid-note or mid-measure!)
  let activeSteps = allSteps;
  let stepTimes = onset;
  let isClipped = false;
  let durationSec = fullDurationSec;

  if (clipMode === 'highlight' && fullDurationSec > 84 && allSteps.length > 24) {
    const stepsPerSec = allSteps.length / Math.max(1, fullCursor);
    const isFast = bpm >= 116 || stepsPerSec >= 3.6;
    const targetSec = isFast ? 62 : 67;
    const minSec = isFast ? 52 : 56;
    const maxSec = isFast ? 74 : 78;
    const minMeasureFinishDt = Math.min(0.24, barSec * 0.10);

    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let i = 0; i < allSteps.length; i++) {
      if (onset[i] < minSec || onset[i] > maxSec) continue;
      const s = allSteps[i];
      if (!s.notes.length) continue;

      const dt = stepDt[i];
      const nextDt = i + 1 < allSteps.length ? stepDt[i + 1] : 1.0;
      const nextOnset = i + 1 < allSteps.length ? onset[i + 1] : onset[i] + dt;

      const barPhaseNext = (nextOnset % barSec) / barSec;
      const distToBarEnd = Math.min(barPhaseNext, 1 - barPhaseNext);
      const barPhaseCur = (onset[i] % barSec) / barSec;
      const distToDownbeatCur = Math.min(barPhaseCur, 1 - barPhaseCur);

      const hasTemporalBreak = dt >= Math.max(0.68, barSec * 0.42);
      const inRolledChord = dt < 0.11;
      const inRapidRun = dt < 0.24 && nextDt < 0.24;
      const isShortPickup = !inRolledChord && !inRapidRun && dt < 0.24;
      const isPhraseEnd =
        hasTemporalBreak ||
        (Boolean(s.phraseEnd) && !inRolledChord && (dt >= 0.24 || (maxDur[i] >= 1.5 && s.notes.length >= 2)));

      // Overhanging sustained-note check (scan last ~16 steps j < i to avoid mid-tie cuts)
      const cutRef = Math.max(ringEnd[i], nextOnset);
      let hasOverhang = false;
      const scanStart = Math.max(0, i - 16);
      for (let j = scanStart; j < i; j++) {
        if (ringEnd[j] > cutRef + 0.35 || ringEnd[j] > ringEnd[i] + 0.5) {
          hasOverhang = true;
          break;
        }
      }

      const hasL = s.notes.some((n) => n.hand === 'L');
      const hasR = s.notes.some((n) => n.hand === 'R');

      let score = 0;
      if (hasTemporalBreak) {
        score += 155;
      } else if (isPhraseEnd) {
        score += 125;
      }

      // Mutually exclusive bar completion vs downbeat cadence (prevents double-dipping on short upbeats!)
      const completesMeasure =
        !inRolledChord &&
        distToBarEnd <= 0.085 &&
        distToBarEnd <= distToDownbeatCur &&
        dt >= minMeasureFinishDt;
      const resolvesOnDownbeat =
        !completesMeasure &&
        !inRolledChord &&
        distToDownbeatCur <= 0.08 &&
        distToDownbeatCur < distToBarEnd &&
        (maxDur[i] >= 0.85 || dt >= barSec * 0.38);

      if (completesMeasure) {
        score += 100;
      } else if (resolvesOnDownbeat) {
        score += 85;
      }

      if (maxDur[i] >= 0.9 || s.notes.length >= 2) {
        score += 42;
      }
      if (hasL && hasR) {
        score += 20;
      } else if (fullHasAnyRh && !hasR && !hasTemporalBreak && s.notes.length === 1) {
        score -= 45;
      }

      if (inRolledChord) {
        score -= 260;
      } else if (inRapidRun) {
        // Continuous ostinato pieces (e.g. Canon / Cornfield Chase) still prefer big tonic downbeat chords
        score -= resolvesOnDownbeat && maxDur[i] >= 0.9 && s.notes.length >= 3 ? 85 : 180;
      } else if (isShortPickup) {
        score -= 90;
      }

      if (hasOverhang) {
        score -= 140;
      }

      score -= 2.2 * Math.abs(onset[i] - targetSec);

      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx < 0) {
      // Fallback: closest measure boundary near targetSec
      let bestFallbackScore = -Infinity;
      for (let i = 0; i < allSteps.length; i++) {
        if (!allSteps[i].notes.length) continue;
        const nextOnset = i + 1 < allSteps.length ? onset[i + 1] : onset[i] + stepDt[i];
        const bp = (nextOnset % barSec) / barSec;
        const distBar = Math.min(bp, 1 - bp);
        const sc = (distBar <= 0.1 ? 60 : 0) - 2.5 * Math.abs(onset[i] - targetSec);
        if (sc > bestFallbackScore) {
          bestFallbackScore = sc;
          bestIdx = i;
        }
      }
    }

    if (bestIdx >= 0 && bestIdx < allSteps.length - 1) {
      activeSteps = allSteps.slice(0, bestIdx + 1);
      stepTimes = onset.slice(0, bestIdx + 1);
      isClipped = true;

      // Guarantee full natural ring-out of every note in the final chord/measure before onFinish fires!
      let finalRingEnd = 0;
      for (let k = 0; k <= bestIdx; k++) {
        if (ringEnd[k] > finalRingEnd) finalRingEnd = ringEnd[k];
      }
      const lastStepOnset = onset[bestIdx];
      durationSec = Math.max(lastStepOnset + 1.5, Math.min(lastStepOnset + 4.0, finalRingEnd + 0.5));
    }
  }

  const steps = activeSteps;

  // 2) Analyze melody pitch percentiles (prefer RH pitches so low LH chords never crush melody spread!)
  const hasAnyRh = steps.some((s) => s.notes.some((n) => n.hand === 'R'));
  const melodicPitches: number[] = [];
  for (const s of steps) {
    if (!s.notes.length) continue;
    const pool = hasAnyRh ? s.notes.filter((n) => n.hand === 'R') : s.notes;
    if (!pool.length) continue;
    let topMidi = pool[0].midi;
    for (const n of pool) {
      if (n.midi > topMidi) topMidi = n.midi;
    }
    melodicPitches.push(topMidi);
  }
  melodicPitches.sort((a, b) => a - b);
  const pLow = melodicPitches.length ? melodicPitches[Math.floor(melodicPitches.length * 0.08)] : 56;
  const pMed = melodicPitches.length ? melodicPitches[Math.floor(melodicPitches.length * 0.50)] : 70;
  const pHighRaw = melodicPitches.length ? melodicPitches[Math.floor(melodicPitches.length * 0.92)] : 84;
  const pHigh = Math.max(pLow + 10, pHighRaw);

  const pitchToNorm = (midi: number): number => clamp((midi - pLow) / (pHigh - pLow), 0, 1);

  const pitchToLane = (midi: number): number => {
    if (laneCount === 2) {
      return midi >= pMed ? 1 : 0;
    }
    const norm = clamp((midi - pLow) / (pHigh - pLow), 0, 0.9999);
    return Math.min(laneCount - 1, Math.floor(norm * laneCount));
  };

  // Dedicated strict "1拍2音" (Steady 2 Notes Per Beat / Half-Beat Grid) chart builder:
  // Zero changes to existing easy / normal / master tiers!
  if (difficulty === 'halfbeat') {
    const halfBeat = secPerBeat * 0.5;
    const slotMap = new Map<number, Array<{ stepIdx: number; t: number; notes: ScoreNote[] }>>();
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (!s.notes.length) continue;
      const t = stepTimes[i];
      const slot = Math.round(t / halfBeat);
      const bucket = slotMap.get(slot);
      const entry = { stepIdx: i, t, notes: s.notes.slice().sort((a, b) => a.midi - b.midi) };
      if (bucket) bucket.push(entry);
      else slotMap.set(slot, [entry]);
    }

    const sortedSlots = Array.from(slotMap.keys()).sort((a, b) => a - b);
    const maxSlot = sortedSlots.length ? sortedSlots[sortedSlots.length - 1] : 0;
    const notes: RhythmNote[] = [];
    const backingEvents: RhythmBackingEvent[] = [];

    let nextId = 1;
    let lastMelMidi = -1;
    let lastLane = 0;
    let lastEmittedTime = -10;
    let lastSubSlot: [0 | 1, 0 | 1] = [0, 1];
    let lastHarmonicMidi = 60;
    let lastStepIdx = 0;

    for (let slot = 0; slot <= maxSlot; slot++) {
      const bucket = slotMap.get(slot);
      const gridTime = slot * halfBeat;

      if (bucket && bucket.length) {
        // Pick the step closest to the exact half-beat grid (preferring RH melody if tied)
        bucket.sort((a, b) => {
          const aHasR = a.notes.some((n) => n.hand === 'R') ? 0 : 1;
          const bHasR = b.notes.some((n) => n.hand === 'R') ? 0 : 1;
          const dDiff = Math.abs(a.t - gridTime) - Math.abs(b.t - gridTime);
          if (Math.abs(dDiff) > 0.03) return dDiff;
          return aHasR - bHasR;
        });
        const primary = bucket[0];
        // Enforce true steady half-beat spacing (>= 0.78 * halfBeat) so off-grid 16th ornaments never visually bunch up!
        if (primary.t - lastEmittedTime < halfBeat * 0.78) {
          for (const entry of bucket) {
            backingEvents.push({
              stepIndex: entry.stepIdx,
              timeSec: entry.t,
              notes: entry.notes,
              played: false,
            });
          }
          continue;
        }
        // Any extra 16th-note ornament steps inside the same half-beat slot play smoothly via cat backing!
        for (let b = 1; b < bucket.length; b++) {
          backingEvents.push({
            stepIndex: bucket[b].stepIdx,
            timeSec: bucket[b].t,
            notes: bucket[b].notes,
            played: false,
          });
        }

        const rh = primary.notes.filter((n) => n.hand === 'R');
        const mel = rh.length ? rh[rh.length - 1] : primary.notes[primary.notes.length - 1];
        const pNorm = pitchToNorm(mel.midi);
        lastHarmonicMidi = primary.notes[0].midi;
        lastStepIdx = primary.stepIdx;

        // Clean steady rhythmic lane choreography (zero double-chords, zero 16th jumps)
        let lane = pitchToLane(mel.midi);
        if (laneCount === 2) {
          if (lastMelMidi >= 0) {
            const pd = mel.midi - lastMelMidi;
            if (pd >= 3) lane = 1;
            else if (pd <= -3) lane = 0;
            else if (slot % 2 === 1 && lane === lastLane) {
              // On off-beat &, gently encourage crisp rhythmic flow
              lane = mel.midi >= pMed ? 1 : 0;
            }
          }
        } else if (lastMelMidi >= 0) {
          const pd = mel.midi - lastMelMidi;
          if (pd >= 2 && lane <= lastLane && lastLane < laneCount - 1) lane = lastLane + 1;
          else if (pd <= -2 && lane >= lastLane && lastLane > 0) lane = lastLane - 1;
          if (Math.abs(lane - lastLane) > 2) lane = lastLane + Math.sign(lane - lastLane) * 2;
        }

        let subSlot: 0 | 1 = 0;
        if (laneCount === 2) {
          const ci = lane === 0 ? 0 : 1;
          subSlot = lane === lastLane ? (lastSubSlot[ci] === 0 ? 1 : 0) : ci === 0 ? 1 : 0;
          lastSubSlot[ci] = subSlot;
        }

        notes.push({
          id: nextId++,
          stepIndex: primary.stepIdx,
          timeSec: primary.t,
          lane,
          subKeySlot: subSlot,
          pitchNorm: pNorm,
          holdSec: 0, // Pure crisp steady 2-taps-per-beat groove!
          isChord: false,
          chordGroupId: 0,
          audioNotes: primary.notes,
          audioFired: false,
          state: 'pending',
          holdPulseAt: 0,
          holdHeldSec: 0,
        });
        lastMelMidi = mel.midi;
        lastLane = lane;
        lastEmittedTime = primary.t;
      } else {
        // Empty half-beat slot: if we're inside an ACTIVE beat (prev slot had a note AND next real note is <= 2 half-beats away,
        // NOT a dramatic multi-beat pause/fermata!), insert a feather-soft in-key harmonic pulse so the player enjoys a true steady 1拍2音 groove!
        const prevOccupied = slotMap.has(slot - 1);
        const nextOccupiedSoon = slotMap.has(slot + 1) || slotMap.has(slot + 2);
        const nextBucket = slotMap.get(slot + 1);
        const nextTooClose = nextBucket ? nextBucket[0].t - gridTime < halfBeat * 0.72 : false;
        if (prevOccupied && nextOccupiedSoon && !nextTooClose && gridTime - lastEmittedTime >= halfBeat * 0.78 && lastMelMidi >= 0) {
          // Gentle in-key accompaniment echo (an octave below melody or harmonic bass + 12, soft vel 0.42)
          let echoMidi = lastHarmonicMidi;
          while (echoMidi < 48) echoMidi += 12;
          while (echoMidi > 67) echoMidi -= 12;
          const echoNote: ScoreNote = {
            midi: echoMidi,
            hand: 'L',
            vel: 0.42,
            durSec: Math.min(0.45, halfBeat * 1.15),
          };
          const pNorm = pitchToNorm(echoMidi);
          let lane = laneCount === 2 ? (lastLane === 1 ? 0 : 1) : clamp(lastLane + (lastLane >= laneCount - 1 ? -1 : 1), 0, laneCount - 1);
          let subSlot: 0 | 1 = 0;
          if (laneCount === 2) {
            const ci = lane === 0 ? 0 : 1;
            subSlot = lastSubSlot[ci] === 0 ? 1 : 0;
            lastSubSlot[ci] = subSlot;
          }
          notes.push({
            id: nextId++,
            stepIndex: lastStepIdx,
            timeSec: gridTime,
            lane,
            subKeySlot: subSlot,
            pitchNorm: pNorm,
            holdSec: 0,
            isChord: false,
            chordGroupId: 0,
            audioNotes: [echoNote],
            audioFired: false,
            state: 'pending',
            holdPulseAt: 0,
            holdHeldSec: 0,
          });
          lastLane = lane;
          lastEmittedTime = gridTime;
        }
      }
    }

    const beatStep = Math.max(0.35, Math.min(1.0, secPerBeat));
    const beatLines: RhythmBeatLine[] = [];
    for (let b = 0; b * beatStep <= durationSec; b++) {
      beatLines.push({ timeSec: b * beatStep, isMeasure: b % beatsPerMeasure === 0 });
    }

    return {
      pieceTitle: piece.title,
      composer: piece.composer || '',
      laneCount,
      difficulty,
      clipMode,
      isClipped,
      fullDurationSec,
      notes,
      backingEvents,
      beatLines,
      durationSec,
      stepTimes,
    };
  }

  // 3) Difficulty tuning parameters
  const minGlobalGap =
    difficulty === 'easy'
      ? 0.255
      : difficulty === 'normal'
        ? 0.155
        : laneCount === 6
          ? 0.082
          : 0.098;

  // In 2K, D/F alternate smoothly for Blue and J/K alternate for Gold, so same-color flow is effortless!
  const minSameLaneGap =
    laneCount === 2
      ? difficulty === 'easy'
        ? 0.255
        : difficulty === 'normal'
          ? 0.155
          : 0.098
      : difficulty === 'easy'
        ? 0.36
        : difficulty === 'normal'
          ? 0.22
          : laneCount === 6
            ? 0.12
            : 0.14;

  const allowChords = difficulty !== 'easy';
  const minChordGap = difficulty === 'normal' ? 2.10 : laneCount === 6 ? 0.38 : 0.50;
  const melodyFirst = hasAnyRh && difficulty !== 'master';

  const notes: RhythmNote[] = [];
  const backingEvents: RhythmBackingEvent[] = [];
  const lastLaneTime = new Array<number>(laneCount).fill(-10);
  let lastGlobalTime = -10;
  let lastChordTime = -10;
  let lastMelMidi = -1;
  let lastMelLane = Math.floor(laneCount / 2);
  let sameColorStreak = 0;
  const lastSubSlot: [0 | 1, 0 | 1] = [0, 1];
  let nextId = 1;
  let nextChordGroup = 1;

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s.notes.length) continue;
    const t = stepTimes[i];
    const nextStepDt = i + 1 < stepTimes.length ? stepTimes[i + 1] - t : 1.0;

    const sorted = s.notes.slice().sort((a, b) => a.midi - b.midi);
    const rhNotes = sorted.filter((n) => n.hand === 'R');
    const lhNotes = sorted.filter((n) => n.hand === 'L');
    const hasRight = rhNotes.length > 0;
    const hasLeft = lhNotes.length > 0;

    if (melodyFirst && !hasRight) {
      const longSoloGap = difficulty === 'normal' ? 0.85 : 1.45;
      if (t - lastGlobalTime < longSoloGap) {
        backingEvents.push({ stepIndex: i, timeSec: t, notes: sorted, played: false });
        continue;
      }
    }

    if (t - lastGlobalTime < minGlobalGap) {
      backingEvents.push({ stepIndex: i, timeSec: t, notes: sorted, played: false });
      continue;
    }

    const lowNote = sorted[0];
    const melodyNote = hasRight ? rhNotes[rhNotes.length - 1] : sorted[sorted.length - 1];
    const span = melodyNote.midi - lowNote.midi;
    const melVel = melodyNote.vel ?? 0.72;

    const wantChord =
      allowChords &&
      sorted.length >= 2 &&
      t - lastChordTime >= minChordGap &&
      ((difficulty === 'normal' && hasLeft && hasRight && span >= 12 && melVel >= 0.70 && nextStepDt >= 0.28) ||
        (difficulty === 'master' && ((hasLeft && hasRight && span >= 9) || span >= 14)));

    if (wantChord) {
      const half = laneCount / 2;
      let laneL = clamp(pitchToLane(lowNote.midi), 0, half - 1);
      let laneR = clamp(pitchToLane(melodyNote.midi), half, laneCount - 1);
      if (laneCount > 2) {
        if (t - lastLaneTime[laneL] < minSameLaneGap) {
          const alt = laneL === 0 ? 1 : laneL - 1;
          if (alt < half && t - lastLaneTime[alt] >= minSameLaneGap) laneL = alt;
        }
        if (t - lastLaneTime[laneR] < minSameLaneGap) {
          const alt = laneR === laneCount - 1 ? laneR - 1 : laneR + 1;
          if (alt >= half && t - lastLaneTime[alt] >= minSameLaneGap) laneR = alt;
        }
      }

      if (t - lastLaneTime[laneL] >= minSameLaneGap && t - lastLaneTime[laneR] >= minSameLaneGap) {
        const leftAudio: ScoreNote[] = [];
        const rightAudio: ScoreNote[] = [];
        for (const n of sorted) {
          if (n.hand === 'L' || (!hasLeft && n.midi <= (lowNote.midi + melodyNote.midi) * 0.5)) {
            leftAudio.push(n);
          } else {
            rightAudio.push(n);
          }
        }
        if (!leftAudio.length) leftAudio.push(sorted[0]);
        if (!rightAudio.length) rightAudio.push(sorted[sorted.length - 1]);

        const cg = nextChordGroup++;
        const leftDur = leftAudio.reduce((mx, n) => Math.max(mx, n.durSec ?? (n.durBeats ?? 0.5) * secPerBeat), 0);
        const rightDur = rightAudio.reduce((mx, n) => Math.max(mx, n.durSec ?? (n.durBeats ?? 0.5) * secPerBeat), 0);
        const chordRawDur = Math.min(leftDur, rightDur);

        notes.push({
          id: nextId++,
          stepIndex: i,
          timeSec: t,
          lane: laneL,
          subKeySlot: 1,
          pitchNorm: 0.5,
          holdSec: laneCount === 2 ? 0 : chordRawDur,
          isChord: true,
          chordGroupId: cg,
          audioNotes: leftAudio,
          audioFired: false,
          state: 'pending',
          holdPulseAt: 0,
          holdHeldSec: 0,
        });
        notes.push({
          id: nextId++,
          stepIndex: i,
          timeSec: t,
          lane: laneR,
          subKeySlot: 0,
          pitchNorm: 0.5,
          holdSec: laneCount === 2 ? 0 : chordRawDur,
          isChord: true,
          chordGroupId: cg,
          audioNotes: rightAudio,
          audioFired: false,
          state: 'pending',
          holdPulseAt: 0,
          holdHeldSec: 0,
        });

        lastLaneTime[laneL] = t;
        lastLaneTime[laneR] = t;
        lastGlobalTime = t;
        lastChordTime = t;
        lastMelMidi = melodyNote.midi;
        lastMelLane = laneR;
        sameColorStreak = 0;
        continue;
      }
    }

    // Single playable note carrying the FULL concert harmony of this step!
    const pNorm = pitchToNorm(melodyNote.midi);
    let lane = pitchToLane(melodyNote.midi);

    if (laneCount === 2) {
      // Musical 2-color Taiko / Muse Dash contour:
      //  - Rising jump (>= +3st) feels bright Gold (1); falling dip (<= -3st) feels deep Blue (0)
      //  - Break long >= 3 same-color runs naturally whenever pitch moves!
      if (lastMelMidi >= 0) {
        const pd = melodyNote.midi - lastMelMidi;
        if (pd >= 4) lane = 1;
        else if (pd <= -4) lane = 0;
        else if (pd === 0) lane = lastMelLane;
        else if (sameColorStreak >= 3 && Math.abs(pd) >= 2) {
          lane = lastMelLane === 0 ? 1 : 0;
        }
      }
      sameColorStreak = lane === lastMelLane ? sameColorStreak + 1 : 1;
    } else {
      if (lastMelMidi >= 0) {
        const pitchDiff = melodyNote.midi - lastMelMidi;
        if (pitchDiff === 0 && t - lastLaneTime[lastMelLane] >= minSameLaneGap) {
          lane = lastMelLane;
        } else if (pitchDiff >= 2 && lane <= lastMelLane && lastMelLane < laneCount - 1) {
          lane = Math.min(laneCount - 1, lastMelLane + 1);
        } else if (pitchDiff <= -2 && lane >= lastMelLane && lastMelLane > 0) {
          lane = Math.max(0, lastMelLane - 1);
        }
        if (difficulty !== 'master' && t - lastGlobalTime < 0.55 && Math.abs(lane - lastMelLane) > 2) {
          lane = lastMelLane + Math.sign(lane - lastMelLane) * 2;
        }
      }
    }

    if (t - lastLaneTime[lane] < minSameLaneGap) {
      let bestLane = -1;
      let bestDist = 99;
      for (let l = 0; l < laneCount; l++) {
        if (t - lastLaneTime[l] >= minSameLaneGap) {
          const dist = Math.abs(l - lane);
          if (dist < bestDist) {
            bestDist = dist;
            bestLane = l;
          }
        }
      }
      if (bestLane < 0) {
        backingEvents.push({ stepIndex: i, timeSec: t, notes: sorted, played: false });
        continue;
      }
      lane = bestLane;
    }

    const melDur = melodyNote.durSec ?? (melodyNote.durBeats ?? s.beats) * secPerBeat;
    // Choose stable, ergonomic D/F or J/K (or Q/W or E/R) sub-key badge inside 2K orbs:
    //  - Consecutive same-color orbs cleanly alternate (e.g. J -> K -> J, or F -> D -> F)!
    //  - Fresh color entries bias toward comfortable index/inner fingers (F or J / W or E) or follow pitch contour!
    let subSlot: 0 | 1 = 0;
    if (laneCount === 2) {
      const ci = lane === 0 ? 0 : 1;
      if (lane === lastMelLane && t - lastGlobalTime < 0.85) {
        subSlot = lastSubSlot[ci] === 0 ? 1 : 0;
      } else if (ci === 0) {
        subSlot = pNorm >= 0.24 ? 1 : 0; // F (index) or D (middle)
      } else {
        subSlot = pNorm >= 0.72 ? 1 : 0; // J (index) or K (middle)
      }
      lastSubSlot[ci] = subSlot;
    }
    notes.push({
      id: nextId++,
      stepIndex: i,
      timeSec: t,
      lane,
      subKeySlot: subSlot,
      pitchNorm: pNorm,
      holdSec: melDur, // Evaluated and beat-snapped in Pass 4!
      isChord: false,
      chordGroupId: 0,
      audioNotes: sorted,
      audioFired: false,
      state: 'pending',
      holdPulseAt: 0,
      holdHeldSec: 0,
    });
    lastLaneTime[lane] = t;
    lastGlobalTime = t;
    lastMelMidi = melodyNote.midi;
    lastMelLane = lane;
  }

  // 4) Pass 4: Musical, Beat-Locked Hold-Note Compiler (Rhythm Master / Deemo grade!)
  //    - Kills fake MIDI sustain-pedal holds during flowing melodies (requires genuine melodic sustain gap!)
  //    - Guarantees 0% same-hand overlap (zero impossible single-thumb hold+tap on mobile!)
  //    - Guarantees 0% any-note overlap in easy / normal / 2K so melody ribbons never clutter next taps
  //    - Snaps every tail strictly onto exact musical half-beat / beat grid ("卡在点上")
  //    - Caps hold length by both beats & seconds so tails never drag on endlessly
  const halfBeat = secPerBeat * 0.5;
  const gridUnit = secPerBeat >= 0.44 ? halfBeat : secPerBeat;
  const half = laneCount / 2;
  const minMusicalGapBeats = difficulty === 'easy' ? 1.45 : difficulty === 'normal' ? 1.35 : 1.25;
  const minMusicalGapSec = difficulty === 'easy' ? 0.76 : difficulty === 'normal' ? 0.66 : 0.56;
  const minHoldDurSec = Math.max(difficulty === 'easy' ? 0.52 : 0.46, gridUnit * 1.9);
  const maxHoldBeats = difficulty === 'easy' ? 2.0 : difficulty === 'normal' ? 2.5 : 3.0;
  const maxHoldSec = difficulty === 'easy' ? 1.80 : difficulty === 'normal' ? 2.00 : 2.25;
  const minRawAudioDur = Math.max(0.55, secPerBeat * 0.85);

  for (let i = 0; i < notes.length; i++) {
    const cur = notes[i];
    if (cur.holdSec <= 0) continue;
    const rawDur = cur.holdSec;
    if (rawDur < minRawAudioDur) {
      cur.holdSec = 0;
      continue;
    }

    const curHand = cur.lane < half ? 0 : 1;
    let nextNoteT = durationSec - 0.35;
    let hasNextNote = false;
    let nextNoteSameLane = false;
    let nextNoteSameHand = false;
    let nextSameHandT = durationSec - 0.35;
    let nextSameHandSameLane = false;

    for (let j = i + 1; j < notes.length; j++) {
      const nxt = notes[j];
      if (cur.chordGroupId > 0 && nxt.chordGroupId === cur.chordGroupId) continue;
      if (nxt.timeSec <= cur.timeSec + 0.01) continue;

      if (!hasNextNote) {
        hasNextNote = true;
        nextNoteT = nxt.timeSec;
        nextNoteSameLane = laneCount === 2 || nxt.lane === cur.lane;
        nextNoteSameHand = laneCount === 2 || (nxt.lane < half ? 0 : 1) === curHand;
      }
      const nxtHand = nxt.lane < half ? 0 : 1;
      if (laneCount === 2 || nxtHand === curHand) {
        nextSameHandT = nxt.timeSec;
        nextSameHandSameLane = laneCount === 2 || nxt.lane === cur.lane;
        break;
      }
    }

    const gapToNext = nextNoteT - cur.timeSec;
    const gapToSameHand = nextSameHandT - cur.timeSec;

    const useStrictNoOverlap = laneCount === 2 || difficulty !== 'master';
    if (useStrictNoOverlap) {
      if (gapToNext < Math.max(minMusicalGapSec, secPerBeat * minMusicalGapBeats)) {
        cur.holdSec = 0;
        continue;
      }
    } else {
      if (
        gapToSameHand < Math.max(minMusicalGapSec, secPerBeat * minMusicalGapBeats) ||
        gapToNext < secPerBeat * 0.72
      ) {
        cur.holdSec = 0;
        continue;
      }
    }

    const boundGap = useStrictNoOverlap ? gapToNext : gapToSameHand;
    const boundSameLane = useStrictNoOverlap ? nextNoteSameLane : nextSameHandSameLane;
    const boundSameHand = useStrictNoOverlap ? nextNoteSameHand : true;
    const clearance = boundSameLane
      ? Math.max(halfBeat * 0.88, 0.22)
      : boundSameHand
        ? Math.max(halfBeat * 0.78, 0.19)
        : Math.max(halfBeat * 0.48, 0.14);

    const rawCeil = Math.min(
      rawDur * 1.04,
      boundGap - clearance,
      maxHoldBeats * secPerBeat,
      maxHoldSec,
    );

    let units = Math.floor(rawCeil / gridUnit + 0.08);
    const hardClearance = boundSameHand ? 0.18 : 0.12;
    while (units > 0 && units * gridUnit > boundGap - hardClearance) {
      units -= 1;
    }
    const snappedHold = units * gridUnit;
    cur.holdSec = snappedHold >= minHoldDurSec ? snappedHold : 0;
  }

  // Keep simultaneous double-chord holds 100% synchronized in length
  const chordPairMap = new Map<number, RhythmNote[]>();
  for (const n of notes) {
    if (n.chordGroupId > 0) {
      const arr = chordPairMap.get(n.chordGroupId);
      if (arr) arr.push(n);
      else chordPairMap.set(n.chordGroupId, [n]);
    }
  }
  for (const pair of chordPairMap.values()) {
    if (pair.length < 2) continue;
    const sharedHold = pair.reduce((mn, n) => Math.min(mn, n.holdSec), Infinity);
    const finalHold = Number.isFinite(sharedHold) && sharedHold >= minHoldDurSec ? sharedHold : 0;
    for (const n of pair) n.holdSec = finalHold;
  }

  // 4b) Absorb micro-offset same-beat rolled-chord / LH-accompaniment backingEvents (±55ms)
  //     into the matching playable RhythmNote so hitting slightly early/late NEVER splits
  //     a single piano chord into two audible strikes ("哒-哒" double-strike flam)!
  const MERGE_WINDOW_SEC = 0.055;
  const mergedBacking: RhythmBackingEvent[] = [];
  let noteScanStart = 0;
  for (const b of backingEvents) {
    while (noteScanStart < notes.length && notes[noteScanStart].timeSec < b.timeSec - MERGE_WINDOW_SEC) {
      noteScanStart += 1;
    }
    let nearest: RhythmNote | null = null;
    let bestDt = MERGE_WINDOW_SEC + 0.001;
    for (let k = noteScanStart; k < notes.length; k++) {
      const cand = notes[k];
      const dt = cand.timeSec - b.timeSec;
      if (dt > MERGE_WINDOW_SEC) break;
      const ad = Math.abs(dt);
      if (ad < bestDt) {
        bestDt = ad;
        nearest = cand;
      }
    }
    if (nearest) {
      const existingByMidi = new Map<number, ScoreNote>();
      for (const sn of nearest.audioNotes) {
        existingByMidi.set(sn.midi, sn);
      }
      for (const bn of b.notes) {
        const prev = existingByMidi.get(bn.midi);
        if (!prev) {
          nearest.audioNotes.push(bn);
          existingByMidi.set(bn.midi, bn);
        } else if ((bn.vel ?? 0.72) > (prev.vel ?? 0.72)) {
          prev.vel = bn.vel;
        }
      }
    } else {
      mergedBacking.push(b);
    }
  }

  // 5) Build subtle beat/measure guide lines
  const beatStep = Math.max(0.35, Math.min(1.0, secPerBeat));
  const beatLines: RhythmBeatLine[] = [];
  for (let b = 0; b * beatStep <= durationSec; b++) {
    beatLines.push({
      timeSec: b * beatStep,
      isMeasure: b % beatsPerMeasure === 0,
    });
  }

  return {
    pieceTitle: piece.title,
    composer: piece.composer || '',
    laneCount,
    difficulty,
    clipMode,
    isClipped,
    fullDurationSec,
    notes,
    backingEvents: mergedBacking,
    beatLines,
    durationSec,
    stepTimes,
  };
}

export class PianoRhythmEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly perf: ClassicalPianoPerformance;
  private readonly onSnapshot?: (snap: PianoRhythmSnapshot) => void;
  private readonly onUpdate?: (snap: PianoRhythmSnapshot) => void;
  private readonly onFinish?: (snap: PianoRhythmSnapshot) => void;
  private readonly onAbandon?: (snap: PianoRhythmSnapshot) => void;
  private readonly onBackgroundDragRequested?: () => void;

  private chart: RhythmChart | null = null;
  private activePiece: ClassicalPiece | null = null;
  private active = false;
  private paused = false;
  private finished = false;
  // Default to 4K Easy Starlight Waterfall (🌸 轻松 · 4K 星河瀑布 · DFJK) with smart Highlight slicing
  private laneCount: RhythmLaneCount = 4;
  private keymap: RhythmKeymap = 'dfjk';
  private difficulty: RhythmDifficulty = 'easy';
  private clipMode: RhythmClipMode = 'highlight';
  private speedMult = 1.0;
  private catAssist = true;
  private topInset = 0;

  private songTime = -LEAD_IN_SEC;
  private clockOriginMs = 0;
  private clockOriginSongSec = -LEAD_IN_SEC;
  private lastTickMs = 0;
  private rafId: number | null = null;
  private lastEmitMs = 0;
  private readonly lastKeyDownAt = new Map<string, number>();

  // Live scoring & feedback
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private perfect = 0;
  private great = 0;
  private good = 0;
  private miss = 0;
  private lastJudge: RhythmJudgeKind | null = null;
  private lastJudgeSub = '';
  private lastJudgeAt = -9999;

  // Per-lane pressed state & held-key reference counts (so D/F alternation never drops a Hold!)
  private laneDown: boolean[] = [false, false, false, false];
  private laneHeldSources: Array<Set<string>> = [new Set(), new Set(), new Set(), new Set()];
  private laneFlash: number[] = [0, 0, 0, 0];
  private readonly activePointers = new Map<number, number>();
  private bgDragStart: { x: number; y: number; pointerId: number } | null = null;
  private bgDragHoldTimer: number | null = null;
  private readonly sparks: HitSpark[] = [];
  private readonly hitRings: HitRing[] = [];

  private viewW = 420;
  private viewH = 440;
  private touchPreferred = false;
  private readonly cleanupFns: Array<() => void> = [];
  private coop: RhythmCoopOptions | null = null;
  private coopWaitingSync = false;
  private readonly partnerHitById = new Map<number, RhythmJudgeKind>();
  private readonly partnerMissById = new Set<number>();
  private readonly partnerSpeculatedIds = new Set<number>();
  private readonly partnerHoldEndById = new Map<number, { completed: boolean; atSongTime: number }>();
  private partnerHeldNoteIdByLane: Array<number | null> = [null, null, null, null];
  private partnerLiveAcc: number | null = null;
  private partnerLiveCombo = 0;
  private partnerLastPacketAt = 0;
  private localPerfect = 0;
  private localGreat = 0;
  private localGood = 0;
  private localMiss = 0;
  private localCombo = 0;

  constructor(
    canvas: HTMLCanvasElement,
    perf: ClassicalPianoPerformance,
    options?: PianoRhythmOptions,
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for rhythm overlay');
    this.ctx = ctx;
    this.perf = perf;
    this.onSnapshot = options?.onSnapshot;
    this.onUpdate = options?.onUpdate;
    this.onFinish = options?.onFinish;
    this.onAbandon = options?.onAbandon;
    this.onBackgroundDragRequested = options?.onBackgroundDragRequested;
    if (options?.laneCount === 2 || options?.laneCount === 4 || options?.laneCount === 6) {
      this.laneCount = options.laneCount;
    }
    if (options?.difficulty) {
      this.difficulty = options.difficulty;
    }
    if (options?.keymap) {
      this.keymap = options.keymap;
    }
    if (options?.clipMode === 'highlight' || options?.clipMode === 'full') {
      this.clipMode = options.clipMode;
    }
    if (typeof options?.topInset === 'number' && Number.isFinite(options.topInset)) {
      this.topInset = Math.max(0, Math.round(options.topInset));
    }
    this.resetLaneArrays();
    this.touchPreferred =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches || ('ontouchstart' in window && window.innerWidth <= 900));

    this.bindPointerEvents();
    // Do NOT eagerly allocate a full-viewport HiDPI 2D canvas backing bitmap (~5.4 MB)
    // in constructor before start() is actually called!
  }

  private isPortraitTouchMode(): boolean {
    return this.viewH > this.viewW * 1.15;
  }

  private isCompactDesktopMode(): boolean {
    return this.topInset > 0 && !this.touchPreferred;
  }

  public setTopInset(px: number): void {
    const next = Number.isFinite(px) ? Math.max(0, Math.round(px)) : 0;
    if (this.topInset === next) return;
    this.topInset = next;
    if (this.active) {
      this.render(performance.now());
    }
  }

  public getTopInset(): number {
    return this.topInset;
  }

  private resetCoopSyncState(): void {
    this.partnerHitById.clear();
    this.partnerMissById.clear();
    this.partnerSpeculatedIds.clear();
    this.partnerHoldEndById.clear();
    this.partnerLiveAcc = null;
    this.partnerLiveCombo = 0;
    this.partnerLastPacketAt = 0;
    this.localPerfect = 0;
    this.localGreat = 0;
    this.localGood = 0;
    this.localMiss = 0;
    this.localCombo = 0;
  }

  private releaseAllPartnerHolds(): void {
    for (let l = 0; l < this.partnerHeldNoteIdByLane.length; l++) {
      if (this.partnerHeldNoteIdByLane[l] !== null) {
        this.partnerHeldNoteIdByLane[l] = null;
        if (l < this.laneDown.length) {
          this.laneDown[l] = false;
        }
        this.coop?.onPartnerHoldRelease?.(l);
      }
    }
  }

  public setCoopOptions(opts: RhythmCoopOptions | null): void {
    const prevCoop = this.coop;
    if (!opts?.enabled) {
      this.releaseAllPartnerHolds();
    }
    this.coop = opts?.enabled ? opts : null;
    if (!this.coop) {
      this.coopWaitingSync = false;
      this.resetCoopSyncState();
      if (prevCoop) {
        this.partnerHeldNoteIdByLane.fill(null);
      }
    }
  }

  public setCoopSyncWait(waiting: boolean): void {
    this.coopWaitingSync = waiting;
  }

  private getCurrentAccuracyRounded(): number {
    const judged = this.localPerfect + this.localGreat + this.localGood + this.localMiss;
    if (judged <= 0) return 100;
    return Math.round(((this.localPerfect * 1.0 + this.localGreat * 0.78 + this.localGood * 0.45) / judged) * 100);
  }

  private isPartnerCoopLane(lane: number): boolean {
    if (!this.coop?.enabled || this.laneCount < 4) return false;
    const half = this.laneCount / 2;
    return this.coop.role === 'host' ? lane >= half : lane < half;
  }

  public triggerRemotePartnerHit(
    lane: number,
    judge: RhythmJudgeKind = 'PERFECT',
    noteId?: number,
    partnerAcc?: number,
    partnerCombo?: number,
  ): void {
    if (!this.active || !this.chart || this.finished) return;
    if (lane < 0 || lane >= this.laneCount) return;
    this.partnerLastPacketAt = performance.now();
    if (typeof partnerAcc === 'number' && Number.isFinite(partnerAcc)) {
      this.partnerLiveAcc = clamp(Math.round(partnerAcc), 0, 100);
    }
    if (typeof partnerCombo === 'number' && Number.isFinite(partnerCombo)) {
      this.partnerLiveCombo = Math.max(0, Math.round(partnerCombo));
    }

    // In 2K shared-chart co-op, mirror partner visual press/hold only without consuming local player's orb
    if (this.laneCount < 4) {
      const exact =
        typeof noteId === 'number' && Number.isFinite(noteId)
          ? this.chart.notes.find((n) => n.id === noteId)
          : undefined;
      const midi = exact?.audioNotes[0]?.midi ?? (60 + lane * 5);
      const holdMs = exact && exact.holdSec > 0.06 ? Math.round(exact.holdSec * 1000) : undefined;
      this.coop?.onPartnerNoteVisual?.(lane, midi, holdMs);
      return;
    }

    // Exact deterministic Note-ID reconciliation (eliminates 200ms+ cross-border wrong-note flashes!)
    if (typeof noteId === 'number' && Number.isFinite(noteId)) {
      if (this.partnerSpeculatedIds.has(noteId)) {
        // Already played smoothly on-beat at 0ms drift (including active long-note hold) — silently reconcile!
        this.partnerSpeculatedIds.delete(noteId);
        return;
      }
      const exact = this.chart.notes.find((n) => n.id === noteId);
      if (exact) {
        if (exact.state !== 'pending') return;
        const nowT = this.getLiveSongTime(performance.now());
        if (exact.timeSec - nowT > 0.04) {
          // Packet arrived early -> queue so update() triggers it right on the beat!
          this.partnerHitById.set(noteId, judge);
          return;
        }
        this.completePartnerNote(exact, judge, false);
        return;
      }
    }

    // Legacy fallback (when no noteId is present): match nearest pending partner note within tight window
    const nowT = this.getLiveSongTime(performance.now());
    let target: RhythmNote | null = null;
    for (const n of this.chart.notes) {
      if (n.state !== 'pending' || n.lane !== lane) continue;
      const diff = n.timeSec - nowT;
      if (diff > 0.24) break;
      if (diff < -0.24) continue;
      target = n;
      break;
    }
    if (target) {
      this.completePartnerNote(target, judge, false);
    }
  }

  public triggerRemotePartnerMiss(lane: number, noteId?: number, partnerAcc?: number): void {
    if (!this.active || !this.chart || this.finished) return;
    this.partnerLastPacketAt = performance.now();
    this.partnerLiveCombo = 0;
    if (typeof partnerAcc === 'number' && Number.isFinite(partnerAcc)) {
      this.partnerLiveAcc = clamp(Math.round(partnerAcc), 0, 100);
    }
    if (typeof noteId === 'number' && Number.isFinite(noteId)) {
      this.partnerMissById.add(noteId);
      this.partnerSpeculatedIds.delete(noteId);
      this.partnerHoldEndById.delete(noteId);
      // Cancel an active speculative hold cleanly if the partner actually missed the note head!
      const existing = this.chart.notes.find((n) => n.id === noteId);
      if (existing && existing.state === 'holding' && this.isPartnerCoopLane(existing.lane)) {
        existing.state = 'missed';
        if (this.partnerHeldNoteIdByLane[existing.lane] === existing.id) {
          this.partnerHeldNoteIdByLane[existing.lane] = null;
          this.laneDown[existing.lane] = false;
          this.laneFlash[existing.lane] = 0;
          this.coop?.onPartnerHoldRelease?.(existing.lane);
        }
      }
    } else if (lane >= 0 && lane < this.laneCount && this.isPartnerCoopLane(lane)) {
      const heldId = this.partnerHeldNoteIdByLane[lane];
      if (heldId !== null) {
        const existing = this.chart.notes.find((n) => n.id === heldId);
        if (existing && existing.state === 'holding') {
          existing.state = 'missed';
        }
        this.partnerHeldNoteIdByLane[lane] = null;
        this.laneDown[lane] = false;
        this.laneFlash[lane] = 0;
        this.coop?.onPartnerHoldRelease?.(lane);
      }
    }
    if (lane >= 0 && lane < this.laneCount) {
      this.setJudgeFeedback('MISS', `${this.coop?.partnerNick ?? '好友'} 漏键`);
    }
  }

  private finishPartnerHoldNote(note: RhythmNote, completed: boolean, fromRemote = false): void {
    const lane = note.lane;
    if (
      lane >= 0 &&
      lane < this.partnerHeldNoteIdByLane.length &&
      this.partnerHeldNoteIdByLane[lane] === note.id
    ) {
      this.partnerHeldNoteIdByLane[lane] = null;
      this.laneDown[lane] = false;
    }
    this.coop?.onPartnerHoldRelease?.(lane);
    if (completed) {
      note.state = 'done';
      this.score += 140;
      const c = this.laneAccentHex(lane);
      this.hitRings.push({ lane, age: 0, life: 0.30, color: c });
      this.spawnLaneSparks(lane, 10, c);
    } else {
      note.state = 'missed';
      this.laneFlash[lane] = 0;
      if (fromRemote) {
        this.setJudgeFeedback('MISS', `${this.coop?.partnerNick ?? '好友'} 提前松手`);
      }
    }
  }

  public triggerRemotePartnerHoldEnd(
    lane: number,
    noteId?: number,
    completed = true,
    partnerAcc?: number,
    partnerCombo?: number,
  ): void {
    if (!this.active || !this.chart || this.finished) return;
    if (lane < 0 || lane >= this.laneCount) return;
    this.partnerLastPacketAt = performance.now();
    if (typeof partnerAcc === 'number' && Number.isFinite(partnerAcc)) {
      this.partnerLiveAcc = clamp(Math.round(partnerAcc), 0, 100);
    }
    if (typeof partnerCombo === 'number' && Number.isFinite(partnerCombo)) {
      this.partnerLiveCombo = Math.max(0, Math.round(partnerCombo));
    }

    if (!this.isPartnerCoopLane(lane)) {
      this.coop?.onPartnerHoldRelease?.(lane);
      return;
    }

    let target: RhythmNote | null = null;
    if (typeof noteId === 'number' && Number.isFinite(noteId)) {
      target = this.chart.notes.find((n) => n.id === noteId) ?? null;
    }
    if (!target) {
      const heldId = this.partnerHeldNoteIdByLane[lane];
      if (heldId !== null) {
        target = this.chart.notes.find((n) => n.id === heldId) ?? null;
      }
    }

    if (!target) {
      if (this.partnerHeldNoteIdByLane[lane] !== null) {
        this.partnerHeldNoteIdByLane[lane] = null;
        this.laneDown[lane] = false;
        this.coop?.onPartnerHoldRelease?.(lane);
      }
      return;
    }

    if (target.state === 'pending') {
      // Packet arrived slightly before local beat started -> queue until holding begins
      this.partnerHoldEndById.set(target.id, {
        completed,
        atSongTime: this.getLiveSongTime(performance.now()),
      });
      return;
    }

    if (target.state !== 'holding') {
      if (this.partnerHeldNoteIdByLane[target.lane] === target.id) {
        this.partnerHeldNoteIdByLane[target.lane] = null;
        this.laneDown[target.lane] = false;
        this.coop?.onPartnerHoldRelease?.(target.lane);
      }
      return;
    }

    this.finishPartnerHoldNote(target, completed, true);
  }

  private completePartnerNote(target: RhythmNote, kind: RhythmJudgeKind, speculative = false): void {
    const color = this.laneAccentHex(target.lane);
    this.laneFlash[target.lane] = 1.0;
    if (kind === 'PERFECT') this.perfect += 1;
    else if (kind === 'GREAT') this.great += 1;
    else this.good += 1;
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    const pts = kind === 'PERFECT' ? 300 : kind === 'GREAT' ? 200 : 100;
    const comboBonus = 1 + Math.min(0.6, Math.floor(this.combo / 10) * 0.06);
    this.score += pts * comboBonus;
    if (!target.audioFired) {
      target.audioFired = true;
      this.fireAudioNotes(target.audioNotes, 'player', 0.96);
    }
    this.perf.stepIndex = Math.max(this.perf.stepIndex, target.stepIndex + 1);

    const isLongHold = target.holdSec > 0.06 && this.isPartnerCoopLane(target.lane);
    if (isLongHold) {
      const prevHeldId = this.partnerHeldNoteIdByLane[target.lane];
      if (prevHeldId !== null && prevHeldId !== target.id && this.chart) {
        const prevNote = this.chart.notes.find((n) => n.id === prevHeldId);
        if (prevNote && prevNote.state === 'holding') {
          prevNote.state = 'done';
        }
      }
      target.state = 'holding';
      target.holdHeldSec = 0;
      target.holdPulseAt = Math.max(0, this.getLiveSongTime(performance.now()));
      this.partnerHeldNoteIdByLane[target.lane] = target.id;
      this.laneDown[target.lane] = true;
    } else {
      target.state = 'done';
    }

    if (speculative) {
      this.partnerSpeculatedIds.add(target.id);
    }
    const midi = target.audioNotes[0]?.midi ?? (60 + target.lane * 5);
    const holdMs = isLongHold ? Math.round(target.holdSec * 1000) : undefined;
    this.coop?.onPartnerNoteVisual?.(target.lane, midi, holdMs);
    this.hitRings.push({ lane: target.lane, age: 0, life: 0.34, color });
    this.spawnLaneSparks(target.lane, kind === 'PERFECT' ? 11 : 7, color);
    if (!speculative) {
      this.setJudgeFeedback(
        kind,
        isLongHold ? `${this.coop?.partnerNick ?? '好友'} 长按` : `${this.coop?.partnerNick ?? '好友'} 合击`,
      );
    }
  }

  public isActive(): boolean {
    return this.active;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public getLaneCount(): RhythmLaneCount {
    return this.laneCount;
  }

  public getKeymap(): RhythmKeymap {
    return this.keymap;
  }

  public getDifficulty(): RhythmDifficulty {
    return this.difficulty;
  }

  public getClipMode(): RhythmClipMode {
    return this.clipMode;
  }

  public setClipMode(mode: RhythmClipMode): void {
    if (this.clipMode === mode) return;
    this.clipMode = mode;
    if (this.active) {
      this.loadPiece(this.activePiece ?? this.perf.piece, true);
    } else {
      this.emitSnapshot(true);
    }
  }

  public toggleClipMode(): RhythmClipMode {
    const next: RhythmClipMode = this.clipMode === 'highlight' ? 'full' : 'highlight';
    this.setClipMode(next);
    return next;
  }

  public isCurrentChartClipped(): boolean {
    return this.chart?.isClipped ?? false;
  }

  public getFullDurationSec(): number {
    return this.chart?.fullDurationSec ?? this.chart?.durationSec ?? 0;
  }

  public setKeymap(keymap: RhythmKeymap): void {
    if (this.keymap === keymap) return;
    this.keymap = keymap;
    // Clear held key states safely on live keymap swap so no key sticks
    this.resetLaneArrays();
    this.emitSnapshot(true);
  }

  public toggleKeymap(): RhythmKeymap {
    const next: RhythmKeymap = this.keymap === 'dfjk' ? 'qwer' : this.keymap === 'qwer' ? 'wasd' : 'dfjk';
    this.setKeymap(next);
    return next;
  }

  public getSpeedMult(): number {
    return this.speedMult;
  }

  public isCatAssist(): boolean {
    return this.catAssist;
  }

  public setLaneCount(lanes: RhythmLaneCount): void {
    if (this.laneCount === lanes) return;
    this.laneCount = lanes;
    this.resetLaneArrays();
    if (this.active) {
      this.loadPiece(this.activePiece ?? this.perf.piece, true);
    } else {
      this.emitSnapshot(true);
    }
  }

  public setDifficulty(diff: RhythmDifficulty): void {
    if (this.difficulty === diff) return;
    this.difficulty = diff;
    if (this.active) {
      this.loadPiece(this.activePiece ?? this.perf.piece, true);
    } else {
      this.emitSnapshot(true);
    }
  }

  public cycleDifficulty(): RhythmDifficulty {
    // Cycle the 3 classic tiers without altering their order (🎵 1拍2音 has its own dedicated 1-click button!)
    const next: RhythmDifficulty =
      this.difficulty === 'easy'
        ? 'normal'
        : this.difficulty === 'normal'
          ? 'master'
          : 'easy';
    this.setDifficulty(next);
    return next;
  }

  public cycleSpeed(): number {
    this.speedMult = this.speedMult < 0.9 ? 1.0 : this.speedMult < 1.15 ? 1.3 : 0.8;
    this.emitSnapshot(true);
    return this.speedMult;
  }

  public setSpeedMult(mult: number): void {
    if (!Number.isFinite(mult)) return;
    const next = clamp(mult, 0.6, 1.8);
    if (Math.abs(this.speedMult - next) < 0.001) return;
    this.speedMult = next;
    this.emitSnapshot(true);
  }

  public setCatAssist(enabled: boolean): void {
    if (this.catAssist === enabled) return;
    this.catAssist = enabled;
    this.emitSnapshot(true);
  }

  public toggleCatAssist(): boolean {
    this.catAssist = !this.catAssist;
    this.emitSnapshot(true);
    return this.catAssist;
  }

  public start(piece: ClassicalPiece): void {
    this.active = true;
    this.canvas.classList.remove('canvas-hidden');
    this.resize();
    this.loadPiece(piece, true);
    this.startLoop();
  }

  public stop(): void {
    this.reportAbandonIfPlayed();
    this.active = false;
    this.paused = false;
    this.stopLoop();
    this.perf.synth.stopVocalStem(0.03);
    this.activePointers.clear();
    this.cancelBgDrag();
    this.releaseAllPartnerHolds();
    this.resetLaneArrays();
    this.chart = null;
    this.activePiece = null;
    this.sparks.length = 0;
    this.hitRings.length = 0;
    this.canvas.classList.add('canvas-hidden');
    // Immediately free the HiDPI 2D canvas backing bitmap (~5.4 MB) when leaving Rhythm Mode!
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.emitSnapshot(true);
  }

  public dispose(): void {
    this.stop();
    for (const fn of this.cleanupFns) {
      try {
        fn();
      } catch {
        // ignore listener cleanup errors
      }
    }
    this.cleanupFns.length = 0;
  }

  /** Reports an unfinished-but-played run (≥ ABANDON_MIN_JUDGED judged notes) exactly once. */
  private reportAbandonIfPlayed(): void {
    if (!this.onAbandon || !this.chart || !this.active || this.finished) return;
    const judged = this.perfect + this.great + this.good + this.miss;
    if (judged < ABANDON_MIN_JUDGED || this.songTime <= 0) return;
    try {
      this.onAbandon(this.getSnapshot());
    } catch {
      // never let history persistence break gameplay transitions
    }
  }

  public loadPiece(piece: ClassicalPiece, autoPlay = true): void {
    this.reportAbandonIfPlayed();
    this.activePiece = piece;
    this.chart = buildRhythmChart(piece, this.laneCount, this.difficulty, this.clipMode);
    this.songTime = -LEAD_IN_SEC;
    this.paused = !autoPlay;
    this.finished = false;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.perfect = 0;
    this.great = 0;
    this.good = 0;
    this.miss = 0;
    this.lastJudge = null;
    this.lastJudgeSub = '';
    this.lastJudgeAt = -9999;
    this.sparks.length = 0;
    this.hitRings.length = 0;
    this.lastKeyDownAt.clear();
    this.releaseAllPartnerHolds();
    this.resetCoopSyncState();
    this.resetLaneArrays();
    this.perf.synth.allNotesOff(0.06);
    this.perf.synth.stopVocalStem(0.025);
    if (piece.vocalStem) {
      void this.perf.synth.prefetchVocalStem(piece.vocalStem);
    }
    this.perf.stepIndex = 0;
    this.perf.sheetProgress = 0;
    const nowMs = performance.now();
    this.lastTickMs = nowMs;
    this.anchorClock(this.songTime, nowMs);
    this.emitSnapshot(true);
  }

  public restart(): void {
    this.loadPiece(this.activePiece ?? this.perf.piece, true);
  }

  public setPaused(pause: boolean): void {
    if (!this.active) return;
    if (this.finished && !pause) {
      this.restart();
      return;
    }
    const nowMs = performance.now();
    if (pause && !this.paused) {
      this.songTime = this.getLiveSongTime(nowMs);
    }
    this.paused = pause;
    this.lastTickMs = nowMs;
    this.anchorClock(this.songTime, nowMs);
    if (pause) {
      this.perf.synth.allNotesOff(0.08);
      this.perf.synth.stopVocalStem(0.03);
    }
    this.emitSnapshot(true);
  }

  public togglePause(): boolean {
    this.setPaused(!this.paused);
    return !this.paused;
  }

  public seekToRatio(ratio: number): void {
    if (!this.chart || !this.active) return;
    const clamped = clamp(ratio, 0, 0.99);
    const targetSec = clamped * this.chart.durationSec;
    this.songTime = Math.max(-LEAD_IN_SEC, targetSec - 0.9);
    this.finished = false;
    this.paused = false;
    this.combo = 0;
    this.releaseAllPartnerHolds();
    this.partnerHoldEndById.clear();
    this.perf.synth.allNotesOff(0.06);
    this.perf.synth.stopVocalStem(0.02);
    for (const n of this.chart.notes) {
      const skipped = n.timeSec < targetSec - 0.05;
      n.state = skipped ? 'done' : 'pending';
      n.audioFired = skipped;
      n.hitVelScale = undefined;
      n.holdHeldSec = 0;
    }
    for (const b of this.chart.backingEvents) {
      b.played = b.timeSec < targetSec - 0.05;
    }
    const nowMs = performance.now();
    this.lastTickMs = nowMs;
    this.anchorClock(this.songTime, nowMs);
    this.emitSnapshot(true);
  }

  private anchorClock(songSec: number, nowMs = performance.now()): void {
    this.clockOriginSongSec = songSec;
    this.clockOriginMs = nowMs;
  }

  /** Sub-millisecond monotonic song clock (eliminates 16-33ms rAF quantization on keydown!). */
  private getLiveSongTime(nowMs = performance.now()): number {
    if (!this.active || this.paused || this.finished) {
      return this.songTime;
    }
    const vocalSlug = this.perf.piece.vocalStem;
    if (vocalSlug && this.songTime >= 0) {
      const vt = this.perf.synth.getVocalPlaybackTime(vocalSlug);
      if (vt !== null) {
        return vt;
      }
    }
    const elapsedSec = Math.max(0, (nowMs - this.clockOriginMs) / 1000);
    return this.clockOriginSongSec + elapsedSec;
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.viewW = rect.width;
    this.viewH = rect.height;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Handle physical keyboard keydown while in Rhythm mode. Returns true if consumed. */
  public onKeyDown(code: string): boolean {
    if (!this.active) return false;
    const lane = keyCodeToLane(code, this.laneCount, this.keymap);
    if (lane >= 0) {
      const sourceId = `key:${code}`;
      if (this.laneHeldSources[lane].has(sourceId)) {
        return true;
      }
      // Mechanical keyboard contact-chatter guard (28ms): blocks switch bounce double-triggers
      // while still allowing rapid 35ms intentional jacks/trills.
      const nowMs = performance.now();
      const prevAt = this.lastKeyDownAt.get(code) ?? -9999;
      if (nowMs - prevAt < 28) {
        return true;
      }
      this.lastKeyDownAt.set(code, nowMs);
      if (this.coopWaitingSync) {
        return true;
      }
      if (this.paused && !this.finished) {
        this.setPaused(false);
      }
      this.pressLane(lane, sourceId, nowMs);
      return true;
    }
    if (code === 'Space') {
      if (this.finished) {
        this.restart();
      } else {
        this.togglePause();
      }
      return true;
    }
    return false;
  }

  public onKeyUp(code: string): boolean {
    if (!this.active) return false;
    const lane = keyCodeToLane(code, this.laneCount, this.keymap);
    if (lane >= 0) {
      this.releaseLane(lane, `key:${code}`);
      return true;
    }
    return false;
  }

  public getSnapshot(): PianoRhythmSnapshot {
    const totalNotes = this.chart?.notes.length ?? 0;
    const judged = this.perfect + this.great + this.good + this.miss;
    const accuracy =
      judged > 0 ? ((this.perfect * 1.0 + this.great * 0.78 + this.good * 0.45) / judged) * 100 : 100;
    let grade: RhythmGrade = 'C';
    if (judged === 0 || (accuracy >= 98 && this.miss === 0)) grade = 'S+';
    else if (accuracy >= 93) grade = 'S';
    else if (accuracy >= 85) grade = 'A';
    else if (accuracy >= 72) grade = 'B';

    const dur = this.chart?.durationSec ?? 1;
    const progress = clamp(this.songTime / Math.max(0.1, dur), 0, 1);
    const fullCombo =
      totalNotes > 0 &&
      this.miss === 0 &&
      judged > 0 &&
      this.maxCombo >= judged &&
      (!this.finished || judged >= totalNotes);

    return {
      active: this.active,
      paused: this.paused,
      finished: this.finished,
      laneCount: this.laneCount,
      keymap: this.keymap,
      difficulty: this.difficulty,
      clipMode: this.clipMode,
      isClipped: this.chart?.isClipped ?? false,
      fullDurationSec: this.chart?.fullDurationSec ?? dur,
      speedMult: this.speedMult,
      catAssist: this.catAssist,
      assistOn: this.catAssist,
      score: Math.round(this.score),
      combo: this.combo,
      maxCombo: this.maxCombo,
      perfect: this.perfect,
      great: this.great,
      good: this.good,
      miss: this.miss,
      totalNotes,
      judgedNotes: judged,
      accuracy,
      grade,
      fullCombo,
      progress,
      songTime: this.songTime,
      durationSec: dur,
      pieceTitle: this.chart?.pieceTitle ?? this.perf.piece.title,
      composer: this.chart?.composer ?? this.perf.piece.composer ?? '',
    };
  }

  private isLeftHandLane(lane: number): boolean {
    return lane < this.laneCount / 2;
  }

  private laneAccentHex(lane: number): string {
    return this.isLeftHandLane(lane) ? '#7dd3fc' : '#fde047';
  }

  private resetLaneArrays(): void {
    this.laneDown = new Array<boolean>(this.laneCount).fill(false);
    this.laneHeldSources = Array.from({ length: this.laneCount }, () => new Set<string>());
    this.laneFlash = new Array<number>(this.laneCount).fill(0);
    this.partnerHeldNoteIdByLane = new Array<number | null>(this.laneCount).fill(null);
  }

  private bindPointerEvents(): void {
    const laneFromClientPos = (clientX: number, clientY: number): number => {
      const rect = this.canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      if (this.topInset > 0 && y < this.topInset) return -1;
      if (this.laneCount === 2) {
        const d = this.getStaffDockGeom();
        if (y < Math.max(this.topInset, d.dockY - 24)) return -1;
        return x < d.dockX + d.dockW * 0.5 ? 0 : 1;
      }
      const g = this.getHighwayGeom();
      // On desktop (!portrait), keep the ENTIRE cat head/face area above the highway (`y < g.yTop - 4`)
      // reserved for background window dragging instead of stealing clicks as rhythm lane taps!
      const hitTopGuard = g.portrait
        ? Math.max(this.topInset, Math.min(g.yTop - 8, rect.height * 0.24))
        : Math.max(this.topInset, g.yTop - 4);
      if (y < hitTopGuard) return -1;
      if (g.portrait) {
        // Full edge-to-edge zero-dead-margin touch columns (Rhythm Master mobile ergonomics!)
        const rel = clamp(x / Math.max(1, rect.width), 0, 0.9999);
        return Math.floor(rel * this.laneCount);
      }
      const rel = (x - (g.cx - g.botHalfW)) / (g.botHalfW * 2);
      if (rel < -0.08 || rel > 1.08) return -1;
      return clamp(Math.floor(rel * this.laneCount), 0, this.laneCount - 1);
    };

    // Prevent iOS Safari / WeChat elastic scroll bounce on direct canvas touches while playing
    const onTouchStart = (e: TouchEvent) => {
      if (!this.active || this.finished) return;
      this.perf.synth.unlock();
      if (e.cancelable) e.preventDefault();
    };
    this.canvas.addEventListener('touchstart', onTouchStart, { passive: false });

    const onCanvasPointerDown = (e: PointerEvent) => {
      if (!this.active) return;
      if (e.pointerType === 'touch') this.touchPreferred = true;
      const lane = laneFromClientPos(e.clientX, e.clientY);
      if (lane < 0) {
        if (e.button === 0 && this.onBackgroundDragRequested) {
          this.cancelBgDrag();
          this.bgDragStart = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
          try {
            this.canvas.setPointerCapture?.(e.pointerId);
          } catch {
            // ignore pointer capture errors
          }
          this.bgDragHoldTimer = window.setTimeout(() => {
            if (this.active && this.bgDragStart) {
              this.cancelBgDrag();
              this.onBackgroundDragRequested?.();
            }
          }, 300);
        }
        return;
      }
      this.cancelBgDrag();
      if (this.finished) return;
      e.preventDefault();
      this.perf.synth.unlock();
      if (this.paused) this.setPaused(false);
      this.activePointers.set(e.pointerId, lane);
      this.pressLane(lane, `ptr:${e.pointerId}`);
    };
    this.canvas.addEventListener('pointerdown', onCanvasPointerDown);

    // Multi-touch slide support (sliding thumb from lane to lane hits smooth mobile stairs!)
    const onCanvasPointerMove = (e: PointerEvent) => {
      if (!this.active || this.finished) return;
      const prevLane = this.activePointers.get(e.pointerId);
      if (prevLane === undefined) return;
      const nextLane = laneFromClientPos(e.clientX, e.clientY);
      if (nextLane >= 0 && nextLane !== prevLane) {
        this.releaseLane(prevLane, `ptr:${e.pointerId}`);
        this.activePointers.set(e.pointerId, nextLane);
        this.pressLane(nextLane, `ptr:${e.pointerId}`);
      }
    };
    this.canvas.addEventListener('pointermove', onCanvasPointerMove);

    // Background cat/empty-area drag detection (>= 4px threshold)
    const onWinPointerMove = (e: PointerEvent) => {
      if (!this.active || !this.bgDragStart || e.pointerId !== this.bgDragStart.pointerId) return;
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        this.cancelBgDrag();
        return;
      }
      const dx = e.clientX - this.bgDragStart.x;
      const dy = e.clientY - this.bgDragStart.y;
      if (dx * dx + dy * dy >= 16) {
        this.cancelBgDrag();
        this.onBackgroundDragRequested?.();
      }
    };
    window.addEventListener('pointermove', onWinPointerMove);

    const endPointer = (e: PointerEvent) => {
      if (this.bgDragStart && e.pointerId === this.bgDragStart.pointerId) {
        this.cancelBgDrag();
      }
      const lane = this.activePointers.get(e.pointerId);
      if (lane === undefined) return;
      this.activePointers.delete(e.pointerId);
      this.releaseLane(lane, `ptr:${e.pointerId}`);
    };
    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);

    this.cleanupFns.push(
      () => this.canvas.removeEventListener('touchstart', onTouchStart),
      () => this.canvas.removeEventListener('pointerdown', onCanvasPointerDown),
      () => this.canvas.removeEventListener('pointermove', onCanvasPointerMove),
      () => window.removeEventListener('pointermove', onWinPointerMove),
      () => window.removeEventListener('pointerup', endPointer),
      () => window.removeEventListener('pointercancel', endPointer),
    );
  }

  private cancelBgDrag(): void {
    if (this.bgDragHoldTimer !== null) {
      window.clearTimeout(this.bgDragHoldTimer);
      this.bgDragHoldTimer = null;
    }
    if (this.bgDragStart) {
      try {
        if (this.canvas.hasPointerCapture?.(this.bgDragStart.pointerId)) {
          this.canvas.releasePointerCapture(this.bgDragStart.pointerId);
        }
      } catch {
        // ignore pointer capture errors
      }
      this.bgDragStart = null;
    }
  }

  private pressLane(lane: number, sourceId: string, eventNowMs = performance.now()): void {
    if (lane < 0 || lane >= this.laneCount) return;
    if (this.isPartnerCoopLane(lane)) return;
    // Never double-trigger from an already-held sourceId (guards duplicate keyDown / repeat leaks)
    if (this.laneHeldSources[lane].has(sourceId)) return;
    this.laneHeldSources[lane].add(sourceId);
    this.laneDown[lane] = true;
    this.laneFlash[lane] = 1.0;

    if (!this.chart || this.finished) return;
    const nowT = this.getLiveSongTime(eventNowMs);
    const wins = getJudgeWindows(this.difficulty);

    // Strict chronological FIFO targeting: ALWAYS judge the EARLIEST pending note in this lane
    // inside [-lateGood, +earlyGood] so a late tap NEVER leapfrogs Note 1 to steal Note 2!
    let target: RhythmNote | null = null;
    let bestAbs = 99;
    for (const n of this.chart.notes) {
      if (n.state !== 'pending' || n.lane !== lane) continue;
      const diff = n.timeSec - nowT; // >0 = early, <0 = late
      if (diff > wins.earlyGood) break;
      if (diff < -wins.lateGood) continue;
      target = n;
      bestAbs = Math.abs(diff);
      break;
    }

    if (!target) {
      const ghostColor = this.isLeftHandLane(lane) ? 'rgba(125, 211, 252, 0.45)' : 'rgba(232, 199, 123, 0.45)';
      this.spawnLaneSparks(lane, 3, ghostColor);
      return;
    }

    let kind: RhythmJudgeKind = 'GOOD';
    let pts = 100;
    let velScale = 0.94;
    let color = this.isLeftHandLane(lane) ? '#bae6fd' : '#e6decb';
    if (bestAbs <= wins.perfect) {
      kind = 'PERFECT';
      pts = 300;
      velScale = 1.05;
      color = this.isLeftHandLane(lane) ? '#7dd3fc' : '#fde047';
      this.perfect += 1;
      this.localPerfect += 1;
    } else if (bestAbs <= wins.great) {
      kind = 'GREAT';
      pts = 200;
      velScale = 0.99;
      color = this.isLeftHandLane(lane) ? '#93c5fd' : '#f5c451';
      this.great += 1;
      this.localGreat += 1;
    } else {
      this.good += 1;
      this.localGood += 1;
    }

    this.combo += 1;
    this.localCombo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    const comboBonus = 1 + Math.min(0.6, Math.floor(this.combo / 10) * 0.06);
    this.score += pts * comboBonus;

    if (this.combo === 20 || this.combo === 50 || this.combo === 100 || (this.combo > 100 && this.combo % 50 === 0)) {
      this.perf.triggerComboFlourish(2600);
    }

    if (!target.audioFired) {
      if (this.catAssist && target.timeSec - nowT > 0.004) {
        // 🛡️ 护航: early tap → arm the keysound; update() fires it exactly on the beat.
        target.hitVelScale = velScale;
      } else {
        target.audioFired = true;
        this.fireAudioNotes(target.audioNotes, 'player', velScale);
      }
    }
    this.perf.stepIndex = Math.max(this.perf.stepIndex, target.stepIndex + 1);

    if (target.holdSec > 0) {
      target.state = 'holding';
      target.holdPulseAt = nowT;
    } else {
      target.state = 'done';
    }

    const sub = target.isChord ? pt('judgeChord') : target.holdSec > 0 ? pt('judgeHold') : '';
    this.setJudgeFeedback(kind, sub);
    this.coop?.onLocalLaneHit?.(lane, kind, target.id, this.getCurrentAccuracyRounded(), this.localCombo);
    this.hitRings.push({ lane, age: 0, life: 0.34, color });
    this.spawnLaneSparks(lane, kind === 'PERFECT' ? 14 : 8, color);
    if (this.touchPreferred && sourceId.startsWith('ptr:') && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(kind === 'PERFECT' ? 7 : 4);
      } catch {
        // ignore vibration permission errors
      }
    }
    this.emitSnapshot(true);
  }

  private releaseLane(lane: number, sourceId: string): void {
    if (lane < 0 || lane >= this.laneCount) return;
    if (this.isPartnerCoopLane(lane)) return;
    this.laneHeldSources[lane].delete(sourceId);
    if (this.laneHeldSources[lane].size > 0) return; // Still held by alternate key (e.g. D while releasing F!)
    this.laneDown[lane] = false;
    if (!this.chart) return;
    const nowT = this.getLiveSongTime(performance.now());
    for (const n of this.chart.notes) {
      if (n.state === 'holding' && n.lane === lane) {
        const tailEnd = n.timeSec + n.holdSec;
        const heldRatio = n.holdSec > 0 ? clamp((nowT - n.timeSec) / n.holdSec, 0, 1) : 1;
        const completed = nowT >= tailEnd - 0.18 || heldRatio >= 0.52;
        n.state = 'done';
        if (completed) {
          const c = this.laneAccentHex(lane);
          this.score += 120;
          this.hitRings.push({ lane, age: 0, life: 0.28, color: c });
          this.spawnLaneSparks(lane, 8, c);
          if (nowT >= tailEnd - 0.16) {
            this.setJudgeFeedback('PERFECT', pt('judgeHoldClear'));
          }
          this.emitSnapshot(true);
        }
        this.coop?.onCoopHoldEnd?.(
          lane,
          n.id,
          completed,
          this.getCurrentAccuracyRounded(),
          this.localCombo,
        );
      }
    }
  }

  private fireAudioNotes(notes: ScoreNote[], source: 'cat' | 'player', velScale: number): void {
    const chordScale = notes.length > 2 ? 1 / Math.pow(notes.length / 2, 0.28) : 1.0;
    const secPerBeat = 60 / Math.max(40, this.perf.piece.tempoBpm || 96);
    notes.forEach((n, idx) => {
      const holdSec = typeof n.durSec === 'number' && n.durSec > 0 ? n.durSec : (n.durBeats ?? 0.6) * secPerBeat;
      const holdMs = clamp(holdSec * 1000, 110, 3800);
      this.perf.triggerKey(n.midi, {
        hand: n.hand,
        vel: Math.min(0.95, (n.vel ?? 0.74) * velScale * chordScale),
        source,
        autoHoldMs: holdMs,
        spawnParticle: idx === notes.length - 1,
      });
    });
  }

  private setJudgeFeedback(kind: RhythmJudgeKind, sub: string): void {
    this.lastJudge = kind;
    this.lastJudgeSub = sub;
    this.lastJudgeAt = performance.now();
  }

  private spawnLaneSparks(lane: number, count: number, color: string): void {
    let x: number;
    let y: number;
    if (this.laneCount === 2) {
      const d = this.getStaffDockGeom();
      x = d.hitX;
      y = d.staffMidY;
    } else {
      const g = this.getHighwayGeom();
      x = g.botLeft + ((lane + 0.5) / this.laneCount) * (g.botHalfW * 2);
      y = g.yHit;
    }
    for (let i = 0; i < count; i++) {
      const angle = this.laneCount === 2 ? Math.random() * Math.PI * 2 : -Math.PI * (0.12 + Math.random() * 0.76);
      const speed = 50 + Math.random() * 135;
      this.sparks.push({
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 8,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (this.laneCount === 2 ? 12 : 20),
        age: 0,
        life: 0.34 + Math.random() * 0.24,
        size: 1.8 + Math.random() * 2.5,
        color,
      });
    }
    if (this.sparks.length > 90) {
      this.sparks.splice(0, this.sparks.length - 90);
    }
  }

  private startLoop(): void {
    if (this.rafId !== null) return;
    const startNow = performance.now();
    this.lastTickMs = startNow;
    this.anchorClock(this.songTime, startNow);
    const loop = (now: number) => {
      if (!this.active) {
        this.rafId = null;
        return;
      }
      const rawDt = (now - this.lastTickMs) / 1000;
      this.lastTickMs = now;
      // If an OS modal / window drag paused rAF for >250ms, re-anchor clock gently so notes don't teleport!
      if (!this.paused && !this.finished && rawDt > 0.25) {
        this.anchorClock(this.songTime + 0.032, now);
      }
      const dt = clamp(rawDt, 0, 0.05);
      this.update(dt, now);
      this.render(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private update(dt: number, nowMs: number): void {
    for (let i = 0; i < this.laneFlash.length; i++) {
      const target = this.laneDown[i] ? 0.65 : 0;
      this.laneFlash[i] += (target - this.laneFlash[i]) * (1 - Math.exp(-dt * (this.laneDown[i] ? 26 : 10)));
    }
    for (let i = this.hitRings.length - 1; i >= 0; i--) {
      this.hitRings[i].age += dt;
      if (this.hitRings[i].age >= this.hitRings[i].life) this.hitRings.splice(i, 1);
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.age += dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vy += 155 * dt;
      if (sp.age >= sp.life) this.sparks.splice(i, 1);
    }

    if (!this.chart || this.paused || this.finished) return;

    this.songTime = this.getLiveSongTime(nowMs);
    // Hardware-clock-locked vocal stem sync in Rhythm Master mode!
    const vocalSlug = this.perf.piece.vocalStem;
    if (vocalSlug && this.songTime >= 0) {
      const vt = this.perf.synth.getVocalPlaybackTime(vocalSlug);
      if (vt !== null) {
        this.songTime = vt;
        this.anchorClock(vt, nowMs);
      } else if (this.perf.synth.isRunning()) {
        this.perf.synth.startVocalStem(vocalSlug, this.songTime, this.perf.piece.vocalGain ?? 1.28);
      }
    }
    const wins = getJudgeWindows(this.difficulty);

    // 1) Fire cat backing accompaniment seamlessly on cue
    for (const b of this.chart.backingEvents) {
      if (b.played) continue;
      if (b.timeSec <= this.songTime) {
        b.played = true;
        this.fireAudioNotes(b.notes, 'cat', 0.80);
      } else {
        break;
      }
    }

    // 2) 🛡️ 护航 = beat-locked music: with assist ON, every playable note sounds EXACTLY on its score
    //    time on the same clock as the backing accompaniment, so the song sounds identical to the cat's
    //    own performance no matter how early/late/missed the player's taps are:
    //    - early-judged taps were armed in pressLane() and fire here on the beat with player velocity;
    //    - untouched notes are filled by the cat on the beat (no +68ms late "flam" against the backing).
    //    Late taps only score (audio already sounded on the beat). Assist OFF keeps pure play-on-press.
    let stateChanged = false;
    for (const n of this.chart.notes) {
      if (
        this.catAssist &&
        !n.audioFired &&
        (n.state === 'pending' || n.hitVelScale !== undefined) &&
        this.songTime >= n.timeSec
      ) {
        n.audioFired = true;
        const byPlayer = n.hitVelScale !== undefined;
        this.fireAudioNotes(n.audioNotes, byPlayer ? 'player' : 'cat', byPlayer ? n.hitVelScale! : 0.82);
        this.perf.stepIndex = Math.max(this.perf.stepIndex, n.stepIndex + 1);
      }

      if (n.state === 'holding') {
        const tailEnd = n.timeSec + n.holdSec;
        if (this.isPartnerCoopLane(n.lane)) {
          const pendingEnd = this.partnerHoldEndById.get(n.id);
          if (pendingEnd && this.songTime >= pendingEnd.atSongTime) {
            this.partnerHoldEndById.delete(n.id);
            this.finishPartnerHoldNote(n, pendingEnd.completed, true);
            stateChanged = true;
            continue;
          }
          this.laneDown[n.lane] = true;
          this.laneFlash[n.lane] = Math.max(this.laneFlash[n.lane], 0.52);
          n.holdHeldSec = Math.max(0, this.songTime - n.timeSec);
          if (this.songTime - n.holdPulseAt >= 0.11) {
            n.holdPulseAt = this.songTime;
            this.score += 24;
            this.spawnLaneSparks(n.lane, 2, this.laneAccentHex(n.lane));
          }
          if (this.songTime >= tailEnd - 0.03) {
            this.finishPartnerHoldNote(n, true, false);
            stateChanged = true;
          }
        } else if (this.laneDown[n.lane]) {
          n.holdHeldSec += dt;
          if (this.songTime - n.holdPulseAt >= 0.105) {
            n.holdPulseAt = this.songTime;
            this.score += 24;
            this.spawnLaneSparks(n.lane, 2, this.laneAccentHex(n.lane));
          }
          if (this.songTime >= tailEnd - 0.03) {
            n.state = 'done';
            this.score += 140;
            const c = this.laneAccentHex(n.lane);
            this.hitRings.push({ lane: n.lane, age: 0, life: 0.30, color: c });
            this.spawnLaneSparks(n.lane, 10, c);
            this.setJudgeFeedback('PERFECT', pt('judgeHoldClear'));
            this.coop?.onCoopHoldEnd?.(
              n.lane,
              n.id,
              true,
              this.getCurrentAccuracyRounded(),
              this.localCombo,
            );
            stateChanged = true;
          }
        } else {
          n.state = 'done';
          this.coop?.onCoopHoldEnd?.(
            n.lane,
            n.id,
            false,
            this.getCurrentAccuracyRounded(),
            this.localCombo,
          );
          stateChanged = true;
        }
      } else if (n.state === 'pending' && this.isPartnerCoopLane(n.lane)) {
        if (this.coop?.demoAutoPartner && this.songTime >= n.timeSec - 0.015) {
          this.completePartnerNote(n, Math.random() < 0.92 ? 'PERFECT' : 'GREAT', false);
          stateChanged = true;
        } else if (!this.coop?.demoAutoPartner && this.songTime >= n.timeSec - 0.012) {
          if (this.partnerMissById.has(n.id)) {
            this.partnerMissById.delete(n.id);
            n.state = 'missed';
            if (this.catAssist && !n.audioFired) {
              n.audioFired = true;
              this.fireAudioNotes(n.audioNotes, 'cat', 0.72);
            }
            stateChanged = true;
          } else if (this.partnerHitById.has(n.id)) {
            const j = this.partnerHitById.get(n.id)!;
            this.partnerHitById.delete(n.id);
            this.completePartnerNote(n, j, false);
            stateChanged = true;
          } else {
            // Lag-compensated on-beat playback: fire partner's melody & hit ring right at 0ms drift
            // while real partner packets reconcile by exact `noteId` (unless partner has gone AFK > 4.8s).
            const partnerActive =
              this.partnerLastPacketAt === 0 || performance.now() - this.partnerLastPacketAt < 4800;
            if (partnerActive) {
              this.completePartnerNote(n, 'PERFECT', true);
              stateChanged = true;
            } else if (this.songTime > n.timeSec + wins.lateGood) {
              n.state = 'missed';
              if (this.catAssist && !n.audioFired) {
                n.audioFired = true;
                this.fireAudioNotes(n.audioNotes, 'cat', 0.72);
              }
              stateChanged = true;
            }
          }
        }
      } else if (n.state === 'pending' && this.songTime > n.timeSec + wins.lateGood) {
        n.state = 'missed';
        this.miss += 1;
        this.localMiss += 1;
        this.combo = 0;
        this.localCombo = 0;
        this.coop?.onLocalLaneMiss?.(n.lane, n.id, this.getCurrentAccuracyRounded());
        this.perf.stepIndex = Math.max(this.perf.stepIndex, n.stepIndex + 1);
        if (this.catAssist) {
          if (!n.audioFired) {
            n.audioFired = true;
            this.fireAudioNotes(n.audioNotes, 'cat', 0.80);
          }
          this.setJudgeFeedback('MISS', pt('judgeCatAssist'));
        } else {
          this.setJudgeFeedback('MISS', '');
        }
        stateChanged = true;
      }
    }

    this.perf.sheetProgress = clamp(this.songTime / Math.max(0.1, this.chart.durationSec), 0, 1);

    if (this.songTime >= this.chart.durationSec) {
      this.finished = true;
      this.releaseAllPartnerHolds();
      this.perf.synth.stopVocalStem(0.05);
      this.perf.stepIndex = this.perf.piece.steps.length;
      const snap = this.getSnapshot();
      this.onSnapshot?.(snap);
      this.onUpdate?.(snap);
      this.onFinish?.(snap);
      return;
    }

    if (stateChanged || nowMs - this.lastEmitMs >= 100) {
      this.emitSnapshot(stateChanged);
    }
  }

  private emitSnapshot(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastEmitMs < 90) return;
    this.lastEmitMs = now;
    const snap = this.getSnapshot();
    this.onSnapshot?.(snap);
    this.onUpdate?.(snap);
  }

  private getStaffDockGeom() {
    const w = this.viewW;
    const h = this.viewH;
    const portrait = this.isPortraitTouchMode() && !this.isCompactDesktopMode();
    const dockX = portrait ? 10 : w < 260 ? 6 : 12;
    const dockW = Math.max(120, w - dockX * 2);
    const rawDockH = portrait
      ? Math.min(206, Math.max(176, h * 0.25))
      : h < 260
        ? Math.min(116, Math.max(84, h * 0.36))
        : Math.min(138, Math.max(114, h * 0.305));
    const maxDockH = this.topInset > 0 ? Math.max(76, h - this.topInset - (h < 260 ? 28 : 44)) : Math.max(76, h - 40);
    const dockH = Math.min(rawDockH, maxDockH);
    const bottomPad = portrait ? 22 : h < 260 ? 6 : 10;
    const dockY = Math.max(this.topInset > 0 ? this.topInset + (h < 260 ? 20 : 32) : 20, h - dockH - bottomPad);
    const staffTop = dockY + (portrait ? 30 : Math.min(22, dockH * 0.19));
    const lineGap = portrait ? 16 : Math.min(12.5, Math.max(7.5, (dockH - 46) / 4.2));
    const staffBottom = staffTop + lineGap * 4;
    const staffMidY = staffTop + lineGap * 2;
    const hitX = dockX + (portrait ? 54 : w < 260 ? 34 : 52);
    const rightX = dockX + dockW - (w < 260 ? 8 : 14);
    return { w, h, dockX, dockY, dockW, dockH, staffTop, lineGap, staffBottom, staffMidY, hitX, rightX };
  }

  private getHighwayGeom() {
    const w = this.viewW;
    const h = this.viewH;
    const cx = w * 0.5;
    const compactDesktop = this.isCompactDesktopMode();
    const portrait = this.isPortraitTouchMode() && !compactDesktop;
    if (portrait) {
      // Rhythm Master portrait fullscreen ergonomics:
      // Top ~28% shows unobstructed 3D KuroCat pianist; middle ~56% is a tall silky 4-lane runway;
      // bottom ~16% is 4 huge edge-to-edge thumb touch pads!
      const minTop = this.topInset > 0 ? this.topInset + 18 : 0;
      const yTop = Math.max(minTop, h * 0.285);
      const yHit = Math.max(yTop + 110, h * 0.84);
      const topHalfW = w * 0.305;
      const botHalfW = w * 0.488;
      return {
        w,
        h,
        cx,
        yTop,
        yHit,
        topHalfW,
        botHalfW,
        topLeft: cx - topHalfW,
        botLeft: cx - botHalfW,
        portrait: true,
      };
    }
    const isShortDesktop = h < 280;
    let yTop = h * 0.37;
    let yHit = h * (isShortDesktop ? 0.855 : 0.845);
    if (this.topInset > 0) {
      const minTop = this.topInset + (isShortDesktop ? 12 : 18);
      const availH = Math.max(90, h - this.topInset);
      const capReserve = isShortDesktop
        ? clamp(Math.round(h * 0.145), 26, 40)
        : clamp(Math.round(h * 0.135), 42, 54);
      const minSpan = isShortDesktop ? Math.max(52, Math.round(availH * 0.42)) : 88;
      yHit = isShortDesktop
        ? clamp(h - capReserve, minTop + 44, Math.max(minTop + 44, h - 24))
        : Math.max(minTop + minSpan, h - capReserve);
      const idealTop = this.topInset + availH * (h < 360 ? 0.20 : 0.25);
      yTop = clamp(idealTop, minTop, Math.max(minTop, yHit - minSpan));
    }
    const topHalfW =
      w < 280
        ? Math.max(36, Math.min(w * 0.34, w * 0.5 - 12, 152))
        : Math.min(w * 0.31, 152);
    const botHalfW =
      w < 280
        ? Math.max(44, Math.min(w * 0.46, w * 0.5 - 6))
        : Math.min(w * 0.46, 226);
    return {
      w,
      h,
      cx,
      yTop,
      yHit,
      topHalfW,
      botHalfW,
      topLeft: cx - topHalfW,
      botLeft: cx - botHalfW,
      portrait: false,
    };
  }

  /** Anchor for desktop judgment & prompt popups tucked cleanly to the right of the cat's head */
  private getDesktopHeadRightAnchor(w: number, headBottomY: number, safeTopY: number): { x: number; y: number; maxW: number } {
    const cx = w * 0.5;
    const rightBound = Math.max(24, w - 10);
    const slotLeft = Math.min(Math.max(10, rightBound - 44), cx + Math.max(42, w * 0.155));
    const maxW = Math.max(44, rightBound - slotLeft);
    const rawX = slotLeft + maxW * 0.48;
    const minX = Math.min(cx, maxW * 0.5 + 8);
    const maxX = Math.max(minX, w - maxW * 0.5 - 8);
    const x = clamp(rawX, minX, maxX);
    const rawY = this.topInset > 0
      ? this.topInset + (headBottomY - this.topInset) * 0.48
      : headBottomY * 0.56;
    const y = Math.max(safeTopY + 10, Math.min(headBottomY - 20, rawY));
    return { x, y, maxW };
  }

  private projZ(z: number, g: ReturnType<PianoRhythmEngine['getHighwayGeom']>): { y: number; halfW: number; scale: number } {
    const c = clamp(z, -0.05, 1.18);
    const p = c <= 0 ? c * 0.65 : Math.pow(c, 1.16);
    const y = g.yTop + (g.yHit - g.yTop) * p;
    const halfW = g.topHalfW + (g.botHalfW - g.topHalfW) * p;
    const scale = halfW / g.botHalfW;
    return { y, halfW, scale };
  }

  private render(nowMs: number): void {
    if (this.laneCount === 2) {
      this.renderStaffScroll(nowMs);
    } else {
      this.renderHighway(nowMs);
    }
  }

  // ===========================================================================
  // 2K MUSE DASH / TAIKO LUXURY HORIZONTAL 5-LINE MUSICAL STAFF SCROLL RENDERER
  // ===========================================================================
  private renderStaffScroll(nowMs: number): void {
    const ctx = this.ctx;
    const d = this.getStaffDockGeom();
    ctx.clearRect(0, 0, d.w, d.h);

    // 100% CONSTANT LINEAR SCROLL SPEED (effortless peripheral reading!)
    const leadSec = 1.95 / this.speedMult;
    const travelPx = Math.max(120, d.rightX - d.hitX);
    const pxPerSec = travelPx / leadSec;

    // 1) Luxury Smoked-Glass Dock Card along the bottom 30% (top 68% 3D cat + grand piano 100% unobstructed!)
    ctx.save();
    this.roundRect(ctx, d.dockX, d.dockY, d.dockW, d.dockH, 16);
    const cardGrad = ctx.createLinearGradient(0, d.dockY, 0, d.dockY + d.dockH);
    cardGrad.addColorStop(0, 'rgba(17, 16, 26, 0.84)');
    cardGrad.addColorStop(1, 'rgba(11, 10, 18, 0.94)');
    ctx.fillStyle = cardGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(232, 199, 123, 0.34)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Clip interior scroll cleanly inside dock card
    ctx.save();
    this.roundRect(ctx, d.dockX + 1, d.dockY + 1, d.dockW - 2, d.dockH - 2, 15);
    ctx.clip();

    // Subtle upper/lower dual-color lane aura inside staff (Gold upper half / Ice-Blue lower half!)
    const flGold = this.laneFlash[1] ?? 0;
    const flBlue = this.laneFlash[0] ?? 0;
    const topBand = ctx.createLinearGradient(d.hitX - 30, 0, d.rightX, 0);
    topBand.addColorStop(0, `rgba(253, 224, 71, ${(0.05 + flGold * 0.16).toFixed(3)})`);
    topBand.addColorStop(1, 'rgba(253, 224, 71, 0)');
    ctx.fillStyle = topBand;
    ctx.fillRect(d.dockX, d.dockY, d.dockW, d.staffMidY - d.dockY);

    const botBand = ctx.createLinearGradient(d.hitX - 30, 0, d.rightX, 0);
    botBand.addColorStop(0, `rgba(56, 189, 248, ${(0.05 + flBlue * 0.16).toFixed(3)})`);
    botBand.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = botBand;
    ctx.fillRect(d.dockX, d.staffMidY, d.dockW, d.dockY + d.dockH - d.staffMidY);

    // 2) 5 Luminous Champagne-Gold Horizontal Musical Staff Lines
    const staveGrad = ctx.createLinearGradient(d.dockX + 10, 0, d.rightX, 0);
    staveGrad.addColorStop(0, 'rgba(232, 199, 123, 0.18)');
    staveGrad.addColorStop(0.14, 'rgba(253, 224, 71, 0.62)');
    staveGrad.addColorStop(0.86, 'rgba(232, 199, 123, 0.36)');
    staveGrad.addColorStop(1, 'rgba(232, 199, 123, 0.08)');
    ctx.strokeStyle = staveGrad;
    ctx.lineWidth = 1.15;
    for (let i = 0; i < 5; i++) {
      const y = d.staffTop + i * d.lineGap;
      ctx.beginPath();
      ctx.moveTo(d.dockX + 10, y);
      ctx.lineTo(d.rightX, y);
      ctx.stroke();
    }

    // 3) Scrolling Measure / Beat Barlines (Right -> Left)
    if (this.chart) {
      for (const bl of this.chart.beatLines) {
        const dt = bl.timeSec - this.songTime;
        if (dt < -0.15) continue;
        if (dt > leadSec + 0.1) break;
        const x = d.hitX + dt * pxPerSec;
        if (x < d.dockX + 8 || x > d.rightX) continue;
        ctx.strokeStyle = bl.isMeasure ? 'rgba(232, 199, 123, 0.30)' : 'rgba(232, 199, 123, 0.10)';
        ctx.lineWidth = bl.isMeasure ? 1.15 : 0.75;
        ctx.beginPath();
        ctx.moveTo(x, d.staffTop);
        ctx.lineTo(x, d.staffBottom);
        ctx.stroke();
      }
    }

    // 4) Glowing Left Target Judgment Ring
    const ringPulse = Math.max(flBlue, flGold);
    ctx.save();
    const tBloom = ctx.createRadialGradient(d.hitX, d.staffMidY, 4, d.hitX, d.staffMidY, 38);
    tBloom.addColorStop(0, `rgba(255, 252, 225, ${(0.42 + ringPulse * 0.4).toFixed(3)})`);
    tBloom.addColorStop(0.5, `rgba(253, 224, 71, ${(0.18 + ringPulse * 0.28).toFixed(3)})`);
    tBloom.addColorStop(1, 'rgba(253, 224, 71, 0)');
    ctx.fillStyle = tBloom;
    ctx.beginPath();
    ctx.arc(d.hitX, d.staffMidY, 38, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(d.hitX, d.staffMidY, 21 + ringPulse * 2.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 18, 30, 0.78)';
    ctx.fill();
    // Lightweight soft outer halo (avoids expensive Canvas2D shadowBlur Gaussian passes every frame)
    ctx.strokeStyle = flBlue > flGold ? 'rgba(125, 211, 252, 0.30)' : 'rgba(253, 224, 71, 0.30)';
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.strokeStyle = flBlue > flGold ? '#bae6fd' : '#fef08a';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(d.hitX, d.staffMidY, 15.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = '900 20px "Segoe UI Symbol", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fffbeb';
    ctx.fillText('♪', d.hitX, d.staffMidY + 1);
    ctx.restore();

    // 5) Render Gliding Jewel Orbs (Right -> Left!)
    if (this.chart) {
      const visibleNotes: RhythmNote[] = [];
      for (const n of this.chart.notes) {
        if (n.state === 'done' || n.state === 'missed') continue;
        const tailTime = n.timeSec + n.holdSec;
        if (tailTime < this.songTime - 0.18) continue;
        if (n.timeSec > this.songTime + leadSec + 0.12) break;
        visibleNotes.push(n);
      }

      // Track chord groups so dual-hand accents render as ONE iconic dual-ring big orb (`合`)!
      const drawnChordGroups = new Set<number>();

      // Draw from right-to-left (farthest first so closest approaching note always sits cleanly on top!)
      for (let idx = visibleNotes.length - 1; idx >= 0; idx--) {
        const n = visibleNotes[idx];
        const headT = n.state === 'holding' ? Math.max(this.songTime, n.timeSec) : n.timeSec;
        const x = d.hitX + (headT - this.songTime) * pxPerSec;
        if (x < d.dockX - 24 || x > d.rightX + 26) continue;

        const isLeft = n.lane === 0;
        const fadeIn = clamp((d.rightX + 14 - x) / 36, 0.15, 1);

        if (n.isChord && n.chordGroupId > 0) {
          if (drawnChordGroups.has(n.chordGroupId)) continue;
          drawnChordGroups.add(n.chordGroupId);
          const y = d.staffMidY;
          ctx.save();
          ctx.globalAlpha = fadeIn;
          // Outer Ice-Blue Ring + Inner Champagne-Gold Core (`合`)
          ctx.beginPath();
          ctx.arc(x, y, 18, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.28)';
          ctx.lineWidth = 6.5;
          ctx.stroke();
          ctx.strokeStyle = '#7dd3fc';
          ctx.lineWidth = 2.8;
          ctx.stroke();

          const gOrb = ctx.createLinearGradient(0, y - 14, 0, y + 14);
          gOrb.addColorStop(0, '#ffffff');
          gOrb.addColorStop(0.45, '#fde047');
          gOrb.addColorStop(1, '#c88a18');
          ctx.beginPath();
          ctx.arc(x, y, 14, 0, Math.PI * 2);
          ctx.fillStyle = gOrb;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          ctx.font = '900 11px "Microsoft YaHei UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#1e1204';
          ctx.fillText(pt('orbChordGlyph'), x, y + 0.5);
          ctx.restore();
          continue;
        }

        // Musical vertical Y on the 5-line staff: Gold sits cleanly on upper half, Blue on lower half!
        const y = isLeft
          ? d.staffMidY + 8 + (1 - n.pitchNorm) * 14
          : d.staffMidY - 8 - n.pitchNorm * 14;

        // 5a) Hold Tail extending smoothly to the RIGHT behind long notes + crisp beat End-Cap!
        if (n.holdSec > 0) {
          const tailX = d.hitX + (n.timeSec + n.holdSec - this.songTime) * pxPerSec;
          const tailW = Math.max(0, tailX - x);
          if (tailW > 4) {
            ctx.save();
            ctx.globalAlpha = fadeIn;
            const tGrad = ctx.createLinearGradient(x, 0, tailX, 0);
            if (isLeft) {
              tGrad.addColorStop(0, n.state === 'holding' ? 'rgba(224, 242, 254, 0.94)' : 'rgba(56, 189, 248, 0.86)');
              tGrad.addColorStop(1, 'rgba(56, 189, 248, 0.48)');
            } else {
              tGrad.addColorStop(0, n.state === 'holding' ? 'rgba(254, 249, 195, 0.94)' : 'rgba(250, 204, 21, 0.86)');
              tGrad.addColorStop(1, 'rgba(245, 158, 11, 0.48)');
            }
            this.roundRect(ctx, x, y - 7.5, tailW + 7, 15, 7.5);
            ctx.fillStyle = tGrad;
            ctx.fill();
            ctx.strokeStyle = isLeft ? 'rgba(186, 230, 253, 0.82)' : 'rgba(254, 240, 138, 0.82)';
            ctx.lineWidth = 1.3;
            ctx.stroke();

            // Crisp glowing tail end-cap marking exact beat release moment
            if (tailX <= d.rightX + 8) {
              ctx.beginPath();
              ctx.arc(tailX, y, 6.2, 0, Math.PI * 2);
              ctx.fillStyle = isLeft ? '#e0f2fe' : '#fffbeb';
              ctx.fill();
              ctx.strokeStyle = isLeft ? '#38bdf8' : '#f59e0b';
              ctx.lineWidth = 1.6;
              ctx.stroke();
            }
            ctx.restore();
          }
        }

        // 5b) Jewel-like Circular Note Orb (Ice-Blue L vs Champagne-Gold R!)
        ctx.save();
        ctx.globalAlpha = fadeIn;
        const r = 13.5;
        ctx.beginPath();
        ctx.arc(x, y, r + 3.2, 0, Math.PI * 2);
        ctx.fillStyle = isLeft ? 'rgba(56, 189, 248, 0.24)' : 'rgba(253, 224, 71, 0.24)';
        ctx.fill();
        const oGrad = ctx.createLinearGradient(0, y - r, 0, y + r);
        if (isLeft) {
          oGrad.addColorStop(0, '#e0f2fe');
          oGrad.addColorStop(0.5, '#38bdf8');
          oGrad.addColorStop(1, '#0284c7');
        } else {
          oGrad.addColorStop(0, '#fff9d6');
          oGrad.addColorStop(0.5, '#f6c750');
          oGrad.addColorStop(1, '#c6891b');
        }
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = oGrad;
        ctx.fill();
        ctx.strokeStyle = isLeft ? '#e0f2fe' : '#fffbeb';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        const orbKeys = get2KOrbKeys(this.keymap);
        const orbGlyph = isLeft ? orbKeys.left[n.subKeySlot] : orbKeys.right[n.subKeySlot];
        ctx.font = this.keymap === 'wasd' ? '900 14px "Segoe UI Symbol", "Segoe UI", sans-serif' : '900 12px ui-monospace, Consolas, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isLeft ? '#072238' : '#261703';
        ctx.fillText(orbGlyph, x, y + 0.5);
        ctx.restore();
      }
    }

    // 6) Hit Shockwave Rings & Sparks at the Left Judgment Ring
    for (const hr of this.hitRings) {
      const t = hr.age / hr.life;
      const radius = 20 + t * 30;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.9;
      ctx.strokeStyle = hr.color;
      ctx.lineWidth = 2.6 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.arc(d.hitX, d.staffMidY, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    for (const sp of this.sparks) {
      const a = clamp(1 - sp.age / sp.life, 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size * (0.4 + 0.6 * a), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 7) Sleek Interactive Footer inside Dock (direct D/F & J/K, Q/W & E/R, or WASD/Arrows pills!)
    const hudScale2k = clamp(d.w / 380, 0.56, 1.0);
    const compact2k = d.dockW < 230;
    const pillPadX = compact2k ? 6 : 10;
    const pillH = compact2k ? 18 : 21;
    const footY = d.dockY + d.dockH - pillH - (compact2k ? 4 : 6);
    const pillW = compact2k
      ? Math.max(54, Math.min(112, (d.dockW - pillPadX * 2 - 6) * 0.48))
      : Math.min(126, (d.dockW - 34) * 0.36);
    const footFontPx = compact2k ? 9.5 : 11;
    const orbKeys = get2KOrbKeys(this.keymap);
    const leftKeysStr = this.keymap === 'wasd' ? '←↓ (A/S)' : `${orbKeys.left[0]} / ${orbKeys.left[1]}`;
    const rightKeysStr = this.keymap === 'wasd' ? '↑→ (W/D)' : `${orbKeys.right[0]} / ${orbKeys.right[1]}`;
    const allKeysCompact = this.keymap === 'wasd' ? pt('kmArrowsCompact') : `${orbKeys.left[0]}${orbKeys.left[1]}/${orbKeys.right[0]}${orbKeys.right[1]}`;

    // Left Blue Pill
    const leftLit = this.laneDown[0] || flBlue > 0.36;
    ctx.save();
    this.roundRect(ctx, d.dockX + pillPadX, footY, pillW, pillH, 999);
    ctx.fillStyle = leftLit ? '#38bdf8' : 'rgba(12, 26, 40, 0.86)';
    ctx.fill();
    ctx.strokeStyle = leftLit ? '#e0f2fe' : 'rgba(125, 211, 252, 0.50)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.font = `800 ${footFontPx}px "Microsoft YaHei UI", ui-monospace, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = leftLit ? '#061a2b' : '#bae6fd';
    ctx.fillText(`● ${pt('hudBlue')} ${leftKeysStr}`, d.dockX + pillPadX + pillW * 0.5, footY + pillH * 0.52, Math.max(30, pillW - 8));
    ctx.restore();

    // Right Gold Pill
    const rightLit = this.laneDown[1] || flGold > 0.36;
    const rightPillX = d.dockX + d.dockW - pillPadX - pillW;
    ctx.save();
    this.roundRect(ctx, rightPillX, footY, pillW, pillH, 999);
    ctx.fillStyle = rightLit ? '#facc15' : 'rgba(28, 22, 12, 0.86)';
    ctx.fill();
    ctx.strokeStyle = rightLit ? '#fffbeb' : 'rgba(232, 199, 123, 0.50)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.font = `800 ${footFontPx}px "Microsoft YaHei UI", ui-monospace, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = rightLit ? '#1c1304' : '#fde68a';
    ctx.fillText(`● ${pt('hudGold')} ${rightKeysStr}`, rightPillX + pillW * 0.5, footY + pillH * 0.52, Math.max(30, pillW - 8));
    ctx.restore();

    // Center micro-hint
    const centerGap = Math.max(0, rightPillX - (d.dockX + pillPadX + pillW) - 8);
    if (centerGap >= 46) {
      ctx.save();
      ctx.font = '700 10px "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(196, 186, 170, 0.82)';
      const midHint =
        this.combo >= 3
          ? centerGap < 86
            ? `🔥 ${this.combo}C`
            : `🔥 ${this.combo} COMBO`
          : centerGap < 126
            ? allKeysCompact
            : pt('hudTapOrPress', undefined, { keys: allKeysCompact });
      ctx.fillText(midHint, d.dockX + d.dockW * 0.5, footY + pillH * 0.52, centerGap);
      ctx.restore();
    }

    // End dock clip
    ctx.restore();

    // 8) Floating Judgment Pop & Lead-in Prompt:
    //    - Desktop (!portrait): centered & clamped on narrow windows (<320px), tucked right of cat's head on wide
    //    - Portrait mobile: centered right above the Staff Dock
    const portrait2k = this.isPortraitTouchMode() && !this.isCompactDesktopMode();
    const isNarrowDesktop2k = !portrait2k && d.w < 320;
    const safeTopY = this.topInset > 0 ? this.topInset + 14 : 16;
    const headBottom2k = Math.min(d.dockY - 12, Math.max(safeTopY + 56, d.h * 0.36));
    const headRight2k = this.getDesktopHeadRightAnchor(d.w, headBottom2k, safeTopY);

    // 2K Co-op persistent compact side badge + opening side & keybind spotlight pill
    if (this.coop?.enabled) {
      const isHost = this.coop.role === 'host';
      const partnerNick = this.coop.partnerNick;
      const compactTag2k = !portrait2k && d.w < 290;
      const shortNick2k =
        d.w < 240 && partnerNick.length > 4
          ? `${partnerNick.slice(0, 4)}…`
          : partnerNick;
      const partnerStats =
        this.partnerLiveAcc !== null
          ? compactTag2k
            ? `·${this.partnerLiveAcc}%`
            : ` · ${this.partnerLiveAcc}%${this.partnerLiveCombo >= 3 ? ` · ${this.partnerLiveCombo}🔥` : ''}`
          : '';
      const badgeY = Math.max(safeTopY + 2, d.dockY - Math.round(12 * hudScale2k));
      const draw2kSideBadge = (
        anchorLeft: boolean,
        text: string,
        isMine: boolean,
        isBlue: boolean,
      ) => {
        ctx.save();
        const fontPx = isMine
          ? clamp(10.5 * hudScale2k, 8, 10.5)
          : clamp(9.5 * hudScale2k, 7.5, 9.5);
        ctx.font = isMine
          ? `900 ${fontPx.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`
          : `700 ${fontPx.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        const h = isMine ? clamp(20 * hudScale2k, 14, 20) : clamp(17 * hudScale2k, 13, 17);
        const padX = Math.round((isMine ? 14 : 11) * hudScale2k);
        const maxW = Math.max(54, Math.floor(d.dockW * 0.46));
        const w = Math.min(maxW, ctx.measureText(text).width + padX);
        const bx = anchorLeft ? d.dockX + 4 : d.dockX + d.dockW - 4 - w;
        const by = badgeY - h * 0.5;
        if (isMine) {
          this.roundRect(ctx, bx - 1.5, by - 1.5, w + 3, h + 3, (h + 3) * 0.5);
          ctx.fillStyle = isBlue ? 'rgba(56, 189, 248, 0.24)' : 'rgba(250, 204, 21, 0.24)';
          ctx.fill();
        }
        this.roundRect(ctx, bx, by, w, h, h * 0.5);
        ctx.fillStyle = isMine
          ? isBlue
            ? 'rgba(8, 34, 58, 0.92)'
            : 'rgba(46, 32, 8, 0.92)'
          : isBlue
            ? 'rgba(12, 22, 34, 0.72)'
            : 'rgba(28, 22, 12, 0.72)';
        ctx.fill();
        ctx.strokeStyle = isMine
          ? isBlue
            ? 'rgba(56, 189, 248, 0.90)'
            : 'rgba(250, 204, 21, 0.90)'
          : isBlue
            ? 'rgba(125, 211, 252, 0.34)'
            : 'rgba(253, 224, 71, 0.34)';
        ctx.lineWidth = isMine ? 1.4 : 1;
        ctx.stroke();
        ctx.fillStyle = isMine
          ? isBlue
            ? '#e0f2fe'
            : '#fef9c3'
          : isBlue
            ? 'rgba(186, 230, 253, 0.78)'
            : 'rgba(254, 240, 138, 0.78)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + w * 0.5, badgeY + 0.5, Math.max(20, w - 8));
        ctx.restore();
      };

      const mySideText = compactTag2k
        ? isHost
          ? '⭐ 你·左'
          : '⭐ 你·右'
        : isHost
          ? '⭐ 你在左侧'
          : '⭐ 你在右侧';
      draw2kSideBadge(isHost, mySideText, true, isHost);
      if (d.dockW >= 164) {
        const partnerSideText = compactTag2k
          ? `${shortNick2k}${partnerStats}`
          : `🐾 ${partnerNick}${partnerStats}`;
        draw2kSideBadge(!isHost, partnerSideText, false, !isHost);
      }

      if (this.songTime < 4.0 && !this.paused && !this.finished) {
        const fadeOut = this.songTime <= 3.2 ? 1 : clamp(1 - (this.songTime - 3.2) / 0.8, 0, 1);
        const pulse = 0.90 + 0.10 * Math.sin(nowMs * 0.008);
        const keyHint =
          this.keymap === 'qwer'
            ? '蓝球 Q/W  ·  金球 E/R'
            : this.keymap === 'wasd'
              ? '蓝球 A/S (←↓)  ·  金球 W/D (↑→)'
              : '蓝球 D/F  ·  金球 J/K';
        const line1 = compactTag2k
          ? isHost
            ? '👈 左侧 · 2K合奏'
            : '👉 右侧 · 2K合奏'
          : isHost
            ? '👈 你在左侧 · 2K同谱合奏'
            : '👉 你在右侧 · 2K同谱合奏';
        const f1 = clamp(11.5 * hudScale2k, 8.5, 11.5);
        const f2 = clamp(10.5 * hudScale2k, 8, 10.5);
        ctx.save();
        ctx.globalAlpha = clamp(fadeOut * pulse, 0, 1);
        ctx.font = `900 ${f1.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        const w1 = ctx.measureText(line1).width;
        ctx.font = `800 ${f2.toFixed(1)}px ui-monospace, Consolas, "Microsoft YaHei UI", sans-serif`;
        const w2 = ctx.measureText(keyHint).width;
        const pw = Math.min(Math.max(100, d.w - 14), Math.max(w1, w2) + Math.round(22 * hudScale2k));
        const ph = Math.max(28, Math.round(40 * hudScale2k));
        const px = d.w * 0.5 - pw * 0.5;
        const py = Math.max(safeTopY + 2, Math.min(d.dockY - ph - 22, safeTopY + 4));
        this.roundRect(ctx, px - 2, py - 2, pw + 4, ph + 4, 12);
        ctx.fillStyle = isHost ? 'rgba(56, 189, 248, 0.22)' : 'rgba(250, 204, 21, 0.22)';
        ctx.fill();
        this.roundRect(ctx, px, py, pw, ph, 10);
        ctx.fillStyle = isHost ? 'rgba(8, 28, 48, 0.92)' : 'rgba(42, 30, 8, 0.92)';
        ctx.fill();
        ctx.strokeStyle = isHost ? 'rgba(56, 189, 248, 0.92)' : 'rgba(250, 204, 21, 0.92)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `900 ${f1.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        ctx.fillStyle = isHost ? '#bae6fd' : '#fef08a';
        ctx.fillText(line1, d.w * 0.5, py + ph * 0.33, pw - 10);
        ctx.font = `800 ${f2.toFixed(1)}px ui-monospace, Consolas, "Microsoft YaHei UI", sans-serif`;
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(keyHint, d.w * 0.5, py + ph * 0.72, pw - 10);
        ctx.restore();
      }
    }

    if (this.songTime < -0.08 && !this.paused && !this.finished && !this.coop?.enabled) {
      const pulse = 0.72 + 0.28 * Math.sin(nowMs * 0.009);
      ctx.save();
      ctx.globalAlpha = pulse;
      if (!portrait2k) {
        const line1 = `${getDifficultyLabel(this.difficulty)} · ${pt('lane2kChip')}`;
        const line2 = `${pt('hudBlue')} ${leftKeysStr} | ${pt('hudGold')} ${rightKeysStr}`;
        const f1 = clamp(11 * hudScale2k, 8.5, 11);
        const f2 = clamp(10.5 * hudScale2k, 8, 10.5);
        ctx.font = `800 ${f1.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        const w1 = ctx.measureText(line1).width;
        ctx.font = `700 ${f2.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        const w2 = ctx.measureText(line2).width;
        const maxPromptW = isNarrowDesktop2k
          ? Math.max(84, d.w - 16)
          : Math.min(headRight2k.maxW, Math.max(84, d.w - 16));
        const pillW = Math.min(maxPromptW, Math.max(w1, w2) + Math.round(18 * hudScale2k));
        const pillH2 = Math.max(26, Math.round(38 * hudScale2k));
        const rawPx = isNarrowDesktop2k ? d.w * 0.5 : headRight2k.x;
        const px = clamp(rawPx, pillW * 0.5 + 8, Math.max(pillW * 0.5 + 8, d.w - pillW * 0.5 - 8));
        const py = isNarrowDesktop2k
          ? Math.max(safeTopY + pillH2 * 0.5 + 4, Math.min(d.dockY - pillH2 * 0.5 - 8, (safeTopY + d.dockY) * 0.5))
          : headRight2k.y;
        const lineOff = Math.max(5.5, Math.round(8 * hudScale2k));
        ctx.fillStyle = 'rgba(13, 14, 22, 0.84)';
        ctx.strokeStyle = 'rgba(245, 206, 128, 0.44)';
        ctx.lineWidth = 1;
        this.roundRect(ctx, px - pillW * 0.5, py - pillH2 * 0.5, pillW, pillH2, 9);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 ${f1.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        ctx.fillStyle = '#fde68a';
        ctx.fillText(line1, px, py - lineOff, Math.max(40, pillW - 10));
        ctx.font = `700 ${f2.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(line2, px, py + lineOff, Math.max(40, pillW - 10));
      } else {
        ctx.font = `800 ${d.w < 380 ? 11.5 : 13}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = 'rgba(0,0,0,0.82)';
        ctx.fillStyle = '#fde68a';
        const promptTxt = `${getDifficultyLabel(this.difficulty)} ${pt('lane2kLabel')} · ${pt('hudBlue')} ${leftKeysStr} · ${pt('hudGold')} ${rightKeysStr}`;
        const promptY2k = Math.max(safeTopY, d.dockY - 14);
        ctx.strokeText(promptTxt, d.w * 0.5, promptY2k, d.w - 20);
        ctx.fillText(promptTxt, d.w * 0.5, promptY2k, d.w - 20);
      }
      ctx.restore();
    } else if (this.lastJudge && nowMs - this.lastJudgeAt < 720) {
      const age = (nowMs - this.lastJudgeAt) / 720;
      const popScale = age < 0.14 ? 0.86 + (age / 0.14) * 0.24 : 1.1 - Math.min(0.1, (age - 0.14) * 0.18);
      const alpha = age > 0.68 ? 1 - (age - 0.68) / 0.32 : 1;
      const mainFontPx2k = portrait2k ? 19 : Math.max(12, Math.round(19 * hudScale2k));
      const subFontPx2k = portrait2k ? 11 : Math.max(8.5, Math.round(11.5 * hudScale2k));
      const maxTextW = portrait2k
        ? Math.max(80, d.w - 24)
        : isNarrowDesktop2k
          ? Math.max(80, d.w - 18)
          : Math.max(80, Math.min(headRight2k.maxW, d.w - 18));
      const subText =
        this.combo >= 2
          ? `${this.combo} COMBO${this.lastJudgeSub ? ' · ' + this.lastJudgeSub : ''}`
          : this.lastJudgeSub;

      ctx.save();
      ctx.font = `900 ${mainFontPx2k}px "Segoe UI", system-ui, sans-serif`;
      const mainW = ctx.measureText(this.lastJudge).width;
      let subW = 0;
      if (this.combo >= 2 || this.lastJudgeSub) {
        ctx.font = `800 ${subFontPx2k}px "Microsoft YaHei UI", sans-serif`;
        subW = ctx.measureText(subText).width;
      }
      const halfW = Math.min(maxTextW, Math.max(mainW, subW)) * 0.5 * popScale;
      const rawJx = portrait2k
        ? d.hitX + 26
        : isNarrowDesktop2k
          ? d.w * 0.5
          : headRight2k.x;
      const minJx = Math.min(d.w * 0.5, halfW + 8);
      const maxJx = Math.max(minJx, d.w - halfW - 8);
      const jx = clamp(rawJx, minJx, maxJx);
      const yPop = portrait2k
        ? Math.max(safeTopY + 4, d.dockY - 22 - age * 7)
        : isNarrowDesktop2k
          ? Math.max(safeTopY + 14, Math.min(d.dockY - 30, (safeTopY + d.dockY) * 0.48)) - age * 6
          : Math.max(safeTopY + 4, headRight2k.y - age * 7);

      ctx.translate(jx, yPop);
      ctx.scale(popScale, popScale);
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      let fill = '#fef08a';
      if (this.lastJudge === 'GREAT') {
        fill = '#f6c75e';
      } else if (this.lastJudge === 'GOOD') {
        fill = '#e2dccd';
      } else if (this.lastJudge === 'MISS') {
        fill = this.catAssist ? '#fbbf24' : '#f87171';
      }

      ctx.font = `900 ${mainFontPx2k}px "Segoe UI", system-ui, sans-serif`;
      ctx.lineWidth = portrait2k ? 3.8 : Math.max(2.4, 3.8 * hudScale2k);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.strokeText(this.lastJudge, 0, 0, maxTextW);
      ctx.fillStyle = fill;
      ctx.fillText(this.lastJudge, 0, 0, maxTextW);

      if (this.combo >= 2 || this.lastJudgeSub) {
        const subY = portrait2k ? 17 : Math.max(12, Math.round(17 * hudScale2k));
        ctx.font = `800 ${subFontPx2k}px "Microsoft YaHei UI", sans-serif`;
        ctx.lineWidth = portrait2k ? 3 : Math.max(2.0, 3 * hudScale2k);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.84)';
        ctx.strokeText(subText, 0, subY, maxTextW);
        ctx.fillStyle = this.combo >= 25 ? '#fef08a' : '#f3e8d0';
        ctx.fillText(subText, 0, subY, maxTextW);
      }
      ctx.restore();
    }

    // 9) Paused overlay scrim over dock
    if (this.paused && !this.finished) {
      ctx.save();
      this.roundRect(ctx, d.dockX, d.dockY, d.dockW, d.dockH, 16);
      ctx.fillStyle = 'rgba(12, 11, 18, 0.62)';
      ctx.fill();
      ctx.font = `800 ${d.w < 380 ? 12.5 : 14.5}px "Microsoft YaHei UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fde68a';
      const resumeKeys = this.keymap === 'qwer' ? 'Q/W/E/R' : this.keymap === 'wasd' ? pt('kmArrowsCompact') : 'D/F/J/K';
      ctx.fillText(
        pt('hudPaused2k', undefined, { keys: resumeKeys }),
        d.dockX + d.dockW * 0.5,
        d.dockY + d.dockH * 0.5,
        d.dockW - 24,
      );
      ctx.restore();
    }

    ctx.restore();
  }

  // ===========================================================================
  // 4K / 6K 3D-PERSPECTIVE STARLIGHT HIGHWAY RENDERER
  // ===========================================================================
  private renderHighway(nowMs: number): void {
    const ctx = this.ctx;
    const g = this.getHighwayGeom();
    ctx.clearRect(0, 0, g.w, g.h);

    const leadSec = (g.portrait ? 1.48 : 1.28) / this.speedMult;
    const lanes = this.laneCount;
    const isCoopSplit = Boolean(this.coop?.enabled && lanes >= 4);
    const halfLanes = lanes / 2;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(g.cx - g.topHalfW, g.yTop);
    ctx.lineTo(g.cx + g.topHalfW, g.yTop);
    ctx.lineTo(g.cx + g.botHalfW, g.yHit + 12);
    ctx.lineTo(g.cx - g.botHalfW, g.yHit + 12);
    ctx.closePath();

    const deckGrad = ctx.createLinearGradient(0, g.yTop, 0, g.yHit + 12);
    if (g.portrait) {
      deckGrad.addColorStop(0, 'rgba(10, 9, 17, 0.58)');
      deckGrad.addColorStop(0.14, 'rgba(13, 12, 22, 0.80)');
      deckGrad.addColorStop(0.74, 'rgba(16, 15, 26, 0.88)');
      deckGrad.addColorStop(1, 'rgba(20, 17, 30, 0.95)');
    } else {
      deckGrad.addColorStop(0, 'rgba(14, 13, 22, 0.05)');
      deckGrad.addColorStop(0.20, 'rgba(15, 14, 24, 0.56)');
      deckGrad.addColorStop(0.75, 'rgba(18, 16, 28, 0.80)');
      deckGrad.addColorStop(1, 'rgba(22, 18, 30, 0.90)');
    }
    ctx.fillStyle = deckGrad;
    ctx.fill();

    // Sleek Rhythm Master horizon seam separating the top 3D KuroCat stage from the 4-lane runway
    if (g.portrait) {
      const hGrad = ctx.createLinearGradient(g.cx - g.topHalfW - 22, 0, g.cx + g.topHalfW + 22, 0);
      hGrad.addColorStop(0, 'rgba(125, 211, 252, 0)');
      hGrad.addColorStop(0.22, 'rgba(125, 211, 252, 0.42)');
      hGrad.addColorStop(0.5, 'rgba(255, 252, 232, 0.55)');
      hGrad.addColorStop(0.78, 'rgba(253, 224, 71, 0.42)');
      hGrad.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.save();
      ctx.strokeStyle = hGrad;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(g.cx - g.topHalfW - 22, g.yTop);
      ctx.lineTo(g.cx + g.topHalfW + 22, g.yTop);
      ctx.stroke();
      ctx.restore();
    }

    for (let l = 0; l < lanes; l++) {
      const isLeft = this.isLeftHandLane(l);
      const isPartnerLane = isCoopSplit && this.isPartnerCoopLane(l);
      const isMyLane = isCoopSplit && !isPartnerLane;
      const t0 = l / lanes;
      const t1 = (l + 1) / lanes;
      const xTop0 = g.cx - g.topHalfW + g.topHalfW * 2 * t0;
      const xTop1 = g.cx - g.topHalfW + g.topHalfW * 2 * t1;
      const xBot0 = g.cx - g.botHalfW + g.botHalfW * 2 * t0;
      const xBot1 = g.cx - g.botHalfW + g.botHalfW * 2 * t1;

      ctx.beginPath();
      ctx.moveTo(xTop0, g.yTop);
      ctx.lineTo(xTop1, g.yTop);
      ctx.lineTo(xBot1, g.yHit);
      ctx.lineTo(xBot0, g.yHit);
      ctx.closePath();

      const fl = this.laneFlash[l];
      const baseAlpha = isMyLane
        ? 0.068 + fl * 0.26
        : isPartnerLane
          ? (0.032 + fl * 0.24) * (this.laneDown[l] ? 0.78 : 0.52)
          : 0.032 + fl * 0.24;
      const beam = ctx.createLinearGradient(0, g.yTop, 0, g.yHit);
      const topGlow = isMyLane ? 0.022 : 0;
      beam.addColorStop(
        0,
        isLeft ? `rgba(56, 189, 248, ${topGlow.toFixed(3)})` : `rgba(253, 224, 71, ${topGlow.toFixed(3)})`,
      );
      beam.addColorStop(
        0.5,
        isLeft
          ? `rgba(56, 189, 248, ${(baseAlpha * (isMyLane ? 0.48 : 0.42)).toFixed(3)})`
          : `rgba(253, 224, 71, ${(baseAlpha * (isMyLane ? 0.48 : 0.42)).toFixed(3)})`,
      );
      beam.addColorStop(
        1,
        isLeft ? `rgba(125, 211, 252, ${baseAlpha.toFixed(3)})` : `rgba(253, 224, 71, ${baseAlpha.toFixed(3)})`,
      );
      ctx.fillStyle = beam;
      ctx.fill();
    }

    for (let l = 0; l <= lanes; l++) {
      const frac = l / lanes;
      const xTop = g.cx - g.topHalfW + g.topHalfW * 2 * frac;
      const xBot = g.cx - g.botHalfW + g.botHalfW * 2 * frac;
      const isLeftEdge = l === 0;
      const isRightEdge = l === lanes;
      const isCenter = l === halfLanes;
      const railIsPartner =
        isCoopSplit && !isCenter && (this.coop!.role === 'host' ? l > halfLanes : l < halfLanes);
      const railIsMine = isCoopSplit && !isCenter && !railIsPartner;
      const railMult = railIsPartner ? 0.52 : railIsMine ? 1.2 : 1.0;
      const railGrad = ctx.createLinearGradient(0, g.yTop, 0, g.yHit);
      railGrad.addColorStop(0, 'rgba(232, 199, 123, 0.02)');
      if (isLeftEdge) {
        railGrad.addColorStop(0.25, `rgba(125, 211, 252, ${Math.min(0.95, 0.40 * railMult).toFixed(3)})`);
        railGrad.addColorStop(1, `rgba(125, 211, 252, ${Math.min(0.98, 0.68 * railMult).toFixed(3)})`);
      } else if (isRightEdge) {
        railGrad.addColorStop(0.25, `rgba(232, 199, 123, ${Math.min(0.95, 0.42 * railMult).toFixed(3)})`);
        railGrad.addColorStop(1, `rgba(253, 224, 71, ${Math.min(0.98, 0.68 * railMult).toFixed(3)})`);
      } else if (isCenter) {
        railGrad.addColorStop(0.25, `rgba(255, 255, 255, ${isCoopSplit ? '0.38' : '0.28'})`);
        railGrad.addColorStop(1, `rgba(255, 255, 255, ${isCoopSplit ? '0.68' : '0.48'})`);
      } else {
        const col = l < halfLanes ? '125, 211, 252' : '232, 199, 123';
        railGrad.addColorStop(0.25, `rgba(${col}, ${Math.min(0.8, 0.14 * railMult).toFixed(3)})`);
        railGrad.addColorStop(1, `rgba(${col}, ${Math.min(0.9, 0.24 * railMult).toFixed(3)})`);
      }
      ctx.strokeStyle = railGrad;
      ctx.lineWidth = isLeftEdge || isRightEdge
        ? railIsMine
          ? 2.1
          : 1.5
        : isCenter
          ? isCoopSplit
            ? 2.0
            : 1.5
          : railIsMine
            ? 1.2
            : 1;
      ctx.beginPath();
      ctx.moveTo(xTop, g.yTop);
      ctx.lineTo(xBot, g.yHit + 6);
      ctx.stroke();
    }

    if (this.chart) {
      for (const bl of this.chart.beatLines) {
        const dt = bl.timeSec - this.songTime;
        if (dt < -0.05) continue;
        if (dt > leadSec) break;
        const z = 1 - dt / leadSec;
        if (z < 0.04) continue;
        const pr = this.projZ(z, g);
        const alpha = Math.min(1, z * 1.4) * (bl.isMeasure ? 0.22 : 0.08);
        ctx.strokeStyle = `rgba(232, 199, 123, ${alpha.toFixed(3)})`;
        ctx.lineWidth = bl.isMeasure ? 1.15 : 0.75;
        ctx.beginPath();
        ctx.moveTo(g.cx - pr.halfW, pr.y);
        ctx.lineTo(g.cx + pr.halfW, pr.y);
        ctx.stroke();
      }
    }

    const jGrad = ctx.createLinearGradient(g.cx - g.botHalfW, 0, g.cx + g.botHalfW, 0);
    jGrad.addColorStop(0, 'rgba(125, 211, 252, 0.38)');
    jGrad.addColorStop(0.24, '#bae6fd');
    jGrad.addColorStop(0.5, '#ffffff');
    jGrad.addColorStop(0.76, '#fef08a');
    jGrad.addColorStop(1, 'rgba(253, 224, 71, 0.38)');
    ctx.save();
    // Crisp zero-blur dual-pass judge bar glow (saves a full-width Gaussian blur pass every frame!)
    ctx.strokeStyle = 'rgba(255, 250, 220, 0.24)';
    ctx.lineWidth = 9.5;
    ctx.beginPath();
    ctx.moveTo(g.cx - g.botHalfW - 4, g.yHit);
    ctx.lineTo(g.cx + g.botHalfW + 4, g.yHit);
    ctx.stroke();
    ctx.strokeStyle = jGrad;
    ctx.lineWidth = 3.2;
    ctx.stroke();
    ctx.restore();

    if (this.chart) {
      const visibleNotes: RhythmNote[] = [];
      for (const n of this.chart.notes) {
        if (n.state === 'done' || n.state === 'missed') continue;
        const tailTime = n.timeSec + n.holdSec;
        if (tailTime < this.songTime - 0.18) continue;
        if (n.timeSec > this.songTime + leadSec) break;
        visibleNotes.push(n);
      }

      for (const n of visibleNotes) {
        if (n.holdSec <= 0) continue;
        const tailT = n.timeSec + n.holdSec;
        const zHead = n.state === 'holding' ? 1.0 : clamp(1 - (n.timeSec - this.songTime) / leadSec, 0, 1.06);
        const zTailRaw = 1 - (tailT - this.songTime) / leadSec;
        const zTail = clamp(zTailRaw, 0, 1.01);
        if (zHead <= zTail) continue;

        const isLeft = this.isLeftHandLane(n.lane);
        const pH = this.projZ(zHead, g);
        const pT = this.projZ(zTail, g);
        const laneCenterNorm = (n.lane + 0.5) / lanes;
        const laneHalfNorm = (g.portrait ? 0.30 : 0.27) / lanes;

        const xH0 = g.cx - pH.halfW + pH.halfW * 2 * (laneCenterNorm - laneHalfNorm);
        const xH1 = g.cx - pH.halfW + pH.halfW * 2 * (laneCenterNorm + laneHalfNorm);
        const xT0 = g.cx - pT.halfW + pT.halfW * 2 * (laneCenterNorm - laneHalfNorm);
        const xT1 = g.cx - pT.halfW + pT.halfW * 2 * (laneCenterNorm + laneHalfNorm);

        const alpha = clamp(zHead * 2.4, 0.22, 1);
        const isPartnerNote = isCoopSplit && this.isPartnerCoopLane(n.lane);
        const rGrad = ctx.createLinearGradient(0, pT.y, 0, pH.y);
        if (isLeft) {
          rGrad.addColorStop(0, `rgba(125, 211, 252, ${(0.52 * alpha).toFixed(3)})`);
          rGrad.addColorStop(1, n.state === 'holding' ? 'rgba(224, 242, 254, 0.94)' : `rgba(56, 189, 248, ${(0.78 * alpha).toFixed(3)})`);
        } else {
          rGrad.addColorStop(0, `rgba(253, 224, 71, ${(0.52 * alpha).toFixed(3)})`);
          rGrad.addColorStop(1, n.state === 'holding' ? 'rgba(254, 249, 195, 0.94)' : `rgba(245, 196, 81, ${(0.78 * alpha).toFixed(3)})`);
        }

        ctx.save();
        if (isPartnerNote) {
          ctx.globalAlpha = n.state === 'holding' ? 0.86 : 0.56;
        }
        ctx.beginPath();
        ctx.moveTo(xT0, pT.y);
        ctx.lineTo(xT1, pT.y);
        ctx.lineTo(xH1, pH.y);
        ctx.lineTo(xH0, pH.y);
        ctx.closePath();
        ctx.fillStyle = rGrad;
        ctx.fill();
        ctx.strokeStyle = isLeft
          ? `rgba(224, 242, 254, ${(0.82 * alpha).toFixed(3)})`
          : `rgba(254, 249, 195, ${(0.82 * alpha).toFixed(3)})`;
        ctx.lineWidth = 1.3;
        ctx.stroke();

        // Luminous Rhythm Master center spine running straight down the hold ribbon
        const xCenterT = (xT0 + xT1) * 0.5;
        const xCenterH = (xH0 + xH1) * 0.5;
        ctx.strokeStyle = n.state === 'holding' ? 'rgba(255, 255, 255, 0.92)' : `rgba(255, 255, 255, ${(0.45 * alpha).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.5, 2.4 * pH.scale);
        ctx.beginPath();
        ctx.moveTo(xCenterT, pT.y);
        ctx.lineTo(xCenterH, pH.y);
        ctx.stroke();

        // Crisp glowing Tail End-Cap pill so player can visually lock onto the exact release beat!
        if (zTailRaw >= 0.02 && zTailRaw <= 1.02) {
          const capW = Math.max(12, xT1 - xT0);
          const capH = Math.max(5.5, (g.portrait ? 11.5 : 8.5) * pT.scale);
          this.roundRect(ctx, xT0 - 2, pT.y - capH * 0.5 - 2, capW + 4, capH + 4, capH * 0.5 + 2);
          ctx.fillStyle = isLeft ? 'rgba(125, 211, 252, 0.28)' : 'rgba(253, 224, 71, 0.28)';
          ctx.fill();
          this.roundRect(ctx, xT0, pT.y - capH * 0.5, capW, capH, capH * 0.5);
          ctx.fillStyle = isLeft ? '#e0f2fe' : '#fffbeb';
          ctx.fill();
        }
        ctx.restore();
      }

      const chordMap = new Map<number, RhythmNote[]>();
      for (const n of visibleNotes) {
        if (n.chordGroupId > 0 && n.state === 'pending') {
          const arr = chordMap.get(n.chordGroupId);
          if (arr) arr.push(n);
          else chordMap.set(n.chordGroupId, [n]);
        }
      }
      for (const pair of chordMap.values()) {
        if (pair.length < 2) continue;
        const z = 1 - (pair[0].timeSec - this.songTime) / leadSec;
        if (z < 0.02 || z > 1.08) continue;
        const pr = this.projZ(z, g);
        const x0 = g.cx - pr.halfW + pr.halfW * 2 * ((pair[0].lane + 0.5) / lanes);
        const x1 = g.cx - pr.halfW + pr.halfW * 2 * ((pair[1].lane + 0.5) / lanes);
        const alpha =
          clamp(z * 2.0, 0.12, 0.85) *
          (isCoopSplit && pair.every((pn) => this.isPartnerCoopLane(pn.lane)) ? 0.56 : 1);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.62 * alpha).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.4, 2.4 * pr.scale);
        ctx.beginPath();
        ctx.moveTo(x0, pr.y);
        ctx.lineTo(x1, pr.y);
        ctx.stroke();
      }

      for (const n of visibleNotes) {
        const z = n.state === 'holding' ? 1.0 : 1 - (n.timeSec - this.songTime) / leadSec;
        if (z < 0.01 || z > 1.12) continue;
        const pr = this.projZ(z, g);
        const laneW = (pr.halfW * 2) / lanes;
        const pad = laneW * (g.portrait ? 0.075 : 0.11);
        const nw = Math.min(Math.max(8, laneW - 2), Math.max(12, laneW - pad * 2));
        const x = g.cx - pr.halfW + (n.lane + 0.5) * laneW - nw * 0.5;
        const nh = Math.max(8, (g.portrait ? 22.5 : 14.5) * pr.scale);
        const rad = nh * 0.48;
        const isPartnerNote = isCoopSplit && this.isPartnerCoopLane(n.lane);
        const alpha =
          clamp(z * 2.4, 0.18, 1) *
          (z > 1.02 ? clamp(1 - (z - 1.02) / 0.1, 0.25, 1) : 1) *
          (isPartnerNote ? (n.state === 'holding' ? 0.88 : 0.56) : 1);
        const isLeft = this.isLeftHandLane(n.lane);

        ctx.save();
        ctx.globalAlpha = alpha;
        if (n.isChord || n.state === 'holding') {
          this.roundRect(ctx, x - 3, pr.y - nh * 0.5 - 3, nw + 6, nh + 6, rad + 3);
          ctx.fillStyle = isLeft ? 'rgba(125, 211, 252, 0.26)' : 'rgba(253, 224, 71, 0.26)';
          ctx.fill();
        }
        const nGrad = ctx.createLinearGradient(0, pr.y - nh * 0.5, 0, pr.y + nh * 0.5);
        if (isLeft) {
          if (n.isChord) {
            nGrad.addColorStop(0, '#ffffff');
            nGrad.addColorStop(0.45, '#bae6fd');
            nGrad.addColorStop(1, '#0284c7');
          } else {
            nGrad.addColorStop(0, '#f0f9ff');
            nGrad.addColorStop(0.48, '#5cc8ff');
            nGrad.addColorStop(1, '#0369a1');
          }
        } else {
          if (n.isChord) {
            nGrad.addColorStop(0, '#ffffff');
            nGrad.addColorStop(0.45, '#fef08a');
            nGrad.addColorStop(1, '#d99016');
          } else {
            nGrad.addColorStop(0, '#fff9db');
            nGrad.addColorStop(0.48, '#f4c553');
            nGrad.addColorStop(1, '#ba7e18');
          }
        }
        this.roundRect(ctx, x, pr.y - nh * 0.5, nw, nh, rad);
        ctx.fillStyle = nGrad;
        ctx.fill();

        ctx.strokeStyle = n.isChord ? 'rgba(255, 255, 255, 0.98)' : isLeft ? 'rgba(224, 242, 254, 0.85)' : 'rgba(255, 252, 230, 0.80)';
        ctx.lineWidth = n.isChord ? 1.4 : 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    for (const hr of this.hitRings) {
      const t = hr.age / hr.life;
      const x = g.botLeft + ((hr.lane + 0.5) / lanes) * (g.botHalfW * 2);
      const radius = 12 + t * 34;
      const isLeft = this.isLeftHandLane(hr.lane);
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = hr.color;
      ctx.lineWidth = 2.6 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.ellipse(x, g.yHit, radius, radius * 0.42, 0, 0, Math.PI * 2);
      ctx.stroke();

      const bloom = ctx.createRadialGradient(x, g.yHit, 2, x, g.yHit, 32);
      bloom.addColorStop(0, 'rgba(255, 255, 255, 0.78)');
      bloom.addColorStop(0.45, isLeft ? 'rgba(125, 211, 252, 0.36)' : 'rgba(253, 224, 71, 0.36)');
      bloom.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = bloom;
      ctx.beginPath();
      ctx.arc(x, g.yHit, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const sp of this.sparks) {
      const a = clamp(1 - sp.age / sp.life, 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size * (0.4 + 0.6 * a), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const hudScale = clamp(g.w / 380, 0.56, 1.0);
    const isNarrowDesktop = !g.portrait && g.w < 320;
    const labels = getLaneKeyLabels(lanes, this.keymap);
    const laneBotW = (g.botHalfW * 2) / lanes;
    const capY = g.yHit + (g.portrait ? 8 : isNarrowDesktop ? 6 : 11);
    const rawCapH = g.portrait
      ? Math.min(108, Math.max(66, g.h - capY - 14))
      : Math.min(30, Math.max(22, g.h - capY - 9));
    const capH = g.portrait
      ? rawCapH
      : laneBotW < 34 || isNarrowDesktop
        ? Math.max(17, Math.min(rawCapH, Math.round(26 * hudScale), Math.max(17, g.h - capY - 4)))
        : rawCapH;
    const showTouchPads = g.portrait && (this.topInset > 0 ? this.touchPreferred : this.touchPreferred || g.w <= 560);
    let capGap = g.portrait ? 6 : Math.min(10, Math.max(5, laneBotW * 0.14));
    if (!g.portrait && laneBotW < 34) {
      capGap = Math.max(2, Math.min(capGap, laneBotW * 0.1));
    }
    const capRadius = g.portrait ? 14 : Math.max(4.5, Math.min(8, Math.round(8 * hudScale)));
    for (let l = 0; l < lanes; l++) {
      const cxLane = g.botLeft + (l + 0.5) * laneBotW;
      const capW = !g.portrait && laneBotW < 34
        ? Math.max(14, laneBotW - capGap)
        : Math.max(22, laneBotW - capGap);
      const x = cxLane - capW * 0.5;
      const isLeft = this.isLeftHandLane(l);
      const isPartnerCap = isCoopSplit && this.isPartnerCoopLane(l);
      const isMyCap = isCoopSplit && !isPartnerCap;
      const pressed = this.laneDown[l] || this.laneFlash[l] > 0.38;

      ctx.save();
      if (isPartnerCap) {
        ctx.globalAlpha = pressed ? 0.76 : 0.34;
      }
      if (pressed || isMyCap) {
        const haloPad = pressed ? (laneBotW < 34 ? 2 : 3) : laneBotW < 34 ? 1.5 : 2;
        this.roundRect(ctx, x - haloPad, capY - haloPad, capW + haloPad * 2, capH + haloPad * 2, capRadius + haloPad);
        ctx.fillStyle = pressed
          ? isLeft
            ? 'rgba(125, 211, 252, 0.32)'
            : 'rgba(253, 224, 71, 0.32)'
          : isLeft
            ? 'rgba(56, 189, 248, 0.18)'
            : 'rgba(250, 204, 21, 0.18)';
        ctx.fill();
      }
      this.roundRect(ctx, x, capY, capW, capH, capRadius);
      if (pressed) {
        const pGrad = ctx.createLinearGradient(0, capY, 0, capY + capH);
        if (isLeft) {
          pGrad.addColorStop(0, '#bae6fd');
          pGrad.addColorStop(1, '#0284c7');
        } else {
          pGrad.addColorStop(0, '#fef08a');
          pGrad.addColorStop(1, '#d69720');
        }
        ctx.fillStyle = pGrad;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
      } else {
        const padGrad = ctx.createLinearGradient(0, capY, 0, capY + capH);
        if (isLeft) {
          padGrad.addColorStop(0, isMyCap ? 'rgba(16, 56, 88, 0.94)' : 'rgba(18, 42, 66, 0.88)');
          padGrad.addColorStop(1, isMyCap ? 'rgba(9, 24, 44, 0.98)' : 'rgba(9, 17, 30, 0.96)');
        } else {
          padGrad.addColorStop(0, isMyCap ? 'rgba(64, 46, 14, 0.94)' : 'rgba(46, 35, 16, 0.88)');
          padGrad.addColorStop(1, isMyCap ? 'rgba(26, 20, 9, 0.98)' : 'rgba(18, 14, 10, 0.96)');
        }
        ctx.fillStyle =
          g.portrait || isMyCap
            ? padGrad
            : isLeft
              ? 'rgba(12, 22, 34, 0.84)'
              : 'rgba(22, 18, 14, 0.84)';
        ctx.fill();
        ctx.strokeStyle = isMyCap
          ? isLeft
            ? 'rgba(125, 211, 252, 0.94)'
            : 'rgba(253, 224, 71, 0.94)'
          : isLeft
            ? 'rgba(125, 211, 252, 0.56)'
            : 'rgba(232, 199, 123, 0.54)';
      }
      ctx.lineWidth = isMyCap ? (g.portrait ? 2.1 : laneBotW < 34 ? 1.4 : 1.8) : g.portrait ? 1.5 : 1.2;
      ctx.stroke();

      if (showTouchPads) {
        // Rhythm Master glowing tactile pad top rim + crisp musical glyph (zero desktop key clutter!)
        const barW = Math.max(24, capW * 0.52);
        this.roundRect(ctx, cxLane - barW * 0.5, capY + 7, barW, 3.5, 999);
        ctx.fillStyle = pressed
          ? 'rgba(255, 255, 255, 0.92)'
          : isLeft
            ? 'rgba(125, 211, 252, 0.72)'
            : 'rgba(253, 224, 71, 0.72)';
        ctx.fill();

        ctx.font = '800 22px "Segoe UI Symbol", "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = pressed ? (isLeft ? '#071a2b' : '#1b1407') : isLeft ? 'rgba(186, 230, 253, 0.78)' : 'rgba(254, 240, 138, 0.78)';
        ctx.fillText('♪', cxLane, capY + capH * 0.52);

        ctx.font = '700 10px "Microsoft YaHei UI", sans-serif';
        ctx.fillStyle = pressed ? (isLeft ? '#071a2b' : '#1b1407') : isLeft ? 'rgba(147, 197, 253, 0.45)' : 'rgba(253, 230, 138, 0.45)';
        ctx.fillText(isLeft ? pt('hudLeftHand') : pt('hudRightHand'), cxLane, capY + capH * 0.78);
      } else {
        let capFontPx =
          lanes === 6
            ? laneBotW < 50
              ? 11
              : 12
            : this.keymap === 'wasd'
              ? laneBotW < 64
                ? 10.5
                : 11.5
              : g.portrait
                ? 16
                : 13;
        if (!g.portrait && laneBotW < 34) {
          capFontPx = Math.max(8.5, Math.min(capFontPx, Math.round(12 * hudScale)));
        }
        const effCapFont = isMyCap ? capFontPx + (laneBotW < 34 ? 0.4 : 0.8) : capFontPx;
        ctx.font = `${isMyCap ? '900' : '800'} ${effCapFont.toFixed(1)}px ui-monospace, Consolas, "Segoe UI Symbol", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = pressed
          ? isLeft
            ? '#071a2b'
            : '#1b1407'
          : isMyCap
            ? isLeft
              ? '#e0f2fe'
              : '#fef9c3'
            : isLeft
              ? '#bae6fd'
              : '#f4d996';
        ctx.fillText(labels[l], cxLane, capY + capH * 0.56, Math.max(8, capW - 4));
      }

      // Tiny luminous ★ indicator on YOUR co-op keycaps so your active lanes pop immediately!
      if (isMyCap) {
        ctx.fillStyle = pressed ? (isLeft ? '#071a2b' : '#1b1407') : isLeft ? '#7dd3fc' : '#fde047';
        if (capW >= 32) {
          ctx.font = '900 7.5px "Segoe UI Symbol", "Segoe UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('★', x + capW - 6.5, capY + 6.5);
        } else {
          ctx.beginPath();
          ctx.arc(cxLane, capY + Math.max(2.6, capH * 0.16), Math.max(1.4, 2 * hudScale), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    const highwaySafeHudTop = this.topInset > 0 ? this.topInset + 14 : 18;
    const headRight = this.getDesktopHeadRightAnchor(g.w, g.yTop, highwaySafeHudTop);
    const leftKeys = labels.slice(0, halfLanes);
    const rightKeys = labels.slice(halfLanes);

    // Dual-cat Co-op lane split tags right above left & right halves of the 4K/6K highway!
    if (isCoopSplit && this.coop) {
      const isHost = this.coop.role === 'host';
      const partnerNick = this.coop.partnerNick;
      const compactTag = !g.portrait && g.w < 290;
      const shortNick =
        g.w < 240 && partnerNick.length > 4
          ? `${partnerNick.slice(0, 4)}…`
          : partnerNick;
      const partnerStats =
        this.partnerLiveAcc !== null
          ? compactTag
            ? `·${this.partnerLiveAcc}%`
            : ` · ${this.partnerLiveAcc}%${this.partnerLiveCombo >= 3 ? ` · ${this.partnerLiveCombo}🔥` : ''}`
          : '';
      const leftLabel = isHost
        ? compactTag
          ? `⭐ 你·${leftKeys.join('')}`
          : `⭐ 你（左侧）· ${leftKeys.join(' ')}`
        : compactTag
          ? `${shortNick}${partnerStats}`
          : `🐾 ${partnerNick}（左侧）${partnerStats}`;
      const rightLabel = isHost
        ? compactTag
          ? `${shortNick}${partnerStats}`
          : `🐾 ${partnerNick}（右侧）${partnerStats}`
        : compactTag
          ? `⭐ 你·${rightKeys.join('')}`
          : `⭐ 你（右侧）· ${rightKeys.join(' ')}`;
      const tagY = Math.max(highwaySafeHudTop + Math.ceil(6 * hudScale), g.yTop - Math.round(13 * hudScale));

      const drawSplitTag = (
        side: 'left' | 'right' | 'center',
        text: string,
        isMine: boolean,
        isBlue: boolean,
      ) => {
        ctx.save();
        const fontPx = g.portrait
          ? isMine
            ? 11.5
            : 10
          : isMine
            ? clamp(11.5 * hudScale, 8.2, 11.5)
            : clamp(10 * hudScale, 7.6, 10);
        ctx.font = isMine
          ? `900 ${fontPx.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`
          : `700 ${fontPx.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        const h = g.portrait
          ? isMine
            ? 22
            : 18
          : isMine
            ? clamp(22 * hudScale, 15, 22)
            : clamp(18 * hudScale, 14, 18);
        const padX = Math.round((isMine ? 16 : 12) * hudScale);
        const sideAvail = Math.max(44, Math.floor(g.cx - 6));
        const maxW =
          side === 'center'
            ? Math.max(96, g.w - 16)
            : Math.min(sideAvail, Math.max(58, Math.floor(g.cx - 8)));
        const tw = ctx.measureText(text).width;
        const pw = Math.min(maxW, Math.max(24, tw + padX));
        let cxPos = g.cx;
        if (side === 'left') {
          const minCx = 4 + pw * 0.5;
          const maxCx = Math.max(minCx, g.cx - 2 - pw * 0.5);
          cxPos = clamp(g.cx - g.topHalfW * 0.54, minCx, maxCx);
        } else if (side === 'right') {
          const minCx = g.cx + 2 + pw * 0.5;
          const maxCx = Math.max(minCx, g.w - 4 - pw * 0.5);
          cxPos = clamp(g.cx + g.topHalfW * 0.54, minCx, maxCx);
        }
        if (isMine && side !== 'center') {
          this.roundRect(ctx, cxPos - pw * 0.5 - 2, tagY - h * 0.5 - 2, pw + 4, h + 4, (h + 4) * 0.5);
          ctx.fillStyle = isBlue ? 'rgba(56, 189, 248, 0.26)' : 'rgba(250, 204, 21, 0.26)';
          ctx.fill();
        }
        ctx.fillStyle =
          side === 'center'
            ? 'rgba(18, 22, 34, 0.92)'
            : isMine
              ? isBlue
                ? 'rgba(8, 34, 58, 0.94)'
                : 'rgba(46, 32, 8, 0.94)'
              : isBlue
                ? 'rgba(12, 22, 34, 0.72)'
                : 'rgba(28, 22, 12, 0.72)';
        ctx.strokeStyle =
          side === 'center'
            ? 'rgba(245, 214, 138, 0.65)'
            : isMine
              ? isBlue
                ? 'rgba(56, 189, 248, 0.94)'
                : 'rgba(250, 204, 21, 0.94)'
              : isBlue
                ? 'rgba(125, 211, 252, 0.34)'
                : 'rgba(253, 224, 71, 0.34)';
        ctx.lineWidth = isMine ? 1.4 : 1;
        this.roundRect(ctx, cxPos - pw * 0.5, tagY - h * 0.5, pw, h, h * 0.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle =
          side === 'center'
            ? '#fef3c7'
            : isMine
              ? isBlue
                ? '#e0f2fe'
                : '#fef9c3'
              : isBlue
                ? 'rgba(186, 230, 253, 0.78)'
                : 'rgba(254, 240, 138, 0.78)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, cxPos, tagY + 0.5, Math.max(20, pw - Math.round(8 * hudScale)));
        ctx.restore();
      };

      drawSplitTag('left', leftLabel, isHost, true);
      drawSplitTag('right', rightLabel, !isHost, false);
      if (this.coopWaitingSync && this.paused && !this.finished) {
        drawSplitTag('center', '🎹 正在与好友同步起拍…', true, false);
      }

      // Opening Spotlight Banner centered over YOUR half of the highway (fades out over songTime 2.6..3.4)
      if (this.songTime < 3.4 && !this.paused && !this.finished) {
        const fadeOut = this.songTime <= 2.6 ? 1 : clamp(1 - (this.songTime - 2.6) / 0.8, 0, 1);
        const pulse = 0.90 + 0.10 * Math.sin(nowMs * 0.009);
        const bobY = Math.sin(nowMs * 0.008) * 2.0 * hudScale;
        const myKeys = isHost ? leftKeys : rightKeys;
        const spotText =
          !g.portrait && g.w < 260
            ? isHost
              ? `⬇ 左侧 · 按 ${myKeys.join('')}`
              : `⬇ 右侧 · 按 ${myKeys.join('')}`
            : isHost
              ? `⬇ 你在左侧 · 按 ${myKeys.join(' ')}`
              : `⬇ 你在右侧 · 按 ${myKeys.join(' ')}`;
        const spotFontPx = g.portrait ? 14 : clamp(12.5 * hudScale, 8.5, 13);
        ctx.save();
        ctx.globalAlpha = clamp(fadeOut * pulse, 0, 1);
        ctx.font = `900 ${spotFontPx.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        const tw = ctx.measureText(spotText).width;
        const spotW = Math.min(Math.max(84, g.w - 14), tw + Math.round(20 * hudScale));
        const spotH = g.portrait ? 34 : clamp(28 * hudScale, 18, 30);
        const halfCenterX =
          !g.portrait && g.w < 260
            ? g.cx
            : isHost
              ? g.cx - g.botHalfW * 0.48
              : g.cx + g.botHalfW * 0.48;
        const spotCx = clamp(halfCenterX, spotW * 0.5 + 7, Math.max(spotW * 0.5 + 7, g.w - spotW * 0.5 - 7));
        const spotY = g.yTop + (g.yHit - g.yTop) * 0.44 + bobY;

        this.roundRect(ctx, spotCx - spotW * 0.5 - 2.5, spotY - spotH * 0.5 - 2.5, spotW + 5, spotH + 5, (spotH + 5) * 0.5);
        ctx.fillStyle = isHost ? 'rgba(56, 189, 248, 0.28)' : 'rgba(250, 204, 21, 0.28)';
        ctx.fill();

        this.roundRect(ctx, spotCx - spotW * 0.5, spotY - spotH * 0.5, spotW, spotH, spotH * 0.5);
        ctx.fillStyle = isHost ? 'rgba(7, 29, 52, 0.94)' : 'rgba(46, 31, 6, 0.94)';
        ctx.fill();
        ctx.strokeStyle = isHost ? 'rgba(56, 189, 248, 0.96)' : 'rgba(250, 204, 21, 0.96)';
        ctx.lineWidth = Math.max(1.2, 1.8 * hudScale);
        ctx.stroke();

        ctx.fillStyle = isHost ? '#e0f2fe' : '#fef9c3';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(spotText, spotCx, spotY + 0.5, Math.max(40, spotW - Math.round(12 * hudScale)));
        ctx.restore();
      }
    }

    if (this.songTime < -0.08 && !this.paused && !this.finished && !(isCoopSplit && g.portrait)) {
      const pulse = 0.86 + 0.14 * Math.sin(nowMs * 0.009);
      const leftStr = leftKeys.join(' ');
      const rightStr = rightKeys.join(' ');
      ctx.save();
      ctx.globalAlpha = pulse;
      if (!g.portrait) {
        const line1 = getDifficultyLabel(this.difficulty);
        const line2 = showTouchPads
          ? pt('hudTapBlueGold')
          : isCoopSplit && this.coop
            ? this.coop.role === 'host'
              ? `左侧 · ${leftStr}`
              : `右侧 · ${rightStr}`
            : `${leftStr}  |  ${rightStr}`;
        const f1 = clamp(11 * hudScale, 8.5, 11);
        const f2 = clamp(10.5 * hudScale, 8, 10.5);
        ctx.font = `800 ${f1.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        const w1 = ctx.measureText(line1).width;
        ctx.font = `700 ${f2.toFixed(1)}px ui-monospace, Consolas, "Microsoft YaHei UI", sans-serif`;
        const w2 = ctx.measureText(line2).width;
        const maxPromptW = isNarrowDesktop
          ? Math.max(84, g.w - 16)
          : Math.min(headRight.maxW, Math.max(84, g.w - 16));
        const pillW = Math.min(maxPromptW, Math.max(w1, w2) + Math.round(18 * hudScale));
        const pillH = Math.max(26, Math.round(38 * hudScale));
        const rawPx = isNarrowDesktop ? g.cx : headRight.x;
        const px = clamp(rawPx, pillW * 0.5 + 8, Math.max(pillW * 0.5 + 8, g.w - pillW * 0.5 - 8));
        const py = isNarrowDesktop
          ? Math.max(highwaySafeHudTop + pillH * 0.5 + 14, g.yTop + (g.yHit - g.yTop) * 0.22)
          : headRight.y;
        const lineOff = Math.max(5.5, Math.round(8 * hudScale));
        ctx.fillStyle = 'rgba(13, 14, 22, 0.84)';
        ctx.strokeStyle = 'rgba(245, 206, 128, 0.44)';
        ctx.lineWidth = 1;
        this.roundRect(ctx, px - pillW * 0.5, py - pillH * 0.5, pillW, pillH, 9);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 ${f1.toFixed(1)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        ctx.fillStyle = '#fef3c7';
        ctx.fillText(line1, px, py - lineOff, Math.max(40, pillW - 10));
        ctx.font = `700 ${f2.toFixed(1)}px ui-monospace, Consolas, "Microsoft YaHei UI", sans-serif`;
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(line2, px, py + lineOff, Math.max(40, pillW - 10));
      } else {
        const promptFontPx = 14;
        ctx.font = `800 ${promptFontPx}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        const promptText = showTouchPads
          ? pt('hudPortraitTouchPrompt', undefined, { diff: getDifficultyLabel(this.difficulty) })
          : pt('hudPortraitKeyPrompt', undefined, { diff: getDifficultyLabel(this.difficulty), left: leftStr, right: rightStr });
        const promptY = Math.max(highwaySafeHudTop + 6, g.yTop + (g.yHit - g.yTop) * 0.36);
        const textW = Math.min(g.w - 36, ctx.measureText(promptText).width);
        const pillW = textW + 22;
        const pillH = promptFontPx + 12;
        ctx.fillStyle = 'rgba(13, 14, 22, 0.82)';
        ctx.strokeStyle = 'rgba(245, 206, 128, 0.42)';
        ctx.lineWidth = 1;
        this.roundRect(ctx, g.cx - pillW * 0.5, promptY - pillH * 0.64, pillW, pillH, pillH * 0.5);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fef3c7';
        ctx.fillText(promptText, g.cx, promptY - pillH * 0.14, pillW - 14);
      }
      ctx.restore();
    } else if (this.lastJudge && nowMs - this.lastJudgeAt < 720) {
      const age = (nowMs - this.lastJudgeAt) / 720;
      const popScale = age < 0.14 ? 0.86 + (age / 0.14) * 0.24 : 1.1 - Math.min(0.1, (age - 0.14) * 0.18);
      const alpha = age > 0.68 ? 1 - (age - 0.68) / 0.32 : 1;
      const isSoftAssistMiss = g.portrait && this.lastJudge === 'MISS' && this.catAssist;
      const mainBasePx = g.portrait ? (isSoftAssistMiss ? 22 : 30) : 21;
      const subBasePx = g.portrait ? (isSoftAssistMiss ? 12 : 15) : 12.5;
      const mainFontPx = g.portrait ? mainBasePx : Math.max(12, Math.round(mainBasePx * hudScale));
      const subFontPx = g.portrait ? subBasePx : Math.max(8.5, Math.round(subBasePx * hudScale));
      const maxTextW = g.portrait
        ? Math.max(80, g.w - 28)
        : isNarrowDesktop
          ? Math.max(80, g.w - 18)
          : Math.max(80, Math.min(headRight.maxW, g.w - 18));
      const subText =
        this.combo >= 2
          ? `${this.combo} COMBO${this.lastJudgeSub ? ' · ' + this.lastJudgeSub : ''}`
          : this.lastJudgeSub;

      ctx.save();
      ctx.font = `900 ${mainFontPx}px "Segoe UI", system-ui, sans-serif`;
      const mainW = ctx.measureText(this.lastJudge).width;
      let subW = 0;
      if (this.combo >= 2 || this.lastJudgeSub) {
        ctx.font = `800 ${subFontPx}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        subW = ctx.measureText(subText).width;
      }
      const halfW = Math.min(maxTextW, Math.max(mainW, subW)) * 0.5 * popScale;
      const rawJx = g.portrait || isNarrowDesktop ? g.cx : headRight.x;
      const minJx = Math.min(g.cx, halfW + 8);
      const maxJx = Math.max(minJx, g.w - halfW - 8);
      const jx = clamp(rawJx, minJx, maxJx);

      const yPopRaw = g.portrait
        ? g.yTop + (g.yHit - g.yTop) * 0.22 - age * 10
        : isNarrowDesktop
          ? Math.max(highwaySafeHudTop + 26, g.yTop + (g.yHit - g.yTop) * 0.20) - age * 6
          : headRight.y - age * 7;
      const yPop = Math.max(highwaySafeHudTop + (isNarrowDesktop ? 20 : 6), yPopRaw);

      ctx.translate(jx, yPop);
      ctx.scale(popScale, popScale);
      ctx.globalAlpha = clamp(alpha * (isSoftAssistMiss ? 0.78 : 1), 0, 1);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      let fill = '#fef08a';
      if (this.lastJudge === 'GREAT') {
        fill = '#f6c75e';
      } else if (this.lastJudge === 'GOOD') {
        fill = '#e2dccd';
      } else if (this.lastJudge === 'MISS') {
        fill = this.catAssist ? '#fbbf24' : '#f87171';
      }

      ctx.font = `900 ${mainFontPx}px "Segoe UI", system-ui, sans-serif`;
      ctx.lineWidth = g.portrait ? 4.4 : Math.max(2.4, 3.8 * hudScale);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.strokeText(this.lastJudge, 0, 0, maxTextW);
      ctx.fillStyle = fill;
      ctx.fillText(this.lastJudge, 0, 0, maxTextW);

      if (this.combo >= 2 || this.lastJudgeSub) {
        ctx.font = `800 ${subFontPx}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        ctx.lineWidth = g.portrait ? 3.2 : Math.max(2.0, 3.2 * hudScale);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.84)';
        const subY = g.portrait ? (isSoftAssistMiss ? 22 : 28) : Math.max(13, Math.round(19 * hudScale));
        ctx.strokeText(subText, 0, subY, maxTextW);
        ctx.fillStyle = this.combo >= 25 ? '#fef08a' : '#f3e8d0';
        ctx.fillText(subText, 0, subY, maxTextW);
      }
      ctx.restore();
    }

    if (this.paused && !this.finished) {
      ctx.save();
      const scrimTop = Math.max(this.topInset, g.yTop - 10);
      ctx.fillStyle = 'rgba(12, 11, 18, 0.52)';
      ctx.fillRect(0, scrimTop, g.w, Math.max(0, g.h - scrimTop));
      ctx.font = `800 ${g.portrait ? 17 : g.w < 380 ? 13.5 : 16}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fde68a';
      ctx.fillText(
        showTouchPads ? pt('hudPausedTouch') : pt('hudPausedKeys'),
        g.cx,
        (g.yTop + g.yHit) * 0.5,
        g.w - 24,
      );
      ctx.restore();
    }

    ctx.restore();
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }
}
