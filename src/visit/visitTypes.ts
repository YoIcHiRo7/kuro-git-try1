import type { CollarColorId } from '../catEngine3d';
import type { CatNameTagConfig } from '../catNameTag';
import type { CatSkinConfig } from '../catSkins';
import type { AccessorySlot, AccessoryTabSlot, AccessoryTransform, CustomCatParts2D } from '../wardrobeTypes';

export type VisitHubTab = 'desk' | 'piano';
export type VisitCoopGameId = 'fishing' | 'cafe';
export type VisitRoomRole = 'host' | 'guest';
export type VisitGuestDockMode = 'co-type' | 'beside' | 'stack' | 'stack-host-top' | 'free' | 'edge-left' | 'edge-right';
export type VisitDoorPolicy = 'all' | 'friends' | 'dnd';
export type VisitGuestProp = 'pure' | 'cushion' | 'scratcher' | 'cafe' | 'book';
export type VisitMatchVibe = 'any' | 'chill' | 'piano' | 'fishing';
export type VisitFriendExchangeState = 'none' | 'sent' | 'received' | 'friends' | 'declined';

export interface VisitStrangerPreset {
  id: string;
  emoji: string;
  shortLabel: string;
  text: string;
}

export const VISIT_STRANGER_PRESETS: readonly VisitStrangerPreset[] = [
  { id: 'hi', emoji: '👋', shortLabel: '打招呼', text: '👋 哈喽！来一起陪坐摸鱼~' },
  { id: 'focus', emoji: '📚', shortLabel: '一起冲', text: '📚 一起认真工作学习冲呀！' },
  { id: 'cute', emoji: '✨', shortLabel: '夸可爱', text: '✨ 你的小宠物太可爱啦！' },
  { id: 'coffee', emoji: '☕', shortLabel: '喝口水', text: '☕ 休息一下喝口水吧~' },
  { id: 'piano', emoji: '🎹', shortLabel: '约弹琴', text: '🎹 要不要一起弹首 4K 钢琴？' },
  { id: 'bye', emoji: '👋', shortLabel: '先撤啦', text: '👋 今天很开心，先撤啦~' },
];

export const VISIT_MATCH_VIBE_META: Record<VisitMatchVibe, { emoji: string; label: string }> = {
  any: { emoji: '🎲', label: '随便偶遇' },
  chill: { emoji: '☕', label: '摸鱼陪坐' },
  piano: { emoji: '🎹', label: '找人音游' },
  fishing: { emoji: '🎣', label: '出海钓鱼' },
};

export interface VisitGuestPropMeta {
  id: VisitGuestProp;
  emoji: string;
  label: string;
  shortLabel: string;
  selfSwitchBubble: string;
  peerSwitchBubble: (nick: string) => string;
}

export const VISIT_GUEST_PROP_ORDER: readonly VisitGuestProp[] = [
  'cushion',
  'book',
  'cafe',
  'scratcher',
  'pure',
];

export const VISIT_GUEST_PROP_META: Record<VisitGuestProp, VisitGuestPropMeta> = {
  cushion: {
    id: 'cushion',
    emoji: '🛋️',
    label: '猫窝圆垫',
    shortLabel: '猫窝',
    selfSwitchBubble: '🛋️ 铺好毛绒猫窝圆垫，软乎乎陪你~',
    peerSwitchBubble: (nick) => `🛋️ ${nick} 抱来毛绒猫窝窝好啦~`,
  },
  book: {
    id: 'book',
    emoji: '📖',
    label: '翻页小书',
    shortLabel: '小书',
    selfSwitchBubble: '📖 摊开小书来云自习，一起卷~',
    peerSwitchBubble: (nick) => `📖 ${nick} 抱出小书开始认真自习啦~`,
  },
  cafe: {
    id: 'cafe',
    emoji: '☕',
    label: '热拿铁',
    shortLabel: '拿铁',
    selfSwitchBubble: '☕ 端杯猫咖热拿铁来摸会儿鱼~',
    peerSwitchBubble: (nick) => `☕ ${nick} 端了杯热拿铁来摸鱼~`,
  },
  scratcher: {
    id: 'scratcher',
    emoji: '📦',
    label: '猫抓板',
    shortLabel: '抓板',
    selfSwitchBubble: '📦 搬出瓦楞猫抓板，忙起来咔嚓挠！',
    peerSwitchBubble: (nick) => `📦 ${nick} 搬出猫抓板准备爆肝啦！`,
  },
  pure: {
    id: 'pure',
    emoji: '🐾',
    label: '纯猫无道具',
    shortLabel: '无道具',
    selfSwitchBubble: '🐾 收起小道具，乖乖揣手陪你~',
    peerSwitchBubble: (nick) => `🐾 ${nick} 收起小道具乖乖揣手陪坐~`,
  },
};

