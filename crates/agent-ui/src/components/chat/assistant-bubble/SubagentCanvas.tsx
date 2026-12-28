import {
  useBackgroundSubagents,
  useSubagentDetailOpener,
  useSubagentRunDetail,
} from "@liveagent/adapters/assistantBubble";
import { formatElapsedTime } from "@liveagent/ui/components/chat/AssistantWorkTrace";
import {
  Bot,
  ChevronDown,
  ChevronUp,
  Loader2,
  Maximize2,
  Minus,
  Plus,
} from "@liveagent/ui/components/IconSet";
import { useLocale } from "@liveagent/ui/i18n/index";
import {
  clampSubagentCanvasScale,
  collectSubagentCanvasGroupsFromBlocks,
  layoutSubagentCanvas,
  SUBAGENT_CANVAS_METRICS,
  SUBAGENT_CANVAS_SCALE_STEP,
  type SubagentCanvasBlockList,
  type SubagentCanvasGroup,
  type SubagentCanvasLookupEntry,
  type SubagentCanvasNode,
  type SubagentCanvasRect,
  type SubagentCanvasStatus,
  subagentCanvasStructureKeyFromBlocks,
} from "@liveagent/ui/lib/chat/subagentCanvas";
import type { UiRound } from "@liveagent/ui/lib/chat/uiMessages";
import { cn } from "@liveagent/ui/lib/shared/utils";
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/**
 * 子代理画布（图 1）：父节点（主会话）在左，子代理节点在右、上下等距排开，折线相连。
 *
 * 为什么在会话里画一块画布而不是继续用竖排父子树：并行 fan-out 时竖排列表会把
 * 「同一次调用的 N 个子代理」摊成 N 行，看不出它们属于同一个父节点。画布把父子关系
 * 变成空间关系，一眼能看出是几个分支。
 *
 * 交互取舍：只做缩放（滚轮 Ctrl/⌘ + 工具栏），不做节点拖动——节点自动布局已经够用，
 * 拖动会引入位置持久化与碰撞问题，收益不成正比。
 */

type SubagentCanvasLookup = ReadonlyMap<string, SubagentCanvasLookupEntry>;

const SubagentCanvasLookupContext = createContext<SubagentCanvasLookup | null>(null);

export const SubagentCanvasLookupProvider = SubagentCanvasLookupContext.Provider;

/** 组内卡片查自己在画布上的位置；查不到（WebUI / 非子代理）就退回旧渲染。 */
export function useSubagentCanvasLookup() {
  return useContext(SubagentCanvasLookupContext);
}

/**
 * 由「若干段块」算出画布查表。
 *
 * 两端口径：agent-ui 的 `AssistantTurnContent` 拿 `UiRound[]`，桌面端转录
 * （`agent-gui` 的 `AssistantBubbleUnit`）拿已经分组的 `GroupedRoundBlock[]`——后者不经过
 * `UiRound`，必须单独提供入口，否则只有 WebUI/共享视图会出画布、桌面端仍是旧父子树。
 */
export function useSubagentCanvasLookupFromBlocks(
  blockLists: readonly SubagentCanvasBlockList[],
): SubagentCanvasLookup | null {
  const openDetail = useSubagentDetailOpener();
  const structureKey = useMemo(
    () => subagentCanvasStructureKeyFromBlocks(blockLists),
    [blockLists],
  );
  const blockListsRef = useRef(blockLists);
  blockListsRef.current = blockLists;
  return useMemo(
    () =>
      openDetail && structureKey
        ? collectSubagentCanvasGroupsFromBlocks(blockListsRef.current)
        : null,
    [openDetail, structureKey],
  );
}

export function useSubagentCanvasLookupFromRounds(
  rounds: readonly UiRound[],
): SubagentCanvasLookup | null {
  const blockLists = useMemo(() => rounds.map((round) => round.blocks), [rounds]);
  return useSubagentCanvasLookupFromBlocks(blockLists);
}

