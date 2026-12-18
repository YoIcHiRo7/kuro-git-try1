import type {
  PianoAttireId,
  PianoFinishId,
  PianoPlayMode,
} from './pianoAudio';
import type {
  RhythmClipMode,
  RhythmDifficulty,
  RhythmKeymap,
  RhythmLaneCount,
} from './pianoRhythm';
import type { PianoCameraPresetId } from './pianoStage3d';
import type { PianoHistoryRecord } from './pianoHistory';

export const PIANO_PANEL_STATE_EVENT = 'kuro-piano-panel-state';
export const PIANO_PANEL_CMD_EVENT = 'kuro-piano-panel-cmd';
export const PIANO_PANEL_READY_EVENT = 'kuro-piano-panel-ready';
export const PIANO_PANEL_CLOSED_EVENT = 'kuro-piano-panel-closed';

export interface PianoPanelCustomPieceItem {
  key: string;
  title: string;
  sub: string;
  isMcp?: boolean;
}

export interface PianoPanelRhythmState {
  lanes: RhythmLaneCount;
  keymap: RhythmKeymap;
  difficulty: RhythmDifficulty;
  clipMode: RhythmClipMode;
  isClipped: boolean;
  durationSec: number;
  fullDurationSec: number;
  assistOn: boolean;
}

export interface PianoPanelStatePayload {
  stageKind: '3d' | '2d';
  breedId: string;
  locale: string;
  pieceKey: string;
  mode: PianoPlayMode;
  playOrder: 'shuffle' | 'list' | 'single';
  camera: PianoCameraPresetId;
  freeOrbit: boolean;
  attire: PianoAttireId;
  finish: PianoFinishId;
  pianoVol: number;
  rhythm: PianoPanelRhythmState | null;
  customPieces: PianoPanelCustomPieceItem[];
  importHint: string;
  importHintIsErr: boolean;
}

export type PianoPanelCommand =
  | { type: 'select-piece'; key: string }
  | { type: 'set-mode'; mode: PianoPlayMode }
  | { type: 'cycle-play-order' }
  | { type: 'rhythm-set-lanes'; lanes: RhythmLaneCount }
  | { type: 'rhythm-toggle-keymap' }
  | { type: 'rhythm-cycle-difficulty' }
  | { type: 'rhythm-toggle-clip' }
  | { type: 'rhythm-toggle-assist' }
  | { type: 'cycle-camera' }
  | { type: 'toggle-free-orbit' }
  | { type: 'cycle-attire' }
  | { type: 'toggle-finish' }
  | { type: 'set-volume'; volume: number }
  | { type: 'import-pasted-json'; rawText: string }
  | { type: 'import-file'; name: string; kind: 'midi' | 'json'; data: string }
  | { type: 'delete-custom-piece'; key: string }
  | { type: 'open-history'; record: PianoHistoryRecord }
  | { type: 'close' };
