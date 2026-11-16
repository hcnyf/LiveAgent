//! 启动耗时探针。
//!
//! 每次启动把关键节点相对 `run()` 入口的毫秒数追加到
//! `~/.liveagent/startup-timing.log`（启动时先清空）。
//!
//! 为什么常驻：启动慢是"感知问题 + 分布在多个阶段"的典型，靠猜会把时间浪费在
//! 错误的分支上（本项目已经在这上面栽过两次：窗口位置记忆、记忆索引）。十几个
//! 小 append 只在启动期发生，运行期零开销。
//!
//! 判读：`window:shown` 减 `run:start` 就是用户感知的"点图标到看到窗口"；
//! 中间每行给出这一段花在哪。

use std::io::Write;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

static START: OnceLock<Instant> = OnceLock::new();
/// 串行化写入：setup / 后台线程 / 前端命令都会打点，避免行内交错。
static WRITE_LOCK: Mutex<()> = Mutex::new(());

fn log_path() -> Option<std::path::PathBuf> {
    Some(
        dirs::home_dir()?
            .join(".liveagent")
            .join("startup-timing.log"),
    )
}

/// 在 `run()` 的第一行调用：记录起点并清空上一次的日志。
pub fn begin() {
    let _ = START.set(Instant::now());
    if let Some(path) = log_path() {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(&path, b"");
    }
    mark("process:run-entry");
}

/// 打一个点（相对 `begin()` 的毫秒数）。任何失败都静默——探针不能影响启动。
pub fn mark(label: &str) {
    let Some(start) = START.get() else {
        return;
    };
    let elapsed = start.elapsed().as_millis();
    let Some(path) = log_path() else {
        return;
    };
    let Ok(_guard) = WRITE_LOCK.lock() else {
        return;
    };
    let line = format!("{elapsed:>6}ms  {label}\n");
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = file.write_all(line.as_bytes());
    }
}
