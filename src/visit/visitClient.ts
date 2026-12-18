import {
  DEFAULT_VISIT_WS_URL,
  UID_PATTERN,
  type VisitCatAppearance,
  type VisitConnectionStatus,
  type VisitDoorPolicy,
  type VisitHubTab,
  type VisitIncomingFriendRequest,
  type VisitIncomingKnock,
  type VisitMatchVibe,
  type VisitPeerProfile,
  type VisitRoomState,
} from './visitTypes';

export interface VisitClientCallbacks {
  onStatusChange?: (status: VisitConnectionStatus, info: { rttMs: number; onlineCount: number; clockOffsetMs: number }) => void;
  onUidAssigned?: (uid: string, reassigned: boolean) => void;
  onIncomingKnock?: (knock: VisitIncomingKnock) => void;
  onKnockSent?: (targetUid: string, targetNick: string) => void;
  onKnockDeclined?: (targetUid: string, targetNick: string) => void;
  onKnockCancelled?: (fromUid: string, fromNick: string) => void;
  onMatchWaiting?: (vibe: VisitMatchVibe, queueSize: number) => void;
  onMatchCancelled?: (reason?: string) => void;
  onFriendReqSent?: () => void;
  onFriendReqReceived?: (fromNick: string, fromBreed: string) => void;
  onFriendReqDeclined?: () => void;
  onFriendReqClosed?: () => void;
  onFriendExchanged?: (info: { peerUid: string; peerNick: string; peerBreed: string; freeChatUnlocked: boolean }) => void;
  onUidFriendPending?: (requests: VisitIncomingFriendRequest[]) => void;
  onUidFriendIncoming?: (request: VisitIncomingFriendRequest) => void;
  onUidFriendSent?: (info: { targetUid: string; targetOnline: boolean; targetNick: string }) => void;
  onUidFriendAccepted?: (info: { peerUid: string; peerNick: string; peerBreed: string }) => void;
  onUidFriendDeclined?: (info: { targetUid: string; targetNick: string }) => void;
  onUidFriendReqRemoved?: (info: { reqId: string; fromUid: string }) => void;
  onUidFriendRemoved?: (peerUid: string) => void;
  onRoomJoined?: (room: VisitRoomState, peerAppearance?: VisitCatAppearance | null) => void;
  onPeerLeft?: (uid: string, nick: string, reason: string) => void;
  onPeerProfile?: (peer: VisitPeerProfile) => void;
  onProfileModerated?: (info: { nick: string; level: string }) => void;
  onFriendsStatus?: (statusMap: Record<string, { online: boolean; nick?: string }>) => void;
  onRelayMessage?: (msg: Record<string, unknown>, rawBytes: number) => void;
  onError?: (code: string, msg: string) => void;
  onTxBytes?: (bytes: number) => void;
}

export const VISIT_WS_OVERRIDE_STORAGE_KEY = 'kurocat_visit_ws_override';

const RECONNECT_BASE_MS = 1200;
const RECONNECT_MAX_MS = 24_000;
const RECONNECT_GROWTH = 1.75;
const NTP_PING_BASE_MS = 15_000;
const NTP_PING_JITTER_MS = 5_000;
const REDIRECT_MAX_COUNT = 3;
const REDIRECT_WINDOW_MS = 30_000;
const REDIRECT_DELAY_MS = 50;

function isDevRuntime(): boolean {
  try {
    const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
    if (metaEnv?.DEV) return true;
  } catch {
    // ignore
  }
  try {
    const protocol = typeof window !== 'undefined' ? window.location.protocol.toLowerCase() : '';
    const host = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
    if (protocol !== 'tauri:' && (host === 'localhost' || host === '127.0.0.1')) return true;
  } catch {
    // ignore
  }
  return false;
}

