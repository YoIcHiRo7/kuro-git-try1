/**
 * Declarative Stage Priority Arbiter for KuroCat.
 *
 * Replaces scattered N×N boolean suppression checks (`if (fishing || cafe || peek || ...)`)
 * with an ordered priority stack so features never need to know about each other's internals.
 */

export const STAGE_PRIORITY = {
  PRIVACY: 100,
  PHYSICAL: 80,
  EXCLUSIVE: 60,
  AI_BUBBLE: 50,
  COMPANION: 35,
  DOCK: 20,
  IDLE: 0,
} as const;

export type StageClaimId =
  | 'privacy'
  | 'drag'
  | 'peek'
  | 'fishing'
  | 'cafe'
  | 'treat'
  | 'tail-picker'
  | 'game'
  | 'paused'
  | 'ai-bubble'
  | 'companion-bubble'
  | string;

interface ActiveClaim {
  id: StageClaimId;
  priority: number;
}

export type StageArbiterListener = () => void;

export class StageArbiter {
  private readonly claims = new Map<StageClaimId, ActiveClaim>();
  private readonly listeners = new Set<StageArbiterListener>();

  public setClaim(id: StageClaimId, priority: number, active: boolean): void {
    const existing = this.claims.get(id);
    if (active) {
      if (existing && existing.priority === priority) return;
      this.claims.set(id, { id, priority });
    } else {
      if (!existing) return;
      this.claims.delete(id);
    }
    this.notify();
  }

  public isClaimActive(id: StageClaimId): boolean {
    return this.claims.has(id);
  }

  public getTopPriority(excludeIds?: readonly StageClaimId[]): number {
    let top: number = STAGE_PRIORITY.IDLE;
    for (const claim of this.claims.values()) {
      if (excludeIds && excludeIds.includes(claim.id)) continue;
      if (claim.priority > top) top = claim.priority;
    }
    return top;
  }

  /**
   * Returns true when no active claim (other than `excludeIds`) holds a priority
   * strictly higher than `candidatePriority`.
   */
  public canAcquire(candidatePriority: number, excludeIds?: readonly StageClaimId[]): boolean {
    return this.getTopPriority(excludeIds) <= candidatePriority;
  }

  /**
   * Returns true when any active claim (other than `excludeIds`) has priority >= `minPriority`.
   */
  public hasClaimAtOrAbove(minPriority: number, excludeIds?: readonly StageClaimId[]): boolean {
    return this.getTopPriority(excludeIds) >= minPriority;
  }

  public listActiveClaims(): StageClaimId[] {
    return Array.from(this.claims.keys());
  }

  public subscribe(listener: StageArbiterListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const fn of Array.from(this.listeners)) {
      try {
        fn();
      } catch {
        // isolate subscriber failures
      }
    }
  }
}
