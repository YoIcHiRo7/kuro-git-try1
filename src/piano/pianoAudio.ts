import type { PackedStep } from './pianoClassicalScores';
import {
  BUILTIN_PIECE_META,
  type BuiltinPieceMetaId,
  type BuiltinPieceMetaRecord,
  type PianoScoreCategory,
  type PianoScorePackKey,
} from './pianoPieceMeta';

// =============================================================================
// KuroCat Classical Piano — Full 88-Key Concert Grand Synth & Unabridged Scores
// 100% Standalone (zero coupling to fishing or existing production engines).
// Audio plays true full 88-key concert grand pitches (A0=21 .. C8=108), while
// the compact 30-key desktop mini piano (C3..F5) & cat paws follow every note!
// =============================================================================

export type PianoPlayMode = 'listen' | 'seamless' | 'duet' | 'free' | 'rhythm';
export type PianoFinishId = 'ebony' | 'walnut';
export type PianoAttireId = 'white-tie' | 'white-tux' | 'chopin-cravat' | 'none';
export type ClassicalPieceId = BuiltinPieceMetaId;

export interface PianoKeyDef {
  midi: number;
  noteName: string; // e.g. 'C4', 'D#5'
  solfege: string; // e.g. 'Do', 'Re#'
  isBlack: boolean;
  /** Index among the 18 white keys (0..17). For black keys, fractional slot between adjacent whites. */
  whitePos: number;
  /** Default hand assignment for free-play & visual reach */
  defaultHand: 'L' | 'R';
  /** Computer keyboard code for Free Play mode (e.g. 'KeyZ', 'KeyQ') */
  keyCode: string;
  /** Compact keycap label displayed when keyboard hints are shown */
  keyLabel: string;
}

export interface ScoreNote {
  /** True 88-key MIDI pitch (21..108) played by the Concert Grand Synth */
  midi: number;
  hand: 'L' | 'R';
  vel?: number;
  /** Duration in beats (used by JSON scores when durSec is omitted) */
  durBeats?: number;
  /** Exact concert duration in seconds (used by Urtext MIDI scores for authentic phrasing) */
  durSec?: number;
}

export interface ScoreStep {
  notes: ScoreNote[];
  /** Beats until the next step in auto-play (fallback when stepSec is omitted) */
  beats: number;
  /** Exact real-time step interval in seconds from the Urtext tempo map */
  stepSec?: number;
  /** Harmonic chord tones (MIDI pitches in upper register) used for 4-hands duet improvisation */
  harmonyMidis: number[];
  /** Phrase accent / cadence marker -> triggers blissful cat eye-close & gentle head nod */
  phraseEnd?: boolean;
}

export interface ClassicalPiece {
  id: ClassicalPieceId;
  title: string;
  composer: string;
  tempoBpm: number;
  timeSig: '3/4' | '4/4' | '3/8';
  keySignature: string;
  /** Optional synchronized vocal stem slug under src/assets/audio/vocals/<slug>.mp3 */
  vocalStem?: string;
  /** Optional linear gain multiplier for vocal stem mix balance (default 1.25) */
  vocalGain?: number;
  steps: ScoreStep[];
}

// =============================================================================
// 1. 30-KEY VISUAL MINI PIANO (C3=48..F5=77) + FULL 88-KEY AUDIO RANGE (21..108)
// =============================================================================

export const PIANO_MIN_MIDI = 48; // Visual C3
export const PIANO_MAX_MIDI = 77; // Visual F5
export const PIANO_AUDIO_MIN_MIDI = 21; // Full Concert Grand A0
export const PIANO_AUDIO_MAX_MIDI = 108; // Full Concert Grand C8
export const PIANO_WHITE_COUNT = 18;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const SOLFEGE_NAMES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'] as const;
const IS_BLACK_PC = [false, true, false, true, false, false, true, false, true, false, true, false] as const;

// Ergonomic Home-Row (GarageBand / Logic Musical Typing) computer keyboard mapping for Free Play:
// - Main Melody C4..F5 (11 consecutive white keys on ONE straight Home Row!): A S D F G H J K L ; '
//   with physically aligned upper-row black keys right above their white-key seams: W E · T Y U · O P
// - Bass Octave C3..B3 (7 consecutive white keys on bottom row): Z X C V B N M + black keys 2 3 · 5 6 7
const MIDI_TO_KEY_MAPPING: Record<number, { code: string; label: string }> = {
  // Lower bass octave C3..B3 (bottom row Z..M + number row 2 3 · 5 6 7)
  48: { code: 'KeyZ', label: 'Z' },
  49: { code: 'Digit2', label: '2' },
  50: { code: 'KeyX', label: 'X' },
  51: { code: 'Digit3', label: '3' },
  52: { code: 'KeyC', label: 'C' },
  53: { code: 'KeyV', label: 'V' },
  54: { code: 'Digit5', label: '5' },
  55: { code: 'KeyB', label: 'B' },
  56: { code: 'Digit6', label: '6' },
  57: { code: 'KeyN', label: 'N' },
  58: { code: 'Digit7', label: '7' },
  59: { code: 'KeyM', label: 'M' },
  // Main Home-Row melody C4..F5 (A S D F G H J K L ; ' + upper black keys W E · T Y U · O P)
  60: { code: 'KeyA', label: 'A' },
  61: { code: 'KeyW', label: 'W' },
  62: { code: 'KeyS', label: 'S' },
  63: { code: 'KeyE', label: 'E' },
  64: { code: 'KeyD', label: 'D' },
  65: { code: 'KeyF', label: 'F' },
  66: { code: 'KeyT', label: 'T' },
  67: { code: 'KeyG', label: 'G' },
  68: { code: 'KeyY', label: 'Y' },
  69: { code: 'KeyH', label: 'H' },
  70: { code: 'KeyU', label: 'U' },
  71: { code: 'KeyJ', label: 'J' },
  72: { code: 'KeyK', label: 'K' },
  73: { code: 'KeyO', label: 'O' },
  74: { code: 'KeyL', label: 'L' },
  75: { code: 'KeyP', label: 'P' },
  76: { code: 'Semicolon', label: ';' },
  77: { code: 'Quote', label: "'" },
};

export const PIANO_KEYS: PianoKeyDef[] = (() => {
  const keys: PianoKeyDef[] = [];
  let whiteIdx = 0;
  for (let midi = PIANO_MIN_MIDI; midi <= PIANO_MAX_MIDI; midi++) {
    const pc = midi % 12;
    const octave = Math.floor(midi / 12) - 1;
    const isBlack = IS_BLACK_PC[pc];
    const map = MIDI_TO_KEY_MAPPING[midi] ?? { code: '', label: '' };
    const whitePos = isBlack ? whiteIdx - 0.5 : whiteIdx;
    if (!isBlack) whiteIdx += 1;
    keys.push({
      midi,
      noteName: `${NOTE_NAMES[pc]}${octave}`,
      solfege: SOLFEGE_NAMES[pc],
      isBlack,
      whitePos,
      defaultHand: midi < 60 ? 'L' : 'R',
      keyCode: map.code,
      keyLabel: map.label,
    });
  }
  return keys;
})();

export const PIANO_KEY_BY_MIDI = new Map<number, PianoKeyDef>(PIANO_KEYS.map((k) => [k.midi, k]));
export const PIANO_KEY_BY_CODE = new Map<string, PianoKeyDef>(
  PIANO_KEYS.filter((k) => k.keyCode).map((k) => [k.keyCode, k]),
);

/** Clamp to full 88-key Concert Grand audio range (A0=21 .. C8=108). */
export function clampMidiToGrandPiano(midi: number): number {
  return Math.max(PIANO_AUDIO_MIN_MIDI, Math.min(PIANO_AUDIO_MAX_MIDI, Math.round(midi)));
}

/** Octave-fold any 88-key pitch cleanly onto the 30-key desktop mini piano (C3..F5) for visuals/paws. */
export function clampMidiToKeyboard(midi: number): number {
  let m = Math.round(midi);
  while (m < PIANO_MIN_MIDI) m += 12;
  while (m > PIANO_MAX_MIDI) m -= 12;
  return m;
}