export interface SavedFriendEntry {
  uid: string;
  remark: string;
  lastNick?: string;
  lastBreed?: string;
  savedAt: number;
  lastVisitAt?: number;
  online?: boolean;
}

/** Compact serializable wardrobe accessories payload (IDs + colors + transforms + shortCodes; ZERO binary blobs over WS). */
export interface VisitAccessoryPayload {
  headTop: string | null;
  headTopColor?: string;
  headTopAccent?: string;
  face: string | null;
  neck: string | null;
  neckColor?: string;
  neckAccent?: string;
  headset?: boolean;
  transforms?: Partial<Record<AccessoryTabSlot, AccessoryTransform>>;
  communityCodes?: Partial<Record<AccessorySlot, string>>;
  customSlotShortCodes?: Partial<Record<AccessoryTabSlot, string>>;
}

/** Full serializable custom cat skin + collar + fish name-tag + wardrobe/plaza references synced between visiting friends. */
export interface VisitCatAppearance {
  skin: CatSkinConfig;
  collar: CollarColorId;
  nameTag: Partial<CatNameTagConfig>;
  santaHat?: boolean;
  christmasScarf?: boolean;
  crown?: { visible: boolean; variant: 'gold' | 'diamond' | 'twin' };
  /** Render dimension (`'2d'` or `'3d'`) so 2D cats render in flat-toon 2D style inside 3D co-op scenes. */
  renderMode?: '2d' | '3d';
  /** Skin Plaza adopt shortCode (e.g. `KC3D-NTSHCX`) so peer hydrates customParts3D / procedural3d / glb3d / sprite2d directly via CDN cache. */
  plazaShortCode?: string;
  /** True when this cat uses 3D custom painted/cropped parts so peers can request P2P fallback chunks if plazaShortCode is absent/local or CDN fetch fails. */
  hasCustomParts3D?: boolean;
  /** True when this character is a Skin Plaza `sprite_2d` character. */
  hasSprite2D?: boolean;
  accessories?: VisitAccessoryPayload;
}

export interface VisitPianoInvite {
  fromUid: string;
  fromNick: string;
  pieceKey: string;
  pieceTitle: string;
  lanes: 2 | 4 | 6;
  difficulty: 'easy' | 'halfbeat' | 'normal' | 'master';
  section?: 'highlight' | 'full';
}

export interface VisitGameInvite {
  fromUid: string;
  fromNick: string;
  game: VisitCoopGameId;
}

export interface VisitPeerProfile {
  uid: string;
  nick: string;
  breed: string;
}

export interface VisitIncomingKnock {
  fromUid: string;
  fromNick: string;
  fromBreed: string;
  mode: VisitHubTab;
  fromAppearance?: VisitCatAppearance | null;
}

export interface VisitRoomState {
  roomId: string;
  role: VisitRoomRole;
  mode: VisitHubTab;
  peer: VisitPeerProfile;
  matched?: boolean;
  anonymous?: boolean;
  freeChatUnlocked?: boolean;
  matchVibe?: VisitMatchVibe;
  friendState?: VisitFriendExchangeState;
  friendReqUsed?: boolean;
  incomingFriendReqNick?: string;
}

export interface RecentFriendEntry {
  uid: string;
  nick: string;
  lastSeenAt: number;
}

