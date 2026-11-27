/**
 * 「后台任务」面板里的一个运行中子代理。
 *
 * 数据来自宿主适配器：桌面端从后台批次登记表 + 子代理运行态拼出来（名字/角色/
 * 起始时间都在 store 里），WebUI 没有这份运行态，返回空列表。
 */
export type BackgroundSubagentTask = {
  parentToolCallId: string;
  /** 0 基，与运行态对齐。 */
  agentIndex: number;
  /** 1 基展示序号。 */
  index: number;
  agentId: string;
  name: string;
  role?: string;
  prompt?: string;
  startedAt?: number;
};
