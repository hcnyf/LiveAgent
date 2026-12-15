// crates/agent-ui/src/components/chat/clarify/useClarifySession.ts
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import {
  buildClarifyBackgroundSeed,
  buildClarifyMessages,
  buildClarifyRegenerateSeed,
  CLARIFY_MAX_OFFERED_HISTORY,
  clarifyStreamPreview,
  parseClarifyCompletions,
} from "./clarifyProtocol";
import type { ClarifyCompletion, ClarifyContext, RunClarifyTurn } from "./clarifyTypes";

export type ClarifySessionStatus = "idle" | "asking" | "done" | "error";

/** 回复里解不出任何可用候选时写进 state.error 的哨兵值；面板换成本地化文案。 */
export const CLARIFY_EMPTY_COMPLETIONS_ERROR = "clarify:no-completions";

export type ClarifySessionState = {
  status: ClarifySessionStatus;
  /** 会话起点的用户草稿（面板头部引用展示、候选里区分草稿前缀与续写）。 */
  draftText: string;
  /** 当前这批候选；「换一批」成功后整体替换。 */
  completions: ClarifyCompletion[];
  /** 生成中已能看出的候选文本（逐字增长）；调用结束即清空。 */
  streamingCompletions: string[];
  error: string | null;
  /** true = 本次会话从「上一轮对话」接续（输入框为空模式），draftText 可能为空。 */
  fromContext: boolean;
};

export const EMPTY_CLARIFY_SESSION_STATE: ClarifySessionState = {
  status: "idle",
  draftText: "",
  completions: [],
  streamingCompletions: [],
  error: null,
  fromContext: false,
};

export type ClarifySessionCore = {
  getState(): ClarifySessionState;
  /** 外部（React useSyncExternalStore）订阅状态变化；返回退订函数。 */
  subscribe(listener: () => void): () => void;
  /**
   * 开始一次补全：单次调用直接产出一批候选。
   * `options.background`：输入框为空时用「上一轮对话」推断下一句，而不是续写草稿。
   */
  start(draftText: string, options?: { background?: string }): Promise<void>;
  /** 换一批：带上已给过的候选再请求一次，成功后替换当前候选。 */
  regenerate(): Promise<void>;
  /** 失败后按失败那次的请求原样重发。 */
  retry(): Promise<void>;
  close(): void;
};

/**
 * 补全会话核心（框架无关，便于 node:test 直测）。React hook 只是把 core 的
 * state 镜像进 useSyncExternalStore。一次 start 对应一次会话；close 丢弃全部状态。
 */
