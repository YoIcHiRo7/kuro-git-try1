import {
  clampMidiToGrandPiano,
  clampMidiToKeyboard,
  formatFullMidiLabel,
  type ClassicalPiece,
  type ScoreNote,
  type ScoreStep,
} from './pianoAudio';
import {
  KCSCORE_V2_FORMAT,
  compileChordMelodyScoreV2,
  type KcScoreV2Json,
  type PianoScoreAudit,
} from './pianoArranger';
import { resolvePianoLocale } from './pianoPieceI18n';
import { pt } from './pianoUiI18n';

// =============================================================================
// KuroCat Standalone Piano Score Importer & Exporter
// 1. Zero-dependency Standard MIDI File (SMF Type 0 / Type 1) parser (.mid/.midi)
// 2. Human & AI / MCP-friendly minimal JSON score schema (.kcscore.json)
// Preserves full 88-key Concert Grand audio range (A0=21..C8=108) & full harmonies!
// 100% Standalone — zero coupling to fishing or production EXE!
// =============================================================================

export const KCSCORE_FORMAT = 'kurocat-piano-v1' as const;
const MAX_IMPORT_STEPS = 8000;

export interface KcScoreStepJson {
  /** Beats until the next step (e.g. 0.5 = eighth, 1 = quarter) */
  t: number;
  /** Right-hand note(s): scientific pitch name(s) like "E5" or MIDI number(s) */
  r?: string | number | Array<string | number>;
  /** Left-hand note(s): scientific pitch name(s) like "A3" or MIDI number(s) */
  l?: string | number | Array<string | number>;
  /** Optional velocity 0.2..1.0 */
  v?: number;
  /** Optional sustain duration in beats */
  d?: number;
  /** Optional harmony chord tones for 4-hands duet mode */
  h?: Array<string | number>;
  /** Phrase cadence / tender moment -> cat gently closes eyes in musical bliss */
  bliss?: boolean;
}

export interface KcScoreJson {
  format?: string;
  id?: string;
  title: string;
  composer?: string;
  bpm?: number;
  timeSig?: '3/4' | '4/4' | '3/8';
  keySignature?: string;
  steps: KcScoreStepJson[];
}

export interface ImportedPianoPiece extends ClassicalPiece {
  customId: string;
  sourceKind: 'midi' | 'json' | 'v2';
  audit?: PianoScoreAudit;
}

export const AGENT_AUTOTEACH_PROMPT = `请帮我用 KuroCat 内置 MCP（http://127.0.0.1:27420/mcp）给我的桌面宠物小猫教一首新钢琴曲。

【以后只要我对你说「让小猫学会弹《歌名》」，请严格按以下流程后台推送，全程控制在 60 秒内】
1. 推送方式（免繁琐握手）：
   - 若已挂载 KuroCat MCP 工具，直接调用 learn_piano_song；若未挂载，直接向 http://127.0.0.1:27420/mcp 发 JSON-RPC 2.0 POST（method="tools/call"，无需反复 initialize/tools/list），Windows 直接用 Python/PowerShell 即可。
2. 知名歌曲（已有歌名）只走路径 A · 真实钢琴 .mid（纯 API 快查，单次请求 timeout ≤ 8s）：
   - 统一优先走 \`https://api.github.com\`（加 User-Agent 头，免 Token，Contents API 直接返回 Base64，**不要走易断连的 raw.githubusercontent.com**，也**不要靠网页搜 site:github.com**）：
   - ① **华语流行歌**：优先查开源学术集 POP909：请求 \`https://api.github.com/repos/music-x-lab/POP909-Dataset/contents/POP909/index.xlsx\` 解 Base64 查歌名对应 song_id，再请求 \`.../contents/POP909/{id}/{id}.mid\` 直接拿到 Base64。
   - ② **古典钢琴曲**：优先查开源古典数据集 \`https://api.github.com/repos/cheriell/ClassicalPianoMIDI-dataset/git/trees/HEAD?recursive=1\`（337 首经典古典，再按路径调 \`.../contents/{path}\` 拿 Base64），或顺手查免登录快站 mfiles.co.uk。
   - ③ **其他未命中歌曲**：直接调 \`https://api.github.com/search/repositories?q=<歌名或作曲家>+piano+midi&sort=stars&per_page=8\` 找公开 MIDI 仓，拉 \`/git/trees/HEAD?recursive=1\`（跳过超大/截断仓）本地筛文件名，再用 Contents API 拿 Base64；也可顺手查 bitmidi.com。
   - ④ **验真与直推**：解码校验前 4 字节为 MThd 且体积 > 500 字节后，直接调 learn_piano_song(midiBase64=... 或 midiPath=..., title="纯净歌名", composer="原唱或作曲家", playNow=true)（title 与 composer 会直接印在音游 9:16 战绩海报上：title 只填纯净曲名，composer 只填歌手或作曲家名如 "周杰伦" / "肖邦"，不要带 .mid、POP909 #编号 或「原版钢琴 MIDI」等技术后缀）。
   - **60 秒止损 & 宁缺毋滥铁律**：若以上快查总计 60 秒内仍找不到免登录 .mid（如 MidiShow 403 需登录），**立即止损并把下载页链接发我（我手动拖进钢琴厅即可）**，严禁擅自用 kurocat-piano-v2 凭记忆脑补一首跑调假歌推给小猫！
3. 原创/氛围曲才走路径 B · kurocat-piano-v2 JSON：
   - 仅当我让你「自由创作/写一首氛围小曲」，或我明确同意要「AI 简编版」时，才调 get_piano_score_schema 并推送 scoreJson。
4. 三条防卡死与安全红线：
   - ❌ **严禁死磕慢站/验证码**：禁止访问 SSL 已失效的 piano-midi.de、禁止翻 Wayback Machine、禁止爬 IMSLP 反爬页、**严禁启动浏览器弹图片验证码卡住等人点**（单站超 8 秒或遇 403/验证码立即跳过）。
   - ❌ 严禁下载吉他谱/低清简谱/五线谱截图裁图硬看，严禁靠记忆编造知名歌曲旋律。
   - ❌ 严禁强杀或重启 KuroCat 进程（如 Stop-Process / kill）；若 27420 端口不通，直接提醒我打开 KuroCat 即可。

现在请帮我教小猫学会：《请在这里替换成你想让小猫学的歌名》`;

