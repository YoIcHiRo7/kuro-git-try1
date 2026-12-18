import { BUILTIN_WEB_CATS } from '../../builtinCats';
import type { CatSkinConfig } from '../../catSkins';
import type { FishingCatchId } from '../../fishingTypes';
import type { CustomCatParts2D } from '../../wardrobeTypes';
import type { VisitCatAppearance } from '../visitTypes';

export type CoopDemoTabId = 'social' | 'tail' | 'fishing' | 'cafe';

export interface CoopDesktopMountConfig {
  role?: 'host' | 'guest';
  hostNick: string;
  peerNick: string;
  hostBreed: string;
  peerBreed: string;
  hostAppearance?: VisitCatAppearance | null;
  peerAppearance?: VisitCatAppearance | null;
  hostCustomParts3D?: CustomCatParts2D | null;
  peerCustomParts3D?: CustomCatParts2D | null;
  isSoundMuted?: () => boolean;
  getSoundVolume?: () => number;
  aquariumOpen?: boolean;
  onToggleAquarium?: () => void;
  onExitRequested: () => void;
  onDragWindowRequested: () => void;
  onLoadingProgress?: (stepText: string, progress01: number) => void;
  onStageReady?: () => void;
  onFishCaught?: (info: { catchId: FishingCatchId; cm: number }) => void;
  sendRelay?: (payload: Record<string, unknown>) => void;
}

export interface CoopDemoMountContext {
  navigateTab?: (tab: CoopDemoTabId) => void;
  desktop?: CoopDesktopMountConfig;
}

export interface CoopDemoModule {
  mount(container: HTMLElement, ctx?: CoopDemoMountContext): void;
  unmount(): void;
  handleRemoteRelay?: (msg: Record<string, unknown>) => void;
  updateDesktopAppearance?: (
    hostApp: VisitCatAppearance | null,
    peerApp: VisitCatAppearance | null,
    hostCustomParts3D?: CustomCatParts2D | null,
    peerCustomParts3D?: CustomCatParts2D | null,
  ) => void;
  onTypingActivity?: () => void;
  onGlobalKeyDown?: (vk: number, repeat: boolean) => void;
  onGlobalKeyUp?: (vk: number) => void;
  syncAudioSettings?: () => void;
  syncAquariumState?: (open: boolean) => void;
}

export interface DemoBreedOption {
  id: string;
  label: string;
}

export const DEMO_BREED_OPTIONS: readonly DemoBreedOption[] = [
  { id: 'black', label: '🖤 小黑猫' },
  { id: 'orange-tabby', label: '🍊 大橘猫' },
  { id: 'white', label: '🤍 白团子' },
  { id: 'tuxedo', label: '🎩 奶牛猫' },
  { id: 'calico', label: '🌸 三花猫' },
  { id: 'siamese', label: '☕ 暹罗猫' },
  { id: 'ragdoll', label: '💎 布偶猫' },
];

export function resolveDemoCatSkin(breedId: string): CatSkinConfig {
  return (
    BUILTIN_WEB_CATS.find((c) => c.id === breedId) ??
    BUILTIN_WEB_CATS.find((c) => c.id === 'black') ??
    BUILTIN_WEB_CATS[0]
  );
}
