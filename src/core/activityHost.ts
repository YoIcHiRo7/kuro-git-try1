/**
 * Lightweight, Three.js-free activity registry and interactive scene host.
 *
 * Coordinates exclusive / overlay scene lifecycles via FeatureScope and
 * StageArbiter so rapid switches, concurrent activations, and failed mounts
 * unwind cleanly with zero leaked listeners, timers, or stale stage claims.
 */

import { FeatureScope } from './scope';
import { STAGE_PRIORITY, type StageArbiter } from './stageArbiter';

export type ActivityTier = 'window' | 'desktop-overlay' | 'desktop-exclusive';
export type ActivityPlayers = 'solo' | 'duo' | 'both';
export type ActivitySource = 'builtin' | 'community';

export interface ActivityMountContext {
  readonly activityId: string;
  readonly scope: FeatureScope;
  readonly params?: Record<string, unknown>;
}

export interface ActivityDescriptor {
  readonly id: string;
  readonly source: ActivitySource;
  readonly tier: ActivityTier;
  readonly players: ActivityPlayers;
  readonly title?: string;
  mount(ctx: ActivityMountContext): Promise<void> | void;
}

export interface ActivityListFilter {
  source?: ActivitySource;
  tier?: ActivityTier;
  players?: ActivityPlayers;
}

export interface InteractiveSceneHostOptions {
  stageArbiter?: StageArbiter;
  claimPrefix?: string;
  onBeforeExclusiveActivate?: (nextId: string) => void | Promise<void>;
  onActiveChanged?: (activeId: string | null) => void;
  onMountError?: (activityId: string, error: unknown) => void;
}

interface ActiveSceneEntry {
  readonly seq: number;
  readonly id: string;
  readonly tier: ActivityTier;
  readonly claimId: string | null;
  readonly claimPriority: number;
  readonly scope: FeatureScope;
}

export class ActivityRegistry {
  private readonly entries = new Map<string, ActivityDescriptor>();

  public register(desc: ActivityDescriptor): () => void {
    if (!desc || typeof desc.id !== 'string' || desc.id.trim().length === 0) {
      throw new Error('ActivityDescriptor.id must be a non-empty string');
    }
    this.entries.set(desc.id, desc);
    return () => {
      if (this.entries.get(desc.id) === desc) {
        this.entries.delete(desc.id);
      }
    };
  }

  public unregister(id: string): boolean {
    return this.entries.delete(id);
  }

  public get(id: string): ActivityDescriptor | undefined {
    return this.entries.get(id);
  }

  public list(filter?: ActivityListFilter): ActivityDescriptor[] {
    const out: ActivityDescriptor[] = [];
    for (const desc of this.entries.values()) {
      if (filter?.source && desc.source !== filter.source) continue;
      if (filter?.tier && desc.tier !== filter.tier) continue;
      if (filter?.players && desc.players !== filter.players) continue;
      out.push(desc);
    }
    return out;
  }

  public has(id: string): boolean {
    return this.entries.has(id);
  }
}

export class InteractiveSceneHost {
  private readonly registry: ActivityRegistry;
  private readonly stageArbiter?: StageArbiter;
  private readonly claimPrefix: string;
  private readonly onBeforeExclusiveActivate?: (nextId: string) => void | Promise<void>;
  private readonly onActiveChanged?: (activeId: string | null) => void;
  private readonly onMountError?: (activityId: string, error: unknown) => void;

  private active: ActiveSceneEntry | null = null;
  private mounting: ActiveSceneEntry | null = null;
  private lastNotifiedActiveId: string | null = null;
  private activateSeq = 0;
  private disposed = false;

  constructor(registry: ActivityRegistry, opts?: InteractiveSceneHostOptions) {
    this.registry = registry;
    this.stageArbiter = opts?.stageArbiter;
    this.claimPrefix = opts?.claimPrefix ?? 'activity:';
    this.onBeforeExclusiveActivate = opts?.onBeforeExclusiveActivate;
    this.onActiveChanged = opts?.onActiveChanged;
    this.onMountError = opts?.onMountError;
  }

  public getActiveId(): string | null {
    return this.active ? this.active.id : null;
  }

  public isExclusiveActive(): boolean {
    return this.active !== null && this.active.tier === 'desktop-exclusive';
  }