export type VisitConnectionStatus = 'connecting' | 'online' | 'reconnecting' | 'offline';
export type VisitPhase = 'idle' | 'peeking' | 'visiting';

/** Privacy-redacted keystroke pulse forwarded from desktop global hook (ZERO real characters!) */
export interface LocalKeyPulsePayload {
  hand: 'L' | 'R';
  zone: 0 | 1 | 2 | 3;
}

export type VisitNoticeKind = 'info' | 'waiting' | 'ok' | 'warn' | 'error';

export interface VisitOutgoingKnock {
  targetUid: string;
  targetNick?: string;
  sentAt: number;
}

export interface VisitIncomingFriendRequest {
  reqId: string;
  fromUid: string;
  fromNick: string;
  fromBreed: string;
  note: string;
  createdAt: number;
}

export type VisitMenuCommand =
  | { action: 'request-state' }
  | { action: 'visit-drawer-open' }
  | { action: 'visit-drawer-close' }
  | { action: 'refresh-friends' }
  | { action: 'knock'; targetUid: string; mode?: VisitHubTab }
  | { action: 'cancel-knock' }
  | { action: 'match-join'; vibe?: VisitMatchVibe }
  | { action: 'match-cancel' }
  | { action: 'friend-request' }
  | { action: 'friend-reply'; accept: boolean }
  | { action: 'send-preset-bubble'; presetId: string }
  | { action: 'accept' }
  | { action: 'decline' }
  | { action: 'accept-piano-invite' }
  | { action: 'decline-piano-invite' }
  | { action: 'leave' }
  | { action: 'toggle-aside' }
  | { action: 'set-dock-mode'; mode: VisitGuestDockMode }
  | { action: 'set-guest-prop'; prop: VisitGuestProp }
  | { action: 'set-door-policy'; policy: VisitDoorPolicy }
  | { action: 'save-friend'; uid: string; remark?: string; nick?: string }
  | { action: 'send-uid-friend-req'; targetUid: string; note?: string }
  | { action: 'reply-uid-friend-req'; reqId: string; fromUid: string; accept: boolean }
  | { action: 'update-friend-remark'; uid: string; remark: string }
  | { action: 'delete-friend'; uid: string }
  | { action: 'clear-notice' }
  | { action: 'send-bubble'; text: string }
  | { action: 'pet-guest'; kind?: 'head' | 'chin' }
  | { action: 'open-piano-coop' }
  | { action: 'demo-knock'; breed?: string; nick?: string }
  | { action: 'update-nick'; nick: string };

export interface VisitPublicSnapshot {
  myUid: string;
  myNick: string;
  status: VisitConnectionStatus;
  rttMs: number;
  onlineCount: number;
  phase: VisitPhase;
  demoMode: boolean;
  guestAside: boolean;
  guestDockMode?: VisitGuestDockMode;
  myGuestProp?: VisitGuestProp;
  peerGuestProp?: VisitGuestProp;
  doorPolicy?: VisitDoorPolicy;
  matching?: boolean;
  matchVibe?: VisitMatchVibe;
  matchQueueSize?: number;
  pendingKnock: VisitIncomingKnock | null;
  outgoingKnock?: VisitOutgoingKnock | null;
  room: VisitRoomState | null;
  recentFriends: RecentFriendEntry[];
  savedFriends?: SavedFriendEntry[];
  incomingFriendRequests?: VisitIncomingFriendRequest[];
  notice?: string;
  noticeKind?: VisitNoticeKind;
}

export interface VisitGuestSyncPayload {
  active: boolean;
  demoMode: boolean;
  dockMode: VisitGuestDockMode;
  peerUid: string;
  peerNick: string;
  peerDisplayName: string;
  peerBreed: string;
  appearance: VisitCatAppearance | null;
  /** Pre-resolved or P2P-fallback 3D custom parts forwarded over local Tauri IPC (main -> visit-guest, zero WS overhead). */
  peerCustomParts3D?: CustomCatParts2D | null;
  headphones: boolean;
  keyboardOrientation?: 'cat' | 'viewer';
  guestProp?: VisitGuestProp;
  anonymous?: boolean;
  freeChatUnlocked?: boolean;
  friendState?: VisitFriendExchangeState;
  friendReqUsed?: boolean;
  incomingFriendReqNick?: string;
}

