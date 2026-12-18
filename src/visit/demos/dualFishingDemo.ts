import * as THREE from 'three';
import kurocatSailIconUrl from '../../assets/kurocat-sail-icon.webp';
import { KuroCatEngine3D, type DuoChoreoPose } from '../../catEngine3d';
import {
  createCatchModelsBundle,
  drawCatchMiniIcon,
  type CatchModelsBundle,
} from '../../fishingCatches3d';
import { isLiveAquariumSpeciesId } from '../../aquariumTypes';
import {
  COOP_FISHING_CATCH_IDS,
  isCoopFishingCatchId,
  type CoopFishingCatchId,
  type FishingCatchId,
  type FishingSceneId,
} from '../../fishingTypes';
import { COOP_FISH_DESIGN_META } from '../../coopFishProcedural';
import {
  resolveDualFishingVictoryCatch,
  rollDualFishingBite,
} from '../../coopFishingLoot';
import { setActiveLocale } from '../../i18n';
import { TaperTube3D, clamp, mix, smoothstep } from '../../keyboard3d';
import {
  DEMO_BREED_OPTIONS,
  resolveDemoCatSkin,
  type CoopDemoModule,
  type CoopDemoMountContext,
  type CoopDesktopMountConfig,
} from './coopDemoTypes';
import type { CustomCatParts2D } from '../../wardrobeTypes';
import type { VisitCatAppearance } from '../visitTypes';
import { VisitAppearance3DController, appearanceHasHeadTopGear } from '../visitAccessories3d';
import { destroyWebGLRenderer, disposeThreeTreeDeep, getCoopCanvasDpr } from '../webglMemoryUtils';

const TAU = Math.PI * 2;
const STYLE_TAG_ID = 'kurocat-dual-fishing-demo-style';

const BOAT_STERN_X = 2.25;
const BOAT_BOW_X = -2.45;
const BOAT_LENGTH = BOAT_STERN_X - BOAT_BOW_X; // 4.70 wide big sailboat!
const WATERLINE_Y = -0.14;

const CAT_A_SEAT_X = -0.68;
const CAT_B_SEAT_X = 0.68;
const CAT_SEAT_Y = -0.16;
const CAT_SEAT_Z = -0.12;
const CAT_WORLD_HEIGHT = 1.58;
const CAT_NATIVE_CROWN_Y = 1.98 * 0.9; // 1.782 inside KuroCatEngine3D
const CAT_TO_BOAT_SCALE = CAT_WORLD_HEIGHT / CAT_NATIVE_CROWN_Y;

const ROD_HOLDER_LOCAL = new THREE.Vector3(1.50, 0.22, 0.26);
const ROD_HOLDER_LEFT_LOCAL = new THREE.Vector3(-1.42, 0.22, 0.26);
const BUCKET_LOCAL = new THREE.Vector3(-1.62, 0.24, 0.20);

type DemoPhase =
  | 'side_by_side'
  | 'normal_catch'
  | 'big_bite'
  | 'radish_pull'
  | 'ssr_victory'
  | 'fight_failed'
  | 'returning';

type FishSwimStyle = 'smooth' | 'mixed' | 'dart' | 'erratic';
type FightDifficulty = 'easy' | 'normal' | 'storm';
type PartnerControlMode = 'ai_smart' | 'dual_keys' | 'ai_chaotic';
type CoopFishingMode = 'y_dual' | 'split_assist';
type FightFailReason = 'fail_a' | 'fail_b';

interface DualJudgeSlot {
  barPos: number;
  barVel: number;
  fishPos: number;
  fishVel: number;
  fishTarget: number;
  fishRetargetTimer: number;
  progress: number;
  onFish: boolean;
  holding: boolean;
  passed: boolean;
  failed: boolean;
  bubblePhase: number;
  aiHold: boolean;
  aiReactTimer: number;
  aiOffset: number;
}

interface DifficultySpec {
  id: FightDifficulty;
  label: string;
  badge: string;
  barH: number;
  fishDifficulty: number; // 0..100 matching KuroCat fishingDesktop.ts!
  swimStyle: FishSwimStyle;
  startProgress: number;
}

const DIFFICULTY_SPECS: Record<FightDifficulty, DifficultySpec> = {
  easy: {
    id: 'easy',
    label: '🌊 轻松',
    badge: '绿条宽 · 平滑游动',
    barH: 0.34,
    fishDifficulty: 28,
    swimStyle: 'smooth',
    startProgress: 0.34,
  },
  normal: {
    id: 'normal',
    label: '⚡ 激流',
    badge: '原版标准手感 · 变速游动',
    barH: 0.28,
    fishDifficulty: 54,
    swimStyle: 'mixed',
    startProgress: 0.30,
  },
  storm: {
    id: 'storm',
    label: '⛈️ 暴风',
    badge: '传说鱼急停急冲 · 高难双过',
    barH: 0.23,
    fishDifficulty: 78,
    swimStyle: 'dart',
    startProgress: 0.26,
  },
};

type BubbleTone = 'cozy' | 'panic' | 'heave' | 'victory';

interface CatchMeta {
  id: FishingCatchId;
  name: string;
  emoji: string;
  rarity: 'common' | 'uncommon' | 'epic' | 'legendary';
  minCm: number;
  maxCm: number;
  accent: string;
  quipA: string;
  quipB: string;
  subtitle: string;
  coopOnly?: boolean;
  unlockHint?: string;
}

interface SeaThemePreset {
  id: FishingSceneId;
  label: string;
  badge: string;
  stageBg: string;
  glowColor: string;
  waterShallow: [number, number, number];
  waterMid: [number, number, number];
  waterDeep: [number, number, number];
  waterCaustic: [number, number, number];
  skyRefl: [number, number, number];
  sunSpec: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  keyColor: string;
  keyIntensity: number;
  rimColor: string;
  rimIntensity: number;
  lanternEmissiveIntensity: number;
  lanternLightIntensity: number;
}

interface CatchLogEntry {
  id: number;
  catchId: FishingCatchId;
  name: string;
  emoji: string;
  cm: number;
  isRareCoop: boolean;
  catcherLabel: string;
  accent: string;
}

interface FloatingCallout {
  x: number;
  y: number;
  vx: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  rot: number;
  life: number;
  maxLife: number;
}

interface ConfettiParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  rot: number;
  vRot: number;
  life: number;
  maxLife: number;
}

interface RippleSlot {
  x: number;
  z: number;
  r: number;
  alpha: number;
  active: boolean;
}

interface Particle3D {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  spin: number;
  baseScale: number;
  active: boolean;
}

/** Minimal typed bridge to mount 3D straw hats & lock camera elevation on KuroCatEngine3D without editing catEngine3d.ts. */
interface CatEngineInternals {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  catRoot: THREE.Group;
  headMount: THREE.Group;
  catShadow?: THREE.Mesh | null;
  desk?: { deskGroup?: THREE.Group } | null;
  camAnchor: THREE.Vector3;
  orbitAzimuthTarget: number;
  orbitElevTarget: number;
  sOrbitAz: { x: number; v: number };
  sOrbitEl: { x: number; v: number };
  lastCamKey: string;
  wakeRendering?: () => void;
}

interface AttachedCatHatRig {
  hatGroup: THREE.Group;
  lightRig: THREE.Group;
}

const CATCH_META_MAP: Record<FishingCatchId, CatchMeta> = {
  drumstick: {
    id: 'drumstick',
    name: '鲜嫩大鸡腿',
    emoji: '🍗',
    rarity: 'common',
    minCm: 14,
    maxCm: 22,
    accent: '#fbbf24',
    quipA: '哈哈海里居然浮出鲜嫩大鸡腿！',
    quipB: '快丢进大桶里！留一口给我尝尝~',
    subtitle: '香喷喷猫条原料进桶啦！',
  },
  puffer: {
    id: 'puffer',
    name: '鼓鼓小河豚',
    emoji: '🐡',
    rarity: 'common',
    minCm: 14,
    maxCm: 24,
    accent: '#fde047',
    quipA: '噗——鼓成圆球的小河豚起竿啦！',
    quipB: '哈哈别戳它，等下弹到船板上啦~',
    subtitle: '气鼓鼓圆滚滚的呆萌小河豚！',
  },
  salmon: {
    id: 'salmon',
    name: '活蹦大三文鱼',
    emoji: '🍣',
    rarity: 'common',
    minCm: 32,
    maxCm: 68,
    accent: '#fb923c',
    quipA: '肥美大三文鱼入桶！刺身自由！',
    quipB: '漂亮！今晚大帆船加餐三文鱼泥~',
    subtitle: '鲜活肥美的橙红大三文鱼！',
  },
  turtle: {
    id: 'turtle',
    name: '迷你小海龟',
    emoji: '🐢',
    rarity: 'uncommon',
    minCm: 18,
    maxCm: 34,
    accent: '#4ade80',
    quipA: '哇，一只慢悠悠划水的小海龟！',
    quipB: '摸摸龟壳沾点长寿欧气~',
    subtitle: '碧绿龟甲闪着水光的小海龟！',
  },
  koi: {
    id: 'koi',
    name: '招财小锦鲤',
    emoji: '🎏',
    rarity: 'uncommon',
    minCm: 22,
    maxCm: 48,
    accent: '#f97316',
    quipA: '招财小锦鲤跃出水面进桶啦✨',
    quipB: '快拜拜锦鲤，下一竿必出传说！',
    subtitle: '红白金鳞好运爆棚！',
  },
  octopus: {
    id: 'octopus',
    name: '呆萌小章鱼',
    emoji: '🐙',
    rarity: 'uncommon',
    minCm: 14,
    maxCm: 28,
    accent: '#f472b6',
    quipA: '哎呀触手吸住船舷啦！',
    quipB: '软乎乎的粉章鱼，乖乖进木桶~',
    subtitle: '八条小触手挥来挥去的呆萌章鱼！',
  },
  lobster: {
    id: 'lobster',
    name: '霸王活龙虾',
    emoji: '🦞',
    rarity: 'epic',
    minCm: 24,
    maxCm: 46,
    accent: '#fb7185',
    quipA: '大钳子好有力！霸王活龙虾上船！',
    quipB: '史诗级豪华海鲜大餐有着落啦！',
    subtitle: '红甲霸气大螯活龙虾！',
  },
  crab: {
    id: 'crab',
    name: '摸鱼执勤蟹',
    emoji: '🦀',
    rarity: 'epic',
    minCm: 16,
    maxCm: 28,
    accent: '#ef4444',
    quipA: '抓到一只横着走的摸鱼执勤蟹！',
    quipB: '它举着钳子好像在给我们打节拍！',
    subtitle: '带薪摸鱼监督专员！',
  },
  oarfish: {
    id: 'oarfish',
    name: '龙宫皇带鱼',
    emoji: '🐲',
    rarity: 'legendary',
    minCm: 180,
    maxCm: 360,
    accent: '#fb7185',
    quipA: '龙宫使者出水啦！！银鳞红冠太震撼！',
    quipB: '🏆 拔出来啦！！多亏我抱住你的腰！',
    subtitle: '深海三米级珍珠银鳞皇带鱼，同船双猫拔萝卜请出龙宫！',
  },
  manta: {
    id: 'manta',
    name: '银河魔鬼鱼',
    emoji: '🌌',
    rarity: 'legendary',
    minCm: 110,
    maxCm: 220,
    accent: '#818cf8',
    quipA: '哇啊！展开星海双翼的银河魔鬼鱼！！',
    quipB: '🏆 拔出来啦！！多亏我抱住你的腰！',
    subtitle: '深蓝星斑巨翼蝠鲼，双猫死死抵住船板硬生生拉出海面！',
  },
  narwhal: {
    id: 'narwhal',
    name: '极光独角鲸',
    emoji: '🦄',
    rarity: 'legendary',
    minCm: 95,
    maxCm: 175,
    accent: '#38bdf8',
    quipA: '螺旋金角闪瞎眼！极光独角鲸上船啦！！',
    quipB: '🏆 拔出来啦！！多亏我抱住你的腰！',
    subtitle: '北极星光螺旋长角独角鲸，大帆船双猫合力拉出深海！',
  },
  arowana: {
    id: 'arowana',
    name: '过背金龙鱼',
    emoji: '🐉',
    rarity: 'legendary',
    minCm: 58,
    maxCm: 108,
    accent: '#facc15',
    quipA: '24K 金鳞闪耀！传说过背金龙鱼！！',
    quipB: '🏆 拔出来啦！！多亏我抱住你的腰！',
    subtitle: '自带祥瑞金光的传说巨鳞金龙鱼，欧气直冲云霄！',
  },
  angler: {
    id: 'angler',
    name: '深海提灯鱼',
    emoji: '🏮',
    rarity: 'legendary',
    minCm: 24,
    maxCm: 46,
    accent: '#22d3ee',
    quipA: '提着发光小灯笼的深海神秘巨物！！',
    quipB: '🏆 拔出来啦！！多亏我抱住你的腰！',
    subtitle: '幽蓝荧光诱饵照亮甲板，深海奇珍被双猫合力拉起！',
  },
  crown: {
    id: 'crown',
    name: '失落的黄金皇冠',
    emoji: '👑',
    rarity: 'legendary',
    minCm: 15,
    maxCm: 18,
    accent: '#fde047',
    quipA: '天呐！！1% 传说的失落黄金皇冠！！',
    quipB: '🏆 拔出来啦！！多亏我抱住你的腰！',
    subtitle: '1% 极稀海神宝藏！同船拔萝卜合力打捞海神王冠！',
  },
  diamond_crown: {
    id: 'diamond_crown',
    name: '璀璨钻石皇冠',
    emoji: '💎',
    rarity: 'legendary',
    minCm: 16,
    maxCm: 19,
    accent: '#7dd3fc',
    quipA: '0.2% 终极奇迹！！璀璨钻石皇冠！！',
    quipB: '🏆 拔出来啦！！多亏我抱住你的腰！',
    subtitle: '0.2% 深海终极秘宝！双猫大帆船拔萝卜名场面封神！',
  },
  // ── 10 Co-op Exclusive Fish (双人联机限定 · 100% 纯代码 3D/2D 建模) ──
  yin_yang_koi: {
    id: 'yin_yang_koi',
    name: COOP_FISH_DESIGN_META.yin_yang_koi.nameZh,
    emoji: COOP_FISH_DESIGN_META.yin_yang_koi.emoji,
    rarity: COOP_FISH_DESIGN_META.yin_yang_koi.rarity,
    minCm: COOP_FISH_DESIGN_META.yin_yang_koi.minCm,
    maxCm: COOP_FISH_DESIGN_META.yin_yang_koi.maxCm,
    accent: COOP_FISH_DESIGN_META.yin_yang_koi.accent,
    quipA: '一黑一白首尾转圈！太极双生鲤像咱俩一样默契~',
    quipB: '☯️ 双人限定出货啦！快放进鱼缸一起转太极！',
    subtitle: '双人限定！黑金与白粉锦鲤首尾绕太极，Y型合线翻倍出没！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.yin_yang_koi.unlockHintZh,
  },
  kissing_gourami: {
    id: 'kissing_gourami',
    name: COOP_FISH_DESIGN_META.kissing_gourami.nameZh,
    emoji: COOP_FISH_DESIGN_META.kissing_gourami.emoji,
    rarity: COOP_FISH_DESIGN_META.kissing_gourami.rarity,
    minCm: COOP_FISH_DESIGN_META.kissing_gourami.minCm,
    maxCm: COOP_FISH_DESIGN_META.kissing_gourami.maxCm,
    accent: COOP_FISH_DESIGN_META.kissing_gourami.accent,
    quipA: '哇哦它们在半空里「啵」地贴贴了一下！！',
    quipB: '💘 粉红爱心泡泡冒出来啦，双人合拍限定太甜了~',
    subtitle: '双人限定！樱花粉与奶黄小鱼面对面贴贴冒爱心泡泡！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.kissing_gourami.unlockHintZh,
  },
  twin_jellyfish: {
    id: 'twin_jellyfish',
    name: COOP_FISH_DESIGN_META.twin_jellyfish.nameZh,
    emoji: COOP_FISH_DESIGN_META.twin_jellyfish.emoji,
    rarity: COOP_FISH_DESIGN_META.twin_jellyfish.rarity,
    minCm: COOP_FISH_DESIGN_META.twin_jellyfish.minCm,
    maxCm: COOP_FISH_DESIGN_META.twin_jellyfish.maxCm,
    accent: COOP_FISH_DESIGN_META.twin_jellyfish.accent,
    quipA: '冰蓝和樱粉两只透明小水母手牵触手飘起来啦✨',
    quipB: '🪼 像一对浮在海面上的小夜灯，太梦幻了！',
    subtitle: '双人限定！透明荧光双子水母牵手脉动发光，暮色/极光海高概率！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.twin_jellyfish.unlockHintZh,
  },
  sunfish: {
    id: 'sunfish',
    name: COOP_FISH_DESIGN_META.sunfish.nameZh,
    emoji: COOP_FISH_DESIGN_META.sunfish.emoji,
    rarity: COOP_FISH_DESIGN_META.sunfish.rarity,
    minCm: COOP_FISH_DESIGN_META.sunfish.minCm,
    maxCm: COOP_FISH_DESIGN_META.sunfish.maxCm,
    accent: COOP_FISH_DESIGN_META.sunfish.accent,
    quipA: '好大一张呆萌扁圆大饼脸哈哈哈哈！！',
    quipB: '🫧 多亏咱俩一起狂拉，一只猫根本拉不动这巨型翻车鱼！',
    subtitle: '双人史诗巨物！圆饼身形配呆萌豆豆眼，分开帮拉狂敲空格触发！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.sunfish.unlockHintZh,
  },
  sushi_boat: {
    id: 'sushi_boat',
    name: COOP_FISH_DESIGN_META.sushi_boat.nameZh,
    emoji: COOP_FISH_DESIGN_META.sushi_boat.emoji,
    rarity: COOP_FISH_DESIGN_META.sushi_boat.rarity,
    minCm: COOP_FISH_DESIGN_META.sushi_boat.minCm,
    maxCm: COOP_FISH_DESIGN_META.sushi_boat.maxCm,
    accent: COOP_FISH_DESIGN_META.sushi_boat.accent,
    quipA: '天呐钓上来一整艘三文鱼+玉子烧豪华木寿司船！！',
    quipB: '🍱 哈哈还插着小黑猫旗子！今晚双猫海鲜自助管饱！',
    subtitle: '双人搞笑彩蛋！满载三文鱼握寿司、金枪鱼与玉子烧的双猫盛宴！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.sushi_boat.unlockHintZh,
  },
  twin_electric_eel: {
    id: 'twin_electric_eel',
    name: COOP_FISH_DESIGN_META.twin_electric_eel.nameZh,
    emoji: COOP_FISH_DESIGN_META.twin_electric_eel.emoji,
    rarity: COOP_FISH_DESIGN_META.twin_electric_eel.rarity,
    minCm: COOP_FISH_DESIGN_META.twin_electric_eel.minCm,
    maxCm: COOP_FISH_DESIGN_META.twin_electric_eel.maxCm,
    accent: COOP_FISH_DESIGN_META.twin_electric_eel.accent,
    quipA: '劈啪劈啪！青蓝金黄双螺旋电鳗把咱鱼线都点亮啦⚡',
    quipB: '⚡ 合拍共振太强把双频电鳗都引出来了！帅炸！',
    subtitle: '双人史诗！双螺旋缠绕的荧光青金电鳗，Y型合拍持续共振解锁！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.twin_electric_eel.unlockHintZh,
  },
  duplex_hermit_crab: {
    id: 'duplex_hermit_crab',
    name: COOP_FISH_DESIGN_META.duplex_hermit_crab.nameZh,
    emoji: COOP_FISH_DESIGN_META.duplex_hermit_crab.emoji,
    rarity: COOP_FISH_DESIGN_META.duplex_hermit_crab.rarity,
    minCm: COOP_FISH_DESIGN_META.duplex_hermit_crab.minCm,
    maxCm: COOP_FISH_DESIGN_META.duplex_hermit_crab.maxCm,
    accent: COOP_FISH_DESIGN_META.duplex_hermit_crab.accent,
    quipA: '快看二楼小阳台！还有只小寄居蟹在冲咱俩招手呢🐚',
    quipB: '💖 哈哈这是海里的叠叠乐小洋房，双猫互救必出好货！',
    subtitle: '双人史诗致敬叠叠乐！背着双层贝壳小洋房的大小寄居蟹！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.duplex_hermit_crab.unlockHintZh,
  },
  starlight_whale: {
    id: 'starlight_whale',
    name: COOP_FISH_DESIGN_META.starlight_whale.nameZh,
    emoji: COOP_FISH_DESIGN_META.starlight_whale.emoji,
    rarity: COOP_FISH_DESIGN_META.starlight_whale.rarity,
    minCm: COOP_FISH_DESIGN_META.starlight_whale.minCm,
    maxCm: COOP_FISH_DESIGN_META.starlight_whale.maxCm,
    accent: COOP_FISH_DESIGN_META.starlight_whale.accent,
    quipA: '传说级巨物出水！！背上闪着金色星座的星海小蓝鲸🐋✨',
    quipB: '🌈 它还在喷彩虹星光雾！！咱俩抱腰狂拉直接封神！',
    subtitle: '双人传说巨物！星云紫蓝小蓝鲸背缀金色星座，分开帮拉 ×1.55+ 解锁！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.starlight_whale.unlockHintZh,
  },
  twin_seadragon: {
    id: 'twin_seadragon',
    name: COOP_FISH_DESIGN_META.twin_seadragon.nameZh,
    emoji: COOP_FISH_DESIGN_META.twin_seadragon.emoji,
    rarity: COOP_FISH_DESIGN_META.twin_seadragon.rarity,
    minCm: COOP_FISH_DESIGN_META.twin_seadragon.minCm,
    maxCm: COOP_FISH_DESIGN_META.twin_seadragon.maxCm,
    accent: COOP_FISH_DESIGN_META.twin_seadragon.accent,
    quipA: '好仙气！！金绿两只叶海龙尾尖勾成了一颗大爱心🐉💚',
    quipB: '✨ 高默契双猫专属传说！放进鱼缸绝对是镇缸之宝！',
    subtitle: '双人传说浪漫！帝王金与青瓷绿叶海龙勾尾成心，Y型高默契解锁！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.twin_seadragon.unlockHintZh,
  },
  twin_bond_crown: {
    id: 'twin_bond_crown',
    name: COOP_FISH_DESIGN_META.twin_bond_crown.nameZh,
    emoji: COOP_FISH_DESIGN_META.twin_bond_crown.emoji,
    rarity: COOP_FISH_DESIGN_META.twin_bond_crown.rarity,
    minCm: COOP_FISH_DESIGN_META.twin_bond_crown.minCm,
    maxCm: COOP_FISH_DESIGN_META.twin_bond_crown.maxCm,
    accent: COOP_FISH_DESIGN_META.twin_bond_crown.accent,
    quipA: '终极隐藏奇迹！！珍珠巨贝里托着黑猫×橘猫双子王冠👑✨',
    quipB: '💎 铭刻咱俩共同捕获的羁绊王冠！全服最闪耀的默契搭档！',
    subtitle: '双人终极珍宝！虹彩珍珠巨贝托起双猫耳黄金王冠，完美互救/默契大奖！',
    coopOnly: true,
    unlockHint: COOP_FISH_DESIGN_META.twin_bond_crown.unlockHintZh,
  },
};

const NORMAL_CATCH_CYCLE: readonly FishingCatchId[] = [
  'yin_yang_koi',
  'kissing_gourami',
  'twin_jellyfish',
  'sushi_boat',
  'salmon',
  'puffer',
  'koi',
  'octopus',
  'turtle',
  'crab',
  'lobster',
  'drumstick',
];

const RARE_CATCH_CYCLE: readonly FishingCatchId[] = [
  'twin_seadragon',
  'starlight_whale',
  'sunfish',
  'twin_electric_eel',
  'duplex_hermit_crab',
  'twin_bond_crown',
  'sushi_boat',
  'yin_yang_koi',
  'kissing_gourami',
  'twin_jellyfish',
  'oarfish',
  'manta',
  'narwhal',
  'arowana',
  'angler',
  'crown',
  'diamond_crown',
];

const SEA_THEMES: readonly SeaThemePreset[] = [
  {
    id: 'boat',
    label: '⛵ 晴海帆船',
    badge: '晴朗蔚蓝深海 · 暖阳微风',
    stageBg:
      'radial-gradient(circle at 26% 18%, rgba(56, 189, 248, 0.36), transparent 50%), radial-gradient(circle at 76% 20%, rgba(14, 165, 233, 0.24), transparent 50%), linear-gradient(180deg, #0b2442 0%, #0a1b34 46%, #051120 100%)',
    glowColor: 'rgba(56, 189, 248, 0.24)',
    waterShallow: [0.11, 0.46, 0.75],
    waterMid: [0.02, 0.22, 0.49],
    waterDeep: [0.008, 0.08, 0.24],
    waterCaustic: [0.13, 0.32, 0.50],
    skyRefl: [0.24, 0.52, 0.80],
    sunSpec: [0.92, 0.98, 1.0],
    hemiSky: '#e8f4ff',
    hemiGround: '#3a2d24',
    hemiIntensity: 1.24,
    keyColor: '#fff5e4',
    keyIntensity: 1.52,
    rimColor: '#7ce8ff',
    rimIntensity: 0.58,
    lanternEmissiveIntensity: 0.72,
    lanternLightIntensity: 0.45,
  },
  {
    id: 'lotus',
    label: '🌅 暮色晚海',
    badge: '落日暖霞海湾 · 晚风灯影',
    stageBg:
      'radial-gradient(circle at 52% 16%, rgba(251, 146, 60, 0.34), transparent 46%), radial-gradient(circle at 22% 32%, rgba(225, 29, 72, 0.22), transparent 52%), linear-gradient(180deg, #271738 0%, #1d1530 48%, #0a0c1b 100%)',
    glowColor: 'rgba(251, 146, 60, 0.26)',
    waterShallow: [0.34, 0.44, 0.58],
    waterMid: [0.14, 0.20, 0.40],
    waterDeep: [0.055, 0.075, 0.22],
    waterCaustic: [0.54, 0.34, 0.24],
    skyRefl: [0.62, 0.36, 0.32],
    sunSpec: [1.0, 0.84, 0.58],
    hemiSky: '#ffd8be',
    hemiGround: '#3b2434',
    hemiIntensity: 1.18,
    keyColor: '#ffcf96',
    keyIntensity: 1.48,
    rimColor: '#fb923c',
    rimIntensity: 0.62,
    lanternEmissiveIntensity: 1.55,
    lanternLightIntensity: 1.25,
  },
  {
    id: 'ice',
    label: '🌌 极光冰海',
    badge: '极夜冰海星辉 · 碧绿极光',
    stageBg:
      'radial-gradient(circle at 30% 14%, rgba(45, 212, 191, 0.30), transparent 45%), radial-gradient(circle at 74% 22%, rgba(129, 140, 248, 0.28), transparent 48%), linear-gradient(180deg, #071b2d 0%, #081529 50%, #040914 100%)',
    glowColor: 'rgba(45, 212, 191, 0.24)',
    waterShallow: [0.10, 0.56, 0.68],
    waterMid: [0.025, 0.20, 0.44],
    waterDeep: [0.008, 0.055, 0.19],
    waterCaustic: [0.22, 0.60, 0.56],
    skyRefl: [0.22, 0.64, 0.68],
    sunSpec: [0.76, 0.98, 1.0],
    hemiSky: '#b5f5e5',
    hemiGround: '#1b2438',
    hemiIntensity: 1.20,
    keyColor: '#d8f3ff',
    keyIntensity: 1.38,
    rimColor: '#5eead4',
    rimIntensity: 0.72,
    lanternEmissiveIntensity: 1.85,
    lanternLightIntensity: 1.55,
  },
];

const IDLE_BANTER_A = [
  '咱们这艘大帆船真宽敞，Y 型合线并排摸鱼太舒服啦~',
  '嘘…中间那个共享浮漂好像轻轻点了一下！',
  '赌一条三文鱼猫条，等下双双过判定每人拿大货！',
  '你看水底有大魔鬼鱼从船底游过去呢~',
];

const IDLE_BANTER_B = [
  '盯着中间浮漂哦！一咬钩咱俩就同时稳住各自绿条！',
  '船尾小铜灯晃呀晃的，出海吹风太惬意啦~',
  '谁都不许漏鱼哦，双过咱们就能各自入桶一条！',
  '稳住稳住，双竿合一肯定满载而归~',
];

const IDLE_BANTER_SPLIT_A = [
  '海风好舒服，咱们各自甩竿等大鱼咬钩吧~',
  '谁的浮漂沉了就稳住绿条，另一只立刻帮忙拉！',
  '今天海面波光粼粼的，感觉要出大货啦~',
  '你看水底有大魔鬼鱼从船底游过去呢~',
];

const IDLE_BANTER_SPLIT_B = [
  '盯着各自浮漂哦，一咬钩我就跑过去抱腰帮拉~',
  '船尾小铜灯晃呀晃的，出海吹风太惬意啦~',
  '准备好了，随时狂按空格给你加速拉鱼~',
  '稳住稳住，今天肯定满载而归~',
];

const HEAVE_CALLOUTS = [
  { text: '🐾 抱腰拉！', color: '#f472b6' },
  { text: '💪 嘿咻！', color: '#fde047' },
  { text: '🔥 使劲拉！', color: '#fb923c' },
  { text: '⚡ 拉一把！', color: '#7dd3fc' },
  { text: '🎯 顶住！', color: '#d8f85a' },
];

function shortBreedName(breedId: string): string {
  const opt = DEMO_BREED_OPTIONS.find((o) => o.id === breedId);
  if (!opt) return '小猫';
  return opt.label.replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+\s*/, '').slice(0, 6) || '小猫';
}

function getCatInternals(engine: KuroCatEngine3D): CatEngineInternals {
  return engine as unknown as CatEngineInternals;
}

function traceRoundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5));
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/** Parametric wide big sailboat station profile (u = 0 rounded stern +2.25 -> u = 1 upturned pointed bow -2.45). */
function evalBigBoatStation(u: number): { x: number; hw: number; sheer: number; keel: number } {
  const x = BOAT_STERN_X - u * BOAT_LENGTH;
  // Spacious plump midship cockpit (u in 0.28..0.58) with gracefully rounded stern & pointed yacht bow
  const sternEnv = Math.pow(Math.sin(Math.min(1, u / 0.28) * Math.PI * 0.5), 0.52);
  const bowEnv = Math.pow(Math.max(0, (1 - u) / 0.42), 0.58);
  const plateau = u < 0.28 ? sternEnv : u > 0.58 ? bowEnv : 1.0;
  const hw = Math.min(1, plateau) * 0.94 + 0.02;

  const sheer =
    0.54 +
    Math.pow(Math.max(0, (u - 0.56) / 0.44), 1.85) * 0.34 +
    Math.pow(Math.max(0, (0.32 - u) / 0.32), 1.85) * 0.20;

  const keel =
    -0.36 +
    Math.pow(Math.max(0, (u - 0.68) / 0.32), 2.1) * 0.64 +
    Math.pow(Math.max(0, (0.24 - u) / 0.24), 2.0) * 0.36;

  return { x, hw, sheer, keel };
}

/** Builds HALF of the parametric wooden sailboat hull: side === 'back' (s in [-1, 0]) or 'front' (s in [0, +1]). */
function buildBigBoatHullHalfGeo(side: 'back' | 'front'): THREE.BufferGeometry {
  const segU = 44;
  const segVHalf = 10;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const creamTop = new THREE.Color('#ffffff');
  const creamShade = new THREE.Color('#f4f7fc');
  const navyStripe = new THREE.Color('#1e3a5f');
  const redUpper = new THREE.Color('#e03b49');
  const redKeel = new THREE.Color('#991b27');
  const tmpCol = new THREE.Color();

  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const { x, hw, sheer, keel } = evalBigBoatStation(u);

    for (let j = 0; j <= segVHalf; j++) {
      const frac = j / segVHalf; // 0..1
      const s = side === 'back' ? -1 + frac : frac; // back: -1 -> 0; front: 0 -> +1
      const absS = Math.abs(s);
      const z = Math.sign(s) * Math.pow(absS, 0.68) * hw;
      const y = keel + (sheer - keel) * Math.pow(absS, 1.38);
      positions.push(x, y, z);

      const heightFrac = clamp((y - keel) / Math.max(0.05, sheer - keel), 0, 1);
      if (heightFrac > 0.56) {
        tmpCol.copy(creamShade).lerp(creamTop, clamp((heightFrac - 0.56) / 0.44, 0, 1));
      } else if (heightFrac > 0.47) {
        tmpCol.copy(navyStripe);
      } else {
        tmpCol.copy(redKeel).lerp(redUpper, clamp(heightFrac / 0.47, 0, 1));
      }
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  const stride = segVHalf + 1;
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segVHalf; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a plump 4-section Red-and-White 3D Lifebuoy with cream grab rope matching KuroCat's maritime aesthetic. */
function buildLifebuoy3D(): THREE.Group {
  const buoyGroup = new THREE.Group();
  const buoyRedMat = new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.40 });
  const buoyWhiteMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#ffffff',
    emissiveIntensity: 0.20,
    roughness: 0.34,
  });
  const ropeMat = new THREE.MeshStandardMaterial({ color: '#f3e5c3', roughness: 0.85 });
  const buoyR = 0.175;
  const buoyTube = 0.052;
  for (let q = 0; q < 4; q++) {
    const arcGeo = new THREE.TorusGeometry(buoyR, buoyTube, 10, 14, Math.PI * 0.5 + 0.03);
    const seg = new THREE.Mesh(arcGeo, q % 2 === 0 ? buoyRedMat : buoyWhiteMat);
    seg.rotation.z = q * Math.PI * 0.5 + Math.PI * 0.25;
    buoyGroup.add(seg);
  }
  const grabRope = new THREE.Mesh(new THREE.TorusGeometry(buoyR + 0.044, 0.011, 6, 24), ropeMat);
  buoyGroup.add(grabRope);
  return buoyGroup;
}

/** Attaches a genuine KuroCat 3D fishing straw hat + dedicated warm studio lighting rig to a cat engine. */
function attachStrawHatToCat(
  engine: KuroCatEngine3D,
  variant: 'captain' | 'mate',
): AttachedCatHatRig {
  const intern = getCatInternals(engine);

  // KuroCatEngine3D FurShader ignores Three lights, so Standard straw hat needs a lightweight studio rig
  const lightRig = new THREE.Group();
  const hemi = new THREE.HemisphereLight('#eef6ff', '#4b3828', 1.35);
  const key = new THREE.DirectionalLight('#fff5e4', 1.45);
  key.position.set(2.8, 5.8, 4.4);
  const rim = new THREE.DirectionalLight('#7ce8ff', 0.45);
  rim.position.set(-3.0, 2.4, -2.0);
  lightRig.add(hemi, key, rim);
  intern.scene.add(lightRig);

  const hatGroup = new THREE.Group();
  const straw = new THREE.MeshStandardMaterial({
    color: variant === 'captain' ? '#e8c46a' : '#ecd07d',
    roughness: 0.82,
    metalness: 0.02,
  });
  const ribbon = new THREE.MeshStandardMaterial({
    color: variant === 'captain' ? '#d94848' : '#1e3a5f',
    roughness: 0.48,
  });

  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.50, 0.032, 26), straw);
  brim.scale.set(1.0, 1.0, 0.92);

  const crown = new THREE.Mesh(
    new THREE.SphereGeometry(0.27, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    straw,
  );
  crown.position.y = 0.008;
  crown.scale.set(1.0, 0.82, 0.92);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.264, 0.276, 0.056, 22), ribbon);
  band.position.y = 0.045;
  band.scale.set(1.0, 1.0, 0.92);
  hatGroup.add(brim, crown, band);

  // Subtle gold maritime piping accent on Mate's navy-ribbon straw hat
  if (variant === 'mate') {
    const piping = new THREE.Mesh(
      new THREE.TorusGeometry(0.268, 0.009, 6, 24),
      new THREE.MeshStandardMaterial({ color: '#fbbf24', roughness: 0.34, metalness: 0.65 }),
    );
    piping.rotation.x = Math.PI / 2;
    piping.scale.set(1.0, 0.92, 1.0);
    piping.position.y = 0.072;
    hatGroup.add(piping);
  }

  hatGroup.position.set(0.0, 0.39, -0.01);
  hatGroup.rotation.set(-0.08, 0, variant === 'captain' ? -0.05 : 0.05);
  intern.headMount.add(hatGroup);

  return { hatGroup, lightRig };
}

function detachStrawHatFromCat(engine: KuroCatEngine3D, rig: AttachedCatHatRig): void {
  const intern = getCatInternals(engine);
  intern.headMount.remove(rig.hatGroup);
  intern.scene.remove(rig.lightRig);
  disposeThreeTreeDeep(rig.hatGroup);
}

/** Real 3D TaperTube3D Fishing Rod + Cork Grip + Spinning Brass Reel + Dynamic Line + Red-White Bobber. */
class FishingRod3DRig {
  public readonly root = new THREE.Group();
  public readonly bobberGroup = new THREE.Group();

  private readonly rodTube: TaperTube3D;
  private readonly rodMat: THREE.MeshStandardMaterial;
  private readonly corkHandle: THREE.Mesh;
  private readonly reelGroup = new THREE.Group();
  private readonly reelCrankPivot = new THREE.Group();
  private readonly crankKnob: THREE.Mesh;
  private readonly rodTipGlow: THREE.Mesh;
  private readonly rodTipMat: THREE.MeshBasicMaterial;
  private readonly lineMesh: THREE.Line;
  private readonly lineGeo: THREE.BufferGeometry;
  private readonly lineMat: THREE.LineBasicMaterial;
  private readonly linePts = new Float32Array(24 * 3);
  private readonly defaultTipColor: string;
  private readonly sideSign: -1 | 1;

  private readonly vDir = new THREE.Vector3();
  private readonly vTip = new THREE.Vector3();
  private readonly vCtrl = new THREE.Vector3();
  private readonly vButt = new THREE.Vector3();
  private readonly vActiveTip = new THREE.Vector3();
  private readonly vActiveCtrl = new THREE.Vector3();
  private readonly vActiveButt = new THREE.Vector3();
  private readonly vHolderButt = new THREE.Vector3();
  private readonly vHolderTip = new THREE.Vector3();
  private readonly vHolderCtrl = new THREE.Vector3();
  private readonly vHolderDir = new THREE.Vector3(0.46, 0, 0.28).normalize();
  private readonly vUp = new THREE.Vector3(0, 1, 0);
  private readonly vTangent = new THREE.Vector3();
  private readonly vReelOffset = new THREE.Vector3();
  private readonly vEndPos = new THREE.Vector3();

  constructor(sideSign: -1 | 1, rodColor: string, tipColor: string) {
    this.sideSign = sideSign;
    this.defaultTipColor = tipColor;
    this.vHolderDir.set(sideSign * 0.46, 0, 0.28).normalize();

    this.rodMat = new THREE.MeshStandardMaterial({
      color: rodColor,
      roughness: 0.36,
      metalness: 0.26,
    });
    this.rodTube = new TaperTube3D(24, 8, this.rodMat, 14);
    this.root.add(this.rodTube.mesh);

    const corkMat = new THREE.MeshStandardMaterial({ color: '#785032', roughness: 0.85 });
    this.corkHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.038, 0.30, 10), corkMat);
    this.root.add(this.corkHandle);

    // Full KuroCat 3D Spinning Reel Drum + Gear Spokes + Side Crank Handle
    const metalLight = new THREE.MeshStandardMaterial({
      color: '#f1f5f9',
      roughness: 0.22,
      metalness: 0.72,
    });
    const metalDark = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.34,
      metalness: 0.64,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: '#fbbf24',
      emissive: '#92400e',
      emissiveIntensity: 0.18,
      roughness: 0.26,
      metalness: 0.72,
    });
    const lineSpoolMat = new THREE.MeshStandardMaterial({
      color: '#7dd3fc',
      roughness: 0.4,
      metalness: 0.12,
    });
    const knobMat = new THREE.MeshStandardMaterial({
      color: sideSign < 0 ? '#fb7185' : '#38bdf8',
      emissive: sideSign < 0 ? '#881337' : '#0c4a6e',
      emissiveIntensity: 0.22,
      roughness: 0.28,
      metalness: 0.15,
    });

    const rodClamp = new THREE.Mesh(new THREE.SphereGeometry(0.034, 10, 8), goldMat);
    rodClamp.position.set(-0.135, -0.024, 0);
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.03, 0.032), metalDark);
    bracket.position.set(-0.075, -0.014, 0);
    bracket.rotation.z = 0.12;

    const spoolHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.095, 0.095, 0.064, 20),
      metalDark,
    );
    spoolHousing.rotation.z = Math.PI / 2;
    const woundLine = new THREE.Mesh(
      new THREE.CylinderGeometry(0.076, 0.076, 0.05, 18),
      lineSpoolMat,
    );
    woundLine.rotation.z = Math.PI / 2;
    const flangeGeo = new THREE.CylinderGeometry(0.10, 0.10, 0.012, 20);
    const leftFlange = new THREE.Mesh(flangeGeo, metalLight);
    leftFlange.rotation.z = Math.PI / 2;
    leftFlange.position.x = -0.032;
    const rightFlange = new THREE.Mesh(flangeGeo, goldMat);
    rightFlange.rotation.z = Math.PI / 2;
    rightFlange.position.x = 0.032;
    const outerGoldRim = new THREE.Mesh(new THREE.TorusGeometry(0.098, 0.012, 8, 24), goldMat);
    outerGoldRim.rotation.y = Math.PI / 2;
    outerGoldRim.position.x = 0.038;

    const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.024, 14), metalLight);
    hubCap.rotation.z = Math.PI / 2;
    hubCap.position.x = 0.044;
    const spokeGeo = new THREE.BoxGeometry(0.009, 0.175, 0.014);
    for (let i = 0; i < 3; i++) {
      const sp = new THREE.Mesh(spokeGeo, metalLight);
      sp.position.x = 0.042;
      sp.rotation.x = (i * Math.PI) / 3;
      this.reelCrankPivot.add(sp);
    }
    const crankArm = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.12, 0.02), metalLight);
    crankArm.position.set(0.062, 0.058, 0);
    this.crankKnob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), knobMat);
    this.crankKnob.scale.set(1.24, 0.94, 0.94);
    this.crankKnob.position.set(0.092, 0.112, 0);
    this.reelCrankPivot.add(hubCap, crankArm, this.crankKnob);

    this.reelGroup.add(
      rodClamp,
      bracket,
      spoolHousing,
      woundLine,
      leftFlange,
      rightFlange,
      outerGoldRim,
      this.reelCrankPivot,
    );
    this.reelGroup.scale.setScalar(0.88);
    this.root.add(this.reelGroup);

    this.rodTipMat = new THREE.MeshBasicMaterial({ color: tipColor });
    this.rodTipGlow = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 8), this.rodTipMat);
    this.root.add(this.rodTipGlow);

    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(this.linePts, 3));
    this.lineMat = new THREE.LineBasicMaterial({
      color: '#e2f1ff',
      transparent: true,
      opacity: 0.85,
    });
    this.lineMesh = new THREE.Line(this.lineGeo, this.lineMat);
    this.lineMesh.frustumCulled = false;
    this.root.add(this.lineMesh);

    // 3D Red-and-White Bobber with glowing yellow stem
    const topHalf = new THREE.Mesh(
      new THREE.SphereGeometry(0.072, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.28 }),
    );
    const botHalf = new THREE.Mesh(
      new THREE.SphereGeometry(0.072, 14, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.32 }),
    );
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 0.13, 8),
      new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#ca8a04',
        emissiveIntensity: 0.42,
      }),
    );
    stem.position.y = 0.09;
    this.bobberGroup.add(topHalf, botHalf, stem);
    this.root.add(this.bobberGroup);
  }

  public update(opts: {
    gripBase: THREE.Vector3;
    bobberPos: THREE.Vector3;
    rodBend: number;
    tensionShake: number;
    reeling: boolean;
    lineInWater: boolean;
    restingInHolder: boolean;
    holderBaseWorld?: THREE.Vector3;
    parkBlend?: number;
    strugglePhase: number;
    waterPhase: number;
    reelSpinPhase: number;
    lineColor?: string;
    tipGlowColor?: string;
    hideOwnLineAndBobber?: boolean;
  }): void {
    const dir = this.vDir;
    const tip = this.vTip;
    const ctrl = this.vCtrl;
    const butt = this.vButt;

    const parkT = clamp(opts.parkBlend ?? (opts.restingInHolder ? 1 : 0), 0, 1);

    // 1. Active held pose
    dir.subVectors(opts.bobberPos, opts.gripBase);
    dir.y = 0;
    if (dir.lengthSq() < 1e-4) dir.set(this.sideSign * 0.25, 0, 1);
    dir.normalize();

    const rodLen = 1.44;
    const elev = 0.55 - Math.max(0, opts.rodBend) * 0.28;
    const activeTip = this.vActiveTip
      .copy(opts.gripBase)
      .addScaledVector(dir, Math.cos(elev) * rodLen);
    activeTip.y += Math.sin(elev) * rodLen;

    const bendDown = Math.max(0, opts.rodBend) * 0.82;
    const bendBack = Math.min(0, opts.rodBend) * 0.42;
    activeTip.y -= bendDown;
    activeTip.addScaledVector(dir, bendBack);
    if (opts.reeling || opts.tensionShake > 0.05) {
      const vib = 0.45 + opts.tensionShake * 0.75;
      activeTip.x += Math.sin(opts.strugglePhase * 1.1) * 0.016 * vib;
      activeTip.y += Math.cos(opts.strugglePhase * 1.3) * 0.014 * vib;
    }

    const activeCtrl = this.vActiveCtrl.copy(opts.gripBase).lerp(activeTip, 0.54);
    activeCtrl.y += 0.28 + Math.max(0, opts.rodBend) * 0.28;
    const activeButt = this.vActiveButt.copy(opts.gripBase).addScaledVector(dir, -0.22);
    activeButt.y -= 0.14;

    if (parkT > 0.001 && opts.holderBaseWorld) {
      // 2. Parked upright inside the stern brass rod-holder socket!
      const hButt = this.vHolderButt.copy(opts.holderBaseWorld);
      const hLen = 1.48;
      const hElev = 1.08;
      const hTip = this.vHolderTip
        .copy(hButt)
        .addScaledVector(this.vHolderDir, Math.cos(hElev) * hLen);
      hTip.y += Math.sin(hElev) * hLen;
      const hCtrl = this.vHolderCtrl.copy(hButt).lerp(hTip, 0.48);
      hCtrl.y += 0.14;

      butt.lerpVectors(activeButt, hButt, parkT);
      ctrl.lerpVectors(activeCtrl, hCtrl, parkT);
      tip.lerpVectors(activeTip, hTip, parkT);
    } else {
      butt.copy(activeButt);
      ctrl.copy(activeCtrl);
      tip.copy(activeTip);
    }

    this.rodTube.update(
      (u, out) => {
        const m = 1 - u;
        out.set(
          m * m * butt.x + 2 * m * u * ctrl.x + u * u * tip.x,
          m * m * butt.y + 2 * m * u * ctrl.y + u * u * tip.y,
          m * m * butt.z + 2 * m * u * ctrl.z + u * u * tip.z,
        );
      },
      (u) => mix(0.030, 0.009, smoothstep(0, 1, u)),
    );

    this.vTangent.subVectors(ctrl, butt).normalize();
    this.corkHandle.position.copy(butt).addScaledVector(this.vTangent, 0.18);
    this.corkHandle.quaternion.setFromUnitVectors(this.vUp, this.vTangent);

    // Mirror reel cleanly onto outer-front side of each rod (Left-Front for Cat A, Right-Front for Cat B!)
    const reelYaw =
      parkT > 0.5
        ? this.sideSign * -0.45
        : this.sideSign < 0
          ? Math.atan2(dir.x, dir.z) - Math.PI + 0.62
          : Math.atan2(dir.x, dir.z) - 0.62;
    const axisX = Math.cos(reelYaw);
    const axisZ = -Math.sin(reelYaw);
    this.vReelOffset.set(axisX * 0.14, 0.028, axisZ * 0.14);
    this.reelGroup.position
      .copy(butt)
      .addScaledVector(this.vTangent, 0.36)
      .add(this.vReelOffset);
    this.reelGroup.rotation.y = reelYaw;
    this.reelCrankPivot.rotation.x = this.sideSign < 0 ? -opts.reelSpinPhase : opts.reelSpinPhase;

    this.rodTipGlow.position.copy(tip);
    this.rodTipMat.color.set(opts.tipGlowColor ?? this.defaultTipColor);

    if (opts.hideOwnLineAndBobber) {
      this.lineMesh.visible = false;
      this.bobberGroup.visible = false;
      return;
    }
    this.lineMesh.visible = true;
    this.bobberGroup.visible = true;

    const useWaterLine = opts.lineInWater && parkT < 0.45;
    if (useWaterLine) {
      this.vEndPos.copy(opts.bobberPos);
      this.bobberGroup.position.copy(opts.bobberPos);
      this.bobberGroup.scale.setScalar(1.0);
    } else {
      const hangLen = 0.46;
      const sway = Math.sin(opts.waterPhase * 1.4) * 0.032;
      this.vEndPos.set(tip.x + sway, tip.y - hangLen, tip.z);
      this.bobberGroup.position.copy(this.vEndPos);
      this.bobberGroup.scale.setScalar(0.84);
    }

    this.lineMat.color.set(
      opts.lineColor ?? (opts.reeling ? '#d4f044' : '#e2f1ff'),
    );

    const sag = opts.reeling
      ? Math.sin(opts.strugglePhase * 2.4) * 0.02 * (1 - opts.tensionShake * 0.7)
      : useWaterLine
        ? 0.22
        : 0.02;

    for (let i = 0; i < 24; i++) {
      const u = i / 23;
      const lx =
        mix(tip.x, this.vEndPos.x, u) +
        (opts.tensionShake > 0.25
          ? Math.sin(opts.strugglePhase * 4.0 + u * 10) * 0.016 * opts.tensionShake
          : 0);
      const ly = mix(tip.y, this.vEndPos.y, u) - Math.sin(u * Math.PI) * sag;
      const lz = mix(tip.z, this.vEndPos.z, u);
      this.linePts[i * 3] = lx;
      this.linePts[i * 3 + 1] = ly;
      this.linePts[i * 3 + 2] = lz;
    }
    (this.lineGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  public getTipWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.vTip);
  }

  public getHandleGripWorld(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.corkHandle.getWorldPosition(out);
  }

  public getCrankKnobWorld(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.crankKnob.getWorldPosition(out);
  }

  public dispose(): void {
    disposeThreeTreeDeep(this.root);
  }
}

/**
 * Iconic 3D Shared Y-Rig:
 * Left rod tip ─┐
 *               ● (3D Golden Swivel Knot) ──► Single shared vertical line ──► ONE Center Bobber!
 * Right rod tip ┘
 */
class SharedYRopeRig3D {
  public readonly root = new THREE.Group();
  private readonly leftPts = new Float32Array(16 * 3);
  private readonly rightPts = new Float32Array(16 * 3);
  private readonly trunkPts = new Float32Array(16 * 3);
  private readonly leftGeo: THREE.BufferGeometry;
  private readonly rightGeo: THREE.BufferGeometry;
  private readonly trunkGeo: THREE.BufferGeometry;
  private readonly leftMat: THREE.LineBasicMaterial;
  private readonly rightMat: THREE.LineBasicMaterial;
  private readonly trunkMat: THREE.LineBasicMaterial;
  private readonly leftLine: THREE.Line;
  private readonly rightLine: THREE.Line;
  private readonly trunkLine: THREE.Line;
  private readonly knotGroup = new THREE.Group();
  private readonly knotCoreMat: THREE.MeshStandardMaterial;
  private readonly bobberGroup = new THREE.Group();

  constructor() {
    this.leftGeo = new THREE.BufferGeometry();
    this.leftGeo.setAttribute('position', new THREE.BufferAttribute(this.leftPts, 3));
    this.leftMat = new THREE.LineBasicMaterial({ color: '#e2f1ff', transparent: true, opacity: 0.92 });
    this.leftLine = new THREE.Line(this.leftGeo, this.leftMat);
    this.leftLine.frustumCulled = false;

    this.rightGeo = new THREE.BufferGeometry();
    this.rightGeo.setAttribute('position', new THREE.BufferAttribute(this.rightPts, 3));
    this.rightMat = new THREE.LineBasicMaterial({ color: '#e2f1ff', transparent: true, opacity: 0.92 });
    this.rightLine = new THREE.Line(this.rightGeo, this.rightMat);
    this.rightLine.frustumCulled = false;

    this.trunkGeo = new THREE.BufferGeometry();
    this.trunkGeo.setAttribute('position', new THREE.BufferAttribute(this.trunkPts, 3));
    this.trunkMat = new THREE.LineBasicMaterial({ color: '#f0f9ff', transparent: true, opacity: 0.95 });
    this.trunkLine = new THREE.Line(this.trunkGeo, this.trunkMat);
    this.trunkLine.frustumCulled = false;

    // 3D Golden Swivel Ring + Glowing Center Knot
    const swivelRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.052, 0.013, 10, 22),
      new THREE.MeshStandardMaterial({
        color: '#fbbf24',
        emissive: '#b45309',
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.78,
      }),
    );
    this.knotCoreMat = new THREE.MeshStandardMaterial({
      color: '#fef08a',
      emissive: '#eab308',
      emissiveIntensity: 0.75,
      roughness: 0.2,
    });
    const swivelCore = new THREE.Mesh(new THREE.SphereGeometry(0.030, 12, 10), this.knotCoreMat);
    this.knotGroup.add(swivelRing, swivelCore);

    // ONE Shared 3D Red-and-White Bobber at bottom of merged trunk!
    const topHalf = new THREE.Mesh(
      new THREE.SphereGeometry(0.086, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.25 }),
    );
    const botHalf = new THREE.Mesh(
      new THREE.SphereGeometry(0.086, 16, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.30 }),
    );
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, 0.16, 8),
      new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#ca8a04',
        emissiveIntensity: 0.52,
      }),
    );
    stem.position.y = 0.105;
    this.bobberGroup.add(topHalf, botHalf, stem);

    this.leftLine.visible = false;
    this.rightLine.visible = false;
    this.trunkLine.visible = false;
    this.root.add(this.leftLine, this.rightLine, this.trunkLine, this.knotGroup, this.bobberGroup);
  }

  public update(opts: {
    tipA: THREE.Vector3;
    tipB: THREE.Vector3;
    knotPos: THREE.Vector3;
    bobberPos: THREE.Vector3;
    visible: boolean;
    showBobber: boolean;
    leftColor: string;
    rightColor: string;
    trunkColor: string;
    knotGlowColor: string;
    tautLeft: boolean;
    tautRight: boolean;
    tautTrunk: boolean;
    strugglePhase: number;
  }): void {
    this.root.visible = opts.visible;
    if (!opts.visible) return;

    this.leftMat.color.set(opts.leftColor);
    this.rightMat.color.set(opts.rightColor);
    this.trunkMat.color.set(opts.trunkColor);
    this.knotCoreMat.emissive.set(opts.knotGlowColor);
    this.knotGroup.position.copy(opts.knotPos);
    this.knotGroup.rotation.y = opts.strugglePhase * 0.28;
    this.bobberGroup.visible = opts.showBobber;
    this.bobberGroup.position.copy(opts.bobberPos);

    const fillSeg = (
      arr: Float32Array,
      geo: THREE.BufferGeometry,
      a: THREE.Vector3,
      b: THREE.Vector3,
      sag: number,
      vib: number,
    ) => {
      for (let i = 0; i < 16; i++) {
        const u = i / 15;
        const jx = vib > 0 ? Math.sin(opts.strugglePhase * 3.8 + u * 8) * vib : 0;
        arr[i * 3] = mix(a.x, b.x, u) + jx;
        arr[i * 3 + 1] = mix(a.y, b.y, u) - Math.sin(u * Math.PI) * sag;
        arr[i * 3 + 2] = mix(a.z, b.z, u);
      }
      (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    };

    fillSeg(this.leftPts, this.leftGeo, opts.tipA, opts.knotPos, opts.tautLeft ? 0.015 : 0.08, opts.tautLeft ? 0.010 : 0);
    fillSeg(this.rightPts, this.rightGeo, opts.tipB, opts.knotPos, opts.tautRight ? 0.015 : 0.08, opts.tautRight ? 0.010 : 0);
    fillSeg(this.trunkPts, this.trunkGeo, opts.knotPos, opts.bobberPos, opts.tautTrunk ? 0.01 : 0.03, opts.tautTrunk ? 0.014 : 0);
  }

  public dispose(): void {
    disposeThreeTreeDeep(this.root);
  }
}

/** Procedural Web Audio fishing SFX (cast whoosh, water splash, bite alarm, ratchet reel clicks, celebration chime). */
class BigBoatFishingAudio {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
  }

  private ensureCtx(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) return this.noiseBuf;
    const len = Math.floor(ctx.sampleRate * 0.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = Math.random() * 2 - 1;
    }
    this.noiseBuf = buf;
    return buf;
  }

  public unlock(): void {
    this.ensureCtx();
  }

  public playCast(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520, now);
    bp.frequency.exponentialRampToValueAtTime(1650, now + 0.14);
    bp.Q.value = 2.0;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.2);
  }

  public playSplash(big = false): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Low water plop
    const osc = ctx.createOscillator();
    const oGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(big ? 190 : 280, now);
    osc.frequency.exponentialRampToValueAtTime(big ? 78 : 135, now + (big ? 0.18 : 0.11));
    oGain.gain.setValueAtTime(big ? 0.14 : 0.08, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + (big ? 0.22 : 0.13));
    osc.connect(oGain);
    oGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (big ? 0.24 : 0.15));

    // Spray hiss
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(big ? 1100 : 1450, now);
    filter.Q.value = 0.9;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(big ? 0.12 : 0.06, now + 0.02);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + (big ? 0.34 : 0.18));
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    src.start(now);
    src.stop(now + (big ? 0.36 : 0.2));
  }

  public playBiteAlert(isGiant: boolean): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = isGiant ? [440, 587.3, 880, 1174.6] : [587.3, 880];
    notes.forEach((freq, idx) => {
      const t0 = now + idx * (isGiant ? 0.065 : 0.075);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isGiant ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(isGiant ? 0.085 : 0.07, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + (isGiant ? 0.16 : 0.13));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.18);
    });
  }

  public playHop(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(250, now);
    osc.frequency.exponentialRampToValueAtTime(540, now + 0.1);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playRatchetHeave(progress01: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Punchy ascending heave thump
    const base = 195 + progress01 * 210;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.48, now + 0.09);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.115, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);

    // 3 rapid mechanical reel ratchet clicks
    for (let i = 0; i < 3; i++) {
      const t0 = now + i * 0.026;
      const tick = ctx.createOscillator();
      const tGain = ctx.createGain();
      tick.type = 'square';
      tick.frequency.setValueAtTime(1150 + progress01 * 650 + i * 110, t0);
      tGain.gain.setValueAtTime(0.032, t0);
      tGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.018);
      tick.connect(tGain);
      tGain.connect(ctx.destination);
      tick.start(t0);
      tick.stop(t0 + 0.02);
    }
  }

  public playTensionCreak(intensity01: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    const freq = 520 + clamp(intensity01, 0, 1) * 620;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.18, now + 0.045);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.032 + intensity01 * 0.03, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playDirectionShift(isFeint: boolean): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isFeint ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(isFeint ? 680 : 240, now);
    osc.frequency.exponentialRampToValueAtTime(isFeint ? 310 : 140, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isFeint ? 0.095 : 0.075, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
    if (isFeint) {
      const ping = ctx.createOscillator();
      const pGain = ctx.createGain();
      ping.type = 'square';
      ping.frequency.setValueAtTime(1040, now + 0.05);
      pGain.gain.setValueAtTime(0.045, now + 0.05);
      pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      ping.connect(pGain);
      pGain.connect(ctx.destination);
      ping.start(now + 0.05);
      ping.stop(now + 0.15);
    }
  }

  public playPerfectSync(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [783.99, 1046.5].forEach((freq, idx) => {
      const t0 = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.085, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.19);
    });
  }

  public playSyncChime(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [659.25, 987.77, 1318.5].forEach((freq, idx) => {
      const t0 = now + idx * 0.042;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.06, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.24);
    });
  }

  public playLendPulse(receiving: boolean): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const startF = receiving ? 523.25 : 440;
    const endF = receiving ? 880 : 659.25;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(endF, now + 0.11);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.068, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playStunReady(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [659.25, 880, 1174.66, 1567.98].forEach((freq, idx) => {
      const t0 = now + idx * 0.05;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.095, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.30);
    });
  }

  public playLineSnap(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Whip crack burst
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1400, now);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.22, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    src.connect(hp);
    hp.connect(nGain);
    nGain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.12);
    // Sad twang drop
    const osc = ctx.createOscillator();
    const oGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(115, now + 0.32);
    oGain.gain.setValueAtTime(0.11, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    osc.connect(oGain);
    oGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  public playFishEscape(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playSplash(true);
    [440, 349.23, 261.63].forEach((freq, idx) => {
      const t0 = now + idx * 0.09;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.075, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.19);
    });
  }

  public playCatchFanfare(isLegendary: boolean): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const chord = isLegendary
      ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
      : [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, idx) => {
      const t0 = now + idx * (isLegendary ? 0.075 : 0.06);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isLegendary ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(isLegendary ? 0.11 : 0.08, t0 + 0.016);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + (isLegendary ? 0.44 : 0.26));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.48);
    });
  }

  public dispose(): void {
    this.noiseBuf = null;
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        // ignore close failure
      }
      this.ctx = null;
    }
  }
}

const SCOPED_CSS = `
.df-shell {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 316px;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: #060b14;
  color: #f1f5f9;
  font-family: 'Microsoft YaHei UI', 'PingFang SC', system-ui, -apple-system, sans-serif;
  user-select: none;
}

@media (max-width: 960px) {
  .df-shell {
    grid-template-columns: minmax(0, 1fr) 280px;
  }
}

.df-stage-wrap {
  display: flex;
  flex-direction: column;
  padding: 10px 12px 12px;
  gap: 8px;
  min-width: 0;
  min-height: 0;
}

.df-topbar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.df-top-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.df-top-title {
  font-size: 13px;
  font-weight: 800;
  color: #fef3c7;
  letter-spacing: 0.2px;
}

.df-phase-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.45);
  color: #7dd3fc;
  transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease;
}

.df-phase-badge.is-pull {
  background: rgba(251, 146, 60, 0.24);
  border-color: rgba(253, 186, 116, 0.78);
  color: #fed7aa;
  animation: df-pulse-soft 0.62s ease-in-out infinite alternate;
}

.df-phase-badge.is-victory {
  background: rgba(250, 204, 21, 0.24);
  border-color: rgba(253, 224, 71, 0.78);
  color: #fef08a;
}

.df-top-hint {
  font-size: 11px;
  color: #94a3b8;
  font-weight: 600;
}

.df-stage {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
  border-radius: 18px;
  border: 1px solid rgba(148, 163, 184, 0.18);
  background:
    radial-gradient(circle at 26% 18%, rgba(56, 189, 248, 0.36), transparent 50%),
    radial-gradient(circle at 76% 20%, rgba(14, 165, 233, 0.24), transparent 50%),
    linear-gradient(180deg, #0b2442 0%, #0a1b34 46%, #051120 100%);
  overflow: hidden;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 18px 44px rgba(0, 0, 0, 0.56);
  transition: background 0.48s ease;
}

.df-stage::before {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  background-image:
    radial-gradient(rgba(226, 232, 240, 0.14) 1px, transparent 1px),
    radial-gradient(rgba(148, 163, 184, 0.08) 1px, transparent 1px);
  background-size: 64px 64px, 28px 28px;
  background-position: 0 0, 14px 18px;
  opacity: 0.42;
  pointer-events: none;
  z-index: 1;
}

.df-stage.is-pulling {
  cursor: pointer;
}

.df-stage-glow {
  position: absolute;
  left: 50%;
  top: 56%;
  width: 82%;
  height: 60%;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: radial-gradient(circle, rgba(56, 189, 248, 0.20), transparent 68%);
  filter: blur(26px);
  pointer-events: none;
  z-index: 2;
  transition: background 0.45s ease;
}

/* ── 3-Layer 3D Depth Sandwich inside the unified Big Sailboat Stage ── */
.df-3d-back-canvas {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
  z-index: 4;
}

.df-cat-layer {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;
  will-change: transform;
}

/* Cat B renders above Cat A so Cat A's rightward tail tucks cleanly behind Cat B instead of over B's name tag! */
.df-cat-layer.is-cat-a {
  z-index: 10;
}

.df-cat-layer.is-cat-b {
  z-index: 12;
}

.df-cat-canvas {
  width: 100%;
  height: 100%;
  display: block;
}

.df-3d-front-canvas {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
  z-index: 16;
}

.df-vfx-canvas {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
  z-index: 24;
}

.df-boat-chip {
  position: absolute;
  left: 14px;
  bottom: 12px;
  z-index: 22;
  max-width: calc(100% - 10px);
  box-sizing: border-box;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.2px;
  background: rgba(8, 15, 28, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.28);
  color: #e2e8f0;
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  pointer-events: none;
  white-space: nowrap;
  transition: opacity 0.2s ease;
}

.df-boat-chip.is-hidden {
  opacity: 0;
}

.df-bubble {
  position: absolute;
  left: 50%;
  top: 120px;
  transform: translate(-50%, -100%);
  max-width: 222px;
  width: max-content;
  padding: 6px 12px;
  border-radius: 13px;
  font-size: 11.5px;
  font-weight: 800;
  line-height: 1.35;
  text-align: center;
  background: rgba(12, 20, 36, 0.90);
  border: 1px solid rgba(148, 163, 184, 0.44);
  color: #f8fafc;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.46);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  pointer-events: none;
  z-index: 28;
  opacity: 1;
  transition: opacity 0.18s ease;
}

.df-bubble::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -5px;
  width: 9px;
  height: 9px;
  transform: translateX(-50%) rotate(45deg);
  background: inherit;
  border-right: 1px solid rgba(148, 163, 184, 0.44);
  border-bottom: 1px solid rgba(148, 163, 184, 0.44);
}

.df-bubble.hidden {
  opacity: 0;
}

.df-bubble.panic {
  background: linear-gradient(135deg, rgba(220, 38, 38, 0.94), rgba(234, 88, 12, 0.94));
  border-color: rgba(254, 215, 170, 0.85);
  color: #ffffff;
}

.df-bubble.heave {
  background: linear-gradient(135deg, rgba(180, 83, 9, 0.94), rgba(217, 119, 6, 0.94));
  border-color: rgba(253, 224, 71, 0.85);
  color: #fefce8;
}

.df-bubble.victory {
  background: linear-gradient(135deg, rgba(22, 101, 52, 0.94), rgba(15, 118, 110, 0.94));
  border-color: rgba(216, 248, 90, 0.85);
  color: #ecfccb;
}

.df-alert-banner {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  padding: 6px 18px;
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(220, 38, 38, 0.94), rgba(245, 158, 11, 0.92));
  border: 1.5px solid #fef08a;
  color: #ffffff;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.4px;
  box-shadow: 0 0 26px rgba(239, 68, 68, 0.65), 0 8px 20px rgba(0, 0, 0, 0.45);
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.18s ease;
  white-space: nowrap;
}

.df-alert-banner.visible {
  opacity: 1;
  animation: df-alert-shake 0.24s ease-in-out infinite alternate;
}

.df-pull-hud {
  position: absolute;
  left: 50%;
  bottom: 10px;
  transform: translate(-50%, 14px);
  width: min(620px, calc(100% - 20px));
  z-index: 32;
  padding: 9px 11px 10px;
  border-radius: 16px;
  background: rgba(9, 15, 28, 0.92);
  border: 1.5px solid rgba(251, 191, 36, 0.58);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.62), 0 0 22px rgba(56, 189, 248, 0.16);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.18s ease, transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
}

.df-pull-hud.visible {
  opacity: 1;
  pointer-events: auto;
  transform: translate(-50%, 0);
}

.df-pull-hud.is-danger {
  border-color: rgba(255, 59, 92, 0.92);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.65), 0 0 28px rgba(255, 46, 76, 0.42);
}

.df-pull-hud.is-finish {
  border-color: rgba(250, 204, 21, 0.96);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.65), 0 0 32px rgba(250, 204, 21, 0.52);
}

.df-fight-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(156px, 1.08fr) minmax(0, 1fr);
  gap: 8px;
  align-items: stretch;
}

.df-cat-pod {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px 7px;
  border-radius: 11px;
  background: rgba(15, 23, 42, 0.82);
  border: 1px solid rgba(255, 255, 255, 0.11);
  transition: border-color 0.12s ease, background 0.12s ease, box-shadow 0.12s ease;
}

.df-cat-pod.state-pull {
  border-color: rgba(163, 230, 53, 0.85);
  background: rgba(34, 62, 26, 0.48);
  box-shadow: 0 0 16px rgba(163, 230, 53, 0.22);
}

.df-cat-pod.state-release {
  border-color: rgba(255, 59, 92, 0.92);
  background: rgba(92, 18, 30, 0.58);
  box-shadow: 0 0 18px rgba(255, 46, 76, 0.36);
}

.df-cat-pod.state-finish {
  border-color: rgba(250, 204, 21, 0.95);
  background: rgba(92, 68, 12, 0.58);
  box-shadow: 0 0 18px rgba(250, 204, 21, 0.38);
}

.df-cat-pod.state-exhausted {
  border-color: rgba(148, 163, 184, 0.55);
  opacity: 0.78;
}

.df-pod-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 800;
  color: #e2e8f0;
}

.df-pod-cue {
  font-size: 10px;
  font-weight: 900;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  color: #cbd5e1;
  white-space: nowrap;
}

.df-cat-pod.state-pull .df-pod-cue {
  background: rgba(163, 230, 53, 0.24);
  color: #d9f99d;
}

.df-cat-pod.state-release .df-pod-cue {
  background: rgba(255, 46, 76, 0.3);
  color: #fecdd3;
}

.df-cat-pod.state-finish .df-pod-cue {
  background: rgba(250, 204, 21, 0.28);
  color: #fef08a;
}

.df-pod-bars {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.df-mini-meter {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 9.5px;
  font-weight: 800;
  color: #94a3b8;
}

.df-mini-track {
  flex: 1 1 auto;
  height: 6px;
  border-radius: 999px;
  background: rgba(30, 41, 59, 0.95);
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.df-mini-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  transition: width 0.05s linear, background-color 0.1s ease;
}

.df-mini-fill.is-stamina {
  background: linear-gradient(90deg, #38bdf8, #34d399);
}

.df-hold-btn {
  appearance: none;
  width: 100%;
  height: 30px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  background: rgba(30, 41, 59, 0.92);
  color: #f8fafc;
  font-size: 11px;
  font-weight: 900;
  cursor: pointer;
  touch-action: none;
  transition: transform 0.06s ease, background 0.1s ease, border-color 0.1s ease;
}

.df-hold-btn.is-holding {
  transform: scale(0.96);
  background: linear-gradient(135deg, #a3e635, #22c55e);
  border-color: #ecfccb;
  color: #0b1507;
  box-shadow: 0 0 14px rgba(163, 230, 53, 0.45);
}

.df-hold-btn:disabled,
.df-hold-btn.is-readonly {
  cursor: default;
  transform: none;
  border-style: dashed;
  border-color: rgba(125, 211, 252, 0.34);
  background: rgba(15, 23, 42, 0.72);
  color: #93c5fd;
  box-shadow: none;
  opacity: 0.9;
}

.df-cat-pod.is-readonly {
  border-style: dashed;
}

.df-cat-pod.state-finish .df-hold-btn:disabled {
  border-style: solid;
  border-color: rgba(250, 204, 21, 0.72);
  color: #fef08a;
}

.df-cat-pod.state-release .df-hold-btn.is-holding {
  background: linear-gradient(135deg, #ff2e4c, #f97316);
  border-color: #fecdd3;
  color: #fff;
  box-shadow: 0 0 16px rgba(255, 46, 76, 0.65);
}

.df-cat-pod.state-finish .df-hold-btn {
  border-color: rgba(250, 204, 21, 0.85);
}

.df-center-pod {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 5px;
  padding: 5px 7px;
  border-radius: 11px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.df-fish-dir-pill {
  text-align: center;
  font-size: 11.5px;
  font-weight: 900;
  padding: 3px 8px;
  border-radius: 8px;
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.36);
  color: #e0f2fe;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.df-fish-dir-pill.is-dive {
  background: rgba(168, 85, 247, 0.22);
  border-color: rgba(192, 132, 252, 0.55);
  color: #f3e8ff;
}

.df-fish-dir-pill.is-finish {
  background: linear-gradient(135deg, rgba(250, 204, 21, 0.34), rgba(249, 115, 22, 0.32));
  border-color: #fde047;
  color: #fef08a;
}

.df-fish-dir-pill.is-sync {
  background: linear-gradient(135deg, rgba(250, 204, 21, 0.32), rgba(163, 230, 53, 0.28));
  border-color: #fde047;
  color: #fef9c3;
  box-shadow: 0 0 14px rgba(250, 204, 21, 0.34);
}

.df-fish-dir-pill.is-lend {
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.36), rgba(244, 63, 94, 0.28));
  border-color: #fbbf24;
  color: #fef3c7;
  box-shadow: 0 0 14px rgba(251, 191, 36, 0.38);
}

.df-lend-btn {
  appearance: none;
  width: 100%;
  height: 26px;
  border-radius: 8px;
  border: 1px dashed rgba(148, 163, 184, 0.28);
  background: rgba(15, 23, 42, 0.72);
  color: #94a3b8;
  font-size: 10.5px;
  font-weight: 900;
  cursor: default;
  touch-action: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0 7px;
  transition: transform 0.08s ease, background 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease, color 0.14s ease;
}

.df-lend-btn.is-ready {
  cursor: pointer;
  border-style: solid;
  border-color: #fbbf24;
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.28), rgba(234, 88, 12, 0.30));
  color: #fef08a;
  box-shadow: 0 0 14px rgba(251, 191, 36, 0.42);
  animation: df-lend-pulse 0.85s ease-in-out infinite alternate;
}

.df-lend-btn.is-active {
  cursor: pointer;
  transform: scale(0.97);
  border-style: solid;
  border-color: #fef08a;
  background: linear-gradient(135deg, #f59e0b, #fbbf24);
  color: #1c1003;
  box-shadow: 0 0 18px rgba(251, 191, 36, 0.72);
  animation: none;
}

.df-lend-btn.is-receiving {
  border-style: solid;
  border-color: rgba(244, 114, 182, 0.78);
  background: linear-gradient(135deg, rgba(236, 72, 153, 0.26), rgba(56, 189, 248, 0.26));
  color: #fce7f3;
  box-shadow: 0 0 14px rgba(244, 114, 182, 0.38);
}

@keyframes df-lend-pulse {
  from { box-shadow: 0 0 8px rgba(251, 191, 36, 0.30); }
  to { box-shadow: 0 0 18px rgba(251, 191, 36, 0.74); }
}

.df-mode-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.df-mode-btn {
  appearance: none;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(15, 23, 42, 0.76);
  color: #cbd5e1;
  border-radius: 10px;
  padding: 7px 6px;
  font-size: 11px;
  font-weight: 900;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: border-color 0.14s ease, background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.df-mode-btn:hover {
  border-color: rgba(216, 248, 90, 0.55);
  color: #f8fafc;
}

.df-mode-btn.active {
  border-color: rgba(216, 248, 90, 0.88);
  background: linear-gradient(135deg, rgba(163, 230, 53, 0.24), rgba(56, 189, 248, 0.22));
  color: #ecfccb;
  box-shadow: 0 0 14px rgba(163, 230, 53, 0.22);
}

.df-biter-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}

.df-biter-row.is-hidden {
  display: none;
}

.df-hold-btn.is-mash {
  border-color: rgba(251, 191, 36, 0.85);
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.34), rgba(234, 88, 12, 0.34));
  color: #fef08a;
  box-shadow: 0 0 14px rgba(245, 158, 11, 0.35);
}

.df-hold-btn.is-mash.is-holding {
  transform: scale(0.95);
  background: linear-gradient(135deg, #f59e0b, #fbbf24);
  border-color: #fef9c3;
  color: #1c1003;
  box-shadow: 0 0 18px rgba(251, 191, 36, 0.72);
}

.df-pull-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 800;
}

.df-pull-label {
  color: #fde68a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.df-pull-pct {
  font-variant-numeric: tabular-nums;
  color: #d8f85a;
  font-size: 11.5px;
}

.df-pull-track {
  position: relative;
  height: 8px;
  border-radius: 999px;
  background: rgba(30, 41, 59, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.14);
  overflow: hidden;
}

.df-pull-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #38bdf8 0%, #a3e635 60%, #fde047 100%);
  box-shadow: 0 0 10px rgba(163, 230, 53, 0.55);
  transition: width 0.05s linear;
}

.df-escape-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #f59e0b 0%, #ef4444 75%, #ff2e4c 100%);
  transition: width 0.05s linear;
}

.df-pull-status-tag {
  text-align: center;
  font-size: 10px;
  font-weight: 800;
  color: #cbd5e1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.df-victory-bar.is-failed {
  background: linear-gradient(135deg, rgba(48, 15, 24, 0.94), rgba(26, 18, 34, 0.94));
  border-color: rgba(251, 113, 133, 0.78);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.58), 0 0 26px rgba(244, 63, 94, 0.28);
}

.df-victory-bar.is-failed .df-victory-title {
  color: #fda4af;
}

.df-victory-bar.is-failed .df-victory-btn {
  background: linear-gradient(135deg, #fb7185, #f97316);
  border-color: rgba(254, 205, 211, 0.72);
  color: #ffffff;
}

.df-seg-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}

.df-seg-btn {
  appearance: none;
  height: 28px;
  padding: 0 4px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  color: #cbd5e1;
  font-size: 10.5px;
  font-weight: 800;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.df-seg-btn:hover {
  background: rgba(255, 255, 255, 0.11);
}

.df-seg-btn.active {
  background: rgba(216, 248, 90, 0.18);
  border-color: rgba(216, 248, 90, 0.78);
  color: #ecfccb;
}

.df-rule-box {
  padding: 7px 9px;
  border-radius: 10px;
  background: rgba(2, 6, 23, 0.56);
  border: 1px solid rgba(148, 163, 184, 0.16);
  font-size: 10.5px;
  line-height: 1.52;
  color: #cbd5e1;
}

.df-rule-box b {
  color: #fef08a;
}

.df-loading-curtain {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  z-index: 36;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(6, 16, 32, 0.56);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  pointer-events: none;
  opacity: 1;
  transition: opacity 0.28s ease;
}

.df-shell.is-desktop .df-loading-curtain {
  display: none !important;
}

.df-loading-curtain.is-fading {
  opacity: 0;
}

.df-loading-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 16px;
  border-radius: 999px;
  background: rgba(10, 18, 34, 0.90);
  border: 1px solid rgba(125, 211, 252, 0.45);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.48), 0 0 20px rgba(56, 189, 248, 0.22);
  color: #e0f2fe;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.2px;
  white-space: nowrap;
}

.df-loading-spinner {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 2px solid rgba(125, 211, 252, 0.28);
  border-top-color: #fde047;
  border-right-color: #38bdf8;
  animation: df-spin 0.8s linear infinite;
  flex: none;
}

.df-loading-boat {
  display: inline-block;
  font-size: 14px;
  animation: df-boat-wave 1.1s ease-in-out infinite alternate;
}

@keyframes df-spin {
  to { transform: rotate(360deg); }
}

@keyframes df-boat-wave {
  from { transform: translateY(1.5px) rotate(-6deg); }
  to { transform: translateY(-2px) rotate(6deg); }
}

.df-victory-bar {
  position: absolute;
  left: 50%;
  bottom: 12px;
  transform: translate(-50%, 14px);
  width: min(560px, calc(100% - 24px));
  z-index: 32;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-radius: 15px;
  background: linear-gradient(135deg, rgba(16, 26, 44, 0.92), rgba(22, 42, 40, 0.92));
  border: 1.5px solid rgba(250, 204, 21, 0.74);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.56), 0 0 26px rgba(250, 204, 21, 0.24);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.df-victory-bar.visible {
  opacity: 1;
  pointer-events: auto;
  transform: translate(-50%, 0);
}

.df-victory-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 auto;
  min-width: 0;
}

.df-victory-icon {
  flex: none;
  width: 42px;
  height: 42px;
  border-radius: 11px;
  background: rgba(250, 204, 21, 0.14);
  border: 1px solid rgba(250, 204, 21, 0.45);
}

.df-victory-title {
  font-size: 13px;
  font-weight: 900;
  color: #fef08a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.df-victory-sub {
  font-size: 11px;
  color: #cbd5e1;
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.df-victory-btn {
  flex: none;
  height: 32px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid rgba(216, 248, 90, 0.7);
  background: linear-gradient(135deg, #d8f85a, #a6e22e);
  color: #111827;
  font-size: 11.5px;
  font-weight: 900;
  cursor: pointer;
  white-space: nowrap;
}

.df-victory-btn:hover {
  filter: brightness(1.06);
}

.df-victory-close {
  flex: 0 0 auto;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(15, 23, 42, 0.62);
  color: rgba(241, 245, 249, 0.88);
  font-size: 12px;
  font-weight: 800;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.1s ease;
}

.df-victory-close:hover {
  background: rgba(255, 255, 255, 0.20);
  border-color: rgba(255, 255, 255, 0.48);
  color: #ffffff;
}

.df-victory-close:active {
  transform: scale(0.92);
}

/* ── Compact Right Sidebar (100% fits 1360x820 with zero clipping) ── */
.df-sidebar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 12px 2px;
  min-height: 0;
  overflow-y: auto;
}

.df-card {
  flex: none;
  padding: 10px 11px;
  border-radius: 14px;
  background: rgba(15, 23, 42, 0.84);
  border: 1px solid rgba(255, 255, 255, 0.09);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.34);
}

.df-card.is-grow {
  flex: 1 1 0;
  min-height: 150px;
  display: flex;
  flex-direction: column;
}

.df-card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 800;
  color: #e2e8f0;
  margin-bottom: 7px;
}

.df-card-sub {
  font-size: 10px;
  font-weight: 700;
  color: #94a3b8;
}

.df-mute-btn {
  appearance: none;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #cbd5e1;
  font-size: 10.5px;
  font-weight: 700;
  cursor: pointer;
}

.df-mute-btn:hover {
  background: rgba(255, 255, 255, 0.13);
}

.df-btn-stack {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.df-btn-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.df-btn {
  appearance: none;
  height: 32px;
  padding: 0 10px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  background: rgba(255, 255, 255, 0.06);
  color: #f1f5f9;
  font-size: 11.5px;
  font-weight: 800;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: background 0.14s ease, border-color 0.14s ease, transform 0.08s ease, filter 0.14s ease;
  white-space: nowrap;
}

.df-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
}

.df-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.df-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.df-coop-dex-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}

.df-coop-dex-chip {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 7px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.11);
  background: rgba(15, 23, 42, 0.72);
  color: #e2e8f0;
  font-size: 10.5px;
  font-weight: 700;
  cursor: pointer;
  text-align: left;
  min-width: 0;
  transition: background 0.14s ease, border-color 0.14s ease, transform 0.08s ease, box-shadow 0.14s ease;
}

.df-coop-dex-chip:hover {
  background: rgba(56, 189, 248, 0.16);
  border-color: rgba(125, 211, 252, 0.55);
  transform: translateY(-1px);
}

.df-coop-dex-chip.is-epic {
  border-color: rgba(192, 132, 252, 0.34);
}

.df-coop-dex-chip.is-legendary {
  border-color: rgba(250, 204, 21, 0.44);
  background: linear-gradient(135deg, rgba(250, 204, 21, 0.11), rgba(15, 23, 42, 0.78));
}

.df-coop-dex-chip.is-active {
  border-color: #fde047;
  box-shadow: 0 0 0 1px rgba(253, 224, 71, 0.48), 0 0 12px rgba(250, 204, 21, 0.24);
  background: rgba(250, 204, 21, 0.16);
}

.df-coop-dex-name {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.df-coop-dex-tag {
  flex: none;
  font-size: 9px;
  font-weight: 800;
  padding: 1px 4px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.09);
  color: #cbd5e1;
}

.df-coop-dex-chip.is-caught .df-coop-dex-tag {
  background: rgba(74, 222, 128, 0.2);
  color: #86efac;
}

.df-btn.gold {
  height: 36px;
  border-color: rgba(253, 224, 71, 0.72);
  background: linear-gradient(135deg, #f59e0b, #eab308);
  color: #14120a;
  font-size: 11.5px;
  font-weight: 900;
  box-shadow: 0 4px 16px rgba(245, 158, 11, 0.34);
  overflow: hidden;
  text-overflow: ellipsis;
}

.df-btn.gold:hover:not(:disabled) {
  background: linear-gradient(135deg, #fbbf24, #facc15);
  filter: brightness(1.05);
}

.df-btn.heave-active {
  border-color: rgba(216, 248, 90, 0.78);
  background: linear-gradient(135deg, #d8f85a, #84cc16);
  color: #111827;
  font-weight: 900;
}

.df-side-meter-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.df-side-meter-track {
  flex: 1 1 auto;
  height: 7px;
  border-radius: 999px;
  background: rgba(30, 41, 59, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.12);
  overflow: hidden;
}

.df-side-meter-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #38bdf8, #f59e0b, #d8f85a);
  transition: width 0.06s linear;
}

.df-side-meter-val {
  flex: none;
  min-width: 34px;
  text-align: right;
  font-size: 10.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: #d8f85a;
}

.df-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 9px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 11.5px;
  font-weight: 700;
  color: #e2e8f0;
  cursor: pointer;
}

.df-toggle-row input {
  width: 15px;
  height: 15px;
  accent-color: #d8f85a;
  cursor: pointer;
}

.df-scene-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 5px;
}

.df-scene-btn {
  appearance: none;
  height: 29px;
  padding: 0 5px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  color: #cbd5e1;
  font-size: 10.5px;
  font-weight: 800;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  white-space: nowrap;
}

.df-scene-btn:hover {
  background: rgba(255, 255, 255, 0.11);
  color: #ffffff;
}

.df-scene-btn.active {
  background: rgba(56, 189, 248, 0.22);
  border-color: rgba(125, 211, 252, 0.72);
  color: #e0f2fe;
}

.df-select-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.df-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.df-field label {
  font-size: 10px;
  font-weight: 700;
  color: #94a3b8;
}

.df-select {
  height: 29px;
  padding: 0 7px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(10, 15, 28, 0.92);
  color: #f8fafc;
  font-size: 11px;
  font-weight: 700;
  outline: none;
  cursor: pointer;
}

.df-select:focus {
  border-color: rgba(216, 248, 90, 0.7);
}

.df-stats-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 5px;
  margin-bottom: 7px;
}

.df-stat-box {
  padding: 6px 4px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.07);
  text-align: center;
}

.df-stat-val {
  font-size: 14.5px;
  font-weight: 900;
  color: #d8f85a;
  font-variant-numeric: tabular-nums;
}

.df-stat-lbl {
  font-size: 9.5px;
  font-weight: 700;
  color: #94a3b8;
  margin-top: 1px;
}

.df-log-list {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-right: 2px;
}

.df-log-empty {
  padding: 14px 8px;
  text-align: center;
  font-size: 11px;
  color: #64748b;
  line-height: 1.5;
}

.df-log-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.07);
  font-size: 11px;
}

.df-log-item.is-rare {
  background: linear-gradient(135deg, rgba(250, 204, 21, 0.14), rgba(249, 115, 22, 0.12));
  border-color: rgba(250, 204, 21, 0.42);
}

.df-log-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.df-log-name {
  font-weight: 800;
  color: #f8fafc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.df-log-who {
  font-size: 9.5px;
  font-weight: 700;
  color: #94a3b8;
}

.df-log-cm {
  flex: none;
  font-size: 10.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: #7dd3fc;
}

.df-log-item.is-rare .df-log-cm {
  color: #fde047;
}

@keyframes df-pulse-soft {
  from { transform: scale(1); }
  to { transform: scale(1.04); }
}

@keyframes df-alert-shake {
  from { transform: translateX(-50%) rotate(-1.2deg) scale(1); }
  to { transform: translateX(-50%) rotate(1.2deg) scale(1.03); }
}

@keyframes df-cta-glow {
  from { box-shadow: 0 4px 14px rgba(249, 115, 22, 0.36); }
  to { box-shadow: 0 4px 24px rgba(250, 204, 21, 0.72); }
}

/* ── Transparent Frameless Desktop Co-op Mode (zero window frame, zero dark card, zero sidebar) ── */
.df-shell.is-desktop {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 0;
  margin: 0;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
}

.df-shell.is-desktop .df-topbar,
.df-shell.is-desktop .df-sidebar,
.df-shell.is-desktop .df-stage-glow,
.df-shell.is-desktop .df-boat-chip,
.df-shell.is-desktop .df-bubble {
  display: none !important;
}

.df-shell.is-desktop .df-stage-wrap {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  margin: 0;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
}

.df-shell.is-desktop .df-stage {
  width: 100%;
  height: 100%;
  min-height: 0;
  border-radius: 0;
  border: none !important;
  box-shadow: none !important;
  background: transparent !important;
  cursor: grab;
  opacity: 0;
  transition: opacity 260ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: opacity;
}

.df-shell.is-desktop .df-stage.is-stage-ready {
  opacity: 1;
}

.df-desktop-pill {
  display: none;
}

.df-shell.is-desktop .df-desktop-pill {
  position: absolute;
  top: 6px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 100060;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: calc(100% - 10px);
  box-sizing: border-box;
  padding: 3px 6px;
  border-radius: 999px;
  background: rgba(12, 18, 30, 0.84);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(125, 211, 252, 0.34);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.44);
  opacity: 0.78;
  transition: opacity 0.18s ease;
}

.df-shell.is-desktop:hover .df-desktop-pill,
.df-shell.is-desktop .df-desktop-pill:hover,
.df-shell.is-desktop .df-desktop-pill.is-awake {
  opacity: 0.98;
}

.df-dp-btn {
  flex: 0 1 auto;
  min-width: 0;
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.08);
  color: #f1f5f9;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  transition: background 0.13s ease, transform 0.1s ease;
}

.df-dp-btn:hover {
  background: rgba(255, 255, 255, 0.18);
}

.df-dp-btn:active {
  transform: scale(0.95);
}

.df-dp-btn.is-drag {
  cursor: grab;
  padding: 0 7px;
  color: #cbd5e1;
}

.df-dp-btn.is-gold {
  background: linear-gradient(135deg, rgba(250, 204, 21, 0.28), rgba(249, 115, 22, 0.3));
  border-color: rgba(250, 204, 21, 0.56);
  color: #fef08a;
}

.df-dp-btn.is-exit {
  padding: 0 7px;
  color: #fca5a5;
}

.df-dp-btn.is-pending {
  background: rgba(250, 204, 21, 0.22);
  border-color: rgba(250, 204, 21, 0.62);
  color: #fef08a;
}

.df-dp-btn.is-aquarium-on {
  background: rgba(14, 116, 144, 0.42);
  border-color: rgba(56, 189, 248, 0.72);
  color: #e0f2fe;
  box-shadow: 0 0 10px rgba(56, 189, 248, 0.24);
}

.df-dp-btn.is-aquarium-on:hover {
  background: rgba(14, 116, 144, 0.56);
}

.df-dp-btn:disabled {
  cursor: default;
  opacity: 0.72;
}

.df-mode-consent-bar {
  display: none;
}

.df-shell.is-desktop .df-mode-consent-bar {
  position: fixed;
  top: 44px;
  left: 50%;
  transform: translate(-50%, -6px);
  z-index: 100080 !important;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  max-width: calc(100% - 10px);
  box-sizing: border-box;
  padding: 5px 9px 5px 12px;
  border-radius: 999px;
  background: rgba(12, 18, 30, 0.96);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1.5px solid rgba(250, 204, 21, 0.68);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.62), 0 0 18px rgba(250, 204, 21, 0.22);
  color: #fef3c7;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.df-shell.is-desktop .df-mode-consent-bar > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.df-shell.is-desktop .df-mode-consent-bar.visible {
  opacity: 1;
  pointer-events: auto !important;
  transform: translate(-50%, 0);
}

.df-shell.is-desktop .df-mode-consent-bar.is-notice-warn {
  padding: 5px 13px;
  background: rgba(34, 14, 22, 0.96);
  border-color: rgba(251, 113, 133, 0.72);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.62), 0 0 18px rgba(244, 63, 94, 0.26);
  color: #fecdd3;
  pointer-events: none !important;
}

.df-shell.is-desktop .df-mode-consent-bar.is-notice-ok {
  padding: 5px 13px;
  background: rgba(10, 28, 22, 0.96);
  border-color: rgba(52, 211, 153, 0.72);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.62), 0 0 18px rgba(16, 185, 129, 0.26);
  color: #d1fae5;
  pointer-events: none !important;
}

.df-shell.is-desktop .df-mode-consent-bar.is-notice-info {
  padding: 5px 13px;
  background: rgba(15, 23, 42, 0.96);
  border-color: rgba(148, 163, 184, 0.62);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.62), 0 0 16px rgba(96, 165, 250, 0.22);
  color: #e2e8f0;
  pointer-events: none !important;
}

.df-mc-btn {
  appearance: none;
  position: relative;
  z-index: 2;
  pointer-events: auto !important;
  height: 23px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.10);
  color: #f8fafc;
  font-size: 10.5px;
  font-weight: 900;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, transform 0.08s ease;
}

.df-mc-btn:active {
  transform: scale(0.95);
}

.df-mc-btn.is-accept {
  background: linear-gradient(135deg, #a3e635, #22c55e);
  border-color: rgba(236, 252, 203, 0.8);
  color: #0b1507;
}

.df-mc-btn.is-accept:hover {
  filter: brightness(1.06);
}

.df-mc-btn.is-reject {
  background: rgba(244, 63, 94, 0.24);
  border-color: rgba(251, 113, 133, 0.55);
  color: #fecdd3;
}

.df-mc-btn.is-reject:hover {
  background: rgba(244, 63, 94, 0.38);
}

.df-mc-btn.is-cancel {
  background: rgba(148, 163, 184, 0.18);
  border-color: rgba(148, 163, 184, 0.42);
  color: #e2e8f0;
}

.df-mc-btn.is-cancel:hover {
  background: rgba(148, 163, 184, 0.30);
}

.df-mc-btn.is-hidden {
  display: none;
}

.df-desktop-action-pill {
  display: none;
}

.df-shell.is-desktop .df-desktop-action-pill {
  position: absolute;
  left: 50%;
  bottom: 10px;
  transform: translate(-50%, 10px);
  z-index: 33;
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  max-width: calc(100% - 10px);
  box-sizing: border-box;
  overflow: hidden;
  text-overflow: ellipsis;
  height: 30px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1.5px solid rgba(251, 191, 36, 0.78);
  background: rgba(12, 18, 30, 0.90);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  color: #fef08a;
  font-size: 11.5px;
  font-weight: 900;
  white-space: nowrap;
  cursor: pointer;
  touch-action: none;
  opacity: 0;
  pointer-events: none;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.48), 0 0 16px rgba(251, 191, 36, 0.36);
  transition: opacity 0.16s ease, transform 0.16s ease, background 0.12s ease, border-color 0.12s ease;
}

.df-shell.is-desktop .df-desktop-action-pill.visible {
  opacity: 1;
  pointer-events: auto;
  transform: translate(-50%, 0);
}

.df-shell.is-desktop .df-desktop-action-pill.is-ready {
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.90), rgba(234, 88, 12, 0.90));
  border-color: #fef08a;
  color: #ffffff;
  animation: df-lend-pulse 0.85s ease-in-out infinite alternate;
}

.df-shell.is-desktop .df-desktop-action-pill.is-active {
  background: linear-gradient(135deg, #f59e0b, #fbbf24);
  border-color: #fef9c3;
  color: #1c1003;
  transform: translate(-50%, 0) scale(0.96);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.48), 0 0 22px rgba(251, 191, 36, 0.75);
  animation: none;
}

.df-shell.is-desktop .df-desktop-action-pill.is-receiving {
  background: linear-gradient(135deg, rgba(190, 24, 93, 0.88), rgba(14, 116, 144, 0.88));
  border-color: rgba(244, 114, 182, 0.85);
  color: #fce7f3;
  pointer-events: none;
  cursor: default;
  animation: none;
}

.df-shell.is-desktop .df-alert-banner {
  top: 40px;
  max-width: calc(100% - 10px);
  box-sizing: border-box;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 11.5px;
  padding: 5px 12px;
}

.df-shell.is-desktop .df-pull-hud {
  display: none !important;
}

.df-shell.is-desktop .df-victory-bar {
  bottom: 8px;
  width: min(440px, calc(100% - 10px));
  max-width: calc(100% - 10px);
  box-sizing: border-box;
  gap: 8px;
  padding: 7px 12px;
}

.df-shell.is-desktop .df-victory-bar .df-victory-left {
  flex: 1 1 auto;
}

.df-shell.is-desktop .df-victory-bar:not(.is-failed) {
  cursor: pointer;
}

.df-shell.is-desktop .df-victory-bar:not(.is-failed) .df-victory-btn {
  display: none;
}

.df-shell.is-desktop .df-victory-bar .df-victory-close {
  display: inline-flex;
}

.df-shell.is-desktop .df-victory-title {
  font-size: 12.5px;
}

.df-shell.is-desktop .df-victory-sub {
  font-size: 10.5px;
  white-space: normal;
  line-height: 1.32;
}

/* ── Small-Scale (<= 360px & 47% ~250px) Responsive Polish for Desktop Co-op ── */
@media (max-width: 360px) {
  .df-shell.is-desktop .df-desktop-pill {
    top: 4px;
    gap: 3px;
    padding: 2px 5px;
    max-width: calc(100% - 8px);
  }
  .df-shell.is-desktop .df-dp-btn {
    height: 22px;
    padding: 0 6px;
    font-size: 10px;
    gap: 2px;
  }
  .df-shell.is-desktop .df-dp-btn.is-drag,
  .df-shell.is-desktop .df-dp-btn.is-exit {
    padding: 0 5px;
  }
  .df-shell.is-desktop .df-mode-consent-bar {
    top: 32px;
    gap: 4px;
    padding: 4px 7px 4px 9px;
    font-size: 10px;
    max-width: calc(100% - 10px);
    flex-wrap: wrap;
    border-radius: 14px;
    white-space: normal;
    text-align: center;
    line-height: 1.25;
  }
  .df-shell.is-desktop .df-mode-consent-bar.is-notice-warn,
  .df-shell.is-desktop .df-mode-consent-bar.is-notice-ok,
  .df-shell.is-desktop .df-mode-consent-bar.is-notice-info {
    padding: 4px 9px;
  }
  .df-shell.is-desktop .df-mc-btn {
    height: 20px;
    padding: 0 7px;
    font-size: 9.5px;
  }
  .df-shell.is-desktop .df-alert-banner {
    top: 30px;
    font-size: 10px;
    padding: 3px 9px;
    max-width: calc(100% - 10px);
  }
  .df-shell.is-desktop .df-desktop-action-pill {
    bottom: 6px;
    height: 24px;
    padding: 0 10px;
    font-size: 10px;
    max-width: calc(100% - 10px);
  }
  .df-shell.is-desktop .df-victory-bar {
    bottom: 5px;
    width: min(350px, calc(100% - 10px));
    max-width: calc(100% - 10px);
    gap: 6px;
    padding: 5px 8px;
    border-radius: 12px;
  }
  .df-shell.is-desktop .df-victory-left {
    gap: 6px;
  }
  .df-shell.is-desktop .df-victory-icon {
    width: 30px;
    height: 30px;
    border-radius: 8px;
  }
  .df-shell.is-desktop .df-victory-title {
    font-size: 11px;
  }
  .df-shell.is-desktop .df-victory-sub {
    font-size: 9.5px;
    line-height: 1.24;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .df-shell.is-desktop .df-victory-btn {
    height: 24px;
    padding: 0 8px;
    font-size: 10px;
    border-radius: 7px;
  }
  .df-shell.is-desktop .df-victory-close {
    width: 20px;
    height: 20px;
    font-size: 10.5px;
  }
  .df-boat-chip {
    left: 6px;
    bottom: 6px;
    padding: 3px 8px;
    font-size: 9.5px;
  }
}

@media (max-width: 268px) {
  .df-shell.is-desktop .df-desktop-pill {
    top: 3px;
    gap: 2px;
    padding: 2px 4px;
    max-width: calc(100% - 6px);
  }
  .df-shell.is-desktop .df-dp-btn {
    height: 20px;
    padding: 0 5px;
    font-size: 9.5px;
    gap: 2px;
  }
  .df-shell.is-desktop .df-dp-btn.is-drag,
  .df-shell.is-desktop .df-dp-btn.is-exit {
    padding: 0 4.5px;
  }
  .df-shell.is-desktop .df-mode-consent-bar {
    top: 27px;
    gap: 3px;
    padding: 3px 6px 4px;
    font-size: 9px;
    border-radius: 11px;
    max-width: calc(100% - 8px);
  }
  .df-shell.is-desktop .df-mode-consent-bar.is-notice-warn,
  .df-shell.is-desktop .df-mode-consent-bar.is-notice-ok,
  .df-shell.is-desktop .df-mode-consent-bar.is-notice-info {
    padding: 3px 7px;
  }
  .df-shell.is-desktop .df-mc-btn {
    height: 19px;
    padding: 0 6px;
    font-size: 9px;
  }
  .df-shell.is-desktop .df-alert-banner {
    top: 26px;
    font-size: 9px;
    padding: 2px 7px;
    max-width: calc(100% - 8px);
  }
  .df-shell.is-desktop .df-desktop-action-pill {
    bottom: 4px;
    height: 21px;
    padding: 0 8px;
    font-size: 9px;
    max-width: calc(100% - 8px);
  }
  .df-shell.is-desktop .df-victory-bar {
    bottom: 4px;
    width: calc(100% - 8px);
    max-width: calc(100% - 8px);
    gap: 5px;
    padding: 4px 7px;
    border-radius: 10px;
  }
  .df-shell.is-desktop .df-victory-left {
    gap: 5px;
  }
  .df-shell.is-desktop .df-victory-icon {
    width: 24px;
    height: 24px;
    border-radius: 6px;
  }
  .df-shell.is-desktop .df-victory-title {
    font-size: 10px;
  }
  .df-shell.is-desktop .df-victory-sub {
    font-size: 8.5px;
    line-height: 1.2;
  }
  .df-shell.is-desktop .df-victory-btn {
    height: 21px;
    padding: 0 6px;
    font-size: 9px;
    border-radius: 6px;
  }
  .df-shell.is-desktop .df-victory-close {
    width: 18px;
    height: 18px;
    font-size: 10px;
  }
}
`;

export function createDualFishingDemo(): CoopDemoModule {
  let mounted = false;
  let mountGen = 0;
  let stageReady = false;
  let exitScheduled = false;
  type FishingDesktopConfig = CoopDesktopMountConfig & {
    hostCustomParts3D?: CustomCatParts2D | null;
    peerCustomParts3D?: CustomCatParts2D | null;
    role?: 'host' | 'guest';
  };
  let hostContainer: HTMLElement | null = null;
  let desktopCfg: FishingDesktopConfig | null = null;
  let desktopAquariumBtnEl: HTMLButtonElement | null = null;
  let desktopAquariumOpen = false;
  let desktopMuteBtnEl: HTMLButtonElement | null = null;
  let desktopPillEl: HTMLElement | null = null;
  let desktopActionPillEl: HTMLButtonElement | null = null;
  let loadingOverlayEl: HTMLElement | null = null;
  let loadingTextEl: HTMLElement | null = null;
  let modeConsentBarEl: HTMLElement | null = null;
  let modeConsentTextEl: HTMLElement | null = null;
  let modeConsentAcceptBtnEl: HTMLButtonElement | null = null;
  let modeConsentRejectBtnEl: HTMLButtonElement | null = null;
  let modeConsentCancelBtnEl: HTMLButtonElement | null = null;
  let styleEl: HTMLStyleElement | null = null;

  // Stage DOM references
  let stageEl: HTMLElement | null = null;
  let stageGlowEl: HTMLElement | null = null;
  let back3dCanvas: HTMLCanvasElement | null = null;
  let front3dCanvas: HTMLCanvasElement | null = null;
  let vfxCanvas: HTMLCanvasElement | null = null;
  let vfxCtx: CanvasRenderingContext2D | null = null;

  let slotAEl: HTMLElement | null = null;
  let slotBEl: HTMLElement | null = null;
  let catACanvas: HTMLCanvasElement | null = null;
  let catBCanvas: HTMLCanvasElement | null = null;
  let bubbleAEl: HTMLElement | null = null;
  let bubbleBEl: HTMLElement | null = null;
  let boatChipEl: HTMLElement | null = null;

  let phaseBadgeEl: HTMLElement | null = null;
  let alertBannerEl: HTMLElement | null = null;
  let pullHudEl: HTMLElement | null = null;
  let pullLabelEl: HTMLElement | null = null;
  let pullPctEl: HTMLElement | null = null;
  let pullFillEl: HTMLElement | null = null;
  let escapeFillEl: HTMLElement | null = null;
  let escapePctEl: HTMLElement | null = null;
  let fishDirPillEl: HTMLElement | null = null;
  let pullStatusTagEl: HTMLElement | null = null;
  let lendBtnEl: HTMLButtonElement | null = null;

  let podAEl: HTMLElement | null = null;
  let podACueEl: HTMLElement | null = null;
  let podATensionFillEl: HTMLElement | null = null;
  let podAStaminaFillEl: HTMLElement | null = null;
  let podABtnEl: HTMLButtonElement | null = null;

  let podBEl: HTMLElement | null = null;
  let podBCueEl: HTMLElement | null = null;
  let podBTensionFillEl: HTMLElement | null = null;
  let podBStaminaFillEl: HTMLElement | null = null;
  let podBBtnEl: HTMLButtonElement | null = null;

  let victoryBarEl: HTMLElement | null = null;
  let victoryIconCanvas: HTMLCanvasElement | null = null;
  let victoryTitleEl: HTMLElement | null = null;
  let victorySubEl: HTMLElement | null = null;
  let btnVictoryBackEl: HTMLButtonElement | null = null;
  let btnVictoryCloseEl: HTMLButtonElement | null = null;

  let sidebarBigFishBtnEl: HTMLButtonElement | null = null;
  let sideMeterFillEl: HTMLElement | null = null;
  let sideMeterValEl: HTMLElement | null = null;
  let diffButtons: HTMLButtonElement[] = [];
  let partnerButtons: HTMLButtonElement[] = [];
  let modeButtons: HTMLButtonElement[] = [];
  let biterButtons: HTMLButtonElement[] = [];
  let biterRowEl: HTMLElement | null = null;
  let ruleBoxBodyEl: HTMLElement | null = null;
  let topTitleEl: HTMLElement | null = null;
  let topHintEl: HTMLElement | null = null;
  let podATitleEl: HTMLElement | null = null;
  let podBTitleEl: HTMLElement | null = null;
  let centerProgBLabelEl: HTMLElement | null = null;
  let desktopModeBtnEl: HTMLButtonElement | null = null;
  let btnResetEl: HTMLButtonElement | null = null;
  let partnerHintEl: HTMLElement | null = null;
  let muteBtnEl: HTMLButtonElement | null = null;
  let sceneButtons: HTMLButtonElement[] = [];

  let statTotalEl: HTMLElement | null = null;
  let statRareEl: HTMLElement | null = null;
  let statMaxCmEl: HTMLElement | null = null;
  let logListEl: HTMLElement | null = null;

  // ── Layer 1 (Back 3D) & Layer 3 (Front 3D) Shared Camera & Scenes ───────
  let backRenderer: THREE.WebGLRenderer | null = null;
  let frontRenderer: THREE.WebGLRenderer | null = null;
  let backScene: THREE.Scene | null = null;
  let frontScene: THREE.Scene | null = null;
  let stageCam: THREE.PerspectiveCamera | null = null;
  const stageAnchor = new THREE.Vector3(-0.08, 0.56, 0.24);
  const stageElevRad = (20 * Math.PI) / 180;

  let backBoatGroup: THREE.Group | null = null;
  let frontBoatGroup: THREE.Group | null = null;
  let waterMat: THREE.ShaderMaterial | null = null;
  let backLights: {
    hemi: THREE.HemisphereLight;
    key: THREE.DirectionalLight;
    rim: THREE.DirectionalLight;
  } | null = null;
  let frontLights: {
    hemi: THREE.HemisphereLight;
    key: THREE.DirectionalLight;
    rim: THREE.DirectionalLight;
  } | null = null;

  // Sail, Pennant, Lantern, Underwater Shadows, Bucket, Rods, Catch Bundle, 3D Particles
  let sailGeo: THREE.BufferGeometry | null = null;
  let sailBasePos: Float32Array | null = null;
  let sailTex: THREE.CanvasTexture | null = null;
  let sailCanvasEl: HTMLCanvasElement | null = null;
  let sailIconImg: HTMLImageElement | null = null;

  let pennantGeo: THREE.BufferGeometry | null = null;
  let pennantBasePos: Float32Array | null = null;

  let lanternPivot: THREE.Group | null = null;
  let lanternGlassMat: THREE.MeshStandardMaterial | null = null;
  let lanternHaloMat: THREE.MeshBasicMaterial | null = null;
  let lanternLight: THREE.PointLight | null = null;

  let deepMantaGroup: THREE.Group | null = null;
  let deepMantaWings: THREE.Mesh[] = [];
  let deepMantaAngle = 0.7;

  const fishShadows: Array<{
    group: THREE.Group;
    tail: THREE.Mesh;
    angle: number;
    speed: number;
    rx: number;
    rz: number;
    tailPhase: number;
  }> = [];

  let bucketGroup: THREE.Group | null = null;
  let bucketFishTails: THREE.Mesh[] = [];
  let bucketBounce = 0;

  let rodA: FishingRod3DRig | null = null;
  let rodB: FishingRod3DRig | null = null;
  let sharedYRope: SharedYRopeRig3D | null = null;

  let catchBundle: CatchModelsBundle | null = null;
  let catchBundleSpecies: FishingCatchId | null = null;
  let catchGroup: THREE.Group | null = null;

  const ripples: RippleSlot[] = Array.from({ length: 4 }, () => ({
    x: 0,
    z: 0,
    r: 0,
    alpha: 0,
    active: false,
  }));
  let rippleCursor = 0;

  const dropPool: Particle3D[] = [];
  const starPool: Particle3D[] = [];
  let dropCursor = 0;
  let starCursor = 0;

  // ── Layer 2: TWO Genuine 3D KuroCatEngine3D Cats + 3D Straw Hats ────────
  let catAEngine: KuroCatEngine3D | null = null;
  let catBEngine: KuroCatEngine3D | null = null;
  let catAHatRig: AttachedCatHatRig | null = null;
  let catBHatRig: AttachedCatHatRig | null = null;
  let accCtrlA: VisitAppearance3DController | null = null;
  let accCtrlB: VisitAppearance3DController | null = null;
  let audio: BigBoatFishingAudio | null = null;
  let resizeObserver: ResizeObserver | null = null;

  // ── Stage Metrics & Cat Projection Calibration ──────────────────────────
  let stageW = 960;
  let stageH = 660;
  let baseCatBoxPx = 280;
  let baseProjectedCatHPx = 148;
  let catBottomU = 0.5;
  let catBottomV = 0.70;
  let catCrownV = 0.168;
  let catCalibratedLive = false;

  // ── Gameplay State Machine ──────────────────────────────────────────────
  let demoPhase: DemoPhase = 'side_by_side';
  let phaseElapsed = 0;
  let currentSceneId: FishingSceneId = 'boat';
  let catABreed = 'black';
  let catBBreed = 'orange-tabby';
  let autoRadishPull = false;

  // Desktop Cast & Wait (auto-cast cozy solo-like wait before bite)
  let desktopCastWaitActive = false;
  let desktopCastWaitElapsed = 0;
  let desktopCastWaitTargetSec = 0;
  let desktopCastWaitIsCaster = false;
  let desktopCastPreNibbleDone = false;
  let desktopCastPreNibbleDip = 0;
  let desktopCastWaitMode: CoopFishingMode = 'y_dual';
  let desktopCastCount = 0;
  let autoRecastTimer: number | null = null;

  // Normal Catch Sub-State
  let normalSeq = 0;
  let normalNextIsA = true;
  let normalCatcher: 'A' | 'B' = 'A';
  let normalCatchId: FishingCatchId = 'salmon';
  let normalCatchCm = 46;
  let normalSubStage: 'bite_reel' | 'leap_mid' | 'to_bucket' = 'bite_reel';
  let normalStageT = 0;
  let normalCatchRecorded = false;
  const normalLeapStart = new THREE.Vector3();

  // Shared Y-Rig + Dual KuroCat Judgment State
  let rareSeq = 0;
  let activeCatchId: FishingCatchId = RARE_CATCH_CYCLE[0];
  let activeCatchIsRare = true;
  let activeCatchManualLocked = false;
  let activeBiteInitiator: 'self' | 'peer' = 'self';
  let activeFightId = '';
  let fightVictoryLockedFromRemote = false;
  let currentRoundSeq = 0;
  let recordedVictoryForRoundSeq = 0;
  let victoryRecordTimer: number | null = null;
  let pendingVictoryRecord: { roundSeq: number; catchId: FishingCatchId; cm: number } | null = null;
  let currentVictoryLogIds: [number, number] | null = null;
  const unlockedCoopDex = new Set<CoopFishingCatchId>();
  let coopDexButtons: HTMLButtonElement[] = [];
  let coopDexCountEl: HTMLElement | null = null;
  let activeCmA = 278;
  let activeCmB = 292;
  let activeBarH = 0.28;
  let activeFishDiff = 54;
  let activeSwimStyle: FishSwimStyle = 'mixed';
  let caughtCountA = 0;
  let caughtCountB = 0;
  let radishProgress = 0;
  let heaveRecoil = 0;
  let stageShake = 0;
  let sweatSpawnTimer = 0;
  let victoryFxTimer = 0;
  let victoryCheerReadyA = false;
  let victoryCheerReadyB = false;
  const rareLeapStart = new THREE.Vector3();

  function createFreshJudgeSlot(startProg = 0.30, barH = 0.28): DualJudgeSlot {
    const startFish = 0.36;
    return {
      barPos: clamp(startFish - barH * 0.5, 0, 1 - barH),
      barVel: 0,
      fishPos: startFish,
      fishVel: 0,
      fishTarget: 0.45,
      fishRetargetTimer: 0.55,
      progress: startProg,
      onFish: true,
      holding: false,
      passed: false,
      failed: false,
      bubblePhase: 0,
      aiHold: false,
      aiReactTimer: 0.08,
      aiOffset: 0,
    };
  }

  let fightDifficulty: FightDifficulty = 'normal';
  let partnerMode: PartnerControlMode = 'ai_smart';
  let fishingMode: CoopFishingMode = 'y_dual';
  let splitBiterPref: 'A' | 'B' = 'A';
  let splitActiveBiter: 'A' | 'B' = 'A';
  let splitAssistNextBiter: 'A' | 'B' = 'A';
  let assistPower = 0;
  let assistPeakPower = 0;
  let assistMashCount = 0;
  let assistImpulse = 0;
  let assistAiTimer = 0;
  let assistCalloutCooldown = 0;
  let catAAzTarget = -12;
  let catBAzTarget = 12;
  let judgeA: DualJudgeSlot = createFreshJudgeSlot();
  let judgeB: DualJudgeSlot = createFreshJudgeSlot();
  let keyHoldA = false;
  let btnHoldA = false;
  let stageHoldA = false;
  let keyHoldB = false;
  let btnHoldB = false;
  let stageHoldB = false;
  let remoteHoldB = false;
  let remoteJudgeSyncReceived = false;
  const JUDGE_RELAY_INTERVAL_MS = 55; // ~18 Hz steady sync (strictly <= 20 Hz / >= 50ms)
  const JUDGE_RELAY_FLIP_MIN_GAP_MS = 24;
  let relaySyncTimer = 0;
  let lastJudgeRelayAtMs = 0;
  let lastJudgeSentHolding: boolean | null = null;
  let lastJudgeSentOnFish: boolean | null = null;
  let lastJudgeSentLending: boolean | null = null;
  let lastJudgeSentPassed = false;
  let lastJudgeSentFailed = false;
  let lastJudgeSentProgress = -1;
  let holdA = false;
  let holdB = false;
  // Co-op Sync Resonance (合拍 ×1.35) & Lend-a-Paw Rescue (分力救队友) state
  let keyLendA = false;
  let btnLendA = false;
  let aLendingToB = false;
  let bLendingToA = false;
  let remoteLendingToA = false;
  let pendingLendOutDelta = 0;
  let lendAudioCooldown = 0;
  let rescueCount = 0;
  let syncStreakSec = 0;
  let syncBoostActive = false;
  let syncGlow = 0;
  let syncTotalSec = 0;
  let syncActiveFightSec = 0;
  let syncAudioCooldown = 0;
  let syncCalloutCooldown = 0;
  let coopFxPhase = 0;
  let fightElapsedSec = 0;
  let reelTickCooldown = 0;
  let fightSplashTimer = 0;
  let lastFailReason: FightFailReason | null = null;
  let dangerPulsePhase = 0;
  let fishFinPhase = 0;
  let judgeAppear = 0;
  let keyupHandler: ((ev: KeyboardEvent) => void) | null = null;
  let blurHandler: (() => void) | null = null;
  const tipWorldA = new THREE.Vector3();
  const tipWorldB = new THREE.Vector3();
  const yKnotWorld = new THREE.Vector3(0, 0.56, 1.54);
  const sharedBobberWorld = new THREE.Vector3(0, WATERLINE_Y, 1.72);

  // Smooth Boat & Cat Physics State
  let boatBobY = 0;
  let boatRollZ = 0;
  let boatPitchX = 0;
  let boatShiftX = 0;
  let boatRollTarget = 0;
  let boatPitchTarget = 0;
  let boatDipTarget = 0;
  let boatDipCur = 0;
  let boatRollExtra = 0;
  let boatPitchExtra = 0;

  let curSeatAx = CAT_A_SEAT_X;
  let curSeatAz = CAT_SEAT_Z;
  let curSeatBx = CAT_B_SEAT_X;
  let curSeatBz = CAT_SEAT_Z;
  let hopActive = false;
  let hopWho: 'A' | 'B' | null = null;
  let hopT = 0;
  let hopDur = 0.54;
  let hopFromX = CAT_B_SEAT_X;
  let hopFromZ = CAT_SEAT_Z;
  let hopToX = -0.02;
  let hopToZ = -0.22;
  let rodAParkBlend = 0;
  let rodBParkBlend = 0;

  let rodABend = 0.14;
  let rodBBend = 0.14;
  let smoothPullA = 0;
  let smoothPullB = 0;
  let reelASpinVel = 0;
  let reelBSpinVel = 0;

  // Strictly Incremental Phase Accumulators (ZERO Math.sin(elapsed * dynamicFreq)!)
  let waterPhase = 0;
  let sailPhase = 0;
  let pennantPhase = 0;
  let lanternPhase = 0;
  let mantaFlapPhase = 0;
  let bobberPhaseA = 0;
  let bobberPhaseB = 1.9;
  let reelASpinPhase = 0;
  let reelBSpinPhase = 0;
  let strainOscPhase = 0;
  let cheerOscPhase = 0;
  let catchShowcasePhase = 0;
  let idleBobPhase = 0;
  let idleBanterTimer = 3.2;
  let idleBanterIdx = 0;
  let idleBanterTurnA = true;
  let passiveRippleTimer = 1.2;

  // Catch Statistics
  let totalCaught = 0;
  let rareCaught = 0;
  let maxCatchCm = 0;
  let nextLogId = 1;
  const catchLog: CatchLogEntry[] = [];

  // 2D Front VFX Pools
  const callouts: FloatingCallout[] = [];
  const confetti: ConfettiParticle[] = [];

  // Reusable Scratch Vectors (zero per-frame allocations)
  const tmpV0 = new THREE.Vector3();
  const tmpV1 = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const tmpV3 = new THREE.Vector3();
  const bobberWorldA = new THREE.Vector3(-1.04, WATERLINE_Y, 1.66);
  const bobberWorldB = new THREE.Vector3(1.06, WATERLINE_Y, 1.66);
  const gripWorldA = new THREE.Vector3();
  const gripWorldB = new THREE.Vector3();
  const holderWorld = new THREE.Vector3();
  const holderLeftWorld = new THREE.Vector3();
  const bucketWorld = new THREE.Vector3();
  const showcasePos = new THREE.Vector3(0.0, 0.94, 1.78);

  // Timers & Listeners
  let rafId = 0;
  let initRafId = 0;
  let initTimerId: number | null = null;
  let loadingRemoveTimer: number | null = null;
  let remoteExitTimer: number | null = null;
  let pendingModeReqOut: CoopFishingMode | null = null;
  let pendingModeReqIn: CoopFishingMode | null = null;
  let modeReqOutTimer: number | null = null;
  let modeReqInTimer: number | null = null;
  let modeNoticeText = '';
  let modeNoticeTone: 'info' | 'ok' | 'warn' = 'info';
  let modeNoticeTimer: number | null = null;
  const pendingRelays: Array<Record<string, unknown>> = [];
  let lastTs = 0;
  let bubbleATimer: number | null = null;
  let bubbleBTimer: number | null = null;
  let victoryReturnTimer: number | null = null;
  let keydownHandler: ((ev: KeyboardEvent) => void) | null = null;
  let windowDragCleanup: (() => void) | null = null;

  function getCatADisplayName(): string {
    return desktopCfg?.hostNick?.trim() || shortBreedName(catABreed);
  }

  function getCatBDisplayName(): string {
    return desktopCfg?.peerNick?.trim() || shortBreedName(catBBreed);
  }

  function formatModeLabel(mode: CoopFishingMode): string {
    return mode === 'split_assist' ? '分开垂钓' : 'Y型合线';
  }

  function clearModeNotice(): void {
    if (modeNoticeTimer !== null) {
      window.clearTimeout(modeNoticeTimer);
      modeNoticeTimer = null;
    }
    modeNoticeText = '';
    modeNoticeTone = 'info';
  }

  function clearModeReqTimers(): void {
    if (modeReqOutTimer !== null) {
      window.clearTimeout(modeReqOutTimer);
      modeReqOutTimer = null;
    }
    if (modeReqInTimer !== null) {
      window.clearTimeout(modeReqInTimer);
      modeReqInTimer = null;
    }
    clearModeNotice();
  }

  function clearModeReqState(): void {
    clearModeReqTimers();
    pendingModeReqOut = null;
    pendingModeReqIn = null;
    renderModeConsentBar();
  }

  function showDesktopConsentNotice(
    text: string,
    tone: 'info' | 'ok' | 'warn' = 'info',
    ms = 2800,
  ): void {
    if (!desktopCfg || !mounted) return;
    if (pendingModeReqIn || pendingModeReqOut) return;
    if (modeNoticeTimer !== null) {
      window.clearTimeout(modeNoticeTimer);
      modeNoticeTimer = null;
    }
    modeNoticeText = text;
    modeNoticeTone = tone;
    renderModeConsentBar();
    modeNoticeTimer = window.setTimeout(() => {
      modeNoticeTimer = null;
      if (!mounted) return;
      modeNoticeText = '';
      modeNoticeTone = 'info';
      renderModeConsentBar();
    }, ms);
  }

  function renderModeConsentBar(): void {
    if (desktopModeBtnEl) {
      const isSplit = fishingMode === 'split_assist';
      if (desktopCfg && pendingModeReqOut) {
        desktopModeBtnEl.textContent = '⏳ 等同意';
        desktopModeBtnEl.classList.add('is-pending');
        desktopModeBtnEl.title = `正在等待对方同意切换为「${formatModeLabel(pendingModeReqOut)}」`;
      } else {
        desktopModeBtnEl.classList.remove('is-pending');
        desktopModeBtnEl.textContent = isSplit ? '🎣 分开' : '🔗 合线';
        desktopModeBtnEl.title = isSplit
          ? '当前：分开垂钓（经典控条 + 狂按空格帮拉）· 点击请求切回 Y 型合线'
          : '当前：Y 型合线双判定 · 点击请求切到分开垂钓（控条 + 帮拉）';
      }
    }
    if (!modeConsentBarEl || !modeConsentTextEl) return;
    if (!desktopCfg || (!pendingModeReqIn && !pendingModeReqOut && !modeNoticeText)) {
      modeConsentBarEl.classList.remove('visible', 'is-notice-warn', 'is-notice-ok', 'is-notice-info');
      return;
    }
    if (pendingModeReqIn) {
      if (modeNoticeText || modeNoticeTimer !== null) clearModeNotice();
      modeConsentBarEl.classList.remove('is-notice-warn', 'is-notice-ok', 'is-notice-info');
      modeConsentTextEl.textContent = `🔗 好友请求切换为「${formatModeLabel(pendingModeReqIn)}」`;
      modeConsentAcceptBtnEl?.classList.remove('is-hidden');
      modeConsentRejectBtnEl?.classList.remove('is-hidden');
      modeConsentCancelBtnEl?.classList.add('is-hidden');
      modeConsentBarEl.classList.add('visible');
      return;
    }
    if (pendingModeReqOut) {
      if (modeNoticeText || modeNoticeTimer !== null) clearModeNotice();
      modeConsentBarEl.classList.remove('is-notice-warn', 'is-notice-ok', 'is-notice-info');
      modeConsentTextEl.textContent = `⏳ 已请求切换为「${formatModeLabel(pendingModeReqOut)}」，等待对方同意…`;
      modeConsentAcceptBtnEl?.classList.add('is-hidden');
      modeConsentRejectBtnEl?.classList.add('is-hidden');
      modeConsentCancelBtnEl?.classList.remove('is-hidden');
      modeConsentBarEl.classList.add('visible');
      return;
    }
    if (modeNoticeText) {
      modeConsentTextEl.textContent = modeNoticeText;
      modeConsentAcceptBtnEl?.classList.add('is-hidden');
      modeConsentRejectBtnEl?.classList.add('is-hidden');
      modeConsentCancelBtnEl?.classList.add('is-hidden');
      modeConsentBarEl.classList.remove('is-notice-warn', 'is-notice-ok', 'is-notice-info');
      modeConsentBarEl.classList.add(`is-notice-${modeNoticeTone}`, 'visible');
    }
  }

  function requestModeSwitch(next: CoopFishingMode): void {
    if (!desktopCfg?.sendRelay) {
      setFishingMode(next, true, false);
      return;
    }
    if (fishingMode === next) return;
    // If peer already requested this exact mode, clicking dp-mode accepts immediately!
    if (pendingModeReqIn === next) {
      acceptIncomingModeRequest();
      return;
    }
    if (pendingModeReqOut) {
      // Already waiting for response; keep current pending bar visible
      renderModeConsentBar();
      return;
    }
    pendingModeReqOut = next;
    if (modeReqOutTimer !== null) window.clearTimeout(modeReqOutTimer);
    modeReqOutTimer = window.setTimeout(() => {
      modeReqOutTimer = null;
      if (!mounted || !pendingModeReqOut) return;
      pendingModeReqOut = null;
      renderModeConsentBar();
      desktopCfg?.sendRelay?.({ t: 'v_fish_mode_cancel' });
      showDesktopConsentNotice('⏳ 对方暂未回应，已保持当前模式', 'warn', 2800);
      showBubble('A', '⏳ 对方暂未回应切换请求，继续当前模式~', 2400, 'cozy');
    }, 12000);
    renderModeConsentBar();
    desktopCfg.sendRelay?.({ t: 'v_fish_mode_req', mode: next });
  }

  function acceptIncomingModeRequest(): void {
    const target = pendingModeReqIn;
    if (!target) return;
    clearModeReqState();
    desktopCfg?.sendRelay?.({ t: 'v_fish_mode_res', accepted: true, mode: target });
    setFishingMode(target, false, true);
    showDesktopConsentNotice(`✅ 双方已切换为「${formatModeLabel(target)}」`, 'ok', 2400);
    showBubble('A', `✅ 已同意切换为「${formatModeLabel(target)}」~`, 2600, 'victory');
  }

  function rejectIncomingModeRequest(): void {
    const target = pendingModeReqIn;
    if (!target) return;
    clearModeReqState();
    desktopCfg?.sendRelay?.({ t: 'v_fish_mode_res', accepted: false, mode: target });
    showBubble('A', '继续当前垂钓模式吧~', 2200, 'cozy');
  }

  function cancelOutgoingModeRequest(): void {
    if (!pendingModeReqOut) return;
    clearModeReqState();
    desktopCfg?.sendRelay?.({ t: 'v_fish_mode_cancel' });
  }

  function getSeaTheme(id: FishingSceneId): SeaThemePreset {
    return SEA_THEMES.find((s) => s.id === id) ?? SEA_THEMES[0];
  }

  function clearBubbleTimers(): void {
    if (bubbleATimer !== null) {
      window.clearTimeout(bubbleATimer);
      bubbleATimer = null;
    }
    if (bubbleBTimer !== null) {
      window.clearTimeout(bubbleBTimer);
      bubbleBTimer = null;
    }
  }

  function clearVictoryReturnTimer(): void {
    if (victoryReturnTimer !== null) {
      window.clearTimeout(victoryReturnTimer);
      victoryReturnTimer = null;
    }
  }

  function clearVictoryRecordTimer(): void {
    if (victoryRecordTimer !== null) {
      window.clearTimeout(victoryRecordTimer);
      victoryRecordTimer = null;
    }
  }

  function recordCurrentVictoryOnce(
    catchId: FishingCatchId,
    cm: number,
    roundSeq = currentRoundSeq,
  ): void {
    clearVictoryRecordTimer();
    if (pendingVictoryRecord && pendingVictoryRecord.roundSeq === roundSeq) {
      pendingVictoryRecord = null;
    }
    if (roundSeq <= 0 || recordedVictoryForRoundSeq === roundSeq) return;
    const onFishCaught = desktopCfg?.onFishCaught;
    if (!onFishCaught) return;
    const meta = CATCH_META_MAP[catchId];
    const safeCm = meta ? Math.max(meta.minCm, Math.round(cm)) : Math.max(1, Math.round(cm));
    recordedVictoryForRoundSeq = roundSeq;
    try {
      onFishCaught({ catchId, cm: safeCm });
    } catch {
      // keep dual fishing resilient if solo persistence callback throws
    }
  }

  function flushPendingVictoryRecord(): void {
    clearVictoryRecordTimer();
    const pending = pendingVictoryRecord;
    pendingVictoryRecord = null;
    if (!pending) return;
    recordCurrentVictoryOnce(pending.catchId, pending.cm, pending.roundSeq);
  }

  function disposeCatchBundle(): void {
    if (!catchBundle) {
      catchBundleSpecies = null;
      return;
    }
    try {
      catchBundle.dispose();
    } catch {
      // ignore dispose errors
    }
    catchBundle = null;
    catchBundleSpecies = null;
  }

  function ensureActiveCatchModel(catchId: FishingCatchId): void {
    if (!catchGroup) return;
    if (catchBundle && catchBundleSpecies === catchId) return;
    // Always dispose previous catch bundle before replacing so repeated catches never accumulate GPU memory!
    disposeCatchBundle();
    catchBundle = createCatchModelsBundle();
    catchGroup.add(catchBundle.root);
    catchBundle.setActive(catchId);
    catchBundleSpecies = catchId;
  }

  function showBubble(which: 'A' | 'B', text: string, ms = 3200, tone: BubbleTone = 'cozy'): void {
    // Desktop co-op fishing stays visually clean without overlapping chatter bubbles.
    if (desktopCfg) return;
    const el = which === 'A' ? bubbleAEl : bubbleBEl;
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden', 'panic', 'heave', 'victory');
    if (tone !== 'cozy') el.classList.add(tone);

    if (which === 'A') {
      if (bubbleATimer !== null) window.clearTimeout(bubbleATimer);
      bubbleATimer = window.setTimeout(() => {
        el.classList.add('hidden');
        bubbleATimer = null;
      }, ms);
    } else {
      if (bubbleBTimer !== null) window.clearTimeout(bubbleBTimer);
      bubbleBTimer = window.setTimeout(() => {
        el.classList.add('hidden');
        bubbleBTimer = null;
      }, ms);
    }
  }

  function spawnWaterRipple(wx: number, wz: number, alpha = 1.0): void {
    const slot = ripples[rippleCursor % ripples.length];
    rippleCursor += 1;
    slot.x = wx;
    slot.z = wz;
    slot.r = 0.08;
    slot.alpha = alpha;
    slot.active = true;
  }

  function spawnSplash3D(pos: THREE.Vector3, count = 14, color = '#d2f2ff', scaleMul = 1.0): void {
    if (dropPool.length === 0) return;
    const n = Math.min(count, dropPool.length);
    for (let i = 0; i < n; i++) {
      const slot = dropPool[dropCursor % dropPool.length];
      dropCursor += 1;
      slot.mat.color.set(color);
      slot.mat.opacity = 0.94;
      slot.mesh.position.copy(pos);
      slot.mesh.rotation.set(0, 0, 0);
      slot.mesh.scale.setScalar(scaleMul);
      slot.mesh.visible = true;
      const ang = Math.random() * TAU;
      const spd = (0.55 + Math.random() * 1.25) * scaleMul;
      slot.vel.set(
        Math.cos(ang) * spd,
        (1.35 + Math.random() * 1.65) * scaleMul,
        Math.sin(ang) * spd,
      );
      slot.life = 0;
      slot.maxLife = 0.52 + Math.random() * 0.34;
      slot.gravity = 5.2;
      slot.spin = 0;
      slot.baseScale = scaleMul;
      slot.active = true;
    }
  }

  function spawnCelebrationStars3D(pos: THREE.Vector3, gold: boolean): void {
    if (starPool.length === 0) return;
    const cols = gold
      ? ['#ffd43b', '#fff3a1', '#d4f044', '#ff9f43']
      : ['#d4f044', '#7ce8ff', '#ffd43b', '#ff8fb8'];
    for (let i = 0; i < starPool.length; i++) {
      const slot = starPool[starCursor % starPool.length];
      starCursor += 1;
      slot.mat.color.set(cols[i % cols.length]);
      slot.mat.opacity = 1;
      slot.mesh.position.copy(pos);
      slot.mesh.rotation.set(0, 0, 0);
      slot.mesh.scale.setScalar(1.15);
      slot.mesh.visible = true;
      const ang = Math.random() * TAU;
      const spd = 0.85 + Math.random() * 1.65;
      slot.vel.set(Math.cos(ang) * spd, 1.15 + Math.random() * 1.9, Math.sin(ang) * spd);
      slot.life = 0;
      slot.maxLife = 0.82 + Math.random() * 0.5;
      slot.gravity = 2.2;
      slot.spin = 7.5;
      slot.baseScale = 1.15;
      slot.active = true;
    }
  }

  function projectStageWorld(world: THREE.Vector3, out: { x: number; y: number }): void {
    if (!stageCam) {
      out.x = stageW * 0.5;
      out.y = stageH * 0.5;
      return;
    }
    tmpV3.copy(world).project(stageCam);
    out.x = (tmpV3.x * 0.5 + 0.5) * stageW;
    out.y = (-tmpV3.y * 0.5 + 0.5) * stageH;
  }

  // ── Build Layer 1 (Back 3D Ocean + Back Big Sailboat + Mast/Sail + Lantern) ──
  function buildBackScene(clipPlane: THREE.Plane): void {
    backScene = new THREE.Scene();

    const hemi = new THREE.HemisphereLight('#e8f4ff', '#3a2d24', 1.24);
    const key = new THREE.DirectionalLight('#fff5e4', 1.52);
    key.position.set(3.4, 7.2, 5.2);
    const rim = new THREE.DirectionalLight('#7ce8ff', 0.58);
    rim.position.set(-4.2, 3.2, -3.0);
    backScene.add(hemi, key, rim);
    backLights = { hemi, key, rim };

    // 1. Wide 5-Octave Gerstner Ocean Surface (exact KuroCat GLSL ES 1.00 shader scaled wide!)
    const waterGeo = new THREE.CircleGeometry(1.0, 72);
    waterGeo.rotateX(-Math.PI / 2);
    waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uShallowCol: { value: new THREE.Color(0.11, 0.46, 0.75) },
        uMidCol: { value: new THREE.Color(0.02, 0.22, 0.49) },
        uDeepCol: { value: new THREE.Color(0.008, 0.08, 0.24) },
        uCausticCol: { value: new THREE.Color(0.13, 0.32, 0.50) },
        uSkyRefl: { value: new THREE.Color(0.24, 0.52, 0.80) },
        uSunSpec: { value: new THREE.Color(0.92, 0.98, 1.0) },
        uRipple0: { value: new THREE.Vector4(0, 0, 0, 0) },
        uRipple1: { value: new THREE.Vector4(0, 0, 0, 0) },
        uRipple2: { value: new THREE.Vector4(0, 0, 0, 0) },
        uRipple3: { value: new THREE.Vector4(0, 0, 0, 0) },
      },
      vertexShader: `
        uniform float uTime;
        varying vec2 vLocal;
        varying vec3 vWorldPos;
        varying vec4 vClipPos;
        void main() {
          vLocal = position.xz;
          vec3 p = position;
          float wave = sin(p.x * 7.5 + uTime * 2.1) * 0.012 + cos(p.z * 8.5 - uTime * 1.7) * 0.010;
          p.y += wave;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
          vClipPos = gl_Position;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uShallowCol;
        uniform vec3 uMidCol;
        uniform vec3 uDeepCol;
        uniform vec3 uCausticCol;
        uniform vec3 uSkyRefl;
        uniform vec3 uSunSpec;
        uniform vec4 uRipple0;
        uniform vec4 uRipple1;
        uniform vec4 uRipple2;
        uniform vec4 uRipple3;
        varying vec2 vLocal;
        varying vec3 vWorldPos;
        varying vec4 vClipPos;

        float ring(vec4 rip, vec2 wp) {
          if (rip.w <= 0.005) return 0.0;
          float d = length(wp - rip.xy);
          float w = abs(d - rip.z);
          return smoothstep(0.085, 0.0, w) * rip.w;
        }

        // Exact 5-octave criss-crossing Gerstner ocean heightfield from KuroCat Fishing
        float oceanHeight(vec2 p, float t) {
          float h = 0.0;
          h += sin(dot(p, vec2(4.6, 8.2)) - t * 1.45) * 0.34;
          h += sin(dot(p, vec2(-7.4, 5.8)) - t * 1.18 + 1.3) * 0.25;
          h += sin(dot(p, vec2(2.8, -11.5)) + t * 1.62 + 2.4) * 0.16;
          h += sin(dot(p, vec2(12.2, 9.6)) - t * 2.15 + 0.7) * 0.09;
          h += sin(dot(p, vec2(-15.5, -13.2)) + t * 2.55 + 3.1) * 0.05;
          return h;
        }

        void main() {
          float radial = length(vLocal);
          vec2 uv = vLocal;
          float c1 = sin(uv.x * 16.0 + uTime * 2.0 + sin(uv.y * 10.0 - uTime * 1.3));
          float c2 = cos(uv.y * 16.0 - uTime * 1.7 + cos(uv.x * 9.0 + uTime));
          float caustic = smoothstep(0.54, 0.98, (c1 * c2) * 0.5 + 0.5);

          float rSum =
            ring(uRipple0, vWorldPos.xz) +
            ring(uRipple1, vWorldPos.xz) +
            ring(uRipple2, vWorldPos.xz) +
            ring(uRipple3, vWorldPos.xz);

          float ang = atan(uv.y, uv.x);
          float edgeWarp =
            sin(ang * 3.0 + uTime * 0.62) * 0.024 +
            cos(ang * 5.0 - uTime * 0.50) * 0.015;
          float rOpen = radial + edgeWarp;
          if (rOpen > 1.0) discard;

          vec2 wp = vWorldPos.xz * 1.15;
          float eps = 0.048;
          float h0 = oceanHeight(wp, uTime);
          float hx = oceanHeight(wp + vec2(eps, 0.0), uTime);
          float hz = oceanHeight(wp + vec2(0.0, eps), uTime);
          vec3 N = normalize(vec3((h0 - hx) * 2.35, 1.0, (h0 - hz) * 2.35));

          vec3 V = normalize(vec3(0.0, 0.36, 0.93));
          vec3 L = normalize(vec3(0.42, 0.76, 0.48));
          vec3 H = normalize(L + V);

          float ndl = clamp(dot(N, L), 0.0, 1.0);
          float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.8);
          float specTight = pow(max(dot(N, H), 0.0), 64.0);
          float specBroad = pow(max(dot(N, H), 0.0), 14.0);

          float crest = smoothstep(-0.35, 0.55, h0);
          float depthTone = clamp(radial * 0.46 + uv.y * 0.22 + 0.22, 0.0, 1.0);
          vec3 troughCol = mix(uDeepCol * 0.64, uDeepCol, ndl);
          vec3 midOcean = mix(troughCol, uMidCol, smoothstep(0.22, 0.88, ndl * 0.62 + crest * 0.42));
          vec3 sssCol = mix(midOcean, uShallowCol, crest * 0.26 * (1.0 - depthTone * 0.45));
          vec3 col = mix(sssCol, uSkyRefl, fresnel * 0.28);

          col += uCausticCol * caustic * 0.12;
          col += uSunSpec * (specBroad * 0.14 + specTight * 0.88);

          // Lacy seafoam gently kissing our wide 4.70-unit big sailboat hull waterline!
          float foamGrain =
            sin(wp.x * 18.0 + uTime * 1.4) * cos(wp.y * 16.0 - uTime * 1.1) * 0.5 + 0.5;
          float foamDetail =
            sin(wp.x * 29.0 - wp.y * 22.0 + uTime * 1.9) * 0.5 + 0.5;
          float lacyTex = smoothstep(0.32, 0.78, foamGrain * 0.6 + foamDetail * 0.4);

          vec2 hullRel = vec2((vWorldPos.x + 0.10) / 2.24, vWorldPos.z / 0.90);
          float hullDist = length(hullRel);
          float hullEdge = smoothstep(0.14, 0.0, abs(hullDist - (1.02 + h0 * 0.035)));
          float hullFoam = hullEdge * (0.48 + 0.52 * lacyTex) * 0.72;

          float crestFoam = smoothstep(0.56, 0.82, h0) * lacyTex * (1.0 - smoothstep(0.58, 0.92, rOpen)) * 0.20;
          col = mix(col, vec3(0.94, 0.98, 1.0), clamp(hullFoam + crestFoam, 0.0, 0.78));
          col += vec3(0.86, 0.97, 1.0) * clamp(rSum, 0.0, 1.25);

          float edgeFade = 1.0 - smoothstep(0.44, 0.96, rOpen);
          vec2 ndc = vClipPos.xy / max(vClipPos.w, 0.0001);
          float vpFadeX = 1.0 - smoothstep(0.68, 0.97, abs(ndc.x));
          float vpFadeY = 1.0 - smoothstep(0.72, 0.97, abs(ndc.y));
          float vpFade = clamp(vpFadeX * vpFadeY, 0.0, 1.0);
          float softMask = edgeFade * vpFade;
          float alpha = clamp((mix(0.92, 0.78, depthTone) + specTight * 0.18 + rSum * 0.30) * softMask, 0.0, 0.96);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.scale.set(3.22, 1, 2.38);
    waterMesh.position.set(0.0, WATERLINE_Y, 0.56);
    waterMesh.renderOrder = 1;
    backScene.add(waterMesh);

    // 2. Underwater Circling Shadows (1 majestic gliding Manta Ray + 2 circling Fish Shadows)
    const manta = new THREE.Group();
    const mantaMat = new THREE.MeshBasicMaterial({
      color: '#041430',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const mBody = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), mantaMat);
    mBody.scale.set(1.5, 0.22, 1.0);
    manta.add(mBody);
    deepMantaWings = [];
    for (const side of [-1, 1]) {
      const wingShape = new THREE.Shape();
      wingShape.moveTo(0.22, 0);
      wingShape.quadraticCurveTo(0.03, side * 0.46, -0.19, side * 0.56);
      wingShape.quadraticCurveTo(-0.24, side * 0.24, -0.22, 0);
      wingShape.closePath();
      const wingGeo = new THREE.ShapeGeometry(wingShape, 8);
      wingGeo.rotateX(-Math.PI / 2);
      const wing = new THREE.Mesh(wingGeo, mantaMat);
      manta.add(wing);
      deepMantaWings.push(wing);
    }
    const mTail = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.46, 5), mantaMat);
    mTail.rotation.z = Math.PI / 2;
    mTail.position.x = -0.44;
    manta.add(mTail);
    manta.position.set(0.5, WATERLINE_Y - 0.04, 1.15);
    manta.renderOrder = 2;
    deepMantaGroup = manta;
    backScene.add(manta);

    const shMat = new THREE.MeshBasicMaterial({
      color: '#051c30',
      transparent: true,
      opacity: 0.40,
      depthWrite: false,
    });
    const shBodyGeo = new THREE.SphereGeometry(0.13, 10, 8);
    const shTailGeo = new THREE.ConeGeometry(0.075, 0.17, 4);
    fishShadows.length = 0;
    const shadowConfigs = [
      { rx: 1.48, rz: 0.56, speed: 0.42, angle: 0.6, scale: 1.12 },
      { rx: 1.12, rz: 0.48, speed: -0.54, angle: 3.1, scale: 0.90 },
    ];
    for (const cfg of shadowConfigs) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(shBodyGeo, shMat);
      body.scale.set(1.9, 0.26, 0.7);
      const tail = new THREE.Mesh(shTailGeo, shMat);
      tail.rotation.z = -Math.PI / 2;
      tail.scale.set(0.4, 1, 1);
      tail.position.x = -0.25;
      g.add(body, tail);
      g.scale.setScalar(cfg.scale);
      g.position.set(0, WATERLINE_Y - 0.03, 1.12);
      g.renderOrder = 2;
      backScene.add(g);
      fishShadows.push({
        group: g,
        tail,
        angle: cfg.angle,
        speed: cfg.speed,
        rx: cfg.rx,
        rz: cfg.rz,
        tailPhase: cfg.angle * 2,
      });
    }

    // 3. Back Half of the Wide 3D Big Sailboat (Hull Back, Back Gunwale, Teak Floor, 2 Benches, Mast/Sail, Stern Rod Holder & Lantern)
    backBoatGroup = new THREE.Group();

    const backHullGeo = buildBigBoatHullHalfGeo('back');
    const backHullMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: '#ffffff',
      emissiveIntensity: 0.08,
      roughness: 0.34,
      metalness: 0.03,
      side: THREE.DoubleSide,
      clippingPlanes: [clipPlane],
    });
    backBoatGroup.add(new THREE.Mesh(backHullGeo, backHullMat));

    const gunwaleMat = new THREE.MeshStandardMaterial({
      color: '#8f4f24',
      roughness: 0.56,
      metalness: 0.06,
    });
    const teakMat = new THREE.MeshStandardMaterial({
      color: '#b97e48',
      roughness: 0.76,
      side: THREE.DoubleSide,
    });
    const teakDarkMat = new THREE.MeshStandardMaterial({ color: '#7d4d24', roughness: 0.82 });
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#fbbf24',
      roughness: 0.28,
      metalness: 0.72,
    });
    const ropeMat = new THREE.MeshStandardMaterial({ color: '#f3e5c3', roughness: 0.86 });

    // Back mahogany gunwale cap rail (stern -> bow along -hw)
    const backRailPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const st = evalBigBoatStation(i / 40);
      backRailPts.push(new THREE.Vector3(st.x, st.sheer, -st.hw));
    }
    const backRailCurve = new THREE.CatmullRomCurve3(backRailPts, false);
    const backRailMesh = new THREE.Mesh(
      new THREE.TubeGeometry(backRailCurve, 56, 0.048, 8, false),
      gunwaleMat,
    );
    backBoatGroup.add(backRailMesh);

    // Warm teak interior cockpit floor deck (inset cleanly inside hull bilge)
    const deckShape = new THREE.Shape();
    for (let i = 4; i <= 38; i++) {
      const st = evalBigBoatStation(i / 44);
      const iz = Math.max(0.05, st.hw * 0.62);
      if (i === 4) deckShape.moveTo(st.x, iz);
      else deckShape.lineTo(st.x, iz);
    }
    for (let i = 38; i >= 4; i--) {
      const st = evalBigBoatStation(i / 44);
      const iz = Math.max(0.05, st.hw * 0.62);
      deckShape.lineTo(st.x, -iz);
    }
    deckShape.closePath();
    const deckGeo = new THREE.ShapeGeometry(deckShape, 24);
    deckGeo.rotateX(Math.PI / 2);
    const deckMesh = new THREE.Mesh(deckGeo, teakMat);
    deckMesh.position.y = 0.02;
    backBoatGroup.add(deckMesh);

    // Dark teak plank seam lines across the wide deck
    for (let k = -2; k <= 2; k++) {
      const seamLen = 3.15 - Math.abs(k) * 0.32;
      const seam = new THREE.Mesh(new THREE.BoxGeometry(seamLen, 0.01, 0.018), teakDarkMat);
      seam.position.set(-0.08, 0.028, k * 0.18);
      backBoatGroup.add(seam);
    }

    // TWO Spacious Wooden Cross-Benches (Left Captain bench at x = -0.68, Right Mate bench at x = +0.68)
    for (const bx of [CAT_A_SEAT_X, CAT_B_SEAT_X]) {
      const u = clamp((BOAT_STERN_X - bx) / BOAT_LENGTH, 0.1, 0.9);
      const st = evalBigBoatStation(u);
      const safeSpan = Math.max(0.36, st.hw * 1.48);
      const bench = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.044, safeSpan), teakMat);
      bench.position.set(bx, 0.14, 0);
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.016, safeSpan * 0.98), teakDarkMat);
      trim.position.set(bx, 0.115, 0);
      backBoatGroup.add(bench, trim);
    }

    // Bow foredeck shelf & stern bench shelf
    for (const sx of [-1.62, 1.56]) {
      const u = clamp((BOAT_STERN_X - sx) / BOAT_LENGTH, 0.08, 0.92);
      const st = evalBigBoatStation(u);
      const safeSpan = Math.max(0.3, st.hw * 1.32);
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, safeSpan), teakMat);
      shelf.position.set(sx, 0.22, 0);
      backBoatGroup.add(shelf);
    }

    // Coiled Anchor Rope on Right Stern Shelf
    const coilGroup = new THREE.Group();
    for (let r = 0; r < 3; r++) {
      const loop = new THREE.Mesh(
        new THREE.TorusGeometry(0.12 - r * 0.028, 0.018, 7, 16),
        ropeMat,
      );
      loop.rotation.x = Math.PI / 2;
      loop.position.y = 0.02 + r * 0.01;
      coilGroup.add(loop);
    }
    coilGroup.position.set(1.62, 0.24, -0.26);
    backBoatGroup.add(coilGroup);

    // Right Stern Wooden Rod-Holder Rack (where rodB parks upright during radish_pull!)
    const holderGroup = new THREE.Group();
    holderGroup.position.copy(ROD_HOLDER_LOCAL);
    holderGroup.rotation.set(0.12, 0, -0.44);
    const holderPost = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.08), gunwaleMat);
    holderPost.position.set(-0.04, -0.02, 0);
    const holderSleeve = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.068, 0.24, 14),
      teakDarkMat,
    );
    holderSleeve.position.y = 0.08;
    const holderRim = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.012, 8, 18), brassMat);
    holderRim.rotation.x = Math.PI / 2;
    holderRim.position.y = 0.195;
    const holderHole = new THREE.Mesh(
      new THREE.CircleGeometry(0.048, 14),
      new THREE.MeshBasicMaterial({ color: '#140c06' }),
    );
    holderHole.rotation.x = -Math.PI / 2;
    holderHole.position.y = 0.202;
    holderGroup.add(holderPost, holderSleeve, holderRim, holderHole);
    backBoatGroup.add(holderGroup);

    // Cozy Swaying Warm Brass Stern Lantern on Curved Mahogany Post (right stern x = +1.82)
    const lanternPostGroup = new THREE.Group();
    lanternPostGroup.position.set(1.82, 0.24, -0.34);
    const postCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.04, 0.62, 0),
      new THREE.Vector3(0.02, 1.12, 0.04),
      new THREE.Vector3(-0.18, 1.24, 0.10),
    ]);
    const postMesh = new THREE.Mesh(new THREE.TubeGeometry(postCurve, 20, 0.032, 8, false), gunwaleMat);
    const postCap = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), brassMat);
    postCap.position.set(-0.18, 1.24, 0.10);
    lanternPostGroup.add(postMesh, postCap);

    lanternPivot = new THREE.Group();
    lanternPivot.position.set(-0.18, 1.21, 0.10);
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.11, 6), brassMat);
    chain.position.y = -0.055;
    const capTop = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.075, 10), brassMat);
    capTop.position.y = -0.12;
    lanternGlassMat = new THREE.MeshStandardMaterial({
      color: '#fef3c7',
      emissive: '#f59e0b',
      emissiveIntensity: 0.72,
      roughness: 0.2,
    });
    const glassBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.056, 0.15, 10),
      lanternGlassMat,
    );
    glassBody.position.y = -0.22;
    const capBot = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.062, 0.032, 10), brassMat);
    capBot.position.y = -0.305;
    lanternHaloMat = new THREE.MeshBasicMaterial({
      color: '#fde68a',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.155, 12, 10), lanternHaloMat);
    halo.position.y = -0.22;
    lanternLight = new THREE.PointLight('#fbbf24', 0.45, 3.6);
    lanternLight.position.set(0, -0.22, 0.15);
    lanternPivot.add(chain, capTop, glassBody, capBot, halo, lanternLight);
    lanternPostGroup.add(lanternPivot);
    backBoatGroup.add(lanternPostGroup);

    // Grand Bow Mast + Lower Boom + Billowing Cream Mainsail (real kurocatSailIconUrl!) + Waving Crimson Pennant
    const mastGroup = new THREE.Group();
    const mastH = 2.08;
    const mastPole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.040, mastH, 10),
      gunwaleMat,
    );
    mastPole.position.y = mastH * 0.5;
    const mastTip = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), brassMat);
    mastTip.position.y = mastH + 0.02;

    const sailW = 1.08;
    const sailH = 1.52;
    const boomY = 0.40;
    const roachExp = 0.78;
    const boomSpar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.020, 0.025, sailW + 0.08, 8),
      gunwaleMat,
    );
    boomSpar.rotation.z = Math.PI / 2;
    boomSpar.position.set(-(sailW * 0.5), boomY, 0);
    mastGroup.add(mastPole, mastTip, boomSpar);

    // Billowing triangular cream mainsail extending LEFT from bow mast (zero overlap with Cat A!)
    sailGeo = new THREE.PlaneGeometry(sailW, sailH, 14, 16);
    const sPos = sailGeo.getAttribute('position');
    const sUv = sailGeo.getAttribute('uv');
    for (let i = 0; i < sPos.count; i++) {
      const rawX = sPos.getX(i);
      const rawY = sPos.getY(i);
      const v = clamp((rawY + sailH * 0.5) / sailH, 0, 1);
      const u = clamp((sailW * 0.5 - rawX) / sailW, 0, 1);
      const widthAtV = sailW * Math.pow(Math.max(0, 1 - v), roachExp);
      const nx = -u * widthAtV;
      const ny = boomY + v * sailH;
      const billow = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.24;
      sPos.setXYZ(i, nx, ny, billow);
      if (sUv) {
        sUv.setXY(i, clamp(1 + nx / sailW, 0, 1), v);
      }
    }
    sailGeo.computeVertexNormals();
    sailBasePos = new Float32Array(sPos.array as Float32Array);

    const texW = 382;
    const texH = 502;
    sailCanvasEl = document.createElement('canvas');
    sailCanvasEl.width = texW;
    sailCanvasEl.height = texH;
    const sCtx = sailCanvasEl.getContext('2d');
    const paintSailCanvas = (iconImg?: HTMLImageElement | null) => {
      if (!sCtx) return;
      const bg = sCtx.createLinearGradient(0, 0, texW, texH);
      bg.addColorStop(0, '#ffffff');
      bg.addColorStop(0.65, '#f9fbff');
      bg.addColorStop(1, '#eef3fa');
      sCtx.fillStyle = bg;
      sCtx.fillRect(0, 0, texW, texH);

      sCtx.strokeStyle = 'rgba(148, 163, 184, 0.15)';
      sCtx.lineWidth = 1.5;
      for (const yLine of [140, 278, 412]) {
        sCtx.beginPath();
        sCtx.moveTo(0, yLine);
        sCtx.lineTo(texW, yLine);
        sCtx.stroke();
      }

      // Classic KuroCat crimson + navy nautical stripes along lower sail
      sCtx.fillStyle = '#e03b49';
      sCtx.fillRect(0, 442, texW, 24);
      sCtx.fillStyle = '#1e3a5f';
      sCtx.fillRect(0, 466, texW, 12);

      if (iconImg && iconImg.complete && iconImg.naturalWidth > 0) {
        const iconSize = 212;
        const ix = 374 - iconSize;
        const iy = 436 - iconSize;
        const r = iconSize * 0.22;
        const sw = iconImg.naturalWidth;
        const sh = iconImg.naturalHeight;
        const srcX = sw * 0.085;
        const srcY = sh * 0.09;
        const srcW = sw * 0.83;
        const srcH = sh * 0.83;

        sCtx.save();
        sCtx.shadowColor = 'rgba(15, 23, 42, 0.16)';
        sCtx.shadowBlur = 10;
        sCtx.shadowOffsetY = 3;
        sCtx.fillStyle = '#fff9ee';
        sCtx.beginPath();
        traceRoundRectPath(sCtx, ix, iy, iconSize, iconSize, r);
        sCtx.fill();
        sCtx.restore();

        sCtx.save();
        sCtx.beginPath();
        traceRoundRectPath(sCtx, ix, iy, iconSize, iconSize, r);
        sCtx.clip();
        sCtx.imageSmoothingEnabled = true;
        sCtx.imageSmoothingQuality = 'high';
        sCtx.drawImage(iconImg, srcX, srcY, srcW, srcH, ix, iy, iconSize, iconSize);
        sCtx.restore();

        sCtx.save();
        sCtx.strokeStyle = 'rgba(120, 98, 72, 0.28)';
        sCtx.lineWidth = 2.2;
        sCtx.beginPath();
        traceRoundRectPath(sCtx, ix + 1, iy + 1, iconSize - 2, iconSize - 2, r - 1);
        sCtx.stroke();
        sCtx.restore();
      }
    };
    paintSailCanvas(null);

    sailTex = new THREE.CanvasTexture(sailCanvasEl);
    sailTex.colorSpace = THREE.SRGBColorSpace;
    sailTex.minFilter = THREE.LinearFilter;
    sailTex.generateMipmaps = false;
    sailTex.needsUpdate = true;

    if (typeof Image !== 'undefined') {
      const iconImg = new Image();
      iconImg.decoding = 'async';
      sailIconImg = iconImg;
      iconImg.onload = () => {
        if (!sailTex || sailIconImg !== iconImg) return;
        paintSailCanvas(iconImg);
        sailTex.needsUpdate = true;
        iconImg.onload = null;
        sailIconImg = null;
      };
      iconImg.src = kurocatSailIconUrl;
      if (iconImg.complete && iconImg.naturalWidth > 0) {
        paintSailCanvas(iconImg);
        sailTex.needsUpdate = true;
        iconImg.onload = null;
        sailIconImg = null;
      }
    }

    const sailMat = new THREE.MeshStandardMaterial({
      map: sailTex,
      emissive: '#ffffff',
      emissiveMap: sailTex,
      emissiveIntensity: 0.24,
      roughness: 0.42,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    mastGroup.add(new THREE.Mesh(sailGeo, sailMat));

    // Forestay white rigging line hugging the sail's curving leech
    const stayPts: THREE.Vector3[] = [];
    for (let s = 0; s <= 12; s++) {
      const v = s / 12;
      const wv = sailW * Math.pow(Math.max(0, 1 - v), roachExp);
      stayPts.push(new THREE.Vector3(-wv - 0.02, boomY + v * sailH, 0.02 + (1 - v) * 0.02));
    }
    const stayLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(stayPts),
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.88 }),
    );
    mastGroup.add(stayLine);

    // Waving Crimson Masthead Pennant fluttering proudly at the top of the mast!
    pennantGeo = new THREE.PlaneGeometry(0.46, 0.14, 10, 2);
    const pPos = pennantGeo.getAttribute('position');
    for (let i = 0; i < pPos.count; i++) {
      const rx = pPos.getX(i); // -0.23..+0.23
      const ry = pPos.getY(i); // -0.07..+0.07
      const u = clamp((rx + 0.23) / 0.46, 0, 1); // 0 at mast -> 1 at sharp fluttering tip
      pPos.setXYZ(i, u * 0.46, ry * (1 - u * 0.88), 0);
    }
    pennantGeo.computeVertexNormals();
    pennantBasePos = new Float32Array(pPos.array as Float32Array);
    const pennantMesh = new THREE.Mesh(
      pennantGeo,
      new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#991b1b',
        emissiveIntensity: 0.22,
        roughness: 0.45,
        side: THREE.DoubleSide,
      }),
    );
    pennantMesh.position.set(0.02, mastH - 0.08, 0.01);
    mastGroup.add(pennantMesh);

    mastGroup.position.set(-1.46, 0.16, -0.32);
    mastGroup.rotation.set(0.02, 0.10, 0.03);
    backBoatGroup.add(mastGroup);

    backScene.add(backBoatGroup);
  }

  // ── Build Layer 3 (Front 3D Big Sailboat + 2 Lifebuoys + Bucket + 2 Rods + 3D Catch + Particles) ──
  function buildFrontScene(clipPlane: THREE.Plane): void {
    frontScene = new THREE.Scene();

    const hemi = new THREE.HemisphereLight('#f2f8ff', '#4b3b30', 1.38);
    const key = new THREE.DirectionalLight('#fff8eb', 1.62);
    key.position.set(3.2, 6.8, 5.4);
    const frontFill = new THREE.DirectionalLight('#fff5eb', 0.68);
    frontFill.position.set(-2.2, 1.8, 6.0);
    const rim = new THREE.DirectionalLight('#7ce8ff', 0.62);
    rim.position.set(-4.2, 3.2, -3.0);
    frontScene.add(hemi, key, frontFill, rim);
    frontLights = { hemi, key, rim };

    frontBoatGroup = new THREE.Group();

    // 1. Front Half of Wide 3D Big Sailboat Hull (cleanly clips at waterline & tucks both cats inside!)
    const frontHullGeo = buildBigBoatHullHalfGeo('front');
    const frontHullMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: '#ffffff',
      emissiveIntensity: 0.08,
      roughness: 0.34,
      metalness: 0.03,
      side: THREE.DoubleSide,
      clippingPlanes: [clipPlane],
    });
    frontBoatGroup.add(new THREE.Mesh(frontHullGeo, frontHullMat));

    // Front mahogany gunwale cap rail + seamless bow & stern caps
    const gunwaleMat = new THREE.MeshStandardMaterial({
      color: '#8f4f24',
      roughness: 0.56,
      metalness: 0.06,
    });
    const frontRailPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const st = evalBigBoatStation(i / 40);
      frontRailPts.push(new THREE.Vector3(st.x, st.sheer, st.hw));
    }
    const frontRailCurve = new THREE.CatmullRomCurve3(frontRailPts, false);
    const frontRailMesh = new THREE.Mesh(
      new THREE.TubeGeometry(frontRailCurve, 56, 0.048, 8, false),
      gunwaleMat,
    );
    frontBoatGroup.add(frontRailMesh);

    const bowSt = evalBigBoatStation(1);
    const sternSt = evalBigBoatStation(0);
    const tipGeo = new THREE.SphereGeometry(0.052, 10, 8);
    const bowCap = new THREE.Mesh(tipGeo, gunwaleMat);
    bowCap.position.set(bowSt.x, bowSt.sheer, 0);
    const sternCap = new THREE.Mesh(tipGeo, gunwaleMat);
    sternCap.position.set(sternSt.x, sternSt.sheer, 0);
    frontBoatGroup.add(bowCap, sternCap);

    // 2. TWO Plump 3D Red-and-White 4-Section Lifebuoys (bow + stern freeboard, 100% above waterline!)
    const buoyBow = buildLifebuoy3D();
    buoyBow.position.set(-1.35, 0.38, 0.72);
    buoyBow.rotation.set(-0.18, -0.34, 0.06);
    frontBoatGroup.add(buoyBow);

    const buoyStern = buildLifebuoy3D();
    buoyStern.position.set(1.28, 0.36, 0.88);
    buoyStern.rotation.set(-0.18, 0.28, -0.06);
    frontBoatGroup.add(buoyStern);

    // 3. Wooden Fish Bucket near Bow Cockpit with 3 Peeking Fish Tails!
    bucketGroup = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: '#b97d48', roughness: 0.78 });
    const hoop = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.38,
      metalness: 0.65,
    });
    const innerWater = new THREE.MeshStandardMaterial({
      color: '#0284c7',
      roughness: 0.25,
      metalness: 0.15,
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.34, 16), wood);
    body.position.y = 0.17;
    const h1 = new THREE.Mesh(new THREE.TorusGeometry(0.206, 0.015, 8, 22), hoop);
    h1.rotation.x = Math.PI / 2;
    h1.position.y = 0.26;
    const h2 = new THREE.Mesh(new THREE.TorusGeometry(0.184, 0.015, 8, 22), hoop);
    h2.rotation.x = Math.PI / 2;
    h2.position.y = 0.11;
    const bWater = new THREE.Mesh(new THREE.CircleGeometry(0.20, 16), innerWater);
    bWater.rotation.x = -Math.PI / 2;
    bWater.position.y = 0.315;
    bucketGroup.add(body, h1, h2, bWater);

    bucketFishTails = [];
    const tailColors = ['#7cc4fa', '#f28b78', '#ffd43b'];
    const tailGeo = new THREE.ConeGeometry(0.068, 0.145, 4);
    for (let i = 0; i < 3; i++) {
      const tail = new THREE.Mesh(
        tailGeo,
        new THREE.MeshStandardMaterial({ color: tailColors[i], roughness: 0.42 }),
      );
      tail.position.set((i - 1) * 0.074, 0.365, (i % 2 === 0 ? 1 : -1) * 0.032);
      tail.rotation.z = (i - 1) * 0.24 + Math.PI;
      tail.scale.set(1.12, 1.0, 0.36);
      tail.visible = false;
      bucketGroup.add(tail);
      bucketFishTails.push(tail);
    }
    bucketGroup.position.copy(BUCKET_LOCAL);
    bucketGroup.scale.setScalar(0.92);
    frontBoatGroup.add(bucketGroup);

    frontScene.add(frontBoatGroup);

    // 4. Dual Real 3D TaperTube3D Fishing Rods + Shared 3D Y-Rig Line & Center Bobber!
    rodA = new FishingRod3DRig(-1, '#439dc2', '#d4f044');
    rodB = new FishingRod3DRig(1, '#3ba8c4', '#fbbf24');
    sharedYRope = new SharedYRopeRig3D();
    frontScene.add(rodA.root, rodB.root, sharedYRope.root);

    // 5. Real KuroCat 3D Catch Showcase Group (bundle created lazily per catch & disposed between catches)
    disposeCatchBundle();
    catchGroup = new THREE.Group();
    catchGroup.visible = false;
    frontScene.add(catchGroup);

    // 6. Zero-Allocation 3D Water Droplet & Golden Celebration Star Particle Pools
    dropPool.length = 0;
    starPool.length = 0;
    const dropGeo = new THREE.SphereGeometry(0.034, 7, 6);
    const starGeo = new THREE.OctahedronGeometry(0.055, 0);
    const initPool = (count: number, geo: THREE.BufferGeometry, target: Particle3D[]) => {
      for (let i = 0; i < count; i++) {
        const mat = new THREE.MeshBasicMaterial({
          color: '#d2f2ff',
          transparent: true,
          opacity: 0.92,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.visible = false;
        frontScene!.add(mesh);
        target.push({
          mesh,
          mat,
          vel: new THREE.Vector3(),
          life: 0,
          maxLife: 0.6,
          gravity: 5.0,
          spin: 0,
          baseScale: 1,
          active: false,
        });
      }
    };
    initPool(48, dropGeo, dropPool);
    initPool(26, starGeo, starPool);
  }

  // ── UI Sync Helpers ─────────────────────────────────────────────────────
  function getDesktopWaitingHint(): string {
    return fishingMode === 'split_assist'
      ? '🎣 分开垂钓中，静候咬钩…'
      : '🎣 垂钓中，静候鱼儿咬钩…';
  }

  function clearAutoRecastTimer(): void {
    if (autoRecastTimer !== null) {
      window.clearTimeout(autoRecastTimer);
      autoRecastTimer = null;
    }
  }

  function scheduleAutoDesktopCast(delayMs = 600): void {
    clearAutoRecastTimer();
    if (
      !mounted ||
      !stageReady ||
      !desktopCfg ||
      demoPhase !== 'side_by_side' ||
      desktopCastWaitActive ||
      activeCatchManualLocked
    ) {
      return;
    }
    const scheduledGen = mountGen;
    autoRecastTimer = window.setTimeout(() => {
      autoRecastTimer = null;
      if (
        !mounted ||
        scheduledGen !== mountGen ||
        exitScheduled ||
        !stageReady ||
        !desktopCfg ||
        demoPhase !== 'side_by_side' ||
        desktopCastWaitActive ||
        activeCatchManualLocked
      ) {
        return;
      }
      if (desktopCfg.sendRelay) {
        if (desktopCfg.role === 'guest') {
          playDesktopCastFx(true);
          desktopCastWaitActive = true;
          desktopCastWaitIsCaster = false;
          desktopCastWaitElapsed = 0;
          desktopCastWaitTargetSec = 14.5;
          desktopCastPreNibbleDone = false;
          desktopCastPreNibbleDip = 0;
          desktopCastWaitMode = fishingMode;
          showDesktopConsentNotice(getDesktopWaitingHint(), 'info', 2400);
          updatePhaseUi();
        } else {
          triggerDesktopCast(true);
        }
      } else {
        triggerDesktopCast(true);
      }
    }, Math.max(0, delayMs));
  }

  function clearDesktopCastWait(refreshUi = false): void {
    desktopCastWaitActive = false;
    desktopCastWaitElapsed = 0;
    desktopCastWaitTargetSec = 0;
    desktopCastWaitIsCaster = false;
    desktopCastPreNibbleDone = false;
    desktopCastPreNibbleDip = 0;
    desktopCastWaitMode = fishingMode;
    if (refreshUi) {
      updatePhaseUi();
    }
  }

  function updateBoatChip(): void {
    if (!boatChipEl) return;
    if (demoPhase === 'side_by_side' && desktopCastWaitActive) {
      boatChipEl.textContent = getDesktopWaitingHint();
      return;
    }
    const nameA = getCatADisplayName();
    const nameB = getCatBDisplayName();
    if (fishingMode === 'split_assist') {
      if (demoPhase === 'big_bite' || demoPhase === 'radish_pull') {
        const biterName = splitActiveBiter === 'A' ? nameA : nameB;
        const helperName = splitActiveBiter === 'A' ? nameB : nameA;
        boatChipEl.textContent = `🎣 分开垂钓 · ${biterName} 经典控条 × ${helperName} 狂按空格帮拉！`;
      } else if (demoPhase === 'ssr_victory') {
        boatChipEl.textContent = `🏆 齐心拉上来啦！${nameA} × ${nameB} 帮拉 ${assistMashCount} 次！`;
      } else if (demoPhase === 'fight_failed') {
        boatChipEl.textContent = `💦 经典判定归零，鱼脱钩溜走啦！再来一竿！`;
      } else {
        boatChipEl.textContent = `⛵ 分开垂钓 · ${nameA} × ${nameB} 各自甩竿（谁上钩谁控条，另一人狂按空格帮拉）`;
      }
      return;
    }
    if (demoPhase === 'big_bite' || demoPhase === 'radish_pull') {
      boatChipEl.textContent = `⛵ 谦一号大帆船 · ${nameA} × ${nameB} Y 型合线双判定中！`;
    } else if (demoPhase === 'ssr_victory') {
      boatChipEl.textContent = `🏆 双人过关！${nameA} 与 ${nameB} 各自获得一条鱼！`;
    } else if (demoPhase === 'fight_failed') {
      boatChipEl.textContent = `💦 有人没过判定，合线跑鱼啦！再来一竿！`;
    } else {
      boatChipEl.textContent = `⛵ Y 型双竿合一 · 船长 ${nameA} × 搭档 ${nameB}（咬钩后各自过判定，双过各得鱼）`;
    }
  }

  function syncModeUi(): void {
    const isSplit = fishingMode === 'split_assist';
    for (const btn of modeButtons) {
      btn.classList.toggle('active', btn.dataset.fmode === fishingMode);
    }
    for (const btn of biterButtons) {
      btn.classList.toggle('active', btn.dataset.biter === splitBiterPref);
    }
    biterRowEl?.classList.toggle('is-hidden', !isSplit);
    if (topTitleEl) {
      topTitleEl.textContent = isSplit
        ? '🎣 双猫同船 3D 大帆船 · 分开垂钓（控条 + 狂按空格帮拉）'
        : '🎣 双猫同船 3D 大帆船 · Y 型双竿合线双判定';
    }
    if (topHintEl) {
      topHintEl.textContent = isSplit
        ? '两根鱼竿分开各钓各的 · 谁上钩谁过经典绿条判定，另一人狂按空格帮他加速拉上来！'
        : '双竿默认合成一条主线 · 双方实时互看判定条，但只能操作自己 · 合拍 ×1.35 + E 键分力救人';
    }
    if (ruleBoxBodyEl) {
      ruleBoxBodyEl.innerHTML = isSplit
        ? `<b>分开垂钓</b> 左右各自甩竿入水，保留原版独立双浮漂<br/><b>经典控条</b> 上钩的一方过原版竖向玻璃管绿条判定<br/><b>💪 狂按帮拉</b> 另一人<b>狂按 Space / 点击</b>蓄拉劲，最高 <b>×1.60 提速 + 每敲稳条</b>帮他拉上来！`
        : `<b>Y 型合线</b> 双竿合一，<b>互看单控</b>，双双 100% 各自得鱼（任一归零跑鱼）<br/><b>✨ 合拍加成</b> 两人同时框住「?」时金光共振，<b>两边进度 ×1.35</b>！<br/><b>⚡ 分力救人</b> 对方低于 <b>38%</b> 时按住 <b>E / 分力键</b>，消耗自己进度拉队友一把！`;
    }
    if (btnResetEl) {
      btnResetEl.textContent = isSplit ? '🎣 重新甩竿' : '🎣 重置合线';
    }
    renderModeConsentBar();
    syncPartnerModeUi();
    if (catchLog.length === 0) renderCatchLog();
    updatePhaseUi();
  }

  function setFishingMode(next: CoopFishingMode, announce = true, fromRemote = false): void {
    if (fishingMode === next) return;
    fishingMode = next;
    enterSideBySide(false);
    syncModeUi();
    if (!fromRemote && desktopCfg?.sendRelay) {
      desktopCfg.sendRelay({ t: 'v_fish_mode', mode: next });
    }
    if (announce) {
      if (next === 'split_assist') {
        showBubble('A', '🎣 切换分开垂钓！各自甩竿，谁上钩另一只狂按空格帮拉！', 3000, 'cozy');
        showBubble('B', '💪 没问题！你控条我帮拉，我上钩你狂敲空格！', 3000, 'cozy');
      } else {
        showBubble('A', '🔗 切回 Y 型双竿合线！同步框鱼享合拍 ×1.35~', 3000, 'cozy');
        showBubble('B', '⚡ 危急时记得按 E 互相分力救援哦！', 3000, 'cozy');
      }
    }
  }

  function updateNextRareLabel(): void {
    if (!sidebarBigFishBtnEl) return;
    const nextId = RARE_CATCH_CYCLE[rareSeq % RARE_CATCH_CYCLE.length];
    const meta = CATCH_META_MAP[nextId];
    sidebarBigFishBtnEl.textContent = `🐋 触发稀有鱼咬钩（${meta.emoji} ${meta.name}）`;
  }

  function syncPartnerModeUi(): void {
    for (const btn of partnerButtons) {
      btn.classList.toggle('active', btn.dataset.partner === partnerMode);
    }
    if (partnerHintEl) {
      if (fishingMode === 'split_assist') {
        if (splitBiterPref === 'B') {
          partnerHintEl.textContent = '搭档上钩：右猫控经典绿条（只读观战）· 你狂按 Space / 点击舞台帮他拉上来！';
        } else if (partnerMode === 'dual_keys') {
          partnerHintEl.textContent = '你上钩：按住 A / Space 控经典绿条 · 右猫狂按 L / Enter 帮你拉上来！';
        } else if (partnerMode === 'ai_chaotic') {
          partnerHintEl.textContent = '你上钩：按住 A / Space 控经典绿条 · 坑货队友会摸鱼慢敲（感受单扛压力）';
        } else {
          partnerHintEl.textContent = '你上钩：按住 A / Space / 鼠标控经典绿条 · 搭档 AI 狂按空格帮你加速拉上来！';
        }
      } else if (partnerMode === 'dual_keys') {
        partnerHintEl.textContent = '双键调试：左猫 A / Space · 右猫 L / Enter · E 键可分力救队友';
      } else if (partnerMode === 'ai_chaotic') {
        partnerHintEl.textContent = '左猫 A / Space / 鼠标 · 坑货队友掉到 38% 以下时按住 E 或下方按钮分力救他！';
      } else {
        partnerHintEl.textContent = '左猫 A / Space / 鼠标 · 同步框鱼享合拍 ×1.35，危急时双方可按 E 互救！';
      }
    }
  }

  function syncDifficultyUi(): void {
    for (const btn of diffButtons) {
      btn.classList.toggle('active', btn.dataset.diff === fightDifficulty);
    }
  }

  function updatePullUi(): void {
    const canControlB = !desktopCfg && partnerMode === 'dual_keys';

    // ── Mode 2 HUD: 分开垂钓 · 经典控条 + 另一人狂按空格帮拉 ──
    if (fishingMode === 'split_assist') {
      const youAreBiter = splitActiveBiter === 'A';
      const catcher = youAreBiter ? judgeA : judgeB;
      const catcherPct = Math.round(clamp(catcher.progress * 100, 0, 100));
      const assistPct = Math.round(clamp(assistPower * 100, 0, 100));
      const multStr = (0.85 + assistPower * 0.75).toFixed(2);
      radishProgress = catcher.progress;

      if (pullLabelEl) pullLabelEl.textContent = youAreBiter ? '🎮 你的控条进度' : '👀 搭档控条进度';
      if (pullPctEl) pullPctEl.textContent = `${catcherPct}%`;
      if (pullFillEl) pullFillEl.style.width = `${catcherPct}%`;
      if (centerProgBLabelEl) centerProgBLabelEl.textContent = youAreBiter ? '💪 搭档帮拉拉劲' : '🔥 你的帮拉拉劲';
      if (escapeFillEl) escapeFillEl.style.width = `${assistPct}%`;
      if (escapePctEl) escapePctEl.textContent = `${assistPct}%`;
      if (sideMeterFillEl) sideMeterFillEl.style.width = `${catcherPct}%`;
      if (sideMeterValEl) sideMeterValEl.textContent = `${catcherPct}%`;

      const inDanger = !catcher.passed && catcher.progress < 0.22;
      pullHudEl?.classList.toggle('is-danger', inDanger);
      pullHudEl?.classList.toggle('is-finish', assistPower >= 0.65 && !inDanger);

      if (fishDirPillEl) {
        fishDirPillEl.classList.remove('is-dive', 'is-finish', 'is-sync', 'is-lend');
        if (assistPower >= 0.60) {
          fishDirPillEl.classList.add('is-sync');
          fishDirPillEl.textContent = `🔥 帮拉爆表！拉鱼加速 ×${multStr}`;
        } else if (assistPower >= 0.22) {
          fishDirPillEl.classList.add('is-finish');
          fishDirPillEl.textContent = `💪 帮拉助力中 ×${multStr} (${assistMashCount}敲)`;
        } else {
          fishDirPillEl.textContent = youAreBiter ? '🎣 经典控条！等搭档帮拉' : '🚨 快狂按 Space 帮拉！';
        }
      }

      if (lendBtnEl) {
        lendBtnEl.classList.remove('is-ready', 'is-active', 'is-receiving');
        if (!youAreBiter) {
          lendBtnEl.disabled = false;
          lendBtnEl.classList.add(assistImpulse > 0.25 ? 'is-active' : 'is-ready');
          lendBtnEl.textContent = `💪 狂按空格帮拉 (${assistMashCount}敲 · ×${multStr})`;
        } else {
          lendBtnEl.disabled = true;
          if (assistPower >= 0.35) {
            lendBtnEl.classList.add('is-receiving');
            lendBtnEl.textContent = `💪 搭档狂按帮拉中 (${assistMashCount} 敲 · ×${multStr})`;
          } else {
            lendBtnEl.textContent = '🎣 稳住经典绿条，搭档蓄力帮拉中…';
          }
        }
      }

      if (desktopActionPillEl) {
        desktopActionPillEl.classList.remove('visible', 'is-ready', 'is-active', 'is-receiving');
        if (desktopCfg && demoPhase === 'radish_pull' && !youAreBiter) {
          desktopActionPillEl.classList.add('visible', assistImpulse > 0.25 ? 'is-active' : 'is-ready');
          desktopActionPillEl.textContent =
            assistMashCount > 0
              ? `💪 狂按空格帮拉！（${assistMashCount}敲 · ×${multStr}）`
              : '💪 狂按空格帮拉！';
        }
      }

      if (podATitleEl) podATitleEl.textContent = youAreBiter ? '🎮 你的经典判定' : '💪 你的帮拉助力';
      if (podBTitleEl) podBTitleEl.textContent = youAreBiter ? '💪 搭档帮拉助力' : '👀 搭档经典判定';

      // Pod A (Left Cat)
      if (podAEl && podACueEl && podATensionFillEl && podAStaminaFillEl && podABtnEl) {
        if (youAreBiter) {
          podATensionFillEl.style.width = `${catcherPct}%`;
          podATensionFillEl.style.background = catcher.progress < 0.22 ? '#ff2e4c' : catcher.onFish ? '#a3e635' : '#fb923c';
          podAStaminaFillEl.style.width = `${catcher.onFish ? 100 : 28}%`;
          podABtnEl.disabled = false;
          podABtnEl.classList.remove('is-mash', 'is-readonly');
          podABtnEl.classList.toggle('is-holding', judgeA.holding);
          const cls = catcher.progress < 0.22 ? 'state-release' : catcher.onFish ? 'state-pull' : '';
          podAEl.className = `df-cat-pod${cls ? ` ${cls}` : ''}`;
          podACueEl.textContent = catcher.progress < 0.22 ? '🚨 快掉没了!' : catcher.onFish ? '🟢 框住鱼了!' : '🟠 追紧「?」!';
          podABtnEl.textContent = judgeA.holding ? '▲ 绿条上升中（松开下降）' : '🎮 按住抬升绿条（Space / A）';
        } else {
          podATensionFillEl.style.width = `${assistPct}%`;
          podATensionFillEl.style.background = assistPower >= 0.6 ? '#fde047' : '#f97316';
          podAStaminaFillEl.style.width = `${Math.min(100, assistMashCount * 4)}%`;
          podABtnEl.disabled = false;
          podABtnEl.classList.remove('is-readonly');
          podABtnEl.classList.add('is-mash');
          podABtnEl.classList.toggle('is-holding', assistImpulse > 0.25);
          podAEl.className = `df-cat-pod${assistPower >= 0.5 ? ' state-finish' : ' state-pull'}`;
          podACueEl.textContent = `🔥 ×${multStr} (${assistMashCount}敲)`;
          podABtnEl.textContent = '💪 狂按空格 / 点我帮拉！';
        }
      }

      // Pod B (Right Cat)
      if (podBEl && podBCueEl && podBTensionFillEl && podBStaminaFillEl && podBBtnEl) {
        if (youAreBiter) {
          podBTensionFillEl.style.width = `${assistPct}%`;
          podBTensionFillEl.style.background = assistPower >= 0.6 ? '#fde047' : '#f97316';
          podBStaminaFillEl.style.width = `${Math.min(100, assistMashCount * 4)}%`;
          podBBtnEl.disabled = !canControlB;
          podBBtnEl.classList.toggle('is-readonly', !canControlB);
          podBBtnEl.classList.toggle('is-mash', canControlB);
          podBBtnEl.classList.toggle('is-holding', canControlB && assistImpulse > 0.25);
          podBEl.className = `df-cat-pod${!canControlB ? ' is-readonly' : ''}${assistPower >= 0.5 ? ' state-finish' : ''}`;
          podBCueEl.textContent = assistPower < 0.15 ? '😴 蓄力中...' : `🔥 ×${multStr} (${assistMashCount}敲)`;
          podBBtnEl.textContent = canControlB
            ? '💪 狂按 L / Enter 帮拉！'
            : desktopCfg
              ? `👀 好友狂按帮拉中 (${assistMashCount}敲)`
              : `👀 搭档狂按帮拉中 (${assistMashCount}敲)`;
        } else {
          podBTensionFillEl.style.width = `${catcherPct}%`;
          podBTensionFillEl.style.background = catcher.progress < 0.22 ? '#ff2e4c' : catcher.onFish ? '#a3e635' : '#fb923c';
          podBStaminaFillEl.style.width = `${catcher.onFish ? 100 : 28}%`;
          podBBtnEl.disabled = !canControlB;
          podBBtnEl.classList.remove('is-mash');
          podBBtnEl.classList.toggle('is-readonly', !canControlB);
          podBBtnEl.classList.toggle('is-holding', canControlB && judgeB.holding);
          const cls = catcher.progress < 0.22 ? 'state-release' : catcher.onFish ? 'state-pull' : '';
          podBEl.className = `df-cat-pod${!canControlB ? ' is-readonly' : ''}${cls ? ` ${cls}` : ''}`;
          podBCueEl.textContent = catcher.progress < 0.22 ? '🚨 快掉没了!' : catcher.onFish ? '🟢 框住鱼了!' : '🟠 追紧「?」!';
          podBBtnEl.textContent = canControlB
            ? judgeB.holding
              ? '▲ 绿条上升中（松开下降）'
              : '🎮 按住右猫控条（L / Enter）'
            : desktopCfg
              ? '👀 好友经典控条中（只读观战）'
              : '👀 搭档经典控条中（只读观战）';
        }
      }
      return;
    }

    // ── Mode 1 HUD: 🔗 Y 型合线 · 双判定（合拍 ×1.35 + 分力救队友）──
    if (podATitleEl) podATitleEl.textContent = '🎮 你的判定';
    if (podBTitleEl) podBTitleEl.textContent = '👀 对方判定';
    if (pullLabelEl) pullLabelEl.textContent = '🎮 你的进度';
    if (centerProgBLabelEl) centerProgBLabelEl.textContent = '👀 对方进度';
    podABtnEl?.classList.remove('is-mash');
    podBBtnEl?.classList.remove('is-mash');

    const pA = Math.round(clamp(judgeA.progress * 100, 0, 100));
    const pB = Math.round(clamp(judgeB.progress * 100, 0, 100));
    const avgPct = Math.round((pA + pB) * 0.5);
    radishProgress = (judgeA.progress + judgeB.progress) * 0.5;
    if (pullPctEl) pullPctEl.textContent = `${pA}%`;
    if (pullFillEl) pullFillEl.style.width = `${pA}%`;
    if (escapeFillEl) escapeFillEl.style.width = `${pB}%`;
    if (escapePctEl) escapePctEl.textContent = `${pB}%`;
    if (sideMeterFillEl) sideMeterFillEl.style.width = `${avgPct}%`;
    if (sideMeterValEl) sideMeterValEl.textContent = `${avgPct}%`;

    const anyDanger = (!judgeA.passed && judgeA.progress < 0.22) || (!judgeB.passed && judgeB.progress < 0.22);
    const anyPassed = judgeA.passed || judgeB.passed;
    const canStartLendA = !judgeB.passed && !judgeB.failed && judgeB.progress < 0.38 && judgeA.progress > 0.22;
    const canKeepLendA = !judgeB.passed && !judgeB.failed && judgeB.progress < 0.60 && judgeA.progress > 0.20;
    const lendReadyA = aLendingToB ? canKeepLendA : canStartLendA;

    pullHudEl?.classList.toggle('is-danger', anyDanger && !aLendingToB && !bLendingToA);
    pullHudEl?.classList.toggle('is-finish', (syncBoostActive || anyPassed || aLendingToB) && !anyDanger);

    if (fishDirPillEl) {
      fishDirPillEl.classList.remove('is-dive', 'is-finish', 'is-sync', 'is-lend');
      if (aLendingToB) {
        fishDirPillEl.classList.add('is-lend');
        fishDirPillEl.textContent = '⚡ 正在分力救队友！';
      } else if (bLendingToA) {
        fishDirPillEl.classList.add('is-lend');
        fishDirPillEl.textContent = '💖 搭档正在分力救你！快追「?」';
      } else if (syncBoostActive) {
        fishDirPillEl.classList.add('is-sync');
        fishDirPillEl.textContent = '✨ 合拍共振！双人进度 ×1.35';
      } else if (judgeA.passed && !judgeB.passed) {
        fishDirPillEl.classList.add('is-finish');
        fishDirPillEl.textContent = judgeB.progress < 0.38 ? '🚨 你已过关！可按 E 分力救右猫' : '✅ 你已过关！等待搭档稳住';
      } else if (judgeB.passed && !judgeA.passed) {
        fishDirPillEl.classList.add('is-finish');
        fishDirPillEl.textContent = '✅ 搭档已过关！你这边顶住！';
      } else {
        fishDirPillEl.textContent = '🎣 Y 型共钓 · 同步框鱼享合拍 ×1.35';
      }
    }

    if (lendBtnEl) {
      lendBtnEl.classList.remove('is-ready', 'is-active', 'is-receiving');
      if (aLendingToB) {
        lendBtnEl.disabled = false;
        lendBtnEl.classList.add('is-active');
        lendBtnEl.textContent = `⚡ 输力中 ${pA}% → ${pB}%`;
      } else if (bLendingToA) {
        lendBtnEl.disabled = true;
        lendBtnEl.classList.add('is-receiving');
        lendBtnEl.textContent = '💖 搭档分力救援中 · 稳住绿条！';
      } else if (lendReadyA) {
        lendBtnEl.disabled = false;
        lendBtnEl.classList.add('is-ready');
        lendBtnEl.textContent = judgeB.progress < 0.24 ? '🚨 急救！按住分力救队友 (E)' : '⚡ 按住分力救队友 (E)';
      } else {
        lendBtnEl.disabled = true;
        if (!judgeB.passed && judgeB.progress < 0.38 && judgeA.progress <= 0.22) {
          lendBtnEl.textContent = '⚡ 自身 >22% 才可分力救队友';
        } else if (syncBoostActive) {
          lendBtnEl.textContent = '✨ 合拍共振中 · 双方加速 ×1.35';
        } else {
          lendBtnEl.textContent = '⚡ 对方 <38% 时可按 E 分力救人';
        }
      }
    }

    if (desktopActionPillEl) {
      desktopActionPillEl.classList.remove('visible', 'is-ready', 'is-active', 'is-receiving');
      if (desktopCfg && demoPhase === 'radish_pull') {
        if (aLendingToB) {
          desktopActionPillEl.classList.add('visible', 'is-active');
          desktopActionPillEl.textContent = `⚡ 分力救队友中 ${pA}% → ${pB}%`;
        } else if (lendReadyA) {
          desktopActionPillEl.classList.add('visible', 'is-ready');
          desktopActionPillEl.textContent =
            judgeB.progress < 0.24 ? '🚨 急救！按住 E 分力救队友' : '⚡ 按住 E 分力救队友';
        } else if (bLendingToA) {
          desktopActionPillEl.classList.add('visible', 'is-receiving');
          desktopActionPillEl.textContent = '💖 好友正在分力救你！稳住绿条';
        }
      }
    }

    // Update Pod A (Left Cat — Your Interactive Bar)
    if (podAEl && podACueEl && podATensionFillEl && podAStaminaFillEl && podABtnEl) {
      podATensionFillEl.style.width = `${pA}%`;
      podATensionFillEl.style.background = judgeA.passed
        ? '#fde047'
        : judgeA.progress < 0.22
          ? '#ff2e4c'
          : judgeA.onFish
            ? '#a3e635'
            : '#fb923c';
      podAStaminaFillEl.style.width = `${judgeA.onFish || judgeA.passed ? 100 : 28}%`;
      podABtnEl.disabled = judgeA.passed;
      podABtnEl.classList.toggle('is-holding', judgeA.holding && !judgeA.passed);

      const stateClsA = judgeA.passed
        ? 'state-finish'
        : judgeA.progress < 0.22
          ? 'state-release'
          : judgeA.onFish
            ? 'state-pull'
            : '';
      podAEl.className = `df-cat-pod${stateClsA ? ` ${stateClsA}` : ''}`;
      podACueEl.textContent = judgeA.passed
        ? '✅ 100% 锁定!'
        : judgeA.progress < 0.22
          ? '🚨 快掉没了!'
          : judgeA.onFish
            ? '🟢 框住鱼了!'
            : '🟠 追紧「?」!';
      podABtnEl.textContent = judgeA.passed
        ? '✅ 你已过判定！等对方稳住'
        : judgeA.holding
          ? '▲ 你的绿条上升中（松开下降）'
          : desktopCfg
            ? '🎮 按住操作自己（Space / 鼠标）'
            : '🎮 按住操作自己（A / Space）';
    }

    // Update Pod B (Right Cat — Strictly Read-Only Spectator Bar unless local dual_keys debug!)
    if (podBEl && podBCueEl && podBTensionFillEl && podBStaminaFillEl && podBBtnEl) {
      podBTensionFillEl.style.width = `${pB}%`;
      podBTensionFillEl.style.background = judgeB.passed
        ? '#fde047'
        : judgeB.progress < 0.22
          ? '#ff2e4c'
          : judgeB.onFish
            ? '#a3e635'
            : '#fb923c';
      podBStaminaFillEl.style.width = `${judgeB.onFish || judgeB.passed ? 100 : 28}%`;
      podBBtnEl.disabled = !canControlB || judgeB.passed;
      podBBtnEl.classList.toggle('is-readonly', !canControlB);
      podBBtnEl.classList.toggle('is-holding', canControlB && judgeB.holding && !judgeB.passed);

      const stateClsB = judgeB.passed
        ? 'state-finish'
        : judgeB.progress < 0.22
          ? 'state-release'
          : judgeB.onFish
            ? 'state-pull'
            : '';
      podBEl.className = `df-cat-pod${!canControlB ? ' is-readonly' : ''}${stateClsB ? ` ${stateClsB}` : ''}`;
      podBCueEl.textContent = judgeB.passed
        ? '✅ 100% 锁定!'
        : judgeB.progress < 0.22
          ? '🚨 快掉没了!'
          : judgeB.onFish
            ? '🟢 框住鱼了!'
            : '🟠 追紧「?」!';
      if (judgeB.passed) {
        podBBtnEl.textContent = '✅ 对方已过判定！';
      } else if (desktopCfg) {
        podBBtnEl.textContent = judgeB.holding ? '👀 好友抬条中（只读观战）' : '👀 好友控条中（只读观战）';
      } else if (canControlB) {
        podBBtnEl.textContent = judgeB.holding
          ? '▲ 绿条上升中（松开下降）'
          : '🎮 按住右猫抬条（L / Enter）';
      } else {
        podBBtnEl.textContent = judgeB.holding
          ? '👀 搭档抬条中（只能控自己）'
          : '👀 搭档控条中（只能控自己）';
      }
    }
  }

  function updatePhaseUi(): void {
    const isBite = demoPhase === 'big_bite';
    const isPull = demoPhase === 'radish_pull';
    const isVictory = demoPhase === 'ssr_victory';
    const isFailed = demoPhase === 'fight_failed';

    stageEl?.classList.toggle('is-pulling', isPull);

    if (phaseBadgeEl) {
      phaseBadgeEl.classList.remove('is-pull', 'is-victory');
      const isSplit = fishingMode === 'split_assist';
      if (isBite) {
        phaseBadgeEl.textContent = isSplit
          ? splitActiveBiter === 'A'
            ? '❗ 左浮漂沉水！你控绿条、搭档准备狂按帮拉！'
            : '❗ 右浮漂沉水！搭档控绿条、你准备狂按空格帮拉！'
          : '❗ 共享浮漂沉水！准备双人过判定！';
        phaseBadgeEl.classList.add('is-pull');
      } else if (isPull) {
        phaseBadgeEl.textContent = isSplit
          ? splitActiveBiter === 'A'
            ? '🎣 分开垂钓 · 你控经典绿条 × 搭档狂按帮拉中！'
            : '💪 分开垂钓 · 搭档控经典绿条 × 快狂按空格帮拉！'
          : '🎣 Y 型合线双人判定中（合拍 ×1.35 + E 分力救人）';
        phaseBadgeEl.classList.add('is-pull');
      } else if (isVictory) {
        const meta = CATCH_META_MAP[activeCatchId];
        phaseBadgeEl.textContent = isSplit
          ? `🏆 帮拉成功！齐心斩获 ${meta.emoji} ${meta.name}`
          : `🏆 双人过关！各自斩获 ${meta.emoji} ${meta.name}`;
        phaseBadgeEl.classList.add('is-victory');
      } else if (isFailed) {
        phaseBadgeEl.textContent =
          lastFailReason === 'fail_a'
            ? '💥 左猫判定失败，鱼脱钩溜走！'
            : '💥 右猫判定失败，鱼脱钩溜走！';
        phaseBadgeEl.classList.add('is-pull');
      } else if (desktopCastWaitActive) {
        phaseBadgeEl.textContent = getDesktopWaitingHint();
      } else {
        phaseBadgeEl.textContent = desktopCfg
          ? getDesktopWaitingHint()
          : isSplit
            ? '🎣 分开垂钓 · 独立双竿等咬钩（控条 + 狂按帮拉）'
            : '🎣 默认 Y 型合线 · 双竿合一等咬钩';
      }
    }

    alertBannerEl?.classList.toggle('visible', isBite);
    pullHudEl?.classList.toggle('visible', isPull);
    victoryBarEl?.classList.toggle('visible', isVictory || isFailed);
    victoryBarEl?.classList.toggle('is-failed', isFailed);
    if (btnVictoryBackEl) {
      btnVictoryBackEl.textContent = isFailed
        ? desktopCfg
          ? '🎣 再来一竿'
          : '🔁 再来一竿！'
        : fishingMode === 'split_assist'
          ? '🎣 回到分开垂钓'
          : '🎣 回到 Y 型共钓';
    }
    boatChipEl?.classList.toggle('is-hidden', isPull || isVictory || isFailed);

    updateBoatChip();
    updatePullUi();
  }

  function renderCatchLog(): void {
    if (statTotalEl) statTotalEl.textContent = String(caughtCountA);
    if (statRareEl) statRareEl.textContent = String(caughtCountB);
    if (statMaxCmEl) statMaxCmEl.textContent = String(maxCatchCm);
    if (!logListEl) return;

    if (catchLog.length === 0) {
      logListEl.innerHTML =
        fishingMode === 'split_assist'
          ? '<div class="df-log-empty">分开垂钓已就绪～<br/>点击「普通鱼 / 稀有鱼咬钩」，上钩者过经典绿条判定，另一人狂按空格帮拉！</div>'
          : '<div class="df-log-empty">双竿已默认合为 Y 型共享鱼线～<br/>点击「普通鱼 / 稀有鱼咬钩」，两只猫分别过原版绿条判定，双过各自得鱼！</div>';
      return;
    }

    logListEl.innerHTML = catchLog
      .map(
        (item) => `
        <div class="df-log-item${item.isRareCoop ? ' is-rare' : ''}">
          <div class="df-log-left">
            <span style="font-size:14px;">${item.emoji}</span>
            <div style="min-width:0;">
              <div class="df-log-name">${item.name}</div>
              <div class="df-log-who">${item.catcherLabel}</div>
            </div>
          </div>
          <span class="df-log-cm">${item.cm} cm</span>
        </div>`,
      )
      .join('');
  }

  function syncCoopDexUi(): void {
    if (coopDexCountEl) {
      coopDexCountEl.textContent = `已捕获 ${unlockedCoopDex.size}/10 · 点击预览 3D`;
    }
    for (const btn of coopDexButtons) {
      const cid = btn.dataset.coopFish as CoopFishingCatchId | undefined;
      if (!cid) continue;
      const caught = unlockedCoopDex.has(cid);
      btn.classList.toggle('is-caught', caught);
      btn.classList.toggle('is-active', demoPhase === 'ssr_victory' && activeCatchId === cid);
      const tag = btn.querySelector('.df-coop-dex-tag');
      if (tag) {
        tag.textContent = caught ? '✓' : '3D';
      }
    }
  }

  function recordTwinCatch(catchId: FishingCatchId, cmA: number, cmB: number): [number, number] {
    const meta = CATCH_META_MAP[catchId];
    const safeA = Math.max(meta.minCm, Math.round(cmA));
    const safeB = Math.max(meta.minCm, Math.round(cmB));
    const isCoop = isCoopFishingCatchId(catchId);
    const isRareCoop = meta.rarity === 'legendary' || meta.rarity === 'epic' || isCoop;
    const nameA = getCatADisplayName();
    const nameB = getCatBDisplayName();

    if (isCoop) {
      unlockedCoopDex.add(catchId);
    }

    caughtCountA += 1;
    caughtCountB += 1;
    totalCaught = caughtCountA + caughtCountB;
    if (isRareCoop) rareCaught += 1;
    maxCatchCm = Math.max(maxCatchCm, safeA, safeB);

    const coopTag = isCoop ? '🤝 双人限定 · ' : '';
    const idB = nextLogId++;
    const idA = nextLogId++;

    // Log BOTH individual rewards so it's crystal-clear each cat got their own fish!
    catchLog.unshift(
      {
        id: idB,
        catchId,
        name: meta.name,
        emoji: meta.emoji,
        cm: safeB,
        isRareCoop,
        catcherLabel: `${coopTag}🐾 ${desktopCfg ? nameB : `右猫 ${nameB}`} 合力获得 +1`,
        accent: meta.accent,
      },
      {
        id: idA,
        catchId,
        name: meta.name,
        emoji: meta.emoji,
        cm: safeA,
        isRareCoop,
        catcherLabel: `${coopTag}🐾 ${desktopCfg ? nameA : `左猫 ${nameA}`} 合力获得 +1`,
        accent: meta.accent,
      },
    );
    if (catchLog.length > 20) catchLog.length = 20;
    renderCatchLog();
    syncCoopDexUi();
    return [idB, idA];
  }

  function updateVictoryBanner(catchId: FishingCatchId, cmA: number, cmB: number): void {
    const meta = CATCH_META_MAP[catchId];
    const isCoop = isCoopFishingCatchId(catchId);
    const nameA = getCatADisplayName();
    const nameB = getCatBDisplayName();
    if (victoryTitleEl) {
      const coopPrefix = isCoop ? '🤝 双人限定！' : '';
      if (desktopCfg) {
        victoryTitleEl.textContent = isCoop
          ? `🤝 双人限定！${meta.emoji} ${meta.name}`
          : `🎉 钓起 ${meta.emoji} ${meta.name}`;
      } else {
        victoryTitleEl.textContent =
          fishingMode === 'split_assist'
            ? `🎉 ${coopPrefix}齐心拉起 ${meta.emoji} ${meta.name}`
            : `🎉 ${coopPrefix}双人获得 ${meta.emoji} ${meta.name}`;
      }
    }
    if (victorySubEl) {
      const hintPart = isCoop && meta.unlockHint ? ` · ${meta.unlockHint}` : '';
      const savedPart =
        desktopCfg?.onFishCaught && !activeCatchManualLocked
          ? catchId === 'twin_bond_crown' || catchId === 'crown' || catchId === 'diamond_crown'
            ? ' · 已解锁小猫皇冠头饰并收入图鉴 👑'
            : isLiveAquariumSpeciesId(catchId)
              ? ' · 已收入单人图鉴与鱼缸 ✨'
              : ' · 已收入单人图鉴 ✨'
          : '';
      if (activeCatchManualLocked && isCoop) {
        victorySubEl.textContent = `✨ 纯代码实机 3D 预览 · ${meta.subtitle}`;
      } else if (fishingMode === 'split_assist') {
        const biterName = splitActiveBiter === 'A' ? nameA : nameB;
        const helperName = splitActiveBiter === 'A' ? nameB : nameA;
        const biterCm = splitActiveBiter === 'A' ? cmA : cmB;
        victorySubEl.textContent = desktopCfg
          ? `🎯 ${biterName} (${biterCm}cm) · 💪 ${helperName} 帮拉 ${assistMashCount} 次 · 各自 +1${savedPart}`
          : `🎯 ${biterName} 经典控条 (${biterCm}cm) · 💪 ${helperName} 狂按 ${assistMashCount} 次帮拉 · 各自 +1${hintPart}`;
      } else {
        const syncPct =
          syncActiveFightSec > 0.4 ? Math.round(clamp((syncTotalSec / syncActiveFightSec) * 100, 0, 100)) : 0;
        const syncPart = syncPct > 0 ? ` · ✨ 默契 ${syncPct}%` : '';
        const rescuePart = rescueCount > 0 ? ` · ⚡ 互救×${rescueCount}` : '';
        victorySubEl.textContent = desktopCfg
          ? `🐾 ${nameA} ${cmA}cm · 🐾 ${nameB} ${cmB}cm${syncPart}${rescuePart}${savedPart}`
          : `🐾 ${nameA} +1 (${cmA}cm) · 🐾 ${nameB} +1 (${cmB}cm)${syncPart}${rescuePart}${hintPart}`;
      }
    }
    if (victoryIconCanvas) {
      const dpr = getCoopCanvasDpr(1.5);
      victoryIconCanvas.width = Math.round(42 * dpr);
      victoryIconCanvas.height = Math.round(42 * dpr);
      const ctx = victoryIconCanvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, 42, 42);
        ctx.save();
        ctx.translate(21, 21);
        ctx.scale(1.22, 1.22);
        drawCatchMiniIcon(ctx, 0, 0, catchId, true);
        ctx.restore();
      }
    }
  }

  function updateFailBanner(reason: FightFailReason): void {
    const nameA = getCatADisplayName();
    const nameB = getCatBDisplayName();
    const title =
      reason === 'fail_a'
        ? desktopCfg
          ? `💥 钓鱼失败！${nameA} 没稳住判定！`
          : `💥 钓鱼失败！左猫 ${nameA} 没稳住判定！`
        : desktopCfg
          ? `💥 钓鱼失败！${nameB} 没稳住判定！`
          : `💥 钓鱼失败！右猫 ${nameB} 没稳住判定！`;
    const otherPassed = reason === 'fail_a' ? judgeB.passed : judgeA.passed;
    const tip =
      fishingMode === 'split_assist'
        ? `分开垂钓需要控条方稳住经典绿条，搭档狂按空格帮拉能大幅提速稳条哦`
        : otherPassed
          ? `另一位已经 100% 锁鱼了，结果合线被拉松跑鱼啦！双方均需过关才能得鱼`
          : `Y 型合线必须两只猫各自把绿条进度拉满 100%，任一方归零就会跑鱼`;
    if (victoryTitleEl) victoryTitleEl.textContent = title;
    if (victorySubEl) victorySubEl.textContent = tip;
    if (victoryIconCanvas) {
      const dpr = getCoopCanvasDpr(1.5);
      victoryIconCanvas.width = Math.round(42 * dpr);
      victoryIconCanvas.height = Math.round(42 * dpr);
      const ctx = victoryIconCanvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, 42, 42);
        ctx.font = '900 22px "Segoe UI Emoji", "Microsoft YaHei UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('💨', 21, 22);
      }
    }
  }

  function spawnCallout(x: number, y: number, text: string, color: string, scale = 1): void {
    callouts.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 44,
      vy: -72 - Math.random() * 34,
      text,
      color,
      scale,
      rot: (Math.random() - 0.5) * 0.24,
      life: 0,
      maxLife: 0.94,
    });
  }

  function spawnVictoryConfetti(subtle = false): void {
    const colors = ['#fde047', '#d8f85a', '#38bdf8', '#fb7185', '#f97316', '#ffffff'];
    const total = subtle ? 22 : 42;
    for (let i = 0; i < total; i++) {
      // Launch festive cannons from left & right flanks so center 3D catch stays crystal-clear!
      const side = i % 2 === 0 ? -1 : 1;
      const ang = side < 0
        ? -Math.PI * (0.28 + Math.random() * 0.42)
        : -Math.PI * (0.30 + Math.random() * 0.42);
      const spd = 120 + Math.random() * 230;
      confetti.push({
        x: stageW * (side < 0 ? 0.25 : 0.75) + (Math.random() - 0.5) * 70,
        y: stageH * 0.36,
        vx: Math.cos(ang) * spd * (side < 0 ? -0.65 : 0.65) + side * (40 + Math.random() * 60),
        vy: Math.sin(ang) * spd - 70,
        r: 2.6 + Math.random() * 3.6,
        color: colors[i % colors.length],
        rot: Math.random() * TAU,
        vRot: (Math.random() - 0.5) * 11,
        life: 0,
        maxLife: 1.2 + Math.random() * 0.8,
      });
    }
  }

  function applyScene(sceneId: FishingSceneId, announce = true): void {
    currentSceneId = sceneId;
    const theme = getSeaTheme(sceneId);

    if (waterMat) {
      (waterMat.uniforms.uShallowCol.value as THREE.Color).setRGB(...theme.waterShallow);
      (waterMat.uniforms.uMidCol.value as THREE.Color).setRGB(...theme.waterMid);
      (waterMat.uniforms.uDeepCol.value as THREE.Color).setRGB(...theme.waterDeep);
      (waterMat.uniforms.uCausticCol.value as THREE.Color).setRGB(...theme.waterCaustic);
      (waterMat.uniforms.uSkyRefl.value as THREE.Color).setRGB(...theme.skyRefl);
      (waterMat.uniforms.uSunSpec.value as THREE.Color).setRGB(...theme.sunSpec);
    }

    for (const rig of [backLights, frontLights]) {
      if (!rig) continue;
      rig.hemi.color.set(theme.hemiSky);
      rig.hemi.groundColor.set(theme.hemiGround);
      rig.hemi.intensity = theme.hemiIntensity;
      rig.key.color.set(theme.keyColor);
      rig.key.intensity = theme.keyIntensity;
      rig.rim.color.set(theme.rimColor);
      rig.rim.intensity = theme.rimIntensity;
    }

    if (lanternGlassMat) lanternGlassMat.emissiveIntensity = theme.lanternEmissiveIntensity;
    if (lanternHaloMat) lanternHaloMat.opacity = clamp(0.18 + theme.lanternLightIntensity * 0.22, 0.2, 0.58);
    if (lanternLight) lanternLight.intensity = theme.lanternLightIntensity;

    if (stageEl) {
      stageEl.style.background = desktopCfg ? 'transparent' : theme.stageBg;
    }
    if (stageGlowEl) {
      stageGlowEl.style.background = desktopCfg
        ? 'transparent'
        : `radial-gradient(circle, ${theme.glowColor}, transparent 68%)`;
    }

    for (const btn of sceneButtons) {
      btn.classList.toggle('active', btn.dataset.scene === sceneId);
    }

    if (announce && demoPhase === 'side_by_side') {
      showBubble('A', `🌊 扬帆驶入「${theme.label}」！`, 2200, 'cozy');
    }
  }

  function applyCatAppearanceToBoatEngine(
    engine: KuroCatEngine3D | null,
    accCtrl: VisitAppearance3DController | null,
    hatRig: AttachedCatHatRig | null,
    app: VisitCatAppearance | null | undefined,
    overrideCustomParts3D: CustomCatParts2D | null | undefined,
    fallbackBreed: string,
    fallbackName: string,
    fallbackCollar: 'blue' | 'pink',
    fallbackMat: 'silver' | 'gold',
  ): void {
    if (!engine) return;
    // Hide the built-in fishing straw hat when the cat already wears its own head-top gear so two hats never clip.
    if (hatRig) {
      hatRig.hatGroup.visible = !appearanceHasHeadTopGear(app);
    }
    const fallbackSkin = resolveDemoCatSkin(fallbackBreed);
    if (accCtrl) {
      accCtrl.apply(app, {
        fallbackSkin,
        fallbackNick: fallbackName,
        fallbackCollar,
        fallbackTagMaterial: fallbackMat,
        suppressHeadTop: false,
        suppressNeck: false,
        suppressEngineHeadgear: false,
        overrideCustomParts3D: overrideCustomParts3D ?? null,
        onOpen3DChanged: (isOpen3d) => {
          if (hatRig) {
            hatRig.hatGroup.visible = !isOpen3d && !appearanceHasHeadTopGear(app);
          }
          getCatInternals(engine).wakeRendering?.();
        },
      });
      getCatInternals(engine).wakeRendering?.();
      return;
    }
    if (app?.skin) {
      engine.setCatSkin(app.skin);
      engine.setCollar(app.collar ?? 'none');
      engine.setNameTag(
        app.nameTag?.enabled
          ? app.nameTag
          : { enabled: true, name: fallbackName.slice(0, 8), material: fallbackMat },
      );
      engine.setSantaHatVisible(Boolean(app.santaHat), false);
      engine.setCrownVisible(Boolean(app.crown?.visible), app.crown?.variant ?? 'gold');
    } else {
      engine.setCatSkin(fallbackSkin);
      engine.setCollar(fallbackCollar);
      engine.setNameTag({ enabled: true, name: fallbackName.slice(0, 8), material: fallbackMat });
      engine.setSantaHatVisible(false, false);
      engine.setCrownVisible(false, 'gold');
    }
    getCatInternals(engine).wakeRendering?.();
  }

  function applyCatBreeds(): void {
    if (desktopCfg) {
      applyCatAppearanceToBoatEngine(
        catAEngine,
        accCtrlA,
        catAHatRig,
        desktopCfg.hostAppearance,
        desktopCfg.hostCustomParts3D ?? null,
        desktopCfg.hostBreed || catABreed,
        desktopCfg.hostNick || shortBreedName(catABreed),
        'blue',
        'silver',
      );
      applyCatAppearanceToBoatEngine(
        catBEngine,
        accCtrlB,
        catBHatRig,
        desktopCfg.peerAppearance,
        desktopCfg.peerCustomParts3D ?? null,
        desktopCfg.peerBreed || catBBreed,
        desktopCfg.peerNick || shortBreedName(catBBreed),
        'pink',
        'gold',
      );
      updateBoatChip();
      return;
    }

    if (catAHatRig) catAHatRig.hatGroup.visible = true;
    if (catBHatRig) catBHatRig.hatGroup.visible = true;

    const skinA = resolveDemoCatSkin(catABreed);
    const skinB = resolveDemoCatSkin(catBBreed);

    catAEngine?.setCatSkin(skinA);
    catAEngine?.setCollar('blue');
    catAEngine?.setNameTag({ enabled: true, name: shortBreedName(catABreed), material: 'silver' });

    catBEngine?.setCatSkin(skinB);
    catBEngine?.setCollar('pink');
    catBEngine?.setNameTag({ enabled: true, name: shortBreedName(catBBreed), material: 'gold' });

    updateBoatChip();
  }

  function setupCatEngineForBoat(engine: KuroCatEngine3D, which: 'A' | 'B'): void {
    const intern = getCatInternals(engine);
    const initAz = which === 'A' ? catAAzTarget : catBAzTarget;
    intern.orbitAzimuthTarget = initAz;
    intern.orbitElevTarget = 20;
    intern.sOrbitAz.x = initAz;
    intern.sOrbitAz.v = 0;
    intern.sOrbitEl.x = 20;
    intern.sOrbitEl.v = 0;
    intern.camAnchor.set(0.0, 0.78, 0.04);
    intern.lastCamKey = '';

    engine.setExternalRenderHook(() => {
      if (intern.catShadow) intern.catShadow.visible = false;
      if (intern.desk?.deskGroup) intern.desk.deskGroup.visible = false;
      intern.orbitAzimuthTarget = which === 'A' ? catAAzTarget : catBAzTarget;
      intern.orbitElevTarget = 20;
      intern.camAnchor.set(0.0, 0.78, 0.04);
    });
  }

  // ── Phase Transitions ───────────────────────────────────────────────────
  function clearAllHoldInputs(): void {
    keyHoldA = false;
    btnHoldA = false;
    stageHoldA = false;
    keyHoldB = false;
    btnHoldB = false;
    stageHoldB = false;
    holdA = false;
    holdB = false;
    keyLendA = false;
    btnLendA = false;
    aLendingToB = false;
    bLendingToA = false;
    remoteLendingToA = false;
    pendingLendOutDelta = 0;
    smoothPullA = 0;
    smoothPullB = 0;
    judgeA.holding = false;
    judgeB.holding = false;
  }

  function startCatHop(who: 'A' | 'B', toX: number, toZ: number, dur = 0.44): void {
    hopWho = who;
    hopActive = true;
    hopT = 0;
    hopDur = dur;
    hopFromX = who === 'A' ? curSeatAx : curSeatBx;
    hopFromZ = who === 'A' ? curSeatAz : curSeatBz;
    hopToX = toX;
    hopToZ = toZ;
  }

  function enterSideBySide(recastNow: boolean, skipAutoCast = false): void {
    clearAutoRecastTimer();
    clearDesktopCastWait(false);
    flushPendingVictoryRecord();
    clearVictoryReturnTimer();
    clearAllHoldInputs();
    resetJudgeRelayState();
    lastFailReason = null;
    activeCatchManualLocked = false;
    fightVictoryLockedFromRemote = false;
    currentVictoryLogIds = null;
    if (catchGroup) catchGroup.visible = false;
    disposeCatchBundle();
    boatRollTarget = 0;
    boatPitchTarget = 0;
    boatDipTarget = 0;

    demoPhase = 'side_by_side';
    syncCoopDexUi();
    phaseElapsed = 0;
    radishProgress = 0;
    heaveRecoil = 0;
    if (!recastNow && fishingMode === 'split_assist' && Math.abs(curSeatBx - CAT_B_SEAT_X) > 0.08) {
      startCatHop('B', CAT_B_SEAT_X, CAT_SEAT_Z, 0.44);
    } else if (!recastNow && fishingMode === 'split_assist' && Math.abs(curSeatAx - CAT_A_SEAT_X) > 0.08) {
      startCatHop('A', CAT_A_SEAT_X, CAT_SEAT_Z, 0.44);
    } else {
      hopActive = false;
      hopWho = null;
      curSeatAx = CAT_A_SEAT_X;
      curSeatAz = CAT_SEAT_Z;
      curSeatBx = CAT_B_SEAT_X;
      curSeatBz = CAT_SEAT_Z;
    }
    judgeA = createFreshJudgeSlot(0.30, activeBarH);
    judgeB = createFreshJudgeSlot(0.30, activeBarH);

    if (recastNow && !desktopCfg) {
      audio?.playCast();
      audio?.playSplash(false);
      if (fishingMode === 'split_assist') {
        spawnWaterRipple(bobberWorldA.x, bobberWorldA.z, 1.0);
        spawnWaterRipple(bobberWorldB.x, bobberWorldB.z, 1.0);
        spawnSplash3D(bobberWorldA, 10, '#d2f2ff', 0.85);
        spawnSplash3D(bobberWorldB, 10, '#d2f2ff', 0.85);
        showBubble('A', '🎣 左右分开甩竿入水！谁咬钩谁控绿条~', 2600, 'cozy');
        showBubble('B', '💪 另一只猫立刻狂按空格帮你拉上来！', 2600, 'cozy');
      } else {
        spawnWaterRipple(sharedBobberWorld.x, sharedBobberWorld.z, 1.35);
        spawnSplash3D(sharedBobberWorld, 14, '#d2f2ff', 0.95);
        showBubble('A', '🎣 Y 型双竿合线入水！等中间浮漂沉水！', 2600, 'cozy');
        showBubble('B', '⛵ 咬钩后咱俩各自过判定，双过各拿一条鱼~', 2600, 'cozy');
      }
      catAEngine?.kickDuoImpulse(-0.1, -0.08, -0.06, 0);
      catBEngine?.kickDuoImpulse(-0.1, -0.08, 0.06, 0);
    }

    updatePhaseUi();
    if (!skipAutoCast && Boolean(desktopCfg) && !activeCatchManualLocked) {
      scheduleAutoDesktopCast(recastNow ? 350 : 1200);
    }
  }

  function playDesktopCastFx(subtle = false): void {
    audio?.unlock();
    audio?.playCast();
    audio?.playSplash(false);
    if (fishingMode === 'split_assist') {
      spawnWaterRipple(bobberWorldA.x, bobberWorldA.z, subtle ? 0.88 : 1.05);
      spawnWaterRipple(bobberWorldB.x, bobberWorldB.z, subtle ? 0.88 : 1.05);
      spawnSplash3D(bobberWorldA, subtle ? 7 : 10, '#d2f2ff', subtle ? 0.72 : 0.85);
      spawnSplash3D(bobberWorldB, subtle ? 7 : 10, '#d2f2ff', subtle ? 0.72 : 0.85);
    } else {
      spawnWaterRipple(sharedBobberWorld.x, sharedBobberWorld.z, subtle ? 1.12 : 1.35);
      spawnSplash3D(sharedBobberWorld, subtle ? 9 : 14, '#d2f2ff', subtle ? 0.78 : 0.95);
    }
    const kick = subtle ? -0.08 : -0.12;
    catAEngine?.kickDuoImpulse(kick, -0.06, -0.05, 0);
    catBEngine?.kickDuoImpulse(kick, -0.06, 0.05, 0);
  }

  function triggerDesktopCast(isAuto = false): void {
    if (!mounted || !stageReady || demoPhase !== 'side_by_side') return;
    if (desktopCastWaitActive) return;
    clearAutoRecastTimer();

    playDesktopCastFx(isAuto);
    const isFirstCast = desktopCastCount === 0;
    desktopCastCount += 1;
    // Cozy solo-like bite wait: 7.5–13.0s on first bite, 8.8–14.2s on subsequent bites!
    const waitSec = isFirstCast
      ? 7.5 + Math.random() * 5.5
      : 8.8 + Math.random() * 5.4;
    desktopCastWaitActive = true;
    desktopCastWaitElapsed = 0;
    desktopCastWaitTargetSec = waitSec;
    desktopCastWaitIsCaster = true;
    desktopCastPreNibbleDone = false;
    desktopCastPreNibbleDip = 0;
    desktopCastWaitMode = fishingMode;

    desktopCfg?.sendRelay?.({
      t: 'v_fish_cast',
      mode: fishingMode,
      waitSec: Number(waitSec.toFixed(2)),
    });

    showDesktopConsentNotice(getDesktopWaitingHint(), 'info', isAuto ? 2400 : 2600);
    updatePhaseUi();
  }

  function startDualBite(
    isRare: boolean,
    fromRemote = false,
    remoteCatchId?: FishingCatchId,
    remoteCmA?: number,
    remoteCmB?: number,
    remoteBiter?: 'A' | 'B',
    remoteFightId?: string,
  ): void {
    clearAutoRecastTimer();
    clearDesktopCastWait(false);
    audio?.unlock();
    flushPendingVictoryRecord();
    currentRoundSeq += 1;
    clearVictoryReturnTimer();
    clearAllHoldInputs();
    lastFailReason = null;
    remoteJudgeSyncReceived = false;
    resetJudgeRelayState();

    if (fishingMode === 'split_assist') {
      if (remoteBiter) {
        splitActiveBiter = remoteBiter;
      } else if (fromRemote) {
        splitActiveBiter = 'B';
      } else if (desktopCfg?.sendRelay) {
        splitActiveBiter = splitAssistNextBiter;
        splitAssistNextBiter = splitAssistNextBiter === 'A' ? 'B' : 'A';
      } else {
        splitActiveBiter = desktopCfg ? 'A' : splitBiterPref;
      }
    }
    assistPower = 0;
    assistPeakPower = 0;
    assistMashCount = 0;
    assistImpulse = 0;
    assistAiTimer = 0.22;
    assistCalloutCooldown = 0;
    activeCatchManualLocked = false;
    activeBiteInitiator = fromRemote ? 'peer' : 'self';
    activeFightId = fromRemote
      ? remoteFightId || ''
      : `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    fightVictoryLockedFromRemote = false;
    currentVictoryLogIds = null;

    activeCatchIsRare = isRare;
    if (remoteCatchId && CATCH_META_MAP[remoteCatchId]) {
      activeCatchId = remoteCatchId;
      if (isRare) {
        rareSeq += 1;
        updateNextRareLabel();
      } else {
        normalSeq += 1;
      }
    } else if (desktopCfg) {
      const rolled = rollDualFishingBite({
        mode: fishingMode,
        sceneId: currentSceneId,
      });
      activeCatchId = rolled.catchId;
      activeCatchIsRare = rolled.isBigBite;
      if (activeCatchIsRare) {
        rareSeq += 1;
        updateNextRareLabel();
      } else {
        normalSeq += 1;
      }
    } else if (isRare) {
      activeCatchId = RARE_CATCH_CYCLE[rareSeq % RARE_CATCH_CYCLE.length];
      rareSeq += 1;
      updateNextRareLabel();
    } else {
      activeCatchId = NORMAL_CATCH_CYCLE[normalSeq % NORMAL_CATCH_CYCLE.length];
      normalSeq += 1;
    }
    const effectiveRare = activeCatchIsRare;

    const meta = CATCH_META_MAP[activeCatchId];
    activeCmA =
      typeof remoteCmA === 'number' && Number.isFinite(remoteCmA)
        ? Math.round(remoteCmA)
        : Math.round(meta.minCm + (meta.maxCm - meta.minCm) * (0.35 + Math.random() * 0.58));
    activeCmB =
      typeof remoteCmB === 'number' && Number.isFinite(remoteCmB)
        ? Math.round(remoteCmB)
        : Math.round(meta.minCm + (meta.maxCm - meta.minCm) * (0.35 + Math.random() * 0.58));

    const spec = DIFFICULTY_SPECS[fightDifficulty];
    activeBarH = effectiveRare ? spec.barH : Math.min(0.36, spec.barH + 0.04);
    activeFishDiff = effectiveRare ? spec.fishDifficulty : Math.max(22, spec.fishDifficulty - 18);
    activeSwimStyle = effectiveRare
      ? fightDifficulty === 'storm'
        ? 'erratic'
        : spec.swimStyle
      : fightDifficulty === 'easy'
        ? 'smooth'
        : 'mixed';

    judgeA = createFreshJudgeSlot(spec.startProgress, activeBarH);
    judgeB = createFreshJudgeSlot(spec.startProgress, activeBarH);
    judgeA.fishTarget = 0.25 + Math.random() * 0.5;
    judgeB.fishTarget = 0.25 + Math.random() * 0.5;

    if (!fromRemote && desktopCfg?.sendRelay) {
      desktopCfg.sendRelay({
        t: effectiveRare ? 'v_fish_big_bite' : 'v_fish_normal',
        fightId: activeFightId,
        mode: fishingMode,
        biter: splitActiveBiter === 'A' ? 'B' : 'A',
        catchId: activeCatchId,
        cm: activeCmA,
        cmB: activeCmB,
      });
    }

    demoPhase = 'big_bite';
    phaseElapsed = 0;
    fightElapsedSec = 0;
    syncStreakSec = 0;
    syncBoostActive = false;
    syncGlow = 0;
    syncTotalSec = 0;
    syncActiveFightSec = 0;
    syncAudioCooldown = 0;
    syncCalloutCooldown = 0;
    lendAudioCooldown = 0;
    rescueCount = 0;
    aLendingToB = false;
    bLendingToA = false;
    remoteLendingToA = false;
    pendingLendOutDelta = 0;
    radishProgress = spec.startProgress;
    heaveRecoil = 0.22;
    stageShake = effectiveRare ? 5.5 : 3.0;
    sweatSpawnTimer = 0.22;
    reelTickCooldown = 0;
    fightSplashTimer = 0;
    if (catchGroup) catchGroup.visible = false;
    disposeCatchBundle();

    boatRollTarget = 0;
    boatPitchTarget = effectiveRare ? 0.032 : 0.020;
    boatDipTarget = effectiveRare ? 0.032 : 0.018;
    reelASpinVel = 24;
    reelBSpinVel = 24;

    const biteBob =
      fishingMode === 'split_assist'
        ? splitActiveBiter === 'A'
          ? bobberWorldA
          : bobberWorldB
        : sharedBobberWorld;
    spawnWaterRipple(biteBob.x, biteBob.z, 1.7);
    spawnSplash3D(biteBob, effectiveRare ? 24 : 16, effectiveRare ? '#fde047' : '#d9f5ff', effectiveRare ? 1.25 : 1.0);
    audio?.playBiteAlert(effectiveRare);
    audio?.playSplash(effectiveRare);

    catAEngine?.kickDuoImpulse(-0.18, 0.10, -0.08, -0.06);
    catBEngine?.kickDuoImpulse(-0.18, 0.10, 0.08, 0.06);

    if (alertBannerEl) {
      alertBannerEl.textContent =
        fishingMode === 'split_assist'
          ? splitActiveBiter === 'A'
            ? effectiveRare
              ? '❗❗ 左浮漂猛沉（大鱼上钩）！你控经典绿条，搭档狂按帮拉！'
              : '❗ 左浮漂沉水！你控经典绿条，搭档狂按帮拉！'
            : effectiveRare
              ? '❗❗ 右浮漂猛沉（大鱼上钩）！搭档控绿条，快狂按 Space 帮拉！'
              : '❗ 右浮漂沉水！搭档控绿条，快狂按 Space 帮拉！'
          : effectiveRare
            ? '❗❗ 共享浮漂猛沉！双人各自过原版钓鱼判定，双过各得大鱼！！'
            : '❗ 共享浮漂咬钩！双人各自稳住绿条判定，双过各得一条鱼！';
    }
    if (pullLabelEl) {
      pullLabelEl.textContent =
        fishingMode === 'split_assist'
          ? splitActiveBiter === 'A'
            ? '🎮 你的控条进度'
            : '👀 搭档控条进度'
          : '🎮 你的进度';
    }

    if (fishingMode === 'split_assist') {
      if (splitActiveBiter === 'A') {
        startCatHop('B', -0.02, -0.24, 0.46);
        showBubble('A', '❗ 我这边咬钩啦！快稳住经典绿条！', 2200, 'panic');
        showBubble('B', '💪 我跑你后面抱腰拉！狂按空格帮拉！！', 2200, 'heave');
      } else {
        startCatHop('A', 0.02, -0.24, 0.46);
        showBubble('B', '❗ 我这边大鱼咬钩啦！正在控绿条！', 2200, 'panic');
        showBubble('A', '🔥 我跑你后面抱腰！狂按空格帮你拉上来！！', 2200, 'heave');
      }
    } else {
      hopActive = false;
      hopWho = null;
      showBubble('A', '❗ 中间浮漂沉下去啦！快各自稳住绿条！', 2200, 'panic');
      showBubble('B', '🎣 谁都不能漏鱼哦！双过每人拿一条！', 2200, 'heave');
    }

    updatePhaseUi();
  }

  /** Split-Assist Helper Space-Mash Impulse: boosts Catcher's reel speed + gives clutch progress nudge! */
  function triggerAssistMash(fromWho: 'A' | 'B', fromRemote = false): void {
    if (fishingMode !== 'split_assist') return;
    if (demoPhase === 'big_bite') {
      transitionBigBiteToRadishPull();
    }
    if (demoPhase !== 'radish_pull') return;
    if (fromWho === splitActiveBiter) return;

    assistMashCount += 1;
    assistPower = Math.min(1, assistPower + 0.20);
    assistPeakPower = Math.max(assistPeakPower, assistPower);
    assistImpulse = 1.0;
    heaveRecoil = Math.min(1.0, heaveRecoil + 0.42);

    const catcherSlot = splitActiveBiter === 'A' ? judgeA : judgeB;
    const isRemoteCatcher = Boolean(desktopCfg?.sendRelay && splitActiveBiter === 'B');
    if (!isRemoteCatcher && !catcherSlot.passed && !catcherSlot.failed) {
      const nudge = catcherSlot.onFish ? 0.015 : 0.008;
      catcherSlot.progress = Math.min(1, catcherSlot.progress + nudge);
      if (catcherSlot.progress >= 1) {
        catcherSlot.passed = true;
        catcherSlot.onFish = true;
      }
    }

    if (splitActiveBiter === 'A') reelASpinVel = Math.max(reelASpinVel, 26);
    else reelBSpinVel = Math.max(reelBSpinVel, 26);

    const biteBob = splitActiveBiter === 'A' ? bobberWorldA : bobberWorldB;
    spawnSplash3D(biteBob, 6, '#fde047', 0.88);
    spawnWaterRipple(biteBob.x, biteBob.z, 1.02);
    audio?.playRatchetHeave(0.35 + assistPower * 0.55);

    if (assistCalloutCooldown <= 0) {
      assistCalloutCooldown = 0.62;
      const helperX = fromWho === 'A' ? curSeatAx : curSeatBx;
      const callPt = { x: stageW * 0.5, y: stageH * 0.30 };
      if (backBoatGroup && stageCam) {
        projectStageWorld(
          tmpV0.set(helperX, CAT_SEAT_Y + CAT_WORLD_HEIGHT + 0.25, -0.22).applyMatrix4(backBoatGroup.matrixWorld),
          callPt,
        );
      }
      const jitterX = (assistMashCount % 2 === 0 ? 1 : -1) * 24;
      const jitterY = (assistMashCount % 3) * -14;
      const quip = HEAVE_CALLOUTS[assistMashCount % HEAVE_CALLOUTS.length];
      const padX = Math.min(110, stageW * 0.28);
      spawnCallout(
        clamp(callPt.x + jitterX, padX, Math.max(padX, stageW - padX)),
        clamp(callPt.y - 26 + jitterY, 44, stageH * 0.42),
        `${quip.text} ×${assistMashCount}`,
        quip.color,
        1.02,
      );
    }

    if (!fromRemote && desktopCfg?.sendRelay && fromWho === 'A') {
      desktopCfg.sendRelay({ t: 'v_fish_assist_mash' });
    }
    updatePullUi();
  }

  function triggerNormalFish(fromRemote = false, remoteCatchId?: FishingCatchId, remoteCm?: number): void {
    startDualBite(false, fromRemote, remoteCatchId, remoteCm);
  }

  function startBigBite(fromRemote = false, remoteCatchId?: FishingCatchId, remoteCm?: number): void {
    startDualBite(true, fromRemote, remoteCatchId, remoteCm);
  }

  function transitionBigBiteToRadishPull(): void {
    demoPhase = 'radish_pull';
    phaseElapsed = 0;
    updatePhaseUi();
  }

  function triggerCoopHeave(fromRemote = false): void {
    if (demoPhase === 'big_bite') {
      transitionBigBiteToRadishPull();
      return;
    }
    if (demoPhase !== 'radish_pull') return;
    if (fromRemote) {
      remoteHoldB = true;
    }
  }

  function enterFightFailed(reason: FightFailReason): void {
    clearAutoRecastTimer();
    clearDesktopCastWait(false);
    clearVictoryReturnTimer();
    demoPhase = 'fight_failed';
    phaseElapsed = 0;
    lastFailReason = reason;
    clearAllHoldInputs();
    stageShake = 11.5;
    boatRollTarget = reason === 'fail_a' ? -0.055 : 0.055;
    boatPitchTarget = -0.025;
    boatDipTarget = 0.008;
    boatRollExtra = reason === 'fail_a' ? -0.065 : 0.065;
    if (fishingMode === 'split_assist') {
      if (Math.abs(curSeatBx - CAT_B_SEAT_X) > 0.08) {
        startCatHop('B', CAT_B_SEAT_X, CAT_SEAT_Z, 0.44);
      } else if (Math.abs(curSeatAx - CAT_A_SEAT_X) > 0.08) {
        startCatHop('A', CAT_A_SEAT_X, CAT_SEAT_Z, 0.44);
      }
    }

    const failBob =
      fishingMode === 'split_assist'
        ? reason === 'fail_a'
          ? bobberWorldA
          : bobberWorldB
        : sharedBobberWorld;
    const pt = { x: stageW * 0.5, y: stageH * 0.52 };
    projectStageWorld(failBob, pt);
    audio?.playFishEscape();
    spawnSplash3D(failBob, 30, '#38bdf8', 1.35);
    spawnCallout(
      pt.x,
      pt.y - 24,
      reason === 'fail_a' ? '💥 左猫漏鱼 · 钓鱼失败！' : '💥 右猫漏鱼 · 钓鱼失败！',
      '#fb7185',
      1.24,
    );

    if (fishingMode === 'split_assist') {
      if (reason === 'fail_a') {
        catAEngine?.kickDuoImpulse(0.28, -0.18, 0.22, 0.18);
        showBubble('A', '😭 呜哇我这边经典绿条掉光了，大鱼跑啦！', 4400, 'panic');
        showBubble('B', `💪 我都帮你狂按了 ${assistMashCount} 下哈哈哈，再来一竿！`, 4400, 'heave');
      } else {
        catBEngine?.kickDuoImpulse(0.28, -0.18, -0.22, -0.18);
        showBubble('B', '😱 完蛋我右边没稳住绿条，鱼脱钩溜了！', 4400, 'panic');
        showBubble('A', `🔥 我空格都按冒烟了（${assistMashCount} 次）！再来一竿！`, 4400, 'heave');
      }
    } else if (reason === 'fail_a') {
      catAEngine?.kickDuoImpulse(0.28, -0.18, 0.22, 0.18);
      showBubble('A', '😭 呜哇我这边绿条掉光了，把咱俩的鱼放跑了！', 4400, 'panic');
      showBubble(
        'B',
        judgeB.passed ? '💢 我右边都 100% 锁鱼了啊！！快再来一竿！' : '🤣 差点就双双拿鱼了，再来一竿！',
        4400,
        'heave',
      );
    } else {
      catBEngine?.kickDuoImpulse(0.28, -0.18, -0.22, -0.18);
      showBubble('B', '😱 完蛋我右边没框住「?」，合线松了鱼溜了！', 4400, 'panic');
      showBubble(
        'A',
        judgeA.passed
          ? '💢 我左边都过判定等你了啊哈哈哈！再来！'
          : desktopCfg
            ? '💦 没事没事，马上继续垂钓！'
            : '💦 没事没事，点下方再来一竿！',
        4400,
        'heave',
      );
    }

    updateFailBanner(reason);
    updatePhaseUi();

    if (desktopCfg) {
      clearVictoryReturnTimer();
      victoryReturnTimer = window.setTimeout(() => {
        victoryReturnTimer = null;
        if (mounted && demoPhase === 'fight_failed') {
          enterSideBySide(false);
        }
      }, 3800);
    }
  }

  /** Exact KuroCat fishingDesktop.ts fish swim AI (smooth / mixed / dart / erratic). */
  function stepJudgeFishAI(slot: DualJudgeSlot, dt: number): void {
    const diff = activeFishDiff / 100;
    slot.fishRetargetTimer -= dt;
    if (slot.fishRetargetTimer <= 0) {
      const b = activeSwimStyle;
      if (b === 'smooth') {
        slot.fishTarget = clamp(slot.fishPos + (Math.random() - 0.5) * 0.38, 0.10, 0.88);
        slot.fishRetargetTimer = 0.90 + Math.random() * 0.65;
      } else if (b === 'mixed') {
        const hop = Math.random() < 0.68;
        const span = hop ? 0.26 + diff * 0.26 : 0.10;
        slot.fishTarget = clamp(slot.fishPos + (Math.random() - 0.5) * span * 2, 0.08, 0.90);
        slot.fishRetargetTimer = hop ? 0.65 + Math.random() * 0.55 : 0.82 + Math.random() * 0.52;
      } else if (b === 'dart') {
        const dash = Math.random() < 0.62;
        const dir =
          slot.fishPos > 0.7 ? -1 : slot.fishPos < 0.3 ? 1 : Math.random() < 0.5 ? 1 : -1;
        const jump = dash ? (0.26 + Math.random() * 0.20) * dir : (Math.random() - 0.5) * 0.15;
        slot.fishTarget = clamp(slot.fishPos + jump, 0.08, 0.92);
        slot.fishRetargetTimer = dash ? 0.55 + Math.random() * 0.42 : 0.72 + Math.random() * 0.44;
      } else {
        const roll = Math.random();
        if (roll < 0.42) {
          slot.fishTarget = 0.08 + Math.random() * 0.24;
          slot.fishRetargetTimer = 0.62 + Math.random() * 0.44;
        } else if (roll < 0.74) {
          slot.fishTarget = 0.36 + Math.random() * 0.28;
          slot.fishRetargetTimer = 0.58 + Math.random() * 0.42;
        } else {
          slot.fishTarget = 0.66 + Math.random() * 0.24;
          slot.fishRetargetTimer = 0.58 + Math.random() * 0.38;
        }
      }
    }

    const accel = 2.1 + diff * 3.8;
    const maxSpd = 0.30 + diff * 0.54;
    const err = slot.fishTarget - slot.fishPos;
    slot.fishVel += clamp(err * accel * 4.2, -accel, accel) * dt;
    slot.fishVel *= Math.exp(-(3.8 - diff * 0.75) * dt);
    slot.fishVel = clamp(slot.fishVel, -maxSpd, maxSpd);
    slot.fishPos += slot.fishVel * dt;

    if (slot.fishPos < 0.05) {
      slot.fishPos = 0.05;
      slot.fishVel = Math.abs(slot.fishVel) * 0.22;
    }
    if (slot.fishPos > 0.95) {
      slot.fishPos = 0.95;
      slot.fishVel = -Math.abs(slot.fishVel) * 0.22;
    }
  }

  function updatePartnerJudgeAi(slot: DualJudgeSlot, dt: number): void {
    if (desktopCfg || partnerMode === 'dual_keys' || slot.passed || slot.failed) {
      slot.aiHold = false;
      return;
    }
    const isChaotic = partnerMode === 'ai_chaotic';
    slot.aiReactTimer -= dt;
    if (slot.aiReactTimer > 0) return;

    slot.aiReactTimer = isChaotic ? 0.18 + Math.random() * 0.18 : 0.11 + Math.random() * 0.07;
    slot.aiOffset = isChaotic ? (Math.random() - 0.5) * 0.24 : (Math.random() - 0.5) * 0.04;
    const barCenter = slot.barPos + activeBarH * 0.5;
    const predictedFish = slot.fishPos + slot.fishVel * (isChaotic ? 0.04 : 0.15) + slot.aiOffset;
    const predictedBar = barCenter + slot.barVel * 0.12;
    const diff = predictedFish - predictedBar;
    const deadband = isChaotic ? 0.065 : 0.042;
    if (diff > deadband) {
      slot.aiHold = true;
    } else if (diff < -deadband) {
      slot.aiHold = false;
    }
  }

  /** Exact KuroCat fishingDesktop.ts catch-bar physics (GRAVITY=-2.15, THRUST=2.75) + Co-op Sync Resonance! */
  function stepJudgeSlot(
    slot: DualJudgeSlot,
    holdingNow: boolean,
    which: 'A' | 'B',
    dt: number,
    syncMult = 1,
  ): void {
    slot.bubblePhase = (slot.bubblePhase + dt) % 1000;
    if (slot.passed || slot.failed) {
      slot.holding = false;
      slot.onFish = slot.passed;
      return;
    }
    slot.holding = holdingNow;
    const barH = activeBarH;
    const GRAVITY = -2.15;
    const THRUST = 2.75;
    slot.barVel += (holdingNow ? THRUST : GRAVITY) * dt;
    slot.barVel *= Math.exp(-1.85 * dt);
    slot.barVel = clamp(slot.barVel, -1.45, 1.5);
    slot.barPos += slot.barVel * dt;

    if (slot.barPos <= 0) {
      slot.barPos = 0;
      if (slot.barVel < -0.26) slot.barVel = -slot.barVel * 0.15;
      else if (!holdingNow) slot.barVel = 0;
    }
    if (slot.barPos + barH >= 1) {
      slot.barPos = 1 - barH;
      if (slot.barVel > 0) slot.barVel = -slot.barVel * 0.06;
    }

    stepJudgeFishAI(slot, dt);

    const margin = 0.028;
    const overlap = slot.fishPos >= slot.barPos - margin && slot.fishPos <= slot.barPos + barH + margin;
    slot.onFish = overlap;

    const diffNorm = activeFishDiff / 100;
    const diffFactor = 1 - diffNorm * 0.22;
    if (overlap) {
      slot.progress = Math.min(1, slot.progress + 0.215 * diffFactor * syncMult * dt);
      if (which === 'A') reelASpinVel = Math.max(reelASpinVel, syncMult > 1 ? 22 : 16);
      else reelBSpinVel = Math.max(reelBSpinVel, syncMult > 1 ? 22 : 16);
    } else {
      const drainRate = 0.135 + diffNorm * 0.055;
      slot.progress = Math.max(0, slot.progress - drainRate * dt);
    }

    if (slot.progress >= 1) {
      slot.progress = 1;
      slot.passed = true;
      slot.onFish = true;
      if (fishingMode === 'y_dual') {
        audio?.playPerfectSync();
        const cx = which === 'A' ? stageW * 0.28 : stageW * 0.72;
        spawnCallout(cx, stageH * 0.34, which === 'A' ? '✅ 左猫过判定啦！' : '✅ 右猫过判定啦！', '#fde047', 1.16);
        if (which === 'A' && !judgeB.passed) {
          showBubble('A', '✅ 我这边 100% 锁鱼啦！需要分力随时喊我！', 2600, 'victory');
        } else if (which === 'B' && !judgeA.passed) {
          showBubble('B', '✅ 我这边过关啦！左猫顶住！', 2600, 'victory');
        }
      }
    } else if (slot.progress <= 0) {
      slot.progress = 0;
      slot.failed = true;
    }
  }

  function resetJudgeRelayState(): void {
    relaySyncTimer = 0;
    lastJudgeRelayAtMs = 0;
    lastJudgeSentHolding = null;
    lastJudgeSentOnFish = null;
    lastJudgeSentLending = null;
    lastJudgeSentPassed = false;
    lastJudgeSentFailed = false;
    lastJudgeSentProgress = -1;
  }

  /**
   * Sends `v_fish_judge` cleanly capped at <= 20 Hz (>= 50ms steady interval),
   * firing immediately only on discrete state flips (holding / onFish / lending / progress reaching 1.0 / pass / fail),
   * and suppressing idle post-pass spam while waiting for partner to finish.
   */
  function maybeSendJudgeRelay(dt: number, includeLend: boolean): void {
    if (!desktopCfg?.sendRelay) return;
    relaySyncTimer -= dt;
    const nowMs = performance.now();
    const elapsedMs = lastJudgeRelayAtMs > 0 ? nowMs - lastJudgeRelayAtMs : Number.POSITIVE_INFINITY;
    const progressHitFull = judgeA.progress >= 1 && lastJudgeSentProgress < 1;
    const passedFlip = judgeA.passed !== lastJudgeSentPassed;
    const failedFlip = judgeA.failed !== lastJudgeSentFailed;
    const terminalEdge =
      (judgeA.passed && !lastJudgeSentPassed) ||
      (judgeA.failed && !lastJudgeSentFailed) ||
      progressHitFull;
    const discreteFlip =
      passedFlip ||
      failedFlip ||
      lastJudgeSentHolding !== judgeA.holding ||
      lastJudgeSentOnFish !== judgeA.onFish ||
      (includeLend && lastJudgeSentLending !== aLendingToB);

    if (
      judgeA.passed &&
      lastJudgeSentPassed &&
      !discreteFlip &&
      (!includeLend || (!aLendingToB && pendingLendOutDelta <= 0))
    ) {
      return;
    }

    const periodicDue = relaySyncTimer <= 0 && elapsedMs >= 50;
    const immediateDue = terminalEdge || (discreteFlip && elapsedMs >= JUDGE_RELAY_FLIP_MIN_GAP_MS);
    if (!periodicDue && !immediateDue) return;

    relaySyncTimer = JUDGE_RELAY_INTERVAL_MS / 1000;
    lastJudgeRelayAtMs = nowMs;
    lastJudgeSentHolding = judgeA.holding;
    lastJudgeSentOnFish = judgeA.onFish;
    lastJudgeSentLending = includeLend ? aLendingToB : null;
    lastJudgeSentPassed = judgeA.passed;
    lastJudgeSentFailed = judgeA.failed;
    lastJudgeSentProgress = judgeA.progress;

    if (includeLend) {
      const sendDelta = Number(pendingLendOutDelta.toFixed(4));
      pendingLendOutDelta = 0;
      desktopCfg.sendRelay({
        t: 'v_fish_judge',
        barPos: Number(judgeA.barPos.toFixed(3)),
        fishPos: Number(judgeA.fishPos.toFixed(3)),
        progress: Number(judgeA.progress.toFixed(3)),
        onFish: judgeA.onFish,
        holding: judgeA.holding,
        lending: aLendingToB,
        lendDelta: sendDelta,
        passed: judgeA.passed,
        failed: judgeA.failed,
      });
    } else {
      desktopCfg.sendRelay({
        t: 'v_fish_judge',
        barPos: Number(judgeA.barPos.toFixed(3)),
        fishPos: Number(judgeA.fishPos.toFixed(3)),
        progress: Number(judgeA.progress.toFixed(3)),
        onFish: judgeA.onFish,
        holding: judgeA.holding,
        passed: judgeA.passed,
        failed: judgeA.failed,
      });
    }
  }

  function stepSplitAssistFight(dt: number): void {
    fightElapsedSec += dt;
    assistCalloutCooldown = Math.max(0, assistCalloutCooldown - dt);
    assistImpulse = Math.max(0, assistImpulse - dt * 5.8);
    assistPower = Math.max(0, assistPower - dt * 0.28);

    const youAreBiter = splitActiveBiter === 'A';
    const canControlB = !desktopCfg && partnerMode === 'dual_keys';

    // 1. Partner AI auto-mashes Space when YOU hooked the fish (in ai_smart / ai_chaotic)
    if (youAreBiter && !desktopCfg && !canControlB) {
      assistAiTimer -= dt;
      if (assistAiTimer <= 0) {
        if (partnerMode === 'ai_chaotic') {
          assistAiTimer = 0.65 + Math.random() * 0.65;
        } else {
          assistAiTimer = 0.18 + Math.random() * 0.11;
        }
        triggerAssistMash('B', false);
      }
    }

    // 2. Step the SINGLE Classic Catcher Judgment Slot (boosted by Helper's Space-mash momentum!)
    const assistMult = 0.85 + assistPower * 0.75;
    if (youAreBiter) {
      const manualHoldA = keyHoldA || btnHoldA || stageHoldA;
      holdA = manualHoldA && !judgeA.passed;
      holdB = false;
      stepJudgeSlot(judgeA, holdA, 'A', dt, assistMult);
    } else {
      if (desktopCfg?.sendRelay) {
        holdA = false;
        holdB = remoteHoldB && !judgeB.passed;
        judgeB.bubblePhase = (judgeB.bubblePhase + dt) % 1000;
        if (judgeB.onFish && !judgeB.passed) reelBSpinVel = Math.max(reelBSpinVel, 18);
      } else {
        updatePartnerJudgeAi(judgeB, dt);
        const manualHoldB = canControlB && (keyHoldB || btnHoldB || stageHoldB);
        holdA = false;
        holdB = (canControlB ? manualHoldB : judgeB.aiHold) && !judgeB.passed;
        stepJudgeSlot(judgeB, holdB, 'B', dt, assistMult);
      }
    }

    const catcher = youAreBiter ? judgeA : judgeB;

    // 3. Online relay sync when YOU are the Catcher (<= 20 Hz / >= 50ms, immediate on discrete state flips)
    if (youAreBiter) {
      maybeSendJudgeRelay(dt, false);
    }

    // 4. Gentle boat sway, bobber splashes, and subtle reel tick
    heaveRecoil = mix(heaveRecoil, (catcher.onFish ? 0.12 : 0.04) + assistPower * 0.10, 1 - Math.exp(-8 * dt));
    boatRollTarget = youAreBiter ? -0.022 : 0.022;
    boatPitchTarget = 0.018;
    boatDipTarget = 0.020;

    reelTickCooldown -= dt;
    if (reelTickCooldown <= 0) {
      const danger = !catcher.passed && catcher.progress < 0.22;
      reelTickCooldown = danger ? 0.16 : 0.25;
      if (danger) {
        audio?.playTensionCreak(0.8);
      } else if (youAreBiter && catcher.onFish && !catcher.passed) {
        audio?.playRatchetHeave(catcher.progress * 0.55);
      }
    }

    fightSplashTimer -= dt;
    if (fightSplashTimer <= 0) {
      fightSplashTimer = 0.30;
      const biteBob = youAreBiter ? bobberWorldA : bobberWorldB;
      spawnWaterRipple(biteBob.x, biteBob.z, 1.32);
      spawnSplash3D(biteBob, assistPower > 0.5 ? 10 : 6, assistPower > 0.5 ? '#fde047' : '#d9f5ff', 0.92);
    }

    // 5. Win / Fail checks (Single classic bar!)
    if (catcher.failed) {
      enterFightFailed(youAreBiter ? 'fail_a' : 'fail_b');
      return;
    }
    if (catcher.passed) {
      enterSsrVictory();
      return;
    }

    updatePullUi();
  }

  function stepDualJudgeFight(dt: number): void {
    if (fishingMode === 'split_assist') {
      stepSplitAssistFight(dt);
      return;
    }
    fightElapsedSec += dt;
    syncAudioCooldown = Math.max(0, syncAudioCooldown - dt);
    syncCalloutCooldown = Math.max(0, syncCalloutCooldown - dt);
    lendAudioCooldown = Math.max(0, lendAudioCooldown - dt);

    // 1. Resolve hold inputs: strictly self-only unless local dual_keys debug mode!
    const canControlB = !desktopCfg && partnerMode === 'dual_keys';
    const manualHoldA = keyHoldA || btnHoldA || stageHoldA;
    const manualHoldB = canControlB && (keyHoldB || btnHoldB || stageHoldB);
    updatePartnerJudgeAi(judgeB, dt);
    holdA = manualHoldA && !judgeA.passed;
    holdB =
      (desktopCfg
        ? remoteHoldB
        : canControlB
          ? manualHoldB
          : judgeB.aiHold) && !judgeB.passed;

    // 2. Step Sync Resonance (合拍加成 ×1.35 when BOTH box the fish simultaneously!)
    const prevSyncBoost = syncBoostActive;
    const bothActive = !judgeA.passed && !judgeB.passed;
    if (bothActive) {
      syncActiveFightSec += dt;
      if (judgeA.onFish && judgeB.onFish) {
        syncStreakSec += dt;
        syncTotalSec += dt;
      } else {
        syncStreakSec = 0;
      }
    } else {
      syncStreakSec = 0;
    }
    syncBoostActive = bothActive && judgeA.onFish && judgeB.onFish && syncStreakSec >= 0.22;
    syncGlow += ((syncBoostActive ? 1 : 0) - syncGlow) * (1 - Math.exp(-9 * dt));
    if (syncBoostActive && !prevSyncBoost) {
      if (syncAudioCooldown <= 0) {
        syncAudioCooldown = 2.4;
        audio?.playSyncChime();
      }
      if (syncCalloutCooldown <= 0) {
        syncCalloutCooldown = 3.4;
        spawnCallout(stageW * 0.5, stageH * 0.48, '✨ 合拍共振 ×1.35!', '#fde047', 1.12);
      }
    }
    const syncMult = syncBoostActive ? 1.35 : 1.0;

    // 3. Step Cat A locally, and Cat B locally unless live synced from remote desktop peer
    stepJudgeSlot(judgeA, holdA, 'A', dt, syncMult);
    if (!(desktopCfg && remoteJudgeSyncReceived)) {
      stepJudgeSlot(judgeB, holdB, 'B', dt, syncMult);
    } else {
      judgeB.bubblePhase = (judgeB.bubblePhase + dt) % 1000;
      if (judgeB.onFish && !judgeB.passed) {
        reelBSpinVel = Math.max(reelBSpinVel, syncBoostActive ? 22 : 16);
      }
    }

    // 4. Step Lend-a-Paw Rescue (分力救队友): spend own progress to save endangered partner!
    const wantLendA = keyLendA || btnLendA;
    const prevALend = aLendingToB;
    const prevBLend = bLendingToA;

    if (wantLendA && !judgeB.passed && !judgeB.failed && !judgeA.failed) {
      const canStart = judgeB.progress < 0.38 && judgeA.progress > 0.22;
      const canContinue = prevALend && judgeB.progress < 0.60 && judgeA.progress > 0.20;
      aLendingToB = canStart || canContinue;
    } else {
      aLendingToB = false;
    }

    if (desktopCfg && remoteJudgeSyncReceived) {
      bLendingToA = remoteLendingToA && !judgeA.passed && !judgeA.failed;
    } else if (!desktopCfg && partnerMode === 'ai_smart' && !aLendingToB && !judgeA.passed && !judgeA.failed && !judgeB.failed) {
      // Smart partner AI heroically lends progress to rescue YOU if you drop below 26% while partner has >52%!
      if (!prevBLend) {
        bLendingToA = judgeA.progress < 0.26 && judgeB.progress > 0.52;
      } else {
        bLendingToA = judgeA.progress < 0.44 && judgeB.progress > 0.34;
      }
    } else {
      bLendingToA = false;
    }

    if (aLendingToB) {
      const drainA = 0.24 * dt;
      const giveB = 0.22 * dt;
      if (judgeA.passed) judgeA.passed = false;
      judgeA.progress = Math.max(0.20, judgeA.progress - drainA);
      if (!(desktopCfg && remoteJudgeSyncReceived)) {
        judgeB.progress = Math.min(0.99, judgeB.progress + giveB);
        if (judgeB.failed && judgeB.progress > 0) judgeB.failed = false;
      } else {
        pendingLendOutDelta += giveB;
      }
      if (!prevALend) {
        rescueCount += 1;
        spawnCallout(stageW * 0.5, stageH * 0.36, '⚡ 分力救队友！', '#fbbf24', 1.16);
        showBubble('A', '⚡ 撑住！分你一点进度拉你一把！！', 2200, 'heave');
        showBubble('B', '😭 救命恩猫！！我马上框回来！！', 2200, 'victory');
      }
      if (lendAudioCooldown <= 0) {
        lendAudioCooldown = 0.22;
        audio?.playLendPulse(false);
      }
    } else if (bLendingToA) {
      const drainB = 0.24 * dt;
      const giveA = 0.22 * dt;
      if (!(desktopCfg && remoteJudgeSyncReceived)) {
        if (judgeB.passed) judgeB.passed = false;
        judgeB.progress = Math.max(0.20, judgeB.progress - drainB);
        judgeA.progress = Math.min(0.99, judgeA.progress + giveA);
        if (judgeA.failed && judgeA.progress > 0) judgeA.failed = false;
      }
      if (!prevBLend) {
        rescueCount += 1;
        spawnCallout(stageW * 0.5, stageH * 0.36, '💖 搭档分力救你！', '#f472b6', 1.16);
        showBubble('B', '⚡ 顶住别掉零！分你一点力气！！', 2200, 'heave');
        showBubble('A', '🥹 收到救援进度啦！马上追上去！！', 2200, 'victory');
      }
      if (lendAudioCooldown <= 0) {
        lendAudioCooldown = 0.22;
        audio?.playLendPulse(true);
      }
    }

    // 5. Sync local judge + lend state to online peer (<= 20 Hz / >= 50ms, immediate on discrete state flips)
    maybeSendJudgeRelay(dt, true);

    // 4. Gentle boat tilt, water splashes, and subtle reel tick audio
    const onCount = (judgeA.onFish ? 1 : 0) + (judgeB.onFish ? 1 : 0);
    heaveRecoil = mix(heaveRecoil, onCount * 0.10, 1 - Math.exp(-8 * dt));
    boatRollTarget = clamp((judgeB.fishPos - judgeA.fishPos) * 0.025, -0.025, 0.025);
    boatPitchTarget = 0.016 + (2 - onCount) * 0.006;
    boatDipTarget = 0.018;

    reelTickCooldown -= dt;
    if (reelTickCooldown <= 0) {
      const anyDanger = (!judgeA.passed && judgeA.progress < 0.22) || (!judgeB.passed && judgeB.progress < 0.22);
      reelTickCooldown = anyDanger ? 0.16 : 0.24;
      if (anyDanger) {
        audio?.playTensionCreak(0.82);
      } else if (judgeA.onFish && !judgeA.passed) {
        audio?.playRatchetHeave(judgeA.progress * 0.55);
      }
    }

    fightSplashTimer -= dt;
    if (fightSplashTimer <= 0) {
      fightSplashTimer = 0.30;
      spawnWaterRipple(sharedBobberWorld.x, sharedBobberWorld.z, 1.35);
      spawnSplash3D(
        sharedBobberWorld,
        onCount === 2 ? 10 : 6,
        onCount === 2 ? '#d9f5ff' : '#fde047',
        0.92,
      );
    }

    // 5. Check Fail (EITHER cat hits 0%) OR Win (BOTH cats hit 100%)!
    if (judgeA.failed) {
      enterFightFailed('fail_a');
      return;
    }
    if (judgeB.failed) {
      enterFightFailed('fail_b');
      return;
    }
    if (judgeA.passed && judgeB.passed) {
      enterSsrVictory();
      return;
    }

    updatePullUi();
  }

  function reconcileVictoryCatch(
    catchId: FishingCatchId,
    cmA: number,
    cmB: number,
    isRare: boolean,
  ): void {
    const meta = CATCH_META_MAP[catchId];
    if (!meta) return;
    const safeA = Math.max(meta.minCm, Math.round(cmA));
    const safeB = Math.max(meta.minCm, Math.round(cmB));
    activeCatchId = catchId;
    activeCmA = safeA;
    activeCmB = safeB;
    activeCatchIsRare = isRare;

    const isCoop = isCoopFishingCatchId(catchId);
    const isRareCoop = meta.rarity === 'legendary' || meta.rarity === 'epic' || isCoop;
    if (isCoop) {
      unlockedCoopDex.add(catchId);
    }

    if (catchGroup) {
      ensureActiveCatchModel(activeCatchId);
    }

    if (currentVictoryLogIds) {
      const [idB, idA] = currentVictoryLogIds;
      const nameA = getCatADisplayName();
      const nameB = getCatBDisplayName();
      const coopTag = isCoop ? '🤝 双人限定 · ' : '';
      for (const entry of catchLog) {
        if (entry.id === idA) {
          entry.catchId = catchId;
          entry.name = meta.name;
          entry.emoji = meta.emoji;
          entry.cm = safeA;
          entry.isRareCoop = isRareCoop;
          entry.catcherLabel = `${coopTag}🐾 ${desktopCfg ? nameA : `左猫 ${nameA}`} 合力获得 +1`;
          entry.accent = meta.accent;
        } else if (entry.id === idB) {
          entry.catchId = catchId;
          entry.name = meta.name;
          entry.emoji = meta.emoji;
          entry.cm = safeB;
          entry.isRareCoop = isRareCoop;
          entry.catcherLabel = `${coopTag}🐾 ${desktopCfg ? nameB : `右猫 ${nameB}`} 合力获得 +1`;
          entry.accent = meta.accent;
        }
      }
      maxCatchCm = Math.max(maxCatchCm, safeA, safeB);
      renderCatchLog();
    }

    updateVictoryBanner(activeCatchId, activeCmA, activeCmB);
    showBubble('A', meta.coopOnly ? meta.quipA : `🎉 过关！我拿到 ${activeCmA}cm ${meta.emoji}${meta.name}！`, 4800, 'victory');
    showBubble('B', meta.coopOnly ? meta.quipB : `✨ 我也拿到 ${activeCmB}cm ${meta.emoji}${meta.name}！`, 4800, 'victory');
    updatePhaseUi();
    syncCoopDexUi();
  }

  function enterSsrVictory(fromRemoteVictory = false): void {
    clearAutoRecastTimer();
    clearDesktopCastWait(false);
    demoPhase = 'ssr_victory';
    phaseElapsed = 0;
    catchShowcasePhase = 0;
    cheerOscPhase = 0;
    clearAllHoldInputs();
    lastFailReason = null;
    radishProgress = 1;
    heaveRecoil = 0;
    stageShake = 0;
    victoryFxTimer = 0.48;
    victoryCheerReadyA = true;
    victoryCheerReadyB = true;
    bucketBounce = 0.65;

    // Keep the boat calm & steady just like KuroCat's real fishingDesktop.ts caught celebration!
    boatRollTarget = 0;
    boatPitchTarget = 0;
    boatDipTarget = 0;
    boatRollExtra = 0;
    boatPitchExtra = 0;
    if (fishingMode === 'split_assist' && Math.abs(curSeatBx - CAT_B_SEAT_X) > 0.08) {
      startCatHop('B', CAT_B_SEAT_X, CAT_SEAT_Z, 0.44);
    } else if (fishingMode === 'split_assist' && Math.abs(curSeatAx - CAT_A_SEAT_X) > 0.08) {
      startCatHop('A', CAT_A_SEAT_X, CAT_SEAT_Z, 0.44);
    } else {
      hopActive = false;
      hopWho = null;
    }

    // Evaluate live Co-op gameplay milestones ONCE locally unless already locked by peer's authoritative victory!
    let synergyUpgradedBanner = false;
    if (!fromRemoteVictory && !activeCatchManualLocked && !fightVictoryLockedFromRemote) {
      const syncRatio =
        syncActiveFightSec > 0.4 ? clamp(syncTotalSec / syncActiveFightSec, 0, 1) : 0;
      const resolved = resolveDualFishingVictoryCatch(activeCatchId, activeCatchIsRare, {
        mode: fishingMode,
        sceneId: currentSceneId,
        isRare: activeCatchIsRare,
        syncRatio,
        syncTotalSec,
        rescueCount,
        assistMashCount,
        assistPeakPower,
      });
      if (resolved.catchId !== activeCatchId && CATCH_META_MAP[resolved.catchId]) {
        activeCatchId = resolved.catchId;
        const um = CATCH_META_MAP[resolved.catchId];
        activeCmA = Math.round(um.minCm + (um.maxCm - um.minCm) * (0.35 + Math.random() * 0.58));
        activeCmB = Math.round(um.minCm + (um.maxCm - um.minCm) * (0.35 + Math.random() * 0.58));
      }
      activeCatchIsRare = resolved.isRare;
      synergyUpgradedBanner = resolved.upgradedBySynergy;
      if (desktopCfg?.sendRelay) {
        desktopCfg.sendRelay({
          t: 'v_fish_victory',
          fightId: activeFightId,
          catchId: activeCatchId,
          cmA: activeCmA,
          cmB: activeCmB,
          isRare: activeCatchIsRare,
        });
      }
    }

    const meta = CATCH_META_MAP[activeCatchId];
    currentVictoryLogIds = recordTwinCatch(activeCatchId, activeCmA, activeCmB);
    updateVictoryBanner(activeCatchId, activeCmA, activeCmB);

    // Auto-record dual fishing catch into Solo Fishing dex & aquarium (EXACTLY ONCE per round, reconciled species!)
    if (!activeCatchManualLocked && desktopCfg?.onFishCaught && currentRoundSeq > 0) {
      const isLivePeer = Boolean(desktopCfg.sendRelay);
      const roundSeq = currentRoundSeq;
      if (!isLivePeer || activeBiteInitiator === 'self' || fromRemoteVictory || fightVictoryLockedFromRemote) {
        recordCurrentVictoryOnce(activeCatchId, activeCmA, roundSeq);
      } else {
        // Non-initiator in live peer co-op: briefly wait (<= 450ms) for authoritative `v_fish_victory`
        // so we record the exact reconciled species & length; flush on fallback timer or unmount/new round.
        clearVictoryRecordTimer();
        pendingVictoryRecord = { roundSeq, catchId: activeCatchId, cm: activeCmA };
        victoryRecordTimer = window.setTimeout(() => {
          victoryRecordTimer = null;
          const pending = pendingVictoryRecord;
          pendingVictoryRecord = null;
          if (!mounted || !pending || pending.roundSeq !== currentRoundSeq) return;
          recordCurrentVictoryOnce(activeCatchId, activeCmA, pending.roundSeq);
        }, 450);
      }
    }

    if (activeCatchManualLocked) {
      // Crisp unobstructed 3D dex preview: clear prior floating labels & confetti
      callouts.length = 0;
      confetti.length = 0;
    }

    // Launch REAL 3D fish smoothly out of the active biting bobber (matching fishingDesktop.ts!)
    const launchBob =
      fishingMode === 'split_assist'
        ? splitActiveBiter === 'A'
          ? bobberWorldA
          : bobberWorldB
        : sharedBobberWorld;
    rareLeapStart.copy(launchBob);
    if (catchGroup) {
      ensureActiveCatchModel(activeCatchId);
      if (activeCatchManualLocked) {
        // Pop cleanly into hero showcase position immediately so 3D inspection is instant & crisp
        rareLeapStart.set(showcasePos.x, showcasePos.y - 0.34, showcasePos.z);
        catchGroup.position.copy(rareLeapStart);
        catchGroup.rotation.set(0, 0, 0);
        catchGroup.scale.setScalar(0.82);
      } else {
        catchGroup.position.copy(rareLeapStart);
        catchGroup.rotation.set(0, -Math.PI * 0.25, Math.PI * 1.4);
        catchGroup.scale.setScalar(0.32);
      }
      catchGroup.visible = true;
    }

    spawnWaterRipple(launchBob.x, launchBob.z, 1.45);
    spawnSplash3D(launchBob, activeCatchManualLocked ? 10 : 18, meta.accent, 1.08);
    spawnCelebrationStars3D(showcasePos, activeCatchIsRare);
    spawnVictoryConfetti(activeCatchManualLocked);
    audio?.playSplash(true);
    audio?.playCatchFanfare(activeCatchIsRare);

    // Joyful twin "+1 鱼" callouts over BOTH cats!
    const callA = desktopCfg ? getCatADisplayName() : '左猫';
    const callB = desktopCfg ? getCatBDisplayName() : '右猫';
    spawnCallout(stageW * 0.34, stageH * 0.36, `${meta.emoji} ${callA} +1 (${activeCmA}cm)`, '#d8f85a', 1.06);
    spawnCallout(stageW * 0.66, stageH * 0.36, `${meta.emoji} ${callB} +1 (${activeCmB}cm)`, '#fde047', 1.06);
    if (synergyUpgradedBanner) {
      spawnCallout(stageW * 0.5, stageH * 0.24, '✨ 默契升阶！', '#fde047', 1.16);
    }

    for (const eng of [catAEngine, catBEngine]) {
      if (!eng) continue;
      eng.setDeskPeripheralsHidden(true);
      const hp = eng.getDuoHeadWorldPos();
      eng.spawnDuoFx(
        'heart',
        { x: hp.x, y: hp.y + 0.44, z: hp.z + 0.3 },
        { x: 0.04, y: 0.32, z: 0.04 },
        0.26,
        1.1,
      );
      eng.spawnDuoFx(
        'sparkle',
        { x: hp.x + 0.32, y: hp.y + 0.28, z: hp.z + 0.22 },
        { x: 0.14, y: 0.28, z: 0.04 },
        0.24,
        0.95,
      );
    }

    showBubble('A', meta.coopOnly ? meta.quipA : `🎉 过关！我拿到 ${activeCmA}cm ${meta.emoji}${meta.name}！`, 4800, 'victory');
    showBubble('B', meta.coopOnly ? meta.quipB : `✨ 我也拿到 ${activeCmB}cm ${meta.emoji}${meta.name}！`, 4800, 'victory');
    updatePhaseUi();
    syncCoopDexUi();

    clearVictoryReturnTimer();
    const showcaseDurationMs = activeCatchManualLocked ? 11000 : 5600;
    victoryReturnTimer = window.setTimeout(() => {
      victoryReturnTimer = null;
      if (mounted && demoPhase === 'ssr_victory') {
        activeCatchManualLocked = false;
        enterSideBySide(false);
        syncCoopDexUi();
      }
    }, showcaseDurationMs);
  }

  /** Instant 1-click 3D showcase preview for any of the 10 Co-op Exclusive Fish in the demo sidebar! */
  function previewCoopFish3D(cid: CoopFishingCatchId): void {
    if (!stageReady) return;
    clearAutoRecastTimer();
    clearDesktopCastWait(false);
    audio?.unlock();
    flushPendingVictoryRecord();
    const meta = CATCH_META_MAP[cid];
    activeCatchId = cid;
    activeCatchIsRare = meta.rarity === 'epic' || meta.rarity === 'legendary';
    activeCatchManualLocked = true;
    fightVictoryLockedFromRemote = false;
    activeCmA = Math.round(meta.minCm + (meta.maxCm - meta.minCm) * 0.62);
    activeCmB = Math.round(meta.minCm + (meta.maxCm - meta.minCm) * 0.68);
    fightElapsedSec = 4.2;
    syncActiveFightSec = 4.0;
    syncTotalSec = 3.2;
    enterSsrVictory();
  }

  // ── Per-Frame Cat Choreography Poses (Real 3D Rod-Handle & Reel-Crank Paw Locking!) ──
  const tmpRodGripW = new THREE.Vector3();
  const tmpRodCrankW = new THREE.Vector3();

  /** Updates dynamic cat body azimuths so Y-dual faces center while Split-Assist faces each cat's own bobber (or helps partner!). */
  function updateCatAzimuthTargets(): void {
    if (fishingMode === 'split_assist') {
      if (demoPhase === 'big_bite' || demoPhase === 'radish_pull') {
        if (splitActiveBiter === 'A') {
          catAAzTarget = 10; // Cat A faces left-forward along its own rod
          catBAzTarget = 26; // Helper Cat B hopped behind Cat A facing left-forward to hug A's waist!
        } else {
          catAAzTarget = -26; // Helper Cat A hopped behind Cat B facing right-forward to hug B's waist!
          catBAzTarget = -10; // Cat B faces right-forward along its own rod
        }
      } else {
        catAAzTarget = 6;
        catBAzTarget = -6;
      }
    } else {
      catAAzTarget = -12;
      catBAzTarget = 12;
    }
  }

  /** Maps a 3D world point in the boat stage (cork handle / reel crank) into a cat's exact local world coordinates. */
  function boatWorldToCatWorld(
    worldPt: THREE.Vector3,
    seatX: number,
    seatZ: number,
    azDeg: number,
  ): { x: number; y: number; z: number } {
    const local = tmpV3.copy(worldPt);
    if (frontBoatGroup) {
      frontBoatGroup.worldToLocal(local);
    }
    const dx = (local.x - seatX) / CAT_TO_BOAT_SCALE;
    const dy = (local.y - CAT_SEAT_Y) / CAT_TO_BOAT_SCALE;
    const dz = (local.z - seatZ) / CAT_TO_BOAT_SCALE;
    const rad = (azDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    return {
      x: clamp(dx * cosA + dz * sinA, -0.58, 0.58),
      y: clamp(dy, 0.24, 1.12),
      z: clamp(-dx * sinA + dz * cosA, 0.34, 0.96),
    };
  }

  /** Computes exact single-player fishingDesktop.ts-style paw targets: one paw turns the reel crank, one grips the cork handle! */
  function getCatRodPaws(which: 'A' | 'B'): {
    left: { x: number; y: number; z: number };
    right: { x: number; y: number; z: number };
  } {
    const rod = which === 'A' ? rodA : rodB;
    const seatX = which === 'A' ? curSeatAx : curSeatBx;
    const seatZ = which === 'A' ? curSeatAz : curSeatBz;
    const azDeg = which === 'A' ? catAAzTarget : catBAzTarget;
    if (!rod) {
      return which === 'A'
        ? { left: { x: -0.20, y: 0.58, z: 0.72 }, right: { x: 0.08, y: 0.54, z: 0.66 } }
        : { left: { x: -0.08, y: 0.54, z: 0.66 }, right: { x: 0.20, y: 0.58, z: 0.72 } };
    }
    rod.getHandleGripWorld(tmpRodGripW);
    rod.getCrankKnobWorld(tmpRodCrankW);
    const handleCat = boatWorldToCatWorld(tmpRodGripW, seatX, seatZ, azDeg);
    const crankCat = boatWorldToCatWorld(tmpRodCrankW, seatX, seatZ, azDeg);
    if (which === 'A') {
      // Cat A: Left paw holds & turns the left-front crank knob; Right paw grips the cork rod handle (exact fishingDesktop.ts layout!)
      return {
        left: { x: crankCat.x - 0.02, y: crankCat.y - 0.01, z: crankCat.z - 0.02 },
        right: { x: handleCat.x + 0.03, y: handleCat.y + 0.01, z: handleCat.z + 0.02 },
      };
    }
    // Cat B: Exact mirror — Left paw grips the cork rod handle; Right paw holds & turns the right-front crank knob!
    return {
      left: { x: handleCat.x - 0.03, y: handleCat.y + 0.01, z: handleCat.z + 0.02 },
      right: { x: crankCat.x + 0.02, y: crankCat.y - 0.01, z: crankCat.z - 0.02 },
    };
  }

  function updateCatPoses(dt: number): void {
    const breathe = Math.sin(idleBobPhase) * 0.025;
    const sway = Math.sin(idleBobPhase * 0.65) * 0.03;
    const pawsA = getCatRodPaws('A');
    const pawsB = getCatRodPaws('B');

    if (demoPhase === 'side_by_side' || demoPhase === 'returning') {
      const isSplit = fishingMode === 'split_assist';
      const poseA: DuoChoreoPose = {
        active: true,
        shiftX: sway * 0.35,
        hunchZ: 0.05,
        squash: breathe,
        headYaw: (isSplit ? -0.08 : 0.07) + Math.sin(idleBobPhase * 0.5) * 0.025,
        headPitch: 0.15 + breathe * 0.35,
        headRoll: sway * 0.45,
        gazeX: isSplit ? -0.22 : 0.16,
        gazeY: -0.60,
        leftPawWorld: pawsA.left,
        rightPawWorld: pawsA.right,
        tailSpeedBoost: 0.6,
      };
      catAEngine?.setDuoChoreoPose(poseA);

      const poseB: DuoChoreoPose =
        demoPhase === 'returning'
          ? {
              active: true,
              shiftX: -0.03,
              hunchZ: -0.02,
              headYaw: isSplit ? 0.08 : -0.08,
              headPitch: 0.10,
              gazeX: isSplit ? 0.20 : -0.16,
              gazeY: -0.52,
              happyArc: true,
              blush: 0.38,
              leftPawWorld: pawsB.left,
              rightPawWorld: pawsB.right,
            }
          : {
              active: true,
              shiftX: -sway * 0.35,
              hunchZ: 0.05,
              squash: -breathe,
              headYaw: (isSplit ? 0.08 : -0.07) - Math.sin(idleBobPhase * 0.5 + 1.1) * 0.025,
              headPitch: 0.15 - breathe * 0.35,
              headRoll: -sway * 0.45,
              gazeX: isSplit ? 0.22 : -0.16,
              gazeY: -0.60,
              leftPawWorld: pawsB.left,
              rightPawWorld: pawsB.right,
              tailSpeedBoost: 0.6,
            };
      catBEngine?.setDuoChoreoPose(poseB);
      return;
    }

    if (demoPhase === 'normal_catch') {
      const reelingNow = normalSubStage === 'bite_reel';
      const pump = reelingNow ? Math.sin(strainOscPhase * 1.1) * 0.07 : 0;
      const happyNow = !reelingNow;
      const isA = normalCatcher === 'A';

      const catcherPose: DuoChoreoPose = {
        active: true,
        shiftX: isA ? 0.12 : -0.12,
        hunchZ: reelingNow ? -0.14 : -0.04,
        squash: reelingNow ? -0.06 - Math.abs(pump) * 0.6 : -0.05,
        headYaw: isA ? -0.16 : 0.16,
        headPitch: reelingNow ? -0.08 : -0.12,
        headRoll: isA ? 0.10 : -0.10,
        squint: reelingNow,
        happyArc: happyNow,
        blush: happyNow ? 0.65 : 0.40,
        leftPawWorld: isA
          ? { x: -0.22, y: 0.86 + pump, z: 0.76 }
          : { x: -0.10, y: 0.76 - pump, z: 0.74 },
        rightPawWorld: isA
          ? { x: 0.14, y: 0.76 - pump, z: 0.74 }
          : { x: 0.22, y: 0.86 + pump, z: 0.76 },
        tailSpeedBoost: 4.8,
        tailWagBoost: 0.5,
      };
      const watcherPose: DuoChoreoPose = {
        active: true,
        shiftX: isA ? -0.06 : 0.06,
        hunchZ: 0.06,
        headYaw: isA ? -0.38 : 0.38,
        headPitch: happyNow ? -0.10 : 0.02,
        gazeX: isA ? -0.65 : 0.65,
        gazeY: happyNow ? 0.15 : -0.15,
        happyArc: happyNow,
        wideEyes: reelingNow ? 0.55 : 0,
        blush: happyNow ? 0.45 : 0.15,
        leftPawWorld: isA
          ? { x: -0.12, y: 0.72, z: 0.72 }
          : { x: -0.22, y: 0.74, z: 0.76 },
        rightPawWorld: isA
          ? { x: 0.22, y: 0.74, z: 0.76 }
          : { x: 0.12, y: 0.72, z: 0.72 },
        tailSpeedBoost: 2.2,
      };

      if (isA) {
        catAEngine?.setDuoChoreoPose(catcherPose);
        catBEngine?.setDuoChoreoPose(watcherPose);
      } else {
        catAEngine?.setDuoChoreoPose(watcherPose);
        catBEngine?.setDuoChoreoPose(catcherPose);
      }
      return;
    }

    if (demoPhase === 'big_bite') {
      const jitter = Math.sin(strainOscPhase * 1.1) * 0.025;
      const isSplit = fishingMode === 'split_assist';
      const aIsBiter = !isSplit || splitActiveBiter === 'A';
      const bIsBiter = !isSplit || splitActiveBiter === 'B';
      catAEngine?.setDuoChoreoPose({
        active: true,
        shiftX: (aIsBiter ? (isSplit ? -0.02 : 0.03) : 0.06) + jitter,
        hunchZ: aIsBiter ? 0.12 : 0.04,
        squash: -0.08,
        headYaw: isSplit ? (aIsBiter ? -0.10 : 0.16) : 0.10,
        headPitch: aIsBiter ? 0.20 : 0.06,
        headRoll: (aIsBiter ? 0.06 : -0.05) + jitter,
        gazeX: isSplit ? (aIsBiter ? -0.22 : 0.38) : 0.22,
        gazeY: aIsBiter ? -0.72 : -0.28,
        wideEyes: 1.0,
        airplaneEars: aIsBiter ? 0.62 : 0.25,
        blush: 0.32,
        leftPawWorld: aIsBiter ? pawsA.left : { x: -0.14, y: 0.90, z: 0.68 },
        rightPawWorld: aIsBiter ? pawsA.right : { x: 0.34, y: 0.90, z: 0.68 },
        tailSpeedBoost: 7.0,
        tailWagBoost: 0.65,
      });

      catBEngine?.setDuoChoreoPose({
        active: true,
        shiftX: (bIsBiter ? (isSplit ? 0.02 : -0.03) : -0.06) - jitter,
        hunchZ: bIsBiter ? 0.12 : 0.04,
        squash: -0.08,
        headYaw: isSplit ? (bIsBiter ? 0.10 : -0.16) : -0.10,
        headPitch: bIsBiter ? 0.20 : 0.06,
        headRoll: (bIsBiter ? -0.06 : 0.05) - jitter,
        gazeX: isSplit ? (bIsBiter ? 0.22 : -0.38) : -0.22,
        gazeY: bIsBiter ? -0.72 : -0.28,
        wideEyes: 1.0,
        airplaneEars: bIsBiter ? 0.62 : 0.25,
        blush: 0.32,
        leftPawWorld: bIsBiter ? pawsB.left : { x: -0.34, y: 0.90, z: 0.68 },
        rightPawWorld: bIsBiter ? pawsB.right : { x: 0.14, y: 0.90, z: 0.68 },
        tailSpeedBoost: 7.0,
        tailWagBoost: 0.65,
      });
      return;
    }

    if (demoPhase === 'radish_pull') {
      const pullK = 1 - Math.exp(-5.0 * dt);
      if (fishingMode === 'split_assist') {
        const youAreBiter = splitActiveBiter === 'A';
        const catcher = youAreBiter ? judgeA : judgeB;
        smoothPullA += ((youAreBiter ? (judgeA.holding ? 1 : 0) : assistImpulse) - smoothPullA) * pullK;
        smoothPullB += ((!youAreBiter ? (judgeB.holding ? 1 : 0) : assistImpulse) - smoothPullB) * pullK;
        const danger = !catcher.passed && catcher.progress < 0.22 ? 1 : 0;
        const heavePull = clamp(assistImpulse * 0.55 + assistPower * 0.45, 0, 1);
        const arrived = !hopActive || hopT >= 0.72;

        const buildCatcherPose = (isA: boolean): DuoChoreoPose => {
          const p = isA ? smoothPullA : smoothPullB;
          const paws = isA ? pawsA : pawsB;
          // Helper pulls catcher slightly back toward the rear while catcher braces on its rod!
          const tugDir = isA ? 1 : -1;
          return {
            active: true,
            shiftX: tugDir * (0.04 + heavePull * 0.08) + sway * 0.12,
            hunchZ: mix(0.04, -0.10, clamp(p * 0.6 + heavePull * 0.4, 0, 1)),
            squash: mix(breathe, -0.055, clamp(p * 0.5 + heavePull * 0.5, 0, 1)),
            headYaw: isA ? -0.12 : 0.12,
            headPitch: mix(0.14, 0.04, clamp(p * 0.5 + heavePull * 0.5, 0, 1)),
            headRoll: tugDir * (0.04 + heavePull * 0.08),
            gazeX: isA ? -0.26 : 0.26,
            gazeY: -0.58,
            happyArc: false,
            squint: false,
            wideEyes: danger > 0 ? 0.85 : 0,
            blush: catcher.onFish ? 0.44 : 0.18,
            airplaneEars: danger > 0 ? 0.65 : 0.20 + heavePull * 0.24,
            leftPawWorld: paws.left,
            rightPawWorld: paws.right,
            tailSpeedBoost: catcher.onFish ? 5.4 : 2.8,
            tailWagBoost: catcher.onFish ? 0.42 : 0.20,
          };
        };

        const buildHelperPose = (isA: boolean): DuoChoreoPose => {
          // isA === false: Cat B hopped behind Cat A -> reaches LEFT to hug A's waist & pulls RIGHT-BACK!
          // isA === true:  Cat A hopped behind Cat B -> reaches RIGHT to hug B's waist & pulls LEFT-BACK!
          const pullDir = isA ? -1 : 1;
          if (!arrived) {
            return {
              active: true,
              shiftX: -pullDir * 0.18,
              hunchZ: 0.12,
              squash: -0.10,
              headYaw: -pullDir * 0.36,
              headPitch: -0.04,
              headRoll: -pullDir * 0.12,
              gazeX: -pullDir * 0.65,
              gazeY: -0.08,
              wideEyes: 0.78,
              blush: 0.35,
              leftPawWorld: isA
                ? { x: 0.40, y: 0.80, z: 0.66 }
                : { x: -0.64, y: 0.90, z: 0.60 },
              rightPawWorld: isA
                ? { x: 0.64, y: 0.90, z: 0.60 }
                : { x: -0.40, y: 0.80, z: 0.66 },
              tailSpeedBoost: 7.5,
              tailWagBoost: 0.65,
            };
          }
          // FULL "拔萝卜式" 跑到后面抱腰使劲向后拉!
          return {
            active: true,
            shiftX: pullDir * (0.16 + heavePull * 0.16),
            hunchZ: -0.18 - heavePull * 0.14,
            squash: -0.05 - heavePull * 0.08,
            headYaw: -pullDir * (0.24 + heavePull * 0.06),
            headPitch: -0.06 - heavePull * 0.08,
            headRoll: pullDir * (0.14 + heavePull * 0.12),
            gazeX: -pullDir * 0.72,
            gazeY: -0.06,
            happyArc: assistPower >= 0.80,
            squint: false,
            blush: 0.40 + heavePull * 0.36,
            airplaneEars: 0.34 + heavePull * 0.32,
            leftPawWorld: isA
              ? { x: 0.54 - heavePull * 0.10, y: 0.68 - heavePull * 0.04, z: 0.68 }
              : { x: -0.74 + heavePull * 0.10, y: 0.82 - heavePull * 0.04, z: 0.60 },
            rightPawWorld: isA
              ? { x: 0.74 - heavePull * 0.10, y: 0.82 - heavePull * 0.04, z: 0.60 }
              : { x: -0.54 + heavePull * 0.10, y: 0.68 - heavePull * 0.04, z: 0.68 },
            tailSpeedBoost: 4.5 + heavePull * 6.0,
            tailWagBoost: 0.35 + heavePull * 0.45,
          };
        };

        catAEngine?.setDuoChoreoPose(youAreBiter ? buildCatcherPose(true) : buildHelperPose(true));
        catBEngine?.setDuoChoreoPose(youAreBiter ? buildHelperPose(false) : buildCatcherPose(false));
        return;
      }

      smoothPullA += ((judgeA.passed ? 0.35 : judgeA.holding ? 1 : 0) - smoothPullA) * pullK;
      smoothPullB += ((judgeB.passed ? 0.35 : judgeB.holding ? 1 : 0) - smoothPullB) * pullK;

      // Cat A: paws locked onto live 3D crank knob & cork handle, eyes open & steady on center bobber!
      const pA = smoothPullA;
      const dangerA = !judgeA.passed && judgeA.progress < 0.22 ? 1 : 0;
      catAEngine?.setDuoChoreoPose({
        active: true,
        shiftX: mix(0.01, 0.04, pA) + sway * 0.20,
        hunchZ: mix(0.05, -0.06, pA),
        squash: mix(breathe, -0.035, pA),
        headYaw: 0.09,
        headPitch: judgeA.passed ? -0.05 : mix(0.15, 0.09, pA),
        headRoll: judgeA.passed ? 0.05 : mix(-0.01, 0.04, pA),
        gazeX: 0.18,
        gazeY: -0.64,
        happyArc: judgeA.passed,
        squint: false,
        wideEyes: dangerA > 0 ? 0.85 : 0,
        blush: judgeA.passed ? 0.72 : judgeA.onFish ? 0.38 : 0.12,
        airplaneEars: dangerA > 0 ? 0.65 : pA * 0.16,
        leftPawWorld: pawsA.left,
        rightPawWorld: pawsA.right,
        tailSpeedBoost: judgeA.passed ? 4.2 : judgeA.onFish ? 4.8 : 2.4,
        tailWagBoost: judgeA.passed ? 0.45 : judgeA.onFish ? 0.36 : 0.16,
      });

      // Cat B: mirrored live 3D cork handle & crank knob grip (eyes open steady, happyArc only when 100% passed!)
      const pB = smoothPullB;
      const dangerB = !judgeB.passed && judgeB.progress < 0.22 ? 1 : 0;
      catBEngine?.setDuoChoreoPose({
        active: true,
        shiftX: mix(-0.01, -0.04, pB) - sway * 0.20,
        hunchZ: mix(0.05, -0.06, pB),
        squash: mix(-breathe, -0.035, pB),
        headYaw: -0.09,
        headPitch: judgeB.passed ? -0.05 : mix(0.15, 0.09, pB),
        headRoll: judgeB.passed ? -0.05 : mix(0.01, -0.04, pB),
        gazeX: -0.18,
        gazeY: -0.64,
        happyArc: judgeB.passed,
        squint: false,
        wideEyes: dangerB > 0 ? 0.85 : 0,
        blush: judgeB.passed ? 0.72 : judgeB.onFish ? 0.38 : 0.12,
        airplaneEars: dangerB > 0 ? 0.65 : pB * 0.16,
        leftPawWorld: pawsB.left,
        rightPawWorld: pawsB.right,
        tailSpeedBoost: judgeB.passed ? 4.2 : judgeB.onFish ? 4.8 : 2.4,
        tailWagBoost: judgeB.passed ? 0.45 : judgeB.onFish ? 0.36 : 0.16,
      });

      sweatSpawnTimer -= dt;
      if (sweatSpawnTimer <= 0) {
        sweatSpawnTimer = 0.60;
        if (catAEngine && (!judgeA.onFish || dangerA > 0) && !judgeA.passed) {
          const hp = catAEngine.getDuoHeadWorldPos();
          catAEngine.spawnDuoFx(
            'sweat',
            { x: hp.x + 0.28, y: hp.y + 0.18, z: hp.z + 0.22 },
            { x: 0.30, y: 0.28, z: 0.05 },
            0.22,
            0.64,
          );
        }
        if (catBEngine && (!judgeB.onFish || dangerB > 0) && !judgeB.passed) {
          const hp = catBEngine.getDuoHeadWorldPos();
          catBEngine.spawnDuoFx(
            'sweat',
            { x: hp.x - 0.28, y: hp.y + 0.18, z: hp.z + 0.22 },
            { x: -0.30, y: 0.28, z: 0.05 },
            0.22,
            0.64,
          );
        }
      }
      return;
    }

    if (demoPhase === 'fight_failed') {
      const shudder = Math.sin(strainOscPhase * 1.1) * 0.05 * Math.exp(-phaseElapsed * 1.4);
      catAEngine?.setDuoChoreoPose({
        active: true,
        shiftX: lastFailReason === 'fail_a' ? 0.16 + shudder : -0.04,
        hunchZ: lastFailReason === 'fail_a' ? -0.12 : 0.12,
        squash: -0.10,
        headYaw: lastFailReason === 'fail_a' ? 0.22 : 0.34,
        headPitch: 0.14,
        headRoll: lastFailReason === 'fail_a' ? 0.16 + shudder : -0.10,
        wideEyes: 1.0,
        airplaneEars: 0.92,
        blush: 0.42,
        leftPawWorld: { x: -0.34, y: 0.94, z: 0.56 },
        rightPawWorld: { x: 0.26, y: 0.88, z: 0.58 },
        tailSpeedBoost: 0.5,
      });
      catBEngine?.setDuoChoreoPose({
        active: true,
        shiftX: lastFailReason === 'fail_b' ? -0.16 - shudder : 0.04,
        hunchZ: lastFailReason === 'fail_b' ? -0.12 : 0.12,
        squash: -0.10,
        headYaw: lastFailReason === 'fail_b' ? -0.22 : -0.34,
        headPitch: 0.14,
        headRoll: lastFailReason === 'fail_b' ? -0.16 - shudder : 0.10,
        wideEyes: 1.0,
        airplaneEars: 0.92,
        blush: 0.42,
        leftPawWorld: { x: -0.26, y: 0.88, z: 0.58 },
        rightPawWorld: { x: 0.34, y: 0.94, z: 0.56 },
        tailSpeedBoost: 0.5,
      });
      return;
    }

    if (demoPhase === 'ssr_victory') {
      // Smooth KuroCat fishingDesktop.ts-style caught pose: gentle happy hop, crescent smile, soft head sway, cupped paws!
      const caughtHop = Math.abs(Math.sin(cheerOscPhase)) * 0.06;
      const headSway = Math.sin(cheerOscPhase * 0.65) * 0.06;
      const pawLift = smoothstep(0.18, 0.72, phaseElapsed);

      catAEngine?.setDuoChoreoPose({
        active: true,
        shiftX: 0,
        hunchZ: -0.05,
        squash: -caughtHop * 0.48,
        headYaw: 0.10 + headSway,
        headPitch: -0.08,
        headRoll: headSway * 0.9,
        happyArc: true,
        blush: 0.76,
        leftPawWorld: { x: mix(-0.18, -0.22, pawLift), y: mix(0.76, 0.98, pawLift) + caughtHop * 0.4, z: 0.72 },
        rightPawWorld: { x: mix(0.14, 0.26, pawLift), y: mix(0.72, 0.98, pawLift) + caughtHop * 0.4, z: 0.74 },
        tailSpeedBoost: 3.4,
        tailWagBoost: 0.35,
      });
      catBEngine?.setDuoChoreoPose({
        active: true,
        shiftX: 0,
        hunchZ: -0.05,
        squash: -caughtHop * 0.48,
        headYaw: -0.10 - headSway,
        headPitch: -0.08,
        headRoll: -headSway * 0.9,
        happyArc: true,
        blush: 0.76,
        leftPawWorld: { x: mix(-0.14, -0.26, pawLift), y: mix(0.72, 0.98, pawLift) + caughtHop * 0.4, z: 0.74 },
        rightPawWorld: { x: mix(0.18, 0.22, pawLift), y: mix(0.76, 0.98, pawLift) + caughtHop * 0.4, z: 0.72 },
        tailSpeedBoost: 3.4,
        tailWagBoost: 0.35,
      });

      victoryFxTimer -= dt;
      if (victoryFxTimer <= 0) {
        victoryFxTimer = 0.85;
        for (const eng of [catAEngine, catBEngine]) {
          if (!eng) continue;
          const hp = eng.getDuoHeadWorldPos();
          eng.spawnDuoFx(
            Math.random() < 0.5 ? 'heart' : 'sparkle',
            { x: hp.x + (Math.random() - 0.5) * 0.52, y: hp.y + 0.36, z: hp.z + 0.26 },
            { x: (Math.random() - 0.5) * 0.20, y: 0.30, z: 0.04 },
            0.22,
            0.9,
          );
        }
      }
    }
  }

  // ── Resize & Camera Projection Calibration ──────────────────────────────
  function calibrateCatProjectionMetrics(): boolean {
    if (!catAEngine) return false;
    const intern = getCatInternals(catAEngine);
    if (intern.camera.position.lengthSq() < 1.0) return false;
    intern.camera.updateMatrixWorld(true);
    const bot = tmpV0.set(0.02, 0.0, -0.02).project(intern.camera);
    const top = tmpV1.set(0.02, CAT_NATIVE_CROWN_Y, -0.02).project(intern.camera);
    const uBot = bot.x * 0.5 + 0.5;
    const vBot = -bot.y * 0.5 + 0.5;
    const vTop = -top.y * 0.5 + 0.5;
    if (Number.isFinite(vBot) && Number.isFinite(vTop) && vBot - vTop > 0.25) {
      catBottomU = clamp(uBot, 0.4, 0.6);
      catBottomV = clamp(vBot, 0.58, 0.82);
      catCrownV = clamp(vTop, 0.06, 0.35);
      return true;
    }
    return false;
  }

  function resizeStage(): void {
    if (!stageEl || !stageCam || !backRenderer || !frontRenderer) return;
    const rect = stageEl.getBoundingClientRect();
    stageW = Math.max(desktopCfg ? 150 : 420, Math.round(rect.width));
    stageH = Math.max(desktopCfg ? 110 : 320, Math.round(rect.height));

    const aspect = stageW / stageH;
    stageCam.aspect = aspect;
    stageCam.updateProjectionMatrix();

    // Responsive distance keeping the ENTIRE wide 4.70-unit big sailboat, sail, & foreground water heroically framed!
    const tanHalfFov = Math.tan((stageCam.fov * Math.PI) / 360);
    const reqHalfW = 3.08;
    const reqHalfH = 2.02;
    const dist = Math.max(reqHalfH / tanHalfFov, reqHalfW / (tanHalfFov * Math.max(0.7, aspect)));
    stageCam.position.set(
      stageAnchor.x,
      stageAnchor.y + Math.sin(stageElevRad) * dist,
      stageAnchor.z + Math.cos(stageElevRad) * dist,
    );
    stageCam.lookAt(stageAnchor);
    stageCam.updateMatrixWorld(true);

    const dpr = getCoopCanvasDpr(1.5);
    backRenderer.setPixelRatio(dpr);
    backRenderer.setSize(stageW, stageH, false);
    frontRenderer.setPixelRatio(dpr);
    frontRenderer.setSize(stageW, stageH, false);

    if (vfxCanvas) {
      vfxCanvas.width = Math.round(stageW * dpr);
      vfxCanvas.height = Math.round(stageH * dpr);
    }

    // Compute exact square canvas size for Cat A & Cat B so their 3D scale matches the 3D big sailboat 1:1!
    calibrateCatProjectionMetrics();
    const pBot = { x: 0, y: 0 };
    const pTop = { x: 0, y: 0 };
    projectStageWorld(tmpV0.set(CAT_A_SEAT_X, CAT_SEAT_Y, CAT_SEAT_Z), pBot);
    projectStageWorld(tmpV1.set(CAT_A_SEAT_X, CAT_SEAT_Y + CAT_WORLD_HEIGHT, CAT_SEAT_Z), pTop);
    baseProjectedCatHPx = Math.max(desktopCfg ? 36 : 64, pBot.y - pTop.y);
    const catFracH = Math.max(0.32, catBottomV - catCrownV);
    baseCatBoxPx = Math.round(clamp(baseProjectedCatHPx / catFracH, desktopCfg ? 84 : 160, 480));

    for (const slot of [slotAEl, slotBEl]) {
      if (!slot) continue;
      slot.style.width = `${baseCatBoxPx}px`;
      slot.style.height = `${baseCatBoxPx}px`;
      slot.style.transformOrigin = `${(catBottomU * 100).toFixed(2)}% ${(catBottomV * 100).toFixed(2)}%`;
    }
    catAEngine?.resize();
    catBEngine?.resize();
    calibrateCatProjectionMetrics();
  }

  /** Renders KuroCat's authentic vertical glass aquarium judgment tube (matching src/fishingDesktop.ts!). */
  function drawKuroCatJudgeTube(
    c: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    scale: number,
    slot: DualJudgeSlot,
    label: string,
    keyHint: string,
    isReadOnly = false,
    coopMode: 'sync' | 'lending' | 'receiving' | null = null,
  ): void {
    const baseW = 50;
    const baseH = 204;
    const halfW = baseW * 0.5;
    const halfH = baseH * 0.5;
    const p = clamp(slot.progress, 0, 1);
    const isLow = !slot.passed && p < 0.24;
    const isPassed = slot.passed;

    c.save();
    c.globalAlpha = clamp(judgeAppear * 1.15, 0, 1);
    c.translate(cx, cy);
    c.scale(scale, scale);

    // Outer dark glass capsule (dashed rim on read-only spectator bar; radiant golden/pink aura during Sync / Rescue!)
    c.fillStyle = isReadOnly ? 'rgba(7, 13, 24, 0.86)' : 'rgba(7, 13, 24, 0.94)';
    if (coopMode === 'sync') {
      c.shadowColor = 'rgba(253, 224, 71, 0.65)';
      c.shadowBlur = 14;
    } else if (coopMode === 'lending') {
      c.shadowColor = 'rgba(251, 191, 36, 0.72)';
      c.shadowBlur = 14;
    } else if (coopMode === 'receiving') {
      c.shadowColor = 'rgba(244, 114, 182, 0.78)';
      c.shadowBlur = 16;
    }
    c.beginPath();
    traceRoundRectPath(c, -halfW, -halfH, baseW, baseH, 13);
    c.fill();
    c.strokeStyle =
      coopMode === 'receiving'
        ? '#f472b6'
        : coopMode === 'lending'
          ? '#fbbf24'
          : isPassed || coopMode === 'sync'
            ? '#fde047'
            : isLow
              ? '#ff2e4c'
              : slot.onFish
                ? isReadOnly
                  ? 'rgba(125, 211, 252, 0.84)'
                  : 'rgba(212, 240, 68, 0.92)'
                : isReadOnly
                  ? 'rgba(125, 211, 252, 0.44)'
                  : 'rgba(148, 163, 184, 0.48)';
    c.lineWidth = coopMode || isPassed || slot.onFish || isLow ? 2.2 : 1.35;
    if (isReadOnly && !isPassed && !isLow && !coopMode) c.setLineDash([4.5, 3]);
    c.stroke();
    c.setLineDash([]);
    c.shadowBlur = 0;

    const pad = 5;
    const gap = 4;
    const progW = 8;
    const colX = -halfW + pad;
    const colY = -halfH + 6;
    const colW = baseW - pad * 2 - gap - progW; // 28px
    const colH = baseH - 12; // 192px

    // Water-column aquarium gradient (exact KuroCat palette!)
    const cg = c.createLinearGradient(0, colY, 0, colY + colH);
    cg.addColorStop(0, '#1e6991');
    cg.addColorStop(0.45, '#104064');
    cg.addColorStop(1, '#081e36');
    c.fillStyle = cg;
    c.beginPath();
    traceRoundRectPath(c, colX, colY, colW, colH, 9);
    c.fill();

    c.save();
    c.beginPath();
    traceRoundRectPath(c, colX, colY, colW, colH, 9);
    c.clip();

    // Soft slanted caustic ray
    const rayGrad = c.createLinearGradient(colX, colY, colX + colW * 0.9, colY + colH * 0.5);
    rayGrad.addColorStop(0, 'rgba(125, 211, 252, 0.25)');
    rayGrad.addColorStop(1, 'rgba(125, 211, 252, 0)');
    c.fillStyle = rayGrad;
    c.beginPath();
    c.moveTo(colX + 2, colY);
    c.lineTo(colX + colW * 0.58, colY);
    c.lineTo(colX + colW * 0.92, colY + colH * 0.48);
    c.lineTo(colX + colW * 0.22, colY + colH * 0.48);
    c.closePath();
    c.fill();

    // Rising micro-bubbles
    for (let i = 0; i < 4; i++) {
      const by = colY + colH - ((slot.bubblePhase * (26 + i * 6) + i * 52) % (colH + 14));
      const bx = colX + 5 + ((i * 7) % (colW - 10)) + Math.sin(waterPhase + i) * 1.4;
      c.strokeStyle = 'rgba(186, 230, 253, 0.30)';
      c.lineWidth = 0.9;
      c.beginPath();
      c.arc(bx, by, 1.3 + (i % 2) * 0.45, 0, TAU);
      c.stroke();
    }

    // Luminous Catch Float-Bar
    const barPxH = colH * activeBarH;
    const barPxY = colY + colH - (slot.barPos + activeBarH) * colH;
    const barPad = 2.5;
    const barInnerW = colW - barPad * 2;
    const barGrad = c.createLinearGradient(colX + barPad, barPxY, colX + colW - barPad, barPxY + barPxH);
    if (isPassed) {
      barGrad.addColorStop(0, 'rgba(250, 204, 21, 0.94)');
      barGrad.addColorStop(0.5, 'rgba(254, 240, 138, 0.98)');
      barGrad.addColorStop(1, 'rgba(245, 158, 11, 0.92)');
    } else if (slot.onFish) {
      barGrad.addColorStop(0, 'rgba(132, 232, 74, 0.90)');
      barGrad.addColorStop(0.5, 'rgba(212, 240, 68, 0.94)');
      barGrad.addColorStop(1, 'rgba(74, 222, 128, 0.88)');
    } else {
      barGrad.addColorStop(0, 'rgba(74, 222, 128, 0.34)');
      barGrad.addColorStop(0.5, 'rgba(134, 239, 172, 0.42)');
      barGrad.addColorStop(1, 'rgba(56, 189, 248, 0.32)');
    }
    if (slot.onFish || isPassed) {
      c.shadowColor = isPassed ? 'rgba(250, 204, 21, 0.72)' : 'rgba(190, 242, 100, 0.62)';
      c.shadowBlur = 8;
    }
    c.fillStyle = barGrad;
    c.beginPath();
    traceRoundRectPath(c, colX + barPad, barPxY, barInnerW, barPxH, 5.5);
    c.fill();
    c.shadowBlur = 0;

    c.strokeStyle = isPassed
      ? '#fef9c3'
      : slot.onFish
        ? '#f7fee7'
        : 'rgba(187, 247, 208, 0.65)';
    c.lineWidth = slot.onFish || isPassed ? 1.5 : 1.0;
    c.beginPath();
    traceRoundRectPath(c, colX + barPad, barPxY, barInnerW, barPxH, 5.5);
    c.stroke();

    // Upward chevron when holding lift!
    if (slot.holding && !isPassed) {
      const chevY = barPxY + 8.5;
      c.strokeStyle = slot.onFish ? 'rgba(15, 23, 42, 0.62)' : 'rgba(255, 255, 255, 0.82)';
      c.lineWidth = 1.6;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(colX + colW * 0.5 - 3.5, chevY + 1.8);
      c.lineTo(colX + colW * 0.5, chevY - 1.8);
      c.lineTo(colX + colW * 0.5 + 3.5, chevY + 1.8);
      c.stroke();
      c.lineCap = 'butt';
    }

    // Mystery "?" fish bubble inside water column (authentic KuroCat fishing icon!)
    const fishY = colY + colH - slot.fishPos * colH;
    const jitter = slot.onFish && !isPassed ? Math.sin(strainOscPhase * 2.2) * 1.2 : 0;
    const fx = colX + colW * 0.5 + jitter;
    c.fillStyle = isPassed ? '#fef08a' : slot.onFish ? '#fff7d6' : '#e0f2fe';
    c.strokeStyle = isPassed ? '#ca8a04' : slot.onFish ? '#65a30d' : '#0284c7';
    c.lineWidth = 1.6;
    c.beginPath();
    c.arc(fx, fishY, 8.6, 0, TAU);
    c.fill();
    c.stroke();
    c.fillStyle = isPassed ? '#854d0e' : '#0f172a';
    c.font = '900 11px "Microsoft YaHei UI", system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(isPassed ? '✓' : '?', fx, fishY + 0.5);

    c.restore(); // end clip

    // Glass bezel
    c.strokeStyle = isPassed
      ? 'rgba(253, 224, 71, 0.72)'
      : slot.onFish
        ? 'rgba(212, 240, 68, 0.52)'
        : 'rgba(148, 163, 184, 0.30)';
    c.lineWidth = 1.2;
    c.beginPath();
    traceRoundRectPath(c, colX, colY, colW, colH, 9);
    c.stroke();

    // Right-side 8px vertical progress gauge
    const progX = colX + colW + gap;
    c.fillStyle = 'rgba(5, 9, 16, 0.92)';
    c.beginPath();
    traceRoundRectPath(c, progX, colY, progW, colH, 4);
    c.fill();
    const fillH = Math.max(4, (colH - 3) * p);
    const fillTopY = colY + colH - 1.5 - fillH;
    c.fillStyle = isPassed ? '#fde047' : isLow ? '#ff2e4c' : '#d4f044';
    c.beginPath();
    traceRoundRectPath(c, progX + 1.5, fillTopY, progW - 3, fillH, 2.8);
    c.fill();
    c.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    c.lineWidth = 0.9;
    c.beginPath();
    traceRoundRectPath(c, progX, colY, progW, colH, 4);
    c.stroke();

    // Keep top/bottom pills 100% inside [2, stageW - 2] even at 47% (~250px) small scale!
    const clampPillCenterX = (pillW: number): number => {
      const halfScaled = pillW * 0.5 * scale;
      if (cx - halfScaled < 2) return (2 + halfScaled - cx) / scale;
      if (cx + halfScaled > stageW - 2) return (stageW - 2 - halfScaled - cx) / scale;
      return 0;
    };

    // Top compact label pill above the tube
    const topLabel = isPassed ? `✅ ${label}` : label;
    c.font = '900 10.5px "Microsoft YaHei UI", system-ui, sans-serif';
    const tw = c.measureText(topLabel).width;
    const bw = Math.max(54, tw + 12);
    const topPx = clampPillCenterX(bw);
    c.fillStyle = isPassed ? 'rgba(250, 204, 21, 0.94)' : isLow ? 'rgba(255, 46, 76, 0.92)' : 'rgba(15, 23, 42, 0.92)';
    c.beginPath();
    traceRoundRectPath(c, topPx - bw * 0.5, -halfH - 22, bw, 18, 9);
    c.fill();
    c.fillStyle = isPassed ? '#111827' : '#f8fafc';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(topLabel, topPx, -halfH - 12.5);

    // Bottom percentage + key hint / live co-op status pill under the tube
    const botLabel =
      coopMode === 'lending'
        ? `⚡ 输力 ${Math.round(p * 100)}%`
        : coopMode === 'receiving'
          ? `💖 +救援 ${Math.round(p * 100)}%`
          : isPassed
            ? '100% 锁定'
            : coopMode === 'sync'
              ? fishingMode === 'split_assist'
                ? `🔥 ${Math.round(p * 100)}% ×${(0.85 + assistPower * 0.75).toFixed(2)}`
                : `✨ ${Math.round(p * 100)}% ×1.35`
              : `${Math.round(p * 100)}% · ${keyHint}`;
    const btw = c.measureText(botLabel).width;
    const bbw = Math.max(58, btw + 12);
    const botPx = clampPillCenterX(bbw);
    c.fillStyle =
      coopMode === 'lending'
        ? 'rgba(120, 53, 15, 0.92)'
        : coopMode === 'receiving'
          ? 'rgba(131, 24, 67, 0.92)'
          : 'rgba(10, 16, 30, 0.88)';
    c.beginPath();
    traceRoundRectPath(c, botPx - bbw * 0.5, halfH + 5, bbw, 17, 8.5);
    c.fill();
    c.fillStyle =
      coopMode === 'lending'
        ? '#fde68a'
        : coopMode === 'receiving'
          ? '#fbcfe8'
          : isPassed || coopMode === 'sync'
            ? '#fde047'
            : isLow
              ? '#fda4af'
              : isReadOnly
                ? '#7dd3fc'
                : '#d8f85a';
    c.fillText(botLabel, botPx, halfH + 14);

    c.restore();
  }

  /** Matching vertical capsule showing the Helper's Space-Mash Assist Momentum (分开垂钓 · 帮拉模式!). */
  function drawAssistMashTube(
    c: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    scale: number,
    isYouHelper: boolean,
  ): void {
    const baseW = 50;
    const baseH = 204;
    const halfW = baseW * 0.5;
    const halfH = baseH * 0.5;
    const p = clamp(assistPower, 0, 1);
    const multStr = `×${(0.85 + p * 0.75).toFixed(2)}`;
    const isHot = p >= 0.6;

    c.save();
    c.globalAlpha = clamp(judgeAppear * 1.15, 0, 1);
    c.translate(cx, cy);
    c.scale(scale * (1 + assistImpulse * 0.045), scale * (1 + assistImpulse * 0.045));

    c.fillStyle = isYouHelper ? 'rgba(18, 12, 8, 0.94)' : 'rgba(12, 16, 28, 0.88)';
    if (isHot) {
      c.shadowColor = 'rgba(251, 191, 36, 0.72)';
      c.shadowBlur = 14;
    }
    c.beginPath();
    traceRoundRectPath(c, -halfW, -halfH, baseW, baseH, 13);
    c.fill();
    c.strokeStyle = isHot ? '#fde047' : p > 0.2 ? '#fb923c' : 'rgba(148, 163, 184, 0.45)';
    c.lineWidth = isHot ? 2.2 : 1.5;
    if (!isYouHelper && !isHot) c.setLineDash([4.5, 3]);
    c.stroke();
    c.setLineDash([]);
    c.shadowBlur = 0;

    // Inner fiery momentum chamber
    const pad = 6;
    const colX = -halfW + pad;
    const colY = -halfH + 8;
    const colW = baseW - pad * 2;
    const colH = baseH - 16;
    c.fillStyle = 'rgba(15, 23, 42, 0.94)';
    c.beginPath();
    traceRoundRectPath(c, colX, colY, colW, colH, 9);
    c.fill();

    const fillH = Math.max(8, (colH - 4) * p);
    const fillTopY = colY + colH - 2 - fillH;
    const fg = c.createLinearGradient(0, colY + colH, 0, colY);
    fg.addColorStop(0, '#ea580c');
    fg.addColorStop(0.55, '#f59e0b');
    fg.addColorStop(1, '#fef08a');
    c.fillStyle = fg;
    c.beginPath();
    traceRoundRectPath(c, colX + 2, fillTopY, colW - 4, fillH, 7);
    c.fill();

    // Pulsing icon + live multiplier centered inside chamber
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '900 18px "Segoe UI Emoji", "Microsoft YaHei UI", sans-serif';
    c.fillText(isHot ? '🔥' : '💪', 0, -20 - assistImpulse * 5);
    c.fillStyle = '#ffffff';
    c.font = '900 12px "Microsoft YaHei UI", system-ui, sans-serif';
    c.strokeStyle = 'rgba(10, 12, 20, 0.85)';
    c.lineWidth = 3;
    c.strokeText(multStr, 0, 8);
    c.fillText(multStr, 0, 8);
    c.fillStyle = '#fde68a';
    c.font = '900 10px "Microsoft YaHei UI", system-ui, sans-serif';
    c.fillText(`${assistMashCount}敲`, 0, 28);

    const effScale = scale * (1 + assistImpulse * 0.045);
    const clampAssistPillX = (pillW: number): number => {
      const halfScaled = pillW * 0.5 * effScale;
      if (cx - halfScaled < 2) return (2 + halfScaled - cx) / effScale;
      if (cx + halfScaled > stageW - 2) return (stageW - 2 - halfScaled - cx) / effScale;
      return 0;
    };

    // Top label pill
    const canControlB = !desktopCfg && partnerMode === 'dual_keys';
    const topLabel = isYouHelper ? '💪 狂按帮拉' : desktopCfg ? '💪 好友帮拉' : '💪 搭档帮拉';
    c.font = '900 10.5px "Microsoft YaHei UI", system-ui, sans-serif';
    const bw = Math.max(58, c.measureText(topLabel).width + 12);
    const topPx = clampAssistPillX(bw);
    c.fillStyle = isHot ? 'rgba(217, 119, 6, 0.95)' : 'rgba(15, 23, 42, 0.92)';
    c.beginPath();
    traceRoundRectPath(c, topPx - bw * 0.5, -halfH - 22, bw, 18, 9);
    c.fill();
    c.fillStyle = '#fef9c3';
    c.fillText(topLabel, topPx, -halfH - 12.5);

    // Bottom hint pill
    const botLabel = isYouHelper
      ? '狂按 Space'
      : desktopCfg
        ? '好友帮拉中'
        : canControlB
          ? '狂按 L/Enter'
          : 'AI 帮拉中';
    const bbw = Math.max(58, c.measureText(botLabel).width + 12);
    const botPx = clampAssistPillX(bbw);
    c.fillStyle = 'rgba(10, 16, 30, 0.90)';
    c.beginPath();
    traceRoundRectPath(c, botPx - bbw * 0.5, halfH + 5, bbw, 17, 8.5);
    c.fill();
    c.fillStyle = isHot ? '#fde047' : '#fdba74';
    c.fillText(botLabel, botPx, halfH + 14);

    c.restore();
  }

  // ── 2D Front VFX Overlay (Y-Rig Highlight OR Split-Assist VFX + KuroCat Glass Tubes + Callouts) ──
  function renderFrontVfx(dt: number): void {
    if (!vfxCanvas || !vfxCtx) return;
    const dpr = getCoopCanvasDpr(1.5);
    vfxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    vfxCtx.clearRect(0, 0, stageW, stageH);

    // Responsive judge-tube metrics shared by rescue arc & left/right vertical judge bars (fits cleanly even at 47% ~250px!)
    const topReserve = desktopCfg ? (stageW <= 268 ? 25 : stageW <= 360 ? 29 : 36) : 24;
    const botReserve = desktopCfg ? (stageW <= 268 ? 24 : stageW <= 360 ? 28 : 38) : 24;
    const availTubeH = Math.max(84, stageH - topReserve - botReserve);
    const tubeScale = desktopCfg
      ? clamp(Math.min(availTubeH / 252, stageW / 440), 0.36, 0.82)
      : clamp(stageH / 560, 0.82, 1.06);
    const edgePad = desktopCfg ? clamp(Math.round(50 * tubeScale), 24, 42) : 64;
    const tubeHalfSpanY = 124 * tubeScale;
    const tubeMinY = topReserve + tubeHalfSpanY;
    const tubeMaxY = Math.max(tubeMinY, stageH - botReserve - tubeHalfSpanY);
    const centerY = desktopCfg ? clamp(stageH * 0.48, tubeMinY, tubeMaxY) : stageH * 0.45;
    const arcInsetX = Math.round(24 * tubeScale);

    // 1. ALWAYS-ON Crisp 2D Highlight over our 3D Y-Rig (ONLY in y_dual mode!)
    if (fishingMode === 'y_dual' && stageCam && demoPhase !== 'ssr_victory' && demoPhase !== 'fight_failed') {
      const tipAPt = { x: stageW * 0.36, y: stageH * 0.48 };
      const tipBPt = { x: stageW * 0.64, y: stageH * 0.48 };
      const knotPt = { x: stageW * 0.50, y: stageH * 0.58 };
      const bobPt = { x: stageW * 0.50, y: stageH * 0.72 };
      if (rodA) {
        rodA.getTipWorldPos(tipWorldA);
        projectStageWorld(tipWorldA, tipAPt);
      }
      if (rodB) {
        rodB.getTipWorldPos(tipWorldB);
        projectStageWorld(tipWorldB, tipBPt);
      }
      projectStageWorld(yKnotWorld, knotPt);
      projectStageWorld(sharedBobberWorld, bobPt);

      const isActive = demoPhase === 'big_bite' || demoPhase === 'radish_pull';
      const isSyncing = demoPhase === 'radish_pull' && syncBoostActive;
      const colA = isActive
        ? aLendingToB
          ? '#fbbf24'
          : bLendingToA
            ? '#f472b6'
            : isSyncing || judgeA.passed
              ? '#fde047'
              : judgeA.progress < 0.24
                ? '#ff2e4c'
                : judgeA.onFish
                  ? '#bef264'
                  : '#fb923c'
        : 'rgba(224, 242, 254, 0.85)';
      const colB = isActive
        ? bLendingToA
          ? '#fbbf24'
          : aLendingToB
            ? '#f472b6'
            : isSyncing || judgeB.passed
              ? '#fde047'
              : judgeB.progress < 0.24
                ? '#ff2e4c'
                : judgeB.onFish
                  ? '#bef264'
                  : '#fb923c'
        : 'rgba(224, 242, 254, 0.85)';
      const colTrunk = isActive
        ? isSyncing || (judgeA.passed && judgeB.passed)
          ? '#fde047'
          : judgeA.onFish && judgeB.onFish
            ? '#bef264'
            : '#f8fafc'
        : 'rgba(240, 249, 255, 0.92)';

      const drawSeg = (x0: number, y0: number, x1: number, y1: number, col: string, lw: number, sag: number) => {
        vfxCtx!.save();
        vfxCtx!.strokeStyle = col;
        vfxCtx!.lineWidth = lw;
        vfxCtx!.lineCap = 'round';
        if (isActive) {
          vfxCtx!.shadowColor = col;
          vfxCtx!.shadowBlur = isSyncing || aLendingToB || bLendingToA ? 14 : 9;
        }
        vfxCtx!.beginPath();
        vfxCtx!.moveTo(x0, y0);
        vfxCtx!.quadraticCurveTo((x0 + x1) * 0.5, (y0 + y1) * 0.5 + sag, x1, y1);
        vfxCtx!.stroke();
        vfxCtx!.restore();
      };

      const lw = isSyncing ? 3.2 : isActive ? 2.6 : 1.7;
      drawSeg(tipAPt.x, tipAPt.y, knotPt.x, knotPt.y, colA, lw, isActive ? 2 : 7);
      drawSeg(tipBPt.x, tipBPt.y, knotPt.x, knotPt.y, colB, lw, isActive ? 2 : 7);
      drawSeg(knotPt.x, knotPt.y, bobPt.x, bobPt.y, colTrunk, isSyncing ? 3.6 : isActive ? 3.0 : 2.0, 0);

      // Animated golden energy sparks sliding down both Y-arms into the knot during 合拍共振!
      if (syncGlow > 0.08) {
        vfxCtx.save();
        vfxCtx.globalAlpha = syncGlow * 0.92;
        for (let i = 0; i < 3; i++) {
          const u = ((coopFxPhase * 0.65 + i / 3) % 1);
          const lx = mix(tipAPt.x, knotPt.x, u);
          const ly = mix(tipAPt.y, knotPt.y, u);
          const rx = mix(tipBPt.x, knotPt.x, u);
          const ry = mix(tipBPt.y, knotPt.y, u);
          vfxCtx.fillStyle = '#fef9c3';
          vfxCtx.shadowColor = '#fde047';
          vfxCtx.shadowBlur = 10;
          vfxCtx.beginPath();
          vfxCtx.arc(lx, ly, 3.0, 0, TAU);
          vfxCtx.arc(rx, ry, 3.0, 0, TAU);
          vfxCtx.fill();
        }
        // Expanding golden resonance ring around the Y-knot
        const ringU = (coopFxPhase * 0.55) % 1;
        vfxCtx.strokeStyle = `rgba(253, 224, 71, ${(1 - ringU) * 0.85 * syncGlow})`;
        vfxCtx.lineWidth = 2.2;
        vfxCtx.beginPath();
        vfxCtx.arc(knotPt.x, knotPt.y, 7 + ringU * 20, 0, TAU);
        vfxCtx.stroke();
        vfxCtx.restore();
      }

      // Golden Y-Swivel Knot highlight
      vfxCtx.save();
      vfxCtx.fillStyle = isSyncing ? '#fef08a' : '#fde047';
      vfxCtx.strokeStyle = '#92400e';
      vfxCtx.lineWidth = 1.6;
      vfxCtx.shadowColor = isSyncing ? 'rgba(253, 224, 71, 0.95)' : 'rgba(250, 204, 21, 0.7)';
      vfxCtx.shadowBlur = isSyncing ? 16 : isActive ? 10 : 5;
      vfxCtx.beginPath();
      vfxCtx.arc(knotPt.x, knotPt.y, isSyncing ? 6.4 : isActive ? 5.2 : 4.2, 0, TAU);
      vfxCtx.fill();
      vfxCtx.stroke();
      vfxCtx.restore();

      // Compact floating badge above the Y-knot for active 合拍共振 or 分力救援!
      if (demoPhase === 'radish_pull' && (aLendingToB || bLendingToA || syncBoostActive)) {
        const badgeText = aLendingToB
          ? '⚡ 分力输送 →'
          : bLendingToA
            ? '← 💖 搭档分力救援'
            : '✨ 合拍 ×1.35';
        vfxCtx.save();
        vfxCtx.font = '900 11px "Microsoft YaHei UI", system-ui, sans-serif';
        const bw = vfxCtx.measureText(badgeText).width + 16;
        const bx = knotPt.x - bw * 0.5;
        const by = knotPt.y - 30;
        vfxCtx.fillStyle = aLendingToB
          ? 'rgba(217, 119, 6, 0.94)'
          : bLendingToA
            ? 'rgba(190, 24, 93, 0.92)'
            : 'rgba(20, 28, 12, 0.90)';
        vfxCtx.strokeStyle = aLendingToB ? '#fef08a' : bLendingToA ? '#fbcfe8' : '#fde047';
        vfxCtx.lineWidth = 1.4;
        vfxCtx.shadowColor = aLendingToB ? '#fbbf24' : bLendingToA ? '#f472b6' : '#fde047';
        vfxCtx.shadowBlur = 10;
        vfxCtx.beginPath();
        traceRoundRectPath(vfxCtx, bx, by, bw, 20, 10);
        vfxCtx.fill();
        vfxCtx.stroke();
        vfxCtx.shadowBlur = 0;
        vfxCtx.fillStyle = '#fef9c3';
        vfxCtx.textAlign = 'center';
        vfxCtx.textBaseline = 'middle';
        vfxCtx.fillText(badgeText, knotPt.x, by + 10.5);
        vfxCtx.restore();
      }

      // Luminous Energy Transfer Arc + Streaming Orbs between Left & Right Glass Tubes during 分力救援!
      if (demoPhase === 'radish_pull' && judgeAppear > 0.25 && (aLendingToB || bLendingToA)) {
        const fromX = aLendingToB ? edgePad + arcInsetX : stageW - edgePad - arcInsetX;
        const toX = aLendingToB ? stageW - edgePad - arcInsetX : edgePad + arcInsetX;
        const fromY = centerY + 12;
        const toY = centerY + 12;
        const ctrlX = knotPt.x;
        const ctrlY = Math.max(knotPt.y + 18, centerY + 62);
        const arcColor = aLendingToB ? 'rgba(251, 191, 36, 0.72)' : 'rgba(244, 114, 182, 0.72)';
        const orbColor = aLendingToB ? '#fef08a' : '#fbcfe8';
        const glowColor = aLendingToB ? '#f59e0b' : '#ec4899';

        vfxCtx.save();
        vfxCtx.strokeStyle = arcColor;
        vfxCtx.lineWidth = 3.0;
        vfxCtx.setLineDash([7, 5]);
        vfxCtx.lineDashOffset = -coopFxPhase * 28;
        vfxCtx.shadowColor = glowColor;
        vfxCtx.shadowBlur = 12;
        vfxCtx.beginPath();
        vfxCtx.moveTo(fromX, fromY);
        vfxCtx.quadraticCurveTo(ctrlX, ctrlY, toX, toY);
        vfxCtx.stroke();
        vfxCtx.setLineDash([]);

        for (let i = 0; i < 5; i++) {
          const u = ((coopFxPhase * 0.75 + i / 5) % 1);
          const m = 1 - u;
          const ox = m * m * fromX + 2 * m * u * ctrlX + u * u * toX;
          const oy = m * m * fromY + 2 * m * u * ctrlY + u * u * toY;
          vfxCtx.fillStyle = orbColor;
          vfxCtx.shadowColor = glowColor;
          vfxCtx.shadowBlur = 12;
          vfxCtx.beginPath();
          vfxCtx.arc(ox, oy, 4.4, 0, TAU);
          vfxCtx.fill();
        }
        vfxCtx.restore();
      }
    }

    // 2. Render Vertical Judgment Tubes (Mode 1: Twin Glass Tubes; Mode 2: 1 Classic Glass Tube + 1 Space-Mash Assist Capsule!)
    if (judgeAppear > 0.04) {
      const canControlB = !desktopCfg && partnerMode === 'dual_keys';

      if (fishingMode === 'split_assist') {
        const youAreBiter = splitActiveBiter === 'A';
        // Flowing fiery assist arc from Helper -> Catcher when Space-mashing is active!
        if (demoPhase === 'radish_pull' && assistPower > 0.12) {
          const fromX = youAreBiter ? stageW - edgePad - arcInsetX : edgePad + arcInsetX;
          const toX = youAreBiter ? edgePad + arcInsetX : stageW - edgePad - arcInsetX;
          const ctrlX = stageW * 0.5;
          const ctrlY = stageH * 0.62;
          vfxCtx.save();
          vfxCtx.strokeStyle = `rgba(251, 146, 60, ${clamp(assistPower * 0.8, 0.2, 0.78)})`;
          vfxCtx.lineWidth = 2.8;
          vfxCtx.setLineDash([7, 5]);
          vfxCtx.lineDashOffset = -coopFxPhase * 32;
          vfxCtx.shadowColor = '#f97316';
          vfxCtx.shadowBlur = 12;
          vfxCtx.beginPath();
          vfxCtx.moveTo(fromX, centerY + 14);
          vfxCtx.quadraticCurveTo(ctrlX, ctrlY, toX, centerY + 14);
          vfxCtx.stroke();
          vfxCtx.setLineDash([]);
          for (let i = 0; i < 4; i++) {
            const u = (coopFxPhase * 0.85 + i / 4) % 1;
            const m = 1 - u;
            const ox = m * m * fromX + 2 * m * u * ctrlX + u * u * toX;
            const oy = m * m * (centerY + 14) + 2 * m * u * ctrlY + u * u * (centerY + 14);
            vfxCtx.fillStyle = '#fef08a';
            vfxCtx.beginPath();
            vfxCtx.arc(ox, oy, 4.2, 0, TAU);
            vfxCtx.fill();
          }
          vfxCtx.restore();
        }

        if (youAreBiter) {
          drawKuroCatJudgeTube(
            vfxCtx,
            edgePad,
            centerY,
            tubeScale,
            judgeA,
            '🎮 经典判定',
            desktopCfg ? '按住' : 'A/Space',
            false,
            assistPower >= 0.6 ? 'sync' : null,
          );
          drawAssistMashTube(vfxCtx, stageW - edgePad, centerY, tubeScale, false);
        } else {
          drawAssistMashTube(vfxCtx, edgePad, centerY, tubeScale, true);
          drawKuroCatJudgeTube(
            vfxCtx,
            stageW - edgePad,
            centerY,
            tubeScale,
            judgeB,
            canControlB ? '🎮 右猫2P' : desktopCfg ? '👀 好友控条' : '👀 搭档控条',
            canControlB ? 'L/Enter' : '只读',
            !canControlB,
            assistPower >= 0.6 ? 'sync' : null,
          );
        }
      } else {
        const modeA: 'sync' | 'lending' | 'receiving' | null = aLendingToB
          ? 'lending'
          : bLendingToA
            ? 'receiving'
            : syncBoostActive
              ? 'sync'
              : null;
        const modeB: 'sync' | 'lending' | 'receiving' | null = bLendingToA
          ? 'lending'
          : aLendingToB
            ? 'receiving'
            : syncBoostActive
              ? 'sync'
              : null;
        drawKuroCatJudgeTube(
          vfxCtx,
          edgePad,
          centerY,
          tubeScale,
          judgeA,
          '🎮 你的判定',
          desktopCfg ? '按住' : 'A/Space',
          false,
          modeA,
        );
        drawKuroCatJudgeTube(
          vfxCtx,
          stageW - edgePad,
          centerY,
          tubeScale,
          judgeB,
          canControlB ? '🎮 右猫2P' : desktopCfg ? '👀 好友判定' : '👀 搭档判定',
          canControlB ? 'L/Enter' : '只读',
          !canControlB,
          modeB,
        );
      }
    }

    for (let i = confetti.length - 1; i >= 0; i--) {
      const p = confetti[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        confetti.splice(i, 1);
        continue;
      }
      p.vy += 320 * dt;
      p.vx *= Math.exp(-0.9 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;
      const alpha = clamp(1 - p.life / p.maxLife, 0, 1);
      vfxCtx.save();
      vfxCtx.globalAlpha = alpha;
      vfxCtx.translate(p.x, p.y);
      vfxCtx.rotate(p.rot);
      vfxCtx.fillStyle = p.color;
      vfxCtx.fillRect(-p.r, -p.r * 0.55, p.r * 2, p.r * 1.1);
      vfxCtx.restore();
    }

    for (let i = callouts.length - 1; i >= 0; i--) {
      const c = callouts[i];
      c.life += dt;
      if (c.life >= c.maxLife) {
        callouts.splice(i, 1);
        continue;
      }
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.vy *= Math.exp(-2.8 * dt);
      const t = c.life / c.maxLife;
      const pop = t < 0.16 ? mix(0.65, 1.18, t / 0.16) : mix(1.18, 0.96, (t - 0.16) / 0.84);
      const alpha = t < 0.7 ? 1 : clamp((1 - t) / 0.3, 0, 1);
      const calloutViewportScale = desktopCfg ? clamp(stageW / 420, 0.62, 1) : 1;
      vfxCtx.save();
      vfxCtx.globalAlpha = alpha;
      vfxCtx.translate(clamp(c.x, 36, Math.max(36, stageW - 36)), c.y);
      vfxCtx.rotate(c.rot);
      vfxCtx.scale(c.scale * pop * calloutViewportScale, c.scale * pop * calloutViewportScale);
      vfxCtx.font = '900 18px "Microsoft YaHei UI", system-ui, sans-serif';
      vfxCtx.textAlign = 'center';
      vfxCtx.textBaseline = 'middle';
      vfxCtx.lineWidth = 4.5;
      vfxCtx.strokeStyle = 'rgba(10, 15, 28, 0.92)';
      vfxCtx.strokeText(c.text, 0, 0);
      vfxCtx.fillStyle = c.color;
      vfxCtx.fillText(c.text, 0, 0);
      vfxCtx.restore();
    }
  }

  // ── Main Frame Tick (3-Layer 3D Sync + Boat/Ocean/Rod/Catch Simulation) ──
  function tick(ts: number): void {
    if (!mounted) return;
    if (!catCalibratedLive && calibrateCatProjectionMetrics()) {
      catCalibratedLive = true;
      resizeStage();
    }
    const rawDt = (ts - lastTs) / 1000;
    lastTs = ts;
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 1 / 60, 0.001, 0.05);

    phaseElapsed += dt;

    // 1. Strictly Incremental Phase Accumulators (ZERO Math.sin(elapsed * dynamicFreq)!)
    waterPhase = (waterPhase + dt * 1.0) % (TAU * 200);
    sailPhase = (sailPhase + dt * 1.75) % TAU;
    pennantPhase = (pennantPhase + dt * 6.8) % TAU;
    lanternPhase = (lanternPhase + dt * 2.15) % TAU;
    mantaFlapPhase = (mantaFlapPhase + dt * 2.3) % TAU;
    bobberPhaseA = (bobberPhaseA + dt * 2.4) % TAU;
    bobberPhaseB = (bobberPhaseB + dt * 2.2) % TAU;
    idleBobPhase = (idleBobPhase + dt * 1.9) % TAU;
    strainOscPhase = (strainOscPhase + dt * (demoPhase === 'radish_pull' ? 16.5 : 10.5)) % TAU;
    dangerPulsePhase = (dangerPulsePhase + dt * 6.5) % TAU;
    fishFinPhase = (fishFinPhase + dt * (demoPhase === 'radish_pull' ? 9.5 : 4.2)) % TAU;
    cheerOscPhase = (cheerOscPhase + dt * 3.6) % (TAU * 200);
    catchShowcasePhase = (catchShowcasePhase + dt * 1.35) % (TAU * 200);
    coopFxPhase = (coopFxPhase + dt * 2.8) % (TAU * 200);
    judgeAppear += ((demoPhase === 'radish_pull' ? 1 : 0) - judgeAppear) * (1 - Math.exp(-14 * dt));

    reelASpinPhase = (reelASpinPhase + reelASpinVel * dt) % (TAU * 200);
    reelBSpinPhase = (reelBSpinPhase + reelBSpinVel * dt) % (TAU * 200);
    reelASpinVel *= Math.exp(-5.0 * dt);
    reelBSpinVel *= Math.exp(-5.0 * dt);
    bucketBounce *= Math.exp(-7.2 * dt);
    heaveRecoil *= Math.exp(-6.0 * dt);
    stageShake *= Math.exp(-10.2 * dt);
    boatRollExtra *= Math.exp(-7.0 * dt);
    boatPitchExtra *= Math.exp(-7.0 * dt);
    desktopCastPreNibbleDip *= Math.exp(-7.5 * dt);

    // 2. Gameplay FSM Stepping
    if (demoPhase === 'side_by_side') {
      if (desktopCastWaitActive) {
        if (desktopCastWaitMode !== fishingMode) {
          clearDesktopCastWait(true);
          if (desktopCfg) {
            scheduleAutoDesktopCast(350);
          }
        } else {
          desktopCastWaitElapsed += dt;
          // Subtle pre-bite nibble ~1.6s before the real bite so players feel natural fishing anticipation!
          if (
            !desktopCastPreNibbleDone &&
            desktopCastWaitElapsed >= Math.max(2.0, desktopCastWaitTargetSec - 1.6)
          ) {
            desktopCastPreNibbleDone = true;
            desktopCastPreNibbleDip = 0.085;
            if (desktopCastWaitMode === 'split_assist') {
              spawnWaterRipple(bobberWorldA.x, bobberWorldA.z, 0.9);
              spawnWaterRipple(bobberWorldB.x, bobberWorldB.z, 0.9);
              spawnSplash3D(bobberWorldA, 5, '#d2f2ff', 0.62);
              spawnSplash3D(bobberWorldB, 5, '#d2f2ff', 0.62);
            } else {
              spawnWaterRipple(sharedBobberWorld.x, sharedBobberWorld.z, 0.9);
              spawnSplash3D(sharedBobberWorld, 6, '#d2f2ff', 0.68);
            }
            audio?.playSplash(false);
          }

          if (desktopCastWaitIsCaster) {
            if (desktopCastWaitElapsed >= desktopCastWaitTargetSec) {
              const biteRoll = rollDualFishingBite({
                mode: fishingMode,
                sceneId: currentSceneId,
              });
              clearDesktopCastWait(false);
              startDualBite(biteRoll.isBigBite, false, biteRoll.catchId);
            }
          } else if (desktopCastWaitElapsed >= desktopCastWaitTargetSec + 3.5) {
            // Safety grace expired without remote bite packet — Guest fallback triggers a fresh cast so neither side ever stalls!
            clearDesktopCastWait(false);
            if (desktopCfg) {
              triggerDesktopCast(true);
            } else {
              updatePhaseUi();
            }
          }
        }
      }
      if (demoPhase === 'side_by_side') {
        idleBanterTimer -= dt;
        if (idleBanterTimer <= 0) {
          idleBanterTimer = 5.4 + Math.random() * 2.6;
          const banterA = fishingMode === 'split_assist' ? IDLE_BANTER_SPLIT_A : IDLE_BANTER_A;
          const banterB = fishingMode === 'split_assist' ? IDLE_BANTER_SPLIT_B : IDLE_BANTER_B;
          if (idleBanterTurnA) {
            showBubble('A', banterA[idleBanterIdx % banterA.length], 3000, 'cozy');
          } else {
            showBubble('B', banterB[idleBanterIdx % banterB.length], 3000, 'cozy');
            idleBanterIdx += 1;
          }
          idleBanterTurnA = !idleBanterTurnA;
        }
        passiveRippleTimer -= dt;
        if (passiveRippleTimer <= 0) {
          passiveRippleTimer = 1.65 + Math.random() * 1.0;
          if (fishingMode === 'split_assist') {
            spawnWaterRipple(bobberWorldA.x, bobberWorldA.z, 0.56);
            spawnWaterRipple(bobberWorldB.x, bobberWorldB.z, 0.56);
          } else {
            spawnWaterRipple(sharedBobberWorld.x, sharedBobberWorld.z, 0.62);
          }
        }
      }
    } else if (demoPhase === 'big_bite') {
      reelASpinVel = Math.max(reelASpinVel, 22);
      reelBSpinVel = Math.max(reelBSpinVel, 22);
      if (phaseElapsed >= 0.58) {
        transitionBigBiteToRadishPull();
      }
    } else if (demoPhase === 'radish_pull') {
      stepDualJudgeFight(dt);
    }

    // 3. Shared Big Sailboat Wave + Monster-Tug Physics (IDENTICAL across Layer 1, Layer 2, Layer 3!)
    const boatSmooth = 1 - Math.exp(-6.5 * dt);
    boatDipCur += (boatDipTarget - boatDipCur) * boatSmooth;
    const baseBob = Math.sin(waterPhase * 1.25) * 0.028;
    const baseRoll = Math.sin(waterPhase * 0.92) * 0.018;
    const basePitch = Math.cos(waterPhase * 1.1) * 0.012;

    const struggleRoll =
      demoPhase === 'big_bite' || demoPhase === 'radish_pull'
        ? Math.sin(strainOscPhase * 0.85) * 0.008
        : 0;
    boatBobY = baseBob - boatDipCur;
    boatRollZ += (baseRoll + boatRollTarget + struggleRoll + boatRollExtra - boatRollZ) * (1 - Math.exp(-10 * dt));
    boatPitchX += (basePitch + boatPitchTarget + boatPitchExtra - boatPitchX) * (1 - Math.exp(-10 * dt));
    const targetBoatShiftX =
      demoPhase === 'radish_pull'
        ? heaveRecoil * 0.035 + (stageShake > 0.2 ? (Math.random() - 0.5) * stageShake * 0.003 : 0)
        : 0;
    boatShiftX += (targetBoatShiftX - boatShiftX) * (1 - Math.exp(-8 * dt));

    if (backBoatGroup) {
      backBoatGroup.position.set(boatShiftX, boatBobY, 0);
      backBoatGroup.rotation.set(boatPitchX, 0, boatRollZ);
      backBoatGroup.updateMatrixWorld(true);
    }
    if (frontBoatGroup) {
      frontBoatGroup.position.set(boatShiftX, boatBobY, 0);
      frontBoatGroup.rotation.set(boatPitchX, 0, boatRollZ);
      frontBoatGroup.updateMatrixWorld(true);
    }

    // 4. Cat Seat Interpolation & Bidirectional Hug-Waist Hop Arc INSIDE the Big Boat Cockpit!
    const seatK = 1 - Math.exp(-8.5 * dt);
    const isSplitFightNow = fishingMode === 'split_assist' && (demoPhase === 'big_bite' || demoPhase === 'radish_pull');
    const targetAx = isSplitFightNow
      ? splitActiveBiter === 'A'
        ? -0.60
        : 0.02
      : CAT_A_SEAT_X;
    const targetAz = isSplitFightNow && splitActiveBiter === 'B' ? -0.24 : CAT_SEAT_Z;
    const targetBx = isSplitFightNow
      ? splitActiveBiter === 'B'
        ? 0.60
        : -0.02
      : CAT_B_SEAT_X;
    const targetBz = isSplitFightNow && splitActiveBiter === 'A' ? -0.24 : CAT_SEAT_Z;

    let hopArcYA = 0;
    let hopArcYB = 0;
    if (hopActive && hopWho) {
      hopT = clamp(hopT + dt / Math.max(0.1, hopDur), 0, 1);
      const ease = smoothstep(0, 1, hopT);
      const arc = Math.sin(hopT * Math.PI) * 0.32;
      if (hopWho === 'A') {
        curSeatAx = mix(hopFromX, hopToX, ease);
        curSeatAz = mix(hopFromZ, hopToZ, ease);
        hopArcYA = arc;
      } else {
        curSeatBx = mix(hopFromX, hopToX, ease);
        curSeatBz = mix(hopFromZ, hopToZ, ease);
        hopArcYB = arc;
      }
      if (hopT >= 1) {
        hopActive = false;
        hopWho = null;
      }
    }

    if (!hopActive || hopWho !== 'A') {
      curSeatAx += (targetAx - curSeatAx) * seatK;
      curSeatAz += (targetAz - curSeatAz) * seatK;
    }
    if (!hopActive || hopWho !== 'B') {
      curSeatBx += (targetBx - curSeatBx) * seatK;
      curSeatBz += (targetBz - curSeatBz) * seatK;
    }

    // Park the Helper's rod cleanly on its side holder during Split-Assist so the helper cat can cheer & mash freely!
    const wantParkA =
      fishingMode === 'split_assist' &&
      (demoPhase === 'big_bite' || demoPhase === 'radish_pull') &&
      splitActiveBiter === 'B'
        ? 1
        : 0;
    const wantParkB =
      fishingMode === 'split_assist' &&
      (demoPhase === 'big_bite' || demoPhase === 'radish_pull') &&
      splitActiveBiter === 'A'
        ? 1
        : 0;
    rodAParkBlend += (wantParkA - rodAParkBlend) * (1 - Math.exp(-7.5 * dt));
    rodBParkBlend += (wantParkB - rodBParkBlend) * (1 - Math.exp(-7.5 * dt));

    // 5. Update Ocean Shader, Ripples, Underwater Shadows, Billowing Sail, Pennant, Lantern, Bucket
    if (waterMat) {
      waterMat.uniforms.uTime.value = waterPhase;
      for (let i = 0; i < 4; i++) {
        const r = ripples[i];
        if (r.active) {
          r.r += dt * 1.15;
          r.alpha = Math.max(0, r.alpha - dt * 0.88);
          if (r.alpha <= 0.005 || r.r > 2.2) {
            r.active = false;
            r.alpha = 0;
          }
        }
        (waterMat.uniforms[`uRipple${i}`].value as THREE.Vector4).set(r.x, r.z, r.r, r.alpha);
      }
    }

    if (sailGeo && sailBasePos) {
      const pos = sailGeo.getAttribute('position') as THREE.BufferAttribute;
      const breezeBreath = 1 + Math.sin(sailPhase) * 0.18;
      for (let i = 0; i < pos.count; i++) {
        const bx = sailBasePos[i * 3];
        const by = sailBasePos[i * 3 + 1];
        const bz = sailBasePos[i * 3 + 2];
        const ripple =
          Math.sin(by * 4.8 - sailPhase * 1.5 + bx * 2.8) * 0.016 * Math.min(1, Math.abs(bx) / 0.42);
        pos.setXYZ(i, bx, by, bz * breezeBreath + ripple);
      }
      pos.needsUpdate = true;
    }

    if (pennantGeo && pennantBasePos) {
      const pos = pennantGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const bx = pennantBasePos[i * 3];
        const by = pennantBasePos[i * 3 + 1];
        const u = clamp(bx / 0.46, 0, 1);
        const waveZ = Math.sin(pennantPhase - u * 5.2) * 0.055 * u;
        const waveY = Math.cos(pennantPhase * 0.7 - u * 3.8) * 0.018 * u;
        pos.setXYZ(i, bx, by + waveY, waveZ);
      }
      pos.needsUpdate = true;
    }

    if (lanternPivot) {
      lanternPivot.rotation.z = -boatRollZ * 1.45 + Math.sin(lanternPhase) * 0.09;
      lanternPivot.rotation.x = -boatPitchX * 1.2 + Math.cos(lanternPhase * 0.8) * 0.05;
    }

    if (deepMantaGroup) {
      deepMantaAngle = (deepMantaAngle + dt * 0.24) % TAU;
      const mx = Math.cos(deepMantaAngle) * 1.65;
      const mz = 1.15 + Math.sin(deepMantaAngle) * 0.60;
      const mdx = -Math.sin(deepMantaAngle) * 1.65;
      const mdz = Math.cos(deepMantaAngle) * 0.60;
      deepMantaGroup.position.set(mx, WATERLINE_Y - 0.04, mz);
      deepMantaGroup.rotation.y = Math.atan2(-mdz, mdx);
      const flap = Math.sin(mantaFlapPhase) * 0.16;
      if (deepMantaWings[0]) deepMantaWings[0].rotation.x = flap;
      if (deepMantaWings[1]) deepMantaWings[1].rotation.x = -flap;
    }

    for (const s of fishShadows) {
      s.angle = (s.angle + s.speed * dt) % TAU;
      s.tailPhase = (s.tailPhase + dt * 6.2) % TAU;
      const nx = Math.cos(s.angle) * s.rx;
      const nz = 1.12 + Math.sin(s.angle) * s.rz;
      const dx = -Math.sin(s.angle) * s.rx * s.speed;
      const dz = Math.cos(s.angle) * s.rz * s.speed;
      s.group.position.x = nx;
      s.group.position.z = nz;
      s.group.rotation.y = Math.atan2(-dz, dx);
      s.tail.rotation.y = Math.sin(s.tailPhase) * 0.45;
    }

    if (bucketGroup && frontBoatGroup) {
      const scX = 0.92 * (1 + bucketBounce * 0.16);
      const scY = 0.92 * (1 - bucketBounce * 0.13);
      bucketGroup.scale.set(scX, scY, scX);
      for (let i = 0; i < bucketFishTails.length; i++) {
        bucketFishTails[i].visible = totalCaught > i;
      }
      bucketWorld.copy(BUCKET_LOCAL).add(tmpV0.set(0, 0.35, 0)).applyMatrix4(frontBoatGroup.matrixWorld);
    }

    // 6. Update 3D Rods & Rig (Mode 1: Shared Y-Rig; Mode 2: Classic Separate Left/Right Rods & Bobbers!)
    updateCatAzimuthTargets();
    const isDualFight = demoPhase === 'big_bite' || demoPhase === 'radish_pull';
    const isSplitMode = fishingMode === 'split_assist';
    const isSplitFight = isSplitMode && isDualFight;
    const aFighting = isDualFight && (!isSplitMode || splitActiveBiter === 'A');
    const bFighting = isDualFight && (!isSplitMode || splitActiveBiter === 'B');
    const aHelperNow = isSplitFight && splitActiveBiter === 'B';

    const bobDunk = isDualFight
      ? -0.10 - Math.abs(Math.sin(strainOscPhase)) * 0.065
      : Math.sin(bobberPhaseA) * 0.032 - desktopCastPreNibbleDip;
    const bobJitX = isDualFight ? Math.sin(strainOscPhase * 1.15) * 0.08 : 0;
    const bobJitZ = isDualFight ? Math.cos(strainOscPhase * 0.95) * 0.05 : 0;
    sharedBobberWorld.set(bobJitX, WATERLINE_Y + 0.015 + bobDunk, 1.72 + bobJitZ);

    const bobADunk = aFighting ? bobDunk : Math.sin(bobberPhaseA) * 0.032 - desktopCastPreNibbleDip;
    const bobBDunk = bFighting ? bobDunk : Math.sin(bobberPhaseB) * 0.032 - desktopCastPreNibbleDip;
    bobberWorldA.set(-0.98 + (aFighting ? bobJitX : 0), WATERLINE_Y + 0.015 + bobADunk, 1.66 + (aFighting ? bobJitZ : 0));
    bobberWorldB.set(0.98 + (bFighting ? bobJitX : 0), WATERLINE_Y + 0.015 + bobBDunk, 1.66 + (bFighting ? bobJitZ : 0));

    const targetBendA = aHelperNow
      ? -0.34
      : demoPhase === 'big_bite' && aFighting
        ? 0.92
        : demoPhase === 'radish_pull' && aFighting
          ? judgeA.passed
            ? 0.60
            : 0.40 + smoothPullA * 0.34 + (judgeA.onFish ? 0.18 : 0)
          : demoPhase === 'ssr_victory'
            ? -0.12
            : demoPhase === 'fight_failed' && lastFailReason === 'fail_a'
              ? -0.24
              : 0.16;
    const targetBendB =
      demoPhase === 'big_bite' && bFighting
        ? 0.92
        : demoPhase === 'radish_pull' && bFighting
          ? judgeB.passed
            ? 0.60
            : 0.40 + smoothPullB * 0.34 + (judgeB.onFish ? 0.18 : 0)
          : demoPhase === 'ssr_victory'
            ? -0.12
            : demoPhase === 'fight_failed' && lastFailReason === 'fail_b'
              ? -0.24
              : 0.16;
    rodABend += (targetBendA - rodABend) * (1 - Math.exp(-10 * dt));
    rodBBend += (targetBendB - rodBBend) * (1 - Math.exp(-10 * dt));

    if (frontBoatGroup) {
      // Y-dual shifts grips inward along ±12° body line; Split-Assist shifts gently outward toward each cat's own bobber!
      const xOffA = isSplitMode ? -0.06 : 0.16;
      const xOffB = isSplitMode ? 0.06 : -0.16;
      const gripALocalX = curSeatAx + xOffA * CAT_TO_BOAT_SCALE + (aFighting ? smoothPullA * 0.025 : 0);
      const gripALocalY = CAT_SEAT_Y + 0.76 * CAT_TO_BOAT_SCALE + (aFighting ? smoothPullA * 0.03 : 0);
      const gripALocalZ = curSeatAz + 0.64 * CAT_TO_BOAT_SCALE;
      gripWorldA.set(gripALocalX, gripALocalY, gripALocalZ).applyMatrix4(frontBoatGroup.matrixWorld);

      const gripBLocalX = curSeatBx + xOffB * CAT_TO_BOAT_SCALE - (bFighting ? smoothPullB * 0.025 : 0);
      const gripBLocalY = CAT_SEAT_Y + 0.76 * CAT_TO_BOAT_SCALE + (bFighting ? smoothPullB * 0.03 : 0);
      const gripBLocalZ = curSeatBz + 0.64 * CAT_TO_BOAT_SCALE;
      gripWorldB.set(gripBLocalX, gripBLocalY, gripBLocalZ).applyMatrix4(frontBoatGroup.matrixWorld);

      holderWorld.copy(ROD_HOLDER_LOCAL).add(tmpV0.set(0.02, 0.04, 0)).applyMatrix4(frontBoatGroup.matrixWorld);
      holderLeftWorld.copy(ROD_HOLDER_LEFT_LOCAL).add(tmpV0.set(-0.02, 0.04, 0)).applyMatrix4(frontBoatGroup.matrixWorld);
    }

    const rodAimA = isSplitMode ? tmpV1.copy(bobberWorldA) : tmpV1.set(-0.20, WATERLINE_Y, 1.78);
    const rodAimB = isSplitMode ? tmpV2.copy(bobberWorldB) : tmpV2.set(0.20, WATERLINE_Y, 1.78);

    const rodATension = aFighting ? (judgeA.holding ? 0.78 : 0.38) : 0;
    const rodBTension = bFighting ? (judgeB.holding ? 0.78 : 0.38) : 0;
    const yLeftCol = aFighting
      ? judgeA.passed
        ? '#fde047'
        : judgeA.progress < 0.24
          ? '#ff2e4c'
          : judgeA.onFish
            ? '#bef264'
            : '#fb923c'
      : '#e2f1ff';
    const yRightCol = bFighting
      ? judgeB.passed
        ? '#fde047'
        : judgeB.progress < 0.24
          ? '#ff2e4c'
          : judgeB.onFish
            ? '#bef264'
            : '#fb923c'
      : '#e2f1ff';
    const yTrunkCol = isDualFight
      ? judgeA.onFish && judgeB.onFish
        ? '#bef264'
        : '#fde047'
      : '#f0f9ff';

    const showSplitOwnA = isSplitMode && !aHelperNow && demoPhase !== 'ssr_victory' && demoPhase !== 'fight_failed';
    const showSplitOwnB = isSplitMode && !(isSplitFight && splitActiveBiter === 'A') && demoPhase !== 'ssr_victory' && demoPhase !== 'fight_failed';

    rodA?.update({
      gripBase: gripWorldA,
      bobberPos: rodAimA,
      rodBend: rodABend,
      tensionShake: rodATension,
      reeling: aFighting && (judgeA.holding || judgeA.onFish),
      lineInWater: showSplitOwnA,
      hideOwnLineAndBobber: !showSplitOwnA,
      restingInHolder: false,
      holderBaseWorld: holderLeftWorld,
      parkBlend: rodAParkBlend,
      strugglePhase: strainOscPhase,
      waterPhase,
      reelSpinPhase: reelASpinPhase,
      lineColor: aFighting ? yLeftCol : '#e2f1ff',
      tipGlowColor: aFighting ? yLeftCol : '#d4f044',
    });

    rodB?.update({
      gripBase: gripWorldB,
      bobberPos: rodAimB,
      rodBend: rodBBend,
      tensionShake: rodBTension,
      reeling: bFighting && (judgeB.holding || judgeB.onFish),
      lineInWater: showSplitOwnB,
      hideOwnLineAndBobber: !showSplitOwnB,
      restingInHolder: false,
      holderBaseWorld: holderWorld,
      parkBlend: rodBParkBlend,
      strugglePhase: strainOscPhase,
      waterPhase,
      reelSpinPhase: reelBSpinPhase,
      lineColor: bFighting ? yRightCol : '#e2f1ff',
      tipGlowColor: bFighting ? yRightCol : '#fbbf24',
    });

    if (rodA && rodB && sharedYRope) {
      rodA.getTipWorldPos(tipWorldA);
      rodB.getTipWorldPos(tipWorldB);
      // Y-junction knot sits cleanly centered between both rod tips & drops straight down to the shared center bobber (Y-dual only!)
      yKnotWorld.set(
        (tipWorldA.x + tipWorldB.x) * 0.5 + bobJitX * 0.45,
        Math.max(WATERLINE_Y + 0.36, (tipWorldA.y + tipWorldB.y) * 0.5 - 0.36),
        (tipWorldA.z + tipWorldB.z) * 0.5 + 0.08,
      );
      const showYRope = !isSplitMode && demoPhase !== 'ssr_victory' && demoPhase !== 'fight_failed';
      sharedYRope.update({
        tipA: tipWorldA,
        tipB: tipWorldB,
        knotPos: yKnotWorld,
        bobberPos: sharedBobberWorld,
        visible: showYRope,
        showBobber: showYRope,
        leftColor: yLeftCol,
        rightColor: yRightCol,
        trunkColor: yTrunkCol,
        knotGlowColor: isDualFight ? '#fde047' : '#d97706',
        tautLeft: isDualFight && (judgeA.holding || judgeA.passed),
        tautRight: isDualFight && (judgeB.holding || judgeB.passed),
        tautTrunk: isDualFight,
        strugglePhase: strainOscPhase,
      });
    }

    // 7. Update Real 3D Caught Fish Showcase on Twin Victory (matching fishingDesktop.ts smooth leap + calm showcase!)
    if (catchBundle && catchGroup && catchGroup.visible && demoPhase === 'ssr_victory') {
      const res = catchBundle.animate(activeCatchId, dt);
      if (res.splashBurst) {
        spawnSplash3D(catchGroup.position, 3, res.splashColor, 0.72);
      }
      const leapDur = activeCatchManualLocked ? 0.24 : 0.44;
      const leapU = clamp(phaseElapsed / leapDur, 0, 1);
      const ease = 1 - Math.pow(1 - leapU, 3);
      catchGroup.position.lerpVectors(rareLeapStart, showcasePos, ease);
      catchGroup.position.y +=
        Math.sin(leapU * Math.PI) * (activeCatchManualLocked ? 0.24 : 0.96) +
        (leapU >= 1 ? Math.sin(catchShowcasePhase * 1.2) * 0.032 : 0);
      if (leapU < 1 && !activeCatchManualLocked) {
        catchGroup.rotation.set(0, -Math.PI * 0.25, (1 - leapU) * Math.PI * 1.4);
      } else {
        const isCrown =
          activeCatchId === 'crown' ||
          activeCatchId === 'diamond_crown' ||
          activeCatchId === 'twin_bond_crown';
        const isCoop = isCoopFishingCatchId(activeCatchId);
        const gentleSpin = isCrown
          ? Math.sin(catchShowcasePhase * 0.95) * 0.48
          : isCoop
            ? Math.sin(catchShowcasePhase * 1.05) * 0.32
            : Math.sin(catchShowcasePhase * 1.4) * 0.42;
        catchGroup.rotation.set(
          Math.sin(catchShowcasePhase * 2.2) * 0.042,
          gentleSpin,
          Math.sin(catchShowcasePhase * 2.7) * 0.045,
        );
      }
      const isCoopShowcase = isCoopFishingCatchId(activeCatchId);
      const showcaseScale =
        activeCatchId === 'crown' || activeCatchId === 'diamond_crown'
          ? 1.38
          : isCoopShowcase
            ? 1.72
            : activeCatchIsRare
              ? 1.58
              : 1.30;
      const startScale = activeCatchManualLocked ? showcaseScale * 0.58 : 0.32;
      catchGroup.scale.setScalar(mix(startScale, showcaseScale, ease));
    }

    // 8. Step 3D Water Droplet & Golden Celebration Star Pools
    const stepPool = (pool: Particle3D[]) => {
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i];
        if (!p.active) continue;
        p.life += dt;
        if (p.life >= p.maxLife) {
          p.active = false;
          p.mesh.visible = false;
          continue;
        }
        p.vel.y -= p.gravity * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        if (p.spin) {
          p.mesh.rotation.x += p.spin * dt;
          p.mesh.rotation.y += p.spin * 0.8 * dt;
        }
        const a = 1 - p.life / p.maxLife;
        p.mat.opacity = clamp(a, 0, 1);
        p.mesh.scale.setScalar((0.48 + 0.52 * a) * p.baseScale);
      }
    };
    stepPool(dropPool);
    stepPool(starPool);

    // 9. Update Cat Poses & Project BOTH Cats EXACTLY Inside the Big Sailboat (Layer 2)
    updateCatPoses(dt);

    if (backBoatGroup && stageCam) {
      const boatMatW = backBoatGroup.matrixWorld;
      const shakePxX = stageShake > 0.15 ? (Math.random() - 0.5) * stageShake * 0.55 : 0;
      const shakePxY = stageShake > 0.15 ? (Math.random() - 0.5) * stageShake * 0.35 : 0;
      const boatDeg = -boatRollZ * (180 / Math.PI);

      const caughtHopPx = demoPhase === 'ssr_victory' ? Math.abs(Math.sin(cheerOscPhase)) * 4.5 : 0;
      const isDualPull = demoPhase === 'radish_pull';
      const splitHugActive =
        fishingMode === 'split_assist' &&
        (demoPhase === 'big_bite' || demoPhase === 'radish_pull');
      const helperArrived = !hopActive || hopT >= 0.72;
      const heaveSign = splitActiveBiter === 'A' ? 1 : -1;
      const heaveAmt =
        fishingMode === 'split_assist' && isDualPull && helperArrived
          ? clamp(assistImpulse * 0.62 + assistPower * 0.38, 0, 1)
          : 0;

      // Dynamic depth layering so the Helper Cat genuinely renders BEHIND the Fishing Cat's waist!
      if (slotAEl && slotBEl) {
        if (splitHugActive) {
          slotAEl.style.zIndex = splitActiveBiter === 'A' ? '14' : '10';
          slotBEl.style.zIndex = splitActiveBiter === 'B' ? '14' : '10';
        } else {
          slotAEl.style.zIndex = '';
          slotBEl.style.zIndex = '';
        }
      }

      // Project Cat A seat -> CSS slotA + Bubble A
      const seatAWorld = tmpV0.set(curSeatAx, CAT_SEAT_Y + hopArcYA, curSeatAz).applyMatrix4(boatMatW);
      const topAWorld = tmpV1
        .set(curSeatAx, CAT_SEAT_Y + hopArcYA + CAT_WORLD_HEIGHT, curSeatAz)
        .applyMatrix4(boatMatW);
      const sBotA = { x: 0, y: 0 };
      const sTopA = { x: 0, y: 0 };
      projectStageWorld(seatAWorld, sBotA);
      projectStageWorld(topAWorld, sTopA);
      const scaleA = clamp((sBotA.y - sTopA.y) / Math.max(40, baseProjectedCatHPx), 0.72, 1.35);
      const aIsHelperHug = fishingMode === 'split_assist' && isDualPull && splitActiveBiter === 'B' && helperArrived;
      const aRecoilX =
        (isDualPull ? shakePxX * 0.35 : 0) +
        (aIsHelperHug ? heaveSign * heaveAmt * 12.5 : heaveSign * heaveAmt * 5.0);
      const aRecoilY =
        (isDualPull ? shakePxY * 0.35 : 0) -
        caughtHopPx -
        (aIsHelperHug ? heaveAmt * 3.5 : heaveAmt * 1.5);
      const aRot =
        boatDeg +
        (aIsHelperHug
          ? heaveSign * (4.5 + heaveAmt * 5.5)
          : heaveSign * heaveAmt * 2.2);

      if (slotAEl) {
        const leftA = sBotA.x - catBottomU * baseCatBoxPx + aRecoilX;
        const topA = sBotA.y - catBottomV * baseCatBoxPx + aRecoilY;
        slotAEl.style.transform = `translate3d(${leftA.toFixed(1)}px, ${topA.toFixed(1)}px, 0) scale(${scaleA.toFixed(4)}) rotate(${aRot.toFixed(2)}deg)`;
      }

      // Project Cat B seat -> CSS slotB + Bubble B
      const seatBWorld = tmpV0.set(curSeatBx, CAT_SEAT_Y + hopArcYB, curSeatBz).applyMatrix4(boatMatW);
      const topBWorld = tmpV1
        .set(curSeatBx, CAT_SEAT_Y + hopArcYB + CAT_WORLD_HEIGHT, curSeatBz)
        .applyMatrix4(boatMatW);
      const sBotB = { x: 0, y: 0 };
      const sTopB = { x: 0, y: 0 };
      projectStageWorld(seatBWorld, sBotB);
      projectStageWorld(topBWorld, sTopB);
      const scaleB = clamp((sBotB.y - sTopB.y) / Math.max(40, baseProjectedCatHPx), 0.72, 1.35);
      const bIsHelperHug = fishingMode === 'split_assist' && isDualPull && splitActiveBiter === 'A' && helperArrived;
      const bRecoilX =
        (isDualPull ? shakePxX * 0.35 : 0) +
        (bIsHelperHug ? heaveSign * heaveAmt * 12.5 : heaveSign * heaveAmt * 5.0);
      const bRecoilY =
        (isDualPull ? shakePxY * 0.35 : 0) -
        caughtHopPx -
        (bIsHelperHug ? heaveAmt * 3.5 : heaveAmt * 1.5);
      const bRot =
        boatDeg +
        (bIsHelperHug
          ? heaveSign * (4.5 + heaveAmt * 5.5)
          : heaveSign * heaveAmt * 2.2);

      if (slotBEl) {
        const leftB = sBotB.x - catBottomU * baseCatBoxPx + bRecoilX;
        const topB = sBotB.y - catBottomV * baseCatBoxPx + bRecoilY;
        slotBEl.style.transform = `translate3d(${leftB.toFixed(1)}px, ${topB.toFixed(1)}px, 0) scale(${scaleB.toFixed(4)}) rotate(${bRot.toFixed(2)}deg)`;
      }

      // Position Speech Bubbles cleanly ABOVE each cat's straw hat (zero face/hat overlap & zero collision!)
      if (bubbleAEl) {
        const bx = clamp(sTopA.x - 42, 122, stageW * 0.44);
        const by = clamp(sTopA.y - 34, 62, stageH - 170);
        bubbleAEl.style.left = `${bx.toFixed(1)}px`;
        bubbleAEl.style.top = `${by.toFixed(1)}px`;
      }
      if (bubbleBEl) {
        const bx = clamp(sTopB.x + 42, stageW * 0.56, stageW - 122);
        const by = clamp(sTopB.y - 34, 62, stageH - 170);
        bubbleBEl.style.left = `${bx.toFixed(1)}px`;
        bubbleBEl.style.top = `${by.toFixed(1)}px`;
      }
    }

    // 10. Render Layer 1 (Back 3D) & Layer 3 (Front 3D) with the EXACT same camera, plus Layer 4 2D VFX!
    if (backRenderer && backScene && stageCam) {
      backRenderer.render(backScene, stageCam);
    }
    if (frontRenderer && frontScene && stageCam) {
      frontRenderer.render(frontScene, stageCam);
    }
    renderFrontVfx(dt);

    rafId = requestAnimationFrame(tick);
  }

  // ── Mount / Unmount Lifecycle ───────────────────────────────────────────
  function waitAfterPaint(gen: number): Promise<boolean> {
    return new Promise((resolve) => {
      initRafId = requestAnimationFrame(() => {
        initRafId = 0;
        if (!mounted || exitScheduled || gen !== mountGen) {
          resolve(false);
          return;
        }
        initTimerId = window.setTimeout(() => {
          initTimerId = null;
          resolve(mounted && !exitScheduled && gen === mountGen);
        }, 0);
      });
    });
  }

  function mount(container: HTMLElement, ctx?: CoopDemoMountContext): void {
    if (mounted) unmount();
    mounted = true;
    mountGen += 1;
    const gen = mountGen;
    stageReady = false;
    exitScheduled = false;
    pendingRelays.length = 0;
    catCalibratedLive = false;
    resetJudgeRelayState();
    clearAutoRecastTimer();
    clearDesktopCastWait(false);
    desktopCastCount = 0;
    splitAssistNextBiter = 'A';
    hostContainer = container;
    desktopCfg = ctx?.desktop ?? null;
    if (desktopCfg) {
      catABreed = desktopCfg.hostBreed || 'black';
      catBBreed = desktopCfg.peerBreed || 'orange-tabby';
    }

    setActiveLocale('zh-CN');

    if (!document.getElementById(STYLE_TAG_ID)) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_TAG_ID;
      styleEl.textContent = SCOPED_CSS;
      document.head.appendChild(styleEl);
    } else {
      styleEl = document.getElementById(STYLE_TAG_ID) as HTMLStyleElement;
      styleEl.textContent = SCOPED_CSS;
    }

    const breedOptionsHtml = DEMO_BREED_OPTIONS.map(
      (opt) => `<option value="${opt.id}">${opt.label}</option>`,
    ).join('');

    const sceneButtonsHtml = SEA_THEMES.map(
      (s) =>
        `<button type="button" class="df-scene-btn${s.id === currentSceneId ? ' active' : ''}" data-scene="${s.id}" title="${s.badge}">${s.label}</button>`,
    ).join('');

    container.innerHTML = `
      <div class="df-shell${desktopCfg ? ' is-desktop' : ''}">
        <section class="df-stage-wrap">
          <div class="df-topbar">
            <div class="df-top-left">
              <span class="df-top-title" data-role="top-title">🎣 双猫同船 3D 大帆船 · Y 型双竿合线双判定</span>
              <span class="df-phase-badge" data-role="phase-badge">🎣 默认 Y 型合线 · 双竿合一等咬钩</span>
            </div>
            <span class="df-top-hint" data-role="top-hint">双竿默认合成一条主线 · 双方实时互看判定条，但只能操作自己 · 合拍 ×1.35 + E 键分力救人</span>
          </div>

          <div class="df-stage" data-role="stage">
            <div class="df-desktop-pill is-awake" data-role="desktop-pill">
              <button type="button" class="df-dp-btn is-drag" data-role="dp-drag" title="拖动双猫大帆船位置">✥</button>
              <button type="button" class="df-dp-btn" data-role="dp-mode" title="请求切换 Y 型合线 / 分开垂钓模式">🔗 合线</button>
              <button type="button" class="df-dp-btn" data-role="dp-aquarium" title="显示 / 收起桌面鱼缸">🐠 鱼缸</button>
              <button type="button" class="df-dp-btn" data-role="dp-mute" title="开关钓鱼音效">🔊</button>
              <button type="button" class="df-dp-btn is-exit" data-role="dp-exit" title="收竿回到桌面">✕</button>
            </div>
            <div class="df-loading-curtain" data-role="loading-curtain">
              <div class="df-loading-pill">
                <span class="df-loading-spinner" aria-hidden="true"></span>
                <span class="df-loading-boat" aria-hidden="true">⛵</span>
                <span class="df-loading-text" data-role="loading-text">正在展开双猫大帆船…</span>
              </div>
            </div>
            <div class="df-stage-glow" data-role="stage-glow"></div>

            <!-- Layer 1: Back 3D Ocean + Back Half of Wide Sailboat + Mast/Sail + Stern Lantern -->
            <canvas class="df-3d-back-canvas" data-role="back-3d-canvas"></canvas>

            <!-- Layer 2: TWO Genuine 3D KuroCatEngine3D Cats with 3D Straw Hats INSIDE the Big Boat -->
            <div class="df-cat-layer is-cat-b" data-role="slot-b">
              <canvas class="df-cat-canvas" data-role="cat-b-canvas"></canvas>
            </div>
            <div class="df-cat-layer is-cat-a" data-role="slot-a">
              <canvas class="df-cat-canvas" data-role="cat-a-canvas"></canvas>
            </div>

            <!-- Layer 3: Front Half of Wide Sailboat + 2 Lifebuoys + Bucket + 2 3D Rods/Reels/Bobbers + Real 3D Catch -->
            <canvas class="df-3d-front-canvas" data-role="front-3d-canvas"></canvas>

            <!-- Layer 4: Dual-Line Glow, Fish Wake, Arrows, Callouts, Confetti & Tactical Fight HUD -->
            <canvas class="df-vfx-canvas" data-role="vfx-canvas"></canvas>

            <div class="df-bubble hidden" data-role="bubble-a"></div>
            <div class="df-bubble hidden" data-role="bubble-b"></div>
            <div class="df-boat-chip" data-role="boat-chip">⛵ 谦一号双猫大帆船 · 船长 小黑猫 × 搭档 大橘猫</div>

            <div class="df-alert-banner" data-role="alert-banner">❗❗ 共享浮漂沉水！准备各自过判定！！</div>

            <button type="button" class="df-desktop-action-pill" data-role="desktop-action-pill"></button>

            <div class="df-pull-hud" data-role="pull-hud">
              <div class="df-fight-grid">
                <div class="df-cat-pod" data-role="pod-a">
                  <div class="df-pod-head">
                    <span data-role="pod-a-title">🎮 你的判定</span>
                    <span class="df-pod-cue" data-role="pod-a-cue">准备中</span>
                  </div>
                  <div class="df-pod-bars">
                    <div class="df-mini-meter">
                      <span>进</span>
                      <div class="df-mini-track"><div class="df-mini-fill" data-role="pod-a-tension"></div></div>
                    </div>
                    <div class="df-mini-meter">
                      <span>框</span>
                      <div class="df-mini-track"><div class="df-mini-fill is-stamina" data-role="pod-a-stamina"></div></div>
                    </div>
                  </div>
                  <button type="button" class="df-hold-btn" data-role="pod-a-btn">🎮 按住操作自己（A / Space）</button>
                </div>

                <div class="df-center-pod">
                  <div class="df-fish-dir-pill" data-role="fish-dir-pill">🎣 Y 型共钓 · 同步框鱼享合拍 ×1.35</div>
                  <div>
                    <div class="df-pull-head">
                      <span class="df-pull-label" data-role="pull-label">🎮 你的进度</span>
                      <span class="df-pull-pct" data-role="pull-pct">30%</span>
                    </div>
                    <div class="df-pull-track">
                      <div class="df-pull-fill" data-role="pull-fill"></div>
                    </div>
                  </div>
                  <div>
                    <div class="df-pull-head">
                      <span style="color:#7dd3fc;" data-role="center-prog-b-label">👀 对方进度</span>
                      <span style="color:#7dd3fc;font-variant-numeric:tabular-nums;" data-role="escape-pct">30%</span>
                    </div>
                    <div class="df-pull-track" style="height:6px;">
                      <div class="df-pull-fill" data-role="escape-fill"></div>
                    </div>
                  </div>
                  <button type="button" class="df-lend-btn" data-role="btn-lend-a" disabled>⚡ 对方 &lt;38% 时可按 E 分力救人</button>
                </div>

                <div class="df-cat-pod is-readonly" data-role="pod-b">
                  <div class="df-pod-head">
                    <span data-role="pod-b-title">👀 对方判定</span>
                    <span class="df-pod-cue" data-role="pod-b-cue">准备中</span>
                  </div>
                  <div class="df-pod-bars">
                    <div class="df-mini-meter">
                      <span>进</span>
                      <div class="df-mini-track"><div class="df-mini-fill" data-role="pod-b-tension"></div></div>
                    </div>
                    <div class="df-mini-meter">
                      <span>框</span>
                      <div class="df-mini-track"><div class="df-mini-fill is-stamina" data-role="pod-b-stamina"></div></div>
                    </div>
                  </div>
                  <button type="button" class="df-hold-btn is-readonly" data-role="pod-b-btn" disabled>👀 搭档控条中（只能控自己）</button>
                </div>
              </div>
            </div>

            <div class="df-victory-bar" data-role="victory-bar">
              <div class="df-victory-left">
                <canvas class="df-victory-icon" data-role="victory-icon"></canvas>
                <div style="flex:1 1 auto;min-width:0;">
                  <div class="df-victory-title" data-role="victory-title">✨ 双双过关！各得一条鱼！</div>
                  <div class="df-victory-sub" data-role="victory-sub">真实 3D 渔获跃出水面，两只猫分别入桶！</div>
                </div>
              </div>
              <button type="button" class="df-victory-btn" data-role="btn-victory-back">🎣 回到 Y 型共钓</button>
              <button class="df-victory-close" data-role="btn-victory-close" type="button" title="关闭通知" aria-label="关闭通知">✕</button>
            </div>
            <div class="df-mode-consent-bar" data-role="mode-consent-bar">
              <span data-role="mode-consent-text"></span>
              <button type="button" class="df-mc-btn is-accept is-hidden" data-role="mc-accept">✓ 同意</button>
              <button type="button" class="df-mc-btn is-reject is-hidden" data-role="mc-reject">✕ 拒绝</button>
              <button type="button" class="df-mc-btn is-cancel is-hidden" data-role="mc-cancel">取消</button>
            </div>
          </div>
        </section>

        <aside class="df-sidebar">
          <div class="df-card">
            <div class="df-card-title">
              <span>🎣 双猫共钓控制台</span>
              <button type="button" class="df-mute-btn" data-role="btn-mute">🔊 音效开</button>
            </div>
            <div class="df-btn-stack">
              <div class="df-mode-row">
                <button type="button" class="df-mode-btn active" data-fmode="y_dual" title="两竿合成一条 Y 型线，各自过判定，含合拍加成 + E 键分力救人">🔗 Y型合线·双判定</button>
                <button type="button" class="df-mode-btn" data-fmode="split_assist" title="左右分开各自垂钓，一人经典控条，另一人狂按空格帮拉！">🎣 分开垂钓·帮拉</button>
              </div>
              <div class="df-biter-row is-hidden" data-role="biter-row">
                <button type="button" class="df-seg-btn active" data-biter="A" title="左猫上钩：你控经典绿条，搭档狂按空格帮你拉">🎯 你上钩 (你控条)</button>
                <button type="button" class="df-seg-btn" data-biter="B" title="右猫上钩：搭档控经典绿条，你狂按空格帮他拉！">💪 搭档上钩 (你帮拉)</button>
              </div>
              <button type="button" class="df-btn gold" data-role="btn-big-fish">🐋 触发稀有鱼咬钩</button>
              <div class="df-side-meter-wrap">
                <div class="df-side-meter-track">
                  <div class="df-side-meter-fill" data-role="side-meter-fill"></div>
                </div>
                <span class="df-side-meter-val" data-role="side-meter-val">0%</span>
              </div>
              <div class="df-seg-row">
                <button type="button" class="df-seg-btn" data-diff="easy" title="绿条更宽、平滑游动">🌊 轻松</button>
                <button type="button" class="df-seg-btn active" data-diff="normal" title="KuroCat 原版标准钓鱼判定手感">⚡ 激流</button>
                <button type="button" class="df-seg-btn" data-diff="storm" title="传说鱼高速变速 · 双人高压过关">⛈️ 暴风</button>
              </div>
              <div class="df-seg-row">
                <button type="button" class="df-seg-btn active" data-partner="ai_smart" title="只能操自己，实时观战右猫搭档独立过判定">🤖 搭档模拟</button>
                <button type="button" class="df-seg-btn" data-partner="ai_chaotic" title="右猫 AI 容易漏鱼归零，测试 1 人失败全船跑鱼">😈 坑货队友</button>
                <button type="button" class="df-seg-btn" data-partner="dual_keys" title="本地双键调试：左猫 A/Space，右猫 L/Enter">⌨️ 双键调试</button>
              </div>
              <div class="df-rule-box">
                <div data-role="partner-hint" style="color:#bae6fd;margin-bottom:4px;">左猫 A / Space / 鼠标 · 同步框鱼享合拍 ×1.35，危急时双方可按 E 互救！</div>
                <div data-role="rule-box-body">
                  <b>Y 型合线</b> 双竿合一，<b>互看单控</b>，双双 100% 各自得鱼（任一归零跑鱼）<br/>
                  <b>✨ 合拍加成</b> 两人同时框住「?」时金光共振，<b>两边进度 ×1.35</b>！<br/>
                  <b>⚡ 分力救人</b> 对方低于 <b>38%</b> 时按住 <b>E / 分力键</b>，消耗自己进度拉队友一把！
                </div>
              </div>
              <div class="df-btn-row">
                <button type="button" class="df-btn" data-role="btn-normal-fish">🐟 普通鱼咬钩</button>
                <button type="button" class="df-btn" data-role="btn-reset">🎣 重置合线</button>
              </div>
            </div>
          </div>

          <div class="df-card">
            <div class="df-card-title">
              <span>🤝 双人限定图鉴 (10种)</span>
              <span class="df-card-sub" data-role="coop-dex-count">已捕获 0/10 · 点击预览 3D</span>
            </div>
            <div class="df-coop-dex-grid">
              ${COOP_FISHING_CATCH_IDS.map((cid) => {
                const m = COOP_FISH_DESIGN_META[cid];
                const rarityCls = m.rarity === 'legendary' ? ' is-legendary' : m.rarity === 'epic' ? ' is-epic' : '';
                return `<button type="button" class="df-coop-dex-chip${rarityCls}" data-coop-fish="${cid}" title="${m.nameZh}（${m.rarityLabelZh}）· ${m.unlockHintZh} · 点击预览纯代码 3D 模型"><span>${m.emoji}</span><span class="df-coop-dex-name">${m.shortZh}</span><span class="df-coop-dex-tag">3D</span></button>`;
              }).join('')}
            </div>
          </div>

          <div class="df-card">
            <div class="df-card-title">
              <span>🌊 3D 海域主题</span>
              <span class="df-card-sub">Gerstner 实时海浪</span>
            </div>
            <div class="df-scene-row">${sceneButtonsHtml}</div>
          </div>

          <div class="df-card">
            <div class="df-card-title"><span>🐾 同船双猫品种</span></div>
            <div class="df-select-grid">
              <div class="df-field">
                <label>左舷船长 Cat A</label>
                <select class="df-select" data-role="sel-breed-a">${breedOptionsHtml}</select>
              </div>
              <div class="df-field">
                <label>右舷搭档 Cat B</label>
                <select class="df-select" data-role="sel-breed-b">${breedOptionsHtml}</select>
              </div>
            </div>
          </div>

          <div class="df-card is-grow">
            <div class="df-card-title">
              <span>🏆 双猫渔获统计</span>
              <span class="df-card-sub">实机 3D 捕获记录</span>
            </div>
            <div class="df-stats-grid">
              <div class="df-stat-box">
                <div class="df-stat-val" data-role="stat-total">0</div>
                <div class="df-stat-lbl">左猫渔获</div>
              </div>
              <div class="df-stat-box">
                <div class="df-stat-val" data-role="stat-rare">0</div>
                <div class="df-stat-lbl">右猫渔获</div>
              </div>
              <div class="df-stat-box">
                <div class="df-stat-val" data-role="stat-max-cm">0</div>
                <div class="df-stat-lbl">最长 (cm)</div>
              </div>
            </div>
            <div class="df-log-list" data-role="log-list"></div>
          </div>
        </aside>
      </div>
    `;

    const q = <T extends HTMLElement>(role: string): T =>
      container.querySelector(`[data-role="${role}"]`) as T;

    stageEl = q('stage');
    stageGlowEl = q('stage-glow');
    desktopPillEl = q('desktop-pill');
    desktopModeBtnEl = q<HTMLButtonElement>('dp-mode');
    desktopAquariumBtnEl = q<HTMLButtonElement>('dp-aquarium');
    desktopMuteBtnEl = q<HTMLButtonElement>('dp-mute');
    desktopActionPillEl = q<HTMLButtonElement>('desktop-action-pill');
    loadingOverlayEl = q('loading-curtain');
    loadingTextEl = q('loading-text');
    modeConsentBarEl = q('mode-consent-bar');
    modeConsentTextEl = q('mode-consent-text');
    modeConsentAcceptBtnEl = q<HTMLButtonElement>('mc-accept');
    modeConsentRejectBtnEl = q<HTMLButtonElement>('mc-reject');
    modeConsentCancelBtnEl = q<HTMLButtonElement>('mc-cancel');
    topTitleEl = q('top-title');
    topHintEl = q('top-hint');
    back3dCanvas = q<HTMLCanvasElement>('back-3d-canvas');
    front3dCanvas = q<HTMLCanvasElement>('front-3d-canvas');
    vfxCanvas = q<HTMLCanvasElement>('vfx-canvas');
    vfxCtx = vfxCanvas.getContext('2d');

    slotAEl = q('slot-a');
    slotBEl = q('slot-b');
    catACanvas = q<HTMLCanvasElement>('cat-a-canvas');
    catBCanvas = q<HTMLCanvasElement>('cat-b-canvas');
    bubbleAEl = q('bubble-a');
    bubbleBEl = q('bubble-b');
    boatChipEl = q('boat-chip');

    phaseBadgeEl = q('phase-badge');
    alertBannerEl = q('alert-banner');
    pullHudEl = q('pull-hud');
    pullLabelEl = q('pull-label');
    pullPctEl = q('pull-pct');
    pullFillEl = q('pull-fill');
    escapeFillEl = q('escape-fill');
    escapePctEl = q('escape-pct');
    fishDirPillEl = q('fish-dir-pill');
    pullStatusTagEl = container.querySelector('[data-role="pull-status-tag"]');
    lendBtnEl = q<HTMLButtonElement>('btn-lend-a');

    podAEl = q('pod-a');
    podATitleEl = q('pod-a-title');
    podACueEl = q('pod-a-cue');
    podATensionFillEl = q('pod-a-tension');
    podAStaminaFillEl = q('pod-a-stamina');
    podABtnEl = q<HTMLButtonElement>('pod-a-btn');
    centerProgBLabelEl = q('center-prog-b-label');

    podBEl = q('pod-b');
    podBTitleEl = q('pod-b-title');
    podBCueEl = q('pod-b-cue');
    podBTensionFillEl = q('pod-b-tension');
    podBStaminaFillEl = q('pod-b-stamina');
    podBBtnEl = q<HTMLButtonElement>('pod-b-btn');

    victoryBarEl = q('victory-bar');
    victoryIconCanvas = q<HTMLCanvasElement>('victory-icon');
    victoryTitleEl = q('victory-title');
    victorySubEl = q('victory-sub');
    btnVictoryBackEl = q<HTMLButtonElement>('btn-victory-back');
    btnVictoryCloseEl = q<HTMLButtonElement>('btn-victory-close');

    sidebarBigFishBtnEl = q<HTMLButtonElement>('btn-big-fish');
    sideMeterFillEl = q('side-meter-fill');
    sideMeterValEl = q('side-meter-val');
    diffButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-diff]'));
    partnerButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-partner]'));
    modeButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-fmode]'));
    biterButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-biter]'));
    biterRowEl = q('biter-row');
    ruleBoxBodyEl = q('rule-box-body');
    partnerHintEl = q('partner-hint');
    muteBtnEl = q<HTMLButtonElement>('btn-mute');
    sceneButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.df-scene-btn'));

    statTotalEl = q('stat-total');
    statRareEl = q('stat-rare');
    statMaxCmEl = q('stat-max-cm');
    logListEl = q('log-list');

    const btnNormalFish = q<HTMLButtonElement>('btn-normal-fish');
    const btnReset = q<HTMLButtonElement>('btn-reset');
    btnResetEl = btnReset;
    const btnVictoryBack = btnVictoryBackEl;
    const selBreedA = q<HTMLSelectElement>('sel-breed-a');
    const selBreedB = q<HTMLSelectElement>('sel-breed-b');
    coopDexCountEl = container.querySelector('[data-role="coop-dex-count"]');
    coopDexButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-coop-fish]'));
    for (const btn of coopDexButtons) {
      btn.addEventListener('click', () => {
        if (!stageReady) return;
        const cid = btn.dataset.coopFish as CoopFishingCatchId | undefined;
        if (cid && isCoopFishingCatchId(cid)) {
          previewCoopFish3D(cid);
        }
      });
    }
    syncCoopDexUi();

    selBreedA.value = catABreed;
    selBreedB.value = catBBreed;
    syncDifficultyUi();
    syncPartnerModeUi();

    audio = new BigBoatFishingAudio();
    if (desktopCfg?.isSoundMuted?.()) {
      audio.setMuted(true);
      if (desktopMuteBtnEl) desktopMuteBtnEl.textContent = '🔇';
    }

    // Bind UI Events immediately on Step A so exit/drag/mute respond instantly even during staggered 3D boot!
    sidebarBigFishBtnEl.addEventListener('click', () => {
      if (!stageReady) return;
      startBigBite();
    });

    const bindHoldBtn = (btn: HTMLButtonElement | null, which: 'A' | 'B') => {
      if (!btn) return;
      btn.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || !stageReady) return;
        if (which === 'B' && (desktopCfg || partnerMode !== 'dual_keys')) return;
        ev.preventDefault();
        ev.stopPropagation();
        audio?.unlock();
        if (demoPhase === 'big_bite') transitionBigBiteToRadishPull();
        if (fishingMode === 'split_assist' && which !== splitActiveBiter) {
          triggerAssistMash(which);
          return;
        }
        if (which === 'A') btnHoldA = true;
        else btnHoldB = true;
      });
      const release = () => {
        if (which === 'A') btnHoldA = false;
        else btnHoldB = false;
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('pointerleave', release);
    };
    bindHoldBtn(podABtnEl, 'A');
    bindHoldBtn(podBBtnEl, 'B');

    if (lendBtnEl) {
      lendBtnEl.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || lendBtnEl?.disabled || !stageReady) return;
        ev.preventDefault();
        ev.stopPropagation();
        audio?.unlock();
        if (fishingMode === 'split_assist' && splitActiveBiter === 'B') {
          triggerAssistMash('A');
          return;
        }
        btnLendA = true;
      });
      const releaseLend = () => {
        btnLendA = false;
      };
      lendBtnEl.addEventListener('pointerup', releaseLend);
      lendBtnEl.addEventListener('pointercancel', releaseLend);
      lendBtnEl.addEventListener('pointerleave', releaseLend);
    }

    if (desktopActionPillEl) {
      desktopActionPillEl.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || !stageReady) return;
        if (!desktopActionPillEl?.classList.contains('visible')) return;
        if (desktopActionPillEl.classList.contains('is-receiving')) return;
        ev.preventDefault();
        ev.stopPropagation();
        audio?.unlock();
        if (fishingMode === 'split_assist' && splitActiveBiter === 'B') {
          triggerAssistMash('A');
          return;
        }
        if (fishingMode === 'y_dual') {
          btnLendA = true;
        }
      });
      const releaseDesktopAction = () => {
        btnLendA = false;
      };
      desktopActionPillEl.addEventListener('pointerup', releaseDesktopAction);
      desktopActionPillEl.addEventListener('pointercancel', releaseDesktopAction);
      desktopActionPillEl.addEventListener('pointerleave', releaseDesktopAction);
    }

    btnNormalFish.addEventListener('click', () => {
      if (!stageReady) return;
      triggerNormalFish();
    });

    btnReset.addEventListener('click', () => {
      if (!stageReady) return;
      audio?.unlock();
      clearAutoRecastTimer();
      enterSideBySide(true);
    });

    victoryBarEl.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
    });
    victoryBarEl.addEventListener('click', (ev) => {
      if (!desktopCfg || demoPhase !== 'ssr_victory') return;
      const target = ev.target as HTMLElement | null;
      if (target?.closest('button')) return;
      ev.stopPropagation();
      audio?.unlock();
      flushPendingVictoryRecord();
      clearVictoryReturnTimer();
      enterSideBySide(false);
    });

    btnVictoryCloseEl?.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
    });
    btnVictoryCloseEl?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      audio?.unlock();
      flushPendingVictoryRecord();
      clearVictoryReturnTimer();
      enterSideBySide(false);
    });

    btnVictoryBack.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
    });
    btnVictoryBack.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!stageReady) return;
      audio?.unlock();
      clearVictoryReturnTimer();
      if (demoPhase === 'fight_failed') {
        if (desktopCfg) {
          enterSideBySide(true);
        } else {
          startDualBite(activeCatchIsRare);
        }
      } else {
        enterSideBySide(false);
      }
    });

    muteBtnEl.addEventListener('click', () => {
      if (!audio || !muteBtnEl) return;
      const nextMuted = !audio.isMuted();
      audio.setMuted(nextMuted);
      muteBtnEl.textContent = nextMuted ? '🔇 静音中' : '🔊 音效开';
    });

    const stopConsentEvent = (ev: Event) => {
      ev.stopPropagation();
    };
    modeConsentBarEl?.addEventListener('pointerdown', stopConsentEvent);
    modeConsentBarEl?.addEventListener('mousedown', stopConsentEvent);
    modeConsentAcceptBtnEl?.addEventListener('pointerdown', stopConsentEvent);
    modeConsentAcceptBtnEl?.addEventListener('mousedown', stopConsentEvent);
    modeConsentAcceptBtnEl?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      acceptIncomingModeRequest();
    });
    modeConsentRejectBtnEl?.addEventListener('pointerdown', stopConsentEvent);
    modeConsentRejectBtnEl?.addEventListener('mousedown', stopConsentEvent);
    modeConsentRejectBtnEl?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      rejectIncomingModeRequest();
    });
    modeConsentCancelBtnEl?.addEventListener('pointerdown', stopConsentEvent);
    modeConsentCancelBtnEl?.addEventListener('mousedown', stopConsentEvent);
    modeConsentCancelBtnEl?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      cancelOutgoingModeRequest();
    });

    let stageDragArmed: { x: number; y: number; started: boolean } | null = null;
    stageEl.addEventListener('pointerdown', (ev) => {
      audio?.unlock();
      if (desktopCfg && (ev.button === 1 || (ev.button === 0 && ev.altKey))) {
        ev.preventDefault();
        stageDragArmed = null;
        desktopCfg.onDragWindowRequested();
        return;
      }
      if (ev.button !== 0) return;
      const target = ev.target as HTMLElement | null;
      if (
        target?.closest(
          'button, .df-desktop-pill, .df-mode-consent-bar, .df-desktop-action-pill, .df-pull-hud, .df-victory-bar',
        )
      ) {
        return;
      }
      if (stageReady && (demoPhase === 'big_bite' || demoPhase === 'radish_pull')) {
        ev.preventDefault();
        if (demoPhase === 'big_bite') transitionBigBiteToRadishPull();
        if (fishingMode === 'split_assist' && splitActiveBiter === 'B') {
          triggerAssistMash('A');
          return;
        }
        if (!desktopCfg && partnerMode === 'dual_keys' && stageEl) {
          const rect = stageEl.getBoundingClientRect();
          if (ev.clientX - rect.left >= rect.width * 0.5) {
            if (fishingMode === 'split_assist' && splitActiveBiter === 'A') {
              triggerAssistMash('B');
            } else {
              stageHoldB = true;
            }
          } else {
            stageHoldA = true;
          }
        } else {
          stageHoldA = true;
        }
        return;
      }
      if (desktopCfg) {
        ev.preventDefault();
        stageDragArmed = { x: ev.clientX, y: ev.clientY, started: false };
      }
    });
    const onWinStagePointerMove = (ev: PointerEvent) => {
      if (!desktopCfg || !stageDragArmed || stageDragArmed.started) return;
      if ((ev.buttons & 1) === 0) {
        stageDragArmed = null;
        return;
      }
      if (Math.hypot(ev.clientX - stageDragArmed.x, ev.clientY - stageDragArmed.y) >= 6) {
        stageDragArmed.started = true;
        desktopCfg.onDragWindowRequested();
      }
    };
    const onWinStagePointerUp = () => {
      stageHoldA = false;
      stageHoldB = false;
      btnHoldA = false;
      btnHoldB = false;
      btnLendA = false;
      if (!stageDragArmed) return;
      const wasDrag = stageDragArmed.started;
      stageDragArmed = null;
      if (!wasDrag && desktopCfg && stageReady && demoPhase === 'side_by_side' && !desktopCastWaitActive) {
        scheduleAutoDesktopCast(0);
      }
    };
    const onWinStagePointerCancel = () => {
      stageHoldA = false;
      stageHoldB = false;
      btnHoldA = false;
      btnHoldB = false;
      btnLendA = false;
      stageDragArmed = null;
    };
    window.addEventListener('pointermove', onWinStagePointerMove);
    window.addEventListener('pointerup', onWinStagePointerUp);
    window.addEventListener('pointercancel', onWinStagePointerCancel);
    windowDragCleanup = () => {
      window.removeEventListener('pointermove', onWinStagePointerMove);
      window.removeEventListener('pointerup', onWinStagePointerUp);
      window.removeEventListener('pointercancel', onWinStagePointerCancel);
      stageDragArmed = null;
    };

    if (desktopCfg) {
      const dpDrag = q<HTMLButtonElement>('dp-drag');
      const dpExit = q<HTMLButtonElement>('dp-exit');

      desktopPillEl?.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        if (ev.button === 0 && ev.target === desktopPillEl) {
          ev.preventDefault();
          desktopCfg?.onDragWindowRequested();
        }
      });
      dpDrag?.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        desktopCfg?.onDragWindowRequested();
      });
      desktopModeBtnEl?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!stageReady) return;
        const next: CoopFishingMode = fishingMode === 'y_dual' ? 'split_assist' : 'y_dual';
        requestModeSwitch(next);
      });
      syncAquariumState(Boolean(desktopCfg.aquariumOpen));
      desktopAquariumBtnEl?.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
      });
      desktopAquariumBtnEl?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        syncAquariumState(!desktopAquariumOpen);
        desktopCfg?.onToggleAquarium?.();
      });
      desktopMuteBtnEl?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!audio || !desktopMuteBtnEl) return;
        const nextMuted = !audio.isMuted();
        audio.setMuted(nextMuted);
        desktopMuteBtnEl.textContent = nextMuted ? '🔇' : '🔊';
      });
      dpExit?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (exitScheduled) return;
        exitScheduled = true;
        flushPendingVictoryRecord();
        clearAutoRecastTimer();
        clearVictoryReturnTimer();
        clearModeReqTimers();
        desktopCfg?.onExitRequested();
      });
      window.setTimeout(() => {
        if (mounted && gen === mountGen) {
          desktopPillEl?.classList.remove('is-awake');
        }
      }, 3400);
    }

    for (const btn of modeButtons) {
      btn.addEventListener('click', () => {
        if (!stageReady) return;
        const m = btn.dataset.fmode as CoopFishingMode | undefined;
        if (m === 'y_dual' || m === 'split_assist') {
          setFishingMode(m, true, false);
        }
      });
    }

    for (const btn of biterButtons) {
      btn.addEventListener('click', () => {
        const b = btn.dataset.biter as 'A' | 'B' | undefined;
        if (b === 'A' || b === 'B') {
          splitBiterPref = b;
          syncModeUi();
        }
      });
    }

    for (const btn of diffButtons) {
      btn.addEventListener('click', () => {
        const d = btn.dataset.diff as FightDifficulty | undefined;
        if (d === 'easy' || d === 'normal' || d === 'storm') {
          fightDifficulty = d;
          syncDifficultyUi();
        }
      });
    }

    for (const btn of partnerButtons) {
      btn.addEventListener('click', () => {
        const p = btn.dataset.partner as PartnerControlMode | undefined;
        if (p === 'ai_smart' || p === 'dual_keys' || p === 'ai_chaotic') {
          partnerMode = p;
          syncPartnerModeUi();
          updatePullUi();
        }
      });
    }

    for (const btn of sceneButtons) {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.scene as FishingSceneId | undefined;
        if (sid === 'boat' || sid === 'lotus' || sid === 'ice') {
          applyScene(sid, true);
        }
      });
    }

    selBreedA.addEventListener('change', () => {
      catABreed = selBreedA.value;
      applyCatBreeds();
      catAEngine?.kickDuoImpulse(-0.08, -0.06, 0.08, 0);
    });

    selBreedB.addEventListener('change', () => {
      catBBreed = selBreedB.value;
      applyCatBreeds();
      catBEngine?.kickDuoImpulse(-0.08, -0.06, -0.08, 0);
    });

    const isKeyA = (code: string) => code === 'Space' || code === 'KeyA' || code === 'KeyF';
    const isKeyLend = (code: string) => code === 'KeyE' || code === 'ShiftLeft' || code === 'ShiftRight';
    const isKeyB = (code: string) => code === 'KeyL' || code === 'KeyJ' || code === 'Enter' || code === 'ArrowRight';

    keydownHandler = (ev: KeyboardEvent) => {
      if (!mounted || !stageReady) return;
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (activeTag === 'SELECT' || activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      if (demoPhase !== 'big_bite' && demoPhase !== 'radish_pull') return;
      if (isKeyA(ev.code)) {
        ev.preventDefault();
        audio?.unlock();
        if (demoPhase === 'big_bite') transitionBigBiteToRadishPull();
        if (fishingMode === 'split_assist' && splitActiveBiter === 'B') {
          if (!ev.repeat) triggerLocalAssistMashDedup();
        } else {
          keyHoldA = true;
        }
      } else if (isKeyLend(ev.code)) {
        ev.preventDefault();
        audio?.unlock();
        if (fishingMode === 'split_assist' && splitActiveBiter === 'B') {
          if (!ev.repeat) triggerLocalAssistMashDedup();
        } else {
          keyLendA = true;
        }
      } else if (isKeyB(ev.code) && !desktopCfg && partnerMode === 'dual_keys') {
        ev.preventDefault();
        audio?.unlock();
        if (demoPhase === 'big_bite') transitionBigBiteToRadishPull();
        if (fishingMode === 'split_assist' && splitActiveBiter === 'A') {
          if (!ev.repeat) triggerAssistMash('B');
        } else {
          keyHoldB = true;
        }
      }
    };
    keyupHandler = (ev: KeyboardEvent) => {
      if (isKeyA(ev.code)) keyHoldA = false;
      if (isKeyLend(ev.code)) keyLendA = false;
      if (isKeyB(ev.code)) keyHoldB = false;
    };
    blurHandler = () => {
      clearAllHoldInputs();
    };
    window.addEventListener('keydown', keydownHandler);
    window.addEventListener('keyup', keyupHandler);
    window.addEventListener('blur', blurHandler);

    updateNextRareLabel();
    syncModeUi();
    renderCatchLog();
    updatePhaseUi();

    const createDualFishingRenderer = (canvas: HTMLCanvasElement): THREE.WebGLRenderer => {
      try {
        return new THREE.WebGLRenderer({
          canvas,
          alpha: true,
          antialias: true,
          powerPreference: 'default',
        });
      } catch {
        return new THREE.WebGLRenderer({
          canvas,
          alpha: true,
          antialias: false,
          powerPreference: 'default',
        });
      }
    };

    // Stagger heavy WebGL context + shader + 3D cat initialization across painted frames so unified loader stays silky 60fps!
    const runStaggeredInit = async () => {
      try {
        // Step A -> report progress & await 1 painted frame so loader renders smoothly before first WebGL boot
        desktopCfg?.onLoadingProgress?.('正在展开海面与大帆船…', 0.55);
        if (!(await waitAfterPaint(gen))) return;
        if (!back3dCanvas || !front3dCanvas || !catACanvas || !catBCanvas || !stageEl) return;

        // Step B: Shared Stage Camera + Back Transparent WebGL Renderer + Ocean & Back Sailboat Scene
        stageCam = new THREE.PerspectiveCamera(22, 1.4, 0.1, 100);
        backRenderer = createDualFishingRenderer(back3dCanvas);
        backRenderer.setClearColor(0x000000, 0);
        backRenderer.outputColorSpace = THREE.SRGBColorSpace;
        backRenderer.localClippingEnabled = true;

        // World-space horizontal waterline clip plane (y >= WATERLINE_Y - 0.008) so submerged keel NEVER bleeds over ocean!
        const waterlineClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(WATERLINE_Y - 0.008));
        buildBackScene(waterlineClipPlane);

        desktopCfg?.onLoadingProgress?.('正在召唤两只钓鱼猫猫…', 0.72);
        if (!(await waitAfterPaint(gen))) return;
        if (!catACanvas || !catBCanvas) return;

        // Step C: Boot Cat A Engine + 3D Captain Straw Hat + 3D Accessories Controller (skipDesk + capped DPR for low VRAM!)
        catAEngine = new KuroCatEngine3D(catACanvas, {
          embedded: true,
          skipDesk: true,
          maxDprCap: 1.5,
        });
        catAEngine.setKnittingEnabled(false);
        catAEngine.setDeskPeripheralsHidden(true);
        setupCatEngineForBoat(catAEngine, 'A');
        catAHatRig = attachStrawHatToCat(catAEngine, 'captain');
        accCtrlA = new VisitAppearance3DController(catAEngine);

        if (!(await waitAfterPaint(gen))) return;
        if (!catBCanvas || !front3dCanvas) return;

        // Step D: Boot Cat B Engine + 3D Mate Straw Hat + 3D Accessories Controller (skipDesk + capped DPR for low VRAM!)
        catBEngine = new KuroCatEngine3D(catBCanvas, {
          embedded: true,
          skipDesk: true,
          maxDprCap: 1.5,
        });
        catBEngine.setKnittingEnabled(false);
        catBEngine.setDeskPeripheralsHidden(true);
        setupCatEngineForBoat(catBEngine, 'B');
        catBHatRig = attachStrawHatToCat(catBEngine, 'mate');
        accCtrlB = new VisitAppearance3DController(catBEngine);

        desktopCfg?.onLoadingProgress?.('正在架设双竿浮漂与渔具…', 0.88);
        if (!(await waitAfterPaint(gen))) return;
        if (!front3dCanvas || !stageEl) return;

        // Step E: Boot Front Transparent WebGL Renderer + Front Sailboat / Rods / Bobbers / Catch Models + Layout & First Render!
        frontRenderer = createDualFishingRenderer(front3dCanvas);
        frontRenderer.setClearColor(0x000000, 0);
        frontRenderer.outputColorSpace = THREE.SRGBColorSpace;
        frontRenderer.localClippingEnabled = true;
        buildFrontScene(waterlineClipPlane);

        applyCatBreeds();
        catAEngine?.start();
        catBEngine.start();

        applyScene(currentSceneId, false);
        resizeStage();

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => resizeStage());
          resizeObserver.observe(stageEl);
        }

        // Render the first real 3D WebGL frame immediately, then yield 1 frame so GPU commits it before fade-in & countdown!
        lastTs = performance.now();
        tick(lastTs);

        if (!(await waitAfterPaint(gen))) return;
        if (!mounted || gen !== mountGen || exitScheduled) return;

        stageReady = true;
        desktopCfg?.onLoadingProgress?.('准备就绪！', 1.0);
        stageEl?.classList.add('is-stage-ready');

        // Replay any remote relays that arrived while 3D engines were staggering online
        const queued = pendingRelays.splice(0, pendingRelays.length);
        for (const qMsg of queued) {
          if (!mounted || gen !== mountGen || exitScheduled) break;
          handleRemoteRelay(qMsg);
        }

        if (mounted && gen === mountGen && !exitScheduled && demoPhase === 'side_by_side') {
          if (fishingMode === 'split_assist') {
            showBubble('A', '🎣 左右分开甩竿好啦！谁咬钩谁控绿条~', 3200, 'cozy');
            showBubble('B', '💪 另一只随时狂按空格帮拉哦！', 3200, 'cozy');
          } else {
            showBubble('A', '🎣 两根鱼竿已经合成一条 Y 型线啦！等咬钩一起过判定~', 3400, 'cozy');
            showBubble('B', '🐟 双双过关每人各得一条鱼，谁都不能放跑哦！', 3400, 'cozy');
          }
        }

        // Hand off cleanly to unified desktop loader (dismisses spinner & launches 3·2·1·🎣 出海！ countdown)
        if (mounted && gen === mountGen && !exitScheduled) {
          desktopCfg?.onStageReady?.();
          if (desktopCfg) {
            scheduleAutoDesktopCast(480);
          }
        }

        // Smoothly fade out & remove inner loading curtain (non-desktop web demo)
        if (loadingOverlayEl && mounted && gen === mountGen) {
          const overlay = loadingOverlayEl;
          overlay.classList.add('is-fading');
          if (loadingRemoveTimer !== null) window.clearTimeout(loadingRemoveTimer);
          loadingRemoveTimer = window.setTimeout(() => {
            loadingRemoveTimer = null;
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            if (loadingOverlayEl === overlay) loadingOverlayEl = null;
          }, 300);
        }
      } catch (err) {
        console.error('[dualFishingDemo] WebGL staggered init failed:', err);
        if (!mounted || gen !== mountGen) return;
        try {
          accCtrlA?.dispose();
          accCtrlB?.dispose();
          catAEngine?.dispose();
          catBEngine?.dispose();
          destroyWebGLRenderer(backRenderer, back3dCanvas, backScene);
          destroyWebGLRenderer(frontRenderer, front3dCanvas, frontScene);
        } catch {
          // ignore partial cleanup error
        }
        accCtrlA = null;
        accCtrlB = null;
        catAEngine = null;
        catBEngine = null;
        catAHatRig = null;
        catBHatRig = null;
        backScene = null;
        frontScene = null;
        backRenderer = null;
        frontRenderer = null;

        const noticeText = '⚠️ 3D 渲染暂不可用，请检查显卡驱动或 WebGL 支持';
        if (desktopCfg) {
          desktopCfg.onLoadingProgress?.(noticeText, 1.0);
          const exitCb = desktopCfg.onExitRequested;
          if (initTimerId !== null) window.clearTimeout(initTimerId);
          initTimerId = window.setTimeout(() => {
            initTimerId = null;
            if (mounted && gen === mountGen && !exitScheduled) {
              exitScheduled = true;
              exitCb();
            }
          }, 1200);
        } else if (loadingOverlayEl) {
          const pill = loadingOverlayEl.querySelector('.df-loading-pill');
          if (pill) {
            pill.textContent = noticeText;
          } else {
            loadingOverlayEl.textContent = noticeText;
          }
        } else if (stageEl) {
          const fallback = document.createElement('div');
          fallback.className = 'df-loading-curtain';
          const pill = document.createElement('div');
          pill.className = 'df-loading-pill';
          pill.textContent = noticeText;
          fallback.appendChild(pill);
          stageEl.appendChild(fallback);
        }
      }
    };

    void runStaggeredInit();
  }

  function unmount(): void {
    if (!mounted) return;
    // Flush any won catch still waiting on the 450ms reconciliation window BEFORE clearing desktopCfg!
    flushPendingVictoryRecord();
    mounted = false;
    mountGen += 1;
    stageReady = false;
    exitScheduled = false;
    pendingRelays.length = 0;
    catCalibratedLive = false;
    resetJudgeRelayState();
    clearAutoRecastTimer();
    clearDesktopCastWait(false);
    desktopCastCount = 0;
    splitAssistNextBiter = 'A';

    if (initRafId) {
      cancelAnimationFrame(initRafId);
      initRafId = 0;
    }
    if (initTimerId !== null) {
      window.clearTimeout(initTimerId);
      initTimerId = null;
    }
    if (loadingRemoveTimer !== null) {
      window.clearTimeout(loadingRemoveTimer);
      loadingRemoveTimer = null;
    }
    if (remoteExitTimer !== null) {
      window.clearTimeout(remoteExitTimer);
      remoteExitTimer = null;
    }
    clearModeReqTimers();
    pendingModeReqOut = null;
    pendingModeReqIn = null;

    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }

    clearBubbleTimers();
    clearVictoryReturnTimer();

    if (keydownHandler) {
      window.removeEventListener('keydown', keydownHandler);
      keydownHandler = null;
    }
    if (keyupHandler) {
      window.removeEventListener('keyup', keyupHandler);
      keyupHandler = null;
    }
    if (blurHandler) {
      window.removeEventListener('blur', blurHandler);
      blurHandler = null;
    }
    clearAllHoldInputs();
    if (windowDragCleanup) {
      windowDragCleanup();
      windowDragCleanup = null;
    }

    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }

    // 1. Cleanly dispose accessory controllers, detach straw hats & studio lights before disposing BOTH KuroCatEngine3D instances
    if (accCtrlA) {
      try {
        accCtrlA.dispose();
      } catch {
        // ignore dispose errors
      }
      accCtrlA = null;
    }
    if (accCtrlB) {
      try {
        accCtrlB.dispose();
      } catch {
        // ignore dispose errors
      }
      accCtrlB = null;
    }
    if (catAEngine) {
      try {
        catAEngine.setExternalRenderHook(null);
        if (catAHatRig) detachStrawHatFromCat(catAEngine, catAHatRig);
        catAEngine.dispose();
      } catch {
        // ignore dispose errors
      }
    }
    if (catBEngine) {
      try {
        catBEngine.setExternalRenderHook(null);
        if (catBHatRig) detachStrawHatFromCat(catBEngine, catBHatRig);
        catBEngine.dispose();
      } catch {
        // ignore dispose errors
      }
    }
    catAEngine = null;
    catBEngine = null;
    catAHatRig = null;
    catBHatRig = null;

    // 2. Cleanly dispose sail icon image/canvas, catchBundle, dual rods, & BOTH 3D scenes/renderers
    if (sailIconImg) {
      sailIconImg.onload = null;
      sailIconImg.src = '';
      sailIconImg = null;
    }
    if (sailCanvasEl) {
      sailCanvasEl.width = 0;
      sailCanvasEl.height = 0;
      sailCanvasEl = null;
    }
    if (sailTex) {
      sailTex.dispose();
      sailTex = null;
    }

    disposeCatchBundle();
    catchGroup = null;

    try {
      rodA?.dispose();
      rodB?.dispose();
      sharedYRope?.dispose();
    } catch {
      // ignore
    }
    rodA = null;
    rodB = null;
    sharedYRope = null;

    destroyWebGLRenderer(backRenderer, back3dCanvas, backScene);
    destroyWebGLRenderer(frontRenderer, front3dCanvas, frontScene);
    backScene = null;
    frontScene = null;
    backRenderer = null;
    frontRenderer = null;
    stageCam = null;

    if (catACanvas) {
      catACanvas.width = 0;
      catACanvas.height = 0;
    }
    if (catBCanvas) {
      catBCanvas.width = 0;
      catBCanvas.height = 0;
    }
    if (vfxCanvas) {
      vfxCanvas.width = 0;
      vfxCanvas.height = 0;
    }
    if (victoryIconCanvas) {
      victoryIconCanvas.width = 0;
      victoryIconCanvas.height = 0;
    }

    backBoatGroup = null;
    frontBoatGroup = null;
    waterMat = null;
    backLights = null;
    frontLights = null;
    sailGeo = null;
    sailBasePos = null;
    pennantGeo = null;
    pennantBasePos = null;
    lanternPivot = null;
    lanternGlassMat = null;
    lanternHaloMat = null;
    lanternLight = null;
    deepMantaGroup = null;
    deepMantaWings = [];
    fishShadows.length = 0;
    bucketGroup = null;
    bucketFishTails = [];
    dropPool.length = 0;
    starPool.length = 0;

    audio?.dispose();
    audio = null;

    callouts.length = 0;
    confetti.length = 0;

    if (styleEl && styleEl.parentNode) {
      styleEl.parentNode.removeChild(styleEl);
    }
    styleEl = null;

    if (hostContainer) {
      hostContainer.innerHTML = '';
      hostContainer = null;
    }

    stageEl = null;
    stageGlowEl = null;
    coopDexButtons = [];
    coopDexCountEl = null;
    back3dCanvas = null;
    front3dCanvas = null;
    vfxCanvas = null;
    vfxCtx = null;
    slotAEl = null;
    slotBEl = null;
    catACanvas = null;
    catBCanvas = null;
    bubbleAEl = null;
    bubbleBEl = null;
    boatChipEl = null;
    phaseBadgeEl = null;
    alertBannerEl = null;
    pullHudEl = null;
    pullLabelEl = null;
    pullPctEl = null;
    pullFillEl = null;
    escapeFillEl = null;
    escapePctEl = null;
    fishDirPillEl = null;
    pullStatusTagEl = null;
    lendBtnEl = null;
    podAEl = null;
    podACueEl = null;
    podATensionFillEl = null;
    podAStaminaFillEl = null;
    podABtnEl = null;
    podBEl = null;
    podBCueEl = null;
    podBTensionFillEl = null;
    podBStaminaFillEl = null;
    podBBtnEl = null;
    victoryBarEl = null;
    victoryIconCanvas = null;
    victoryTitleEl = null;
    victorySubEl = null;
    btnVictoryBackEl = null;
    btnVictoryCloseEl = null;
    sidebarBigFishBtnEl = null;
    sideMeterFillEl = null;
    sideMeterValEl = null;
    diffButtons = [];
    partnerButtons = [];
    modeButtons = [];
    biterButtons = [];
    biterRowEl = null;
    btnResetEl = null;
    ruleBoxBodyEl = null;
    topTitleEl = null;
    topHintEl = null;
    podATitleEl = null;
    podBTitleEl = null;
    centerProgBLabelEl = null;
    desktopModeBtnEl = null;
    partnerHintEl = null;
    muteBtnEl = null;
    sceneButtons = [];
    statTotalEl = null;
    statRareEl = null;
    statMaxCmEl = null;
    logListEl = null;
    desktopCfg = null;
    desktopPillEl = null;
    desktopAquariumBtnEl = null;
    desktopAquariumOpen = false;
    desktopMuteBtnEl = null;
    desktopActionPillEl = null;
    loadingOverlayEl = null;
    loadingTextEl = null;
    modeConsentBarEl = null;
    modeConsentTextEl = null;
    modeConsentAcceptBtnEl = null;
    modeConsentRejectBtnEl = null;
    modeConsentCancelBtnEl = null;
    currentVictoryLogIds = null;
    fightVictoryLockedFromRemote = false;
    currentRoundSeq = 0;
    recordedVictoryForRoundSeq = 0;
    pendingVictoryRecord = null;
  }

  function handleRemoteRelay(msg: Record<string, unknown>): void {
    if (!mounted) return;
    const t = String(msg.t || '');

    // Exit must always execute immediately even while staggered 3D loading is still in progress!
    if (t === 'v_fish_exit') {
      if (exitScheduled) return;
      exitScheduled = true;
      clearAutoRecastTimer();
      clearDesktopCastWait(false);
      clearVictoryReturnTimer();
      clearModeReqState();
      if (loadingTextEl) {
        loadingTextEl.textContent = '🚪 好友已结束双猫钓鱼~';
      }
      if (!stageReady) {
        desktopCfg?.onLoadingProgress?.('🚪 好友已结束双猫钓鱼~', 1.0);
      }
      showBubble('B', '🚪 好友已结束双猫钓鱼~', 1400, 'cozy');
      const exitCb = desktopCfg?.onExitRequested;
      if (remoteExitTimer !== null) window.clearTimeout(remoteExitTimer);
      remoteExitTimer = window.setTimeout(() => {
        remoteExitTimer = null;
        if (mounted) {
          flushPendingVictoryRecord();
          exitCb?.();
        }
      }, stageReady ? 250 : 80);
      return;
    }

    // Queue all other messages arriving during staggered 3D boot and replay them once ready!
    if (!stageReady) {
      if (t === 'v_fish_judge') {
        const idx = pendingRelays.findIndex((m) => m.t === 'v_fish_judge');
        if (idx >= 0) pendingRelays[idx] = msg;
        else pendingRelays.push(msg);
      } else if (pendingRelays.length < 64) {
        pendingRelays.push(msg);
      }
      return;
    }

    if (t === 'v_fish_cast') {
      clearAutoRecastTimer();
      if (demoPhase === 'fight_failed') {
        enterSideBySide(false, true);
      }
      if (demoPhase === 'side_by_side') {
        if (msg.mode === 'y_dual' || msg.mode === 'split_assist') {
          if (fishingMode !== msg.mode) {
            setFishingMode(msg.mode, false, true);
            clearAutoRecastTimer();
          }
        }
        const syncedWait = clamp(Number(msg.waitSec) || 11.5, 6, 18);
        if (!desktopCastWaitActive) {
          playDesktopCastFx(true);
          desktopCastWaitActive = true;
          desktopCastWaitElapsed = 0;
          desktopCastWaitTargetSec = syncedWait;
          desktopCastWaitIsCaster = false;
          desktopCastPreNibbleDone = false;
          desktopCastPreNibbleDip = 0;
          desktopCastWaitMode = fishingMode;
          showDesktopConsentNotice(getDesktopWaitingHint(), 'info', 2400);
          updatePhaseUi();
        } else if (!desktopCastWaitIsCaster || desktopCfg?.role === 'guest') {
          // Guest already entered calm waiting state — seamlessly adopt Host's cast timer without restarting!
          desktopCastWaitIsCaster = false;
          desktopCastWaitTargetSec = syncedWait;
          desktopCastWaitElapsed = 0;
          desktopCastPreNibbleDone = false;
          desktopCastPreNibbleDip = 0;
          desktopCastWaitMode = fishingMode;
        }
      }
    } else if (t === 'v_fish_normal' || t === 'v_fish_big_bite' || t === 'v_fish_bite') {
      clearAutoRecastTimer();
      if (msg.mode === 'y_dual' || msg.mode === 'split_assist') setFishingMode(msg.mode, false, true);
      clearAutoRecastTimer();
      const rb = msg.biter === 'A' || msg.biter === 'B' ? msg.biter : undefined;
      const rFightId = typeof msg.fightId === 'string' ? msg.fightId : undefined;
      // Swap cmB -> local Cat A (self) and cm -> remote Cat B (peer) so both players match 1:1!
      const rawCmA = Number(msg.cmB);
      const rawCmB = Number(msg.cm);
      const mappedCmA = Number.isFinite(rawCmA) && rawCmA > 0 ? rawCmA : Number.isFinite(rawCmB) && rawCmB > 0 ? rawCmB : undefined;
      const mappedCmB = Number.isFinite(rawCmB) && rawCmB > 0 ? rawCmB : undefined;
      const isRemoteRare = t === 'v_fish_big_bite' || (t === 'v_fish_bite' && Boolean(msg.isRare));
      startDualBite(
        isRemoteRare,
        true,
        msg.catchId as FishingCatchId | undefined,
        mappedCmA,
        mappedCmB,
        rb,
        rFightId,
      );
    } else if (t === 'v_fish_victory') {
      const cid = msg.catchId as FishingCatchId | undefined;
      if (!cid || !CATCH_META_MAP[cid]) return;
      const msgFightId = typeof msg.fightId === 'string' ? msg.fightId : '';
      if (activeFightId && msgFightId && msgFightId !== activeFightId) return;

      const meta = CATCH_META_MAP[cid];
      // Sender's cmA is our partner (Cat B), sender's cmB is us (Cat A)!
      const peerPartnerCm = Number(msg.cmB);
      const peerSelfCm = Number(msg.cmA);
      const myCm = Math.max(
        meta.minCm,
        Number.isFinite(peerPartnerCm) && peerPartnerCm > 0 ? Math.round(peerPartnerCm) : activeCmA,
      );
      const partnerCm = Math.max(
        meta.minCm,
        Number.isFinite(peerSelfCm) && peerSelfCm > 0 ? Math.round(peerSelfCm) : activeCmB,
      );
      const victoryIsRare = typeof msg.isRare === 'boolean' ? msg.isRare : activeCatchIsRare;

      if (demoPhase === 'big_bite' || demoPhase === 'radish_pull') {
        fightVictoryLockedFromRemote = true;
        activeCatchId = cid;
        activeCmA = myCm;
        activeCmB = partnerCm;
        activeCatchIsRare = victoryIsRare;
        enterSsrVictory(true);
      } else if (demoPhase === 'ssr_victory' && activeBiteInitiator === 'peer') {
        // Deterministic tie-breaker: bite initiator is authoritative so both players always see the exact same fish!
        fightVictoryLockedFromRemote = true;
        if (activeCatchId !== cid || activeCmA !== myCm || activeCmB !== partnerCm) {
          reconcileVictoryCatch(cid, myCm, partnerCm, victoryIsRare);
        }
        recordCurrentVictoryOnce(cid, myCm, currentRoundSeq);
      }
    } else if (t === 'v_fish_mode_req') {
      const reqMode = msg.mode;
      if (reqMode !== 'y_dual' && reqMode !== 'split_assist') return;
      if (fishingMode === reqMode) {
        desktopCfg?.sendRelay?.({ t: 'v_fish_mode_res', accepted: true, mode: reqMode });
        return;
      }
      if (pendingModeReqOut === reqMode) {
        // Simultaneous request for the same mode: accept immediately without deadlock!
        clearModeReqState();
        desktopCfg?.sendRelay?.({ t: 'v_fish_mode_res', accepted: true, mode: reqMode });
        setFishingMode(reqMode, false, true);
        showDesktopConsentNotice(`✅ 双方已切换为「${formatModeLabel(reqMode)}」`, 'ok', 2400);
        showBubble('A', `✅ 默契切换为「${formatModeLabel(reqMode)}」啦~`, 2600, 'victory');
        return;
      }
      pendingModeReqIn = reqMode;
      if (modeReqInTimer !== null) window.clearTimeout(modeReqInTimer);
      modeReqInTimer = window.setTimeout(() => {
        modeReqInTimer = null;
        if (!mounted) return;
        pendingModeReqIn = null;
        renderModeConsentBar();
      }, 15000);
      renderModeConsentBar();
    } else if (t === 'v_fish_mode_res') {
      const accepted = Boolean(msg.accepted);
      const resMode = msg.mode;
      const requestedMode = pendingModeReqOut;
      if (pendingModeReqOut !== null || modeReqOutTimer !== null) {
        clearModeReqState();
      }
      if (accepted && (resMode === 'y_dual' || resMode === 'split_assist')) {
        setFishingMode(resMode, false, true);
        showDesktopConsentNotice(`✅ 双方已切换为「${formatModeLabel(resMode)}」`, 'ok', 2400);
        showBubble('A', '✅ 对方同意切换啦~', 2800, 'victory');
      } else if (!accepted) {
        const declinedMode: CoopFishingMode | null =
          resMode === 'y_dual' || resMode === 'split_assist' ? resMode : requestedMode;
        const declineText = declinedMode
          ? `✕ 对方拒绝了切换为「${formatModeLabel(declinedMode)}」`
          : '✕ 对方拒绝了切换模式请求';
        showDesktopConsentNotice(declineText, 'warn', 3200);
        showBubble('B', '对方想继续当前模式哦~', 2800, 'cozy');
      }
    } else if (t === 'v_fish_mode_cancel') {
      if (pendingModeReqIn) {
        clearModeReqState();
        showDesktopConsentNotice('对方取消了切换模式请求', 'info', 2400);
        showBubble('B', '对方取消了切换模式请求~', 2000, 'cozy');
      }
    } else if (t === 'v_fish_mode') {
      if (msg.mode === 'y_dual' || msg.mode === 'split_assist') {
        clearModeReqState();
        setFishingMode(msg.mode, true, true);
      }
    } else if (t === 'v_fish_assist_mash') {
      triggerAssistMash('B', true);
    } else if (t === 'v_fish_judge') {
      remoteJudgeSyncReceived = true;
      if (typeof msg.barPos === 'number') judgeB.barPos = clamp(msg.barPos, 0, 1 - activeBarH);
      if (typeof msg.fishPos === 'number') judgeB.fishPos = clamp(msg.fishPos, 0.05, 0.95);
      if (typeof msg.progress === 'number') judgeB.progress = clamp(msg.progress, 0, 1);
      judgeB.onFish = Boolean(msg.onFish);
      judgeB.holding = Boolean(msg.holding);
      remoteHoldB = Boolean(msg.holding);
      remoteLendingToA = Boolean(msg.lending);
      if (typeof msg.lendDelta === 'number' && msg.lendDelta > 0 && !judgeA.passed && !judgeA.failed) {
        judgeA.progress = Math.min(0.99, judgeA.progress + clamp(msg.lendDelta, 0, 0.15));
      }
      if (msg.passed && !judgeB.passed) {
        judgeB.passed = true;
        judgeB.progress = 1;
        if (fishingMode === 'y_dual') {
          audio?.playPerfectSync();
          showBubble('B', '✅ 我这边 100% 过判定啦！等你稳住！', 2400, 'victory');
        }
      }
      if (msg.failed) {
        judgeB.failed = true;
      }
    } else if (t === 'v_fish_hold') {
      remoteHoldB = Boolean(msg.holding);
    } else if (t === 'v_fish_pull') {
      triggerCoopHeave(true);
    } else if (t === 'v_fish_theme') {
      const sid = msg.sceneId as FishingSceneId | undefined;
      if (sid === 'boat' || sid === 'lotus' || sid === 'ice') {
        applyScene(sid, true);
      }
    } else if (t === 'v_fish_reset') {
      clearAutoRecastTimer();
      enterSideBySide(false);
    }
  }

  function updateDesktopAppearance(
    hostApp: VisitCatAppearance | null,
    peerApp: VisitCatAppearance | null,
    hostCustomParts3D?: CustomCatParts2D | null,
    peerCustomParts3D?: CustomCatParts2D | null,
  ): void {
    if (!desktopCfg || !mounted) return;
    const nextHostBreed = hostApp?.skin?.id || desktopCfg.hostBreed;
    const nextPeerBreed = peerApp?.skin?.id || desktopCfg.peerBreed;
    desktopCfg = {
      ...desktopCfg,
      hostAppearance: hostApp,
      peerAppearance: peerApp,
      hostBreed: nextHostBreed,
      peerBreed: nextPeerBreed,
      ...(hostCustomParts3D !== undefined ? { hostCustomParts3D } : {}),
      ...(peerCustomParts3D !== undefined ? { peerCustomParts3D } : {}),
    };
    catABreed = nextHostBreed || catABreed;
    catBBreed = nextPeerBreed || catBBreed;
    applyCatBreeds();
  }

  function syncAudioSettings(): void {
    if (!audio || !desktopCfg) return;
    const muted = Boolean(desktopCfg.isSoundMuted?.());
    audio.setMuted(muted);
    if (desktopMuteBtnEl) desktopMuteBtnEl.textContent = muted ? '🔇' : '🔊';
  }

  function syncAquariumState(open: boolean): void {
    desktopAquariumOpen = Boolean(open);
    if (!desktopAquariumBtnEl) return;
    desktopAquariumBtnEl.classList.toggle('is-aquarium-on', desktopAquariumOpen);
    desktopAquariumBtnEl.setAttribute('aria-pressed', desktopAquariumOpen ? 'true' : 'false');
    desktopAquariumBtnEl.title = desktopAquariumOpen
      ? '收起桌面鱼缸（已开启）'
      : '显示 / 收起桌面鱼缸';
  }

  let lastLocalAssistMashMs = 0;
  function triggerLocalAssistMashDedup(): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastLocalAssistMashMs < 35) return;
    lastLocalAssistMashMs = now;
    triggerAssistMash('A');
  }

  function isGlobalKeyAVk(vk: number): boolean {
    return vk === 32 || vk === 65 || vk === 70;
  }

  function isGlobalKeyLendVk(vk: number): boolean {
    return vk === 69 || vk === 16 || vk === 160 || vk === 161;
  }

  function onGlobalKeyDown(vk: number, repeat: boolean): void {
    if (!mounted || !stageReady) return;
    if (document.hasFocus()) {
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (activeTag === 'SELECT' || activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
    }
    if (demoPhase !== 'big_bite' && demoPhase !== 'radish_pull') return;
    if (isGlobalKeyAVk(vk)) {
      audio?.unlock();
      if (demoPhase === 'big_bite') {
        transitionBigBiteToRadishPull();
      }
      if (fishingMode === 'split_assist' && splitActiveBiter === 'B') {
        if (!repeat) triggerLocalAssistMashDedup();
      } else {
        keyHoldA = true;
      }
    } else if (isGlobalKeyLendVk(vk)) {
      audio?.unlock();
      if (fishingMode === 'split_assist' && splitActiveBiter === 'B') {
        if (!repeat) triggerLocalAssistMashDedup();
      } else {
        keyLendA = true;
      }
    }
  }

  function onGlobalKeyUp(vk: number): void {
    if (!mounted) return;
    if (isGlobalKeyAVk(vk)) keyHoldA = false;
    if (isGlobalKeyLendVk(vk)) keyLendA = false;
  }

  function onTypingActivity(): void {
    if (!mounted || !stageReady) return;
    if (demoPhase === 'big_bite' || demoPhase === 'radish_pull') {
      triggerCoopHeave(false);
    }
  }

  return {
    mount,
    unmount,
    handleRemoteRelay,
    updateDesktopAppearance,
    onTypingActivity,
    onGlobalKeyDown,
    onGlobalKeyUp,
    syncAudioSettings,
    syncAquariumState,
  };
}