export function createClarifySessionCore(
  runTurn: RunClarifyTurn,
  getContext?: () => ClarifyContext | undefined,
): ClarifySessionCore {
  let state: ClarifySessionState = { ...EMPTY_CLARIFY_SESSION_STATE };
  // 种子消息（草稿或上一轮对话）；换一批在它后面附上已给过的候选。
  let seed = "";
  // 本会话里给过的全部候选（按出现顺序，去重）：换一批时整体回传，避免绕回旧答案。
  let offered: string[] = [];
  // 最近一次请求的 user 消息：retry 原样重发。
  let lastRequest = "";
  let controller: AbortController | null = null;
  // 会话代际：每次请求与 close() 各递增一次。在途 ask() 捕获进入时的代际，
  // 之后任何 await 回来先比对——代际变了说明请求已被取代/会话已重置，迟到结果一律丢弃。
  let epoch = 0;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };

  const setState = (patch: Partial<ClarifySessionState>) => {
    state = { ...state, ...patch };
    emit();
  };

  const ask = async (userContent: string) => {
    epoch += 1;
    controller?.abort();
    controller = null;
    lastRequest = userContent;
    const localController = new AbortController();
    controller = localController;
    const currentEpoch = epoch;
    setState({ status: "asking", streamingCompletions: [], error: null });
    // 流式预览要整体判定标记/JSON 前缀，单独累积原始文本、每次全量重算。
    let streamedRaw = "";
    let raw: string;
    try {
      // context 用 getter 取：宿主切工作区后无需重建 core（设计文档「上下文感知」）。
      raw = await runTurn(
        buildClarifyMessages([{ role: "user", content: userContent }], getContext?.()),
        localController.signal,
        (delta) => {
          // 仅当前代际且仍处 asking 态才累积：迟到的 delta 不得写入已清空的预览。
          if (epoch !== currentEpoch || state.status !== "asking") return;
          streamedRaw += delta;
          const preview = clarifyStreamPreview(streamedRaw);
          if (preview.join("\n") !== state.streamingCompletions.join("\n")) {
            setState({ streamingCompletions: preview });
          }
        },
      );
    } catch (error) {
      // 请求已被取代或会话已关闭：旧请求的失败（包括 abort）不落 error 态。
      if (epoch !== currentEpoch) return;
      setState({
        status: "error",
        streamingCompletions: [],
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    } finally {
      if (controller === localController) controller = null;
    }
    if (epoch !== currentEpoch) return;
    const completions = parseClarifyCompletions(raw, state.draftText);
    if (completions.length === 0) {
      // 模型什么都没给（空回复/只有标记/全是改写草稿的条目）：按错误处理，面板露出重试。
      setState({
        status: "error",
        streamingCompletions: [],
        error: CLARIFY_EMPTY_COMPLETIONS_ERROR,
      });
      return;
    }
    for (const completion of completions) {
      if (!offered.includes(completion.text)) offered.push(completion.text);
    }
    offered = offered.slice(-CLARIFY_MAX_OFFERED_HISTORY);
    setState({ status: "done", streamingCompletions: [], completions });
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start(draftText, options) {
      // 新会话重置种子与已给候选；代际递增与在途请求中止统一由 ask() 负责。
      const background = options?.background?.trim() ?? "";
      seed = buildClarifyBackgroundSeed({ draftText, background });
      offered = [];
      setState({
        ...EMPTY_CLARIFY_SESSION_STATE,
        draftText,
        fromContext: background.length > 0,
      });
      return ask(seed);
    },
    regenerate() {
      // 只有拿到过一批候选后才能换批；生成中/失败/未开始都不重开请求。
      if (state.status !== "done" || !seed) return Promise.resolve();
      return ask(buildClarifyRegenerateSeed(seed, offered));
    },
    retry() {
      // 仅 error 态可重试：失败那次的请求原样重发（首批或换一批都适用）。
      if (state.status !== "error" || !lastRequest) return Promise.resolve();
      return ask(lastRequest);
    },
    close() {
      // 代际 +1 在先：在途 ask 的迟到结果（成功或失败）全部作废。
      epoch += 1;
      controller?.abort();
      controller = null;
      seed = "";
      offered = [];
      lastRequest = "";
      state = { ...EMPTY_CLARIFY_SESSION_STATE };
      emit();
    },
  };
}

/** React 包装：useSyncExternalStore 镜像 core 状态；runTurn/context 经 ref 保持最新。 */
export function useClarifySession(
  runTurn: RunClarifyTurn,
  clarifyContext: ClarifyContext | undefined,
): {
  state: ClarifySessionState;
  start: (draftText: string, options?: { background?: string }) => void;
  regenerate: () => void;
  retry: () => void;
  close: () => void;
} {
  // 每次渲染刷新 ref：core 闭包里永远读到最新的宿主执行器，core 本体不必重建。
  const runTurnRef = useRef(runTurn);
  runTurnRef.current = runTurn;
  const contextRef = useRef(clarifyContext);
  contextRef.current = clarifyContext;

  // core 只创建一次：换 identity 会导致订阅丢失与在途会话断裂。
  const coreRef = useRef<ClarifySessionCore | null>(null);
  if (!coreRef.current) {
    coreRef.current = createClarifySessionCore(
      (messages, signal, onDelta) => runTurnRef.current(messages, signal, onDelta),
      () => contextRef.current,
    );
  }
  const core = coreRef.current;

  // subscribe 必须引用稳定，否则 useSyncExternalStore 每渲染重订阅。
  const subscribe = useCallback((listener: () => void) => core.subscribe(listener), [core]);
  const state = useSyncExternalStore(subscribe, core.getState);

  // 动作返回 void：错误已由 core 落进 state.error，Promise 无需调用方续接。
  const start = useCallback(
    (draftText: string, options?: { background?: string }) => void core.start(draftText, options),
    [core],
  );
  const regenerate = useCallback(() => void core.regenerate(), [core]);
  const retry = useCallback(() => void core.retry(), [core]);
  const close = useCallback(() => core.close(), [core]);

  // 卸载即丢弃：宿主已在 close()/切会话路径显式关会话，这里兜底纯卸载路径——
  // core.close() 里的 AbortController 贯穿到在途请求。coreRef 稳定，cleanup 只跑一次。
  useEffect(() => {
    return () => coreRef.current?.close();
  }, []);

  return { state, start, regenerate, retry, close };
}
