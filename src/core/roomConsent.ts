/**
 * Generic two-party room consent protocol (zero DOM / Three.js dependencies).
 *
 * Replaces ad-hoc `*_req` / `*_res` / `*_cancel` state machines with one
 * monotonic-sequence protocol supporting request, accept/decline, caller cancel,
 * timeout, supersede, incoming cancel, and deterministic timer disposal.
 */

export type ConsentOutcome =
  | 'accepted'
  | 'declined'
  | 'cancelled'
  | 'timeout'
  | 'superseded'
  | 'disposed';

export interface ConsentRequestPayload {
  readonly seq: number;
  readonly action: string;
  readonly detail?: Record<string, unknown>;
}

export interface ConsentResponsePayload {
  readonly seq: number;
  readonly action: string;
  readonly accept: boolean;
  readonly reason?: string;
}

export interface ConsentCancelPayload {
  readonly seq: number;
  readonly action: string;
}

export interface RoomConsentTransport {
  sendRequest(payload: ConsentRequestPayload): void;
  sendResponse(payload: ConsentResponsePayload): void;
  sendCancel(payload: ConsentCancelPayload): void;
}

export interface ConsentResolutionInfo {
  readonly seq: number;
  readonly action: string;
  readonly outcome: ConsentOutcome;
  readonly reason?: string;
}

export interface RoomConsentProtocolOptions {
  defaultTimeoutMs?: number;
  onIncomingRequest?: (req: ConsentRequestPayload) => void;
  onIncomingCancelled?: (
    req: ConsentRequestPayload,
    reason: 'cancelled' | 'superseded' | 'disposed',
  ) => void;
  onOutgoingResolved?: (info: ConsentResolutionInfo) => void;
}

interface OutgoingConsentEntry {
  readonly seq: number;
  readonly action: string;
  readonly detail?: Record<string, unknown>;
  timer: ReturnType<typeof setTimeout> | null;
  readonly resolve: (outcome: ConsentOutcome) => void;
}

const DEFAULT_CONSENT_TIMEOUT_MS = 15_000;

function isValidSeq(seq: unknown): seq is number {
  return typeof seq === 'number' && Number.isInteger(seq) && seq > 0;
}

function isNonEmptyAction(action: unknown): action is string {
  return typeof action === 'string' && action.trim().length > 0;
}

export class RoomConsentProtocol {
  private readonly transport: RoomConsentTransport;
  private readonly defaultTimeoutMs: number;
  private readonly onIncomingRequest?: (req: ConsentRequestPayload) => void;
  private readonly onIncomingCancelled?: (
    req: ConsentRequestPayload,
    reason: 'cancelled' | 'superseded' | 'disposed',
  ) => void;
  private readonly onOutgoingResolved?: (info: ConsentResolutionInfo) => void;

  private nextSeq = 1;
  private disposed = false;
  private outgoing: OutgoingConsentEntry | null = null;
  private incoming: ConsentRequestPayload | null = null;

  constructor(transport: RoomConsentTransport, opts?: RoomConsentProtocolOptions) {
    this.transport = transport;
    this.defaultTimeoutMs =
      typeof opts?.defaultTimeoutMs === 'number' && Number.isFinite(opts.defaultTimeoutMs) && opts.defaultTimeoutMs >= 0
        ? opts.defaultTimeoutMs
        : DEFAULT_CONSENT_TIMEOUT_MS;
    this.onIncomingRequest = opts?.onIncomingRequest;
    this.onIncomingCancelled = opts?.onIncomingCancelled;
    this.onOutgoingResolved = opts?.onOutgoingResolved;
  }