export function formatFullMidiLabel(midi: number): { noteName: string; solfege: string } {
  const m = clampMidiToGrandPiano(midi);
  const pc = ((m % 12) + 12) % 12;
  const octave = Math.floor(m / 12) - 1;
  return {
    noteName: `${NOTE_NAMES[pc]}${octave}`,
    solfege: SOLFEGE_NAMES[pc],
  };
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Normalized horizontal position [0..1] along the 18-white-key piano bed */
export function midiToNormalizedX(midi: number): number {
  const def = PIANO_KEY_BY_MIDI.get(clampMidiToKeyboard(midi));
  if (!def) return 0.5;
  return (def.whitePos + 0.5) / PIANO_WHITE_COUNT;
}

// =============================================================================
// 2. UNABRIDGED FULL-LENGTH URTEXT CLASSICAL REPERTOIRE (5 MASTERPIECES)
//    Unpacked lazily from compact MIDI-compiled tuple arrays (full 88-key harmonies!)
// =============================================================================

function unpackClassicalSteps(packed: readonly PackedStep[], tempoBpm: number): ScoreStep[] {
  const secPerBeat = 60 / Math.max(40, tempoBpm);
  const steps: ScoreStep[] = [];
  let rollingHarmony = [64, 67, 72, 76];

  for (const [dtMs, rawNotes] of packed) {
    // Allow 5ms minimum step so expressive 13-20ms rolled arpeggios never accumulate drift against vocal stems!
    const stepSec = Math.max(0.005, dtMs / 1000);
    const notes: ScoreNote[] = rawNotes.map(([midi, handBit, velInt, durCs]) => ({
      midi,
      hand: handBit === 0 ? 'L' : 'R',
      vel: velInt / 100,
      durSec: Math.max(0.08, durCs / 100),
    }));

    // Derive rich upper-register harmony pool from the real chord tones in this step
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
    steps.push({
      notes,
      beats: stepSec / secPerBeat,
      stepSec,
      harmonyMidis,
      phraseEnd: stepSec >= 0.72 || maxDur >= 1.85,
    });
  }
  return steps;
}

const PIECE_META: Record<ClassicalPieceId, BuiltinPieceMetaRecord> = BUILTIN_PIECE_META;

export interface BuiltinPieceEntry {
  id: ClassicalPieceId;
  title: string;
  composer: string;
  tempoBpm: number;
  timeSig: '3/4' | '4/4' | '3/8';
  keySignature: string;
  category: PianoScoreCategory;
}

export function getBuiltinPieceCatalog(): BuiltinPieceEntry[] {
  const out: BuiltinPieceEntry[] = [];
  for (const id of Object.keys(PIECE_META) as ClassicalPieceId[]) {
    const m = PIECE_META[id];
    if (!m) continue;
    out.push({
      id,
      title: m.title,
      composer: m.composer,
      tempoBpm: m.tempoBpm,
      timeSig: m.timeSig,
      keySignature: m.keySignature,
      category: m.category,
    });
  }
  return out;
}

export function getBuiltinPieceMeta(id: ClassicalPieceId): { title: string; composer: string } | null {
  const m = PIECE_META[id];
  return m ? { title: m.title, composer: m.composer } : null;
}

function createPlaceholderPiece(id: ClassicalPieceId): ClassicalPiece {
  const safeId: ClassicalPieceId = id in PIECE_META ? id : 'fur-elise';
  const meta = PIECE_META[safeId]!;
  return {
    id: safeId,
    title: meta.title,
    composer: meta.composer,
    tempoBpm: meta.tempoBpm,
    timeSig: meta.timeSig,
    keySignature: meta.keySignature,
    vocalStem: meta.vocalStem,
    vocalGain: meta.vocalGain,
    steps: [],
  };
}

/**
 * Dynamically import ONLY the single score pack containing `id` on demand!
 * Avoids eagerly parsing all 25 score modules (~42 MB V8 JS Heap) when opening Piano Mode.
 */
async function loadPackedStepsForPiece(
  id: ClassicalPieceId,
  pack: PianoScorePackKey,
): Promise<readonly PackedStep[]> {
  switch (pack) {
    case 'classical': {
      const m = await import('./pianoClassicalScores');
      return m.PACKED_CLASSICAL_SCORES[id as keyof typeof m.PACKED_CLASSICAL_SCORES] ?? [];
    }
    case 'lyrical': {
      const m = await import('./pianoMasterpiecesLyricalScores');
      return m.MASTERPIECE_LYRICAL_SCORES[id as keyof typeof m.MASTERPIECE_LYRICAL_SCORES] ?? [];
    }
    case 'virtuosoMaster': {
      const m = await import('./pianoMasterpiecesVirtuosoScores');
      return m.MASTERPIECE_VIRTUOSO_SCORES[id as keyof typeof m.MASTERPIECE_VIRTUOSO_SCORES] ?? [];
    }
    case 'lively': {
      const m = await import('./pianoMasterpiecesLivelyScores');
      return m.MASTERPIECE_LIVELY_SCORES[id as keyof typeof m.MASTERPIECE_LIVELY_SCORES] ?? [];
    }
    case 'featured': {
      const m = await import('./pianoFeaturedScores');
      return m.FEATURED_MODERN_SCORES[id as keyof typeof m.FEATURED_MODERN_SCORES] ?? [];
    }
    case 'time-machine':
      return (await import('./pianoTimeMachineScore')).TIME_MACHINE_PACKED_STEPS;
  }
}

const PIECE_CACHE_MAX = 2;
const pieceCache = new Map<ClassicalPieceId, ClassicalPiece>();
const pieceLoadPromises = new Map<ClassicalPieceId, Promise<ClassicalPiece>>();

export function clearClassicalPieceCache(): void {
  pieceCache.clear();
  pieceLoadPromises.clear();
}

export function getCachedClassicalPiece(id: ClassicalPieceId): ClassicalPiece | null {
  const safeId: ClassicalPieceId = id in PIECE_META ? id : 'fur-elise';
  const cached = pieceCache.get(safeId);
  if (!cached) return null;
  pieceCache.delete(safeId);
  pieceCache.set(safeId, cached);
  return cached;
}

export async function loadClassicalPiece(id: ClassicalPieceId): Promise<ClassicalPiece> {
  const safeId: ClassicalPieceId = id in PIECE_META ? id : 'fur-elise';
  const cached = getCachedClassicalPiece(safeId);
  if (cached) return cached;

  const inflight = pieceLoadPromises.get(safeId);
  if (inflight) return inflight;

  const meta = PIECE_META[safeId]!;
  const p = loadPackedStepsForPiece(safeId, meta.pack)
    .then((packed) => {
      const piece: ClassicalPiece = {
        id: safeId,
        title: meta.title,
        composer: meta.composer,
        tempoBpm: meta.tempoBpm,
        timeSig: meta.timeSig,
        keySignature: meta.keySignature,
        vocalStem: meta.vocalStem,
        vocalGain: meta.vocalGain,
        steps: unpackClassicalSteps(packed, meta.tempoBpm),
      };
      pieceCache.set(safeId, piece);
      while (pieceCache.size > PIECE_CACHE_MAX) {
        const oldestKey = pieceCache.keys().next().value;
        if (oldestKey === undefined) break;
        pieceCache.delete(oldestKey);
      }
      return piece;
    })
    .finally(() => {
      pieceLoadPromises.delete(safeId);
    });

  pieceLoadPromises.set(safeId, p);
  return p;
}

// =============================================================================
// 3. REAL SAMPLED FULL 88-KEY CONCERT GRAND PIANO ENGINE (Web Audio API)
//    Authentic Yamaha C5 recordings (Salamander Grand Piano V3, CC-BY 3.0 by
//    Alexander Holm; concert retuning by Markus Fiedler) — 18 studio-mastered
//    stereo anchors (C1..C7, warm lyrical v9 layer, LAME V0 audiophile VBR) +
//    velvet felt damper release (~1.09 MB total) with:
//    - Click-free zero-initialized envelopes & WebKit-safe smooth release
//    - Strict onended AudioNode disconnection (zero graph leaks) & adaptive
//      mobile polyphony cap for glitch-free WeChat/iOS/Android playback
//    - Nearest-anchor pitch-shifting & round-robin neighbor borrowing
//    - Velocity-mapped dynamic lowpass tone filter & touch-sensitive felt attack
//    - Band-limited, deterministically normalized wooden recital-hall IR reverb
//    - Transparent headroom gain-staging + linear/tanh zero-clip safety ceiling
// =============================================================================

interface PianoAnchorSpec {
  slug: string;
  midi: number;
  /** Markus Fiedler concert retuning offset (cents) */
  tuneCents: number;
}

const PIANO_ANCHORS: readonly PianoAnchorSpec[] = [
  { slug: 'c1', midi: 24, tuneCents: 13 },
  { slug: 'fs1', midi: 30, tuneCents: -3 },
  { slug: 'c2', midi: 36, tuneCents: -9 },
  { slug: 'fs2', midi: 42, tuneCents: -7 },
  { slug: 'c3', midi: 48, tuneCents: 0 },
  { slug: 'ds3', midi: 51, tuneCents: -6 },
  { slug: 'fs3', midi: 54, tuneCents: -3 },
  { slug: 'a3', midi: 57, tuneCents: -3 },
  { slug: 'c4', midi: 60, tuneCents: -6 },
  { slug: 'ds4', midi: 63, tuneCents: -3 },
  { slug: 'fs4', midi: 66, tuneCents: 0 },
  { slug: 'a4', midi: 69, tuneCents: -4 },
  { slug: 'c5', midi: 72, tuneCents: -8 },
  { slug: 'ds5', midi: 75, tuneCents: -8 },
  { slug: 'fs5', midi: 78, tuneCents: -5 },
  { slug: 'c6', midi: 84, tuneCents: -8 },
  { slug: 'fs6', midi: 90, tuneCents: -13 },
  { slug: 'c7', midi: 96, tuneCents: -17 },
];

// Fast-boot 6-anchor concert core (~5.8 MB @ 44.1 kHz) so the very first note sings immediately;
// additional pitch anchors decode lazily on demand for the active song up to MAX_DECODED_ANCHORS!
const FAST_BOOT_SLUGS: readonly string[] = ['c3', 'fs3', 'c4', 'a4', 'c5', 'fs5'];
const MAX_DECODED_ANCHORS = 10;

const PIANO_SAMPLE_URLS = import.meta.glob<string>('../assets/audio/piano/*.mp3', {
  eager: true,
  import: 'default',
  query: '?url',
});

const VOCAL_STEM_URLS: Record<string, string> = {};

function getPianoAssetUrl(slug: string): string | undefined {
  return PIANO_SAMPLE_URLS[`../assets/audio/piano/${slug}.mp3`];
}

export function getVocalStemUrl(slug: string): string | undefined {
  return VOCAL_STEM_URLS[slug];
}

interface ActiveVoice {
  midi: number;
  startedAt: number;
  releasing: boolean;
  stop: (releaseSec: number, playDamper?: boolean) => void;
  forceCleanup: () => void;
}

export class ClassicalPianoSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private pianoBusGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private vocalBusGain: GainNode | null = null;
  private vocalReverbSend: GainNode | null = null;

  private readonly rawBytes = new Map<string, ArrayBuffer>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly vocalRawBytes = new Map<string, ArrayBuffer>();
  private readonly vocalBuffers = new Map<string, AudioBuffer>();
  private readonly vocalFetchPromises = new Map<string, Promise<ArrayBuffer | null>>();
  private readonly vocalDecodePromises = new Map<string, Promise<AudioBuffer | null>>();
  private vocalSource: AudioBufferSourceNode | null = null;
  private vocalFadeGain: GainNode | null = null;
  private vocalActiveSlug: string | null = null;
  private vocalOriginCtxTime = 0;
  private vocalTargetGain = 1.28;
  private vocalVolume = 1.0;
  private vocalEnabled = true;
  private damperRelBuf: AudioBuffer | null = null;
  private readonly inflightSlugDecodes = new Map<string, Promise<AudioBuffer | null>>();
  private readonly pinnedPieceSlugs = new Set<string>();
  private decodePromise: Promise<void> | null = null;
  private decodedCtx: AudioContext | null = null;

  private readonly isMobileDevice: boolean;
  private readonly maxPolyphony: number;
  private readonly maxLiveVoices: number;

  private volume = 0.84;
  private muted = false;
  private sustainPedal = true;
  private readonly voices: ActiveVoice[] = [];
  private readonly liveVoices: ActiveVoice[] = [];
  private readonly sustainedVoices = new Map<number, ActiveVoice[]>();
  private readonly lastStrikeByMidi = new Map<number, { at: number; seq: number }>();
  public onStateChange?: (state: AudioContextState) => void;

  constructor() {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    this.isMobileDevice = /Mobi|Android|iPhone|iPad|iPod|MicroMessenger/i.test(ua);
    // Keep audio render thread ultra-relaxed alongside 60fps 3D across both desktop & mobile
    this.maxPolyphony = this.isMobileDevice ? 16 : 24;
    // Hard cap on ALL live WebAudio voices (including releasing tails) so fast passages never pile up
    this.maxLiveVoices = this.isMobileDevice ? 22 : 34;
    // Zero eager network fetch or PCM allocation in constructor — decoded lazily on unlock/piece load!
  }

  private nearestAnchorSlugForMidi(midi: number): string {
    let best = PIANO_ANCHORS[0];
    let bestDist = Math.abs(best.midi - midi);
    for (let i = 1; i < PIANO_ANCHORS.length; i++) {
      const a = PIANO_ANCHORS[i];
      const d = Math.abs(a.midi - midi);
      if (d < bestDist) {
        best = a;
        bestDist = d;
      }
    }
    return best.slug;
  }

  private evictAnchorBuffersIfNeeded(protectSlug?: string): void {
    const limit = Math.max(MAX_DECODED_ANCHORS, this.pinnedPieceSlugs.size + (protectSlug ? 1 : 0));
    if (this.buffers.size <= limit) return;
    // First pass: evict oldest non-pinned, non-protected dynamic anchor
    for (const slug of Array.from(this.buffers.keys())) {
      if (this.buffers.size <= limit) break;
      if (slug === protectSlug || this.pinnedPieceSlugs.has(slug)) continue;
      this.buffers.delete(slug);
    }
    // Safety fallback if still over hard limit: evict oldest non-protected anchor
    if (this.buffers.size > limit) {
      for (const slug of Array.from(this.buffers.keys())) {
        if (this.buffers.size <= limit) break;
        if (slug === protectSlug) continue;
        this.buffers.delete(slug);
      }
    }
  }

  private async decodeSlug(c: AudioContext, slug: string): Promise<AudioBuffer | null> {
    if (slug === 'damper_rel' && this.damperRelBuf && this.decodedCtx === c) {
      return this.damperRelBuf;
    }
    if (slug !== 'damper_rel' && this.decodedCtx === c) {
      const existing = this.buffers.get(slug);
      if (existing) return existing;
    }

    const inflightKey = `${slug}`;
    const existingPromise = this.inflightSlugDecodes.get(inflightKey);
    if (existingPromise) return existingPromise;

    const job = (async (): Promise<AudioBuffer | null> => {
      let bytes = this.rawBytes.get(slug);
      if (!bytes) {
        const url = getPianoAssetUrl(slug);
        if (!url) return null;
        try {
          const resp = await fetch(url);
          if (!resp.ok) return null;
          bytes = await resp.arrayBuffer();
          this.rawBytes.set(slug, bytes);
        } catch {
          return null;
        }
      }

      try {
        // Slice a fresh copy because decodeAudioData detaches the passed ArrayBuffer,
        // then drop raw compressed bytes immediately to avoid double-holding heap RAM.
        const decoded = await c.decodeAudioData(bytes.slice(0));
        if (this.ctx !== c) return null;
        this.rawBytes.delete(slug);
        if (slug === 'damper_rel') {
          this.damperRelBuf = decoded;
        } else {
          this.buffers.delete(slug);
          this.buffers.set(slug, decoded);
          this.evictAnchorBuffersIfNeeded(slug);
        }
        return decoded;
      } catch {
        return null;
      } finally {
        this.inflightSlugDecodes.delete(inflightKey);
      }
    })();

    this.inflightSlugDecodes.set(inflightKey, job);
    return job;
  }

  private ensureDecoded(c: AudioContext): Promise<void> {
    if (this.decodedCtx === c && this.decodePromise) {
      return this.decodePromise;
    }
    this.decodedCtx = c;
    this.buffers.clear();
    this.damperRelBuf = null;
    this.inflightSlugDecodes.clear();

    this.decodePromise = (async () => {
      // Decode ONLY the 6 core middle-register anchors (~5.8 MB @ 44.1 kHz) upfront;
      // any song-specific extreme anchors decode lazily via warmPieceAnchors()!
      const bootSlugs =
        this.pinnedPieceSlugs.size > 0
          ? Array.from(new Set([...FAST_BOOT_SLUGS, ...this.pinnedPieceSlugs])).slice(0, MAX_DECODED_ANCHORS)
          : [...FAST_BOOT_SLUGS];
      await Promise.all(bootSlugs.map((slug) => this.decodeSlug(c, slug)));
      void this.decodeSlug(c, 'damper_rel');
    })();

    return this.decodePromise;
  }

  /**
   * Scan the active piece and lazily decode ONLY the pitch anchors this piece actually uses
   * (capped at MAX_DECODED_ANCHORS LRU), keeping active PCM RAM at ~7–9 MB instead of 20.8 MB!
   */
  public warmPieceAnchors(piece: ClassicalPiece | null): void {
    this.pinnedPieceSlugs.clear();
    if (!piece || !piece.steps.length) return;
    const needed = new Set<string>();
    for (const step of piece.steps) {
      for (const n of step.notes) {
        needed.add(this.nearestAnchorSlugForMidi(clampMidiToGrandPiano(n.midi)));
      }
    }
    // Reserve 2 dynamic LRU slots for extreme-register notes / free play so wide-range
    // pieces (e.g. C1..C7) NEVER evict a newly decoded anchor on the same tick!
    const pinCap = Math.max(4, MAX_DECODED_ANCHORS - 2);
    for (const slug of needed) {
      if (this.pinnedPieceSlugs.size >= pinCap) break;
      this.pinnedPieceSlugs.add(slug);
    }
    const c = this.ctx;
    if (!c) return;
    for (const slug of this.pinnedPieceSlugs) {
      if (!this.buffers.has(slug)) {
        void this.decodeSlug(c, slug);
      }
    }
    this.evictAnchorBuffersIfNeeded();
  }

  public preload(): Promise<void> {
    const c = this.ensure();
    if (!c) return Promise.resolve();
    return this.ensureDecoded(c);
  }

  public isReady(): boolean {
    return this.buffers.size >= FAST_BOOT_SLUGS.length;
  }

  /**
   * Build a 4097-point zero-DC transparent safety limiter curve (operating at 0.25x
   * pre-attenuated scale so up to +12 dBFS input sums map smoothly onto [-1, 1]):
   * - Bit-exact linear (y = x, 0% distortion) for all normal peaks <= -3.1 dBFS (0.70)
   * - C1-smooth hyperbolic saturation asymptotically capped at -1.26 dBFS (0.865)
   *   so even a 16-key fortissimo slam yields strictly 0 clipped samples.
   */
  private buildSoftLimiterCurve(): Float32Array<ArrayBuffer> {
    const n = 4097;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    const scaleIn = 4.0; // paired with preShaperGain = 0.25
    const knee = 0.84; // -1.51 dBFS linear zone (0% THD across normal playing)
    const headroom = 0.11; // asymptotic ceiling = 0.950 (-0.45 dBFS at vol=1.0, -1.96 dBFS at default vol=0.84)
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1)) * 2 - 1;
      const x = u * scaleIn;
      const ax = Math.abs(x);
      let y: number;
      if (ax <= knee) {
        y = x;
      } else {
        y = Math.sign(x) * (knee + headroom * Math.tanh((ax - knee) / headroom));
      }
      curve[i] = y;
    }
    curve[(n - 1) >> 1] = 0;
    return curve;
  }

  public ensure(allowResume = false): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      let c: AudioContext;
      try {
        // Native 44.1 kHz matches the Salamander MP3 recordings 1:1 (saves ~9% PCM RAM & zero upsampling!)
        c = new AC({
          latencyHint: this.isMobileDevice ? 'playback' : 'interactive',
          sampleRate: 44100,
        });
      } catch {
        try {
          c = new AC({ latencyHint: this.isMobileDevice ? 'playback' : 'interactive' });
        } catch {
          c = new AC();
        }
      }
      this.ctx = c;
      c.onstatechange = () => {
        this.onStateChange?.(c.state);
      };

      const nyquistSafe = Math.max(4000, c.sampleRate * 0.42);

      // Dedicated band-limited reverb send bus: warm mid-hall halo only (175 Hz .. 4.2 kHz),
      // completely eliminating muddy bass build-up and high-frequency hiss in the hall tail.
      const revSend = c.createGain();
      revSend.gain.value = 1.0;

      const revHP = c.createBiquadFilter();
      revHP.type = 'highpass';
      revHP.frequency.value = Math.min(175, nyquistSafe * 0.2);
      revHP.Q.value = 0.707;

      const revLP = c.createBiquadFilter();
      revLP.type = 'lowpass';
      revLP.frequency.value = Math.min(4200, nyquistSafe);
      revLP.Q.value = 0.707;

      const conv = c.createConvolver();
      conv.normalize = false; // deterministic unit-energy IR normalization inside buildConcertHallIR
      conv.buffer = this.buildConcertHallIR(c, this.isMobileDevice ? 1.12 : 1.28);

      const wet = c.createGain();
      wet.gain.value = this.sustainPedal ? 0.28 : 0.19;

      const dry = c.createGain();
      dry.gain.value = 0.92;

      // Transparent mastering bus: sub-30 Hz DC/rumble filter, subtle spruce soundboard
      // warmth, velvet treble polish, gentle musical glue, and zero-clip safety ceiling.
      const hp = c.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 30;
      hp.Q.value = 0.707;

      const soundboardWarmth = c.createBiquadFilter();
      soundboardWarmth.type = 'peaking';
      soundboardWarmth.frequency.value = Math.min(210, nyquistSafe * 0.4);
      soundboardWarmth.Q.value = 0.75;
      soundboardWarmth.gain.value = 1.15;

      const trebleSilk = c.createBiquadFilter();
      trebleSilk.type = 'highshelf';
      trebleSilk.frequency.value = Math.min(5800, nyquistSafe * 0.85);
      trebleSilk.gain.value = -1.4;

      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -14.0;
      comp.knee.value = 16;
      comp.ratio.value = 2.4;
      comp.attack.value = 0.004;
      comp.release.value = 0.24;

      const makeup = c.createGain();
      makeup.gain.value = 1.92;

      // Stage-2 transparent brickwall peak limiter catches 16-key fortissimo slams cleanly
      // via smooth gain reduction (zero flat-top harmonic buzz) before the safety shaper.
      const peakLimiter = c.createDynamicsCompressor();
      peakLimiter.threshold.value = -2.4;
      peakLimiter.knee.value = 2.5;
      peakLimiter.ratio.value = 18;
      peakLimiter.attack.value = 0.001;
      peakLimiter.release.value = 0.12;

      const preShaper = c.createGain();
      preShaper.gain.value = 0.25;

      const safetyLimiter = c.createWaveShaper();
      safetyLimiter.curve = this.buildSoftLimiterCurve();
      safetyLimiter.oversample = '2x';

      const pianoBus = c.createGain();
      pianoBus.gain.value = this.volume;

      const master = c.createGain();
      master.gain.value = this.muted ? 0 : 1.0;

      dry.connect(hp);
      revSend.connect(revHP);
      revHP.connect(revLP);
      revLP.connect(conv);
      conv.connect(wet);
      wet.connect(hp);

      hp.connect(soundboardWarmth);
      soundboardWarmth.connect(trebleSilk);
      trebleSilk.connect(comp);
      comp.connect(makeup);
      makeup.connect(peakLimiter);
      peakLimiter.connect(preShaper);
      preShaper.connect(safetyLimiter);
      safetyLimiter.connect(pianoBus);
      pianoBus.connect(master);
      master.connect(c.destination);

      // Studio Vocal Accompaniment Bus (85Hz clean HPF -> master, 100% independent of piano fader!)
      const vocalHP = c.createBiquadFilter();
      vocalHP.type = 'highpass';
      vocalHP.frequency.value = 85;
      vocalHP.Q.value = 0.707;

      const vocalBus = c.createGain();
      vocalBus.gain.value = this.vocalEnabled ? this.vocalTargetGain * this.vocalVolume : 0;

      const vocalRev = c.createGain();
      vocalRev.gain.value = 0.032;

      vocalBus.connect(vocalHP);
      vocalHP.connect(master);
      vocalHP.connect(vocalRev);
      vocalRev.connect(revHP);

      this.masterGain = master;
      this.pianoBusGain = pianoBus;
      this.dryGain = dry;
      this.wetGain = wet;
      this.reverbSend = revSend;
      this.convolver = conv;
      this.vocalBusGain = vocalBus;
      this.vocalReverbSend = vocalRev;

      void this.ensureDecoded(c);
      this.onStateChange?.(c.state);
    }

    if (allowResume && this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public tryAutoUnlock(): void {
    const c = this.ensure(true);
    if (c) {
      void this.ensureDecoded(c);
    }
  }

  public unlock(): void {
    const c = this.ensure(true);
    if (c) {
      void this.ensureDecoded(c);
    }
  }

  public isRunning(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  public getLiveVoiceCount(): number {
    return this.liveVoices.length;
  }

  public allNotesOff(releaseSec = 0.08): void {
    const active = this.voices.slice();
    this.voices.length = 0;
    this.sustainedVoices.clear();
    for (const v of active) {
      v.stop(releaseSec, false);
    }
    // If many releasing voices were still hanging around, trim oldest immediately
    while (this.liveVoices.length > Math.min(10, this.maxLiveVoices)) {
      const oldest = this.liveVoices[0];
      if (!oldest) break;
      oldest.forceCleanup();
    }
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1.5, v));
    if (this.pianoBusGain && this.ctx) {
      this.pianoBusGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1.0, this.ctx.currentTime, 0.02);
    }
  }

  public setSustainPedal(on: boolean): void {
    this.sustainPedal = on;
    if (this.wetGain && this.ctx) {
      // Depressing the sustain pedal lifts all dampers, enriching sympathetic hall resonance
      this.wetGain.gain.setTargetAtTime(on ? 0.28 : 0.19, this.ctx.currentTime, 0.06);
    }
    if (!on) {
      let releasedAny = false;
      for (const [midi, list] of this.sustainedVoices) {
        // Real pianos have no dampers above F6 (MIDI 89+)
        if (midi >= 89) continue;
        const pitchNorm = (midi - PIANO_AUDIO_MIN_MIDI) / (PIANO_AUDIO_MAX_MIDI - PIANO_AUDIO_MIN_MIDI);
        const rel = 0.22 - pitchNorm * 0.09;
        const copy = list.slice();
        for (const v of copy) {
          releasedAny = true;
          v.stop(rel, false);
        }
      }
      this.sustainedVoices.clear();
      if (releasedAny) {
        this.triggerDamperReleaseNoise(60, 0.35);
      }
    }
  }

  public isSustainPedal(): boolean {
    return this.sustainPedal;
  }

  public isVocalEnabled(): boolean {
    return this.vocalEnabled;
  }

  public getVocalVolume(): number {
    return this.vocalVolume;
  }

  public setVocalVolume(v: number): void {
    this.vocalVolume = Math.max(0, Math.min(2.0, v));
    if (this.vocalVolume > 0 && !this.vocalEnabled) {
      this.vocalEnabled = true;
    }
    if (this.vocalBusGain && this.ctx) {
      this.vocalBusGain.gain.setTargetAtTime(
        this.vocalEnabled ? this.vocalTargetGain * this.vocalVolume : 0,
        this.ctx.currentTime,
        0.02,
      );
    }
  }

  public setVocalEnabled(enabled: boolean): void {
    this.vocalEnabled = enabled;
    if (this.vocalBusGain && this.ctx) {
      this.vocalBusGain.gain.setTargetAtTime(
        enabled ? this.vocalTargetGain * this.vocalVolume : 0,
        this.ctx.currentTime,
        0.025,
      );
    }
  }

  public isVocalLoaded(slug: string): boolean {
    return this.vocalBuffers.has(slug);
  }

  public isVocalPlaying(slug?: string): boolean {
    if (!this.vocalSource || !this.ctx || this.ctx.state !== 'running') return false;
    return slug ? this.vocalActiveSlug === slug : true;
  }

  public getVocalPlaybackTime(slug?: string): number | null {
    if (!this.isVocalPlaying(slug) || !this.ctx) return null;
    return Math.max(0, this.ctx.currentTime - this.vocalOriginCtxTime);
  }

  /** Lazily fetch & decode an optional synchronized vocal stem MP3 without blocking instrumental songs. */
  public prefetchVocalStem(slug: string): Promise<AudioBuffer | null> {
    const existing = this.vocalBuffers.get(slug);
    if (existing) return Promise.resolve(existing);

    let fetchP = this.vocalFetchPromises.get(slug);
    if (!fetchP) {
      const url = getVocalStemUrl(slug);
      if (!url) return Promise.resolve(null);
      fetchP = fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((ab) => {
          if (ab) this.vocalRawBytes.set(slug, ab);
          return ab;
        })
        .catch(() => null);
      this.vocalFetchPromises.set(slug, fetchP);
    }

    const c = this.ctx;
    if (!c) {
      return fetchP.then(() => null);
    }

    let decP = this.vocalDecodePromises.get(slug);
    if (!decP) {
      decP = fetchP.then(async (ab) => {
        const raw = ab ?? this.vocalRawBytes.get(slug);
        if (!raw || this.ctx !== c) return null;
        try {
          const decoded = await c.decodeAudioData(raw.slice(0));
          if (this.ctx !== c) return null;
          this.vocalBuffers.set(slug, decoded);
          this.vocalRawBytes.delete(slug);
          return decoded;
        } catch {
          return null;
        } finally {
          this.vocalDecodePromises.delete(slug);
        }
      });
      this.vocalDecodePromises.set(slug, decP);
    }
    return decP;
  }

  /** Start sample-accurate synchronized vocal stem playback at exact `offsetSec`. */
  public startVocalStem(slug: string, offsetSec = 0, gainLevel = 1.28): boolean {
    const c = this.ensure(true);
    if (!c || c.state !== 'running' || !this.vocalBusGain) {
      void this.prefetchVocalStem(slug);
      return false;
    }
    const buf = this.vocalBuffers.get(slug);
    if (!buf) {
      void this.prefetchVocalStem(slug);
      return false;
    }
    this.stopVocalStem(0.015);
    const safeOffset = Math.max(0, offsetSec);
    if (safeOffset >= buf.duration - 0.04) return false;

    this.vocalTargetGain = gainLevel;
    this.vocalBusGain.gain.setTargetAtTime(
      this.vocalEnabled ? gainLevel * this.vocalVolume : 0,
      c.currentTime,
      0.015,
    );

    const src = c.createBufferSource();
    src.buffer = buf;
    const fade = c.createGain();
    const now = c.currentTime;
    fade.gain.setValueAtTime(0.0001, now);
    fade.gain.linearRampToValueAtTime(1.0, now + 0.02);

    src.connect(fade);
    fade.connect(this.vocalBusGain);

    this.vocalSource = src;
    this.vocalFadeGain = fade;
    this.vocalActiveSlug = slug;
    this.vocalOriginCtxTime = now - safeOffset;

    src.onended = () => {
      if (this.vocalSource === src) {
        this.vocalSource = null;
        this.vocalFadeGain = null;
        this.vocalActiveSlug = null;
      }
      try {
        src.disconnect();
        fade.disconnect();
      } catch {
        // ignore disconnect errors
      }
    };
    src.start(now, safeOffset);
    return true;
  }

  /** Smooth click-free stop of any active vocal stem playback. */
  public stopVocalStem(fadeSec = 0.03): void {
    const src = this.vocalSource;
    const fade = this.vocalFadeGain;
    this.vocalSource = null;
    this.vocalFadeGain = null;
    this.vocalActiveSlug = null;
    if (!src || !fade || !this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      fade.gain.cancelScheduledValues(now);
      fade.gain.setValueAtTime(Math.max(0.0001, fade.gain.value), now);
      fade.gain.linearRampToValueAtTime(0.0001, now + Math.max(0.01, fadeSec));
      src.stop(now + Math.max(0.012, fadeSec) + 0.01);
    } catch {
      try {
        src.stop();
        src.disconnect();
        fade.disconnect();
      } catch {
        // ignore
      }
    }
  }

  /**
   * Select the best loaded Yamaha C5 anchor for `midi`, applying intelligent
   * round-robin neighbor borrowing on rapid repeated same-note hits so fast
   * passages (e.g. Flight of the Bumblebee / Für Elise) never sound mechanical.
   */
  private pickAnchor(midi: number, nowSec: number): { spec: PianoAnchorSpec; buf: AudioBuffer } | null {
    const loaded: PianoAnchorSpec[] = [];
    for (const a of PIANO_ANCHORS) {
      if (this.buffers.has(a.slug)) loaded.push(a);
    }
    if (loaded.length === 0) return null;

    // Sort loaded anchors by proximity to target MIDI pitch
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < loaded.length; i++) {
      const d = Math.abs(loaded[i].midi - midi);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    // Track rapid repeated strikes on the exact same pitch for round-robin borrowing
    const prev = this.lastStrikeByMidi.get(midi);
    const seq = prev && nowSec - prev.at < 0.48 ? prev.seq + 1 : 0;
    this.lastStrikeByMidi.set(midi, { at: nowSec, seq });

    let chosenIdx = bestIdx;
    const rrSlot = seq % 3;
    if (rrSlot === 1 && bestIdx > 0 && Math.abs(loaded[bestIdx - 1].midi - midi) <= 4) {
      chosenIdx = bestIdx - 1;
    } else if (rrSlot === 2 && bestIdx + 1 < loaded.length && Math.abs(loaded[bestIdx + 1].midi - midi) <= 4) {
      chosenIdx = bestIdx + 1;
    }

    const spec = loaded[chosenIdx];
    const buf = this.buffers.get(spec.slug);
    // Refresh LRU recency & lazily fetch exact nearest anchor in background if playing far from loaded set
    if (buf) {
      this.buffers.delete(spec.slug);
      this.buffers.set(spec.slug, buf);
      if (Math.abs(spec.midi - midi) > 4 && this.ctx) {
        const idealSlug = this.nearestAnchorSlugForMidi(midi);
        if (!this.buffers.has(idealSlug)) {
          void this.decodeSlug(this.ctx, idealSlug);
        }
      }
    }
    return buf ? { spec, buf } : null;
  }

  private triggerDamperReleaseNoise(midi: number, intensity = 0.4): void {
    const c = this.ctx;
    if (!c || !this.dryGain || !this.damperRelBuf || this.muted || midi >= 89) return;
    const t0 = c.currentTime + 0.008;
    const pitchNorm = (midi - PIANO_AUDIO_MIN_MIDI) / (PIANO_AUDIO_MAX_MIDI - PIANO_AUDIO_MIN_MIDI);

    const src = c.createBufferSource();
    src.buffer = this.damperRelBuf;
    const rate = 0.88 + pitchNorm * 0.28;
    src.playbackRate.value = rate;

    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(920, c.sampleRate * 0.35);
    lp.Q.value = 0.65;

    const g = c.createGain();
    g.gain.value = 0;
    const level = 0.015 * Math.max(0.2, Math.min(0.85, intensity));
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(level, t0 + 0.008);
    g.gain.setTargetAtTime(0, t0 + 0.012, 0.042);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.dryGain);

    src.onended = () => {
      try { src.disconnect(); } catch { /* noop */ }
      try { lp.disconnect(); } catch { /* noop */ }
      try { g.disconnect(); } catch { /* noop */ }
    };

    src.start(t0);
  }

  /** Trigger a real sampled full-88-key Yamaha C5 Concert Grand Piano note (A0=21 .. C8=108). */
  public noteOn(rawMidi: number, velocity = 0.78, autoHoldSec?: number): void {
    // CRITICAL: Never create or schedule WebAudio nodes while AudioContext is suspended/muted!
    // Scheduling nodes at t=0.008 on a suspended context piles up hundreds of zombie nodes that
    // never fire `onended` and all detonate simultaneously upon user unlock.
    const c = this.ctx;
    if (!c || this.muted || c.state !== 'running' || !this.dryGain || !this.reverbSend) return;

    const midi = clampMidiToGrandPiano(rawMidi);
    const vel = Math.max(0.14, Math.min(1.0, velocity));

    const picked = this.pickAnchor(midi, c.currentTime);
    if (!picked) {
      // Very first note before initial ~20ms MP3 decode finishes: fire cleanly as soon as ready
      const scheduledAt = performance.now();
      void this.ensureDecoded(c).then(() => {
        if (!this.muted && c.state === 'running' && performance.now() - scheduledAt < 350) {
          this.playSampledVoice(c, midi, vel, autoHoldSec);
        }
      });
      return;
    }

    this.playSampledVoice(c, midi, vel, autoHoldSec, picked);
  }

  private playSampledVoice(
    c: AudioContext,
    midi: number,
    vel: number,
    autoHoldSec?: number,
    prePicked?: { spec: PianoAnchorSpec; buf: AudioBuffer },
  ): void {
    if (c.state !== 'running' || !this.dryGain || !this.reverbSend || this.muted) return;
    const now = c.currentTime;
    // Crisp 3ms desktop lookahead for razor-sharp rhythm game responsiveness; 8ms on mobile for render-quantum safety
    const t0 = now + (this.isMobileDevice ? 0.008 : 0.003);
    const picked = prePicked ?? this.pickAnchor(midi, now);
    if (!picked) return;

    const { spec, buf } = picked;
    const freq = midiToFreq(midi);
    const pitchNorm = (midi - PIANO_AUDIO_MIN_MIDI) / (PIANO_AUDIO_MAX_MIDI - PIANO_AUDIO_MIN_MIDI);

    // 1) Adaptive active polyphony cap (16 mobile / 24 desktop) with crisp oldest-voice steal
    while (this.voices.length >= this.maxPolyphony) {
      const oldest = this.voices.shift();
      oldest?.stop(0.075, false);
    }

    // 2) Hard ceiling on ALL live WebAudio nodes (including releasing tails) so virtuoso runs
    //    (Rush E, Flight of the Bumblebee) can NEVER saturate the audio render thread!
    while (this.liveVoices.length >= this.maxLiveVoices) {
      const victim = this.liveVoices.find((v) => v.releasing) ?? this.liveVoices[0];
      if (!victim) break;
      victim.forceCleanup();
    }

    // Prevent same-pitch stacking mud: a real piano hammer re-excites the same string
    const sameBucket = this.sustainedVoices.get(midi);
    if (sameBucket && sameBucket.length >= 2) {
      const oldestSame = sameBucket.shift();
      oldestSame?.stop(0.16, false);
    }

    // Smart pianist half-pedal bass clearing: gently fade oldest sub-F3 bass when >= 4 stack
    // so lush pedaled pieces (Moonlight Sonata, Canon, Für Elise) stay warm yet crystal clear
    if (midi < 53) {
      let bassCount = 0;
      let oldestBass: ActiveVoice | null = null;
      for (const v of this.voices) {
        if (v.midi < 53) {
          bassCount += 1;
          if (!oldestBass) oldestBass = v;
        }
      }
      if (bassCount >= 4 && oldestBass) {
        oldestBass.stop(0.36, false);
      }
    }

    // Pitch shift from nearest Yamaha C5 anchor + Markus Fiedler retuning + subtle ±0.45 cent humanization
    const microCents = (Math.random() - 0.5) * 0.9;
    const totalCents = (midi - spec.midi) * 100 + spec.tuneCents + microCents;
    const playbackRate = Math.pow(2, totalCents / 1200);

    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = playbackRate;

    // Velocity-mapped dynamic tone filter with synchronous initialization (prevents 350 Hz biquad jump!)
    // pp (0.2) -> velvety felt warmth; mf (0.65) -> singing wood; ff (0.95) -> clear recital brilliance
    const nyquistSafe = Math.min(14800, c.sampleRate * 0.40);
    const toneFilter = c.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.Q.value = 0.55;
    const velCurve = Math.pow(vel, 1.38);
    const openCutoff = Math.min(
      nyquistSafe,
      Math.max(950, freq * (2.4 + velCurve * 11.5) + 520 + velCurve * 5200),
    );
    const tailCutoff = Math.min(
      openCutoff,
      Math.max(580, freq * (1.8 + velCurve * 5.8) + 320 + velCurve * 1750),
    );
    toneFilter.frequency.value = openCutoff;
    toneFilter.frequency.setValueAtTime(openCutoff, t0);
    if (tailCutoff < openCutoff * 0.98) {
      toneFilter.frequency.exponentialRampToValueAtTime(tailCutoff, t0 + 0.42 + (1 - pitchNorm) * 0.48);
    }

    // Gentle pianist-perspective stereo placement over the phase-aligned A-B recording
    const pan = typeof c.createStereoPanner === 'function' ? c.createStereoPanner() : null;
    if (pan) {
      const panVal = (pitchNorm - 0.5) * 0.36;
      pan.pan.value = panVal;
    }

    // Headroom-engineered velocity amplitude curve (14+ dB polyphony headroom -> 0 digital clipping!)
    // CRITICAL: initialize env.gain.value = 0 synchronously so WebKit/Safari NEVER snaps to 1.0!
    const env = c.createGain();
    env.gain.value = 0;
    const humanGain = 0.975 + Math.random() * 0.05;
    const registerBalance = pitchNorm < 0.25 ? 0.94 : pitchNorm > 0.78 ? 0.90 : 1.0;
    const peakGain = (0.08 + Math.pow(vel, 1.58) * 0.36) * humanGain * registerBalance;

    // Smooth zero-click felt attack ramp: soft touch 5-12ms; crisp touch 3ms (never 0ms!)
    const attackSec = vel < 0.55 ? 0.004 + (0.55 - vel) * 0.014 : 0.003;
    const attackEndAt = t0 + attackSec;
    env.gain.setValueAtTime(0, t0);
    env.gain.linearRampToValueAtTime(peakGain, attackEndAt);

    src.connect(toneFilter);
    toneFilter.connect(env);
    if (pan) {
      env.connect(pan);
      pan.connect(this.dryGain);
      pan.connect(this.reverbSend);
    } else {
      env.connect(this.dryGain);
      env.connect(this.reverbSend);
    }

    const effectiveDur = buf.duration / Math.max(0.25, playbackRate);
    // Start ONLY; do NOT pre-call src.stop() so natural playback ends cleanly at buffer end
    // and stopVoice() can safely call src.stop() once without throwing InvalidStateError in WebKit!
    src.start(t0);

    let stopped = false;
    let cleanedUp = false;
    let holdTimer: number | null = null;
    let safetyTimer: number | null = null;

    const detachFromTracking = () => {
      const idx = this.voices.indexOf(voice);
      if (idx >= 0) this.voices.splice(idx, 1);
      const bucket = this.sustainedVoices.get(midi);
      if (bucket) {
        const bi = bucket.indexOf(voice);
        if (bi >= 0) bucket.splice(bi, 1);
        if (bucket.length === 0) this.sustainedVoices.delete(midi);
      }
    };

    const cleanupNodes = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      stopped = true;
      voice.releasing = true;
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      detachFromTracking();
      const li = this.liveVoices.indexOf(voice);
      if (li >= 0) this.liveVoices.splice(li, 1);
      try { src.onended = null; } catch { /* noop */ }
      try { src.disconnect(); } catch { /* noop */ }
      try { toneFilter.disconnect(); } catch { /* noop */ }
      try { env.disconnect(); } catch { /* noop */ }
      if (pan) {
        try { pan.disconnect(); } catch { /* noop */ }
      }
    };

    const forceCleanup = () => {
      if (cleanedUp) return;
      try {
        const t = c.currentTime;
        env.gain.setTargetAtTime(0, t, 0.008);
        src.stop(t + 0.03);
      } catch {
        // ignore if already stopped
      }
      cleanupNodes();
    };

    src.onended = cleanupNodes;
    // Guaranteed fallback cleanup even if a browser/WebView drops `onended`
    safetyTimer = window.setTimeout(cleanupNodes, Math.ceil((effectiveDur + 0.45) * 1000));

    const stopVoice = (releaseSec: number, playDamper = false) => {
      if (stopped) return;
      stopped = true;
      voice.releasing = true;
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
      detachFromTracking();

      const t = Math.max(c.currentTime + 0.004, t0);
      const rel = Math.max(0.06, releaseSec);
      // Exponential time constant tau: decays -48 dB in `rel`, -56 dB by `tau * 6.5`
      const tau = rel / 5.5;
      const stopAt = t + tau * 6.5;

      try {
        if (t >= attackEndAt) {
          // Attack ramp already settled at `peakGain`: NEVER call cancelScheduledValues()!
          // setTargetAtTime smoothly bends downward from `peakGain` with zero discontinuity
          // across Chrome, Safari, iOS WKWebView, and WeChat WebView.
          env.gain.setTargetAtTime(0, t, tau);
        } else if (typeof env.gain.cancelAndHoldAtTime === 'function') {
          env.gain.cancelAndHoldAtTime(t);
          env.gain.setTargetAtTime(0, t, tau);
        } else {
          // Analytic midpoint handoff for legacy WebKit without cancelAndHoldAtTime
          const frac = t <= t0 ? 0 : Math.min(1, (t - t0) / Math.max(0.001, attackSec));
          const exactGain = peakGain * frac;
          env.gain.cancelScheduledValues(t0);
          env.gain.setValueAtTime(exactGain, t);
          env.gain.setTargetAtTime(0, t, tau);
        }
        src.stop(stopAt);
        if (safetyTimer !== null) window.clearTimeout(safetyTimer);
        safetyTimer = window.setTimeout(
          cleanupNodes,
          Math.max(80, Math.ceil((stopAt - c.currentTime + 0.16) * 1000)),
        );
      } catch {
        cleanupNodes();
      }

      if (playDamper && t - t0 > 0.12 && midi < 89) {
        this.triggerDamperReleaseNoise(midi, vel * 0.45);
      }
    };

    const voice: ActiveVoice = {
      midi,
      startedAt: t0,
      releasing: false,
      stop: stopVoice,
      forceCleanup,
    };
    this.voices.push(voice);
    this.liveVoices.push(voice);

    const list = this.sustainedVoices.get(midi) ?? [];
    list.push(voice);
    this.sustainedVoices.set(midi, list);

    // Schedule natural score-note release:
    // - Pedal OFF: crisp register-accurate damper fall right at note duration
    // - Pedal ON: allow generous singing sustain tail, then softly taper long after chord passes
    if (typeof autoHoldSec === 'number' && autoHoldSec > 0 && midi < 89) {
      if (!this.sustainPedal) {
        const damperRel = 0.20 - pitchNorm * 0.08;
        holdTimer = window.setTimeout(() => {
          holdTimer = null;
          if (!this.sustainPedal) stopVoice(damperRel, false);
        }, Math.round(autoHoldSec * 1000));
      } else {
        const pedaledHoldMs = Math.round(
          Math.min(effectiveDur * 1000, Math.max(1350, autoHoldSec * 1850)),
        );
        if (pedaledHoldMs < effectiveDur * 1000 - 240) {
          holdTimer = window.setTimeout(() => {
            holdTimer = null;
            stopVoice(0.52, false);
          }, pedaledHoldMs);
        }
      }
    }
  }

  public noteOff(rawMidi: number): void {
    if (this.sustainPedal) return;
    const midi = clampMidiToGrandPiano(rawMidi);
    // Uppermost treble keys (F6+) have no dampers on a real grand piano
    if (midi >= 89) return;
    const list = this.sustainedVoices.get(midi);
    if (!list || list.length === 0) return;
    const pitchNorm = (midi - PIANO_AUDIO_MIN_MIDI) / (PIANO_AUDIO_MAX_MIDI - PIANO_AUDIO_MIN_MIDI);
    const rel = 0.22 - pitchNorm * 0.09;
    const copy = list.slice();
    this.sustainedVoices.delete(midi);
    copy.forEach((v, i) => v.stop(rel, i === 0));
  }

  /**
   * Build a warm, zero-comb-filter wooden recital-hall stereo impulse response:
   * 1) Smoothly diffused wooden-stage early bloom (10-62 ms, zero sharp Dirac comb spikes)
   * 2) Silky progressive-damped Gaussian-like diffuse tail with DC blocking & zero taper
   * 3) Deterministic unit-energy normalization (used with convolver.normalize = false)
   */
  private buildConcertHallIR(c: AudioContext, durationSec: number): AudioBuffer {
    const sr = c.sampleRate;
    const len = Math.max(1024, Math.floor(sr * durationSec));
    const buf = c.createBuffer(2, len, sr);
    const left = buf.getChannelData(0);
    const right = buf.getChannelData(1);

    // Deterministic LCG PRNG for a warm, consistent hall signature on every launch
    let seed = 0x517cc1b7;
    const rand = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x80000000 - 1;
    };

    // 1. Diffused wooden-stage early bloom (10 ms .. 62 ms):
    //    Lowpass-filtered triangular noise with smooth skewed Hann envelope — gives warm
    //    wood intimacy (~14% energy) with ZERO metallic slapback or comb-filter notches!
    const earlyStart = Math.floor(0.010 * sr);
    const earlyEnd = Math.min(len, Math.floor(0.062 * sr));
    const earlySpan = Math.max(1, earlyEnd - earlyStart);
    let eLpL = 0;
    let eLpR = 0;
    const eAlpha = Math.min(0.45, (2 * Math.PI * 2400) / sr);
    for (let i = earlyStart; i < earlyEnd; i++) {
      const u = (i - earlyStart) / earlySpan;
      const env = Math.pow(Math.sin(Math.PI * u), 1.3) * Math.exp(-u * 1.4);
      const gL = (rand() + rand()) * 0.5;
      const gR = (rand() + rand()) * 0.5;
      eLpL += eAlpha * (gL - eLpL);
      eLpR += eAlpha * (gR - eLpR);
      left[i] += eLpL * env * 0.78;
      right[i] += eLpR * env * 0.78;
    }

    // 2. Smooth progressive-damped diffuse recital-hall tail (20 ms .. end - 15 ms)
    const preDelay = Math.floor(0.020 * sr);
    const zeroTail = Math.floor(0.015 * sr);
    const tailEnd = Math.max(preDelay + 1, len - zeroTail);
    const tailSpan = tailEnd - preDelay;
    const fadeInLen = Math.max(1, 0.055 * sr);
    const fadeOutLen = Math.max(1, 0.14 * sr);
    const dcCoeff = Math.min(0.05, (2 * Math.PI * 60) / sr);

    let lpL1 = 0;
    let lpR1 = 0;
    let lpL2 = 0;
    let lpR2 = 0;
    let dcL = 0;
    let dcR = 0;

    for (let i = preDelay; i < tailEnd; i++) {
      const t = (i - preDelay) / tailSpan;
      const fi = Math.min(1, (i - preDelay) / fadeInLen);
      const fiSmooth = 0.5 * (1 - Math.cos(Math.PI * fi));
      const rem = tailEnd - i;
      const foSmooth = rem < fadeOutLen ? 0.5 * (1 - Math.cos(Math.PI * (rem / fadeOutLen))) : 1;
      const env = fiSmooth * foSmooth * Math.exp(-t * 5.2);

      // Two-stage progressive lowpass: warm ~3.6 kHz early -> velvety ~750 Hz wooden glow late
      const fc = 3600 * (1 - t * 0.79) + 750;
      const alpha = Math.min(0.42, (2 * Math.PI * fc) / sr);
      const gL = (rand() + rand()) * 0.5;
      const gR = (rand() + rand()) * 0.5;
      lpL1 += alpha * (gL - lpL1);
      lpR1 += alpha * (gR - lpR1);
      lpL2 += alpha * 0.85 * (lpL1 - lpL2);
      lpR2 += alpha * 0.85 * (lpR1 - lpR2);

      const mid = (lpL2 + lpR2) * 0.5;
      const side = (lpL2 - lpR2) * 0.5;
      const sL = (mid + side * 0.76) * env;
      const sR = (mid - side * 0.76) * env;

      dcL += dcCoeff * (sL - dcL);
      dcR += dcCoeff * (sR - dcR);
      left[i] += sL - dcL;
      right[i] += sR - dcR;
    }

    // 3. Remove residual DC, enforce strict zero tail, and normalize deterministically to unit energy
    let sumL = 0;
    let sumR = 0;
    for (let i = 0; i < tailEnd; i++) {
      sumL += left[i];
      sumR += right[i];
    }
    const meanL = sumL / tailEnd;
    const meanR = sumR / tailEnd;
    let energy = 0;
    for (let i = 0; i < tailEnd; i++) {
      const vL = left[i] - meanL;
      const vR = right[i] - meanR;
      left[i] = vL;
      right[i] = vR;
      energy += vL * vL + vR * vR;
    }
    const scale = 1 / Math.max(1e-9, Math.sqrt(energy * 0.5));
    for (let i = 0; i < tailEnd; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
    for (let i = tailEnd; i < len; i++) {
      left[i] = 0;
      right[i] = 0;
    }

    return buf;
  }

  /**
   * Completely close the WebAudio AudioContext, stop the DSP render thread, and release all
   * decoded Salamander PCM AudioBuffers & convolver IR buffers when exiting Piano Mode.
   */
  public dispose(): void {
    this.allNotesOff(0.02);
    while (this.liveVoices.length > 0) {
      this.liveVoices[0]?.forceCleanup();
    }
    this.stopVocalStem(0.01);
    const c = this.ctx;
    this.ctx = null;
    this.decodedCtx = null;
    this.decodePromise = null;
    this.inflightSlugDecodes.clear();
    this.pinnedPieceSlugs.clear();
    this.buffers.clear();
    this.rawBytes.clear();
    this.vocalBuffers.clear();
    this.vocalRawBytes.clear();
    this.vocalFetchPromises.clear();
    this.vocalDecodePromises.clear();
    this.damperRelBuf = null;
    this.lastStrikeByMidi.clear();
    if (this.convolver) {
      try {
        this.convolver.buffer = null;
        this.convolver.disconnect();
      } catch {
        // ignore
      }
      this.convolver = null;
    }
    for (const node of [
      this.masterGain,
      this.pianoBusGain,
      this.dryGain,
      this.wetGain,
      this.reverbSend,
      this.vocalBusGain,
      this.vocalReverbSend,
    ]) {
      try {
        node?.disconnect();
      } catch {
        // ignore
      }
    }
    this.masterGain = null;
    this.pianoBusGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.reverbSend = null;
    this.vocalBusGain = null;
    this.vocalReverbSend = null;
    if (c) {
      try {
        c.onstatechange = null;
        void c.close().catch(() => {});
      } catch {
        // ignore close errors
      }
    }
  }
}