export const AI_COMPOSER_PROMPT = `你现在是我的桌面宠物黑猫「KuroCat」的专属钢琴老师。请为小猫编配一首钢琴曲（原创氛围曲或你确信记得准确旋律的经典曲目），严格遵守以下规范：

【写谱原则】
1. 诚实优先、绝不跑调：
   - 本格式采用极简 kurocat-piano-v2（你只需写每小节和弦与右手主旋律，KuroCat 内置编曲器会自动配出 88 键音乐会左手伴奏与踏板，零跨手）。
   - 若我点的是知名流行歌：请先核实准确的「原调、原曲 BPM、拍号、和弦与真实主副歌旋律」；如果你记不清这首歌的准确旋律，**严禁靠胡编或连续重复同一音高硬凑**——请先坦诚告诉我「记不清完整原曲，建议去 MidiShow / MuseScore 下载 .mid 直接拖进 KuroCat 钢琴厅最还原」，再顺手附一首同风格原创钢琴小曲给我听。
2. 音乐性要求：
   - 结构精炼在 16～32 小节（前奏/主歌/副歌/尾奏完整），每小节 mel 拍数总和必须严格等于拍号（如 4/4 = 4 拍，3/4 = 3 拍）。
   - 善用 0.5 / 1 / 1.5 / 2 拍与 "R" 休止符做出歌唱呼吸感，避免整首机械重复同一拍型，也不要单小节连写 4 个以上相同音高。

【输出要求】
请只输出一个标准 \`\`\`json 代码块（不要写 // 注释或尾逗号，方便我直接粘贴进 KuroCat 钢琴厅）：
- style 可选："waltz"（3/4 华尔兹）| "ballad"（4/4 抒情分解）| "arpeggio"（流动琶音）| "pop"（4/4 流行律动）| "musicbox"（八音盒）
- bars 每项含 chord（或半小节切和弦用 chords:["Ebm7","Ab7"]）、mel（右手主旋律 [["音名或R休止", 拍数], ...]）、可选 dyn("pp"|"p"|"mp"|"mf"|"f")、rit(尾奏渐慢如 1.15)、bliss(true 让小猫陶醉闭眼)
- title 只填纯净曲名，composer 只填原唱/作曲家或简短署名（不加冗长技术后缀，直接适配音游 9:16 战绩海报）；每 4～8 小节乐句收束处可加 bliss: true，让小猫陶醉闭眼并辅助音游智能分段

格式示例：
\`\`\`json
{
  "format": "kurocat-piano-v2",
  "title": "窗台月色华尔兹",
  "composer": "KuroCat AI 编曲",
  "bpm": 112,
  "timeSig": "3/4",
  "keySignature": "Db Major",
  "style": "waltz",
  "bars": [
    { "chord": "Gbmaj7", "dyn": "p", "mel": [["Eb5", 0.5], ["F5", 0.5], ["Eb5", 0.5], ["F5", 0.5], ["Eb5", 0.5], ["F5", 0.5]] },
    { "chord": "Gbmaj7", "mel": [["Ab5", 2], ["F5", 1]] },
    { "chord": "Fm7", "mel": [["Eb5", 1.5], ["F5", 0.5], ["Eb5", 1]] },
    { "chord": "Ebm7", "chords": ["Ebm7", "Ab7"], "mel": [["Db5", 1.5], ["C5", 1.5]] },
    { "chord": "Dbmaj7", "dyn": "pp", "rit": 1.15, "bliss": true, "mel": [["Db5", 3]] }
  ]
}
\`\`\`

现在请教小猫学会：《请在这里替换成你想让小猫学的歌名，或写“一首 30 秒雨夜治愈钢琴小曲”》`;