export function SubagentCanvas(props: {
  group: SubagentCanvasGroup;
  readOnly?: boolean;
  redactToolContent?: boolean;
}) {
  const { group, readOnly = false, redactToolContent = false } = props;
  const { t } = useLocale();
  const layout = useMemo(() => layoutSubagentCanvas(group.nodes.length), [group.nodes.length]);
  const [scale, setScale] = useState(1);
  const [collapsed, setCollapsed] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const openDetail = useSubagentDetailOpener();
  // 后台 run 不挂在轮次上：轮次的停止按钮够不到，这里单独给一个入口。
  const background = useBackgroundSubagents();
  // 历史卡片是「已派发」快照，持久化里没有运行态；批次还在跑时靠登记表恢复。
  const coveredParentIds = group.parentToolCallIds ?? [group.parentToolCallId];
  const anyParentBackgroundRunning = coveredParentIds.some((id) =>
    background.runningParentToolCallIds.has(id),
  );

  // React 的 onWheel 是 passive 的，preventDefault 会被忽略；缩放必须走原生监听。
  useEffect(() => {
    if (collapsed) return;
    const element = scrollRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setScale((current) =>
        clampSubagentCanvasScale(
          current + (event.deltaY < 0 ? 1 : -1) * SUBAGENT_CANVAS_SCALE_STEP,
        ),
      );
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [collapsed]);

  const zoom = (direction: 1 | -1) =>
    setScale((current) =>
      clampSubagentCanvasScale(current + direction * SUBAGENT_CANVAS_SCALE_STEP),
    );

  const canInteract = Boolean(openDetail) && !readOnly && !redactToolContent;

  return (
    <div
      className="rounded-xl border border-border/60 bg-foreground/[0.02]"
      data-subagent-canvas=""
    >
      <div
        className={cn(
          "flex items-center gap-1.5 px-3 text-xs font-medium text-foreground/85",
          collapsed ? "py-1.5" : "pt-2",
        )}
      >
        <Bot className="size-3 shrink-0 text-foreground/50" />
        <span className="min-w-0 truncate">{t("chat.tool.subagentGroup")}</span>
        <span className="shrink-0 text-muted-foreground/70">
          {t("chat.tool.subagentGroupCount").replace("{count}", String(group.nodes.length))}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {background.running > 0 ? (
            <button
              type="button"
              onClick={background.stopAll}
              className={cn(
                "shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-tiny font-normal",
                "text-muted-foreground/70 transition-colors hover:bg-destructive/10 hover:text-destructive",
              )}
            >
              {t("chat.tool.subagentBackgroundStop").replace("{count}", String(background.running))}
            </button>
          ) : null}
          <button
            type="button"
            aria-expanded={!collapsed}
            data-subagent-canvas-toggle=""
            onClick={() => setCollapsed((current) => !current)}
            className={cn(
              "inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-tiny font-normal",
              "text-muted-foreground/80 transition-colors hover:bg-foreground/[0.06] hover:text-foreground",
            )}
          >
            {collapsed ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />}
            {collapsed ? t("chat.subagentResultsExpand") : t("chat.subagentResultsCollapse")}
          </button>
        </div>
      </div>
      {collapsed ? null : (
        <>
          <div
            ref={scrollRef}
            className="overflow-auto px-1 py-1"
            style={{ maxHeight: SUBAGENT_CANVAS_METRICS.childHeight * 3 + 40 }}
          >
            <div
              style={{
                width: layout.width * scale,
                height: layout.height * scale,
              }}
            >
              <div
                className="relative"
                style={{
                  width: layout.width,
                  height: layout.height,
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                }}
              >
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 text-foreground/15"
                  width={layout.width}
                  height={layout.height}
                >
                  {layout.edges.map((path, index) => (
                    <path
                      // 边与子节点一一对应；key 用子节点 key 保持稳定。
                      key={group.nodes[index]?.key ?? index}
                      d={path}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1}
                      strokeLinecap="round"
                    />
                  ))}
                </svg>
                <ParentNode
                  rect={layout.parent}
                  running={anyParentBackgroundRunning || group.nodes.some(isRunningNode)}
                />
                {group.nodes.map((node, index) => (
                  <SubagentNode
                    key={node.key}
                    node={node}
                    rect={layout.children[index] ?? layout.children[0]}
                    clickable={canInteract}
                    backgroundRunning={background.runningParentToolCallIds.has(
                      node.parentToolCallId,
                    )}
                    onOpen={openDetail}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/50 px-3 py-1.5">
            <span className="min-w-0 truncate text-tiny text-muted-foreground/70">
              {canInteract ? t("chat.tool.subagentCanvasHint") : null}
            </span>
            <div className="flex shrink-0 items-center gap-0.5">
              <CanvasIconButton label={t("chat.tool.subagentZoomOut")} onClick={() => zoom(-1)}>
                <Minus className="size-3" />
              </CanvasIconButton>
              <span className="min-w-9 text-center text-tiny tabular-nums text-muted-foreground/80">
                {Math.round(scale * 100)}%
              </span>
              <CanvasIconButton label={t("chat.tool.subagentZoomIn")} onClick={() => zoom(1)}>
                <Plus className="size-3" />
              </CanvasIconButton>
              <CanvasIconButton
                label={t("chat.tool.subagentZoomReset")}
                onClick={() => setScale(1)}
              >
                <Maximize2 className="size-3" />
              </CanvasIconButton>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function CanvasIconButton(props: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      className={cn(
        "flex size-5 cursor-pointer items-center justify-center rounded-md text-muted-foreground/70",
        "transition-colors hover:bg-foreground/[0.06] hover:text-foreground/85",
      )}
    >
      {props.children}
    </button>
  );
}

function ParentNode(props: { rect: SubagentCanvasRect; running: boolean }) {
  const { t } = useLocale();
  const { rect } = props;
  return (
    <div
      className="absolute flex items-center gap-2 rounded-lg border border-border/60 bg-foreground/[0.03] px-2.5"
      style={rectStyle(rect)}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06]">
        <Bot className="size-3.5 text-foreground/70" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-xs font-medium text-foreground/85">
          {t("chat.tool.subagentCanvasParent")}
        </span>
        <span className="truncate text-tiny text-muted-foreground/70">
          {props.running
            ? t("chat.tool.subagentCanvasParentRunning")
            : t("chat.tool.subagentCanvasParentIdle")}
        </span>
      </span>
    </div>
  );
}

function SubagentNode(props: {
  node: SubagentCanvasNode;
  rect: SubagentCanvasRect;
  clickable: boolean;
  /** 所属批次仍在后台运行（历史快照本身不带运行态）。 */
  backgroundRunning?: boolean;
  onOpen?: (target: {
    agentId: string;
    parentToolCallId: string;
    agentIndex: number;
    index: number;
    name: string;
    prompt: string;
  }) => void;
}) {
  const { node, rect, clickable, onOpen, backgroundRunning = false } = props;
  const { t } = useLocale();
  // 批次在跑 = 节点可能还在跑；已完成的节点由 detail 的真实状态覆盖。
  const running = isRunningNode(node) || backgroundRunning;
  const { detail } = useSubagentRunDetail({
    agentId: node.agentId,
    parentToolCallId: node.parentToolCallId,
    agentIndex: node.index - 1,
    // 批次在跑就轮询：已完成节点的真实状态会由 detail 覆盖，批次结束后整组停表。
    active: running,
  });
  const now = useNow(running);
  // 终态优先：节点快照（卡片结果）已经落定时，别让过期的 running 详情盖住它。
  const detailStatus = normalizeStatus(detail?.status, running ? "running" : node.status);
  const nodeStatus = normalizeStatus(node.status, running ? "running" : "running");
  const status =
    detailStatus === "completed" || detailStatus === "failed" || detailStatus === "cancelled"
      ? detailStatus
      : nodeStatus === "completed" || nodeStatus === "failed" || nodeStatus === "cancelled"
        ? nodeStatus
        : detailStatus;
  const rounds = detail?.rounds ?? node.rounds;
  const toolCalls = detail?.toolCalls ?? node.toolCalls;
  const elapsedMs =
    status === "running"
      ? detail?.startedAt !== undefined
        ? Math.max(0, now - detail.startedAt)
        : undefined
      : (detail?.durationMs ?? undefined);
  const elapsed = elapsedMs === undefined ? "" : formatElapsedTime(elapsedMs);

  const content = (
    <>
      <span className="flex min-w-0 items-center gap-1">
        <span className="shrink-0 font-mono text-tiny text-muted-foreground/60">
          #{node.labelIndex ?? node.index}
        </span>
        <span className="min-w-0 truncate text-xs font-medium text-foreground/90">
          {node.name || t("chat.tool.subagentUnnamed")}
        </span>
        <span
          className={cn(
            "ml-auto flex shrink-0 items-center gap-1 text-tiny",
            status === "failed" ? "text-[hsl(var(--chat-error))]" : "text-muted-foreground/70",
          )}
        >
          {status === "running" ? <Loader2 className="size-2.5 animate-spin" /> : null}
          {statusLabel(status, t)}
        </span>
      </span>
      <span className="line-clamp-2 text-tiny leading-1p5 text-foreground/75">
        {node.task || t("chat.tool.subagentNoTask")}
      </span>
      <span className="mt-auto flex items-center gap-2 text-tiny text-muted-foreground/60">
        <span>{t("chat.tool.subagentToolCalls").replace("{count}", String(toolCalls))}</span>
        {rounds > 0 ? (
          <span>{t("chat.tool.subagentRounds").replace("{count}", String(rounds))}</span>
        ) : null}
        {status === "running" ? <span>{t("chat.tool.subagentThinking")}</span> : null}
        {elapsed ? <span className="tabular-nums">{elapsed}</span> : null}
      </span>
    </>
  );

  const className = cn(
    "absolute flex flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors",
    "border-border/60 bg-background/60",
    clickable
      ? "cursor-pointer hover:border-foreground/25 hover:bg-background/80"
      : "cursor-default",
    status === "failed" && "border-destructive/40",
  );

  if (!clickable || !onOpen) {
    return (
      <div className={className} style={rectStyle(rect)}>
        {content}
      </div>
    );
  }

  // 节点只展示两行任务：悬停给出完整任务，免得为了看全文案去开详情。
  return (
    <button
      type="button"
      className={className}
      style={rectStyle(rect)}
      title={node.task}
      onClick={() =>
        onOpen({
          agentId: node.agentId,
          parentToolCallId: node.parentToolCallId,
          agentIndex: node.index - 1,
          index: node.index,
          name: node.name,
          prompt: node.task,
        })
      }
    >
      {content}
    </button>
  );
}

function rectStyle(rect: SubagentCanvasRect): CSSProperties {
  return { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
}

function isRunningNode(node: SubagentCanvasNode) {
  return node.status === "running";
}

function normalizeStatus(value: unknown, fallback: SubagentCanvasStatus): SubagentCanvasStatus {
  switch (value) {
    case "running":
      return "running";
    case "completed":
    case "complete":
    case "succeeded":
      return "completed";
    case "failed":
    case "error":
      return "failed";
    case "cancelled":
    case "canceled":
    case "aborted":
      return "cancelled";
    default:
      return fallback;
  }
}

function statusLabel(status: SubagentCanvasStatus, t: (key: string) => string) {
  switch (status) {
    case "completed":
      return t("chat.tool.subagentStatusCompleted");
    case "failed":
      return t("chat.tool.subagentStatusFailed");
    case "cancelled":
      return t("chat.tool.subagentStatusCancelled");
    case "dispatched":
      return t("chat.tool.subagentStatusDispatched");
    default:
      return t("chat.tool.subagentStatusRunning");
  }
}

/** 运行中的节点按秒刷新「已用时」；结束时停表。 */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}