// =============================================================================
// 4. SHARED PIANO STAGE CONTROLLER STATE (DRIVES BOTH 2D & 3D STAGES IN SYNC!)
// =============================================================================

export interface PianoKeyVisual {
  midi: number;
  pressed: boolean;
  pressAmt: number;
  glow: number;
  source: 'cat' | 'player';
  autoReleaseAt: number;
}

export interface PianoPawState {
  side: 'L' | 'R';
  x: number;
  targetX: number;
  velX: number;
  press: number;
  onBlack: boolean;
  lastHitAt: number;
  squash: number;
}

export interface FloatingNoteParticle {
  id: number;
  glyph: string;
  normX: number;
  age: number;
  lifetime: number;
  driftX: number;
  color: string;
  size: number;
  source: 'cat' | 'player';
}

export interface PianoStageSnapshot {
  mode: PianoPlayMode;
  pieceId: ClassicalPieceId;
  activePieceKey: string;
  finish: PianoFinishId;
  catAutoPlaying: boolean;
  playerTakeoverActive: boolean;
  stepIndex: number;
  stepCount: number;
  lastNoteText: string;
  sustainPedal: boolean;
  showBowtie: boolean;
  attire: PianoAttireId;
  notesPlayed: number;
  hasVocalStem: boolean;
  vocalEnabled: boolean;
  vocalLoading: boolean;
}

