//! Windows 通知的「点击回到主窗口」实现。
//!
//! 为什么不用 `tauri-plugin-notification`（底层 `notify-rust` →
//! `tauri-winrt-notification`）：那条路径的 `show()` 每次都在函数内部临时创建
//! `ToastNotification`，函数返回即释放；而 WinRT 的 `Activated` / `Dismissed`
//! 处理器是挂在**那个对象**上的。对象一释放，通知栏里的条目就变成点了没反应
//! （气泡本身还显示，所以很容易误判成"聚焦失败"）。
//!
//! 这里自己建 toast：常驻线程持有 `ToastNotification`，直到用户点击（激活）或
//! 在通知中心关掉它。点击后经 `run_on_main_thread` 回到主线程执行
//! [`crate::show_main_window`]，与托盘 / 单实例转发走同一条唤起路径。
//!
//! AUMID 用 Tauri 的 `identifier`：安装包创建的开始菜单快捷方式里
//! `System.AppUserModel.ID` 就是它，两者必须一致，否则通知根本发不出来。

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::OnceLock;

use windows::core::HSTRING;
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{
    ToastDismissalReason, ToastNotification, ToastNotificationManager,
};

/// 常驻线程同时保活的 toast 上限。
///
/// 每一条都占一个 WinRT 对象 + 两个事件处理器；通知中心里过老的条目 Windows
/// 自己也会回收。超出上限时丢掉最旧的一条：它随之失去点击响应，可接受。
const MAX_LIVE_TOASTS: usize = 24;

enum Message {
    /// 发一条通知（标题与正文已由前端本地化）。
    Show { title: String, body: String },
    /// 用户点了通知正文 / 气泡。
    Activated(u64),
    /// 通知被收起、超时或程序隐藏。
    Dismissed(u64, Option<ToastDismissalReason>),
}

struct LiveToast {
    id: u64,
    /// 必须持有：事件处理器挂在这个对象上，drop 就等于摘掉回调。
    _notification: ToastNotification,
}

/// 通知线程的入口。首次发通知时创建，之后一直复用。
static COMMANDS: OnceLock<Sender<Message>> = OnceLock::new();

/// 发一条系统通知；点击通知正文时把主窗口拉回前台。
///
/// 失败只打日志：通知是锦上添花，不能影响会话流程（调用方也是这么约定的）。
pub(super) fn show(app: &tauri::AppHandle, title: &str, body: &str) {
    let message = Message::Show {
        title: title.to_string(),
        body: body.to_string(),
    };
    if sender(app).send(message).is_err() {
        eprintln!("failed to show system notification: toast worker is gone");
    }
}

fn sender(app: &tauri::AppHandle) -> &'static Sender<Message> {
    COMMANDS.get_or_init(|| {
        let (commands, incoming) = channel();
        let worker_commands = commands.clone();
        let app = app.clone();
        if let Err(error) = std::thread::Builder::new()
            .name("liveagent-toast".to_string())
            .spawn(move || run_worker(app, incoming, worker_commands))
        {
            // 线程起不来就退化成"没有通知"：接收端随闭包一起释放，后续 send 会失败。
            eprintln!("failed to spawn toast worker: {error}");
        }
        commands
    })
}

fn run_worker(app: tauri::AppHandle, incoming: Receiver<Message>, commands: Sender<Message>) {
    // 通知与事件都走同一条 channel，单线程串行处理，不必自己写 select。
    init_apartment();
    let mut live: Vec<LiveToast> = Vec::new();
    let mut next_id: u64 = 0;
    for message in incoming {
        match message {
            Message::Show { title, body } => {
                next_id = next_id.wrapping_add(1);
                match build_and_show(&app, next_id, &title, &body, &commands) {
                    Ok(notification) => {
                        if live.len() >= MAX_LIVE_TOASTS {
                            live.remove(0);
                        }
                        live.push(LiveToast {
                            id: next_id,
                            _notification: notification,
                        });
                    }
                    Err(error) => eprintln!("failed to show system notification: {error}"),
                }
            }
            Message::Activated(id) => {
                // 点过就被通知中心移除了，对象可以放掉。
                live.retain(|entry| entry.id != id);
                focus_main_window(&app);
            }
            Message::Dismissed(id, reason) => {
                // TimedOut 只是气泡收起，条目还在通知中心，留着对象之后点击仍能回窗；
                // 原因未知（None）同理，宁可多留一条。
                let closed = reason.is_some_and(|reason| reason != ToastDismissalReason::TimedOut);
                if closed {
                    live.retain(|entry| entry.id != id);
                }
            }
        }
    }
}