  public request(
    action: string,
    detail?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<ConsentOutcome> {
    if (this.disposed) {
      return Promise.resolve('disposed');
    }
    if (!isNonEmptyAction(action)) {
      throw new Error('Consent action must be a non-empty string');
    }
    const normalizedAction = action.trim();

    // Supersede any existing outgoing request cleanly before issuing the new one.
    if (this.outgoing) {
      const prev = this.outgoing;
      this.clearOutgoingTimer(prev);
      this.outgoing = null;
      this.safeSendCancel({ seq: prev.seq, action: prev.action });
      prev.resolve('superseded');
      this.notifyOutgoingResolved({
        seq: prev.seq,
        action: prev.action,
        outcome: 'superseded',
      });
    }

    const seq = this.nextSeq++;
    const payload: ConsentRequestPayload =
      detail !== undefined
        ? { seq, action: normalizedAction, detail }
        : { seq, action: normalizedAction };

    const effectiveTimeoutMs =
      typeof timeoutMs === 'number' && !Number.isNaN(timeoutMs)
        ? timeoutMs
        : this.defaultTimeoutMs;

    return new Promise<ConsentOutcome>((resolve) => {
      const entry: OutgoingConsentEntry = {
        seq,
        action: normalizedAction,
        detail,
        timer: null,
        resolve,
      };

      if (Number.isFinite(effectiveTimeoutMs) && effectiveTimeoutMs >= 0) {
        entry.timer = globalThis.setTimeout(() => {
          if (this.disposed || this.outgoing !== entry) return;
          entry.timer = null;
          this.outgoing = null;
          this.safeSendCancel({ seq: entry.seq, action: entry.action });
          entry.resolve('timeout');
          this.notifyOutgoingResolved({
            seq: entry.seq,
            action: entry.action,
            outcome: 'timeout',
          });
        }, Math.max(0, effectiveTimeoutMs));
      }

      this.outgoing = entry;

      try {
        this.transport.sendRequest(payload);
      } catch (err) {
        if (this.outgoing === entry) {
          this.clearOutgoingTimer(entry);
          this.outgoing = null;
        }
        throw err;
      }
    });
  }

  public cancelOutgoing(action?: string): boolean {
    if (!this.outgoing) return false;
    if (action !== undefined && this.outgoing.action !== action.trim()) {
      return false;
    }
    const entry = this.outgoing;
    this.clearOutgoingTimer(entry);
    this.outgoing = null;
    this.safeSendCancel({ seq: entry.seq, action: entry.action });
    entry.resolve('cancelled');
    this.notifyOutgoingResolved({
      seq: entry.seq,
      action: entry.action,
      outcome: 'cancelled',
    });
    return true;
  }

  public handleIncomingRequest(req: ConsentRequestPayload): boolean {
    if (this.disposed) return false;
    if (!req || typeof req !== 'object' || !isValidSeq(req.seq) || !isNonEmptyAction(req.action)) {
      return false;
    }

    if (this.incoming) {
      const prev = this.incoming;
      this.incoming = null;
      this.notifyIncomingCancelled(prev, 'superseded');
    }

    const normalized: ConsentRequestPayload =
      req.detail !== undefined
        ? { seq: req.seq, action: req.action.trim(), detail: req.detail }
        : { seq: req.seq, action: req.action.trim() };

    this.incoming = normalized;
    this.notifyIncomingRequest(normalized);
    return true;
  }

  public handleIncomingResponse(res: ConsentResponsePayload): boolean {
    if (this.disposed || !this.outgoing) return false;
    if (
      !res ||
      typeof res !== 'object' ||
      !isValidSeq(res.seq) ||
      !isNonEmptyAction(res.action) ||
      typeof res.accept !== 'boolean'
    ) {
      return false;
    }

    const entry = this.outgoing;
    if (res.seq !== entry.seq || res.action.trim() !== entry.action) {
      return false;
    }

    this.clearOutgoingTimer(entry);
    this.outgoing = null;
    const outcome: ConsentOutcome = res.accept ? 'accepted' : 'declined';
    entry.resolve(outcome);
    this.notifyOutgoingResolved(
      res.reason !== undefined
        ? { seq: entry.seq, action: entry.action, outcome, reason: res.reason }
        : { seq: entry.seq, action: entry.action, outcome },
    );
    return true;
  }

  public handleIncomingCancel(cancel: ConsentCancelPayload): boolean {
    if (this.disposed || !this.incoming) return false;
    if (
      !cancel ||
      typeof cancel !== 'object' ||
      !isValidSeq(cancel.seq) ||
      !isNonEmptyAction(cancel.action)
    ) {
      return false;
    }

    if (cancel.seq !== this.incoming.seq || cancel.action.trim() !== this.incoming.action) {
      return false;
    }

    const prev = this.incoming;
    this.incoming = null;
    this.notifyIncomingCancelled(prev, 'cancelled');
    return true;
  }

  public respondIncoming(accept: boolean, reason?: string): boolean {
    if (this.disposed || !this.incoming) return false;
    const req = this.incoming;
    this.incoming = null;

    const payload: ConsentResponsePayload =
      reason !== undefined
        ? { seq: req.seq, action: req.action, accept: Boolean(accept), reason }
        : { seq: req.seq, action: req.action, accept: Boolean(accept) };
    this.transport.sendResponse(payload);
    return true;
  }

  public getPendingOutgoing(): ConsentRequestPayload | null {
    if (!this.outgoing) return null;
    return this.outgoing.detail !== undefined
      ? { seq: this.outgoing.seq, action: this.outgoing.action, detail: this.outgoing.detail }
      : { seq: this.outgoing.seq, action: this.outgoing.action };
  }

  public getPendingIncoming(): ConsentRequestPayload | null {
    if (!this.incoming) return null;
    return this.incoming.detail !== undefined
      ? { seq: this.incoming.seq, action: this.incoming.action, detail: this.incoming.detail }
      : { seq: this.incoming.seq, action: this.incoming.action };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.outgoing) {
      const entry = this.outgoing;
      this.clearOutgoingTimer(entry);
      this.outgoing = null;
      entry.resolve('disposed');
      this.notifyOutgoingResolved({
        seq: entry.seq,
        action: entry.action,
        outcome: 'disposed',
      });
    }

    if (this.incoming) {
      const prev = this.incoming;
      this.incoming = null;
      this.notifyIncomingCancelled(prev, 'disposed');
    }
  }

  private clearOutgoingTimer(entry: OutgoingConsentEntry): void {
    if (entry.timer !== null) {
      globalThis.clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  private safeSendCancel(payload: ConsentCancelPayload): void {
    try {
      this.transport.sendCancel(payload);
    } catch {
      // ignore transport errors on cancel notifications
    }
  }

  private notifyIncomingRequest(req: ConsentRequestPayload): void {
    if (!this.onIncomingRequest) return;
    try {
      this.onIncomingRequest(req);
    } catch {
      // isolate callback errors
    }
  }

  private notifyIncomingCancelled(
    req: ConsentRequestPayload,
    reason: 'cancelled' | 'superseded' | 'disposed',
  ): void {
    if (!this.onIncomingCancelled) return;
    try {
      this.onIncomingCancelled(req, reason);
    } catch {
      // isolate callback errors
    }
  }

  private notifyOutgoingResolved(info: ConsentResolutionInfo): void {
    if (!this.onOutgoingResolved) return;
    try {
      this.onOutgoingResolved(info);
    } catch {
      // isolate callback errors
    }
  }
}