  public async activate(id: string, params?: Record<string, unknown>): Promise<boolean> {
    if (this.disposed) return false;
    const desc = this.registry.get(id);
    if (!desc) return false;

    const seq = ++this.activateSeq;

    // Tear down any previous mounting or active scene before entering the new one.
    // Detach fields BEFORE calling teardownEntry() so a re-entrant stopA() -> deactivate(A)
    // inside a scope disposer sees neither active nor mounting matching A and exits cleanly
    // without bumping activateSeq and self-destructing the incoming B activation.
    const prevMounting = this.mounting;
    this.mounting = null;
    if (prevMounting) {
      this.teardownEntry(prevMounting);
    }
    const prevActive = this.active;
    this.active = null;
    if (prevActive) {
      this.teardownEntry(prevActive);
      this.notifyActiveChanged(null);
    }
    if (this.disposed || seq !== this.activateSeq) {
      return false;
    }

    if (desc.tier === 'desktop-exclusive' && this.onBeforeExclusiveActivate) {
      try {
        await this.onBeforeExclusiveActivate(desc.id);
      } catch (err) {
        if (seq === this.activateSeq) {
          this.reportMountError(desc.id, err);
        }
        return false;
      }
      if (this.disposed || seq !== this.activateSeq) {
        return false;
      }
    }

    const claim = this.resolveStageClaim(desc.id, desc.tier);
    const scope = new FeatureScope(`activity:${desc.id}`);
    const entry: ActiveSceneEntry = {
      seq,
      id: desc.id,
      tier: desc.tier,
      claimId: claim.claimId,
      claimPriority: claim.priority,
      scope,
    };

    this.mounting = entry;
    if (entry.claimId && this.stageArbiter) {
      this.stageArbiter.setClaim(entry.claimId, entry.claimPriority, true);
    }

    const ctx: ActivityMountContext =
      params !== undefined
        ? { activityId: desc.id, scope, params }
        : { activityId: desc.id, scope };

    try {
      await desc.mount(ctx);
    } catch (err) {
      if (this.mounting === entry) {
        this.mounting = null;
        this.teardownEntry(entry);
      } else {
        // Superseded mid-mount: its claim was already cleared by the newer activation.
        entry.scope.dispose();
      }
      if (seq === this.activateSeq) {
        this.reportMountError(desc.id, err);
        this.notifyActiveChanged(null);
      }
      return false;
    }

    if (this.disposed || seq !== this.activateSeq || this.mounting !== entry || entry.scope.isDisposed()) {
      if (this.mounting === entry) {
        this.mounting = null;
        this.teardownEntry(entry);
      } else {
        entry.scope.dispose();
      }
      return false;
    }

    this.mounting = null;
    this.active = entry;
    this.notifyActiveChanged(entry.id);
    return true;
  }

  public deactivate(id?: string): void {
    if (id !== undefined) {
      const matchesMounting = this.mounting?.id === id;
      const matchesActive = this.active?.id === id;
      if (!matchesMounting && !matchesActive) return;

      this.activateSeq += 1;
      const prevMounting = matchesMounting ? this.mounting : null;
      if (prevMounting) this.mounting = null;
      const prevActive = matchesActive ? this.active : null;
      if (prevActive) this.active = null;

      if (prevMounting) {
        this.teardownEntry(prevMounting);
      }
      if (prevActive) {
        this.teardownEntry(prevActive);
        this.notifyActiveChanged(null);
      }
      return;
    }

    this.activateSeq += 1;
    const prevMounting = this.mounting;
    this.mounting = null;
    const prevActive = this.active;
    this.active = null;
    if (prevMounting) {
      this.teardownEntry(prevMounting);
    }
    if (prevActive) {
      this.teardownEntry(prevActive);
      this.notifyActiveChanged(null);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.deactivate();
  }

  private resolveStageClaim(
    id: string,
    tier: ActivityTier,
  ): { claimId: string | null; priority: number } {
    if (tier === 'desktop-exclusive') {
      return { claimId: `${this.claimPrefix}${id}`, priority: STAGE_PRIORITY.EXCLUSIVE };
    }
    if (tier === 'desktop-overlay') {
      return { claimId: `${this.claimPrefix}${id}`, priority: STAGE_PRIORITY.COMPANION };
    }
    return { claimId: null, priority: STAGE_PRIORITY.IDLE };
  }

  private teardownEntry(entry: ActiveSceneEntry | null): void {
    if (!entry) return;
    entry.scope.dispose();
    if (entry.claimId && this.stageArbiter) {
      this.stageArbiter.setClaim(entry.claimId, entry.claimPriority, false);
    }
  }

  private notifyActiveChanged(activeId: string | null): void {
    if (activeId === this.lastNotifiedActiveId) return;
    this.lastNotifiedActiveId = activeId;
    if (!this.onActiveChanged) return;
    try {
      this.onActiveChanged(activeId);
    } catch {
      // isolate listener failures
    }
  }

  private reportMountError(activityId: string, error: unknown): void {
    if (!this.onMountError) return;
    try {
      this.onMountError(activityId, error);
    } catch {
      // isolate error reporter failures
    }
  }
}
