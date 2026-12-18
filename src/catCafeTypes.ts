export type CafeDrinkId =
  | 'paw_latte'
  | 'strawberry_cloud'
  | 'kuro_matcha'
  | 'morning_iced'
  | 'caramel_cocoa'
  | 'osmanthus_oat'
  | 'sea_salt_cold'
  | 'peach_fizz'
  | 'coconut_latte'
  | 'tiramisu_mocha'
  | 'boba_milk'
  | 'midnight_special';

export type CafeBrewPhase = 'grinding' | 'pouring' | 'frothing' | 'serving' | 'waiting' | 'sipping';

export type CafeLatteArtStyle = 'paw' | 'kurocat' | 'heart' | 'tulip' | 'moon';

export type CafeAmbientMode = 'off' | 'rain' | 'purr' | 'fire';

export interface CafeDrinkSpec {
  id: CafeDrinkId;
  emoji: string;
  zhName: string;
  enName: string;
  zhNote: string;
  enNote: string;
  liquidHex: string;
  foamHex: string;
  accentHex: string;
  rarity: 'common' | 'rare' | 'secret';
  latteArt?: CafeLatteArtStyle;
  latteArtZh?: string;
  latteArtEn?: string;
}

export const CAFE_DRINKS: readonly CafeDrinkSpec[] = [
  {
    id: 'paw_latte',
    emoji: '🐾',
    zhName: '猫爪厚乳拿铁',
    enName: 'Cat-Paw Latte',
    zhNote: '绵密厚乳配小肉垫拉花',
    enNote: 'Velvety milk with paw art',
    liquidHex: '#b37142',
    foamHex: '#fff5e6',
    accentHex: '#e8a264',
    rarity: 'common',
    latteArt: 'paw',
    latteArtZh: '肉垫猫爪',
    latteArtEn: 'Paw Print',
  },
  {
    id: 'strawberry_cloud',
    emoji: '🍓',
    zhName: '草莓云朵奶盖',
    enName: 'Strawberry Cloud',
    zhNote: '酸甜鲜草莓配厚云朵奶盖',
    enNote: 'Sweet berry & whipped foam',
    liquidHex: '#f287a4',
    foamHex: '#fff6f9',
    accentHex: '#fb7185',
    rarity: 'common',
    latteArt: 'heart',
    latteArtZh: '双层甜心',
    latteArtEn: 'Double Heart',
  },
  {
    id: 'kuro_matcha',
    emoji: '🍵',
    zhName: '小黑猫抹茶',
    enName: 'KuroCat Matcha',
    zhNote: '宇治微苦抹茶回甘超治愈',
    enNote: 'Silky Uji matcha & oat milk',
    liquidHex: '#6da665',
    foamHex: '#f4fced',
    accentHex: '#84cc16',
    rarity: 'common',
    latteArt: 'kurocat',
    latteArtZh: '小黑猫',
    latteArtEn: 'KuroCat',
  },
  {
    id: 'morning_iced',
    emoji: '🧊',
    zhName: '早八冰美式',
    enName: '8AM Iced Americano',
    zhNote: '一口清醒，灵魂瞬间开机',
    enNote: 'Crisp wake-up espresso',
    liquidHex: '#593722',
    foamHex: '#d8b494',
    accentHex: '#d97706',
    rarity: 'common',
  },
  {
    id: 'caramel_cocoa',
    emoji: '🍫',
    zhName: '焦糖布丁热可可',
    enName: 'Caramel Hot Cocoa',
    zhNote: '冬夜窝沙发必备的暖甜',
    enNote: 'Rich cozy winter cocoa',
    liquidHex: '#6e3d26',
    foamHex: '#fcebd6',
    accentHex: '#f59e0b',
    rarity: 'common',
  },
  {
    id: 'osmanthus_oat',
    emoji: '🌼',
    zhName: '桂花燕麦拿铁',
    enName: 'Osmanthus Oat Latte',
    zhNote: '桂花蜜清香配丝滑燕麦奶',
    enNote: 'Fragrant honey & oat milk',
    liquidHex: '#c98c4b',
    foamHex: '#fff8e6',
    accentHex: '#fbbf24',
    rarity: 'common',
    latteArt: 'tulip',
    latteArtZh: '金桂郁金香',
    latteArtEn: 'Golden Tulip',
  },
  {
    id: 'sea_salt_cold',
    emoji: '🌊',
    zhName: '海盐芝士冷萃',
    enName: 'Sea-Salt Cold Brew',
    zhNote: '微咸芝士奶盖碰撞冷萃香',
    enNote: 'Savory cheese foam & brew',
    liquidHex: '#664533',
    foamHex: '#e6f4ff',
    accentHex: '#38bdf8',
    rarity: 'rare',
  },
  {
    id: 'peach_fizz',
    emoji: '🍑',
    zhName: '蜜桃乌龙气泡',
    enName: 'Peach Oolong Fizz',
    zhNote: '咕嘟冒泡的清爽水蜜桃',
    enNote: 'Sparkling white peach tea',
    liquidHex: '#f7a283',
    foamHex: '#fff5ef',
    accentHex: '#fb923c',
    rarity: 'rare',
  },
  {
    id: 'coconut_latte',
    emoji: '🥥',
    zhName: '生椰冰拿铁',
    enName: 'Coconut Iced Latte',
    zhNote: '清甜厚椰乳，永远的神',
    enNote: 'Sweet creamy coconut latte',
    liquidHex: '#a87650',
    foamHex: '#ffffff',
    accentHex: '#eab308',
    rarity: 'rare',
  },
  {
    id: 'tiramisu_mocha',
    emoji: '🍰',
    zhName: '提拉米苏摩卡',
    enName: 'Tiramisu Mocha',
    zhNote: '可可粉撒满马斯卡彭奶霜',
    enNote: 'Cocoa-dusted mascarpone',
    liquidHex: '#7d4b31',
    foamHex: '#faedd9',
    accentHex: '#c084fc',
    rarity: 'rare',
  },
  {
    id: 'boba_milk',
    emoji: '🧋',
    zhName: '黑糖珍珠鲜奶',
    enName: 'Brown Sugar Boba',
    zhNote: '软糯波霸配温热鲜奶',
    enNote: 'Warm caramelized boba milk',
    liquidHex: '#c88e58',
    foamHex: '#fff4e3',
    accentHex: '#f97316',
    rarity: 'rare',
  },
  {
    id: 'midnight_special',
    emoji: '🌙',
    zhName: '星夜限定猫猫特调',
    enName: 'Midnight Cat Special',
    zhNote: '店长藏在菜单后的星光限定',
    enNote: 'Barista cat’s secret brew',
    liquidHex: '#6c5699',
    foamHex: '#f5edff',
    accentHex: '#c6f432',
    rarity: 'secret',
    latteArt: 'moon',
    latteArtZh: '星月猫咪',
    latteArtEn: 'Crescent Cat',
  },
];