/**
 * Strictly validates a Visit relay WebSocket URL:
 * - Production: `wss://` on `kurocat.org` or `*.kurocat.org` only
 * - Dev only: `ws://` (or `wss://`) on `127.0.0.1` or `localhost`
 * Rejects arbitrary untrusted domains, embedded credentials, and non-WS schemes.
 */
export function validateVisitWsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'wss:') {
    if (
      host === 'kurocat.org' ||
      (host.endsWith('.kurocat.org') &&
        host.length > '.kurocat.org'.length &&
        !host.startsWith('.') &&
        !host.includes('..'))
    ) {
      return parsed.toString();
    }
    if (isDevRuntime() && (host === '127.0.0.1' || host === 'localhost')) {
      return parsed.toString();
    }
    return null;
  }

  if (parsed.protocol === 'ws:') {
    if (isDevRuntime() && (host === '127.0.0.1' || host === 'localhost')) {
      return parsed.toString();
    }
    return null;
  }

  return null;
}

function loadValidatedVisitWsOverride(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(VISIT_WS_OVERRIDE_STORAGE_KEY);
    return validateVisitWsUrl(raw);
  } catch {
    return null;
  }
}

export class KuroVisitClient {
  private ws: WebSocket | null = null;
  private readonly initialWsUrl: string;
  private wsUrl: string;
  private uid: string;
  private token: string;
  private nick: string;
  private breed: string;
  private doorPolicy: VisitDoorPolicy;
  private friendUids: string[];
  private cb: VisitClientCallbacks;

  private disposed = false;
  private intentionallyOffline = false;
  private status: VisitConnectionStatus = 'offline';
  private registerSent = false;
  private policyDirtyWhileConnecting = false;
  private profileDirtyWhileConnecting = false;
  private reconnectDelayMs = RECONNECT_BASE_MS;
  private consecutiveFailures = 0;
  private reconnectTimer: number | null = null;
  private redirectTimer: number | null = null;
  private redirectTimestamps: number[] = [];
  private pingTimer: number | null = null;
  private ntpBurstTimers: number[] = [];

  private rttMs = 40;
  private bestNtpRttMs = Infinity;
  private bestNtpAtMs = 0;
  private hasNtpLock = false;
  private clockOffsetMs = 0; // serverMs - localMs
  private onlineCount = 1;
  private room: VisitRoomState | null = null;

  constructor(opts: {
    wsUrl?: string;
    uid: string;
    token?: string;
    nick: string;
    breed: string;
    doorPolicy?: VisitDoorPolicy;
    friendUids?: string[];
    callbacks: VisitClientCallbacks;
  }) {
    const overrideUrl = loadValidatedVisitWsOverride();
    const fallbackUrl = validateVisitWsUrl(opts.wsUrl) ?? DEFAULT_VISIT_WS_URL;
    this.initialWsUrl = overrideUrl ?? fallbackUrl;
    this.wsUrl = this.initialWsUrl;
    this.uid = opts.uid;
    this.token = opts.token || '';
    this.nick = opts.nick;
    this.breed = opts.breed;
    this.doorPolicy = opts.doorPolicy ?? 'friends';
    this.friendUids = (opts.friendUids ?? []).slice(0, 200);
    this.cb = opts.callbacks;
  }

  public isConnectedOrConnecting(): boolean {
    return Boolean(
      this.ws &&
        (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING),
    );
  }

  public connect(): void {
    if (this.disposed) return;
    this.intentionallyOffline = false;
    if (this.isConnectedOrConnecting()) return;

    this.clearTimers();
    this.registerSent = false;
    this.policyDirtyWhileConnecting = false;
    this.profileDirtyWhileConnecting = false;
    this.setStatus(this.status === 'offline' ? 'connecting' : 'reconnecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws || this.disposed || this.intentionallyOffline) return;
      this.sendRaw({
        t: 'register',
        uid: this.uid,
        ...(this.token ? { token: this.token } : {}),
        nick: this.nick,
        breed: this.breed,
        doorPolicy: this.doorPolicy,
        friendUids: this.friendUids.slice(0, 200),
      });
      this.registerSent = true;
    });

