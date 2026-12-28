//! Skills 根目录解析、路径回显与路径 / 名称清洗。

use std::fs;
use std::path::{Component, Path, PathBuf};

const MAX_SKILL_NAME_LENGTH: usize = 64;
/// 文件系统单路径组件常见上限为 255 字节；留出余量，避免超长多字节名称 rename 失败。
const MAX_SKILL_NAME_BYTES: usize = 192;

pub fn app_storage_dir() -> Result<PathBuf, String> {
    let home =
        dirs::home_dir().ok_or_else(|| "Failed to locate the user home directory".to_string())?;
    let dir = home.join(format!(".{}", env!("CARGO_PKG_NAME")));
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create the application directory: {e}"))?;
    Ok(dir)
}

pub fn skills_root_dir() -> Result<PathBuf, String> {
    let dir = app_storage_dir()?.join("skills");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create the skills directory: {e}"))?;
    fs::canonicalize(&dir).map_err(|e| format!("Failed to resolve the skills directory: {e}"))
}

pub(crate) fn skill_root_display(root: &Path) -> String {
    let raw = root.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(stripped) = raw.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{}", stripped).replace('\\', "/");
        }
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return stripped.replace('\\', "/");
        }
    }
    raw.replace('\\', "/")
}

pub(crate) fn rel_to_root_str(root: &Path, abs: &Path) -> String {
    abs.strip_prefix(root)
        .unwrap_or(abs)
        .to_string_lossy()
        .replace('\\', "/")
}

pub(crate) fn display_path(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

pub(crate) fn ensure_within_skills_root_existing(
    root: &Path,
    target: &Path,
) -> Result<PathBuf, String> {
    let canon =
        fs::canonicalize(target).map_err(|e| format!("Failed to resolve the Skill file: {e}"))?;
    if !canon.starts_with(root) {
        return Err(format!(
            "Target Skill file is outside the skills root: {}",
            canon.display()
        ));
    }
    Ok(canon)
}

pub(crate) fn sanitize_skill_rel_path(input: &str) -> Result<PathBuf, String> {
    let raw = input.trim();
    if raw.is_empty() {
        return Err("Skill path cannot be empty".to_string());
    }

    let path = Path::new(raw);
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(_) | Component::RootDir => {
                return Err(format!("Skill path must be relative: {input}"));
            }
            Component::ParentDir => {
                return Err(format!("Skill path must not contain ..: {input}"));
            }
            Component::CurDir => {}
            Component::Normal(segment) => {
                let segment = segment.to_string_lossy();
                if segment.contains(':') || is_windows_reserved_path_component(&segment) {
                    return Err(format!("Invalid Skill path: {input}"));
                }
                out.push(segment.as_ref());
            }
        }
    }

    if out.as_os_str().is_empty() {
        return Err("Skill path cannot be empty".to_string());
    }

    Ok(out)
}

pub(crate) fn sanitize_skill_child_rel_path(input: &str) -> Result<PathBuf, String> {
    let rel = sanitize_skill_rel_path(input)?;
    if rel
        .components()
        .any(|component| matches!(component, Component::Normal(segment) if segment.to_string_lossy().starts_with('.')))
    {
        return Err(format!("Skill file path must not use hidden control directories: {input}"));
    }
    Ok(rel)
}

/// 宽松名称校验（用于本地导入/安装/列表/删除）：支持中文等 Unicode 名称、大小写字母、
/// 空格与常见符号，并不要求与源文件夹同名。
/// 同时保证返回值可以直接作为 `<skills_root>` 下的目录名组件安全使用：
/// 非空、非隐藏目录（`list` 会跳过 `.` 开头目录）、无路径分隔符/穿越段、无 Windows 非法字符。
pub(crate) fn sanitize_skill_name(input: &str) -> Result<String, String> {
    let name = input.trim();
    if name.is_empty() {
        return Err("Skill name cannot be empty".to_string());
    }
    // 至少含一个文字/字母/数字（汉字属 Unicode Alphabetic）：拒绝 `###`、`-` 这类纯标点名称。
    if !name.chars().any(char::is_alphanumeric) {
        return Err(format!(
            "Skill name '{name}' must contain at least one letter or digit"
        ));
    }
    if name.chars().count() > MAX_SKILL_NAME_LENGTH || name.len() > MAX_SKILL_NAME_BYTES {
        return Err(format!(
            "Skill name '{name}' is too long; maximum is {MAX_SKILL_NAME_LENGTH} characters ({MAX_SKILL_NAME_BYTES} bytes)"
        ));
    }
    if name.starts_with('.') || name.ends_with('.') || name.ends_with(' ') {
        return Err(format!(
            "Skill name '{name}' cannot start with '.' or end with '.' or a space"
        ));
    }
    if name.chars().any(|ch| {
        ch.is_control() || matches!(ch, '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*')
    }) {
        return Err(format!(
            "Skill name '{name}' contains characters not allowed in a folder name"
        ));
    }
    if is_windows_reserved_path_component(name) {
        return Err(format!("Skill name '{name}' is reserved on Windows"));
    }
    Ok(name.to_string())
}

/// 严格的 slug 名称校验（仅用于 ClawHub 可移植 slug 规范化等必须产出 ASCII slug 的场景）。
pub(crate) fn sanitize_portable_skill_slug(input: &str) -> Result<String, String> {
    let name = input.trim();
    if name.is_empty() {
        return Err("Skill name cannot be empty".to_string());
    }
    if name.len() > MAX_SKILL_NAME_LENGTH {
        return Err(format!(
            "Skill name '{name}' is too long; maximum is {MAX_SKILL_NAME_LENGTH}"
        ));
    }
    if !name
        .chars()
        .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
    {
        return Err(format!(
            "Skill name '{name}' must use lowercase letters, digits, and hyphens only"
        ));
    }
    if name.starts_with('-') || name.ends_with('-') || name.contains("--") {
        return Err(format!(
            "Skill name '{name}' cannot start/end with hyphen or contain consecutive hyphens"
        ));
    }
    if is_windows_reserved_path_component(name) {
        return Err(format!("Skill name '{name}' is reserved on Windows"));
    }
    Ok(name.to_string())
}

pub(crate) fn is_windows_reserved_path_component(input: &str) -> bool {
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

pub(crate) fn normalize_skill_name(raw_name: &str) -> String {
    let mut out = String::new();
    let mut previous_dash = false;
    for ch in raw_name.trim().chars().flat_map(char::to_lowercase) {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() {
            out.push(ch);
            previous_dash = false;
        } else if !previous_dash {
            out.push('-');
            previous_dash = true;
        }
    }
    out.trim_matches('-').to_string()
}

pub(crate) fn title_case_skill_name(skill_name: &str) -> String {
    skill_name
        .split('-')
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}
