use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

use crate::runtime::platform::strip_windows_verbatim_prefix;
use crate::runtime::process::configure_child_process_group;

fn git_command(cwd: &Path) -> Command {
    let mut command = Command::new("git");
    command.current_dir(cwd);
    configure_child_process_group(&mut command);
    command
}

const DEFAULT_MAX_DIFF_CHARS: usize = 20_000;
const MAX_DIFF_CHARS: usize = 80_000;
const CREATE_WORKTREE_MAX_ATTEMPTS: usize = 8;
/// worktree 目录名直接决定 worktree 里每个文件的完整路径长度（经典 Win32 路径上限
/// 260），而分支名只占主仓 `.git` 下的一条 ref，长一点无所谓。所以目录名只取标签的
/// 短前缀 + 唯一后缀：唯一性由后缀（毫秒 + uuid）保证，前缀只为人眼可辨。标签本身
/// 是 `<agent>-<index>-<callId>-<sessionId>`，短前缀拿到的正是最有信息量的 agent 名。
const WORKTREE_DIR_LABEL_MAX_CHARS: usize = 24;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeCreateResponse {
    repo_root: String,
    worktree_root: String,
    workdir: String,
    branch_name: String,
    /// 这个仓库是本次为了跑隔离任务临时 `git init` 出来的：任务结束要把它删掉，
    /// 不能在用户的工作区里留下一个空仓库。
    temporary_repo: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeStatusResponse {
    changed: bool,
    status: String,
    diff_stat: String,
    diff: String,
    diff_truncated: bool,
    untracked_files: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeApplyResponse {
    applied: bool,
    changed: bool,
    status: String,
    patch_bytes: usize,
    skipped_reason: Option<String>,
    apply_method: Option<String>,
    fallback_reason: Option<String>,
    copied_files: Vec<String>,
    deleted_files: Vec<String>,
    conflict_files: Vec<String>,
}

#[derive(Debug)]
struct FileCopyFallbackResult {
    copied_files: Vec<String>,
    deleted_files: Vec<String>,
    conflict_files: Vec<String>,
    already_applied_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeCreateInput {
    pub workdir: String,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeStatusInput {
    pub worktree_root: String,
    pub max_diff_chars: Option<usize>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeApplyInput {
    pub parent_workdir: String,
    pub worktree_root: String,
    /// 会话检查点上下文:apply 修改父工作区前对受影响路径捕获父侧前像。
    /// 缺省(None)不捕获。worktree 子代理自身的临时工作区不参与检查点,
    /// 只有合并回父工作区这一步才是可回退的真实变更。
    pub checkpoint: Option<super::checkpoint::CheckpointCtx>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeCleanupInput {
    pub worktree_root: String,
    pub branch_name: Option<String>,
    pub dry_run: Option<bool>,
    pub force: Option<bool>,
    pub delete_branch: Option<bool>,
    /// 临时仓库根目录：仅当 `temporary_repo` 为真时在清理完成后删除它的 `.git`。
    pub repo_root: Option<String>,
    pub temporary_repo: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeCleanupTarget {
    pub run_id: Option<String>,
    pub worktree_root: String,
    pub branch_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeCleanupItem {
    pub run_id: Option<String>,
    pub worktree_root: String,
    pub branch_name: Option<String>,
    pub removed: bool,
    pub branch_deleted: bool,
    /// 临时仓库的 `.git` 是否已随后清除。
    pub temporary_repo_removed: bool,
    pub skipped_reason: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentWorktreeCleanupBatchResponse {
    pub cleaned_count: usize,
    pub branch_deleted_count: usize,
    pub skipped_count: usize,
    pub failed_count: usize,
    pub items: Vec<SubagentWorktreeCleanupItem>,
}

fn run_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let output = git_command(cwd)
        .args(args)
        .output()
        .map_err(|err| format!("failed to run git: {err}"))?;

    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_string());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let message = if stderr.is_empty() { stdout } else { stderr };
    Err(if message.is_empty() {
        format!("git exited with status {}", output.status)
    } else {
        message
    })
}

fn run_git_raw(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let output = git_command(cwd)
        .args(args)
        .output()
        .map_err(|err| format!("failed to run git: {err}"))?;

    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).to_string());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let message = if stderr.is_empty() { stdout } else { stderr };
    Err(if message.is_empty() {
        format!("git exited with status {}", output.status)
    } else {
        message
    })
}

fn run_git_with_input(cwd: &Path, args: &[&str], input: &str) -> Result<String, String> {
    let mut child = git_command(cwd)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| format!("failed to run git: {err}"))?;

    if let Some(stdin) = child.stdin.as_mut() {
        stdin
            .write_all(input.as_bytes())
            .map_err(|err| format!("failed to write git stdin: {err}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|err| format!("failed to wait for git: {err}"))?;

    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_string());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let message = if stderr.is_empty() { stdout } else { stderr };
    Err(if message.is_empty() {
        format!("git exited with status {}", output.status)
    } else {
        message
    })
}

fn run_git_with_input_output(cwd: &Path, args: &[&str], input: &str) -> Result<String, String> {
    let mut child = git_command(cwd)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| format!("failed to run git: {err}"))?;

    if let Some(stdin) = child.stdin.as_mut() {
        stdin
            .write_all(input.as_bytes())
            .map_err(|err| format!("failed to write git stdin: {err}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|err| format!("failed to wait for git: {err}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let combined = match (stdout.is_empty(), stderr.is_empty()) {
        (true, true) => String::new(),
        (false, true) => stdout,
        (true, false) => stderr,
        (false, false) => format!("{stdout}\n{stderr}"),
    };

    if output.status.success() {
        Ok(combined)
    } else if combined.is_empty() {
        Err(format!("git exited with status {}", output.status))
    } else {
        Err(combined)
    }
}

fn run_git_owned_bytes(cwd: &Path, args: Vec<String>) -> Result<Vec<u8>, String> {
    let output = git_command(cwd)
        .args(args)
        .output()
        .map_err(|err| format!("failed to run git: {err}"))?;

    if output.status.success() {
        return Ok(output.stdout);
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let message = if stderr.is_empty() { stdout } else { stderr };
    Err(if message.is_empty() {
        format!("git exited with status {}", output.status)
    } else {
        message
    })
}

fn run_git_owned(cwd: &Path, args: Vec<String>) -> Result<String, String> {
    let output = git_command(cwd)
        .args(args)
        .output()
        .map_err(|err| format!("failed to run git: {err}"))?;

    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_string());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let message = if stderr.is_empty() { stdout } else { stderr };
    Err(if message.is_empty() {
        format!("git exited with status {}", output.status)
    } else {
        message
    })
}

/// `fs::canonicalize` 在 Windows 上返回 `\\?\` verbatim 路径。verbatim 前缀会一路
/// 传下去变成 git 的参数（`git worktree add \\?\C:\...` → `fatal: could not create
/// leading directories ... Invalid argument`），所以在这里就换回经典形式；顺带让
/// 「谁在谁里面」这类前缀比较（workdir vs repo root）在同一个形式下进行。
fn canonicalize_git_path(cwd: &Path, raw: &str, label: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(raw.trim());
    let absolute = if path.is_absolute() {
        path
    } else {
        cwd.join(path)
    };
    fs::canonicalize(&absolute)
        .map(strip_windows_verbatim_prefix)
        .map_err(|_| {
            format!(
                "{label} must resolve to an existing path: {}",
                display_path(&absolute)
            )
        })
}

fn canonicalize_existing_dir(input: &str, label: &str) -> Result<PathBuf, String> {
    let raw = input.trim();
    if raw.is_empty() {
        return Err(format!("{label} is required"));
    }
    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return Err(format!("{label} must be an absolute path: {raw}"));
    }
    let canonical = fs::canonicalize(&path)
        .map(strip_windows_verbatim_prefix)
        .map_err(|_| format!("{label} must be an existing directory: {raw}"))?;
    let metadata = fs::metadata(&canonical)
        .map_err(|_| format!("{label} must be an existing directory: {raw}"))?;
    if !metadata.is_dir() {
        return Err(format!("{label} must be a directory: {raw}"));
    }
    Ok(canonical)
}

/// 目录名用的短标签：截断后可能留下悬空的分隔符，去掉；全空就退回 `agent`。
fn worktree_dir_label(label: &str) -> String {
    let truncated: String = label.chars().take(WORKTREE_DIR_LABEL_MAX_CHARS).collect();
    let trimmed = truncated.trim_end_matches(|ch| ch == '-' || ch == '.');
    if trimmed.is_empty() {
        "agent".to_string()
    } else {
        trimmed.to_string()
    }
}
fn sanitize_path_component(input: &str, fallback: &str) -> String {
    let mut out = String::new();
    for ch in input.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.' {
            out.push(ch);
        } else {
            out.push('-');
        }
    }
    let compact = out
        .split('-')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let trimmed = compact
        .trim_matches(|ch| ch == '-' || ch == '.')
        .to_string();
    let candidate = if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(80).collect()
    };
    avoid_windows_reserved_path_component(candidate)
}

fn is_windows_reserved_path_component(input: &str) -> bool {
    let stem = input
        .split('.')
        .next()
        .unwrap_or(input)
        .trim_matches(|ch| ch == ' ' || ch == '.')
        .to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit()
            && stem.as_bytes()[3] != b'0')
}

fn avoid_windows_reserved_path_component(candidate: String) -> String {
    if !is_windows_reserved_path_component(&candidate) {
        return candidate;
    }
    if let Some(dot_index) = candidate.find('.') {
        return format!(
            "{}-item{}",
            &candidate[..dot_index],
            &candidate[dot_index..]
        );
    }
    format!("{candidate}-item")
}

fn unix_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}

fn unique_worktree_suffix() -> String {
    format!("{}-{}", unix_millis(), Uuid::new_v4().simple())
}

fn is_worktree_name_collision(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("reference already exists")
        || lower.contains("already exists")
        || lower.contains("already checked out")
        || lower.contains("is a missing but already registered worktree")
}

fn display_path(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

fn truncate_chars(input: String, max_chars: usize) -> (String, bool) {
    if input.chars().count() <= max_chars {
        return (input, false);
    }
    let truncated = input.chars().take(max_chars).collect::<String>();
    (format!("{truncated}\n... [truncated]"), true)
}

fn split_nul_paths(raw: &str) -> impl Iterator<Item = &str> {
    raw.split('\0').filter(|path| !path.is_empty())
}

fn validate_git_relative_path(raw: &str) -> Result<String, String> {
    if raw.is_empty() {
        return Err("empty git path".to_string());
    }
    let path = Path::new(raw);
    if path.is_absolute() {
        return Err(format!("git path must be relative: {raw}"));
    }
    for component in path.components() {
        match component {
            Component::Normal(_) => {}
            _ => return Err(format!("git path contains unsafe component: {raw}")),
        }
    }
    Ok(raw.to_string())
}

fn should_ignore_apply_path(path: &str) -> bool {
    let file_name = Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("");
    matches!(file_name, ".DS_Store" | "Thumbs.db" | "Desktop.ini")
}

fn collect_apply_paths(worktree_root: &Path) -> Result<Vec<String>, String> {
    let mut paths = BTreeSet::new();
    let tracked_raw = run_git_raw(
        worktree_root,
        &["diff", "--no-renames", "--name-only", "-z", "HEAD", "--"],
    )?;
    let untracked_raw = run_git_raw(
        worktree_root,
        &["ls-files", "--others", "--exclude-standard", "-z"],
    )?;

    for raw in split_nul_paths(&tracked_raw).chain(split_nul_paths(&untracked_raw)) {
        if should_ignore_apply_path(raw) {
            continue;
        }
        paths.insert(validate_git_relative_path(raw)?);
    }

    Ok(paths.into_iter().collect())
}

fn collect_worktree_paths(cwd: &Path) -> Result<Vec<PathBuf>, String> {
    let raw = run_git_raw(cwd, &["worktree", "list", "--porcelain"])?;
    let mut paths = Vec::new();
    for line in raw.lines() {
        let Some(path) = line.strip_prefix("worktree ") else {
            continue;
        };
        let path = PathBuf::from(path.trim());
        if path.is_absolute() {
            paths.push(path);
        }
    }
    Ok(paths)
}

fn is_liveagent_subagent_worktree(path: &Path) -> bool {
    path.components().any(|component| match component {
        Component::Normal(name) => name == ".liveagent-subagents",
        _ => false,
    })
}

fn normalize_liveagent_subagent_branch(branch_name: Option<&str>) -> Option<String> {
    let branch = branch_name?.trim();
    if branch.starts_with("liveagent/subagent/") {
        Some(branch.to_string())
    } else {
        None
    }
}

fn collect_nul_git_paths(cwd: &Path, args: &[&str]) -> Result<Vec<String>, String> {
    let raw = run_git_raw(cwd, args)?;
    split_nul_paths(&raw)
        .map(validate_git_relative_path)
        .collect()
}

fn worktree_status_blocking(
    worktree_root: String,
    max_diff_chars: Option<usize>,
) -> Result<SubagentWorktreeStatusResponse, String> {
    let worktree_root = canonicalize_existing_dir(&worktree_root, "worktreeRoot")?;
    let max_diff_chars = max_diff_chars
        .unwrap_or(DEFAULT_MAX_DIFF_CHARS)
        .clamp(1_000, MAX_DIFF_CHARS);

    let status = run_git(
        &worktree_root,
        &[
            "-c",
            "core.quotePath=false",
            "status",
            "--short",
            "--untracked-files=all",
        ],
    )?;
    let diff_stat = run_git_raw(&worktree_root, &["diff", "HEAD", "--stat"])?;
    let diff_raw = run_git_raw(&worktree_root, &["diff", "HEAD", "--"])?;
    let (diff, diff_truncated) = truncate_chars(diff_raw, max_diff_chars);
    let untracked_files = collect_nul_git_paths(
        &worktree_root,
        &["ls-files", "--others", "--exclude-standard", "-z"],
    )?;
    let changed = !status.trim().is_empty();

    Ok(SubagentWorktreeStatusResponse {
        changed,
        status,
        diff_stat,
        diff,
        diff_truncated,
        untracked_files,
    })
}

fn stage_apply_paths(worktree_root: &Path, paths: &[String]) -> Result<(), String> {
    run_git(worktree_root, &["reset", "-q", "HEAD", "--"])?;
    if paths.is_empty() {
        return Ok(());
    }

    let mut args = vec!["add".to_string(), "-A".to_string(), "--".to_string()];
    args.extend(paths.iter().cloned());
    run_git_owned(worktree_root, args)?;
    Ok(())
}

fn head_file_bytes(repo_root: &Path, rel_path: &str) -> Result<Option<Vec<u8>>, String> {
    let head_spec = format!("HEAD:{rel_path}");
    if run_git_owned(
        repo_root,
        vec!["cat-file".to_string(), "-e".to_string(), head_spec.clone()],
    )
    .is_err()
    {
        return Ok(None);
    }
    run_git_owned_bytes(repo_root, vec!["show".to_string(), head_spec]).map(Some)
}

enum FileCopyFallbackOp {
    Copy {
        rel_path: String,
        source: PathBuf,
        target: PathBuf,
    },
    Delete {
        rel_path: String,
        target: PathBuf,
    },
}

fn apply_file_copy_fallback(
    parent_repo_root: &Path,
    worktree_root: &Path,
    paths: &[String],
) -> Result<FileCopyFallbackResult, String> {
    let mut plan: Vec<FileCopyFallbackOp> = Vec::new();
    let mut conflicts = Vec::new();
    let mut already_applied_count = 0;

    for rel_path in paths {
        let rel_path = validate_git_relative_path(rel_path)?;
        let source = worktree_root.join(&rel_path);
        let target = parent_repo_root.join(&rel_path);

        if !source.exists() {
            let head_bytes = head_file_bytes(worktree_root, &rel_path)?;
            let Some(base_bytes) = head_bytes else {
                already_applied_count += 1;
                continue;
            };
            if !target.exists() {
                already_applied_count += 1;
                continue;
            }
            let target_meta = fs::symlink_metadata(&target)
                .map_err(|err| format!("failed to inspect fallback target {rel_path}: {err}"))?;
            if !target_meta.is_file() {
                conflicts.push(format!("{rel_path} (parent target is not a regular file)"));
                continue;
            }
            let target_bytes = fs::read(&target)
                .map_err(|err| format!("failed to read fallback target {rel_path}: {err}"))?;
            if target_bytes == base_bytes {
                plan.push(FileCopyFallbackOp::Delete { rel_path, target });
            } else {
                conflicts.push(format!("{rel_path} (parent file changed since HEAD)"));
            }
            continue;
        }

        let source_meta = fs::symlink_metadata(&source)
            .map_err(|err| format!("failed to inspect fallback source {rel_path}: {err}"))?;
        if !source_meta.is_file() {
            conflicts.push(format!("{rel_path} (non-file fallback is not supported)"));
            continue;
        }

        let source_bytes = fs::read(&source)
            .map_err(|err| format!("failed to read fallback source {rel_path}: {err}"))?;
        let head_bytes = head_file_bytes(worktree_root, &rel_path)?;

        if target.exists() {
            let target_meta = fs::symlink_metadata(&target)
                .map_err(|err| format!("failed to inspect fallback target {rel_path}: {err}"))?;
            if !target_meta.is_file() {
                conflicts.push(format!("{rel_path} (parent target is not a regular file)"));
                continue;
            }
            let target_bytes = fs::read(&target)
                .map_err(|err| format!("failed to read fallback target {rel_path}: {err}"))?;
            if target_bytes == source_bytes {
                already_applied_count += 1;
                continue;
            }
            match head_bytes {
                Some(base_bytes) if target_bytes == base_bytes => {
                    plan.push(FileCopyFallbackOp::Copy {
                        rel_path,
                        source,
                        target,
                    });
                }
                Some(_) => {
                    conflicts.push(format!("{rel_path} (parent file changed since HEAD)"));
                }
                None => {
                    conflicts.push(format!("{rel_path} (parent already has an untracked file)"));
                }
            }
        } else if head_bytes.is_some() {
            conflicts.push(format!(
                "{rel_path} (parent file is missing but exists in HEAD)"
            ));
        } else {
            plan.push(FileCopyFallbackOp::Copy {
                rel_path,
                source,
                target,
            });
        }
    }

    if !conflicts.is_empty() {
        return Err(conflicts.join("\n"));
    }

    let mut copied_files = Vec::new();
    let mut deleted_files = Vec::new();
    for operation in plan {
        match operation {
            FileCopyFallbackOp::Copy {
                rel_path,
                source,
                target,
            } => {
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(|err| {
                        format!("failed to create fallback target directory: {err}")
                    })?;
                }
                fs::copy(&source, &target)
                    .map_err(|err| format!("failed to copy fallback file {rel_path}: {err}"))?;
                copied_files.push(rel_path);
            }
            FileCopyFallbackOp::Delete { rel_path, target } => {
                fs::remove_file(&target)
                    .map_err(|err| format!("failed to delete fallback file {rel_path}: {err}"))?;
                deleted_files.push(rel_path);
            }
        }
    }

    Ok(FileCopyFallbackResult {
        copied_files,
        deleted_files,
        conflict_files: Vec::new(),
        already_applied_count,
    })
}

fn run_git_apply_with_options(cwd: &Path, patch: &str, options: &[&str]) -> Result<(), String> {
    let mut check_args = vec!["apply", "--check", "--whitespace=nowarn", "--binary"];
    check_args.extend(options.iter().copied());
    let mut apply_args = vec!["apply", "--whitespace=nowarn", "--binary"];
    apply_args.extend(options.iter().copied());
    run_git_with_input(cwd, &check_args, patch)
        .and_then(|_| run_git_with_input(cwd, &apply_args, patch))
        .map(|_| ())
}

fn run_git_apply_3way(cwd: &Path, patch: &str) -> Result<(), String> {
    let check_output = run_git_with_input_output(
        cwd,
        &[
            "apply",
            "--check",
            "--whitespace=nowarn",
            "--binary",
            "--3way",
        ],
        patch,
    )?;
    if check_output.to_ascii_lowercase().contains("with conflicts") {
        return Err(format!(
            "git apply --3way would leave conflicts:\n{check_output}"
        ));
    }
    run_git_with_input(
        cwd,
        &["apply", "--whitespace=nowarn", "--binary", "--3way"],
        patch,
    )
    .map(|_| ())
}

fn apply_worktree_changes_blocking(
    parent_workdir: String,
    worktree_root: String,
    checkpoint: Option<super::checkpoint::CheckpointCtx>,
) -> Result<SubagentWorktreeApplyResponse, String> {
    let parent_workdir = canonicalize_existing_dir(&parent_workdir, "parentWorkdir")?;
    let worktree_root = canonicalize_existing_dir(&worktree_root, "worktreeRoot")?;

    let parent_repo_root_raw = run_git(&parent_workdir, &["rev-parse", "--show-toplevel"])?;
    let parent_repo_root =
        canonicalize_existing_dir(&parent_repo_root_raw, "parent git repo root")?;

    let parent_common_raw = run_git(&parent_workdir, &["rev-parse", "--git-common-dir"])?;
    let worktree_common_raw = run_git(&worktree_root, &["rev-parse", "--git-common-dir"])?;
    let parent_common =
        canonicalize_git_path(&parent_workdir, &parent_common_raw, "parent git common dir")?;
    let worktree_common = canonicalize_git_path(
        &worktree_root,
        &worktree_common_raw,
        "worktree git common dir",
    )?;
    if parent_common != worktree_common {
        return Err(
            "worktreeRoot does not belong to the same git repository as parentWorkdir".to_string(),
        );
    }

    let status = run_git(&worktree_root, &["status", "--short"])?;
    if status.trim().is_empty() {
        return Ok(SubagentWorktreeApplyResponse {
            applied: false,
            changed: false,
            status,
            patch_bytes: 0,
            skipped_reason: Some("no_changes".to_string()),
            apply_method: None,
            fallback_reason: None,
            copied_files: Vec::new(),
            deleted_files: Vec::new(),
            conflict_files: Vec::new(),
        });
    }

    let apply_paths = collect_apply_paths(&worktree_root)?;
    if apply_paths.is_empty() {
        return Ok(SubagentWorktreeApplyResponse {
            applied: false,
            changed: true,
            status,
            patch_bytes: 0,
            skipped_reason: Some("no_applyable_changes".to_string()),
            apply_method: None,
            fallback_reason: None,
            copied_files: Vec::new(),
            deleted_files: Vec::new(),
            conflict_files: Vec::new(),
        });
    }

    stage_apply_paths(&worktree_root, &apply_paths)?;
    let patch = run_git_raw(
        &worktree_root,
        &["diff", "--cached", "--binary", "HEAD", "--"],
    )?;
    let patch_bytes = patch.len();
    if patch.trim().is_empty() {
        return Ok(SubagentWorktreeApplyResponse {
            applied: false,
            changed: true,
            status,
            patch_bytes,
            skipped_reason: Some("empty_patch".to_string()),
            apply_method: None,
            fallback_reason: None,
            copied_files: Vec::new(),
            deleted_files: Vec::new(),
            conflict_files: Vec::new(),
        });
    }

    // 在父仓库被任何 apply 路径(git apply / 3way / 文件拷贝兜底)修改之前,
    // 对受影响路径捕获父工作区前像。捕获记在父仓库根下,rewind 才能恢复
    // 真实工作区,而不是已被清理的 worktree 临时目录。
    //
    // 必须放在 empty_patch 提前返回之后:那条路径下父仓库一个字节都没动,
    // 提前捕获会给未来的回退留下一批 existed_before=false 的记录,回退时
    // 反而把父工作区里本来就存在的文件删掉。
    // 捕获缺口先攒着,不立刻记账:此刻还不知道 apply 会不会真的改动父工作
    // 区。already_applied / fallback_noop 下父仓库一个字节没动,那时把缺口
    // 写成 error 记录,会让一个什么都没发生的轮次在 UI 上标 ⚠"回退可能不
    // 完整"。所以只在确认 apply 生效的分支上落账。
    let capture_skips = super::checkpoint::capture_worktree_apply_pre_images(
        checkpoint.as_ref(),
        &parent_repo_root,
        &apply_paths,
    );
    let record_skips = || {
        super::checkpoint::record_worktree_capture_skips(
            checkpoint.as_ref(),
            &parent_repo_root,
            &capture_skips,
        );
    };

    let direct_apply_result = run_git_apply_with_options(&parent_repo_root, &patch, &[]);

    match direct_apply_result {
        Ok(_) => {
            record_skips();
            Ok(SubagentWorktreeApplyResponse {
                applied: true,
                changed: true,
                status,
                patch_bytes,
                skipped_reason: None,
                apply_method: Some("git_apply".to_string()),
                fallback_reason: None,
                copied_files: Vec::new(),
                deleted_files: Vec::new(),
                conflict_files: Vec::new(),
            })
        }
        Err(apply_error) => {
            let three_way_apply_result = run_git_apply_3way(&parent_repo_root, &patch);
            if three_way_apply_result.is_ok() {
                record_skips();
                return Ok(SubagentWorktreeApplyResponse {
                    applied: true,
                    changed: true,
                    status,
                    patch_bytes,
                    skipped_reason: None,
                    apply_method: Some("git_apply_3way".to_string()),
                    fallback_reason: Some(apply_error),
                    copied_files: Vec::new(),
                    deleted_files: Vec::new(),
                    conflict_files: Vec::new(),
                });
            }
            let three_way_error = three_way_apply_result
                .err()
                .unwrap_or_else(|| "unknown 3-way apply failure".to_string());
            let fallback = apply_file_copy_fallback(
                &parent_repo_root,
                &worktree_root,
                &apply_paths,
            )
            .inspect_err(|_| {
                // 兜底中途失败:已拷/已删的路径是真改过的,缺口必须落账,
                // 否则那一轮会显示成"完整"。
                record_skips();
            })
            .map_err(|fallback_error| {
                format!(
                    "git apply failed: {apply_error}; git apply --3way failed: {three_way_error}; file copy fallback failed:\n{fallback_error}"
                )
            })?;
            let copied_or_deleted =
                !fallback.copied_files.is_empty() || !fallback.deleted_files.is_empty();
            // 只有真改过父工作区才记捕获缺口;already_applied / fallback_noop
            // 什么都没动,记了就是误报。
            if copied_or_deleted {
                record_skips();
            }
            Ok(SubagentWorktreeApplyResponse {
                applied: copied_or_deleted,
                changed: true,
                status,
                patch_bytes,
                skipped_reason: if copied_or_deleted {
                    None
                } else if fallback.already_applied_count > 0 {
                    Some("already_applied".to_string())
                } else {
                    Some("fallback_noop".to_string())
                },
                apply_method: Some("file_copy_fallback".to_string()),
                fallback_reason: Some(format!(
                    "git apply failed: {apply_error}; git apply --3way failed: {three_way_error}"
                )),
                copied_files: fallback.copied_files,
                deleted_files: fallback.deleted_files,
                conflict_files: fallback.conflict_files,
            })
        }
    }
}

fn cleanup_worktree_target_blocking(
    target: SubagentWorktreeCleanupTarget,
    dry_run: bool,
    force: bool,
    delete_branch: bool,
) -> SubagentWorktreeCleanupItem {
    let worktree_root_text = target.worktree_root.trim().to_string();
    let branch_name = target
        .branch_name
        .as_deref()
        .map(str::trim)
        .and_then(|branch| {
            if branch.is_empty() {
                None
            } else {
                Some(branch.to_string())
            }
        });
    let run_id = target.run_id.as_deref().map(str::trim).and_then(|run_id| {
        if run_id.is_empty() {
            None
        } else {
            Some(run_id.to_string())
        }
    });

    let mut item = SubagentWorktreeCleanupItem {
        run_id,
        worktree_root: worktree_root_text.clone(),
        branch_name: branch_name.clone(),
        removed: false,
        branch_deleted: false,
        temporary_repo_removed: false,
        skipped_reason: None,
        error: None,
    };

    if worktree_root_text.is_empty() {
        item.error = Some("worktreeRoot is required".to_string());
        return item;
    }

    let raw_path = PathBuf::from(&worktree_root_text);
    if !raw_path.is_absolute() {
        item.error = Some(format!(
            "worktreeRoot must be an absolute path: {worktree_root_text}"
        ));
        return item;
    }
    if !raw_path.exists() {
        item.skipped_reason = Some("missing_worktree".to_string());
        return item;
    }

    let worktree_root = match fs::canonicalize(&raw_path).map(strip_windows_verbatim_prefix) {
        Ok(path) => path,
        Err(err) => {
            item.error = Some(format!("failed to canonicalize worktreeRoot: {err}"));
            return item;
        }
    };
    if !is_liveagent_subagent_worktree(&worktree_root) {
        item.error = Some(format!(
            "refusing to cleanup non-{} subagent worktree: {}",
            crate::app_identity::APP_DISPLAY_NAME,
            display_path(&worktree_root)
        ));
        return item;
    }
    if dry_run {
        item.skipped_reason = Some("dry_run".to_string());
        return item;
    }

    let repo_cwd = collect_worktree_paths(&worktree_root)
        .ok()
        .and_then(|paths| {
            paths.into_iter().find(|candidate| {
                fs::canonicalize(candidate)
                    .map(strip_windows_verbatim_prefix)
                    .map(|canonical| canonical != worktree_root)
                    .unwrap_or(false)
            })
        });

    let mut remove_args = vec!["worktree".to_string(), "remove".to_string()];
    if force {
        remove_args.push("--force".to_string());
    }
    remove_args.push(display_path(&worktree_root));

    match run_git_owned(&worktree_root, remove_args) {
        Ok(_) => {
            item.removed = true;
        }
        Err(git_error) => {
            if !force {
                item.error = Some(format!("git worktree remove failed: {git_error}"));
                return item;
            }
            if worktree_root.exists() {
                match fs::remove_dir_all(&worktree_root) {
                    Ok(_) => {
                        item.removed = true;
                        item.skipped_reason = Some("git_remove_failed_removed_dir".to_string());
                    }
                    Err(remove_err) => {
                        item.error = Some(format!(
                            "git worktree remove failed: {git_error}; remove_dir_all failed: {remove_err}"
                        ));
                        return item;
                    }
                }
            } else {
                item.removed = true;
            }
        }
    }

    if delete_branch {
        if let Some(branch) = normalize_liveagent_subagent_branch(branch_name.as_deref()) {
            if let Some(repo_cwd) = repo_cwd {
                match run_git_owned(
                    &repo_cwd,
                    vec!["branch".to_string(), "-D".to_string(), branch.clone()],
                ) {
                    Ok(_) => {
                        item.branch_deleted = true;
                    }
                    Err(err) => {
                        let lower = err.to_ascii_lowercase();
                        if lower.contains("not found") {
                            item.skipped_reason
                                .get_or_insert_with(|| "branch_delete_skipped".to_string());
                        } else if lower.contains("checked out") {
                            item.skipped_reason
                                .get_or_insert_with(|| "branch_delete_checked_out".to_string());
                        } else {
                            item.error = Some(format!(
                                "worktree removed, but branch delete failed for {branch}: {err}"
                            ));
                        }
                    }
                }
            } else {
                item.skipped_reason
                    .get_or_insert_with(|| "branch_delete_no_repo_worktree".to_string());
            }
        } else if branch_name.is_some() {
            item.skipped_reason
                .get_or_insert_with(|| "branch_delete_not_liveagent_branch".to_string());
        }
    }

    item
}

pub(crate) fn cleanup_worktree_targets_blocking(
    targets: Vec<SubagentWorktreeCleanupTarget>,
    dry_run: bool,
    force: bool,
    delete_branch: bool,
) -> SubagentWorktreeCleanupBatchResponse {
    let items = targets
        .into_iter()
        .map(|target| cleanup_worktree_target_blocking(target, dry_run, force, delete_branch))
        .collect::<Vec<_>>();
    let cleaned_count = items.iter().filter(|item| item.removed).count();
    let branch_deleted_count = items.iter().filter(|item| item.branch_deleted).count();
    let skipped_count = items
        .iter()
        .filter(|item| item.skipped_reason.is_some() && item.error.is_none())
        .count();
    let failed_count = items.iter().filter(|item| item.error.is_some()).count();
    SubagentWorktreeCleanupBatchResponse {
        cleaned_count,
        branch_deleted_count,
        skipped_count,
        failed_count,
        items,
    }
}

/// 创建一次委派用的 worktree（同步实现，供命令与测试共用）。
fn is_not_a_git_repository(message: &str) -> bool {
    message.to_ascii_lowercase().contains("not a git repository")
}

/// 解析隔离模式需要的仓库根目录，并告诉调用方这个仓库是不是我们临时建的。
///
/// - 已有仓库：原样返回，`false`（绝不改动用户的 git）。
/// - 空目录：临时 `git init` + 一个空提交（`git worktree add ... HEAD` 必须有 HEAD），
///   返回 `true`；任务结束后由清理流程把 `.git` 删掉。
/// - 非空目录、无仓库：同样临时初始化，但**不把现有文件加进仓库**（`git add` 一律不做），
///   worktree 因此是空的；同样返回 `true`，结束后删除 `.git`。
fn prepare_repository_root(requested_workdir: &Path) -> Result<(PathBuf, bool), String> {
    match run_git(requested_workdir, &["rev-parse", "--show-toplevel"]) {
        Ok(raw) => Ok((canonicalize_existing_dir(&raw, "git repo root")?, false)),
        Err(error) if is_not_a_git_repository(&error) => {
            run_git(requested_workdir, &["init"]).map_err(|init_error| {
                format!(
                    "worktree_unavailable: failed to initialize a temporary git repository in {}: {init_error}",
                    display_path(requested_workdir)
                )
            })?;
            // 临时仓库只服务于这次隔离任务：把工作区快照进仓库，worktree 里才看得到
            // 既有代码；任务结束 `.git` 会被删掉，不会在用户目录里留下历史。
            // 派生产物（依赖/构建输出）排除掉，避免把 node_modules 之类整份拷进
            // worktree——它们不是任务要改的代码。
            let exclude_path = requested_workdir.join(".git").join("info").join("exclude");
            if let Some(parent) = exclude_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|err| format!("failed to prepare git exclude: {err}"))?;
            }
            fs::write(&exclude_path, TEMPORARY_REPO_EXCLUDES)
                .map_err(|err| format!("failed to write git exclude: {err}"))?;
            run_git(requested_workdir, &["add", "-A"])
                .map_err(|add_error| format!("worktree_unavailable: failed to snapshot the workspace: {add_error}"))?;
            let staged = run_git(requested_workdir, &["ls-files", "--cached"]).map_err(|err| {
                format!("worktree_unavailable: failed to inspect the temporary repository: {err}")
            })?;
            let mut commit_args = vec![
                "-c".to_string(),
                "user.name=LiveAgent".to_string(),
                "-c".to_string(),
                "user.email=liveagent@localhost".to_string(),
                "commit".to_string(),
            ];
            if staged.trim().is_empty() {
                // 空工作区：worktree 需要 HEAD，用一个空提交兜底。
                commit_args.push("--allow-empty".to_string());
            }
            commit_args.push("-m".to_string());
            commit_args.push("LiveAgent: temporary workspace snapshot".to_string());
            run_git_owned(requested_workdir, commit_args).map_err(|commit_error| {
                format!(
                    "worktree_unavailable: failed to create the workspace snapshot in {}: {commit_error}",
                    display_path(requested_workdir)
                )
            })?;
            let raw = run_git(requested_workdir, &["rev-parse", "--show-toplevel"]).map_err(
                |resolve_error| {
                    format!(
                        "worktree_unavailable: initialized git but cannot resolve the repository root: {resolve_error}"
                    )
                },
            )?;
            Ok((canonicalize_existing_dir(&raw, "git repo root")?, true))
        }
        Err(error) => Err(error),
    }
}