export class ClassicalPianoPerformance {
  public readonly synth = new ClassicalPianoSynth();
  public readonly keyStates = new Map<number, PianoKeyVisual>();
  public readonly paws: { L: PianoPawState; R: PianoPawState };
  public readonly particles: FloatingNoteParticle[] = [];

  public mode: PianoPlayMode = 'listen';
  public piece: ClassicalPiece = createPlaceholderPiece('fur-elise');
  public activePieceKey: string = 'fur-elise';
  public finish: PianoFinishId = 'ebony';
  public catAutoPlaying = true;
  public attire: PianoAttireId = 'white-tie';
  public showBowtie = true;
  private pieceLoadSeq = 0;
  public onPieceLoaded: ((piece: ClassicalPiece, pieceKey: string) => void) | null = null;

  public stepIndex = 0;
  public nextAutoBeatIn = 0.45;
  public lastPlayerInputAt = -100000;
  public lastAnyStrikeAt = -100000;
  public lastNoteText = '♪ 准备就绪';
  public notesPlayed = 0;

  public swayPhase = 0;
  public swayEnergy = 0;
  public blissAmt = 0;
  public blissUntil = 0;
  public soulfulAmt = 0;
  public soulfulDir: -1 | 1 = 1;
  private soulfulUntil = 0;
  private nextSoulfulAt = 0;
  public lookX = 0;
  private lookTargetX = 0;
  public sheetProgress = 0;
  public takeoverBlend = 0;
  public duetChordCursor = 0;

