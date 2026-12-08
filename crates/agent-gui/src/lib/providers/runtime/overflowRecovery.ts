import { isOverflowError, readAssistantFromError } from "./overflow";

/**
 * 上下文溢出的一次性恢复：压缩后重发一次。
 *
 * 主会话有自己的一份内联实现（收尾 hook、live 轮、可持久化进度都要按序清理），这一步
 * 抽出来是给**子代理**用——它此前完全没有这条路径，恢复型任务动辄以「超出长度」直接
 * 失败。语义两端一致：同样的输入重发必然再次溢出，所以只重试一次；压缩没成功就把原
 * 错误原样抛出，不能把溢出伪装成别的失败。
 */
export async function runWithOverflowRecovery<T>(params: {
  run: () => Promise<T>;
  /** 尝试压缩；返回 true 表示可以重发，false 表示压缩没成功（原错误照抛）。 */
  compactForOverflow: () => Promise<boolean>;
}): Promise<T> {
  let attempted = false;
  for (;;) {
    try {
      return await params.run();
    } catch (error) {
      if (attempted || !isOverflowError(readAssistantFromError(error))) throw error;
      attempted = true;
      if (!(await params.compactForOverflow())) throw error;
    }
  }
}
