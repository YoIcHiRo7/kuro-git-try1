import anglerUrl from './assets/aquarium/angler.webp';
import arowanaUrl from './assets/aquarium/arowana.webp';
import crabUrl from './assets/aquarium/crab.webp';
import koiUrl from './assets/aquarium/koi.webp';
import lobsterUrl from './assets/aquarium/lobster.webp';
import mantaUrl from './assets/aquarium/manta.webp';
import narwhalUrl from './assets/aquarium/narwhal.webp';
import oarfishUrl from './assets/aquarium/oarfish.webp';
import octopusUrl from './assets/aquarium/octopus.webp';
import pufferUrl from './assets/aquarium/puffer.webp';
import salmonUrl from './assets/aquarium/salmon.webp';
import turtleUrl from './assets/aquarium/turtle.webp';
import type {
  CoopFishingCatchId,
  FishingCatchId,
  FishingSnapshot,
  FishingTreatFlavor,
} from './fishingTypes';
import { COOP_FISH_DESIGN_META, resolveCoopFishSpriteDataUrl } from './coopFishMeta';

export type AquariumSpeciesId =
  | 'oarfish'
  | 'angler'
  | 'narwhal'
  | 'manta'
  | 'arowana'
  | 'lobster'
  | 'crab'
  | 'turtle'
  | 'koi'
  | 'octopus'
  | 'salmon'
  | 'puffer'
  | Exclude<CoopFishingCatchId, 'twin_bond_crown'>;

export type AquariumRarity = 'common' | 'rare' | 'epic' | 'legend' | 'mythic';
export type AquariumTimeTheme = 'day' | 'sunset' | 'night';
export type AquariumDockSide = 'left' | 'right';

export interface AquariumSpeciesSpec {
  id: AquariumSpeciesId;
  nameZh: string;
  nameEn: string;
  shortZh: string;
  shortEn: string;
  emoji: string;
  spriteUrl: string;
  rarity: AquariumRarity;
  rarityLabelZh: string;
  rarityLabelEn: string;
  rarityColor: string;
  minCm: number;
  maxCm: number;
  treatFlavor: FishingTreatFlavor;
  treatYield: number;
  bioZh: string;
  bioEn: string;
  pokeHintZh: string;
  pokeHintEn: string;
  bubbleColor: string;
  tankWidthPx: number;
  waveFreq: number;
  waveAmpPx: number;
  swimSpeed: number;
  layerMinY: number;
  layerMaxY: number;
  isBottomWalker?: boolean;
  /** True for surface-floating specimens (e.g. Sushi Boat) that bob buoyantly ON the water surface. */
  isSurfaceFloater?: boolean;
  /** True for the 9 Co-op Exclusive Fish unlocked only in Dual-Cat Fishing (pure-code procedural models). */
  coopExclusive?: boolean;
}

export const AQUARIUM_MAX_SLOTS = 24;
export const AQUARIUM_STORAGE_KEY = 'kurocat_aquarium_v1';
export const AQUARIUM_CHANNEL_NAME = 'kurocat-aquarium-v1';

