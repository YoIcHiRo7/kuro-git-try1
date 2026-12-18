import { BUILTIN_PIECE_META, type BuiltinPieceMetaId } from './pianoPieceMeta';

export type PianoLocale =
  | 'zh-CN'
  | 'zh-TW'
  | 'en-US'
  | 'ja-JP'
  | 'ko-KR'
  | 'es-ES'
  | 'pt-BR'
  | 'ru-RU'
  | 'de-DE'
  | 'ar-EG';

export const PIANO_LOCALES: readonly PianoLocale[] = [
  'zh-CN',
  'zh-TW',
  'en-US',
  'ja-JP',
  'ko-KR',
  'es-ES',
  'pt-BR',
  'ru-RU',
  'de-DE',
  'ar-EG',
];

let runtimePianoLocale: PianoLocale | null = null;

function isSimplifiedChinese(normalized: string): boolean {
  const parts = normalized.split('-');
  return !parts.some((p) => p === 'hant' || p === 'tw' || p === 'hk' || p === 'mo');
}

export function resolvePianoLocale(raw?: string | null): PianoLocale {
  const source =
    raw ||
    runtimePianoLocale ||
    (typeof document !== 'undefined' ? document.documentElement?.lang : '') ||
    (typeof navigator !== 'undefined' ? navigator.languages?.[0] || navigator.language : '') ||
    'en-US';
  const clean = source.trim().split('.')[0].split('@')[0];
  if (!clean) return 'en-US';
  const normalized = clean.replace(/_/g, '-').toLowerCase();
  const primary = normalized.split('-')[0];
  if (primary === 'zh') {
    return isSimplifiedChinese(normalized) ? 'zh-CN' : 'zh-TW';
  }
  if (primary === 'ja') return 'ja-JP';
  if (primary === 'ko') return 'ko-KR';
  if (primary === 'es') return 'es-ES';
  if (primary === 'pt') return 'pt-BR';
  if (primary === 'ru') return 'ru-RU';
  if (primary === 'de') return 'de-DE';
  if (primary === 'ar') return 'ar-EG';
  return 'en-US';
}

export function setPianoRuntimeLocale(raw?: string | null): PianoLocale {
  const resolved = resolvePianoLocale(raw);
  runtimePianoLocale = resolved;
  return resolved;
}

export function pianoLocaleDirection(raw?: string | null): 'rtl' | 'ltr' {
  return resolvePianoLocale(raw) === 'ar-EG' ? 'rtl' : 'ltr';
}

export interface LocalizedPieceText {
  title: string;
  composer: string;
}

