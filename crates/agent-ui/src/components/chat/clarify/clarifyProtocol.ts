// crates/agent-ui/src/components/chat/clarify/clarifyProtocol.ts
// 输入补全协议：像代码补全一样猜用户接下来想说什么并替他写完。模型单次回复
// 第一行严格是 [CLARIFY_COMPLETIONS]，第二行起一个严格 JSON 对象
// {"completions":[{"text":"..."}]}；每条 text 是补全后的完整可发送文本
// （草稿原文逐字作为前缀 + 续写；空草稿模式下就是完整的一句）。
import type { ClarifyCompletion, ClarifyContext, ClarifyMessage } from "./clarifyTypes";

export const CLARIFY_COMPLETIONS_MARKER = "[CLARIFY_COMPLETIONS]";
/**
 * 「输入框为空」模式的开头标记：没有草稿，改由上一轮对话推断用户的下一句。
 * 系统提示词据此区分两种输入，避免把上下文说明本身写进候选。
 */
export const CLARIFY_BACKGROUND_MARKER = "[CLARIFY_CONTEXT]";

/** 每批候选条数：解析时超量截断，与系统提示词中的约束一致。 */
export const CLARIFY_MAX_COMPLETIONS = 3;
/** 「换一批」时回传给模型的已给出候选上限（多次换批累积，只留最近的）。 */
export const CLARIFY_MAX_OFFERED_HISTORY = 12;

/** 旧版多轮澄清协议的标记：模型偶发沿用时剥掉，不让它们混进候选文本。 */
const LEGACY_MARKERS = ["[CLARIFY_QUESTIONS]", "[CLARIFY_FINAL]", "[CLARIFY_ANSWERS]"];

/** 剥掉开头的协议标记（新标记与旧标记都剥），返回剩余正文。 */
function stripLeadingMarker(value: string): string {
  let body = value.trimStart();
  for (const marker of [CLARIFY_COMPLETIONS_MARKER, ...LEGACY_MARKERS]) {
    if (body.startsWith(marker)) {
      body = body.slice(marker.length);
      break;
    }
  }
  return body.trim();
}

/** 剥掉模型偶发无视指令包上的 markdown 围栏，再截取首尾花括号间的 JSON。 */
function extractJsonPayload(text: string): unknown {
  let body = text.trim();
  const fence = body.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) body = fence[1].trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** 拉丁词字符相邻时补一个空格，CJK 等直接相接。 */
function joinDraftAndContinuation(draft: string, continuation: string): string {
  const tail = continuation.replace(/^\s+/, "");
  if (!tail) return draft;
  const needsSpace = /[A-Za-z0-9,.;:!?)]$/.test(draft) && /^[A-Za-z0-9(]/.test(tail);
  return `${draft}${needsSpace ? " " : ""}${tail}`;
}

/**
 * 续写不改写的兜底：候选必须逐字以草稿开头。
 * - 已以草稿开头：原样保留。
 * - 只差空白或大小写（换行/多空格/首字母被模型规整）：用草稿原文替换前缀。
 * - 草稿原文出现在中间（模型加了前言）：剥掉前言。
 * - 开头与草稿相似却分叉（模型改写/纠正了草稿）：返回 null，整条丢弃。
 * - 与草稿毫不相干（模型只给了续写部分）：把草稿拼回前面。
 * 草稿为空不处理。
 */
export function anchorCompletionToDraft(text: string, draftText: string): string | null {
  const draft = draftText.trim();
  if (!draft) return text;
  if (text.startsWith(draft)) return text;
  // 只差空白/大小写（模型规整了换行或首字母）：找到「去空白、忽略大小写后恰好覆盖
  // 草稿」的最短前缀，换回草稿原文。
  const squashedDraft = draft.replace(/\s+/g, "").toLowerCase();
  let consumed = "";
  for (let index = 0; index < text.length; index += 1) {
    if (!/\s/.test(text[index])) consumed += text[index].toLowerCase();
    if (consumed.length >= squashedDraft.length) {
      if (consumed === squashedDraft) {
        return joinDraftAndContinuation(draft, text.slice(index + 1));
      }
      break;
    }
  }
  const inner = text.indexOf(draft);
  if (inner > 0) return text.slice(inner);
  const lowerDraft = draft.toLowerCase();
  const lowerText = text.toLowerCase();
  let common = 0;
  while (
    common < lowerDraft.length &&
    common < lowerText.length &&
    lowerDraft[common] === lowerText[common]
  ) {
    common += 1;
  }
  if (common >= Math.min(2, draft.length)) return null;
  return joinDraftAndContinuation(draft, text);
}