export type VisitGuestFxPayload =
  | { kind: 'key'; zone: number }
  | { kind: 'co-key-down'; vk: number }
  | { kind: 'co-key-up'; vk: number }
  | { kind: 'co-key-release-all' }
  | { kind: 'prop'; prop: VisitGuestProp; announce?: string }
  | { kind: 'bubble'; text: string; ms?: number }
  | { kind: 'hearts'; count?: number }
  | { kind: 'treat'; flavor: 'salmon' | 'chicken' | 'lobster' }
  | { kind: 'stack-bounce' }
  | { kind: 'tail'; escalated?: boolean }
  | { kind: 'boop' }
  | { kind: 'pet'; zone: 'head' | 'chin'; petX?: number }
  | { kind: 'pat' }
  | { kind: 'capture-request'; reqId: string };

export type VisitGuestActionPayload =
  | { action: 'ready' }
  | { action: 'pet-move'; zone: 'head' | 'chin'; petX: number }
  | { action: 'pet'; kind: 'head' | 'chin' }
  | { action: 'pat' }
  | { action: 'tail'; escalated: boolean }
  | { action: 'boop' }
  | { action: 'cursor'; x: number; y: number; act: string }
  | { action: 'cursor-off' }
  | { action: 'set-dock-mode'; mode: VisitGuestDockMode }
  | { action: 'set-guest-prop'; prop: VisitGuestProp }
  | { action: 'send-bubble'; text: string }
  | { action: 'send-preset-bubble'; presetId: string }
  | { action: 'friend-request' }
  | { action: 'friend-reply'; accept: boolean }
  | { action: 'open-piano' }
  | { action: 'invite-game'; game: VisitCoopGameId }
  | { action: 'toy-treat' }
  | { action: 'toy-yarn' }
  | { action: 'toy-focus' }
  | { action: 'toy-snap' }
  | { action: 'toy-note'; text: string; gift: string }
  | { action: 'leave' }
  | { action: 'capture-response'; reqId: string; dataUrl: string | null }
  | { action: 'request-skin-parts'; skinId: string; shortCode?: string };

export const VISIT_UID_STORAGE_KEY = 'kurocat_visit_uid_v1';
export const VISIT_TOKEN_STORAGE_KEY = 'kurocat_visit_token_v1';
export const VISIT_NICK_STORAGE_KEY = 'kurocat_visit_nick_v1';
export const VISIT_NICK_CUSTOM_STORAGE_KEY = 'kurocat_visit_nick_custom_v1';
export const VISIT_BREED_STORAGE_KEY = 'kurocat_visit_breed_v1';
export const VISIT_RECENT_STORAGE_KEY = 'kurocat_visit_recent_v1';
export const VISIT_FRIENDS_STORAGE_KEY = 'kurocat_visit_friends_v1';
export const VISIT_GUEST_PROP_STORAGE_KEY = 'kurocat_visit_guest_prop_v1';
export const VISIT_DOOR_POLICY_STORAGE_KEY = 'kurocat_visit_door_policy_v1';

export const VISIT_EVENT_LOCAL_KEY = 'kuro-visit-local-key';
export const VISIT_EVENT_HUB_STATE = 'kuro-visit-hub-state';
export const VISIT_EVENT_CMD = 'kuro-visit-cmd';
export const VISIT_EVENT_STATE = 'kuro-visit-state';
export const VISIT_GUEST_EVENT_SYNC = 'kuro-visit-guest-sync';
export const VISIT_GUEST_EVENT_FX = 'kuro-visit-guest-fx';
export const VISIT_GUEST_EVENT_ACTION = 'kuro-visit-guest-action';
export const VISIT_GUEST_EVENT_DOCK = 'kuro-visit-guest-dock';
export const VISIT_GUEST_EVENT_DRAG = 'kuro-visit-guest-drag';
export const VISIT_GUEST_EVENT_RIDE = 'kuro-visit-guest-ride';

