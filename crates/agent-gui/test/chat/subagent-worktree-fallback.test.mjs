import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function readSource(relative) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

test("worktree unavailable degrades to readonly instead of failing the whole run", () => {
  const run = readSource("../../src/lib/subagents/run.ts");
  // 只对「前置条件不满足」的 worktree_unavailable 降级；其它 git 失败照常上报。
  assert.match(run, /message\.includes\("worktree_unavailable"\)/);
  assert.match(run, /effectiveMode = "readonly"/);
  assert.match(run, /worktreeStatusError = message/);
  assert.match(run, /childTools = env\.readonlyTools/);
  // 报告必须写实际执行模式，父会话才知道没有可合并的改动。
  assert.match(run, /mode: effectiveMode/);
  assert.match(run, /applyPolicy: effectiveMode === "worktree"/);
  assert.match(run, /worktree unavailable: ran read-only/);
  // 子代理的提示词也要按只读契约构造，否则它会尝试写文件然后一路报错。
  assert.match(run, /mode: effectiveMode, applyPolicy: "none", allowedOutputPaths: \[\]/);
});

test("the worktree preflight uses a temporary repository in non-git workspaces", () => {
  const rust = readSource("../../src-tauri/src/commands/workspace/subagent_worktree.rs");
  assert.match(rust, /fn prepare_repository_root/);
  assert.match(rust, /not a git repository/);
  // 已有仓库：不初始化，原样返回（temporary_repo = false）。
  assert.match(rust, /Ok\(\(canonicalize_existing_dir\(&raw, "git repo root"\)\?, false\)\)/);
  // 空目录 / 非空无仓库：临时 init + 空提交（worktree 需要 HEAD）。
  assert.match(rust, /run_git\(requested_workdir, &\["init"\]\)/);
  assert.match(rust, /"--allow-empty"/);
  // 非空目录：把工作区快照进临时仓库（任务结束删掉），但排除依赖与构建产物。
  assert.match(rust, /TEMPORARY_REPO_EXCLUDES/);
  assert.match(rust, /node_modules\//);
  assert.match(rust, /run_git\(requested_workdir, &\["add", "-A"\]\)/);
  // 临时仓库在清理时删除 `.git`。
  assert.match(rust, /fn remove_temporary_repository/);
  assert.match(rust, /temporary_repo_removed/);
  // 没有工作区目录（临时会话）：明确不可用。
  assert.match(rust, /has no workspace directory/);
});
