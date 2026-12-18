// Lightweight metadata index for lazy score-pack loading in KuroCat (26 curated pieces).
// Zero static imports of heavy PackedStep[] score arrays!

export type PianoScoreCategory = 'classical' | 'jay' | 'beyond' | 'cpop' | 'douyin' | 'anime' | 'virtuoso';

export type PianoScorePackKey =
  | 'classical'
  | 'lyrical'
  | 'virtuosoMaster'
  | 'lively'
  | 'featured'
  | 'time-machine';

export interface BuiltinPieceMetaRecord {
  title: string;
  composer: string;
  tempoBpm: number;
  timeSig: '3/4' | '4/4' | '3/8';
  keySignature: string;
  category: PianoScoreCategory;
  pack: PianoScorePackKey;
  vocalStem?: string;
  vocalGain?: number;
}

export const BUILTIN_PIECE_META = {
  "fur-elise": {
    "title": "致爱丽丝",
    "composer": "贝多芬 · WoO 59 完整全曲",
    "tempoBpm": 112,
    "timeSig": "3/8",
    "keySignature": "A Minor",
    "category": "classical",
    "pack": "classical"
  },
  "canon-d": {
    "title": "D大调卡农",
    "composer": "帕赫贝尔 · 四声部完整全曲",
    "tempoBpm": 64,
    "timeSig": "4/4",
    "keySignature": "D Major",
    "category": "classical",
    "pack": "classical"
  },
  "minuet-g": {
    "title": "G大调小步舞曲",
    "composer": "巴赫 · BWV Anh.114 原调全曲",
    "tempoBpm": 124,
    "timeSig": "3/4",
    "keySignature": "G Major",
    "category": "classical",
    "pack": "classical"
  },
  "moonlight": {
    "title": "月光奏鸣曲",
    "composer": "贝多芬 · 升C小调第一乐章全曲",
    "tempoBpm": 65,
    "timeSig": "4/4",
    "keySignature": "C# Minor",
    "category": "classical",
    "pack": "classical"
  },
  "bumblebee": {
    "title": "野蜂飞舞",
    "composer": "里姆斯基-科萨科夫 · 完整炫技全曲",
    "tempoBpm": 150,
    "timeSig": "4/4",
    "keySignature": "A Minor",
    "category": "classical",
    "pack": "classical"
  },
  "clair-de-lune": {
    "title": "月光 (Clair de Lune)",
    "composer": "德彪西 · 《贝加莫组曲》L.75 第三乐章原调全曲",
    "tempoBpm": 60,
    "timeSig": "3/8",
    "keySignature": "Db Major",
    "category": "classical",
    "pack": "lyrical"
  },
  "gymnopedie-1": {
    "title": "裸体歌舞 No.1 (Gymnopédie No.1)",
    "composer": "萨蒂 · Erik Satie 极简治愈钢琴原曲",
    "tempoBpm": 72,
    "timeSig": "3/4",
    "keySignature": "D Major",
    "category": "classical",
    "pack": "lyrical"
  },
  "chopin-nocturne-op9-2": {
    "title": "降E大调夜曲 (Nocturne Op.9 No.2)",
    "composer": "肖邦 · Op.9 No.2 浪漫夜曲全曲",
    "tempoBpm": 108,
    "timeSig": "3/8",
    "keySignature": "Eb Major",
    "category": "classical",
    "pack": "lyrical"
  },
  "liebestraum-3": {
    "title": "爱之梦 No.3 (Liebestraum No.3)",
    "composer": "李斯特 · S.541 降A大调第三号全曲",
    "tempoBpm": 105,
    "timeSig": "3/4",
    "keySignature": "Ab Major",
    "category": "classical",
    "pack": "lyrical"
  },
  "bach-prelude-c": {
    "title": "C大调前奏曲 (Prelude in C Major)",
    "composer": "巴赫 · 《平均律钢琴曲集》BWV 846 原调全曲",
    "tempoBpm": 60,
    "timeSig": "4/4",
    "keySignature": "C Major",
    "category": "classical",
    "pack": "lyrical"
  },
  "chopin-waltz-aminor": {
    "title": "a小调圆舞曲 (Waltz in A Minor)",
    "composer": "肖邦 · B.150 遗作圆舞曲原调全曲",
    "tempoBpm": 96,
    "timeSig": "3/4",
    "keySignature": "A Minor",
    "category": "classical",
    "pack": "lyrical"
  },
  "hungarian-rhapsody-2": {
    "title": "匈牙利狂想曲第 2 号 (Hungarian Rhapsody No.2)",
    "composer": "李斯特 · S.244 猫的协奏曲经典炫技独奏",
    "tempoBpm": 120,
    "timeSig": "4/4",
    "keySignature": "C# Minor",
    "category": "classical",
    "pack": "virtuosoMaster"
  },
  "turkish-march": {
    "title": "土耳其进行曲 (Turkish March)",
    "composer": "莫扎特 · K.331 第三乐章 Rondo Alla Turca 全曲",
    "tempoBpm": 120,
    "timeSig": "4/4",
    "keySignature": "A Minor",
    "category": "classical",
    "pack": "virtuosoMaster"
  },
  "la-campanella": {
    "title": "钟 (La Campanella)",
    "composer": "李斯特 · S.141 No.3 帕格尼尼大练习曲全曲",
    "tempoBpm": 96,
    "timeSig": "3/8",
    "keySignature": "G# Minor",
    "category": "classical",
    "pack": "virtuosoMaster"
  },
  "moonlight-3rd": {
    "title": "月光奏鸣曲 第三乐章 (Moonlight 3rd Mvt)",
    "composer": "贝多芬 · Op.27 No.2 Presto Agitato 激昂终章",
    "tempoBpm": 153,
    "timeSig": "4/4",
    "keySignature": "C# Minor",
    "category": "classical",
    "pack": "virtuosoMaster"
  },
  "fantaisie-impromptu": {
    "title": "幻想即兴曲 (Fantaisie-Impromptu)",
    "composer": "肖邦 · Op.66 升C小调完整独奏版",
    "tempoBpm": 94,
    "timeSig": "4/4",
    "keySignature": "C# Minor",
    "category": "classical",
    "pack": "virtuosoMaster"
  },
  "mountain-king": {
    "title": "在山魔王的宫殿里 (In the Hall of the Mountain King)",
    "composer": "格里格 · 《培尔·金特》Op.46 渐速钢琴独奏版",
    "tempoBpm": 113,
    "timeSig": "4/4",
    "keySignature": "B Minor",
    "category": "classical",
    "pack": "lively"
  },
  "the-entertainer": {
    "title": "演艺人 (The Entertainer)",
    "composer": "乔普林 · Scott Joplin 经典拉格泰姆钢琴原曲",
    "tempoBpm": 72,
    "timeSig": "4/4",
    "keySignature": "C Major",
    "category": "classical",
    "pack": "lively"
  },
  "sugar-plum-fairy": {
    "title": "糖梅仙子之舞 (Dance of the Sugar Plum Fairy)",
    "composer": "柴可夫斯基 · 《胡桃夹子》Op.71a 奇幻钢琴独奏版",
    "tempoBpm": 55,
    "timeSig": "4/4",
    "keySignature": "E Minor",
    "category": "classical",
    "pack": "lively"
  },
  "hungarian-dance-5": {
    "title": "匈牙利舞曲第 5 号 (Hungarian Dance No.5)",
    "composer": "勃拉姆斯 · WoO 1 经典钢琴独奏全曲",
    "tempoBpm": 94,
    "timeSig": "4/4",
    "keySignature": "G Minor",
    "category": "classical",
    "pack": "lively"
  },
  "minute-waltz": {
    "title": "小狗圆舞曲 (Minute Waltz)",
    "composer": "肖邦 · Op.64 No.1 降D大调圆舞曲全曲",
    "tempoBpm": 196,
    "timeSig": "3/4",
    "keySignature": "Db Major",
    "category": "classical",
    "pack": "lively"
  },
  "river-flows": {
    "title": "River Flows in You",
    "composer": "Yiruma (李闰珉) · 《First Love》原调钢琴独奏",
    "tempoBpm": 72,
    "timeSig": "4/4",
    "keySignature": "A Major",
    "category": "anime",
    "pack": "featured"
  },
  "merry-christmas": {
    "title": "Merry Christmas Mr. Lawrence",
    "composer": "坂本龙一 · 《圣诞快乐，劳伦斯先生》原调钢琴独奏",
    "tempoBpm": 105,
    "timeSig": "4/4",
    "keySignature": "Bb Minor",
    "category": "anime",
    "pack": "featured"
  },
  "night-piano-5": {
    "title": "夜的钢琴曲 5",
    "composer": "石进 · 《夜的钢琴曲》原调治愈钢琴独奏",
    "tempoBpm": 96,
    "timeSig": "4/4",
    "keySignature": "C Minor",
    "category": "anime",
    "pack": "featured"
  },
  "juebieshu": {
    "title": "诀别书",
    "composer": "邓垚 · F大调完整演奏版",
    "tempoBpm": 96,
    "timeSig": "4/4",
    "keySignature": "F Major",
    "category": "cpop",
    "pack": "featured"
  },
  "time-machine": {
    "title": "Time Machine",
    "composer": "mj apanay (ft. Aren Park) · 治愈华尔兹钢琴独奏版",
    "tempoBpm": 118,
    "timeSig": "3/4",
    "keySignature": "Db Major",
    "category": "anime",
    "pack": "time-machine"
  }
} as const satisfies Record<string, BuiltinPieceMetaRecord>;

export type BuiltinPieceMetaId = keyof typeof BUILTIN_PIECE_META;