export const AQUARIUM_SPECIES: readonly AquariumSpeciesSpec[] = [
  {
    id: 'oarfish',
    nameZh: '龙宫皇带鱼',
    nameEn: 'Regal Oarfish',
    shortZh: '皇带鱼',
    shortEn: 'Oarfish',
    emoji: '🐲',
    spriteUrl: oarfishUrl,
    rarity: 'mythic',
    rarityLabelZh: '神话',
    rarityLabelEn: 'Mythic',
    rarityColor: '#fb7185',
    minCm: 180,
    maxCm: 360,
    treatFlavor: 'lobster',
    treatYield: 5,
    bioZh: '传说中的「龙宫使者」！珍珠银鳞丝绸长身配三翎绯红羽冠，游过鱼缸宛如迷你海龙。',
    bioEn: 'Messenger of the Sea Palace! Iridescent silver ribbon body with crimson plume crest.',
    pokeHintZh: '龙宫使者腾浪游舞，洒下一串绯红金芒！',
    pokeHintEn: 'The Regal Oarfish glides in a shimmering crimson wave!',
    bubbleColor: '#fda4af',
    tankWidthPx: 148,
    waveFreq: 7.4,
    waveAmpPx: 7.5,
    swimSpeed: 48,
    layerMinY: 0.16,
    layerMaxY: 0.34,
  },
  {
    id: 'angler',
    nameZh: '深海提灯鱼',
    nameEn: 'Lantern Angler',
    shortZh: '提灯鱼',
    shortEn: 'Angler',
    emoji: '🏮',
    spriteUrl: anglerUrl,
    rarity: 'mythic',
    rarityLabelZh: '秘境',
    rarityLabelEn: 'Abyssal',
    rarityColor: '#fbbf24',
    minCm: 24,
    maxCm: 46,
    treatFlavor: 'lobster',
    treatYield: 4,
    bioZh: '加班陪护小夜灯！深海蓝紫发光斑点小鮟鱇，头顶悬着暖金水晶灯笼，夜里照亮整缸水草。',
    bioEn: 'Late-night desk lamp buddy! Deep-sea starry angler carrying a warm glowing crystal lantern.',
    pokeHintZh: '头顶暖光水晶灯笼瞬间大亮，照亮周围的小鱼！',
    pokeHintEn: 'Its warm golden crystal lantern flares brightly!',
    bubbleColor: '#fde047',
    tankWidthPx: 102,
    waveFreq: 4.4,
    waveAmpPx: 3.0,
    swimSpeed: 34,
    layerMinY: 0.54,
    layerMaxY: 0.74,
  },
  {
    id: 'narwhal',
    nameZh: '极光独角鲸',
    nameEn: 'Aurora Narwhal',
    shortZh: '独角鲸',
    shortEn: 'Narwhal',
    emoji: '🦄',
    spriteUrl: narwhalUrl,
    rarity: 'mythic',
    rarityLabelZh: '秘境',
    rarityLabelEn: 'Abyssal',
    rarityColor: '#67e8f9',
    minCm: 95,
    maxCm: 175,
    treatFlavor: 'salmon',
    treatYield: 4,
    bioZh: '海洋独角兽！极地冰蓝珍珠斑纹鲸身配螺旋极光象牙长角，角尖泛起柔和微光。',
    bioEn: 'Unicorn of the Arctic sea! Dappled ice-blue whale with an aurora-glowing spiral tusk.',
    pokeHintZh: '螺旋长角泛起极光星芒并响起空灵鲸鸣！',
    pokeHintEn: 'Its spiral tusk shimmers with aurora light!',
    bubbleColor: '#a5f3fc',
    tankWidthPx: 134,
    waveFreq: 4.8,
    waveAmpPx: 4.4,
    swimSpeed: 42,
    layerMinY: 0.26,
    layerMaxY: 0.46,
  },
  {
    id: 'manta',
    nameZh: '银河魔鬼鱼',
    nameEn: 'Galaxy Manta',
    shortZh: '星空蝠鲼',
    shortEn: 'Manta',
    emoji: '🌌',
    spriteUrl: mantaUrl,
    rarity: 'legend',
    rarityLabelZh: '传说',
    rarityLabelEn: 'Legend',
    rarityColor: '#a78bfa',
    minCm: 110,
    maxCm: 220,
    treatFlavor: 'lobster',
    treatYield: 3,
    bioZh: '展翼水下飞翔的星空巨蝠鲼！靛蓝丝绒背部点缀发光银河星斑，深夜桌角宛如流动星空。',
    bioEn: 'Gliding through water like a starry night sky—velvet indigo wings dusted with nebula light.',
    pokeHintZh: '舒展双翼轻盈滑翔，背上银河星点瞬间点亮！',
    pokeHintEn: 'Spreads its starry wings in a graceful glide!',
    bubbleColor: '#c4b5fd',
    tankWidthPx: 128,
    waveFreq: 3.8,
    waveAmpPx: 4.8,
    swimSpeed: 40,
    layerMinY: 0.42,
    layerMaxY: 0.64,
  },
  {
    id: 'arowana',
    nameZh: '过背金龙鱼',
    nameEn: 'Golden Arowana',
    shortZh: '金龙鱼',
    shortEn: 'Arowana',
    emoji: '🐉',
    spriteUrl: arowanaUrl,
    rarity: 'legend',
    rarityLabelZh: '传说',
    rarityLabelEn: 'Legend',
    rarityColor: '#facc15',
    minCm: 58,
    maxCm: 108,
    treatFlavor: 'lobster',
    treatYield: 3,
    bioZh: '镇缸招财吉祥鱼！过背流金鳞甲配双侧金须与朱金宽扇尾，游动时洒下金色星箔尾迹。',
    bioEn: 'Lucky guardian of the tank! Gleaming 24K golden scales with twin barbels and crimson-gold tail.',
    pokeHintZh: '优雅翻身摆尾洒下一串招财金箔泡！',
    pokeHintEn: 'Flashes its golden scales with lucky bubbles!',
    bubbleColor: '#fde047',
    tankWidthPx: 128,
    waveFreq: 5.2,
    waveAmpPx: 4.4,
    swimSpeed: 42,
    layerMinY: 0.16,
    layerMaxY: 0.36,
  },
  {
    id: 'lobster',
    nameZh: '霸王大龙虾',
    nameEn: 'Royal Lobster',
    shortZh: '大龙虾',
    shortEn: 'Lobster',
    emoji: '🦞',
    spriteUrl: lobsterUrl,
    rarity: 'epic',
    rarityLabelZh: '史诗',
    rarityLabelEn: 'Epic',
    rarityColor: '#fb7185',
    minCm: 24,
    maxCm: 46,
    treatFlavor: 'lobster',
    treatYield: 2,
    bioZh: '红亮盔甲挥舞大钳的深海小霸王！既能放进鱼缸威风巡航，也能换鲜龙虾猫条。',
    bioEn: 'Crimson-armored deep-sea champ waving proud claws—great in the tank or traded for lobster treats.',
    pokeHintZh: '威风凛凛咔哒咔哒夹了两下大钳子！',
    pokeHintEn: 'Snaps its big crimson claws proudly!',
    bubbleColor: '#fda4af',
    tankWidthPx: 108,
    waveFreq: 4.0,
    waveAmpPx: 2.6,
    swimSpeed: 32,
    layerMinY: 0.62,
    layerMaxY: 0.8,
  },
  {
    id: 'crab',
    nameZh: '摸鱼执勤蟹',
    nameEn: 'Slacking Crab',
    shortZh: '摸鱼蟹',
    shortEn: 'Crab',
    emoji: '🦀',
    spriteUrl: crabUrl,
    rarity: 'epic',
    rarityLabelZh: '史诗',
    rarityLabelEn: 'Epic',
    rarityColor: '#c084fc',
    minCm: 16,
    maxCm: 28,
    treatFlavor: 'lobster',
    treatYield: 2,
    bioZh: '沙底横行巡逻的喜剧担当，高举「抓到摸鱼!」木牌随时监督你专心干活。',
    bioEn: 'Comedic seabed patrol holding a wooden sign to catch you slacking off!',
    pokeHintZh: '兴奋跳起来猛摇「抓到摸鱼!」小牌子！',
    pokeHintEn: 'Hops excitedly shaking its little wooden sign!',
    bubbleColor: '#fda4af',
    tankWidthPx: 82,
    waveFreq: 0,
    waveAmpPx: 0,
    swimSpeed: 24,
    layerMinY: 0.84,
    layerMaxY: 0.88,
    isBottomWalker: true,
  },
  {
    id: 'turtle',
    nameZh: '迷你小海龟',
    nameEn: 'Mini Sea Turtle',
    shortZh: '小海龟',
    shortEn: 'Turtle',
    emoji: '🐢',
    spriteUrl: turtleUrl,
    rarity: 'rare',
    rarityLabelZh: '稀有',
    rarityLabelEn: 'Rare',
    rarityColor: '#60a5fa',
    minCm: 18,
    maxCm: 34,
    treatFlavor: 'chicken',
    treatYield: 2,
    bioZh: '翡翠琥珀玳瑁圆背壳配流线划水前鳍，慢悠悠贴着鱼缸玻璃陪你写代码。',
    bioEn: 'Emerald-amber shell and gentle flippers, cruising calmly beside your screen.',
    pokeHintZh: '害羞晃晃小脑袋，吐出一串翡翠泡泡！',
    pokeHintEn: 'Wiggles happily and blows emerald bubbles!',
    bubbleColor: '#86efac',
    tankWidthPx: 100,
    waveFreq: 3.4,
    waveAmpPx: 2.6,
    swimSpeed: 32,
    layerMinY: 0.36,
    layerMaxY: 0.66,
  },
  {
    id: 'koi',
    nameZh: '招财小锦鲤',
    nameEn: 'Lucky Koi',
    shortZh: '小锦鲤',
    shortEn: 'Koi',
    emoji: '🎏',
    spriteUrl: koiUrl,
    rarity: 'rare',
    rarityLabelZh: '稀有',
    rarityLabelEn: 'Rare',
    rarityColor: '#fb923c',
    minCm: 22,
    maxCm: 48,
    treatFlavor: 'salmon',
    treatYield: 2,
    bioZh: '红白丹顶绸缎长尾蝶鲤，把好运悄悄游进你的桌面角落。',
    bioEn: 'Flowing pearl-white and vermilion Kohaku butterfly koi bringing calm luck to your desk.',
    pokeHintZh: '舒展白绸长尾转了个优雅的小圈圈！',
    pokeHintEn: 'Swirls its silky veil tail in a lucky loop!',
    bubbleColor: '#fed7aa',
    tankWidthPx: 112,
    waveFreq: 5.0,
    waveAmpPx: 4.0,
    swimSpeed: 38,
    layerMinY: 0.22,
    layerMaxY: 0.54,
  },
  {
    id: 'octopus',
    nameZh: '呆萌小章鱼',
    nameEn: 'Baby Octopus',
    shortZh: '小章鱼',
    shortEn: 'Octopus',
    emoji: '🐙',
    spriteUrl: octopusUrl,
    rarity: 'rare',
    rarityLabelZh: '稀有',
    rarityLabelEn: 'Rare',
    rarityColor: '#f472b6',
    minCm: 14,
    maxCm: 28,
    treatFlavor: 'salmon',
    treatYield: 2,
    bioZh: '粉嫩圆鼓鼓的珊瑚小章鱼，八条软乎乎触手随水流轻飘飘摆动。',
    bioEn: 'Chubby coral-rose baby octopus drifting gently with eight wiggly tentacles.',
    pokeHintZh: '害羞噗噜噗噜喷出一小串粉红泡泡！',
    pokeHintEn: 'Puffs a tiny playful burst of rosy bubbles!',
    bubbleColor: '#fbcfe8',
    tankWidthPx: 88,
    waveFreq: 4.2,
    waveAmpPx: 3.6,
    swimSpeed: 32,
    layerMinY: 0.38,
    layerMaxY: 0.7,
  },
  {
    id: 'salmon',
    nameZh: '肥美三文鱼',
    nameEn: 'King Salmon',
    shortZh: '三文鱼',
    shortEn: 'Salmon',
    emoji: '🍣',
    spriteUrl: salmonUrl,
    rarity: 'common',
    rarityLabelZh: '常见',
    rarityLabelEn: 'Common',
    rarityColor: '#86efac',
    minCm: 32,
    maxCm: 68,
    treatFlavor: 'salmon',
    treatYield: 1,
    bioZh: '银蓝亮鳞配珊瑚粉侧线的经典洄游大鱼，猫咪最爱的三文鱼猫条原料！',
    bioEn: 'Classic sleek silver-turquoise King Salmon with a coral stripe—favorite source of salmon treats!',
    pokeHintZh: '嗖地加速摆尾冲了一小段！',
    pokeHintEn: 'Darts briskly across the water!',
    bubbleColor: '#bae6fd',
    tankWidthPx: 106,
    waveFreq: 5.4,
    waveAmpPx: 3.6,
    swimSpeed: 42,
    layerMinY: 0.24,
    layerMaxY: 0.58,
  },
  {
    id: 'puffer',
    nameZh: '鼓鼓小河豚',
    nameEn: 'Honey Puffer',
    shortZh: '小河豚',
    shortEn: 'Puffer',
    emoji: '🐡',
    spriteUrl: pufferUrl,
    rarity: 'common',
    rarityLabelZh: '常见',
    rarityLabelEn: 'Common',
    rarityColor: '#86efac',
    minCm: 14,
    maxCm: 24,
    treatFlavor: 'chicken',
    treatYield: 1,
    bioZh: '鱼缸人气萌主！圆滚滚金斑小脸带红晕，戳一下立刻气呼呼鼓大 1.35 倍！',
    bioEn: 'Round honey-spotted cutie with rosy cheeks—poke it to watch it puff up!',
    pokeHintZh: '噗地一下气呼呼鼓成圆刺球啦！',
    pokeHintEn: 'Puffs up indignantly into a round little ball!',
    bubbleColor: '#fef08a',
    tankWidthPx: 80,
    waveFreq: 4.5,
    waveAmpPx: 2.2,
    swimSpeed: 30,
    layerMinY: 0.34,
    layerMaxY: 0.68,
  },
  ...(
    [
      ['yin_yang_koi', 98, 5.2, 3.6, 38, 0.22, 0.44],
      ['kissing_gourami', 96, 4.6, 3.2, 34, 0.34, 0.56],
      ['twin_jellyfish', 94, 3.4, 5.4, 24, 0.14, 0.38],
      ['sunfish', 124, 3.2, 3.0, 26, 0.26, 0.54],
      ['sushi_boat', 108, 3.6, 2.4, 28, 0.08, 0.11],
      ['twin_electric_eel', 128, 6.8, 5.2, 46, 0.42, 0.68],
      ['duplex_hermit_crab', 102, 3.6, 1.8, 22, 0.68, 0.86],
      ['starlight_whale', 140, 3.8, 4.2, 36, 0.16, 0.40],
      ['twin_seadragon', 122, 5.0, 4.8, 34, 0.24, 0.48],
    ] as const
  ).map(([cid, tankWidthPx, waveFreq, waveAmpPx, swimSpeed, layerMinY, layerMaxY]): AquariumSpeciesSpec => {
    const m = COOP_FISH_DESIGN_META[cid];
    return {
      id: cid,
      nameZh: m.nameZh,
      nameEn: m.nameEn,
      shortZh: m.shortZh,
      shortEn: m.shortEn,
      emoji: m.emoji,
      get spriteUrl(): string {
        return resolveCoopFishSpriteDataUrl(cid);
      },
      rarity: m.aquariumRarity,
      rarityLabelZh: m.rarityLabelZh,
      rarityLabelEn: m.rarityLabelEn,
      rarityColor: m.accent,
      minCm: m.minCm,
      maxCm: m.maxCm,
      treatFlavor: m.treatFlavor,
      treatYield: m.treatYield,
      bioZh: m.bioZh,
      bioEn: m.bioEn,
      pokeHintZh: m.pokeHintZh,
      pokeHintEn: m.pokeHintEn,
      bubbleColor: m.splashColor,
      tankWidthPx,
      waveFreq,
      waveAmpPx,
      swimSpeed,
      layerMinY,
      layerMaxY,
      isBottomWalker: m.isBottomWalker,
      isSurfaceFloater: cid === 'sushi_boat' ? true : undefined,
      coopExclusive: true,
    };
  }),
];

