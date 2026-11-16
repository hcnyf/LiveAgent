//! WebView2 的 code cache 维护（Windows）。
//!
//! 每次发版前端 bundle 的 hash 都会变，V8 的 code cache 按脚本 URL 存一套，
//! 旧条目**不会自己淘汰**：本机实测累积到 176 MB / 36 个文件。冷启动时 WebView2
//! 要先校验这一整份缓存，而窗口显形又在等前端骨架 ready，于是这段开销直接落在
//! 「点了图标多久看到窗口」上。
//!
//! 目录一旦被 webview 进程 mmap 就删不掉了，所以清理只能放在
//! **Tauri / WebView2 初始化之前**。清理是安全的（缓存会重建），代价只有清理后的
//! 第一次启动稍慢，之后仍然命中缓存。
//!
//! 阈值触发而不是每次启动都清：正常体量下这份缓存是有益的，无脑删等于每版都
//! 让它重新编译一遍。

/// 超过这个体积才清理（正常体量约 10–40 MB，176 MB 属于多版本累积）。
pub const CODE_CACHE_SIZE_LIMIT_BYTES: u64 = 128 * 1024 * 1024;

/// 体积判定（纯函数，便于单测）。严格大于阈值才清理。
pub fn exceeds_limit(total_bytes: u64, limit_bytes: u64) -> bool {
    total_bytes > limit_bytes
}

/// 启动期入口：在 Tauri / WebView2 初始化之前调用。
///
/// 非 Windows 平台没有 WebView2，直接空操作。
pub fn prune_code_cache_if_oversized() {
    #[cfg(target_os = "windows")]
    windows_impl::prune_code_cache_if_oversized();
}

/// 关掉自动清理的逃生开关（排查缓存相关问题时用）。
#[cfg(target_os = "windows")]
const DISABLE_ENV: &str = "LIVEAGENT_DISABLE_WEBVIEW_CACHE_PRUNE";

#[cfg(target_os = "windows")]
fn code_cache_dir() -> Option<std::path::PathBuf> {
    let dir = dirs::data_local_dir()?
        .join(crate::app_identity::APP_IDENTIFIER)
        .join("EBWebView")
        .join("Default")
        .join("Code Cache");
    dir.is_dir().then_some(dir)
}

#[cfg(target_os = "windows")]
fn directory_size(root: &std::path::Path) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if metadata.is_dir() {
                stack.push(entry.path());
            } else {
                total = total.saturating_add(metadata.len());
            }
        }
    }
    total
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use super::{code_cache_dir, directory_size, exceeds_limit, CODE_CACHE_SIZE_LIMIT_BYTES};

    pub(super) fn prune_code_cache_if_oversized() {
        if std::env::var_os(super::DISABLE_ENV).is_some() {
            return;
        }
        let Some(dir) = code_cache_dir() else {
            return;
        };
        let total = directory_size(&dir);
        if !exceeds_limit(total, CODE_CACHE_SIZE_LIMIT_BYTES) {
            return;
        }
        let mib = total / (1024 * 1024);
        match std::fs::remove_dir_all(&dir) {
            Ok(()) => eprintln!(
                "pruned WebView2 code cache: {mib} MiB at {}",
                dir.display()
            ),
            // 另一个实例正在跑时文件被 mmap 占用，删除会失败——只记录，绝不阻断启动；
            // 下一版启动（或该实例退出后）会再试。
            Err(error) => eprintln!("failed to prune WebView2 code cache ({mib} MiB): {error}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::exceeds_limit;

    #[test]
    fn prunes_only_above_the_limit() {
        assert!(!exceeds_limit(0, 100));
        assert!(!exceeds_limit(100, 100));
        assert!(exceeds_limit(101, 100));
        assert!(exceeds_limit(176 * 1024 * 1024, 128 * 1024 * 1024));
    }
}