  private nextParticleId = 1;
  private onSnapshotCb?: (s: PianoStageSnapshot) => void;
  /** Optional callback fired AFTER the final chord finishes ringing; return true if it switched to another piece. */
  public onPieceEnded: (() => boolean | void) | null = null;
  private pendingPieceEnd = false;
  private lastSnapshotEmitAt = 0;
  private lastScoreClockMs = 0;
  private schedulerTimer: number | null = null;
  private stepStartTimes: number[] = [];
  private pieceDurationSec = 1;
  private scoreSongTimeSec = 0;
  private vocalLoading = false;

  constructor(onSnapshot?: (s: PianoStageSnapshot) => void) {
    this.onSnapshotCb = onSnapshot;
    for (const k of PIANO_KEYS) {
      this.keyStates.set(k.midi, {
        midi: k.midi,
        pressed: false,
        pressAmt: 0,
        glow: 0,
        source: 'cat',
        autoReleaseAt: 0,
      });
    }
    this.paws = {
      L: { side: 'L', x: 0.28, targetX: 0.28, velX: 0, press: 0, onBlack: false, lastHitAt: -9999, squash: 0 },
      R: { side: 'R', x: 0.68, targetX: 0.68, velX: 0, press: 0, onBlack: false, lastHitAt: -9999, squash: 0 },
    };
    this.rebuildStepTimeline();
    this.startScheduler();
  }