fn build_and_show(
    app: &tauri::AppHandle,
    id: u64,
    title: &str,
    body: &str,
    events: &Sender<Message>,
) -> windows::core::Result<ToastNotification> {
    let document = XmlDocument::new()?;
    document.LoadXml(&HSTRING::from(toast_xml(title, body)))?;
    let notification = ToastNotification::CreateToastNotification(&document)?;

    let activated_events = events.clone();
    notification.Activated(&TypedEventHandler::new(move |_sender, _args| {
        let _ = activated_events.send(Message::Activated(id));
        Ok(())
    }))?;

    let dismissed_events = events.clone();
    notification.Dismissed(&TypedEventHandler::new(move |_sender, args| {
        let _ = dismissed_events.send(Message::Dismissed(id, dismissed_reason(&args)));
        Ok(())
    }))?;

    let notifier =
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id(app)))?;
    notifier.Show(&notification)?;
    Ok(notification)
}

fn dismissed_reason(
    args: &Option<windows::UI::Notifications::ToastDismissedEventArgs>,
) -> Option<ToastDismissalReason> {
    args.as_ref()?.Reason().ok()
}

/// 通知归属的 AUMID：与开始菜单快捷方式里的 `System.AppUserModel.ID` 相同。
fn app_id(app: &tauri::AppHandle) -> String {
    app.config().identifier.clone()
}

fn focus_main_window(app: &tauri::AppHandle) {
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if let Err(error) = crate::show_main_window(&handle) {
            eprintln!("failed to focus LiveAgent window from notification: {error}");
        }
    }) {
        eprintln!("failed to schedule LiveAgent window focus: {error}");
    }
}

/// WinRT 激活要求本线程初始化过 COM；重复初始化返回 `S_FALSE`，模式冲突返回
/// `RPC_E_CHANGED_MODE`，两种都无害，忽略即可（线程活到进程退出，不需要卸载）。
fn init_apartment() {
    use windows_sys::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    unsafe {
        let _ = CoInitializeEx(std::ptr::null(), COINIT_MULTITHREADED as u32);
    }
}

fn toast_xml(title: &str, body: &str) -> String {
    format!(
        concat!(
            r#"<toast activationType="foreground"><visual>"#,
            r#"<binding template="ToastGeneric">"#,
            "<text>{title}</text><text>{body}</text>",
            r#"</binding></visual></toast>"#
        ),
        title = escape_xml_text(title),
        body = escape_xml_text(body),
    )
}

fn escape_xml_text(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&apos;"),
            // XML 1.0 不接受的控制字符会让 LoadXml 整条失败；换行/制表符合法，保留。
            '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' => {}
            _ => escaped.push(character),
        }
    }
    escaped
}

#[cfg(test)]
mod tests {
    use super::{escape_xml_text, toast_xml};
    use windows::core::HSTRING;
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::Foundation::TypedEventHandler;
    use windows::UI::Notifications::ToastNotification;

    #[test]
    fn escapes_markup_in_notification_text() {
        assert_eq!(
            escape_xml_text(r#"<b>A&B</b> "quoted""#),
            "&lt;b&gt;A&amp;B&lt;/b&gt; &quot;quoted&quot;"
        );
    }

    #[test]
    fn drops_control_characters_but_keeps_newlines() {
        assert_eq!(escape_xml_text("a\u{0}b\nc\td"), "ab\nc\td");
    }

    #[test]
    fn builds_generic_toast_with_both_lines() {
        let xml = toast_xml("完成", "会话已结束");
        assert!(xml.contains(r#"template="ToastGeneric""#));
        assert!(xml.contains("<text>完成</text>"));
        assert!(xml.contains("<text>会话已结束</text>"));
    }

    /// 真的交给 WinRT 解析一遍：XML 写错（未转义、模板名不对）只有运行时才会暴露。
    #[test]
    fn winrt_accepts_generated_toast_xml() {
        super::init_apartment();
        let document = XmlDocument::new().expect("create xml document");
        document
            .LoadXml(&HSTRING::from(toast_xml("会话完成 & 提醒", "结果 <已完成>")))
            .expect("generated toast xml should load");
        let notification =
            ToastNotification::CreateToastNotification(&document).expect("create toast");
        // 处理器挂得上，说明这个对象确实可以接收点击（也就是能保活）。
        notification
            .Activated(&TypedEventHandler::new(|_sender, _args| Ok(())))
            .expect("attach activated handler");
    }
}
