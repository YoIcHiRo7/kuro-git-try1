export type CompanionMode = 'quiet' | 'clingy';
export type CompanionBubbleStyle = 'text' | 'emoji';

export type CompanionGiftKind =
  | 'ginkgo'
  | 'dried_fish'
  | 'candy'
  | 'paper_star'
  | 'clover';

export type CompanionSceneId =
  | 'load_surge'
  | 'new_record'
  | 'late_night'
  | 'morning_after_late'
  | 'focus_break'
  | 'reunion'
  | 'anniversary'
  | 'worry_toss'
  | 'gift_claimed';

export interface CatBondMemory {
  chinScratches: number;
  headPats: number;
  noseBoops: number;
  tailPokes: number;
  scruffDrags: number;
  treatsByFlavor: Record<string, number>;
  worryTossed: number;
  restAccepted: number;
}

export interface CompanionGift {
  id: string;
  date: string;
  kind: CompanionGiftKind | string;
  note: string;
}

export interface CompanionSnapshot {
  firstMetDate: string;
  activeDays: number;
  daysTogether: number;
  hoursSinceLastActive: number;
  hasBaseline: boolean;
  baselineSampleDays: number;
  todayDate: string;
  todayKeysSoFar: number;
  todayClicksSoFar: number;
  baselineKeysAtCurrentHour: number;
  usualEndHour: number | null;
  bestDayKeys: number;
  bestDayDate: string | null;
  prevBestDayKeys: number;
  stayedUpLastNight: boolean;
  lastLateNightHour: number | null;
  prevLateNightDate: string | null;
  isAnniversaryDay: number | null;
  anniversaryGreetedToday: boolean;
  preferredPetZone: 'chin' | 'head' | 'tail' | null;
  chinAnticipateUnlocked: boolean;
  tailGuardUnlocked: boolean;
  favoriteTreatFlavor: string | null;
  catBond: CatBondMemory;
  dailyBubblesUsed: number;
  lastBubbleTs: number;
  giftCount: number;
  recentGifts: CompanionGift[];
  cooldowns: Record<string, number>;
}

export interface CompanionHabitFlags {
  chinAnticipate: boolean;
  tailGuard: boolean;
}

export interface CompanionBubbleAction {
  label: string;
  onClick: () => void;
}

export interface CompanionBubbleSpec {
  sceneId: CompanionSceneId;
  icon: string;
  text: string;
  emojiOnly: string;
  ttlMs: number;
  action?: CompanionBubbleAction;
}

export interface CompanionDirectorTarget {
  triggerCurious: (durMs?: number) => void;
  triggerHappy: (durMs?: number) => void;
  triggerDoze: () => void;
  triggerWake: () => void;
  triggerYawn: () => void;
  triggerStretch: () => void;
  triggerGroom: () => void;
  triggerKnead: () => void;
  triggerWave: () => void;
  triggerCheer: () => void;
  triggerSlowBlink: () => void;
  triggerChinScratch: (durMs?: number) => void;
  triggerTailPat: () => void;
  playSoftPurr: (durMs?: number) => void;
  setNightLampVisual: (active: boolean) => void;
  setPetHabits: (habits: CompanionHabitFlags) => void;
  onBubbleVisibilityChange: () => void;
  onGiftVisibilityChange?: () => void;
  onWorryBallVisibilityChange?: () => void;
  isNonCatBreed: () => boolean;
}