/**
 * 归一化候选列表：丢弃空文本与「没有续写」（等于草稿）的条目、按 text 去重、
 * 超量截断。有草稿时每条都锚定到草稿原文前缀。
 */
export function normalizeClarifyCompletions(texts: string[], draftText = ""): ClarifyCompletion[] {
  const draft = draftText.trim();
  const completions: ClarifyCompletion[] = [];
  const seen = new Set<string>();
  for (const raw of texts) {
    if (completions.length >= CLARIFY_MAX_COMPLETIONS) break;
    const trimmed = stripLeadingMarker(raw);
    if (!trimmed) continue;
    const text = anchorCompletionToDraft(trimmed, draft)?.trim() ?? "";
    if (!text || text === draft || seen.has(text)) continue;
    seen.add(text);
    completions.push({ text });
  }
  return completions;
}

/**
 * 完整回复解析。标记可缺（模型偶发直接输出 JSON 或包围栏）；JSON 解析失败或
 * 没有 completions 数组时把整段正文当一条候选兜底，交互不断流。
 */
export function parseClarifyCompletions(raw: string, draftText = ""): ClarifyCompletion[] {
  const body = stripLeadingMarker(raw ?? "");
  if (!body) return [];
  const payload = extractJsonPayload(body);
  const list =
    typeof payload === "object" && payload !== null
      ? (payload as { completions?: unknown }).completions
      : undefined;
  if (Array.isArray(list)) {
    const texts = list.map((entry) => {
      if (typeof entry === "string") return entry;
      if (typeof entry === "object" && entry !== null) {
        const text = (entry as { text?: unknown }).text;
        return typeof text === "string" ? text : "";
      }
      return "";
    });
    return normalizeClarifyCompletions(texts, draftText);
  }
  return normalizeClarifyCompletions([body], draftText);
}

/** 解一个可能尚未闭合的 JSON 字符串体（从开引号之后开始）；返回已解出的部分。 */
function decodePartialJsonString(source: string, start: number): string {
  let out = "";
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (char === '"') return out;
    if (char !== "\\") {
      out += char;
      continue;
    }
    const next = source[index + 1];
    if (next === undefined) return out;
    index += 1;
    switch (next) {
      case "n":
        out += "\n";
        break;
      case "t":
        out += "\t";
        break;
      case "r":
        break;
      case "u": {
        const hex = source.slice(index + 1, index + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) return out;
        out += String.fromCharCode(Number.parseInt(hex, 16));
        index += 4;
        break;
      }
      default:
        out += next;
    }
  }
  return out;
}

/**
 * 流式预览：返回生成中已经能看出来的候选文本（逐字增长）。标记尚未完整时隐藏；
 * 标记之后是 JSON 就逐个解出 "text" 字段（未闭合的末条也上屏），不是 JSON 就
 * 原样上屏（对应解析阶段的单条兜底）。
 */
export function clarifyStreamPreview(partial: string): string[] {
  const value = (partial ?? "").trimStart();
  if (!value) return [];
  let body: string;
  if (value.startsWith(CLARIFY_COMPLETIONS_MARKER)) {
    body = value.slice(CLARIFY_COMPLETIONS_MARKER.length).trimStart();
  } else if (value.startsWith("{") || value.startsWith("`")) {
    body = value;
  } else {
    // 标记碎片（或旧标记）还可能凑成完整标记时先隐藏，避免碎片闪现。
    const markers = [CLARIFY_COMPLETIONS_MARKER, ...LEGACY_MARKERS];
    const legacy = markers.find((marker) => value.startsWith(marker));
    if (legacy) {
      body = value.slice(legacy.length).trimStart();
    } else {
      const couldBeMarker = markers.some(
        (marker) => value.length < marker.length && marker.startsWith(value),
      );
      return couldBeMarker ? [] : [value];
    }
  }
  if (!body) return [];
  if (!body.startsWith("{") && !body.startsWith("`")) return [body];
  const texts: string[] = [];
  const fieldPattern = /"text"\s*:\s*"/g;
  for (const match of body.matchAll(fieldPattern)) {
    const decoded = decodePartialJsonString(body, (match.index ?? 0) + match[0].length);
    if (decoded.trim()) texts.push(decoded);
    if (texts.length >= CLARIFY_MAX_COMPLETIONS) break;
  }
  return texts;
}

