import type { CoopFishingCatchId } from './fishingTypes';

export interface CoopFishDesignMeta {
  id: CoopFishingCatchId;
  nameZh: string;
  nameEn: string;
  shortZh: string;
  shortEn: string;
  emoji: string;
  rarity: 'uncommon' | 'epic' | 'legendary';
  aquariumRarity: 'rare' | 'epic' | 'legend' | 'mythic';
  rarityLabelZh: string;
  rarityLabelEn: string;
  accent: string;
  minCm: number;
  maxCm: number;
  unlockHintZh: string;
  unlockHintEn: string;
  bioZh: string;
  bioEn: string;
  pokeHintZh: string;
  pokeHintEn: string;
  splashColor: string;
  treatFlavor: 'chicken' | 'salmon' | 'lobster';
  treatYield: number;
  isBottomWalker?: boolean;
  isSurfaceFloater?: boolean;
}

export const COOP_FISH_DESIGN_META: Record<CoopFishingCatchId, CoopFishDesignMeta> = {
  yin_yang_koi: {
    id: 'yin_yang_koi',
    nameZh: '太极双生鲤',
    nameEn: 'Yin-Yang Twin Koi',
    shortZh: '太极双鲤',
    shortEn: 'Yin-Yang Koi',
    emoji: '☯️',
    rarity: 'uncommon',
    aquariumRarity: 'rare',
    rarityLabelZh: '双人稀有',
    rarityLabelEn: 'Co-op Rare',
    accent: '#fde68a',
    minCm: 26,
    maxCm: 42,
    unlockHintZh: '🔗 全模式可出 · Y型合线概率加成',
    unlockHintEn: 'All modes · boosted in Y-Rig Co-op',
    bioZh: '双人限定！一黑金一白粉两条小锦鲤如双丝带般并肩交织游动，就像默契搭档的小黑猫与伙伴！',
    bioEn: 'Co-op Exclusive! Obsidian-gold and pearl-sakura koi swimming forward together in a braided duet.',
    pokeHintZh: '双生鲤灵动甩尾交错翻跃，洒下一道金白水波！',
    pokeHintEn: 'The twin koi weave swiftly forward with shimmering golden ripples!',
    splashColor: '#fef08a',
    treatFlavor: 'salmon',
    treatYield: 2,
  },
  kissing_gourami: {
    id: 'kissing_gourami',
    nameZh: '贴贴接吻鱼',
    nameEn: 'Kissing Gourami Pair',
    shortZh: '接吻鱼',
    shortEn: 'Kissing Pair',
    emoji: '💘',
    rarity: 'uncommon',
    aquariumRarity: 'rare',
    rarityLabelZh: '双人稀有',
    rarityLabelEn: 'Co-op Rare',
    accent: '#f9a8d4',
    minCm: 18,
    maxCm: 30,
    unlockHintZh: '✨ Y型合拍共振高概率',
    unlockHintEn: 'High chance after Sync Resonance',
    bioZh: '双人限定！樱花粉与奶黄两条圆嘴小鱼，隔几秒就会「啵」地贴贴一下冒粉色爱心泡泡。',
    bioEn: 'Co-op Exclusive! Sakura-pink and butter-yellow gouramis trading little heart bubbles.',
    pokeHintZh: '两只小鱼害羞地「啵」了一下，飘起一串粉红爱心！',
    pokeHintEn: 'Both gouramis share a tiny kiss and pop pink hearts!',
    splashColor: '#fbcfe8',
    treatFlavor: 'salmon',
    treatYield: 2,
  },
  twin_jellyfish: {
    id: 'twin_jellyfish',
    nameZh: '星光双子水母',
    nameEn: 'Starlight Twin Jellies',
    shortZh: '双子水母',
    shortEn: 'Twin Jellies',
    emoji: '🪼',
    rarity: 'uncommon',
    aquariumRarity: 'rare',
    rarityLabelZh: '双人稀有',
    rarityLabelEn: 'Co-op Rare',
    accent: '#c4b5fd',
    minCm: 24,
    maxCm: 40,
    unlockHintZh: '🌙 全海域可出 · 晚海/冰海概率翻倍',
    unlockHintEn: 'All seas · 2x in Sunset & Aurora seas',
    bioZh: '双人限定！一大一小荧光蓝紫与樱粉水母牵着触须一鼓一收发光，洒满星光小点。',
    bioEn: 'Co-op Exclusive! Pastel lavender and sakura jellyfish holding tentacles dusted with starlight.',
    pokeHintZh: '两只水母齐刷刷亮起星光，牵手弹跳了一下！',
    pokeHintEn: 'Both jellyfish pulse with starlight while holding tentacles!',
    splashColor: '#ddd6fe',
    treatFlavor: 'salmon',
    treatYield: 2,
  },
  sunfish: {
    id: 'sunfish',
    nameZh: '呆萌大翻车鱼',
    nameEn: 'Derpy Giant Sunfish',
    shortZh: '大翻车鱼',
    shortEn: 'Giant Sunfish',
    emoji: '🫧',
    rarity: 'epic',
    aquariumRarity: 'epic',
    rarityLabelZh: '双人史诗',
    rarityLabelEn: 'Co-op Epic',
    accent: '#7dd3fc',
    minCm: 120,
    maxCm: 210,
    unlockHintZh: '💪 全模式可出 · 分开帮拉 ≥10 敲高概率',
    unlockHintEn: 'All modes · boosted with 10+ Split-Assist mashes',
    bioZh: '双人限定！比整只猫还宽的银蓝大圆饼，必须两只猫抱腰拔萝卜才拽得动（它甚至还没反应过来上钩了）。',
    bioEn: 'Co-op Exclusive! A giant blank-eyed Mola mola so heavy it takes two cats hugging waist to heave up.',
    pokeHintZh: '大翻车鱼呆呆眨了眨眼：我是谁？我在哪？',
    pokeHintEn: 'The giant sunfish blinks blankly: Who am I? Where am I?',
    splashColor: '#bae6fd',
    treatFlavor: 'salmon',
    treatYield: 3,
  },
  sushi_boat: {
    id: 'sushi_boat',
    nameZh: '双猫双拼寿司船',
    nameEn: 'Duo Cat Sushi Boat',
    shortZh: '双拼寿司船',
    shortEn: 'Sushi Boat',
    emoji: '🍱',
    rarity: 'epic',
    aquariumRarity: 'epic',
    rarityLabelZh: '双人彩蛋',
    rarityLabelEn: 'Co-op Feast',
    accent: '#fb923c',
    minCm: 32,
    maxCm: 48,
    unlockHintZh: '🎁 双人咬钩彩蛋（猫条×2）',
    unlockHintEn: 'Co-op feast surprise (2x treats)',
    bioZh: '双人限定搞笑美食！木头寿司船并排三文鱼、玉子烧、天妇罗和小黑×大橘猫耳饭团，两只猫直接流口水！',
    bioEn: 'Co-op Exclusive! Wooden sushi boat with salmon nigiri, tamago, tempura & black+tabby cat onigiri!',
    pokeHintZh: '船上的猫耳饭团香气扑鼻，两只猫口水直流！',
    pokeHintEn: 'The tiny cat-ear onigiri smell irresistible!',
    splashColor: '#fed7aa',
    treatFlavor: 'chicken',
    treatYield: 6,
    isSurfaceFloater: true,
  },
  twin_electric_eel: {
    id: 'twin_electric_eel',
    nameZh: '霓虹双频电鳗',
    nameEn: 'Neon Twin Electric Eels',
    shortZh: '双频电鳗',
    shortEn: 'Twin Eels',
    emoji: '⚡',
    rarity: 'epic',
    aquariumRarity: 'epic',
    rarityLabelZh: '双人史诗',
    rarityLabelEn: 'Co-op Epic',
    accent: '#38bdf8',
    minCm: 95,
    maxCm: 155,
    unlockHintZh: '⚡ 全模式可出 · Y型合拍 ≥3 秒高概率',
    unlockHintEn: 'All modes · boosted at Y-Rig Sync >= 3s',
    bioZh: '双人限定！青蓝与柠檬黄两条电鳗像缠在一起的 Y 型鱼线双螺旋游动，周身劈啪冒金蓝电花！',
    bioEn: 'Co-op Exclusive! Cyan and lemon-gold eels coiled in a double-helix crackling with friendly sparks.',
    pokeHintZh: '双频电鳗发出哔哩哔哩的荧光蓝金电弧！',
    pokeHintEn: 'Crackling cyan and golden sparks arc between both eels!',
    splashColor: '#7dd3fc',
    treatFlavor: 'lobster',
    treatYield: 3,
  },
  duplex_hermit_crab: {
    id: 'duplex_hermit_crab',
    nameZh: '双层叠叠寄居蟹',
    nameEn: 'Duplex Hermit Crab',
    shortZh: '叠叠寄居蟹',
    shortEn: 'Duplex Crab',
    emoji: '🐚',
    rarity: 'epic',
    aquariumRarity: 'epic',
    rarityLabelZh: '双人史诗',
    rarityLabelEn: 'Co-op Epic',
    accent: '#ff6b35',
    minCm: 28,
    maxCm: 46,
    unlockHintZh: '💖 全模式可出 · 分力救队友高概率',
    unlockHintEn: 'All modes · boosted via Lend-a-Paw rescue',
    bioZh: '双人限定致敬叠叠乐！珊瑚橘大寄居蟹背着双层贝壳小洋房，二楼阳台上还有只小蟹挥钳打招呼！',
    bioEn: 'Co-op Exclusive! Mama hermit crab carrying a two-story conch cottage with baby crab waving upstairs!',
    pokeHintZh: '二楼阳台的小寄居蟹探出身子开心地挥舞小钳子！',
    pokeHintEn: 'The tiny baby crab waves excitedly from the upstairs balcony!',
    splashColor: '#ffedd5',
    treatFlavor: 'lobster',
    treatYield: 3,
    isBottomWalker: true,
  },
  starlight_whale: {
    id: 'starlight_whale',
    nameZh: '星海小蓝鲸',
    nameEn: 'Starlight Baby Whale',
    shortZh: '星海蓝鲸',
    shortEn: 'Star Whale',
    emoji: '🐋',
    rarity: 'legendary',
    aquariumRarity: 'mythic',
    rarityLabelZh: '双人传说',
    rarityLabelEn: 'Co-op Legend',
    accent: '#818cf8',
    minCm: 240,
    maxCm: 380,
    unlockHintZh: '🔥 全模式可出 · 分开帮拉 ≥15 敲高概率',
    unlockHintEn: 'All modes · boosted at Split-Assist 15+ mashes',
    bioZh: '双人传说巨物！星云紫蓝圆润小蓝鲸背脊点缀金色星座连线，喷水孔还会喷出彩虹星光雾！',
    bioEn: 'Co-op Legend! Nebula-blue baby whale painted with golden constellations and rainbow mist spray.',
    pokeHintZh: '小蓝鲸欢快喷出一朵彩虹星光水花，发出空灵鲸鸣！',
    pokeHintEn: 'The starlight whale puffs a shimmering rainbow mist!',
    splashColor: '#c7d2fe',
    treatFlavor: 'lobster',
    treatYield: 5,
  },
  twin_seadragon: {
    id: 'twin_seadragon',
    nameZh: '勾尾双生海龙',
    nameEn: 'Heart-Tail Seadragons',
    shortZh: '双生海龙',
    shortEn: 'Seadragons',
    emoji: '🐉',
    rarity: 'legendary',
    aquariumRarity: 'mythic',
    rarityLabelZh: '双人传说',
    rarityLabelEn: 'Co-op Legend',
    accent: '#5eead4',
    minCm: 55,
    maxCm: 92,
    unlockHintZh: '✨ 全模式可出 · Y型合拍 ≥70% 高概率',
    unlockHintEn: 'All modes · boosted at Y-Rig Sync >= 70%',
    bioZh: '双人传说浪漫！帝王金与青瓷绿两只华丽叶海龙尾尖相勾组成完美爱心，飘逸叶片鳍仙气满满。',
    bioEn: 'Co-op Legend! Imperial-gold and celadon-jade leafy seadragons linking tails into a heart.',
    pokeHintZh: '双生海龙舒展金青叶片鳍，勾尾亮起一道爱心金芒！',
    pokeHintEn: 'Both seadragons flutter their leafy fins in a golden heart glow!',
    splashColor: '#99f6e4',
    treatFlavor: 'lobster',
    treatYield: 5,
  },
  twin_bond_crown: {
    id: 'twin_bond_crown',
    nameZh: '羁绊双子王冠',
    nameEn: 'Twin-Cat Bond Crown',
    shortZh: '羁绊王冠',
    shortEn: 'Bond Crown',
    emoji: '👑',
    rarity: 'legendary',
    aquariumRarity: 'mythic',
    rarityLabelZh: '终极羁绊',
    rarityLabelEn: 'Co-op Mythic',
    accent: '#fde047',
    minCm: 20,
    maxCm: 32,
    unlockHintZh: '👑 全模式终极神话（救援/高默契/帮拉加成）',
    unlockHintEn: 'Ultimate Co-op Mythic (Rescue / Sync / Assist boost)',
    bioZh: '双人终极珍宝！虹彩珍珠巨贝托起嵌着「黑曜石猫耳 × 暖琥珀猫耳」的黄金王冠，铭刻双猫合捕纪念！',
    bioEn: 'Ultimate Co-op Treasure! Iridescent giant clamshell cradling a golden obsidian-and-amber twin-cat crown.',
    pokeHintZh: '双子王冠上的黑曜石与琥珀猫耳宝石同时闪耀星芒！',
    pokeHintEn: 'Both obsidian and amber cat-ear gems sparkle in unison!',
    splashColor: '#fef08a',
    treatFlavor: 'lobster',
    treatYield: 6,
  },
};

type CoopFishSpriteUrlProvider = (id: CoopFishingCatchId) => string;

let spriteUrlProvider: CoopFishSpriteUrlProvider | null = null;

/**
 * Registers the 2D/3D procedural sprite URL renderer (called automatically when
 * `coopFishProcedural.ts` loads in aquarium / fishing windows) so `aquariumTypes.ts`
 * stays 100% Three.js-free for the lightweight main startup bundle.
 */
export function registerCoopFishSpriteUrlProvider(provider: CoopFishSpriteUrlProvider): void {
  spriteUrlProvider = provider;
}

export function resolveCoopFishSpriteDataUrl(id: CoopFishingCatchId): string {
  return spriteUrlProvider ? spriteUrlProvider(id) : '';
}