  private rebuildStepTimeline(): void {
    const steps = this.piece.steps;
    const secPerBeat = 60 / Math.max(40, this.piece.tempoBpm || 96);
    const times: number[] = new Array(steps.length);
    let cursor = 0;
    for (let i = 0; i < steps.length; i++) {
      times[i] = cursor;
      const s = steps[i];
      const dt = typeof s.stepSec === 'number' && s.stepSec > 0 ? s.stepSec : Math.max(0.02, s.beats * secPerBeat);
      cursor += dt;
    }
    this.stepStartTimes = times;
    this.pieceDurationSec = Math.max(0.5, cursor);
  }

  private kickVocalDecode(slug: string): void {
    if (this.synth.isVocalLoaded(slug)) {
      this.vocalLoading = false;
      return;
    }
    this.vocalLoading = true;
    void this.synth.prefetchVocalStem(slug).then((buf) => {
      if (this.piece.vocalStem !== slug) return;
      this.vocalLoading = !buf && !this.synth.isVocalLoaded(slug);
      this.emitSnapshot(true);
    });
  }

  public toggleVocal(): boolean {
    const next = !this.synth.isVocalEnabled();
    if (next && this.synth.getVocalVolume() <= 0.01) {
      this.synth.setVocalVolume(1.0);
    }
    this.synth.setVocalEnabled(next);
    this.emitSnapshot(true);
    return next;
  }

  /**
   * Decoupled 20ms wall-clock audio scheduler so music NEVER freezes or crawls
   * when requestAnimationFrame throttles (background tabs, occluded windows,
   * offscreen scroll, laptop power-save, or WebGL compositor dips).
   */
  public startScheduler(): void {
    if (this.schedulerTimer !== null || typeof window === 'undefined') return;
    this.lastScoreClockMs = performance.now();
    this.schedulerTimer = window.setInterval(() => {
      this.tickScoreClock(performance.now());
    }, 20);
  }