export const AQUARIUM_SPECIES_MAP: Record<AquariumSpeciesId, AquariumSpeciesSpec> = AQUARIUM_SPECIES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<AquariumSpeciesId, AquariumSpeciesSpec>,
);

export function isLiveAquariumSpeciesId(id: string): id is AquariumSpeciesId {
  return Object.prototype.hasOwnProperty.call(AQUARIUM_SPECIES_MAP, id);
}

/**
 * Zero-extra-asset localized wooden sign text for the Slacking Crab (`crab.webp` has a blank board).
 */
export function getCrabSignText(locale: string): string {
  const loc = (locale || '').toLowerCase();
  if (loc.startsWith('zh-tw') || loc.startsWith('zh-hk') || loc.startsWith('zh-hant')) return '抓到摸魚!';
  if (loc.startsWith('zh')) return '抓到摸鱼!';
  if (loc.startsWith('ja')) return 'サボり発見!';
  if (loc.startsWith('ko')) return '딴짓 적발!';
  if (loc.startsWith('de')) return 'ERWISCHT!';
  if (loc.startsWith('es')) return '¡PILLADO!';
  if (loc.startsWith('pt')) return 'PEGUEI!';
  if (loc.startsWith('ru')) return 'ПОПАЛСЯ!';
  if (loc.startsWith('ar')) return 'ضبطتك!';
  return 'NO SLACKING!';
}