/// 临时仓库的默认排除项：依赖与派生产物不是任务要改的代码，也会让 worktree
/// 拷贝变得极慢。项目自带的 `.gitignore` 同样生效。
const TEMPORARY_REPO_EXCLUDES: &str = "node_modules/
.pnpm-store/
.venv/
venv/
__pycache__/
*.pyc
.next/
.nuxt/
.svelte-kit/
dist/
build/
out/
target/
coverage/
.cache/
.turbo/
*.log
";


/// 删除临时仓库的 `.git`。只认「我们标记为临时」的那一个，且只在工作树已经移除后调用。
fn remove_temporary_repository(repo_root: Option<&str>) -> bool {
    let Some(repo_root) = repo_root.map(str::trim).filter(|value| !value.is_empty()) else {
        return false;
    };
    let git_dir = Path::new(repo_root).join(".git");
    if !git_dir.is_dir() {
        return false;
    }
    fs::remove_dir_all(&git_dir).is_ok()
}

fn create_worktree_blocking(
    workdir: String,
    label: Option<String>,
) -> Result<SubagentWorktreeCreateResponse, String> {
    if workdir.trim().is_empty() {
        return Err(
            "worktree_unavailable: this conversation has no workspace directory; use mode=readonly or pick a workspace first."
                .to_string(),
        );
    }
    let requested_workdir = canonicalize_existing_dir(&workdir, "workdir")?;
    let (repo_root, temporary_repo) = prepare_repository_root(&requested_workdir)?;
    let relative_workdir = requested_workdir
        .strip_prefix(&repo_root)
        .map_err(|_| "workdir must be inside the git repository root".to_string())?;

    let repo_name = repo_root
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| sanitize_path_component(name, "repo"))
        .unwrap_or_else(|| "repo".to_string());
    let label = sanitize_path_component(label.as_deref().unwrap_or("agent"), "agent");
    let dir_label = worktree_dir_label(&label);
    let target_parent = repo_root
        .parent()
        .unwrap_or(repo_root.as_path())
        .join(".liveagent-subagents")
        .join(&repo_name);
    fs::create_dir_all(&target_parent)
        .map_err(|err| format!("failed to create worktree parent: {err}"))?;

    let mut last_error: Option<String> = None;
    let (target, branch_name) = {
        let mut created: Option<(PathBuf, String)> = None;
        for _ in 0..CREATE_WORKTREE_MAX_ATTEMPTS {
            let suffix = unique_worktree_suffix();
            let target = target_parent.join(format!("{dir_label}-{suffix}"));
            let branch_name = format!("liveagent/subagent/{label}-{suffix}");
            match run_git_owned(
                &repo_root,
                vec![
                    "worktree".to_string(),
                    "add".to_string(),
                    "-b".to_string(),
                    branch_name.clone(),
                    display_path(&target),
                    "HEAD".to_string(),
                ],
            ) {
                Ok(_) => {
                    created = Some((target, branch_name));
                    break;
                }
                Err(err) if is_worktree_name_collision(&err) => {
                    last_error = Some(err);
                }
                Err(err) => return Err(err),
            }
        }
        created.ok_or_else(|| {
            format!(
                "failed to create a unique delegated worktree after {CREATE_WORKTREE_MAX_ATTEMPTS} attempts: {}",
                last_error.unwrap_or_else(|| "unknown git worktree error".to_string())
            )
        })?
    };

    let worktree_root = strip_windows_verbatim_prefix(
        fs::canonicalize(&target)
            .map_err(|err| format!("failed to canonicalize worktree: {err}"))?,
    );
    let child_workdir = worktree_root.join(relative_workdir);
    let child_metadata = fs::metadata(&child_workdir).map_err(|_| {
        format!(
            "worktree workdir does not exist: {}",
            display_path(&child_workdir)
        )
    })?;
    if !child_metadata.is_dir() {
        return Err(format!(
            "worktree workdir is not a directory: {}",
            display_path(&child_workdir)
        ));
    }

    Ok(SubagentWorktreeCreateResponse {
        repo_root: display_path(&repo_root),
        worktree_root: display_path(&worktree_root),
        workdir: display_path(&child_workdir),
        branch_name,
        temporary_repo,
    })
}