  public stopScheduler(): void {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private clearVisualKeys(): void {
    for (const ks of this.keyStates.values()) {
      ks.pressed = false;
      ks.autoReleaseAt = 0;
    }
  }

  /**
   * Monotonic score clock shared safely between 60fps rAF and the 20ms fallback interval:
   * - Foreground 60fps: tight A/V sync between paw animation and audio strike
   * - Throttled/background rAF (0-1 FPS): 20ms interval keeps tempo 100% rock-solid!
   */
  public tickScoreClock(nowMs = performance.now()): void {
    if (this.lastScoreClockMs === 0) {
      this.lastScoreClockMs = nowMs;
      return;
    }
    const rawElapsed = (nowMs - this.lastScoreClockMs) / 1000;
    if (rawElapsed <= 0) return;
    this.lastScoreClockMs = nowMs;

    const takeoverPaused = this.mode === 'seamless' && nowMs - this.lastPlayerInputAt < 1650;
    if (!this.catAutoPlaying || this.mode === 'free' || this.mode === 'rhythm' || takeoverPaused) {
      if (this.piece.vocalStem && this.mode !== 'rhythm' && this.synth.isVocalPlaying(this.piece.vocalStem)) {
        this.synth.stopVocalStem(0.03);
      }
      return;
    }

    // Hardware-clock-locked playback for pieces with a synchronized vocal stem (0.0ms A/V drift!)
    const vocalSlug = this.piece.vocalStem;
    if (vocalSlug) {
      if (!this.synth.isRunning()) {
        // Hold cleanly at t=0.000s until user unlocks audio so intro & vocals never start chopped!
        if (!this.synth.isVocalLoaded(vocalSlug)) {
          this.kickVocalDecode(vocalSlug);
        }
        return;
      }

      let vocalT = this.synth.getVocalPlaybackTime(vocalSlug);
      if (vocalT === null) {
        if (!this.synth.isVocalLoaded(vocalSlug)) {
          this.kickVocalDecode(vocalSlug);
          // Wait cleanly at t=0 for first-load MP3 decode (~0.3s) so piano & vocals begin together at 0.000s!
          if (this.stepIndex === 0) return;
          this.scoreSongTimeSec += Math.min(0.28, rawElapsed);
        } else {
          this.vocalLoading = false;
          if (this.synth.startVocalStem(vocalSlug, this.scoreSongTimeSec, this.piece.vocalGain ?? 1.28)) {
            vocalT = this.synth.getVocalPlaybackTime(vocalSlug);
          }
        }
      }
      if (vocalT !== null) {
        this.vocalLoading = false;
        this.scoreSongTimeSec = vocalT;
      }

      const steps = this.piece.steps;
      let fired = 0;
      while (
        this.stepIndex < steps.length &&
        this.stepStartTimes[this.stepIndex] <= this.scoreSongTimeSec + 0.004 &&
        fired < 6
      ) {
        this.advanceScoreStep('cat', 1.0, false);
        fired += 1;
      }
      this.sheetProgress = Math.min(1, this.scoreSongTimeSec / Math.max(0.5, this.pieceDurationSec));

      if (this.scoreSongTimeSec >= this.pieceDurationSec + 0.08 && this.stepIndex >= steps.length) {
        this.synth.stopVocalStem(0.05);
        this.pendingPieceEnd = false;
        if (this.onPieceEnded?.() === true) {
          return;
        }
        // Loop cleanly from t=0.000s
        this.stepIndex = 0;
        this.scoreSongTimeSec = 0;
        this.sheetProgress = 0;
        this.emitSnapshot(true);
      }
      return;
    }

    // Cap catch-up window at 280ms so waking from OS sleep never bursts dozens of notes at once
    const elapsed = Math.min(0.28, rawElapsed);
    this.nextAutoBeatIn -= elapsed;
    let fired = 0;
    while (this.nextAutoBeatIn <= 0 && fired < 3) {
      this.advanceScoreStep('cat', 1.0, true);
      fired += 1;
    }
    if (this.nextAutoBeatIn < 0) {
      this.nextAutoBeatIn = 0;
    }
  }

  public isPlayerTakeoverActive(nowMs = performance.now()): boolean {
    if (this.mode === 'listen') {
      return false;
    }
    if (this.mode === 'seamless') {
      return nowMs - this.lastPlayerInputAt < 1650;
    }
    if (this.mode === 'duet') {
      return nowMs - this.lastPlayerInputAt < 1400;
    }
    return nowMs - this.lastPlayerInputAt < 2500;
  }

  public getSnapshot(): PianoStageSnapshot {
    return {
      mode: this.mode,
      pieceId: this.piece.id,
      activePieceKey: this.activePieceKey,
      finish: this.finish,
      catAutoPlaying: this.catAutoPlaying,
      playerTakeoverActive: this.isPlayerTakeoverActive(),
      stepIndex: this.stepIndex,
      stepCount: this.piece.steps.length,
      lastNoteText: this.lastNoteText,
      sustainPedal: this.synth.isSustainPedal(),
      showBowtie: this.attire !== 'none',
      attire: this.attire,
      notesPlayed: this.notesPlayed,
      hasVocalStem: Boolean(this.piece.vocalStem),
      vocalEnabled: this.synth.isVocalEnabled(),
      vocalLoading: this.vocalLoading,
    };
  }

  public emitSnapshot(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastSnapshotEmitAt < 80) return;
    this.lastSnapshotEmitAt = now;
    this.onSnapshotCb?.(this.getSnapshot());
  }

  public setMode(mode: PianoPlayMode): void {
    this.mode = mode;
    this.synth.stopVocalStem(0.03);
    if (mode === 'free') {
      this.catAutoPlaying = false;
      this.synth.allNotesOff(0.08);
      this.clearVisualKeys();
    } else if (mode === 'rhythm') {
      this.catAutoPlaying = true;
      this.synth.allNotesOff(0.08);
      this.clearVisualKeys();
      this.lastScoreClockMs = performance.now();
    } else {
      this.catAutoPlaying = true;
      this.nextAutoBeatIn = 0.22;
      this.lastScoreClockMs = performance.now();
    }
    this.emitSnapshot(true);
  }

  /** Trigger a joyous closed-eye immersion flourish (e.g. on high rhythm combos!). */
  public triggerComboFlourish(durationMs = 2400): void {
    const nowMs = performance.now();
    this.blissUntil = Math.max(this.blissUntil, nowMs + 1100);
    if (nowMs >= this.soulfulUntil) {
      this.soulfulDir = this.soulfulDir > 0 ? -1 : 1;
      this.soulfulUntil = nowMs + durationMs;
      this.nextSoulfulAt = this.soulfulUntil + 4500;
    }
  }

  public setPiece(id: ClassicalPieceId): void {
    void this.loadPiece(id);
  }

  public async loadPiece(id: ClassicalPieceId): Promise<ClassicalPiece> {
    const seq = ++this.pieceLoadSeq;
    const safeId: ClassicalPieceId = id in PIECE_META ? id : 'fur-elise';
    this.synth.allNotesOff(0.08);
    this.synth.stopVocalStem(0.03);
    this.clearVisualKeys();

    const cached = getCachedClassicalPiece(safeId);
    if (cached) {
      this.applyLoadedPiece(cached, safeId);
      return cached;
    }

    // Apply lightweight metadata placeholder synchronously so UI/title update at 0ms latency
    this.piece = createPlaceholderPiece(safeId);
    this.activePieceKey = safeId;
    this.stepStartTimes = [];
    this.pieceDurationSec = 1;
    this.stepIndex = 0;
    this.scoreSongTimeSec = 0;
    this.vocalLoading = false;
    this.pendingPieceEnd = false;
    this.sheetProgress = 0;
    this.emitSnapshot(true);

    const loaded = await loadClassicalPiece(safeId);
    if (seq !== this.pieceLoadSeq) return loaded;
    this.applyLoadedPiece(loaded, safeId);
    this.onPieceLoaded?.(loaded, safeId);
    return loaded;
  }

  private applyLoadedPiece(piece: ClassicalPiece, pieceKey: string): void {
    this.piece = piece;
    this.activePieceKey = pieceKey;
    this.rebuildStepTimeline();
    this.stepIndex = 0;
    this.scoreSongTimeSec = 0;
    this.vocalLoading = false;
    this.pendingPieceEnd = false;
    this.sheetProgress = 0;
    this.nextAutoBeatIn = 0.22;
    this.lastScoreClockMs = performance.now();
    this.soulfulUntil = 0;
    this.nextSoulfulAt = performance.now() + 5000;
    this.duetChordCursor = 0;
    this.synth.warmPieceAnchors(piece);
    if (this.piece.vocalStem) {
      this.kickVocalDecode(this.piece.vocalStem);
    }
    this.emitSnapshot(true);
  }

  public setCustomPiece(piece: ClassicalPiece, pieceKey: string): void {
    this.pieceLoadSeq += 1;
    this.synth.allNotesOff(0.08);
    this.synth.stopVocalStem(0.03);
    this.clearVisualKeys();
    this.applyLoadedPiece(piece, pieceKey);
  }

  public dispose(): void {
    this.pieceLoadSeq += 1;
    this.stopScheduler();
    this.onPieceLoaded = null;
    this.onPieceEnded = null;
    this.particles.length = 0;
    this.stepStartTimes = [];
    this.synth.dispose();
    clearClassicalPieceCache();
  }

  public setFinish(finish: PianoFinishId): void {
    this.finish = finish;
    this.emitSnapshot(true);
  }

  public setAttire(attire: PianoAttireId): void {
    this.attire = attire;
    this.showBowtie = attire !== 'none';
    this.emitSnapshot(true);
  }

  public toggleAutoPlay(): void {
    this.catAutoPlaying = !this.catAutoPlaying;
    if (this.catAutoPlaying) {
      this.synth.unlock();
      if (this.mode === 'free') this.mode = 'seamless';
      this.nextAutoBeatIn = 0.14;
      this.lastScoreClockMs = performance.now();
    } else {
      this.synth.allNotesOff(0.10);
      this.synth.stopVocalStem(0.04);
      this.clearVisualKeys();
    }
    this.emitSnapshot(true);
  }

  public restartPiece(): void {
    this.synth.allNotesOff(0.08);
    this.synth.stopVocalStem(0.025);
    this.clearVisualKeys();
    this.stepIndex = 0;
    this.scoreSongTimeSec = 0;
    this.pendingPieceEnd = false;
    this.sheetProgress = 0;
    this.nextAutoBeatIn = 0.15;
    this.lastScoreClockMs = performance.now();
    this.emitSnapshot(true);
  }

  public seekToRatio(ratio: number): void {
    const steps = this.piece.steps;
    if (!steps.length) return;
    const clamped = Math.max(0, Math.min(0.995, ratio));
    this.synth.allNotesOff(0.06);
    this.synth.stopVocalStem(0.02);
    this.clearVisualKeys();
    if (this.piece.vocalStem) {
      const targetSec = clamped * this.pieceDurationSec;
      this.scoreSongTimeSec = targetSec;
      let idx = 0;
      while (idx < steps.length && this.stepStartTimes[idx] < targetSec - 0.02) idx += 1;
      this.stepIndex = Math.min(steps.length - 1, idx);
      this.sheetProgress = clamped;
    } else {
      this.stepIndex = Math.max(0, Math.min(steps.length - 1, Math.floor(clamped * steps.length)));
      this.sheetProgress = this.stepIndex / Math.max(1, steps.length);
    }
    this.pendingPieceEnd = false;
    this.nextAutoBeatIn = 0.08;
    this.lastScoreClockMs = performance.now();
    this.emitSnapshot(true);
  }

  /**
   * Play a note at its TRUE full 88-key Concert Grand pitch (`rawMidi: 21..108`),
   * while animating the matching visual key & cat paw on the 30-key mini piano!
   */
  public triggerKey(
    rawMidi: number,
    opts: {
      hand?: 'L' | 'R';
      vel?: number;
      source: 'cat' | 'player';
      autoHoldMs?: number;
      spawnParticle?: boolean;
    },
  ): void {
    const audioMidi = clampMidiToGrandPiano(rawMidi);
    const visualMidi = clampMidiToKeyboard(audioMidi);
    const def = PIANO_KEY_BY_MIDI.get(visualMidi);
    if (!def) return;
    const now = performance.now();
    const vel = opts.vel ?? 0.78;
    const hand = opts.hand ?? (audioMidi < 60 ? 'L' : 'R');

    // Full 88-key acoustic sound!
    this.synth.noteOn(audioMidi, vel, opts.autoHoldMs ? opts.autoHoldMs / 1000 : undefined);

    // Visual key depression & glow on the 30-key desktop mini piano
    const ks = this.keyStates.get(visualMidi);
    if (ks) {
      ks.pressed = true;
      ks.pressAmt = Math.max(ks.pressAmt, 0.85);
      ks.glow = 1.0;
      ks.source = opts.source;
      ks.autoReleaseAt = opts.autoHoldMs ? now + Math.min(720, opts.autoHoldMs) : 0;
    }

    const normX = midiToNormalizedX(visualMidi);
    let chosenHand: 'L' | 'R' = hand;
    if (chosenHand === 'L' && normX > 0.64 && this.paws.R.x >= normX - 0.04) {
      chosenHand = 'R';
    } else if (chosenHand === 'R' && normX < 0.34 && this.paws.L.x <= normX + 0.04) {
      chosenHand = 'L';
    }
    const paw = this.paws[chosenHand];
    paw.targetX = normX;
    paw.onBlack = def.isBlack;
    paw.press = 1.0;
    paw.squash = 1.0;
    paw.lastHitAt = now;

    this.lastAnyStrikeAt = now;
    if (opts.source === 'player') {
      this.lastPlayerInputAt = now;
    }
    this.notesPlayed += 1;
    this.swayEnergy = Math.min(1, this.swayEnergy + 0.28);
    // Gently bias gaze target toward melody/right-hand notes so rapid LH/RH alternation
    // never jerks the pianist's head back and forth like a ping-pong match!
    const desiredLook = (normX - 0.5) * 0.95;
    const lookBlend = chosenHand === 'R' ? 0.34 : 0.10;
    this.lookTargetX += (desiredLook - this.lookTargetX) * lookBlend;

    const label = formatFullMidiLabel(audioMidi);
    this.lastNoteText = `${opts.source === 'player' ? '✨' : '♪'} ${label.noteName} · ${label.solfege}`;

    if (opts.spawnParticle !== false && (typeof document === 'undefined' || !document.hidden)) {
      const glyphs = opts.source === 'player' ? ['♫', '♪', '♬', '✨'] : ['♪', '♫', '♬'];
      this.particles.push({
        id: this.nextParticleId++,
        glyph: glyphs[this.nextParticleId % glyphs.length],
        normX,
        age: 0,
        lifetime: 1.3 + Math.random() * 0.4,
        driftX: (Math.random() - 0.5) * 0.14,
        color: opts.source === 'player' ? '#fde68a' : '#f8d58b',
        size: opts.source === 'player' ? 16 : 14,
        source: opts.source,
      });
      if (this.particles.length > 20) {
        this.particles.splice(0, this.particles.length - 20);
      }
    }

    this.emitSnapshot(false);
  }