/**
 * Draws crisp localized ink text onto the blank wooden sign of `crab.webp` in the sprite's
 * unmirrored local coordinate frame centered at `(0, 0)` with size `(rw, rh)`.
 * Uses zero extra images and zero extra offscreen memory!
 */
export function drawCrabSignText(
  ctx: CanvasRenderingContext2D,
  rw: number,
  rh: number,
  locale: string,
): void {
  const text = getCrabSignText(locale);
  const isCjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text);
  const signCx = -0.006 * rw;
  const signCy = -0.337 * rh;
  const maxWidth = 0.44 * rw;
  const fontPx = Math.max(7, Math.min(rh * (isCjk ? 0.118 : 0.095), rw * (isCjk ? 0.108 : 0.088)));

  ctx.save();
  ctx.translate(signCx, signCy);
  ctx.rotate(-0.0604); // Exact -3.46 deg tilt of the painted wooden board
  ctx.font = `800 ${fontPx.toFixed(1)}px "PingFang SC", "Microsoft YaHei UI", "Hiragino Sans", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#8b1e16';
  ctx.fillText(text, 0, 0.5, maxWidth);
  ctx.restore();
}

export interface AquariumFishEntry {
  uid: string;
  speciesId: AquariumSpeciesId;
  cm: number;
  quality: 0 | 1 | 2 | 3;
  caughtAt: string;
  /** Duplicate copies of this species (not duplicated in water, shown clearly in UI!) */
  extraCount: number;
}

export interface AquariumState {
  enabled: boolean;
  maxSlots: number;
  showLabels: boolean;
  showCrownDecor: boolean;
  autoExchangeDuplicates: boolean;
  docked: boolean;
  dockSide: AquariumDockSide;
  /** User-adjusted proportional size multiplier (default 1.0, range 0.62..1.65). */
  userScale: number;
  tankFish: AquariumFishEntry[];
  seededLegacy: boolean;
  /** Monotonic reset generation; higher values authoritatively override older cached localStorage state. */
  resetGen?: number;
}

export interface AquariumCatchEventPayload {
  speciesId: AquariumSpeciesId;
  cm: number;
  quality: 0 | 1 | 2 | 3;
  isNew: boolean;
  fromSide?: AquariumDockSide;
  justUpgraded?: boolean;
  isDuplicate?: boolean;
}

export const DEFAULT_AQUARIUM_STATE: AquariumState = {
  enabled: true,
  maxSlots: AQUARIUM_MAX_SLOTS,
  showLabels: true,
  showCrownDecor: true,
  autoExchangeDuplicates: false,
  docked: true,
  dockSide: 'right',
  userScale: 1.0,
  tankFish: [],
  seededLegacy: false,
  resetGen: 0,
};

export function resolveAquariumThemeByClock(now = new Date()): AquariumTimeTheme {
  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins >= 6 * 60 && mins < 17 * 60) return 'day';
  if (mins >= 17 * 60 && mins < 19 * 60 + 30) return 'sunset';
  return 'night';
}

export function calcAquariumTreatYield(
  speciesId: AquariumSpeciesId,
  quality: number,
): { flavor: FishingTreatFlavor; count: number } {
  const spec = AQUARIUM_SPECIES_MAP[speciesId];
  return {
    flavor: spec.treatFlavor,
    count: Math.max(1, spec.treatYield + (quality >= 3 ? 1 : 0)),
  };
}

export function normalizeAquariumState(raw: unknown): AquariumState {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const seen = new Set<AquariumSpeciesId>();
  const fish: AquariumFishEntry[] = [];
  if (Array.isArray(obj.tankFish)) {
    for (const item of obj.tankFish) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const sid = typeof rec.speciesId === 'string' ? rec.speciesId : '';
      if (!isLiveAquariumSpeciesId(sid) || seen.has(sid)) continue;
      seen.add(sid);
      const spec = AQUARIUM_SPECIES_MAP[sid];
      const rawCm = Number(rec.cm);
      const cm = Number.isFinite(rawCm) && rawCm > 0 ? Math.round(rawCm) : Math.round((spec.minCm + spec.maxCm) * 0.5);
      const rawQ = Math.floor(Number(rec.quality) || 0);
      const quality = (Math.max(0, Math.min(3, rawQ)) as 0 | 1 | 2 | 3);
      const extraCount = Math.max(0, Math.floor(Number(rec.extraCount) || 0));
      const uid =
        typeof rec.uid === 'string' && rec.uid.trim()
          ? rec.uid.trim()
          : `aq-${sid}-${fish.length + 1}`;
      const caughtAt = typeof rec.caughtAt === 'string' && rec.caughtAt.trim() ? rec.caughtAt.trim() : '';
      fish.push({ uid, speciesId: sid, cm, quality, caughtAt, extraCount });
      if (fish.length >= AQUARIUM_MAX_SLOTS) break;
    }
  }
  const rawUserScale = Number(obj.userScale);
  const userScale =
    Number.isFinite(rawUserScale) && rawUserScale > 0
      ? Math.max(0.62, Math.min(1.65, Math.round(rawUserScale * 1000) / 1000))
      : 1.0;
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    maxSlots: AQUARIUM_MAX_SLOTS,
    showLabels: typeof obj.showLabels === 'boolean' ? obj.showLabels : true,
    showCrownDecor: typeof obj.showCrownDecor === 'boolean' ? obj.showCrownDecor : true,
    autoExchangeDuplicates: Boolean(obj.autoExchangeDuplicates),
    docked: typeof obj.docked === 'boolean' ? obj.docked : true,
    dockSide: obj.dockSide === 'left' ? 'left' : 'right',
    userScale,
    tankFish: fish,
    seededLegacy: Boolean(obj.seededLegacy),
    resetGen: Math.max(0, Math.floor(Number(obj.resetGen) || 0)),
  };
}

export function loadAquariumState(): AquariumState {
  try {
    const raw = window.localStorage.getItem(AQUARIUM_STORAGE_KEY);
    if (!raw) return normalizeAquariumState(DEFAULT_AQUARIUM_STATE);
    return normalizeAquariumState(JSON.parse(raw));
  } catch {
    return normalizeAquariumState(DEFAULT_AQUARIUM_STATE);
  }
}

export function saveAquariumState(st: AquariumState): void {
  try {
    window.localStorage.setItem(AQUARIUM_STORAGE_KEY, JSON.stringify(normalizeAquariumState(st)));
  } catch {
    // ignore storage quota errors
  }
}

export function seedAquariumFromFishingSnapshot(st: AquariumState, snap: FishingSnapshot): AquariumState {
  if (st.seededLegacy) return st;
  const next = normalizeAquariumState(st);
  next.seededLegacy = true;
  if (next.tankFish.length > 0) return next;

  const nowStr = new Date().toTimeString().slice(0, 5);
  for (const sid of AQUARIUM_SPECIES.map((s) => s.id)) {
    const cnt = Math.max(0, Math.floor(Number(snap.dexCounts?.[sid as FishingCatchId] ?? 0) || 0));
    if (cnt > 0 && next.tankFish.length < next.maxSlots) {
      const spec = AQUARIUM_SPECIES_MAP[sid];
      next.tankFish.push({
        uid: `aq-${sid}-${Date.now()}`,
        speciesId: sid,
        cm: Math.round((spec.minCm + spec.maxCm) * 0.55),
        quality: cnt >= 5 ? 2 : cnt >= 2 ? 1 : 0,
        caughtAt: nowStr,
        extraCount: 0,
      });
    }
  }
  return next;
}

export interface AddFishToAquariumResult {
  nextState: AquariumState;
  entry: AquariumFishEntry | null;
  wasDuplicate: boolean;
  upgradedRecord: boolean;
  tankFullRejected: boolean;
}

export function addCaughtFishToAquarium(
  st: AquariumState,
  input: { speciesId: AquariumSpeciesId; cm: number; quality: 0 | 1 | 2 | 3 },
): AddFishToAquariumResult {
  const next = normalizeAquariumState(st);
  const existing = next.tankFish.find((f) => f.speciesId === input.speciesId) ?? null;
  if (existing) {
    let upgradedRecord = false;
    if (input.cm > existing.cm) {
      existing.cm = input.cm;
      upgradedRecord = true;
    }
    if (input.quality > existing.quality) {
      existing.quality = input.quality;
      upgradedRecord = true;
    }
    existing.extraCount += 1;
    return { nextState: next, entry: existing, wasDuplicate: true, upgradedRecord, tankFullRejected: false };
  }

  if (next.tankFish.length >= next.maxSlots) {
    return { nextState: next, entry: null, wasDuplicate: false, upgradedRecord: false, tankFullRejected: true };
  }

  const nowStr = new Date().toTimeString().slice(0, 5);
  const entry: AquariumFishEntry = {
    uid: `aq-${input.speciesId}-${Date.now()}-${Math.floor(Math.random() * 999)}`,
    speciesId: input.speciesId,
    cm: input.cm,
    quality: input.quality,
    caughtAt: nowStr,
    extraCount: 0,
  };
  next.tankFish.unshift(entry);
  return { nextState: next, entry, wasDuplicate: false, upgradedRecord: false, tankFullRejected: false };
}