export const BUILTIN_PIECE_L10N: Record<BuiltinPieceMetaId, Record<PianoLocale, LocalizedPieceText>> = {
  'fur-elise': {
    'zh-CN': { title: '致爱丽丝', composer: '贝多芬 · WoO 59 完整全曲' },
    'zh-TW': { title: '給愛麗絲', composer: '貝多芬 · WoO 59 完整全曲' },
    'en-US': { title: 'Für Elise', composer: 'Beethoven · WoO 59 Full Piece' },
    'ja-JP': { title: 'エリーゼのために', composer: 'ベートーヴェン · WoO 59 全曲' },
    'ko-KR': { title: '엘리제를 위하여', composer: '베토벤 · WoO 59 전곡' },
    'es-ES': { title: 'Para Elisa', composer: 'Beethoven · WoO 59 Obra completa' },
    'pt-BR': { title: 'Für Elise', composer: 'Beethoven · WoO 59 Obra completa' },
    'ru-RU': { title: 'К Элизе', composer: 'Бетховен · WoO 59 Полная версия' },
    'de-DE': { title: 'Für Elise', composer: 'Beethoven · WoO 59 Vollständig' },
    'ar-EG': { title: 'من أجل إليز', composer: 'بيتهوفن · WoO 59 كاملة' },
  },
  'canon-d': {
    'zh-CN': { title: 'D大调卡农', composer: '帕赫贝尔 · 四声部完整全曲' },
    'zh-TW': { title: 'D大調卡農', composer: '帕海貝爾 · 四聲部完整全曲' },
    'en-US': { title: 'Canon in D', composer: 'Pachelbel · 4-Voice Full Piece' },
    'ja-JP': { title: 'カノン ニ長調', composer: 'パッヘルベル · 4声部全曲' },
    'ko-KR': { title: '캐논 변주곡 (D장조)', composer: '파헬벨 · 4성부 전곡' },
    'es-ES': { title: 'Canon en Re mayor', composer: 'Pachelbel · Obra completa a 4 voces' },
    'pt-BR': { title: 'Cânone em Ré Maior', composer: 'Pachelbel · Obra completa a 4 vozes' },
    'ru-RU': { title: 'Канон ре мажор', composer: 'Пахельбель · 4-голосная полная версия' },
    'de-DE': { title: 'Kanon in D-Dur', composer: 'Pachelbel · 4-stimmig vollständig' },
    'ar-EG': { title: 'كانون في سلم ري الكبير', composer: 'باخيلبل · كاملة بأربعة أصوات' },
  },
  'minuet-g': {
    'zh-CN': { title: 'G大调小步舞曲', composer: '巴赫 · BWV Anh.114 原调全曲' },
    'zh-TW': { title: 'G大調小步舞曲', composer: '巴哈 · BWV Anh.114 原調全曲' },
    'en-US': { title: 'Minuet in G', composer: 'Bach · BWV Anh.114 Original Key' },
    'ja-JP': { title: 'メヌエット ト長調', composer: 'バッハ · BWV Anh.114 原調全曲' },
    'ko-KR': { title: '미뉴에트 G장조', composer: '바흐 · BWV Anh.114 원곡 전곡' },
    'es-ES': { title: 'Minueto en Sol mayor', composer: 'Bach · BWV Anh.114 Tonalidad original' },
    'pt-BR': { title: 'Minueto em Sol Maior', composer: 'Bach · BWV Anh.114 Tom original' },
    'ru-RU': { title: 'Менуэт соль мажор', composer: 'Бах · BWV Anh.114 В оригинальной тональности' },
    'de-DE': { title: 'Menuett in G-Dur', composer: 'Bach · BWV Anh.114 Originaltonart' },
    'ar-EG': { title: 'مينويت في سلم صول الكبير', composer: 'باخ · BWV Anh.114 كاملة' },
  },
  'moonlight': {
    'zh-CN': { title: '月光奏鸣曲', composer: '贝多芬 · 升C小调第一乐章全曲' },
    'zh-TW': { title: '月光奏鳴曲', composer: '貝多芬 · 升C小調第一樂章全曲' },
    'en-US': { title: 'Moonlight Sonata (1st Mvt)', composer: 'Beethoven · C# Minor Op.27 No.2' },
    'ja-JP': { title: '月光ソナタ 第1楽章', composer: 'ベートーヴェン · 嬰ハ短調 Op.27-2 全曲' },
    'ko-KR': { title: '월광 소나타 1악장', composer: '베토벤 · 올림C단조 Op.27-2 전곡' },
    'es-ES': { title: 'Sonata Claro de Luna (1.er mov.)', composer: 'Beethoven · Do# menor Op.27 n.º 2' },
    'pt-BR': { title: 'Sonata ao Luar (1º mov.)', composer: 'Beethoven · Dó# menor Op.27 nº 2' },
    'ru-RU': { title: 'Лунная соната (1-я часть)', composer: 'Бетховен · До-диез минор Op.27 №2' },
    'de-DE': { title: 'Mondscheinsonate (1. Satz)', composer: 'Beethoven · cis-Moll Op.27 Nr.2' },
    'ar-EG': { title: 'سوناتا ضوء القمر (الحركة الأولى)', composer: 'بيتهوفن · Op.27 No.2 كاملة' },
  },
  'bumblebee': {
    'zh-CN': { title: '野蜂飞舞', composer: '里姆斯基-科萨科夫 · 完整炫技全曲' },
    'zh-TW': { title: '大黃蜂的飛行', composer: '林姆斯基-高沙可夫 · 完整炫技全曲' },
    'en-US': { title: 'Flight of the Bumblebee', composer: 'Rimsky-Korsakov · Full Virtuoso Solo' },
    'ja-JP': { title: '熊蜂の飛行', composer: 'リムスキー＝コルサコフ · 超絶技巧全曲' },
    'ko-KR': { title: '왕벌의 비행', composer: '림스키코르사코프 · 초절기교 전곡' },
    'es-ES': { title: 'El vuelo del moscardón', composer: 'Rimski-Kórsakov · Solo virtuoso completo' },
    'pt-BR': { title: 'O Voo do Besouro', composer: 'Rimsky-Korsakov · Solo virtuoso completo' },
    'ru-RU': { title: 'Полёт шмеля', composer: 'Римский-Корсаков · Полное виртуозное соло' },
    'de-DE': { title: 'Hummelflug', composer: 'Rimski-Korsakow · Virtuoses Solo vollständig' },
    'ar-EG': { title: 'طيران النحلة الطنانة', composer: 'ريمسكي كورساكوف · عزف استعراضي كامل' },
  },
  'clair-de-lune': {
    'zh-CN': { title: '月光 (Clair de Lune)', composer: '德彪西 · 《贝加莫组曲》L.75 第三乐章原调全曲' },
    'zh-TW': { title: '月光 (Clair de Lune)', composer: '德布西 · 《貝加馬斯克組曲》L.75 第三樂章全曲' },
    'en-US': { title: 'Clair de Lune', composer: 'Debussy · Suite bergamasque L.75 No.3' },
    'ja-JP': { title: '月の光 (Clair de Lune)', composer: 'ドビュッシー · ベルガマスク組曲 L.75 第3曲' },
    'ko-KR': { title: '달빛 (Clair de Lune)', composer: '드뷔시 · 베르가마스크 모음곡 L.75 제3곡' },
    'es-ES': { title: 'Clair de Lune', composer: 'Debussy · Suite bergamasque L.75 n.º 3' },
    'pt-BR': { title: 'Clair de Lune', composer: 'Debussy · Suíte Bergamasque L.75 nº 3' },
    'ru-RU': { title: 'Лунный свет (Clair de Lune)', composer: 'Дебюсси · Бергамасская сюита L.75 №3' },
    'de-DE': { title: 'Clair de Lune', composer: 'Debussy · Suite bergamasque L.75 Nr.3' },
    'ar-EG': { title: 'ضوء القمر (Clair de Lune)', composer: 'ديبوسي · متتالية بيرغاماسك L.75 رقم 3' },
  },
  'gymnopedie-1': {
    'zh-CN': { title: '裸体歌舞 No.1 (Gymnopédie No.1)', composer: '萨蒂 · Erik Satie 极简治愈钢琴原曲' },
    'zh-TW': { title: '吉諾佩第第 1 號 (Gymnopédie No.1)', composer: '薩提 · Erik Satie 極簡治癒鋼琴原曲' },
    'en-US': { title: 'Gymnopédie No.1', composer: 'Erik Satie · Minimalist Healing Piano' },
    'ja-JP': { title: 'ジムノペディ第1番', composer: 'エリック・サティ · 癒やしのミニマル原曲' },
    'ko-KR': { title: '짐노페디 1번', composer: '에릭 사티 · 미니멀 힐링 피아노 원곡' },
    'es-ES': { title: 'Gymnopédie n.º 1', composer: 'Erik Satie · Piano minimalista relajante' },
    'pt-BR': { title: 'Gymnopédie nº 1', composer: 'Erik Satie · Piano minimalista relaxante' },
    'ru-RU': { title: 'Гимнопедия №1', composer: 'Эрик Сати · Минималистичное фортепианное соло' },
    'de-DE': { title: 'Gymnopédie Nr. 1', composer: 'Erik Satie · Minimalistisches Klavieroriginal' },
    'ar-EG': { title: 'جيمنوبيدي رقم 1', composer: 'إريك ساتي · مقطوعة بيانو هادئة' },
  },
  'chopin-nocturne-op9-2': {
    'zh-CN': { title: '降E大调夜曲 (Nocturne Op.9 No.2)', composer: '肖邦 · Op.9 No.2 浪漫夜曲全曲' },
    'zh-TW': { title: '降E大調夜曲 (Nocturne Op.9 No.2)', composer: '蕭邦 · Op.9 No.2 浪漫夜曲全曲' },
    'en-US': { title: 'Nocturne Op.9 No.2', composer: 'Chopin · E-flat Major Romantic Nocturne' },
    'ja-JP': { title: 'ノクターン第2番 Op.9-2', composer: 'ショパン · 変ホ長調 ロマンティック夜想曲' },
    'ko-KR': { title: '녹턴 Op.9 No.2', composer: '쇼팽 · 내림E장조 낭만 야상곡 전곡' },
    'es-ES': { title: 'Nocturno Op.9 n.º 2', composer: 'Chopin · Mi bemol mayor, nocturno romántico' },
    'pt-BR': { title: 'Noturno Op.9 nº 2', composer: 'Chopin · Mi bemol maior, noturno romântico' },
    'ru-RU': { title: 'Ноктюрн Op.9 №2', composer: 'Шопен · Ми-бемоль мажор, романтический ноктюрн' },
    'de-DE': { title: 'Nocturne Op.9 Nr.2', composer: 'Chopin · Es-Dur Romantisches Nocturne' },
    'ar-EG': { title: 'نوكتورن Op.9 No.2', composer: 'شوبان · مقطوعة ليلية رومانسية كاملة' },
  },
  'liebestraum-3': {
    'zh-CN': { title: '爱之梦 No.3 (Liebestraum No.3)', composer: '李斯特 · S.541 降A大调第三号全曲' },
    'zh-TW': { title: '愛之夢第 3 號 (Liebestraum No.3)', composer: '李斯特 · S.541 降A大調第三號全曲' },
    'en-US': { title: 'Liebestraum No.3', composer: 'Liszt · S.541 in A-flat Major Full Piece' },
    'ja-JP': { title: '愛の夢 第3番 (Liebestraum No.3)', composer: 'リスト · S.541 変イ長調 全曲' },
    'ko-KR': { title: '사랑의 꿈 3번 (Liebestraum No.3)', composer: '리스트 · S.541 내림A장조 전곡' },
    'es-ES': { title: 'Sueño de amor n.º 3 (Liebestraum)', composer: 'Liszt · S.541 en La bemol mayor' },
    'pt-BR': { title: 'Sonho de Amor nº 3 (Liebestraum)', composer: 'Liszt · S.541 em Lá bemol maior' },
    'ru-RU': { title: 'Грёзы любви №3 (Liebestraum)', composer: 'Лист · S.541 Ля-бемоль мажор, полная версия' },
    'de-DE': { title: 'Liebestraum Nr. 3', composer: 'Liszt · S.541 in As-Dur Vollständig' },
    'ar-EG': { title: 'حلم الحب رقم 3 (Liebestraum)', composer: 'ليست · S.541 كاملة' },
  },
  'bach-prelude-c': {
    'zh-CN': { title: 'C大调前奏曲 (Prelude in C Major)', composer: '巴赫 · 《平均律钢琴曲集》BWV 846 原调全曲' },
    'zh-TW': { title: 'C大調前奏曲 (Prelude in C Major)', composer: '巴哈 · 《平均律鋼琴曲集》BWV 846 原調全曲' },
    'en-US': { title: 'Prelude in C Major', composer: 'Bach · The Well-Tempered Clavier BWV 846' },
    'ja-JP': { title: '前奏曲 ハ長調 (BWV 846)', composer: 'バッハ · 平均律クラヴィーア曲集 第1巻' },
    'ko-KR': { title: '평균율 전주곡 C장조', composer: '바흐 · 평균율 클라비어곡집 BWV 846 전곡' },
    'es-ES': { title: 'Preludio en Do mayor', composer: 'Bach · El clave bien temperado BWV 846' },
    'pt-BR': { title: 'Prelúdio em Dó Maior', composer: 'Bach · O Cravo Bem Temperado BWV 846' },
    'ru-RU': { title: 'Прелюдия до мажор', composer: 'Бах · Хорошо темперированный клавир BWV 846' },
    'de-DE': { title: 'Präludium in C-Dur', composer: 'Bach · Das Wohltemperierte Klavier BWV 846' },
    'ar-EG': { title: 'مقدمة في سلم دو الكبير', composer: 'باخ · BWV 846 كاملة' },
  },
  'chopin-waltz-aminor': {
    'zh-CN': { title: 'a小调圆舞曲 (Waltz in A Minor)', composer: '肖邦 · B.150 遗作圆舞曲原调全曲' },
    'zh-TW': { title: 'a小調圓舞曲 (Waltz in A Minor)', composer: '蕭邦 · B.150 遺作圓舞曲原調全曲' },
    'en-US': { title: 'Waltz in A Minor', composer: 'Chopin · B.150 Posthumous Original Key' },
    'ja-JP': { title: 'ワルツ イ短調 (遺作)', composer: 'ショパン · B.150 原調全曲' },
    'ko-KR': { title: '왈츠 A단조 (유작)', composer: '쇼팽 · B.150 원곡 전곡' },
    'es-ES': { title: 'Vals en La menor', composer: 'Chopin · B.150 Obra póstuma completa' },
    'pt-BR': { title: 'Valsa em Lá Menor', composer: 'Chopin · B.150 Obra póstuma completa' },
    'ru-RU': { title: 'Вальс ля минор', composer: 'Шопен · B.150 Посмертный вальс, полная версия' },
    'de-DE': { title: 'Walzer in a-Moll', composer: 'Chopin · B.150 Posthum Vollständig' },
    'ar-EG': { title: 'فالس في سلم لا الصغير', composer: 'شوبان · B.150 كاملة' },
  },
  'hungarian-rhapsody-2': {
    'zh-CN': { title: '匈牙利狂想曲第 2 号 (Hungarian Rhapsody No.2)', composer: '李斯特 · S.244 猫的协奏曲经典炫技独奏' },
    'zh-TW': { title: '匈牙利狂想曲第 2 號 (Hungarian Rhapsody No.2)', composer: '李斯特 · S.244 貓的協奏曲經典炫技獨奏' },
    'en-US': { title: 'Hungarian Rhapsody No.2', composer: 'Liszt · S.244 The Cat Concerto Virtuoso Solo' },
    'ja-JP': { title: 'ハンガリー狂詩曲 第2番', composer: 'リスト · S.244 「ピアノ・コンサート」超絶技巧' },
    'ko-KR': { title: '헝가리 광시곡 2번', composer: '리스트 · S.244 고양이 협주곡 초절기교 독주' },
    'es-ES': { title: 'Rapsodia húngara n.º 2', composer: 'Liszt · S.244 Solo virtuoso de El concierto del gato' },
    'pt-BR': { title: 'Rapsódia Húngara nº 2', composer: 'Liszt · S.244 Solo virtuoso de O Concerto do Gato' },
    'ru-RU': { title: 'Венгерская рапсодия №2', composer: 'Лист · S.244 Виртуозное соло «Кошачий концерт»' },
    'de-DE': { title: 'Ungarische Rhapsodie Nr. 2', composer: 'Liszt · S.244 Das Katzenkonzert Virtuoses Solo' },
    'ar-EG': { title: 'رابسودي مجري رقم 2', composer: 'ليست · S.244 عزف استعراضي شهير' },
  },
  'turkish-march': {
    'zh-CN': { title: '土耳其进行曲 (Turkish March)', composer: '莫扎特 · K.331 第三乐章 Rondo Alla Turca 全曲' },
    'zh-TW': { title: '土耳其進行曲 (Turkish March)', composer: '莫札特 · K.331 第三樂章 Rondo Alla Turca 全曲' },
    'en-US': { title: 'Turkish March (Rondo Alla Turca)', composer: 'Mozart · Sonata K.331 3rd Mvt Full Piece' },
    'ja-JP': { title: 'トルコ行進曲', composer: 'モーツァルト · K.331 第3楽章 全曲' },
    'ko-KR': { title: '터키 행진곡', composer: '모차르트 · K.331 3악장 Rondo Alla Turca 전곡' },
    'es-ES': { title: 'Marcha turca (Rondo Alla Turca)', composer: 'Mozart · Sonata K.331 3.er mov. completo' },
    'pt-BR': { title: 'Marcha Turca (Rondo Alla Turca)', composer: 'Mozart · Sonata K.331 3º mov. completo' },
    'ru-RU': { title: 'Турецкий марш (Rondo Alla Turca)', composer: 'Моцарт · Соната K.331 3-я часть, полная версия' },
    'de-DE': { title: 'Türkischer Marsch (Alla Turca)', composer: 'Mozart · Sonate KV 331 3. Satz Vollständig' },
    'ar-EG': { title: 'المارش التركي (Rondo Alla Turca)', composer: 'موتسارت · سوناتا K.331 الحركة الثالثة' },
  },
  'la-campanella': {
    'zh-CN': { title: '钟 (La Campanella)', composer: '李斯特 · S.141 No.3 帕格尼尼大练习曲全曲' },
    'zh-TW': { title: '鐘 (La Campanella)', composer: '李斯特 · S.141 No.3 帕格尼尼大練習曲全曲' },
    'en-US': { title: 'La Campanella', composer: 'Liszt · S.141 No.3 Grandes études de Paganini' },
    'ja-JP': { title: 'ラ・カンパネラ', composer: 'リスト · S.141 第3番 パガニーニ大練習曲全曲' },
    'ko-KR': { title: '라 캄파넬라 (La Campanella)', composer: '리스트 · S.141 No.3 파가니니 대연습곡 전곡' },
    'es-ES': { title: 'La Campanella', composer: 'Liszt · S.141 n.º 3 Grandes estudios de Paganini' },
    'pt-BR': { title: 'La Campanella', composer: 'Liszt · S.141 nº 3 Grandes Estudos de Paganini' },
    'ru-RU': { title: 'Кампанелла (La Campanella)', composer: 'Лист · S.141 №3 Большой этюд по Паганини' },
    'de-DE': { title: 'La Campanella', composer: 'Liszt · S.141 Nr.3 Paganini-Etüde Vollständig' },
    'ar-EG': { title: 'الجرس الصغير (La Campanella)', composer: 'ليست · S.141 No.3 كاملة' },
  },
  'moonlight-3rd': {
    'zh-CN': { title: '月光奏鸣曲 第三乐章 (Moonlight 3rd Mvt)', composer: '贝多芬 · Op.27 No.2 Presto Agitato 激昂终章' },
    'zh-TW': { title: '月光奏鳴曲 第三樂章 (Moonlight 3rd Mvt)', composer: '貝多芬 · Op.27 No.2 Presto Agitato 激昂終章' },
    'en-US': { title: 'Moonlight Sonata (3rd Mvt)', composer: 'Beethoven · Op.27 No.2 Presto Agitato' },
    'ja-JP': { title: '月光ソナタ 第3楽章', composer: 'ベートーヴェン · Op.27-2 Presto Agitato' },
    'ko-KR': { title: '월광 소나타 3악장', composer: '베토벤 · Op.27-2 Presto Agitato 격정의 피날레' },
    'es-ES': { title: 'Sonata Claro de Luna (3.er mov.)', composer: 'Beethoven · Op.27 n.º 2 Presto Agitato' },
    'pt-BR': { title: 'Sonata ao Luar (3º mov.)', composer: 'Beethoven · Op.27 nº 2 Presto Agitato' },
    'ru-RU': { title: 'Лунная соната (3-я часть)', composer: 'Бетховен · Op.27 №2 Presto Agitato' },
    'de-DE': { title: 'Mondscheinsonate (3. Satz)', composer: 'Beethoven · Op.27 Nr.2 Presto Agitato' },
    'ar-EG': { title: 'سوناتا ضوء القمر (الحركة الثالثة)', composer: 'بيتهوفن · Op.27 No.2 Presto Agitato' },
  },
  'fantaisie-impromptu': {
    'zh-CN': { title: '幻想即兴曲 (Fantaisie-Impromptu)', composer: '肖邦 · Op.66 升C小调完整独奏版' },
    'zh-TW': { title: '幻想即興曲 (Fantaisie-Impromptu)', composer: '蕭邦 · Op.66 升C小調完整獨奏版' },
    'en-US': { title: 'Fantaisie-Impromptu', composer: 'Chopin · Op.66 in C# Minor Full Solo' },
    'ja-JP': { title: '幻想即興曲 (Fantaisie-Impromptu)', composer: 'ショパン · Op.66 嬰ハ短調 全曲' },
    'ko-KR': { title: '즉흥 환상곡 (Fantaisie-Impromptu)', composer: '쇼팽 · Op.66 올림C단조 전곡 독주' },
    'es-ES': { title: 'Fantasía-Impromptu', composer: 'Chopin · Op.66 en Do# menor Solo completo' },
    'pt-BR': { title: 'Fantasia-Improviso', composer: 'Chopin · Op.66 em Dó# menor Solo completo' },
    'ru-RU': { title: 'Фантазия-экспромт', composer: 'Шопен · Op.66 До-диез минор, полное соло' },
    'de-DE': { title: 'Fantasie-Impromptu', composer: 'Chopin · Op.66 in cis-Moll Vollständig' },
    'ar-EG': { title: 'فانتازيا مرتجلة (Fantaisie-Impromptu)', composer: 'شوبان · Op.66 كاملة' },
  },
  'mountain-king': {
    'zh-CN': { title: '在山魔王的宫殿里 (In the Hall of the Mountain King)', composer: '格里格 · 《培尔·金特》Op.46 渐速钢琴独奏版' },
    'zh-TW': { title: '在山魔王的宮殿裡 (In the Hall of the Mountain King)', composer: '葛利格 · 《皮爾金》Op.46 漸速鋼琴獨奏版' },
    'en-US': { title: 'In the Hall of the Mountain King', composer: 'Grieg · Peer Gynt Op.46 Accelerando Solo' },
    'ja-JP': { title: '山の魔王の宮殿にて', composer: 'グリーグ · ペール・ギュント Op.46 ピアノ独奏' },
    'ko-KR': { title: '산왕의 궁전에서', composer: '그리그 · 페르 귄트 Op.46 피아노 독주' },
    'es-ES': { title: 'En la gruta del rey de la montaña', composer: 'Grieg · Peer Gynt Op.46 Solo de piano' },
    'pt-BR': { title: 'Na Gruta do Rei da Montanha', composer: 'Grieg · Peer Gynt Op.46 Solo de piano' },
    'ru-RU': { title: 'В пещере горного короля', composer: 'Григ · Пер Гюнт Op.46 Фортепианное соло' },
    'de-DE': { title: 'In der Halle des Bergkönigs', composer: 'Grieg · Peer Gynt Op.46 Klaviersolo' },
    'ar-EG': { title: 'في قاعة ملك الجبل', composer: 'غريغ · بير جينت Op.46 عزف منفرد' },
  },
  'the-entertainer': {
    'zh-CN': { title: '演艺人 (The Entertainer)', composer: '乔普林 · Scott Joplin 经典拉格泰姆钢琴原曲' },
    'zh-TW': { title: '演藝人 (The Entertainer)', composer: '喬普林 · Scott Joplin 經典拉格泰姆原曲' },
    'en-US': { title: 'The Entertainer', composer: 'Scott Joplin · Classic Ragtime Piano' },
    'ja-JP': { title: 'ジ・エンターテイナー', composer: 'スコット・ジョプリン · 定番ラグタイム原曲' },
    'ko-KR': { title: '디 엔터테이너 (The Entertainer)', composer: '스콧 조플린 · 클래식 래그타임 원곡' },
    'es-ES': { title: 'The Entertainer', composer: 'Scott Joplin · Ragtime clásico para piano' },
    'pt-BR': { title: 'The Entertainer', composer: 'Scott Joplin · Ragtime clássico ao piano' },
    'ru-RU': { title: 'Артист эстрады (The Entertainer)', composer: 'Скотт Джоплин · Классический рэгтайм' },
    'de-DE': { title: 'The Entertainer', composer: 'Scott Joplin · Klassischer Ragtime' },
    'ar-EG': { title: 'المُسلّي (The Entertainer)', composer: 'سكوت جوبلن · راغتايم كلاسيكي' },
  },
  'sugar-plum-fairy': {
    'zh-CN': { title: '糖梅仙子之舞 (Dance of the Sugar Plum Fairy)', composer: '柴可夫斯基 · 《胡桃夹子》Op.71a 奇幻钢琴独奏版' },
    'zh-TW': { title: '糖梅仙子之舞 (Dance of the Sugar Plum Fairy)', composer: '柴可夫斯基 · 《胡桃鉗》Op.71a 奇幻鋼琴獨奏版' },
    'en-US': { title: 'Dance of the Sugar Plum Fairy', composer: 'Tchaikovsky · The Nutcracker Op.71a Solo' },
    'ja-JP': { title: '金平糖の精の踊り', composer: 'チャイコフスキー · くるみ割り人形 Op.71a' },
    'ko-KR': { title: '사탕요정의 춤', composer: '차이콥스키 · 호두까기 인형 Op.71a 피아노 독주' },
    'es-ES': { title: 'Danza del Hada de Azúcar', composer: 'Chaikovski · El Cascanueces Op.71a Solo' },
    'pt-BR': { title: 'Dança da Fada Açucarada', composer: 'Tchaikovsky · O Quebra-Nozes Op.71a Solo' },
    'ru-RU': { title: 'Танец феи Драже', composer: 'Чайковский · Щелкунчик Op.71a Фортепианное соло' },
    'de-DE': { title: 'Tanz der Zuckerfee', composer: 'Tschaikowski · Der Nussknacker Op.71a Solo' },
    'ar-EG': { title: 'رقصة جنية البرقوق المسكّر', composer: 'تشايكوفسكي · كسارة البندق Op.71a' },
  },
  'hungarian-dance-5': {
    'zh-CN': { title: '匈牙利舞曲第 5 号 (Hungarian Dance No.5)', composer: '勃拉姆斯 · WoO 1 经典钢琴独奏全曲' },
    'zh-TW': { title: '匈牙利舞曲第 5 號 (Hungarian Dance No.5)', composer: '布拉姆斯 · WoO 1 經典鋼琴獨奏全曲' },
    'en-US': { title: 'Hungarian Dance No.5', composer: 'Brahms · WoO 1 Classic Piano Solo' },
    'ja-JP': { title: 'ハンガリー舞曲 第5番', composer: 'ブラームス · WoO 1 ピアノ独奏全曲' },
    'ko-KR': { title: '헝가리 무곡 5번', composer: '브람스 · WoO 1 클래식 피아노 독주 전곡' },
    'es-ES': { title: 'Danza húngara n.º 5', composer: 'Brahms · WoO 1 Solo clásico de piano' },
    'pt-BR': { title: 'Dança Húngara nº 5', composer: 'Brahms · WoO 1 Solo clássico de piano' },
    'ru-RU': { title: 'Венгерский танец №5', composer: 'Брамс · WoO 1 Классическое фортепианное соло' },
    'de-DE': { title: 'Ungarischer Tanz Nr. 5', composer: 'Brahms · WoO 1 Klassisches Klaviersolo' },
    'ar-EG': { title: 'الرقصة المجرية رقم 5', composer: 'برامز · WoO 1 عزف بيانو منفرد' },
  },
  'minute-waltz': {
    'zh-CN': { title: '小狗圆舞曲 (Minute Waltz)', composer: '肖邦 · Op.64 No.1 降D大调圆舞曲全曲' },
    'zh-TW': { title: '小狗圓舞曲 (Minute Waltz)', composer: '蕭邦 · Op.64 No.1 降D大調圓舞曲全曲' },
    'en-US': { title: 'Minute Waltz', composer: 'Chopin · Op.64 No.1 Waltz in D-flat Major' },
    'ja-JP': { title: '子犬のワルツ (Minute Waltz)', composer: 'ショパン · Op.64-1 変ニ長調ワルツ全曲' },
    'ko-KR': { title: '강아지 왈츠 (Minute Waltz)', composer: '쇼팽 · Op.64 No.1 내림D장조 왈츠 전곡' },
    'es-ES': { title: 'Vals del minuto', composer: 'Chopin · Op.64 n.º 1 en Re bemol mayor' },
    'pt-BR': { title: 'Valsa do Minuto', composer: 'Chopin · Op.64 nº 1 em Ré bemol maior' },
    'ru-RU': { title: 'Вальс-минутка', composer: 'Шопен · Op.64 №1 Ре-бемоль мажор, полная версия' },
    'de-DE': { title: 'Minutenwalzer', composer: 'Chopin · Op.64 Nr.1 Walzer in Des-Dur' },
    'ar-EG': { title: 'فالس الدقيقة (Minute Waltz)', composer: 'شوبان · Op.64 No.1 كاملة' },
  },
  'river-flows': {
    'zh-CN': { title: 'River Flows in You', composer: 'Yiruma (李闰珉) · 《First Love》原调钢琴独奏' },
    'zh-TW': { title: 'River Flows in You', composer: 'Yiruma (李閏珉) · 《First Love》原調鋼琴獨奏' },
    'en-US': { title: 'River Flows in You', composer: 'Yiruma · First Love Original Piano Solo' },
    'ja-JP': { title: 'River Flows in You', composer: 'イルマ (Yiruma) · First Love ピアノ独奏' },
    'ko-KR': { title: 'River Flows in You', composer: '이루마 (Yiruma) · First Love 원곡 피아노 독주' },
    'es-ES': { title: 'River Flows in You', composer: 'Yiruma · First Love Solo de piano original' },
    'pt-BR': { title: 'River Flows in You', composer: 'Yiruma · First Love Solo de piano original' },
    'ru-RU': { title: 'River Flows in You', composer: 'Yiruma · First Love Оригинальное фортепианное соло' },
    'de-DE': { title: 'River Flows in You', composer: 'Yiruma · First Love Original-Klaviersolo' },
    'ar-EG': { title: 'River Flows in You', composer: 'ييروما (Yiruma) · First Love عزف بيانو منفرد' },
  },
  'merry-christmas': {
    'zh-CN': { title: 'Merry Christmas Mr. Lawrence', composer: '坂本龙一 · 《圣诞快乐，劳伦斯先生》原调钢琴独奏' },
    'zh-TW': { title: 'Merry Christmas Mr. Lawrence', composer: '坂本龍一 · 《俘虜》原調鋼琴獨奏' },
    'en-US': { title: 'Merry Christmas Mr. Lawrence', composer: 'Ryuichi Sakamoto · Original Piano Solo' },
    'ja-JP': { title: '戦場のメリークリスマス', composer: '坂本龍一 · 原調ピアノ独奏' },
    'ko-KR': { title: 'Merry Christmas Mr. Lawrence', composer: '류이치 사카모토 · 원곡 피아노 독주' },
    'es-ES': { title: 'Merry Christmas Mr. Lawrence', composer: 'Ryuichi Sakamoto · Solo de piano original' },
    'pt-BR': { title: 'Merry Christmas Mr. Lawrence', composer: 'Ryuichi Sakamoto · Solo de piano original' },
    'ru-RU': { title: 'Merry Christmas Mr. Lawrence', composer: 'Рюити Сакамото · Оригинальное фортепианное соло' },
    'de-DE': { title: 'Merry Christmas Mr. Lawrence', composer: 'Ryuichi Sakamoto · Original-Klaviersolo' },
    'ar-EG': { title: 'Merry Christmas Mr. Lawrence', composer: 'ريويتشي ساكاموتو · عزف بيانو منفرد' },
  },
  'night-piano-5': {
    'zh-CN': { title: '夜的钢琴曲 5', composer: '石进 · 《夜的钢琴曲》原调治愈钢琴独奏' },
    'zh-TW': { title: '夜的鋼琴曲 5', composer: '石進 · 《夜的鋼琴曲》原調治癒鋼琴獨奏' },
    'en-US': { title: 'Melody of the Night 5', composer: 'Shi Jin · Healing Piano Solo' },
    'ja-JP': { title: '夜のピアノ曲 5 (Melody of the Night 5)', composer: '石進 (Shi Jin) · 癒やしのピアノ独奏' },
    'ko-KR': { title: '밤의 피아노곡 5 (Melody of the Night 5)', composer: '스진 (Shi Jin) · 힐링 피아노 독주' },
    'es-ES': { title: 'Melodía de la noche n.º 5', composer: 'Shi Jin · Solo de piano relajante' },
    'pt-BR': { title: 'Melodia da Noite nº 5', composer: 'Shi Jin · Solo de piano relaxante' },
    'ru-RU': { title: 'Ночная фортепианная мелодия №5', composer: 'Ши Цзинь (Shi Jin) · Лирическое соло' },
    'de-DE': { title: 'Melodie der Nacht Nr. 5', composer: 'Shi Jin · Sanftes Klaviersolo' },
    'ar-EG': { title: 'لحن الليل للبيانو 5', composer: 'شي جين (Shi Jin) · مقطوعة بيانو هادئة' },
  },
  'juebieshu': {
    'zh-CN': { title: '诀别书', composer: '邓垚 · F大调完整演奏版' },
    'zh-TW': { title: '訣別書', composer: '鄧垚 · F大調完整演奏版' },
    'en-US': { title: 'Farewell Letter (Jue Bie Shu)', composer: 'Deng Yao · Full Piano Solo in F Major' },
    'ja-JP': { title: '訣別書 (Jue Bie Shu)', composer: '鄧垚 (Deng Yao) · ヘ長調ピアノ独奏' },
    'ko-KR': { title: '결별서 (Jue Bie Shu)', composer: '덩야오 (Deng Yao) · F장조 피아노 독주' },
    'es-ES': { title: 'Carta de despedida (Jue Bie Shu)', composer: 'Deng Yao · Solo de piano en Fa mayor' },
    'pt-BR': { title: 'Carta de Despedida (Jue Bie Shu)', composer: 'Deng Yao · Solo de piano em Fá maior' },
    'ru-RU': { title: 'Прощальное письмо (Jue Bie Shu)', composer: 'Дэн Яо (Deng Yao) · Соло в фа мажоре' },
    'de-DE': { title: 'Abschiedsbrief (Jue Bie Shu)', composer: 'Deng Yao · Klaviersolo in F-Dur' },
    'ar-EG': { title: 'رسالة الوداع (Jue Bie Shu)', composer: 'دنغ ياو (Deng Yao) · عزف بيانو منفرد' },
  },
  'time-machine': {
    'zh-CN': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · 治愈华尔兹钢琴独奏版' },
    'zh-TW': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · 治癒華爾滋鋼琴獨奏版' },
    'en-US': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · Healing Waltz Solo' },
    'ja-JP': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · 癒やしのワルツ独奏' },
    'ko-KR': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · 힐링 왈츠 피아노 독주' },
    'es-ES': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · Vals de piano relajante' },
    'pt-BR': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · Valsa relaxante ao piano' },
    'ru-RU': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · Лирический вальс, соло' },
    'de-DE': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · Sanfter Klavierwalzer' },
    'ar-EG': { title: 'Time Machine', composer: 'mj apanay (ft. Aren Park) · فالس بيانو هادئ' },
  },
};