export const AGENT_AUTOTEACH_PROMPT_EN = `Please use KuroCat's built-in MCP server (http://127.0.0.1:27420/mcp) to teach my desktop pet cat a new piano piece.

[Whenever I say "teach the cat to play <song name>", follow this fast workflow within 60 seconds]
1. Direct MCP push (no extra handshake):
   - If the KuroCat MCP tool is attached, call learn_piano_song directly; otherwise send a JSON-RPC 2.0 POST to http://127.0.0.1:27420/mcp (method="tools/call").
2. Path A — Authentic .mid piano files for known songs (API fast lookup, timeout <= 8s per request):
   - Prefer https://api.github.com (with a User-Agent header, Contents API returns Base64 directly; avoid flaky raw.githubusercontent.com):
   - (1) Classical piano: check https://api.github.com/repos/cheriell/ClassicalPianoMIDI-dataset/git/trees/HEAD?recursive=1 or mfiles.co.uk.
   - (2) C-Pop: check POP909 at https://api.github.com/repos/music-x-lab/POP909-Dataset/contents/POP909/index.xlsx then fetch .../contents/POP909/{id}/{id}.mid.
   - (3) Other songs: search https://api.github.com/search/repositories?q=<song+or+composer>+piano+midi&sort=stars&per_page=8 or bitmidi.com.
   - (4) Verify & push: confirm decoded bytes start with MThd and size > 500 bytes, then call learn_piano_song(midiBase64=... or midiPath=..., title="Clean Song Title", composer="Artist or Composer", playNow=true). Use clean display title & composer without .mid or technical suffixes.
   - 60-second stop-loss: if no login-free .mid is found within 60s, stop and send me the download page link so I can drag-and-drop it into Piano Hall; do NOT fabricate a known song's melody from memory.
3. Path B — Original / ambient pieces via kurocat-piano-v2 JSON:
   - Only when I ask for an original/ambient composition or explicitly request an AI arrangement, call get_piano_score_schema and push scoreJson.
4. Safety rules:
   - Never open a browser to solve CAPTCHAs or stall on slow/403 sites.
   - Never kill or restart the KuroCat process; if port 27420 is unreachable, just remind me to open KuroCat.

Please teach my cat to play: <replace with the song title you want>`;

export const AI_COMPOSER_PROMPT_EN = `You are the personal piano teacher for my desktop pet cat "KuroCat". Please arrange a piano piece (an original ambient piece or a classic whose exact melody you know well) following these rules:

[Musical Guidelines]
1. Stay faithful and melodic:
   - Use the compact kurocat-piano-v2 schema (specify chords per bar + right-hand melody; KuroCat's built-in arranger generates the 88-key left-hand accompaniment and sustain automatically).
   - For well-known pop songs, verify the real key, BPM, time signature, chords, and melody. If you are unsure of the exact melody, say so honestly (and suggest dragging a .mid file into KuroCat Piano Hall) and optionally include an original piece in a similar style.
2. Musical structure:
   - 16 to 32 bars with clear phrasing (intro / verse / chorus / outro). Total beats in each bar's "mel" must match timeSig (e.g. 4/4 = 4 beats, 3/4 = 3 beats).
   - Mix 0.5 / 1 / 1.5 / 2 beats and "R" rests naturally; avoid robotic repetition of a single note.

[Output Format]
Output ONLY one valid \`\`\`json code block (no // comments or trailing commas):
- style: "waltz" (3/4) | "ballad" (4/4) | "arpeggio" | "pop" | "musicbox"
- Each bar has chord (or chords:["Ebm7","Ab7"]), mel ([["PitchOrR", beats], ...]), optional dyn ("pp"|"p"|"mp"|"mf"|"f"), rit (e.g. 1.15), bliss (true for expressive phrase endings)
- Keep title and composer clean (they appear directly on the Piano Hall list and 9:16 result poster).

Example:
\`\`\`json
{
  "format": "kurocat-piano-v2",
  "title": "Moonlit Window Waltz",
  "composer": "KuroCat AI",
  "bpm": 112,
  "timeSig": "3/4",
  "keySignature": "Db Major",
  "style": "waltz",
  "bars": [
    { "chord": "Gbmaj7", "dyn": "p", "mel": [["Eb5", 0.5], ["F5", 0.5], ["Eb5", 0.5], ["F5", 0.5], ["Eb5", 0.5], ["F5", 0.5]] },
    { "chord": "Gbmaj7", "mel": [["Ab5", 2], ["F5", 1]] },
    { "chord": "Fm7", "mel": [["Eb5", 1.5], ["F5", 0.5], ["Eb5", 1]] },
    { "chord": "Ebm7", "chords": ["Ebm7", "Ab7"], "mel": [["Db5", 1.5], ["C5", 1.5]] },
    { "chord": "Dbmaj7", "dyn": "pp", "rit": 1.15, "bliss": true, "mel": [["Db5", 3]] }
  ]
}
\`\`\`

Now please compose / teach my cat: <replace with a song title or e.g. "a cozy 30-second rainy night piano piece">`;

export function getAgentAutoteachPrompt(locale?: string | null): string {
  const loc = resolvePianoLocale(locale);
  if (loc === 'zh-CN' || loc === 'zh-TW') return AGENT_AUTOTEACH_PROMPT;
  return AGENT_AUTOTEACH_PROMPT_EN;
}

export function getAiComposerPrompt(locale?: string | null): string {
  const loc = resolvePianoLocale(locale);
  if (loc === 'zh-CN' || loc === 'zh-TW') return AI_COMPOSER_PROMPT;
  return AI_COMPOSER_PROMPT_EN;
}

// ---- Helpers ----

