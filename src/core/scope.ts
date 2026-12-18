/**
 * Lightweight Cordis-inspired FeatureScope for KuroCat.
 *
 * Every desktop feature or companion module owns a scoped lifecycle: listeners,
 * timers, DOM bindings, and child scopes unwind cleanly in LIFO order when the
 * feature deactivates or the window disposes — zero leaked listeners or stale flags.
 */

export type Disposer = () => void;

export class FeatureScope {
  public readonly name: string;
  private disposers: Disposer[] = [];
  private disposed = false;

  constructor(name = 'feature') {
    this.name = name;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public add(disposer: Disposer): Disposer {
    if (this.disposed) {
      try {
        disposer();
      } catch {
        // ignore cleanup error after dispose
      }
      return () => {};
    }
    this.disposers.push(disposer);
    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      const idx = this.disposers.indexOf(disposer);
      if (idx >= 0) this.disposers.splice(idx, 1);
      try {
        disposer();
      } catch {
        // ignore cleanup error
      }
    };
  }

  public onEvent<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    listener: (ev: WindowEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): Disposer;
  public onEvent<K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    listener: (ev: DocumentEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): Disposer;
  public onEvent(
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): Disposer;
  public onEvent(
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): Disposer {
    if (this.disposed) return () => {};
    target.addEventListener(type, listener, options);
    return this.add(() => target.removeEventListener(type, listener, options));
  }

  public timeout(fn: () => void, ms: number): Disposer {
    if (this.disposed) return () => {};
    let handle: number | null = null;
    const cancel: Disposer = () => {
      if (handle !== null) {
        window.clearTimeout(handle);
        handle = null;
      }
      const idx = this.disposers.indexOf(cancel);
      if (idx >= 0) this.disposers.splice(idx, 1);
    };
    handle = window.setTimeout(() => {
      handle = null;
      const idx = this.disposers.indexOf(cancel);
      if (idx >= 0) this.disposers.splice(idx, 1);
      if (!this.disposed) fn();
    }, Math.max(0, ms));
    this.disposers.push(cancel);
    return cancel;
  }

  public interval(fn: () => void, ms: number): Disposer {
    if (this.disposed) return () => {};
    let handle: number | null = window.setInterval(() => {
      if (!this.disposed) fn();
    }, Math.max(16, ms));
    return this.add(() => {
      if (handle !== null) {
        window.clearInterval(handle);
        handle = null;
      }
    });
  }

  public child(name: string): FeatureScope {
    const sub = new FeatureScope(`${this.name}:${name}`);
    this.add(() => sub.dispose());
    return sub;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const list = this.disposers;
    this.disposers = [];
    for (let i = list.length - 1; i >= 0; i--) {
      try {
        list[i]();
      } catch {
        // isolate individual cleanup errors
      }
    }
  }
}