export interface VisitGuestRidePayload {
  active: boolean;
  dx: number;
  dy: number;
  roll: number;
  tiltZ: number;
}

export const DEFAULT_VISIT_WS_URL = 'wss://kurocat.org/ws/visit';

/** Unambiguous 31-char alphanumeric alphabet (excludes 0/O/1/I/L -> 31^7 = 27.5 billion IDs!) */
export const UID_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const UID_DIGITS = '23456789';
const UID_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';

/** Primary 7-char alphanumeric UID (`KC-7K9M3P2`) */
export const UID_NEW_PATTERN = /^KC-[2-9A-HJ-KM-NP-Z]{7}$/;
/** Legacy 6-digit UID (`KC-123456`), still accepted for backward-compatible knocking/friends */
export const UID_LEGACY_PATTERN = /^KC-\d{6}$/;
/** Unified UID validator accepting both 7-char alphanumeric and legacy 6-digit formats */
export const UID_PATTERN = /^KC-(?:[2-9A-HJ-KM-NP-Z]{7}|\d{6})$/;

export function normalizeUidInput(raw: string): string {
  const compact = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!compact) return '';
  if (UID_PATTERN.test(compact)) return compact;
  // Strip leading `KC` / `KC-` and any internal hyphens so `7k9m-3p2`, `kc7k9m3p2`, `132118` all normalize cleanly
  const body = compact.replace(/^KC-?/, '').replace(/-/g, '');
  if (/^[2-9A-HJ-KM-NP-Z]{7}$/.test(body)) {
    return `KC-${body}`;
  }
  if (/^\d{6}$/.test(body)) {
    return `KC-${body}`;
  }
  return compact;
}

export function generateAlphanumericVisitUid(): string {
  const buf = new Uint32Array(12);
  try {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(buf);
    } else {
      for (let i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 0xffffffff);
    }
  } catch {
    for (let i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 0xffffffff);
  }
  const chars: string[] = [];
  for (let i = 0; i < 7; i++) {
    chars.push(UID_ALPHABET[buf[i] % UID_ALPHABET.length]);
  }
  // Guarantee at least 1 digit AND 1 letter so every UID is unmistakably alphanumeric
  if (!chars.some((c) => UID_DIGITS.includes(c))) {
    chars[buf[7] % 7] = UID_DIGITS[buf[8] % UID_DIGITS.length];
  }
  if (!chars.some((c) => UID_LETTERS.includes(c))) {
    const pos = (buf[9] % 7);
    const altPos = chars[pos] && UID_DIGITS.includes(chars[pos]) && chars.filter((c) => UID_DIGITS.includes(c)).length === 1
      ? (pos + 1) % 7
      : pos;
    chars[altPos] = UID_LETTERS[buf[10] % UID_LETTERS.length];
  }
  return `KC-${chars.join('')}`;
}

export function saveVisitUid(uid: string): string {
  const clean = normalizeUidInput(uid);
  if (UID_PATTERN.test(clean)) {
    try {
      localStorage.setItem(VISIT_UID_STORAGE_KEY, clean);
    } catch {
      // ignore
    }
    return clean;
  }
  return getOrCreateVisitUid();
}

export function getOrCreateVisitUid(): string {
  try {
    const existing = localStorage.getItem(VISIT_UID_STORAGE_KEY);
    // Keep any already-upgraded 7-char alphanumeric UID; auto-upgrade legacy 6-digit UIDs cleanly!
    if (existing && UID_NEW_PATTERN.test(existing)) return existing;
  } catch {
    // ignore storage errors
  }
  const uid = generateAlphanumericVisitUid();
  try {
    localStorage.setItem(VISIT_UID_STORAGE_KEY, uid);
  } catch {
    // ignore
  }
  return uid;
}