export function parsePitchToken(tok: string | number): number | null {
  if (typeof tok === 'number' && Number.isFinite(tok)) {
    return clampMidiToGrandPiano(Math.round(tok));
  }
  if (typeof tok !== 'string') return null;
  const trimmed = tok.trim();
  if (/^\d+$/.test(trimmed)) {
    return clampMidiToGrandPiano(parseInt(trimmed, 10));
  }
  const m = /^([A-Ga-g])(#|♯|b|♭)?(-?\d)$/.exec(trimmed);
  if (!m) return null;
  const baseMap: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let pc = baseMap[m[1].toUpperCase()] ?? 0;
  if (m[2] === '#' || m[2] === '♯') pc += 1;
  if (m[2] === 'b' || m[2] === '♭') pc -= 1;
  const oct = parseInt(m[3], 10);
  return clampMidiToGrandPiano((oct + 1) * 12 + pc);
}

function midiToPitchName(midi: number): string {
  return formatFullMidiLabel(midi).noteName;
}

function normalizeTokenList(raw: unknown): number[] {
  if (raw === undefined || raw === null) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  const out: number[] = [];
  for (const item of arr) {
    const m = parsePitchToken(item as string | number);
    if (m !== null) out.push(m);
  }
  return out;
}

/** Build pleasing upper-register harmony pool from nearby chord pitches for 4-hands duet mode */
function deriveHarmonyMidis(activeMidis: number[], fallback: number[]): number[] {
  if (!activeMidis.length) return fallback;
  const pcs = Array.from(new Set(activeMidis.map((m) => ((m % 12) + 12) % 12)));
  const pool: number[] = [];
  for (const pc of pcs) {
    // Map pitch class gracefully into treble octave C4..E5 (60..76)
    let m = 60 + pc;
    if (m < 64) m += 12;
    if (m > 76) m -= 12;
    pool.push(clampMidiToKeyboard(m));
  }
  // If single-note step, add tasteful fifth / octave harmonic color
  if (pool.length === 1) {
    pool.push(clampMidiToKeyboard(pool[0] + 7));
    pool.push(clampMidiToKeyboard(pool[0] + 12));
  }
  return Array.from(new Set(pool)).slice(0, 5);
}

function sanitizeId(raw: string): string {
  const base = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return `custom-${base || 'score'}-${Date.now().toString(36).slice(-4)}`;
}

// =============================================================================
// 1. AI / MCP MINIMAL JSON SCORE PARSER & EXPORTER
// =============================================================================

/** Strip JS-style // or /* comments and trailing commas outside string literals so LLM replies parse cleanly */
function stripJsonCommentsAndTrailingCommas(input: string): string {
  const cleaned = input.replace(/^\uFEFF/, '').replace(/[\u200B-\u200D]/g, '');
  let out = '';
  let inStr = false;
  let esc = false;
  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (inStr) {
      out += ch;
      if (esc) {
        esc = false;
      } else if (ch === '\\') {
        esc = true;
      } else if (ch === '"') {
        inStr = false;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < cleaned.length && cleaned[i] !== '\n' && cleaned[i] !== '\r') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i + 1 < cleaned.length && !(cleaned[i] === '*' && cleaned[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }

  // Remove trailing commas before closing } or ] outside strings
  let finalOut = '';
  inStr = false;
  esc = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j];
    if (inStr) {
      finalOut += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      finalOut += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k += 1;
      if (out[k] === '}' || out[k] === ']') {
        continue;
      }
    }
    finalOut += ch;
  }
  return finalOut.trim();
}

export function extractJsonBlock(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceRe = /```([a-zA-Z0-9_-]*)\s*([\s\S]*?)```/g;
  const blocks: Array<{ lang: string; body: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(trimmed)) !== null) {
    blocks.push({ lang: (match[1] || '').toLowerCase(), body: match[2].trim() });
  }
  if (blocks.length > 0) {
    // 1) Prefer explicit ```json / ```jsonc block containing an object
    const explicitJson = blocks.find((b) => (b.lang === 'json' || b.lang === 'jsonc') && b.body.includes('{'));
    if (explicitJson) return explicitJson.body;
    // 2) Next prefer any fenced block that looks like a JSON object (bars / steps / format)
    const objectBlock = blocks.find((b) => b.body.startsWith('{') && (b.body.includes('"bars"') || b.body.includes('"steps"') || b.body.includes('"format"')));
    if (objectBlock) return objectBlock.body;
    const anyBraceBlock = blocks.find((b) => b.body.startsWith('{'));
    if (anyBraceBlock) return anyBraceBlock.body;
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function parseKcScoreJson(rawText: string, fallbackTitle = pt('defaultCustomTitle')): ImportedPianoPiece {
  const isZhLoc = resolvePianoLocale().startsWith('zh');
  const jsonStr = extractJsonBlock(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (strictErr) {
    try {
      parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(jsonStr));
    } catch {
      const msg = strictErr instanceof Error ? strictErr.message : String(strictErr);
      throw new Error(isZhLoc ? `JSON 格式解析失败：${msg}` : `Invalid JSON score: ${msg}`);
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(
      isZhLoc
        ? '曲谱 JSON 必须是一个对象（支持 kurocat-piano-v2 的 bars 或 v1 的 steps）'
        : 'Score JSON must be an object (kurocat-piano-v2 "bars" or v1 "steps")',
    );
  }

  // Auto-detect ultra-compact `kurocat-piano-v2` (chord + melody auto-accompaniment!)
  const maybeV2 = parsed as Partial<KcScoreV2Json>;
  if (
    maybeV2.format === KCSCORE_V2_FORMAT ||
    (Array.isArray(maybeV2.bars) && maybeV2.bars.length > 0 && !Array.isArray((parsed as Partial<KcScoreJson>).steps))
  ) {
    const compiled = compileChordMelodyScoreV2({
      ...(maybeV2 as KcScoreV2Json),
      format: KCSCORE_V2_FORMAT,
      title:
        typeof maybeV2.title === 'string' && maybeV2.title.trim()
          ? maybeV2.title.trim().slice(0, 32)
          : fallbackTitle,
    });
    const customId =
      typeof maybeV2.id === 'string' && maybeV2.id.startsWith('custom-')
        ? maybeV2.id
        : sanitizeId(compiled.piece.title);
    return {
      ...compiled.piece,
      customId,
      sourceKind: 'v2',
      audit: compiled.audit,
    };
  }

  const obj = parsed as Partial<KcScoreJson>;
  if (!Array.isArray(obj.steps) || obj.steps.length === 0) {
    throw new Error(
      isZhLoc
        ? '曲谱缺少有效的 bars（v2 和弦旋律）或 steps（v1 音符）数组'
        : 'Score is missing a valid "bars" (v2) or "steps" (v1) array',
    );
  }

  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim().slice(0, 32)
      : fallbackTitle;
  const composer =
    typeof obj.composer === 'string' && obj.composer.trim()
      ? obj.composer.trim().slice(0, 36)
      : pt('defaultJsonComposer');
  const bpmRaw = typeof obj.bpm === 'number' && Number.isFinite(obj.bpm) ? obj.bpm : 100;
  const tempoBpm = Math.max(40, Math.min(220, Math.round(bpmRaw)));
  const timeSig: '3/4' | '4/4' | '3/8' =
    obj.timeSig === '3/4' || obj.timeSig === '3/8' ? obj.timeSig : '4/4';

  const steps: ScoreStep[] = [];
  let rollingHarmony = [64, 67, 72, 76];

  for (const rawStep of obj.steps.slice(0, MAX_IMPORT_STEPS)) {
    if (!rawStep || typeof rawStep !== 'object') continue;
    const beatsRaw = typeof rawStep.t === 'number' && Number.isFinite(rawStep.t) ? rawStep.t : 0.5;
    const beats = Math.max(0.125, Math.min(6, beatsRaw));
    const velBase =
      typeof rawStep.v === 'number' && Number.isFinite(rawStep.v)
        ? Math.max(0.25, Math.min(1, rawStep.v))
        : undefined;
    const durBeats =
      typeof rawStep.d === 'number' && Number.isFinite(rawStep.d) && rawStep.d > 0
        ? Math.min(8, rawStep.d)
        : undefined;

    const rMidis = normalizeTokenList(rawStep.r);
    const lMidis = normalizeTokenList(rawStep.l);
    const notes: ScoreNote[] = [];
    for (const m of rMidis) {
      notes.push({ midi: m, hand: 'R', vel: velBase ?? 0.78, durBeats });
    }
    for (const m of lMidis) {
      notes.push({ midi: m, hand: 'L', vel: velBase ? velBase * 0.84 : 0.62, durBeats });
    }
    // Enforce zero hand crossings (max(LH) <= min(RH)) so cat arms never cross awkwardly!
    const rhMin = notes.filter((n) => n.hand === 'R').reduce((mn, n) => Math.min(mn, n.midi), 127);
    for (const n of notes) {
      if (n.hand === 'L' && n.midi > rhMin) {
        n.hand = 'R';
      }
    }
    if (!notes.length) continue;

    const explicitH = normalizeTokenList(rawStep.h);
    const harmonyMidis = explicitH.length
      ? explicitH
      : deriveHarmonyMidis(
          notes.map((n) => n.midi),
          rollingHarmony,
        );
    rollingHarmony = harmonyMidis;

    steps.push({
      beats,
      notes,
      harmonyMidis,
      phraseEnd: Boolean(rawStep.bliss),
    });
  }

  if (!steps.length) {
    throw new Error(
      isZhLoc
        ? 'steps 中没有解析到有效音符（请检查 r / l 音名如 "E5"、"A3"）'
        : 'No valid notes found in "steps" (check r / l pitches like "E5", "A3")',
    );
  }

  const customId = typeof obj.id === 'string' && obj.id.startsWith('custom-') ? obj.id : sanitizeId(title);
  return {
    id: 'fur-elise', // kept typed; customId identifies custom pieces cleanly
    customId,
    sourceKind: 'json',
    title,
    composer,
    tempoBpm,
    timeSig,
    keySignature: typeof obj.keySignature === 'string' ? obj.keySignature : 'Custom',
    steps,
  };
}

export function exportPieceToKcScoreJson(piece: ClassicalPiece): string {
  const out: KcScoreJson = {
    format: KCSCORE_FORMAT,
    title: piece.title,
    composer: piece.composer,
    bpm: piece.tempoBpm,
    timeSig: piece.timeSig,
    keySignature: piece.keySignature,
    steps: piece.steps.map((st) => {
      const r = st.notes.filter((n) => n.hand === 'R').map((n) => midiToPitchName(n.midi));
      const l = st.notes.filter((n) => n.hand === 'L').map((n) => midiToPitchName(n.midi));
      const row: KcScoreStepJson = { t: Number(st.beats.toFixed(3)) };
      if (r.length) row.r = r;
      if (l.length) row.l = l;
      if (st.phraseEnd) row.bliss = true;
      return row;
    }),
  };
  return JSON.stringify(out, null, 2);
}

// =============================================================================
// 2. ZERO-DEPENDENCY STANDARD MIDI FILE (SMF Type 0 / Type 1) BINARY PARSER
// =============================================================================

interface RawMidiNote {
  tick: number;
  endTick: number;
  midi: number;
  vel: number;
  trackIdx: number;
  channel: number;
}

class BinaryCursor {
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  public pos = 0;

  constructor(buf: ArrayBuffer) {
    this.view = new DataView(buf);
    this.bytes = new Uint8Array(buf);
  }

  public get length(): number {
    return this.bytes.length;
  }

  public readU8(): number {
    if (this.pos >= this.bytes.length) throw new Error('MIDI 文件意外截断');
    return this.bytes[this.pos++];
  }

  public readU16(): number {
    if (this.pos + 2 > this.bytes.length) throw new Error('MIDI 文件意外截断');
    const v = this.view.getUint16(this.pos, false);
    this.pos += 2;
    return v;
  }

  public readU32(): number {
    if (this.pos + 4 > this.bytes.length) throw new Error('MIDI 文件意外截断');
    const v = this.view.getUint32(this.pos, false);
    this.pos += 4;
    return v;
  }

  public readAscii(n: number): string {
    if (this.pos + n > this.bytes.length) throw new Error('MIDI 文件头截断');
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.bytes[this.pos + i]);
    this.pos += n;
    return s;
  }

  public readVlq(): number {
    let val = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.readU8();
      val = (val << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) return val;
    }
    return val;
  }

  public skip(n: number): void {
    this.pos = Math.min(this.bytes.length, this.pos + Math.max(0, n));
  }
}

export function parseStandardMidiFile(buf: ArrayBuffer, fileName = 'imported.mid'): ImportedPianoPiece {
  const cur = new BinaryCursor(buf);
  const magic = cur.readAscii(4);
  if (magic !== 'MThd') {
    throw new Error('不是标准的 MIDI (.mid) 文件（缺少 MThd 文件头）');
  }
  const hdrLen = cur.readU32();
  const format = cur.readU16();
  const trackCount = cur.readU16();
  const division = cur.readU16();
  if (hdrLen > 6) cur.skip(hdrLen - 6);

  if (format !== 0 && format !== 1) {
    throw new Error(`暂不支持的 MIDI 格式 Type ${format}（支持标准 Type 0 / Type 1）`);
  }
  if ((division & 0x8000) !== 0) {
    throw new Error('暂不支持 SMPTE 时间码 MIDI（请使用常规节拍 MIDI）');
  }
  const tpq = Math.max(1, division);

  let timeSig: '3/4' | '4/4' | '3/8' = '4/4';
  let trackTitle = '';

  const rawTempoEvents: Array<{ tick: number; usPerBeat: number; seq: number }> = [];
  let tempoSeq = 0;
  const allNotes: RawMidiNote[] = [];

  for (let trk = 0; trk < trackCount && cur.pos < cur.length; trk++) {
    const chunkId = cur.readAscii(4);
    const chunkLen = cur.readU32();
    const chunkEnd = Math.min(cur.length, cur.pos + chunkLen);
    if (chunkId !== 'MTrk') {
      cur.pos = chunkEnd;
      continue;
    }

    let absTick = 0;
    let runningStatus = 0;
    const openNotes = new Map<string, RawMidiNote[]>();

    while (cur.pos < chunkEnd) {
      const delta = cur.readVlq();
      absTick += delta;
      if (cur.pos >= chunkEnd) break;

      let status = cur.readU8();
      if (status < 0x80) {
        // Running status: step back 1 byte and reuse previous status
        cur.pos -= 1;
        status = runningStatus;
      } else if (status < 0xf0) {
        runningStatus = status;
      }

      if (status === 0xff) {
        // Meta event
        const metaType = cur.readU8();
        const metaLen = cur.readVlq();
        const metaStart = cur.pos;
        if (metaType === 0x51 && metaLen === 3) {
          const usPerBeat = (cur.readU8() << 16) | (cur.readU8() << 8) | cur.readU8();
          if (usPerBeat > 0) {
            rawTempoEvents.push({
              tick: absTick,
              usPerBeat: Math.max(200_000, Math.min(3_000_000, usPerBeat)),
              seq: tempoSeq++,
            });
          }
        } else if (metaType === 0x58 && metaLen >= 2) {
          const num = cur.readU8();
          const denPow = cur.readU8();
          const den = 1 << denPow;
          if (num === 3 && den === 4) timeSig = '3/4';
          else if (num === 3 && den === 8) timeSig = '3/8';
          else timeSig = '4/4';
        } else if (metaType === 0x03 && metaLen > 0 && !trackTitle) {
          const nameBytes = new Uint8Array(buf, metaStart, Math.min(metaLen, 64));
          const decoded = new TextDecoder('utf-8', { fatal: false }).decode(nameBytes).trim();
          if (decoded && !/^untitled|track\s*\d+/i.test(decoded)) {
            trackTitle = decoded.slice(0, 32);
          }
        }
        cur.pos = Math.min(chunkEnd, metaStart + metaLen);
      } else if (status === 0xf0 || status === 0xf7) {
        const len = cur.readVlq();
        cur.skip(len);
      } else {
        const cmd = status & 0xf0;
        const ch = status & 0x0f;
        if (cmd === 0xc0 || cmd === 0xd0) {
          cur.skip(1);
        } else if (cmd === 0x80 || cmd === 0x90 || cmd === 0xa0 || cmd === 0xb0 || cmd === 0xe0) {
          const d1 = cur.readU8();
          const d2 = cur.readU8();
          // Skip percussion channel 10 (ch === 9)
          if (ch !== 9 && (cmd === 0x90 || cmd === 0x80)) {
            const key = `${ch}:${d1}`;
            if (cmd === 0x90 && d2 > 0) {
              const rn: RawMidiNote = {
                tick: absTick,
                endTick: absTick + tpq, // fallback duration
                midi: d1,
                vel: Math.max(0.28, Math.min(1, d2 / 127)),
                trackIdx: trk,
                channel: ch,
              };
              const list = openNotes.get(key) ?? [];
              list.push(rn);
              openNotes.set(key, list);
              allNotes.push(rn);
            } else {
              const list = openNotes.get(key);
              if (list && list.length > 0) {
                const popped = list.shift()!;
                popped.endTick = Math.max(popped.tick + Math.round(tpq * 0.15), absTick);
              }
            }
          }
        } else {
          break;
        }
      }
    }
    cur.pos = chunkEnd;
  }

  if (!allNotes.length) {
    throw new Error('该 MIDI 文件中未检测到钢琴音符（可能仅含打击乐或为空轨）');
  }

  // Sort chronologically and normalize start tick to 0
  allNotes.sort((a, b) => a.tick - b.tick || a.midi - b.midi);
  const firstTick = allNotes[0].tick;
  const lastEndTick = allNotes.reduce((mx, n) => Math.max(mx, n.endTick), firstTick + tpq);

  // Build piecewise-linear tempo map so expressive human MIDIs (e.g. POP909 rubato intros)
  // convert exact real-time stepSec / durSec instead of locking to the first 0x51 event.
  const tempoSegs: Array<{ tick: number; usPerBeat: number; cumSec: number }> = [];
  if (rawTempoEvents.length === 0) {
    tempoSegs.push({ tick: 0, usPerBeat: Math.round(60_000_000 / 108), cumSec: 0 });
  } else {
    rawTempoEvents.sort((a, b) => a.tick - b.tick || a.seq - b.seq);
    const deduped: Array<{ tick: number; usPerBeat: number }> = [];
    for (const ev of rawTempoEvents) {
      const last = deduped[deduped.length - 1];
      if (last && last.tick === ev.tick) {
        last.usPerBeat = ev.usPerBeat;
      } else {
        deduped.push({ tick: ev.tick, usPerBeat: ev.usPerBeat });
      }
    }
    if (deduped[0].tick > 0) {
      deduped.unshift({ tick: 0, usPerBeat: 500_000 });
    }
    for (let k = 0; k < deduped.length; k++) {
      const seg = deduped[k];
      const cumSec =
        k === 0
          ? 0
          : tempoSegs[k - 1].cumSec +
            ((seg.tick - tempoSegs[k - 1].tick) / tpq) * (tempoSegs[k - 1].usPerBeat / 1_000_000);
      tempoSegs.push({ tick: seg.tick, usPerBeat: seg.usPerBeat, cumSec });
    }
  }

  const tickToSec = (absTick: number): number => {
    const t = Math.max(0, absTick);
    let lo = 0;
    let hi = tempoSegs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (tempoSegs[mid].tick <= t) lo = mid;
      else hi = mid - 1;
    }
    const seg = tempoSegs[lo];
    return seg.cumSec + ((t - seg.tick) / tpq) * (seg.usPerBeat / 1_000_000);
  };

  let tempoBpm = 108;
  if (rawTempoEvents.length > 0) {
    const weighted: Array<{ bpm: number; weightSec: number }> = [];
    let totalWeight = 0;
    for (let k = 0; k < tempoSegs.length; k++) {
      const segStart = tempoSegs[k].tick;
      const segEnd = k + 1 < tempoSegs.length ? tempoSegs[k + 1].tick : lastEndTick;
      const ovStart = Math.max(firstTick, segStart);
      const ovEnd = Math.min(lastEndTick, segEnd);
      if (ovEnd > ovStart) {
        const weightSec = ((ovEnd - ovStart) / tpq) * (tempoSegs[k].usPerBeat / 1_000_000);
        weighted.push({ bpm: 60_000_000 / tempoSegs[k].usPerBeat, weightSec });
        totalWeight += weightSec;
      }
    }
    if (weighted.length > 0 && totalWeight > 0) {
      weighted.sort((a, b) => a.bpm - b.bpm);
      let acc = 0;
      let picked = weighted[weighted.length - 1].bpm;
      for (const entry of weighted) {
        acc += entry.weightSec;
        if (acc >= totalWeight * 0.5) {
          picked = entry.bpm;
          break;
        }
      }
      tempoBpm = Math.max(45, Math.min(200, Math.round(picked)));
    } else {
      const lastSeg = tempoSegs[tempoSegs.length - 1];
      tempoBpm = Math.max(45, Math.min(200, Math.round(60_000_000 / lastSeg.usPerBeat)));
    }
  }
  const secPerBeat = 60 / tempoBpm;

  // Group simultaneous notes within 0.045 beats into clean chords
  const chordEpsTicks = Math.max(1, Math.round(tpq * 0.045));
  const groups: Array<{ tick: number; notes: RawMidiNote[] }> = [];
  for (const rn of allNotes) {
    const t = rn.tick - firstTick;
    const prev = groups[groups.length - 1];
    if (prev && t - prev.tick <= chordEpsTicks) {
      prev.notes.push(rn);
    } else {
      groups.push({ tick: t, notes: [rn] });
    }
    if (groups.length >= MAX_IMPORT_STEPS) break;
  }

  // Check if file has a classic 2-track piano split (one higher average track, one lower)
  const trackAvgs = new Map<number, { sum: number; count: number }>();
  for (const rn of allNotes) {
    const st = trackAvgs.get(rn.trackIdx) ?? { sum: 0, count: 0 };
    st.sum += rn.midi;
    st.count += 1;
    trackAvgs.set(rn.trackIdx, st);
  }
  const activeTracks = Array.from(trackAvgs.entries()).filter(([, v]) => v.count >= 4);
  let bassTrackIdx: number | null = null;
  if (activeTracks.length === 2) {
    const [tA, tB] = activeTracks;
    const avgA = tA[1].sum / tA[1].count;
    const avgB = tB[1].sum / tB[1].count;
    if (Math.abs(avgA - avgB) >= 5) {
      bassTrackIdx = avgA < avgB ? tA[0] : tB[0];
    }
  }

  const steps: ScoreStep[] = [];
  let rollingHarmony = [64, 67, 72, 76];

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const curAbsTick = firstTick + g.tick;
    const nextAbsTick = i + 1 < groups.length ? firstTick + groups[i + 1].tick : curAbsTick + tpq;
    const rawStepSec = tickToSec(nextAbsTick) - tickToSec(curAbsTick);
    const stepSec = Math.max(0.012, Math.min(4.5, rawStepSec));
    const beats = Math.max(0.05, Math.min(8.0, stepSec / secPerBeat));

    // Deduplicate identical 88-key MIDI pitches inside the same chord step (preserving full bass & treble harmonies!)
    const seen = new Set<number>();
    const notes: ScoreNote[] = [];
    for (const rn of g.notes) {
      const clamped = clampMidiToGrandPiano(rn.midi);
      if (seen.has(clamped)) continue;
      seen.add(clamped);
      const hand: 'L' | 'R' =
        bassTrackIdx !== null
          ? rn.trackIdx === bassTrackIdx
            ? 'L'
            : 'R'
          : rn.midi < 60
            ? 'L'
            : 'R';
      const rawDurSec = tickToSec(rn.endTick) - tickToSec(rn.tick);
      const durSec = Math.max(0.08, Math.min(4.5, rawDurSec));
      const durBeats = Math.max(0.15, Math.min(8.0, durSec / secPerBeat));
      notes.push({
        midi: clamped,
        hand,
        vel: Math.max(0.45, Math.min(0.95, rn.vel * (hand === 'L' ? 0.85 : 1.0))),
        durBeats,
        durSec,
      });
    }
    // Enforce zero hand crossings (max(LH) <= min(RH)) so cat arms never cross awkwardly!
    const rhMin = notes.filter((n) => n.hand === 'R').reduce((mn, n) => Math.min(mn, n.midi), 127);
    for (const n of notes) {
      if (n.hand === 'L' && n.midi > rhMin) {
        n.hand = 'R';
      }
    }
    if (!notes.length) continue;

    const harmonyMidis = deriveHarmonyMidis(
      notes.map((n) => n.midi),
      rollingHarmony,
    );
    rollingHarmony = harmonyMidis;

    const maxDurSec = notes.reduce((mx, n) => Math.max(mx, n.durSec ?? 0), 0);
    steps.push({
      beats,
      stepSec,
      notes,
      harmonyMidis,
      phraseEnd: stepSec >= 0.75 || beats >= 1.5 || maxDurSec >= 1.85,
    });
  }

  const cleanFileTitle = fileName.replace(/\.(midi?|kcscore\.json|json)$/i, '').trim().slice(0, 32);
  const title = cleanFileTitle || trackTitle || pt('defaultMidiTitle');
  const customId = sanitizeId(title);

  return {
    id: 'fur-elise',
    customId,
    sourceKind: 'midi',
    title,
    composer: pt('defaultMidiComposer', undefined, { bpm: tempoBpm }),
    tempoBpm,
    timeSig,
    keySignature: 'MIDI',
    steps,
  };
}