#[tauri::command]
pub async fn subagent_worktree_create(
    input: SubagentWorktreeCreateInput,
) -> Result<SubagentWorktreeCreateResponse, String> {
    tauri::async_runtime::spawn_blocking(move || create_worktree_blocking(input.workdir, input.label))
        .await
        .map_err(|err| format!("subagent_worktree_create join failed: {err}"))?
}

#[tauri::command]
pub async fn subagent_worktree_status(
    input: SubagentWorktreeStatusInput,
) -> Result<SubagentWorktreeStatusResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        worktree_status_blocking(input.worktree_root, input.max_diff_chars)
    })
    .await
    .map_err(|err| format!("subagent_worktree_status join failed: {err}"))?
}

#[tauri::command]
pub async fn subagent_worktree_apply(
    input: SubagentWorktreeApplyInput,
) -> Result<SubagentWorktreeApplyResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        apply_worktree_changes_blocking(input.parent_workdir, input.worktree_root, input.checkpoint)
    })
    .await
    .map_err(|err| format!("subagent_worktree_apply join failed: {err}"))?
}

#[tauri::command]
pub async fn subagent_worktree_cleanup(
    input: SubagentWorktreeCleanupInput,
) -> Result<SubagentWorktreeCleanupItem, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = input.repo_root.clone();
        let temporary_repo = input.temporary_repo.unwrap_or(false);
        let mut item = cleanup_worktree_target_blocking(
            SubagentWorktreeCleanupTarget {
                run_id: None,
                worktree_root: input.worktree_root,
                branch_name: input.branch_name,
            },
            input.dry_run.unwrap_or(false),
            input.force.unwrap_or(true),
            input.delete_branch.unwrap_or(true),
        );
        // 临时仓库只服务于这一次隔离任务：工作树确实移除之后，把它的 `.git` 一并删掉，
        // 不在用户工作区里留下空仓库。保留工作树（review）时不能删——工作树的
        // `.git` 文件还指向它。
        if temporary_repo && item.removed && item.error.is_none() {
            item.temporary_repo_removed = remove_temporary_repository(repo_root.as_deref());
        }
        item
    })
    .await
    .map_err(|err| format!("subagent_worktree_cleanup join failed: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "liveagent-subagent-worktree-{label}-{}-{}",
            std::process::id(),
            Uuid::new_v4().simple()
        ))
    }

    fn git(cwd: &Path, args: &[&str]) -> Result<String, String> {
        run_git_owned(cwd, args.iter().map(|arg| (*arg).to_string()).collect())
    }

    fn init_repo(root: &Path) -> Result<(), String> {
        fs::create_dir_all(root).map_err(|err| format!("failed to create repo: {err}"))?;
        git(root, &["init"])?;
        git(root, &["config", "core.autocrlf", "false"])?;
        git(
            root,
            &["config", "user.email", "liveagent-test@example.com"],
        )?;
        git(root, &["config", "user.name", "LiveAgent Test"])?;
        fs::write(root.join("README.md"), "base\n")
            .map_err(|err| format!("failed to write README: {err}"))?;
        git(root, &["add", "README.md"])?;
        git(root, &["commit", "-m", "init"])?;
        Ok(())
    }

    #[test]
    fn sanitize_path_component_avoids_windows_reserved_names() {
        assert_eq!(sanitize_path_component("repo name", "repo"), "repo-name");
        assert_eq!(sanitize_path_component("CON", "repo"), "CON-item");
        assert_eq!(sanitize_path_component("aux.txt", "repo"), "aux-item.txt");
        assert_eq!(sanitize_path_component("LPT9", "repo"), "LPT9-item");
        assert_eq!(sanitize_path_component("COM0", "repo"), "COM0");
    }

    fn add_worktree(repo: &Path, worktree: &Path) -> Result<(), String> {
        let branch = format!("liveagent-test-{}", Uuid::new_v4().simple());
        add_worktree_with_branch(repo, worktree, &branch)
    }

    fn add_worktree_with_branch(repo: &Path, worktree: &Path, branch: &str) -> Result<(), String> {
        if let Some(parent) = worktree.parent() {
            fs::create_dir_all(parent)
                .map_err(|err| format!("failed to create worktree parent: {err}"))?;
        }
        run_git_owned(
            repo,
            vec![
                "worktree".to_string(),
                "add".to_string(),
                "-b".to_string(),
                branch.to_string(),
                display_path(worktree),
                "HEAD".to_string(),
            ],
        )?;
        Ok(())
    }

    #[test]
    fn subagent_worktree_apply_preserves_patch_trailing_newline() -> Result<(), String> {
        let root = temp_root("patch-new-file");
        let repo = root.join("repo");
        let worktree = root.join("worktree");
        init_repo(&repo)?;
        add_worktree(&repo, &worktree)?;

        fs::create_dir_all(worktree.join("test"))
            .map_err(|err| format!("failed to create test dir: {err}"))?;
        fs::write(
            worktree.join("test/agent.md"),
            "# Agent CRUD Test\n\n- status: done\n",
        )
        .map_err(|err| format!("failed to write worktree file: {err}"))?;

        let result =
            apply_worktree_changes_blocking(display_path(&repo), display_path(&worktree), None)?;
        assert!(result.applied);
        assert_eq!(result.apply_method.as_deref(), Some("git_apply"));
        assert_eq!(
            fs::read_to_string(repo.join("test/agent.md"))
                .map_err(|err| format!("failed to read parent file: {err}"))?,
            "# Agent CRUD Test\n\n- status: done\n"
        );

        let _ = fs::remove_dir_all(root);
        Ok(())
    }

    #[test]
    fn subagent_worktree_apply_falls_back_when_file_is_already_present() -> Result<(), String> {
        let root = temp_root("fallback-already-present");
        let repo = root.join("repo");
        let worktree = root.join("worktree");
        init_repo(&repo)?;
        add_worktree(&repo, &worktree)?;

        let content = "# Agent CRUD Test\n\n- status: done\n";
        fs::create_dir_all(worktree.join("test"))
            .map_err(|err| format!("failed to create worktree test dir: {err}"))?;
        fs::write(worktree.join("test/agent.md"), content)
            .map_err(|err| format!("failed to write worktree file: {err}"))?;
        fs::create_dir_all(repo.join("test"))
            .map_err(|err| format!("failed to create parent test dir: {err}"))?;
        fs::write(repo.join("test/agent.md"), content)
            .map_err(|err| format!("failed to write parent file: {err}"))?;

        let result =
            apply_worktree_changes_blocking(display_path(&repo), display_path(&worktree), None)?;
        assert!(!result.applied);
        assert_eq!(result.apply_method.as_deref(), Some("file_copy_fallback"));
        assert_eq!(result.skipped_reason.as_deref(), Some("already_applied"));
        assert!(result.copied_files.is_empty());
        assert!(result
            .fallback_reason
            .as_deref()
            .unwrap_or("")
            .contains("already exists"));

        let _ = fs::remove_dir_all(root);
        Ok(())
    }

    #[test]
    fn subagent_worktree_apply_applies_deleted_files() -> Result<(), String> {
        let root = temp_root("apply-delete");
        let repo = root.join("repo");
        let worktree = root.join("worktree");
        init_repo(&repo)?;
        fs::write(repo.join("obsolete.md"), "delete me\n")
            .map_err(|err| format!("failed to write tracked file: {err}"))?;
        git(&repo, &["add", "obsolete.md"])?;
        git(&repo, &["commit", "-m", "add obsolete"])?;
        add_worktree(&repo, &worktree)?;

        fs::remove_file(worktree.join("obsolete.md"))
            .map_err(|err| format!("failed to delete worktree file: {err}"))?;

        let result =
            apply_worktree_changes_blocking(display_path(&repo), display_path(&worktree), None)?;
        assert!(result.applied);
        assert!(!repo.join("obsolete.md").exists());

        let _ = fs::remove_dir_all(root);
        Ok(())
    }

    #[test]
    fn subagent_worktree_apply_applies_renamed_files() -> Result<(), String> {
        let root = temp_root("apply-rename");
        let repo = root.join("repo");
        let worktree = root.join("worktree");
        init_repo(&repo)?;
        fs::create_dir_all(repo.join("docs"))
            .map_err(|err| format!("failed to create docs dir: {err}"))?;
        fs::write(repo.join("docs/old.md"), "rename me\n")
            .map_err(|err| format!("failed to write old file: {err}"))?;
        git(&repo, &["add", "docs/old.md"])?;
        git(&repo, &["commit", "-m", "add old doc"])?;
        add_worktree(&repo, &worktree)?;

        fs::rename(worktree.join("docs/old.md"), worktree.join("docs/new.md"))
            .map_err(|err| format!("failed to rename worktree file: {err}"))?;

        let result =
            apply_worktree_changes_blocking(display_path(&repo), display_path(&worktree), None)?;
        assert!(result.applied);
        assert!(!repo.join("docs/old.md").exists());
        assert_eq!(
            fs::read_to_string(repo.join("docs/new.md"))
                .map_err(|err| format!("failed to read renamed file: {err}"))?,
            "rename me\n"
        );

        let _ = fs::remove_dir_all(root);
        Ok(())
    }

    #[test]
    fn subagent_worktree_apply_does_not_overwrite_parent_head_after_3way_conflict(
    ) -> Result<(), String> {
        let root = temp_root("apply-3way-conflict");
        let repo = root.join("repo");
        let worktree = root.join("worktree");
        init_repo(&repo)?;
        fs::write(repo.join("file.txt"), "line1\nline2\nline3\n")
            .map_err(|err| format!("failed to write base file: {err}"))?;
        git(&repo, &["add", "file.txt"])?;
        git(&repo, &["commit", "-m", "add file"])?;
        add_worktree(&repo, &worktree)?;

        fs::write(worktree.join("file.txt"), "line1\nagent-line2\nline3\n")
            .map_err(|err| format!("failed to write worktree file: {err}"))?;
        fs::write(repo.join("file.txt"), "parent-line1\nline2\nline3\n")
            .map_err(|err| format!("failed to write parent file: {err}"))?;
        git(&repo, &["add", "file.txt"])?;
        git(&repo, &["commit", "-m", "parent update"])?;

        let error =
            apply_worktree_changes_blocking(display_path(&repo), display_path(&worktree), None)
                .expect_err("conflicting 3-way apply should fail");
        assert!(error.contains("git apply --3way failed"));
        assert_eq!(
            fs::read_to_string(repo.join("file.txt"))
                .map_err(|err| format!("failed to read parent file: {err}"))?,
            "parent-line1\nline2\nline3\n"
        );

        let _ = fs::remove_dir_all(root);
        Ok(())
    }

    #[test]
    fn create_worktree_hands_git_a_classic_path_and_returns_one() -> Result<(), String> {
        // 回归：`fs::canonicalize` 在 Windows 上给出 verbatim 路径，之前它会一路传到
        // `git worktree add`，git 直接 `fatal: could not create leading directories
        // of '//?/C:/...': Invalid argument`——worktree 模式的子代理于是永远起不来，
        // 而报错只剩 git 输出的第一行。这里断言创建成功、且路径都是经典形式。
        let root = temp_root("create-classic-path");
        let repo = root.join("repo");
        let nested = repo.join("pkg").join("app");
        init_repo(&repo)?;
        fs::create_dir_all(&nested).map_err(|err| format!("failed to create nested dir: {err}"))?;
        fs::write(nested.join("index.ts"), "export const a = 1;\n")
            .map_err(|err| format!("failed to write nested file: {err}"))?;
        git(&repo, &["add", "."])?;
        git(&repo, &["commit", "-m", "add nested"])?;

        let created =
            create_worktree_blocking(display_path(&nested), Some("agent-a".to_string()))?;

        for (name, value) in [
            ("repo_root", &created.repo_root),
            ("worktree_root", &created.worktree_root),
            ("workdir", &created.workdir),
        ] {
            assert!(
                !value.contains(r"\\?\"),
                "{name} kept the verbatim prefix: {value}"
            );
            assert!(
                Path::new(value).is_absolute(),
                "{name} must stay absolute: {value}"
            );
        }
        // 子代理的工作目录是 worktree 里与调用方 workdir 对应的那一层。
        assert!(created.workdir.replace('\\', "/").ends_with("/pkg/app"));
        assert!(created.worktree_root.contains(".liveagent-subagents"));
        assert!(created.branch_name.starts_with("liveagent/subagent/agent-a-"));
        // 目录名长度是「worktree 里每个文件路径」的固定开销，必须留出足够余量给
        // 仓库内的深层路径（经典 Win32 路径上限 260）。
        let dir_name = Path::new(&created.worktree_root)
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default();
        assert!(
            dir_name.chars().count() <= WORKTREE_DIR_LABEL_MAX_CHARS + 1 + 13 + 1 + 32,
            "worktree directory name is too long: {dir_name}"
        );
        assert!(dir_name.starts_with("agent-a-"));
        // git 真的认这个 worktree：状态查询能跑通，且刚建出来是干净的。
        let status = worktree_status_blocking(created.worktree_root.clone(), Some(20_000))?;
        assert!(!status.changed, "fresh worktree should be clean: {status:?}");

        let cleanup = cleanup_worktree_target_blocking(
            SubagentWorktreeCleanupTarget {
                run_id: None,
                worktree_root: created.worktree_root.clone(),
                branch_name: Some(created.branch_name.clone()),
            },
            false,
            true,
            true,
        );
        assert!(cleanup.error.is_none(), "{:?}", cleanup.error);
        assert!(cleanup.removed);

        let _ = fs::remove_dir_all(root);
        Ok(())
    }
    #[test]
    fn subagent_worktree_cleanup_removes_liveagent_worktree_and_branch() -> Result<(), String> {
        let root = temp_root("cleanup-worktree");
        let repo = root.join("repo");
        let worktree = root
            .join(".liveagent-subagents")
            .join("repo")
            .join("agent-a");
        let branch = "liveagent/subagent/test-cleanup";
        init_repo(&repo)?;
        add_worktree_with_branch(&repo, &worktree, branch)?;

        let result = cleanup_worktree_target_blocking(
            SubagentWorktreeCleanupTarget {
                run_id: Some("run-cleanup".to_string()),
                worktree_root: display_path(&worktree),
                branch_name: Some(branch.to_string()),
            },
            false,
            true,
            true,
        );

        assert!(result.error.is_none(), "{:?}", result.error);
        assert!(result.removed);
        assert!(result.branch_deleted);
        assert!(!worktree.exists());
        let branch_list = git(&repo, &["branch", "--list", branch])?;
        assert!(branch_list.trim().is_empty());

        let _ = fs::remove_dir_all(root);
        Ok(())
    }

    #[test]
    fn subagent_worktree_cleanup_respects_force_false() -> Result<(), String> {
        let root = temp_root("cleanup-worktree-no-force");
        let repo = root.join("repo");
        let worktree = root
            .join(".liveagent-subagents")
            .join("repo")
            .join("agent-dirty");
        let branch = "liveagent/subagent/test-cleanup-no-force";
        init_repo(&repo)?;
        add_worktree_with_branch(&repo, &worktree, branch)?;
        fs::write(worktree.join("README.md"), "dirty\n")
            .map_err(|err| format!("failed to dirty worktree file: {err}"))?;

        let result = cleanup_worktree_target_blocking(
            SubagentWorktreeCleanupTarget {
                run_id: Some("run-cleanup-no-force".to_string()),
                worktree_root: display_path(&worktree),
                branch_name: Some(branch.to_string()),
            },
            false,
            false,
            true,
        );

        assert!(result.error.is_some(), "{result:?}");
        assert!(!result.removed);
        assert!(worktree.exists());

        let _ = fs::remove_dir_all(root);
        Ok(())
    }

    #[test]
    fn subagent_worktree_status_preserves_unicode_untracked_paths() -> Result<(), String> {
        let root = temp_root("unicode-status");
        let repo = root.join("repo");
        let worktree = root.join("worktree");
        init_repo(&repo)?;
        add_worktree(&repo, &worktree)?;

        fs::create_dir_all(worktree.join("docs"))
            .map_err(|err| format!("failed to create docs dir: {err}"))?;
        fs::write(
            worktree.join("docs/可控核聚变的经济可行性分析.md"),
            "# 可控核聚变的经济可行性分析\n",
        )
        .map_err(|err| format!("failed to write unicode file: {err}"))?;

        let result = worktree_status_blocking(display_path(&worktree), Some(20_000))?;
        assert!(result.changed);
        assert!(result.status.contains("docs/可控核聚变的经济可行性分析.md"));
        assert_eq!(
            result.untracked_files,
            vec!["docs/可控核聚变的经济可行性分析.md".to_string()]
        );

        let _ = fs::remove_dir_all(root);
        Ok(())
    }

    #[test]
    fn empty_workspace_uses_a_temporary_repository() -> Result<(), String> {
        // 空工作区：临时初始化一个仓库 + 空提交（worktree 需要 HEAD），
        // 任务结束后连 `.git` 一起删掉，不在用户目录里留下空仓库。
        let root = temp_root("bootstrap-empty");
        let workdir = root.join("empty-workspace");
        fs::create_dir_all(&workdir).map_err(|err| format!("failed to create workdir: {err}"))?;

        let created = create_worktree_blocking(display_path(&workdir), Some("agent-empty".into()))?;
        assert!(created.temporary_repo, "the repo must be flagged temporary");
        assert!(
            Path::new(&created.repo_root).join(".git").exists(),
            "an empty workspace should get a repository for the run"
        );
        assert!(Path::new(&created.worktree_root).exists());
        assert!(Path::new(&created.workdir).is_dir());

        cleanup_worktree_target_blocking(
            SubagentWorktreeCleanupTarget {
                run_id: None,
                worktree_root: created.worktree_root.clone(),
                branch_name: Some(created.branch_name.clone()),
            },
            false,
            true,
            true,
        );
        assert!(
            remove_temporary_repository(Some(&created.repo_root)),
            "the temporary repository must be removable"
        );
        assert!(
            !Path::new(&created.repo_root).join(".git").exists(),
            "no repository may be left behind"
        );

        let _ = fs::remove_dir_all(root);
        Ok(())
    }


    #[test]
    fn non_empty_workspace_without_git_snapshots_files_into_a_temporary_repository(
    ) -> Result<(), String> {
        // 非空、无仓库：临时仓库里放一份工作区快照（任务结束删掉），
        // worktree 才能看到既有代码；依赖/构建产物不进去。
        let root = temp_root("not-git-non-empty");
        let workdir = root.join("project");
        let deps = workdir.join("node_modules").join("pkg");
        fs::create_dir_all(&deps).map_err(|err| format!("failed to create deps: {err}"))?;
        fs::write(workdir.join("index.html"), "<html></html>
")
            .map_err(|err| format!("failed to write file: {err}"))?;
        fs::write(deps.join("index.js"), "module.exports = {};
")
            .map_err(|err| format!("failed to write dep: {err}"))?;

        let created = create_worktree_blocking(display_path(&workdir), None)?;
        assert!(created.temporary_repo);
        let tracked = git(&workdir, &["ls-files"])?;
        assert!(tracked.contains("index.html"), "{tracked}");
        assert!(
            !tracked.contains("node_modules"),
            "dependencies must stay out of the snapshot: {tracked}"
        );
        // 子代理的隔离目录里能看到既有代码，看不到依赖。
        assert!(Path::new(&created.workdir).join("index.html").exists());
        assert!(!Path::new(&created.workdir).join("node_modules").exists());

        cleanup_worktree_target_blocking(
            SubagentWorktreeCleanupTarget {
                run_id: None,
                worktree_root: created.worktree_root.clone(),
                branch_name: Some(created.branch_name.clone()),
            },
            false,
            true,
            true,
        );
        assert!(remove_temporary_repository(Some(&created.repo_root)));
        assert!(!workdir.join(".git").exists());
        assert!(workdir.join("index.html").exists(), "user files stay intact");
        assert!(deps.join("index.js").exists(), "dependencies stay intact");

        let _ = fs::remove_dir_all(root);
        Ok(())
    }



    #[test]
    fn blank_workdir_reports_worktree_unavailable() {
        let error =
            create_worktree_blocking("   ".to_string(), None).expect_err("blank workdir must fail");
        assert!(error.contains("worktree_unavailable"), "{error}");
        assert!(error.contains("no workspace directory"), "{error}");
    }
}
