import { invoke } from '@tauri-apps/api/core';

export interface ClipboardCopyOptions {
  clipboard?: {
    write?: (items: unknown[]) => Promise<void>;
    writeText?: (text: string) => Promise<void>;
  };
  ClipboardItemCtor?: new (
    items: Record<string, Blob | PromiseLike<Blob>>,
  ) => unknown;
  nativeCopy?: (text: string) => Promise<void>;
  execCommandCopy?: (text: string) => boolean;
}

function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
}

function defaultExecCommandCopy(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  ta.style.opacity = '0';
  ta.style.pointerEvents = 'none';
  document.body.appendChild(ta);
  try {
    ta.focus({ preventScroll: true });
    ta.select();
    try {
      ta.setSelectionRange(0, text.length);
    } catch {
      // ignore if unsupported
    }
    return Boolean(document.execCommand?.('copy'));
  } catch {
    return false;
  } finally {
    ta.remove();
    try {
      activeEl?.focus({ preventScroll: true });
    } catch {
      // ignore restore focus error
    }
  }
}

async function defaultNativeCopy(text: string): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('Native clipboard unavailable outside Tauri runtime');
  }
  await invoke<void>('copy_text_to_clipboard', { text });
}

/**
 * Copies plain text (sync or async source) to the system clipboard.
 *
 * Strategy (addresses macOS 15 WKWebView #256 / Wayland post-polkit / Win7 WebView2):
 * 1. If `ClipboardItem` + `navigator.clipboard.write` exist, synchronously initiate the write
 *    with a promised `Blob` BEFORE awaiting `source` so WebKit retains user activation.
 * 2. On rejection (e.g. non-activating floating panel on macOS 15 or expired gesture), resolve
 *    the text and fall back to the OS-native Tauri `copy_text_to_clipboard` command (`pbcopy` /
 *    Win32 `CF_UNICODETEXT` / `wl-copy` / `xclip`).
 * 3. Outside Tauri (or if native copy fails), fall back to `navigator.clipboard.writeText`,
 *    then hardened `document.execCommand('copy')` checking its boolean return value.
 */
export async function copyTextToClipboard(
  source: string | Promise<string>,
  options: ClipboardCopyOptions = {},
): Promise<string> {
  const textPromise = Promise.resolve(source);
  const clip =
    options.clipboard ??
    (typeof navigator !== 'undefined' ? (navigator.clipboard as ClipboardCopyOptions['clipboard']) : undefined);
  const ItemCtor =
    options.ClipboardItemCtor ??
    (typeof ClipboardItem !== 'undefined'
      ? (ClipboardItem as unknown as ClipboardCopyOptions['ClipboardItemCtor'])
      : undefined);

  let itemWritePromise: Promise<void> | null = null;
  if (clip && typeof clip.write === 'function' && typeof ItemCtor === 'function') {
    const blobPromise = textPromise.then(
      (value) => new Blob([value], { type: 'text/plain' }),
    );
    // Prevent unhandled rejection warnings if `textPromise` fails before `itemWritePromise` is awaited.
    blobPromise.catch(() => {});
    try {
      const item = new ItemCtor({ 'text/plain': blobPromise });
      itemWritePromise = Promise.resolve(clip.write([item]));
      itemWritePromise.catch(() => {});
    } catch {
      itemWritePromise = null;
    }
  }

  const text = await textPromise;

  if (itemWritePromise) {
    try {
      await itemWritePromise;
      return text;
    } catch {
      // Fall through to native / writeText / execCommand fallbacks below.
    }
  }

  const nativeCopy = options.nativeCopy ?? (isTauriRuntime() ? defaultNativeCopy : undefined);
  if (nativeCopy) {
    try {
      await nativeCopy(text);
      return text;
    } catch {
      // Fall through to web clipboard APIs.
    }
  }

  if (clip && typeof clip.writeText === 'function') {
    try {
      await clip.writeText(text);
      return text;
    } catch {
      // Fall through to execCommand fallback.
    }
  }

  const execCopy = options.execCommandCopy ?? defaultExecCommandCopy;
  if (execCopy(text)) {
    return text;
  }

  throw new Error('Failed to write text to clipboard');
}