export function getCafeDrinkSpec(id: string | null | undefined): CafeDrinkSpec {
  for (const item of CAFE_DRINKS) {
    if (item.id === id) return item;
  }
  return CAFE_DRINKS[0];
}

export function todayCafeDateIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export interface CafeServedEntry {
  drinkId: CafeDrinkId;
  time: string;
}

export interface CafePersistedState {
  todayDate: string;
  todayCups: number;
  totalCups: number;
  typingBoostKeys: number;
  selectedDrinkId: CafeDrinkId | 'auto';
  ambientMode: CafeAmbientMode;
  drinkCounts: Partial<Record<CafeDrinkId, number>>;
  todayLog: CafeServedEntry[];
  /** Up to 3 freshly brewed cups resting on the right side of the wooden counter, waiting to be clicked! */
  traySlots: Array<CafeDrinkId | null>;
}

export const CAFE_STORAGE_KEY = 'kurocat_desktop_cafe_v1';

export function createDefaultCafeState(): CafePersistedState {
  return {
    todayDate: todayCafeDateIso(),
    todayCups: 0,
    totalCups: 0,
    typingBoostKeys: 0,
    selectedDrinkId: 'auto',
    ambientMode: 'off',
    drinkCounts: {},
    todayLog: [],
    traySlots: [null, null, null],
  };
}

export function loadCafeState(): CafePersistedState {
  const def = createDefaultCafeState();
  try {
    const raw = window.localStorage.getItem(CAFE_STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<CafePersistedState> | null;
    if (!parsed || typeof parsed !== 'object') return def;
    const today = todayCafeDateIso();
    const sameDay = parsed.todayDate === today;
    const ambient: CafeAmbientMode =
      parsed.ambientMode === 'rain' || parsed.ambientMode === 'purr' || parsed.ambientMode === 'fire'
        ? parsed.ambientMode
        : 'off';
    const selected: CafeDrinkId | 'auto' =
      parsed.selectedDrinkId === 'auto' || CAFE_DRINKS.some((d) => d.id === parsed.selectedDrinkId)
        ? (parsed.selectedDrinkId as CafeDrinkId | 'auto')
        : 'auto';
    const rawTray = Array.isArray(parsed.traySlots) ? parsed.traySlots : [];
    const traySlots: Array<CafeDrinkId | null> = [0, 1, 2].map((idx) => {
      const v = rawTray[idx];
      return typeof v === 'string' && CAFE_DRINKS.some((d) => d.id === v) ? (v as CafeDrinkId) : null;
    });
    return {
      todayDate: today,
      todayCups: sameDay ? Math.max(0, Math.floor(Number(parsed.todayCups) || 0)) : 0,
      totalCups: Math.max(0, Math.floor(Number(parsed.totalCups) || 0)),
      typingBoostKeys: sameDay ? Math.max(0, Math.floor(Number(parsed.typingBoostKeys) || 0)) : 0,
      selectedDrinkId: selected,
      ambientMode: ambient,
      drinkCounts: parsed.drinkCounts && typeof parsed.drinkCounts === 'object' ? { ...parsed.drinkCounts } : {},
      todayLog: sameDay && Array.isArray(parsed.todayLog) ? parsed.todayLog.slice(0, 24) : [],
      traySlots,
    };
  } catch {
    return def;
  }
}

export function saveCafeState(state: CafePersistedState): void {
  try {
    window.localStorage.setItem(CAFE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export interface CafeRuntimeSnapshot {
  active: boolean;
  phase: CafeBrewPhase;
  progress: number; // 0..1 overall cup progress
  currentDrink: CafeDrinkSpec;
  sippingDrink: CafeDrinkSpec | null;
  trayCount: number;
  todayCups: number;
  totalCups: number;
  unlockedCount: number;
  selectedDrinkId: CafeDrinkId | 'auto';
  ambientMode: CafeAmbientMode;
}