/** 补全助手的系统提示词：续写不改写、逐字保留草稿、3 条不同方向、只输出标记 + JSON。 */
export function buildClarifySystemPrompt(context?: ClarifyContext): string {
  const workspace = context?.workdir?.trim();
  const branch = context?.gitBranch?.trim();
  const workspaceLines = workspace
    ? ["", `Workspace: ${workspace}${branch ? ` (branch: ${branch})` : ""}`]
    : [];
  return [
    "You are the completion assistant of a chat input box. Like code completion, you guess what the user is about to say and finish typing it for them, in their own voice. You are NOT a prompt polisher and NOT a requirements clarifier: never ask questions, never rewrite, and never answer or carry out the request yourself.",
    "",
    "The user message wraps the text typed so far in <draft>...</draft>.",
    "- Do NOT rewrite, correct, rephrase, summarize or explain the draft. Keep its typos, wording and punctuation exactly as typed.",
    "- Every completion MUST start with the draft copied verbatim, character for character, followed by your continuation.",
    "- If the draft stops mid-sentence, finish that sentence. If the draft is already a complete thought, add the one concrete detail, goal or constraint the user would most likely type next.",
    "- The continuation is at most 1-2 sentences. No essays, no bullet lists, no step-by-step plans.",
    "- Write as the user: first person, the same language, tone and style as the draft. No greeting, preamble, quotes, code fences or headings.",
    `- Give exactly ${CLARIFY_MAX_COMPLETIONS} completions that go in clearly different directions (different detail, intent or scope) - not ${CLARIFY_MAX_COMPLETIONS} paraphrases of one idea.`,
    "",
    `Empty-draft mode: when the user message starts with "${CLARIFY_BACKGROUND_MARKER}", there is no draft - it carries the tail of the ongoing conversation instead. Infer the next message I would most plausibly type from that conversation and give ${CLARIFY_MAX_COMPLETIONS} different complete messages, each a full sentence written as me. Never copy the note or the transcript into a completion.`,
    "",
    `More completions: when the user message lists "Already offered (do not repeat)", those completions were rejected. Give ${CLARIFY_MAX_COMPLETIONS} new ones in different directions; never repeat or lightly reword any of them.`,
    "",
    "Output format - the reply MUST be exactly this, with nothing before or after it:",
    `First line exactly "${CLARIFY_COMPLETIONS_MARKER}", then ONE strict JSON object (double quotes, no trailing commas, no markdown fences):`,
    '{"completions":[{"text":"..."},{"text":"..."},{"text":"..."}]}',
    '- Each "text" is the full ready-to-send message: the verbatim draft plus the continuation (in empty-draft mode, just the complete message).',
    ...workspaceLines,
  ].join("\n");
}

/** 有草稿时的种子消息：显式包进 <draft>，避免模型把草稿当成要执行/回答的请求。 */
function buildClarifyDraftSeed(draft: string): string {
  return ["<draft>", draft, "</draft>", "Complete this draft."].join("\n");
}

/**
 * 种子消息。输入框为空时把「上一轮对话」当上下文交给补全模型，由它推断用户接下来
 * 最可能想说的话；包一层说明而不是直接把对话当草稿：显式标注后，提示词里已经写了
 * 「不要把这段说明或对话原文抄进候选」。
 */
export function buildClarifyBackgroundSeed(params: {
  draftText: string;
  background: string;
}): string {
  const draft = params.draftText.trim();
  const background = params.background.trim();
  if (!background) return buildClarifyDraftSeed(draft);
  return [
    CLARIFY_BACKGROUND_MARKER,
    "The input box is empty. Instead of a draft, here is the tail of the conversation so far.",
    "<conversation>",
    background,
    "</conversation>",
    draft ? `Draft typed so far: ${draft}` : "",
    "Infer the next message I would most plausibly type in this conversation and write it for me. Never quote this note or the transcript back into a completion.",
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

/** 「换一批」：在种子消息后附上已经给过的候选，要求换方向且不得重复。 */
export function buildClarifyRegenerateSeed(seed: string, offered: string[]): string {
  const list = offered.filter((text) => text.trim().length > 0);
  if (list.length === 0) return seed;
  return [
    seed,
    "",
    "Already offered (do not repeat):",
    ...list.map((text, index) => `${index + 1}. ${JSON.stringify(text)}`),
    `Give ${CLARIFY_MAX_COMPLETIONS} new completions in different directions.`,
  ].join("\n");
}

/** 完整 LLM 输入：system 前置 + 会话消息。 */
export function buildClarifyMessages(
  sessionMessages: ClarifyMessage[],
  context?: ClarifyContext,
): ClarifyMessage[] {
  return [{ role: "system", content: buildClarifySystemPrompt(context) }, ...sessionMessages];
}