export function getOrCreateVisitToken(): string {
  try {
    const existing = localStorage.getItem(VISIT_TOKEN_STORAGE_KEY)?.trim();
    if (existing && /^[0-9a-f]{32,64}$/i.test(existing)) return existing;
  } catch {
    // ignore
  }
  const bytes = new Uint8Array(16);
  try {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    localStorage.setItem(VISIT_TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore
  }
  return token;
}

export function normalizeVisitDoorPolicy(raw: unknown): VisitDoorPolicy {
  if (raw === 'all' || raw === 'friends' || raw === 'dnd') return raw;
  return 'friends';
}

export function getSavedVisitDoorPolicy(): VisitDoorPolicy {
  try {
    return normalizeVisitDoorPolicy(localStorage.getItem(VISIT_DOOR_POLICY_STORAGE_KEY));
  } catch {
    return 'friends';
  }
}

export function saveVisitDoorPolicy(policy: VisitDoorPolicy): VisitDoorPolicy {
  const clean = normalizeVisitDoorPolicy(policy);
  try {
    localStorage.setItem(VISIT_DOOR_POLICY_STORAGE_KEY, clean);
  } catch {
    // ignore
  }
  return clean;
}

export function hasCustomVisitNick(): boolean {
  try {
    const customFlag = localStorage.getItem(VISIT_NICK_CUSTOM_STORAGE_KEY);
    const saved = localStorage.getItem(VISIT_NICK_STORAGE_KEY)?.trim();
    if (!saved) return false;
    if (customFlag === '1') return true;
    // Legacy migration: treat old default '小黑猫' as unset so the cat's collar name tag takes over!
    return saved !== '小黑猫';
  } catch {
    return false;
  }
}

export function getSavedVisitNick(fallbackTagName?: string): string {
  const tagFallback = fallbackTagName?.trim().slice(0, 16) || '';
  try {
    if (hasCustomVisitNick()) {
      const v = localStorage.getItem(VISIT_NICK_STORAGE_KEY)?.trim();
      if (v) return v.slice(0, 16);
    }
  } catch {
    // ignore
  }
  return tagFallback || '小黑猫';
}

export function saveVisitNick(nick: string, fallbackTagName?: string): string {
  const trimmed = nick.trim().slice(0, 16);
  const tagFallback = fallbackTagName?.trim().slice(0, 16) || '小黑猫';
  try {
    if (!trimmed) {
      localStorage.removeItem(VISIT_NICK_STORAGE_KEY);
      localStorage.removeItem(VISIT_NICK_CUSTOM_STORAGE_KEY);
      return tagFallback;
    }
    localStorage.setItem(VISIT_NICK_STORAGE_KEY, trimmed);
    localStorage.setItem(VISIT_NICK_CUSTOM_STORAGE_KEY, '1');
  } catch {
    // ignore
  }
  return trimmed || tagFallback;
}

export function getSavedVisitBreed(): string {
  try {
    const v = localStorage.getItem(VISIT_BREED_STORAGE_KEY)?.trim();
    if (v) return v;
  } catch {
    // ignore
  }
  return 'black';
}

export function saveVisitBreed(breed: string): void {
  try {
    localStorage.setItem(VISIT_BREED_STORAGE_KEY, breed);
  } catch {
    // ignore
  }
}

export function normalizeVisitGuestProp(raw: unknown): VisitGuestProp {
  if (raw === 'pure' || raw === 'cushion' || raw === 'scratcher' || raw === 'cafe' || raw === 'book') {
    return raw;
  }
  return 'cushion';
}

export function getSavedVisitGuestProp(): VisitGuestProp {
  try {
    const raw = localStorage.getItem(VISIT_GUEST_PROP_STORAGE_KEY);
    if (raw) return normalizeVisitGuestProp(raw);
  } catch {
    // ignore
  }
  return 'cushion';
}

export function saveVisitGuestProp(prop: VisitGuestProp): VisitGuestProp {
  const clean = normalizeVisitGuestProp(prop);
  try {
    localStorage.setItem(VISIT_GUEST_PROP_STORAGE_KEY, clean);
  } catch {
    // ignore
  }
  return clean;
}

export function getRecentFriends(): RecentFriendEntry[] {
  try {
    const raw = localStorage.getItem(VISIT_RECENT_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(
        (x): x is RecentFriendEntry =>
          x &&
          typeof x.uid === 'string' &&
          UID_PATTERN.test(x.uid) &&
          typeof x.nick === 'string',
      )
      .slice(0, 6);
  } catch {
    return [];
  }
}

export function rememberRecentFriend(uid: string, nick: string): RecentFriendEntry[] {
  const cur = getRecentFriends().filter((x) => x.uid !== uid);
  const next: RecentFriendEntry[] = [
    { uid, nick: nick.trim().slice(0, 16) || uid, lastSeenAt: Date.now() },
    ...cur,
  ].slice(0, 6);
  try {
    localStorage.setItem(VISIT_RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function getSavedFriends(): SavedFriendEntry[] {
  try {
    const raw = localStorage.getItem(VISIT_FRIENDS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(
        (x): x is SavedFriendEntry =>
          x &&
          typeof x.uid === 'string' &&
          UID_PATTERN.test(x.uid) &&
          typeof x.remark === 'string',
      )
      .slice(0, 200);
  } catch {
    return [];
  }
}

function persistSavedFriends(list: SavedFriendEntry[]): SavedFriendEntry[] {
  const trimmed = list.slice(0, 200);
  try {
    localStorage.setItem(VISIT_FRIENDS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore
  }
  return trimmed;
}

export function upsertSavedFriend(
  uidRaw: string,
  remarkRaw?: string,
  lastNick?: string,
  lastBreed?: string,
): SavedFriendEntry[] {
  const uid = normalizeUidInput(uidRaw);
  if (!UID_PATTERN.test(uid)) return getSavedFriends();
  const list = getSavedFriends();
  const idx = list.findIndex((f) => f.uid === uid);
  const cleanRemark = (remarkRaw ?? '').trim().slice(0, 16);
  const cleanNick = (lastNick ?? '').trim().slice(0, 16) || undefined;
  const now = Date.now();
  if (idx >= 0) {
    const prev = list[idx];
    const updated: SavedFriendEntry = {
      ...prev,
      remark: cleanRemark || prev.remark,
      lastNick: cleanNick || prev.lastNick,
      lastBreed: lastBreed || prev.lastBreed,
      lastVisitAt: now,
    };
    list.splice(idx, 1);
    return persistSavedFriends([updated, ...list]);
  }
  const entry: SavedFriendEntry = {
    uid,
    remark: cleanRemark || cleanNick || uid,
    lastNick: cleanNick,
    lastBreed,
    savedAt: now,
    lastVisitAt: now,
  };
  return persistSavedFriends([entry, ...list]);
}

export function updateFriendRemark(uidRaw: string, remarkRaw: string): SavedFriendEntry[] {
  const uid = normalizeUidInput(uidRaw);
  if (!UID_PATTERN.test(uid)) return getSavedFriends();
  const cleanRemark = remarkRaw.trim().slice(0, 16);
  const list = getSavedFriends();
  const idx = list.findIndex((f) => f.uid === uid);
  if (idx < 0) {
    return upsertSavedFriend(uid, cleanRemark || uid);
  }
  const prev = list[idx];
  list[idx] = {
    ...prev,
    remark: cleanRemark || prev.lastNick || prev.uid,
  };
  return persistSavedFriends(list);
}

export function removeSavedFriend(uidRaw: string): SavedFriendEntry[] {
  const uid = normalizeUidInput(uidRaw);
  const list = getSavedFriends().filter((f) => f.uid !== uid);
  return persistSavedFriends(list);
}

export function resolveFriendDisplayName(
  uid: string,
  fallbackNick: string,
  friends?: SavedFriendEntry[],
): string {
  const list = friends ?? getSavedFriends();
  const found = list.find((f) => f.uid === uid);
  if (found && found.remark.trim() && found.remark.trim() !== uid) {
    return found.remark.trim();
  }
  return fallbackNick.trim() || uid;
}