    ws.addEventListener('message', (ev) => {
      if (this.ws !== ws || this.disposed || this.intentionallyOffline) return;
      const rawStr = typeof ev.data === 'string' ? ev.data : '';
      if (!rawStr) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawStr) as Record<string, unknown>;
      } catch {
        return;
      }
      this.handleMessage(msg, rawStr.length);
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.registerSent = false;
      this.policyDirtyWhileConnecting = false;
      this.profileDirtyWhileConnecting = false;
      this.clearPingTimers();
      if (this.room) {
        const oldPeer = this.room.peer;
        this.room = null;
        this.cb.onPeerLeft?.(oldPeer.uid, oldPeer.nick, 'network_lost');
      }
      if (!this.disposed && !this.intentionallyOffline) {
        this.consecutiveFailures += 1;
        // If a redirected node becomes unreachable for 3 consecutive attempts, fail back to gateway URL
        if (this.wsUrl !== this.initialWsUrl && this.consecutiveFailures >= 3) {
          this.wsUrl = this.initialWsUrl;
        }
        this.setStatus('reconnecting');
        this.scheduleReconnect();
      }
    });

    ws.addEventListener('error', () => {
      // close event handles reconnect cleanly
    });
  }

  /** Gracefully disconnect and stay offline (0 server sockets) until `connect()` is called again. */
  public disconnect(): void {
    this.intentionallyOffline = true;
    this.registerSent = false;
    this.policyDirtyWhileConnecting = false;
    this.profileDirtyWhileConnecting = false;
    this.clearTimers();
    this.reconnectDelayMs = RECONNECT_BASE_MS;
    this.consecutiveFailures = 0;
    const oldWs = this.ws;
    this.ws = null;
    if (oldWs) {
      try {
        oldWs.close(1000, 'idle');
      } catch {
        // ignore
      }
    }
    this.room = null;
    if (this.status !== 'offline') {
      this.setStatus('offline');
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.intentionallyOffline = true;
    this.registerSent = false;
    this.policyDirtyWhileConnecting = false;
    this.profileDirtyWhileConnecting = false;
    this.clearTimers();
    const oldWs = this.ws;
    this.ws = null;
    if (oldWs) {
      try {
        oldWs.close(1000, 'bye');
      } catch {
        // ignore
      }
    }
    this.room = null;
  }

  public getRoom(): VisitRoomState | null {
    return this.room;
  }

  public getRttMs(): number {
    return this.rttMs;
  }

  public getClockOffsetMs(): number {
    return this.clockOffsetMs;
  }

  /** Synchronized server timestamp (aligned across both friends' PCs via NTP ping/pong) */
  public getServerNowMs(): number {
    return Math.round(Date.now() + this.clockOffsetMs);
  }

  /** Trigger an immediate NTP ping pair (e.g. right before synchronized 4K piano start). */
  public refreshClockSync(): void {
    this.sendNtpPing();
    const tid = window.setTimeout(() => {
      this.ntpBurstTimers = this.ntpBurstTimers.filter((id) => id !== tid);
      this.sendNtpPing();
    }, 180);
    this.ntpBurstTimers.push(tid);
  }

  public getStatus(): VisitConnectionStatus {
    return this.status;
  }

  public updateProfile(nick: string, breed: string): void {
    this.nick = nick;
    this.breed = breed;
    if (this.status === 'online') {
      this.profileDirtyWhileConnecting = false;
      this.sendRaw({ t: 'profile', nick, breed });
    } else if (this.registerSent && (this.status === 'connecting' || this.status === 'reconnecting')) {
      this.profileDirtyWhileConnecting = true;
    }
  }

  public updateDoorPolicy(policy: VisitDoorPolicy, friendUids: string[]): void {
    this.doorPolicy = policy;
    this.friendUids = friendUids.slice(0, 200);
    if (this.status === 'online') {
      this.policyDirtyWhileConnecting = false;
      this.sendRaw({
        t: 'door_policy',
        policy: this.doorPolicy,
        friendUids: this.friendUids,
      });
    } else if (this.registerSent && (this.status === 'connecting' || this.status === 'reconnecting')) {
      this.policyDirtyWhileConnecting = true;
    }
  }

  public checkFriends(uids: string[]): void {
    if (this.status !== 'online' || uids.length === 0) return;
    this.sendRaw({ t: 'check_friends', uids: uids.slice(0, 200) });
  }

  public knock(targetUid: string, mode: VisitHubTab, appearance?: unknown): void {
    const payload: Record<string, unknown> = { t: 'knock', targetUid, mode };
    if (appearance) payload.appearance = appearance;
    this.sendRaw(payload);
  }

  public replyKnock(fromUid: string, accept: boolean, mode: VisitHubTab): void {
    this.sendRaw({ t: 'knock_reply', fromUid, accept, mode });
  }

  public cancelKnock(targetUid: string): void {
    const clean = targetUid.trim().toUpperCase();
    if (!clean) return;
    this.sendRaw({ t: 'knock_cancel', targetUid: clean });
  }

  public joinRandomMatch(
    vibe: VisitMatchVibe = 'any',
    appearance?: unknown,
    hints?: { dim?: '3d' | '2d'; locale?: string },
  ): void {
    const payload: Record<string, unknown> = { t: 'match_join', vibe };
    if (hints?.dim === '3d' || hints?.dim === '2d') payload.dim = hints.dim;
    if (hints?.locale) payload.locale = hints.locale;
    if (appearance) payload.appearance = appearance;
    this.sendRaw(payload);
  }

  public cancelRandomMatch(): void {
    this.sendRaw({ t: 'match_cancel' });
  }

  public sendFriendRequest(): void {
    this.sendRaw({ t: 'friend_req' });
  }

  public replyFriendRequest(accept: boolean): void {
    this.sendRaw({ t: 'friend_reply', accept });
  }

  public leaveRoom(): void {
    this.room = null;
    this.sendRaw({ t: 'leave' });
  }

  public sendUidFriendRequest(targetUid: string, note = ''): void {
    this.sendRaw({ t: 'uid_friend_req', targetUid: targetUid.trim().toUpperCase(), note: note.trim().slice(0, 24) });
  }

  public replyUidFriendRequest(reqId: string, fromUid: string, accept: boolean): void {
    this.sendRaw({ t: 'uid_friend_reply', reqId, fromUid: fromUid.trim().toUpperCase(), accept });
  }

  public removeUidFriend(targetUid: string): void {
    const clean = targetUid.trim().toUpperCase();
    if (!clean) return;
    this.friendUids = this.friendUids.filter((u) => u !== clean);
    this.sendRaw({ t: 'uid_friend_remove', targetUid: clean });
  }

  public sendRelay(payload: Record<string, unknown>): number {
    return this.sendRaw(payload);
  }

  private sendRaw(obj: Record<string, unknown>): number {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return 0;
    const str = JSON.stringify(obj);
    try {
      this.ws.send(str);
      this.cb.onTxBytes?.(str.length);
      return str.length;
    } catch {
      return 0;
    }
  }

  private handleMessage(msg: Record<string, unknown>, rawBytes: number): void {
    const t = String(msg.t || '');

    if (t === 'redirect') {
      this.handleRedirect(msg.url);
      return;
    }

    if (t === 'registered') {
      this.reconnectDelayMs = RECONNECT_BASE_MS;
      this.consecutiveFailures = 0;
      const assignedUid = typeof msg.uid === 'string' ? msg.uid.trim().toUpperCase() : '';
      if (assignedUid && UID_PATTERN.test(assignedUid)) {
        const changed = assignedUid !== this.uid;
        this.uid = assignedUid;
        if (changed || Boolean(msg.assigned)) {
          this.cb.onUidAssigned?.(assignedUid, changed);
        }
      }
      const assignedNick = typeof msg.nick === 'string' ? msg.nick.trim() : '';
      if (assignedNick) {
        this.nick = assignedNick;
      }
      this.onlineCount = Number(msg.onlineCount ?? 1);
      const srvMs = Number(msg.serverMs ?? Date.now());
      this.clockOffsetMs = srvMs - Date.now();
      this.bestNtpRttMs = Infinity;
      this.bestNtpAtMs = 0;
      this.hasNtpLock = false;
      this.setStatus('online');
      if (this.policyDirtyWhileConnecting) {
        this.policyDirtyWhileConnecting = false;
        this.sendRaw({
          t: 'door_policy',
          policy: this.doorPolicy,
          friendUids: this.friendUids,
        });
      }
      if (this.profileDirtyWhileConnecting) {
        this.profileDirtyWhileConnecting = false;
        this.sendRaw({
          t: 'profile',
          nick: this.nick,
          breed: this.breed,
        });
      }
      // 4 quick NTP pings to lock minimum-RTT clock offset accurately (Christian's algorithm)
      this.clearPingTimers();
      this.sendNtpPing();
      for (const delayMs of [220, 480, 820]) {
        const tid = window.setTimeout(() => {
          this.ntpBurstTimers = this.ntpBurstTimers.filter((id) => id !== tid);
          this.sendNtpPing();
        }, delayMs);
        this.ntpBurstTimers.push(tid);
      }
      // Stagger periodic NTP pings (15s..20s) so 50K-100K clients never lockstep!
      this.scheduleNextNtpPing();
      return;
    }

    if (t === 'pong') {
      const c0 = Number(msg.c0 ?? 0);
      const srvMs = Number(msg.s ?? 0);
      if (c0 > 0 && srvMs > 0) {
        const now = Date.now();
        const rtt = Math.max(4, Math.min(2000, now - c0));
        const sampleOffset = srvMs - (c0 + rtt / 2);
        this.rttMs = this.rttMs <= 0 ? Math.round(rtt) : Math.round(this.rttMs * 0.45 + rtt * 0.55);
        // Age out stale minimum-RTT lock after 75s so routing changes adapt cleanly
        if (now - this.bestNtpAtMs > 75_000) {
          this.bestNtpRttMs = Math.min(this.bestNtpRttMs * 1.25, rtt + 40);
        }
        if (!this.hasNtpLock || rtt <= this.bestNtpRttMs + 14) {
          this.bestNtpRttMs = Math.min(this.bestNtpRttMs, rtt);
          this.bestNtpAtMs = now;
          this.clockOffsetMs = !this.hasNtpLock
            ? sampleOffset
            : this.clockOffsetMs * 0.35 + sampleOffset * 0.65;
          this.hasNtpLock = true;
        } else if (rtt <= this.bestNtpRttMs * 1.45) {
          // Moderate-RTT sample nudges gently; high-jitter lag spikes are ignored for clock offset!
          this.clockOffsetMs = this.clockOffsetMs * 0.88 + sampleOffset * 0.12;
        }
        this.emitStatus();
      }
      return;
    }

    if (t === 'incoming_knock') {
      this.cb.onIncomingKnock?.({
        fromUid: String(msg.fromUid || ''),
        fromNick: String(msg.fromNick || '好友'),
        fromBreed: String(msg.fromBreed || 'orange-tabby'),
        mode: msg.mode === 'piano' ? 'piano' : 'desk',
        fromAppearance: (msg.fromAppearance as VisitIncomingKnock['fromAppearance']) ?? null,
      });
      return;
    }

    if (t === 'knock_sent') {
      this.cb.onKnockSent?.(String(msg.targetUid || ''), String(msg.targetNick || '好友'));
      return;
    }

    if (t === 'knock_declined') {
      this.cb.onKnockDeclined?.(String(msg.targetUid || ''), String(msg.targetNick || '好友'));
      return;
    }

    if (t === 'knock_cancelled') {
      this.cb.onKnockCancelled?.(
        String(msg.fromUid || '').trim().toUpperCase(),
        String(msg.fromNick || ''),
      );
      return;
    }

    if (t === 'match_waiting') {
      const rawVibe = String(msg.vibe || 'any');
      const vibe: VisitMatchVibe =
        rawVibe === 'chill' || rawVibe === 'study'
          ? 'chill'
          : rawVibe === 'piano' || rawVibe === 'fishing'
            ? rawVibe
            : 'any';
      this.cb.onMatchWaiting?.(vibe, Number(msg.queueSize ?? 1));
      return;
    }

    if (t === 'match_cancelled') {
      this.cb.onMatchCancelled?.(typeof msg.reason === 'string' ? msg.reason : undefined);
      return;
    }

    if (t === 'friend_req_sent') {
      this.cb.onFriendReqSent?.();
      return;
    }

    if (t === 'friend_req_received') {
      this.cb.onFriendReqReceived?.(
        String(msg.fromNick || '陌生搭子'),
        String(msg.fromBreed || 'orange-tabby'),
      );
      return;
    }

    if (t === 'friend_req_declined') {
      this.cb.onFriendReqDeclined?.();
      return;
    }

    if (t === 'friend_req_closed') {
      this.cb.onFriendReqClosed?.();
      return;
    }

    if (t === 'friend_exchanged') {
      const peerUid = String(msg.peerUid || '').trim().toUpperCase();
      const peerNick = String(msg.peerNick || '好友');
      const peerBreed = String(msg.peerBreed || 'orange-tabby');
      const freeChatUnlocked = msg.freeChatUnlocked !== false;
      if (this.room) {
        this.room = {
          ...this.room,
          anonymous: false,
          freeChatUnlocked,
          friendState: 'friends',
          incomingFriendReqNick: undefined,
          peer: {
            uid: peerUid || this.room.peer.uid,
            nick: peerNick,
            breed: peerBreed,
          },
        };
      }
      this.cb.onFriendExchanged?.({ peerUid, peerNick, peerBreed, freeChatUnlocked });
      return;
    }

    if (t === 'room_joined') {
      const peerRaw = (msg.peer || {}) as Record<string, unknown>;
      const anonymous = Boolean(msg.anonymous);
      const freeChatUnlocked = msg.freeChatUnlocked === undefined ? !anonymous : Boolean(msg.freeChatUnlocked);
      const rawVibe = String(msg.matchVibe || 'any');
      const matchVibe: VisitMatchVibe =
        rawVibe === 'chill' || rawVibe === 'study'
          ? 'chill'
          : rawVibe === 'piano' || rawVibe === 'fishing'
            ? rawVibe
            : 'any';
      const room: VisitRoomState = {
        roomId: String(msg.roomId || ''),
        role: msg.role === 'guest' ? 'guest' : 'host',
        mode: msg.mode === 'piano' ? 'piano' : 'desk',
        matched: Boolean(msg.matched),
        anonymous,
        freeChatUnlocked,
        matchVibe,
        friendState: anonymous ? 'none' : 'friends',
        friendReqUsed: false,
        peer: {
          uid: String(peerRaw.uid || ''),
          nick: String(peerRaw.nick || '好友'),
          breed: String(peerRaw.breed || 'orange-tabby'),
        },
      };
      this.room = room;
      const peerApp = (msg.peerAppearance as VisitCatAppearance | undefined) ?? null;
      this.cb.onRoomJoined?.(room, peerApp);
      return;
    }

    if (t === 'peer_profile') {
      const peerRaw = (msg.peer || {}) as Record<string, unknown>;
      const peer: VisitPeerProfile = {
        uid: String(peerRaw.uid || ''),
        nick: String(peerRaw.nick || '好友'),
        breed: String(peerRaw.breed || 'orange-tabby'),
      };
      if (this.room) {
        this.room = { ...this.room, peer };
      }
      this.cb.onPeerProfile?.(peer);
      return;
    }

    if (t === 'peer_left') {
      this.room = null;
      this.cb.onPeerLeft?.(
        String(msg.uid || ''),
        String(msg.nick || '好友'),
        String(msg.reason || 'left'),
      );
      return;
    }

    if (t === 'friends_status') {
      const raw = msg.friends;
      if (raw && typeof raw === 'object') {
        const out: Record<string, { online: boolean; nick?: string }> = {};
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          if (v && typeof v === 'object') {
            const o = v as Record<string, unknown>;
            out[k] = {
              online: Boolean(o.online),
              nick: typeof o.nick === 'string' ? o.nick : undefined,
            };
          }
        }
        this.cb.onFriendsStatus?.(out);
      }
      return;
    }

    if (t === 'uid_friend_pending') {
      const rawList = Array.isArray(msg.requests) ? msg.requests : [];
      const parsed: VisitIncomingFriendRequest[] = [];
      for (const item of rawList) {
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        const fromUid = String(o.fromUid || '').trim().toUpperCase();
        if (!fromUid) continue;
        parsed.push({
          reqId: String(o.reqId || ''),
          fromUid,
          fromNick: String(o.fromNick || '猫友'),
          fromBreed: String(o.fromBreed || 'black'),
          note: String(o.note || ''),
          createdAt: Number(o.createdAt || Date.now()),
        });
      }
      this.cb.onUidFriendPending?.(parsed);
      return;
    }

    if (t === 'uid_friend_incoming') {
      const o = (msg.request && typeof msg.request === 'object' ? msg.request : {}) as Record<string, unknown>;
      const fromUid = String(o.fromUid || '').trim().toUpperCase();
      if (fromUid) {
        this.cb.onUidFriendIncoming?.({
          reqId: String(o.reqId || ''),
          fromUid,
          fromNick: String(o.fromNick || '猫友'),
          fromBreed: String(o.fromBreed || 'black'),
          note: String(o.note || ''),
          createdAt: Number(o.createdAt || Date.now()),
        });
      }
      return;
    }

    if (t === 'uid_friend_sent') {
      this.cb.onUidFriendSent?.({
        targetUid: String(msg.targetUid || '').trim().toUpperCase(),
        targetOnline: Boolean(msg.targetOnline),
        targetNick: String(msg.targetNick || ''),
      });
      return;
    }

    if (t === 'uid_friend_accepted') {
      this.cb.onUidFriendAccepted?.({
        peerUid: String(msg.peerUid || '').trim().toUpperCase(),
        peerNick: String(msg.peerNick || '猫友'),
        peerBreed: String(msg.peerBreed || 'black'),
      });
      return;
    }

    if (t === 'uid_friend_declined') {
      this.cb.onUidFriendDeclined?.({
        targetUid: String(msg.targetUid || '').trim().toUpperCase(),
        targetNick: String(msg.targetNick || ''),
      });
      return;
    }

    if (t === 'uid_friend_req_removed') {
      this.cb.onUidFriendReqRemoved?.({
        reqId: String(msg.reqId || ''),
        fromUid: String(msg.fromUid || '').trim().toUpperCase(),
      });
      return;
    }

    if (t === 'uid_friend_removed') {
      const peerUid = String(msg.peerUid || '').trim().toUpperCase();
      if (peerUid) {
        this.friendUids = this.friendUids.filter((u) => u !== peerUid);
        this.cb.onUidFriendRemoved?.(peerUid);
      }
      return;
    }

    if (t === 'profile_moderated') {
      const cleanNick = typeof msg.nick === 'string' ? msg.nick.trim() : '';
      if (cleanNick) {
        this.nick = cleanNick;
        this.cb.onProfileModerated?.({
          nick: cleanNick,
          level: String(msg.level || 'l2'),
        });
      }
      return;
    }

    if (t === 'error') {
      this.cb.onError?.(String(msg.code || 'ERR'), String(msg.msg || '连接异常'));
      return;
    }

    if (t.startsWith('v_') || t.startsWith('p_')) {
      this.cb.onRelayMessage?.(msg, rawBytes);
    }
  }

  private handleRedirect(rawUrl: unknown): void {
    if (this.disposed || this.intentionallyOffline) return;
    const nextUrl = validateVisitWsUrl(rawUrl);
    if (!nextUrl) return;

    const now = Date.now();
    this.redirectTimestamps = this.redirectTimestamps.filter((ts) => now - ts < REDIRECT_WINDOW_MS);
    if (this.redirectTimestamps.length >= REDIRECT_MAX_COUNT) {
      return;
    }
    this.redirectTimestamps.push(now);

    this.wsUrl = nextUrl;
    this.consecutiveFailures = 0;
    this.registerSent = false;
    this.policyDirtyWhileConnecting = false;
    this.profileDirtyWhileConnecting = false;
    this.clearTimers();

    const oldWs = this.ws;
    this.ws = null;
    if (oldWs) {
      try {
        oldWs.close(1000, 'redirect');
      } catch {
        // ignore
      }
    }

    if (this.room) {
      const oldPeer = this.room.peer;
      this.room = null;
      this.cb.onPeerLeft?.(oldPeer.uid, oldPeer.nick, 'redirect');
    }

    this.setStatus('reconnecting');
    this.redirectTimer = window.setTimeout(() => {
      this.redirectTimer = null;
      if (this.disposed || this.intentionallyOffline) return;
      this.connect();
    }, REDIRECT_DELAY_MS);
  }

  private scheduleNextNtpPing(): void {
    if (this.disposed || this.intentionallyOffline) return;
    if (this.pingTimer !== null) {
      window.clearTimeout(this.pingTimer);
      this.pingTimer = null;
    }
    const intervalMs = NTP_PING_BASE_MS + Math.floor(Math.random() * NTP_PING_JITTER_MS);
    this.pingTimer = window.setTimeout(() => {
      this.pingTimer = null;
      if (this.disposed || this.intentionallyOffline || this.status !== 'online') return;
      this.sendNtpPing();
      this.scheduleNextNtpPing();
    }, intervalMs);
  }

  private sendNtpPing(): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendRaw({ t: 'ping', c0: Date.now() });
    }
  }

  private setStatus(next: VisitConnectionStatus): void {
    this.status = next;
    this.emitStatus();
  }

  private emitStatus(): void {
    this.cb.onStatusChange?.(this.status, {
      rttMs: this.rttMs,
      onlineCount: this.onlineCount,
      clockOffsetMs: Math.round(this.clockOffsetMs),
    });
  }

  private clearPingTimers(): void {
    if (this.pingTimer !== null) {
      window.clearTimeout(this.pingTimer);
      this.pingTimer = null;
    }
    for (const id of this.ntpBurstTimers) {
      window.clearTimeout(id);
    }
    this.ntpBurstTimers = [];
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.redirectTimer !== null) {
      window.clearTimeout(this.redirectTimer);
      this.redirectTimer = null;
    }
    this.clearPingTimers();
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.intentionallyOffline) return;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    const baseDelay = this.reconnectDelayMs;
    const jitter = 0.65 + Math.random() * 0.7;
    const delay = Math.max(400, Math.round(baseDelay * jitter));
    this.reconnectDelayMs = Math.min(RECONNECT_MAX_MS, Math.round(baseDelay * RECONNECT_GROWTH));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}
