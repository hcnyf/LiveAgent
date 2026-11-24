/** 点画布节点时交给宿主的信息：右侧 dock 据此开一个子代理详情 tab。 */
export type SubagentDetailTarget = {
  agentId: string;
  parentToolCallId: string;
  /** 0 基，与运行态对齐。 */
  agentIndex: number;
  /** 1 基展示序号。 */
  index: number;
  name: string;
  prompt: string;
};

/** dock 上已打开的子代理详情 tab（宿主状态 → dock 渲染）。 */
export type SubagentDetailTabView = SubagentDetailTarget & { id: string };