  public releaseKey(midi: number): void {
    const audioMidi = clampMidiToGrandPiano(midi);
    const visualMidi = clampMidiToKeyboard(audioMidi);
    this.synth.noteOff(audioMidi);
    const ks = this.keyStates.get(visualMidi);
    if (ks) {
      ks.pressed = false;
      ks.autoReleaseAt = 0;
    }
  }

  /** Advance one full-polyphony step of the current classical piece (auto-play or seamless player takeover!). */
  public advanceScoreStep(source: 'cat' | 'player', velocityBoost = 1.0, preserveOvershoot = false): void {
    const steps = this.piece.steps;
    if (!steps.length) return;
    if (this.pendingPieceEnd) {
      this.pendingPieceEnd = false;
      if (this.onPieceEnded?.() === true) {
        return;
      }
      this.stepIndex = 0;
    }
    const s = steps[this.stepIndex % steps.length];
    const secPerBeat = 60 / this.piece.tempoBpm;
    const stepDurSec = typeof s.stepSec === 'number' && s.stepSec > 0 ? s.stepSec : s.beats * secPerBeat;

    // Smooth chord-density headroom so lush 4-note classical chords stay warm & clear
    const chordScale = s.notes.length > 2 ? 1 / Math.pow(s.notes.length / 2, 0.28) : 1.0;

    s.notes.forEach((note, idx) => {
      const rawHoldSec =
        typeof note.durSec === 'number' && note.durSec > 0
          ? note.durSec
          : (note.durBeats ?? s.beats * 1.15) * secPerBeat;
      const minHoldMs = this.piece.tempoBpm >= 138 ? 82 : 120;
      const holdMs = Math.max(minHoldMs, Math.min(4000, rawHoldSec * 1000));
      this.triggerKey(note.midi, {
        hand: note.hand,
        vel: Math.min(0.96, (note.vel ?? 0.76) * velocityBoost * chordScale),
        source,
        autoHoldMs: holdMs,
        // Spawn 1 particle for the melody/top note of a chord so visuals stay graceful
        spawnParticle: idx === s.notes.length - 1,
      });
    });

    if (s.phraseEnd) {
      const nowMs = performance.now();
      this.blissUntil = nowMs + 920;
      // Trigger a soulful closed-eye immersion right on expressive cadences when due!
      if (this.nextSoulfulAt === 0) {
        this.nextSoulfulAt = nowMs + 4800;
      } else if (nowMs >= this.nextSoulfulAt && nowMs >= this.soulfulUntil) {
        this.soulfulDir = this.soulfulDir > 0 ? -1 : 1;
        this.soulfulUntil = nowMs + 2700 + Math.random() * 1400;
        this.nextSoulfulAt = this.soulfulUntil + 5600 + Math.random() * 5200;
      }
    }

    const reachedEnd = this.stepIndex + 1 >= steps.length;
    this.stepIndex = reachedEnd ? steps.length : this.stepIndex + 1;
    this.pendingPieceEnd = reachedEnd;
    this.sheetProgress = Math.min(1, this.stepIndex / Math.max(1, steps.length));
    if (preserveOvershoot) {
      this.nextAutoBeatIn += stepDurSec;
    } else {
      this.nextAutoBeatIn = stepDurSec;
      this.lastScoreClockMs = performance.now();
    }
    this.emitSnapshot(false);
  }

  /** Called whenever the user presses a physical computer keyboard key! */
  public onComputerKeyDown(code: string, key: string): boolean {
    if (
      code.startsWith('Shift') ||
      code.startsWith('Control') ||
      code.startsWith('Alt') ||
      code.startsWith('Meta') ||
      code === 'Tab' ||
      code === 'CapsLock' ||
      code === 'Escape' ||
      (code.startsWith('F') && code.length <= 3 && /^F\d+$/.test(code))
    ) {
      return false;
    }

    this.synth.unlock();
    const now = performance.now();

    if (this.mode === 'listen' || this.mode === 'rhythm') {
      return false;
    }

    if (this.mode === 'free') {
      const mapped = PIANO_KEY_BY_CODE.get(code);
      if (mapped) {
        this.triggerKey(mapped.midi, {
          hand: mapped.defaultHand,
          vel: 0.84,
          source: 'player',
        });
        return true;
      }
      const penta = [60, 62, 64, 67, 69, 72, 74, 76];
      const hash = (key.charCodeAt(0) || code.charCodeAt(0) || 0) % penta.length;
      this.triggerKey(penta[hash], { hand: 'R', vel: 0.76, source: 'player', autoHoldMs: 320 });
      return true;
    }

    if (this.mode === 'seamless') {
      const gap = now - this.lastPlayerInputAt;
      const velBoost = gap < 180 ? 1.1 : gap < 420 ? 1.03 : 0.96;
      this.advanceScoreStep('player', velBoost);
      this.emitSnapshot(true);
      return true;
    }

    // Mode === 'duet' (Four-Hands Duet!):
    const stepsLen = this.piece.steps.length;
    const currentStep =
      stepsLen > 0
        ? this.piece.steps[Math.max(0, (this.stepIndex - 1 + stepsLen) % stepsLen)]
        : undefined;
    const pool = currentStep?.harmonyMidis?.length ? currentStep.harmonyMidis : [64, 67, 69, 72, 76];
    const charSeed = (code.charCodeAt(code.length - 1) || 0) + this.duetChordCursor;
    this.duetChordCursor = (this.duetChordCursor + 1) % pool.length;
    const chosenMidi = pool[charSeed % pool.length];
    this.triggerKey(chosenMidi, {
      hand: 'R',
      vel: 0.86,
      source: 'player',
      autoHoldMs: 360,
    });
    this.emitSnapshot(true);
    return true;
  }

  public onComputerKeyUp(code: string): void {
    if (this.mode !== 'free') return;
    const mapped = PIANO_KEY_BY_CODE.get(code);
    if (mapped) {
      this.releaseKey(mapped.midi);
    }
  }

  /** Step visual simulation every animation frame (dt in seconds); audio clock stays rAF-independent. */
  public step(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const now = performance.now();

    // Advance shared monotonic score clock (tight A/V lock at 60fps; 20ms interval takes over if rAF throttles)
    this.tickScoreClock(now);

    for (const ks of this.keyStates.values()) {
      if (ks.pressed && ks.autoReleaseAt > 0 && now >= ks.autoReleaseAt) {
        ks.pressed = false;
        ks.autoReleaseAt = 0;
      }
      const targetPress = ks.pressed ? 1 : 0;
      ks.pressAmt += (targetPress - ks.pressAmt) * (1 - Math.exp(-safeDt * (ks.pressed ? 34 : 15)));
      ks.glow = Math.max(0, ks.glow - safeDt * (ks.pressed ? 0.55 : 2.3));
    }

    // 240Hz sub-stepped 2nd-order spring paw glide across full 30-key mini keyboard
    const restX: Record<'L' | 'R', number> = { L: 0.28, R: 0.68 };
    const subSteps = Math.max(1, Math.ceil(safeDt * 240));
    const h = safeDt / subSteps;
    const isVirtuoso = this.piece.tempoBpm >= 138;
    const w = 2 * Math.PI * (isVirtuoso ? 12.2 : 8.6);
    const damp = isVirtuoso ? 0.92 : 0.90;

    for (const side of ['L', 'R'] as const) {
      const p = this.paws[side];
      const idleSec = (now - p.lastHitAt) / 1000;
      if (idleSec > 1.05) {
        p.targetX += (restX[side] - p.targetX) * (1 - Math.exp(-safeDt * 2.2));
        p.onBlack = false;
      }
      const minX = side === 'L' ? 0.02 : 0.24;
      const maxX = side === 'L' ? 0.76 : 0.98;
      const clampedTarget = Math.max(minX, Math.min(maxX, p.targetX));

      for (let s = 0; s < subSteps; s++) {
        p.velX += (w * w * (clampedTarget - p.x) - 2 * damp * w * p.velX) * h;
        p.x += p.velX * h;
      }
      if (p.x < minX) {
        p.x = minX;
        p.velX = 0;
      } else if (p.x > maxX) {
        p.x = maxX;
        p.velX = 0;
      }

      const holdWindow = isVirtuoso ? 0.085 : 0.15;
      const wantPress = idleSec < holdWindow ? 1 : 0;
      p.press += (wantPress - p.press) * (1 - Math.exp(-safeDt * (wantPress ? 46 : isVirtuoso ? 24 : 14)));
      p.squash = Math.max(0, p.squash - safeDt * (isVirtuoso ? 9.5 : 6.5));
    }

    if (this.paws.L.x > this.paws.R.x - 0.065) {
      if (this.paws.L.lastHitAt >= this.paws.R.lastHitAt) {
        this.paws.R.x = Math.min(0.98, this.paws.L.x + 0.065);
      } else {
        this.paws.L.x = Math.max(0.02, this.paws.R.x - 0.065);
      }
    }

    const activeRecently = now - this.lastAnyStrikeAt < 1800;
    const tempoHz = (this.piece.tempoBpm / 60) * 0.42;
    this.swayPhase = (this.swayPhase + safeDt * Math.PI * 2 * (activeRecently ? tempoHz : 0.32)) % (Math.PI * 2);
    this.swayEnergy = Math.max(0, this.swayEnergy - safeDt * (activeRecently ? 0.28 : 0.95));

    // Also allow soulful closed-eye immersion to blossom organically even in long legato pieces without dense phraseEnd tags
    if (activeRecently && this.notesPlayed >= 12) {
      if (this.nextSoulfulAt === 0) {
        this.nextSoulfulAt = now + 5200;
      } else if (now >= this.nextSoulfulAt + 1800 && now >= this.soulfulUntil) {
        this.soulfulDir = this.soulfulDir > 0 ? -1 : 1;
        this.soulfulUntil = now + 2600 + Math.random() * 1300;
        this.nextSoulfulAt = this.soulfulUntil + 5800 + Math.random() * 5200;
      }
    }
    const wantSoulful = activeRecently && now < this.soulfulUntil ? 1 : 0;
    this.soulfulAmt += (wantSoulful - this.soulfulAmt) * (1 - Math.exp(-safeDt * (wantSoulful ? 4.2 : 5.6)));

    const wantBliss = now < this.blissUntil && activeRecently ? 1 : 0;
    this.blissAmt += (wantBliss - this.blissAmt) * (1 - Math.exp(-safeDt * 6.5));

    // Serene slow gaze smoothing (zero frantic head-turn jitter!)
    if (!activeRecently) {
      this.lookTargetX *= Math.exp(-safeDt * 2.0);
    }
    this.lookX += (this.lookTargetX - this.lookX) * (1 - Math.exp(-safeDt * 2.8));

    const wantTakeover = this.isPlayerTakeoverActive(now) ? 1 : 0;
    const prevTakeover = this.takeoverBlend > 0.5;
    this.takeoverBlend += (wantTakeover - this.takeoverBlend) * (1 - Math.exp(-safeDt * 8));
    if ((this.takeoverBlend > 0.5) !== prevTakeover) {
      this.emitSnapshot(true);
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.age += safeDt;
      if (pt.age >= pt.lifetime) {
        this.particles.splice(i, 1);
      }
    }
  }
}