export function isBuiltinPieceId(pieceId: string): pieceId is BuiltinPieceMetaId {
  return Object.prototype.hasOwnProperty.call(BUILTIN_PIECE_META, pieceId);
}

export function getLocalizedPieceTitle(
  pieceId: string,
  fallbackTitle: string,
  locale?: string | null,
): string {
  if (isBuiltinPieceId(pieceId)) {
    const loc = resolvePianoLocale(locale);
    const entry = BUILTIN_PIECE_L10N[pieceId]?.[loc] ?? BUILTIN_PIECE_L10N[pieceId]?.['en-US'];
    if (entry?.title) return entry.title;
  }
  return fallbackTitle;
}

export function getLocalizedPieceComposer(
  pieceId: string,
  fallbackComposer: string,
  locale?: string | null,
): string {
  if (isBuiltinPieceId(pieceId)) {
    const loc = resolvePianoLocale(locale);
    const entry = BUILTIN_PIECE_L10N[pieceId]?.[loc] ?? BUILTIN_PIECE_L10N[pieceId]?.['en-US'];
    if (entry?.composer) return entry.composer;
  }
  return fallbackComposer;
}

/**
 * Search across active-locale, English, and Chinese titles/composers plus piece ID
 * so users can search in either their UI language or the original piece name.
 */
export function getPieceSearchHaystack(
  pieceId: string,
  fallbackTitle: string,
  fallbackComposer: string,
  locale?: string | null,
): string {
  const parts: string[] = [pieceId, fallbackTitle, fallbackComposer];
  if (isBuiltinPieceId(pieceId)) {
    const loc = resolvePianoLocale(locale);
    const active = BUILTIN_PIECE_L10N[pieceId][loc];
    const en = BUILTIN_PIECE_L10N[pieceId]['en-US'];
    const zh = BUILTIN_PIECE_L10N[pieceId]['zh-CN'];
    if (active) parts.push(active.title, active.composer);
    if (en) parts.push(en.title, en.composer);
    if (zh) parts.push(zh.title, zh.composer);
  }
  return parts.join(' ').toLowerCase();
}
