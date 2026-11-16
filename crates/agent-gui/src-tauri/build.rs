fn main() {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR");
    let package_json = std::path::Path::new(&manifest_dir)
        .join("..")
        .join("package.json");
    println!("cargo:rerun-if-changed={}", package_json.display());
    println!("cargo:rerun-if-env-changed=LIVEAGENT_APP_VERSION");

    let app_version = std::env::var("LIVEAGENT_APP_VERSION")
        .ok()
        .map(|version| version.trim().to_owned())
        .filter(|version| !version.is_empty())
        .unwrap_or_else(|| {
            let package_json_text =
                std::fs::read_to_string(&package_json).expect("read app package.json for version");
            let package_json_value: serde_json::Value = serde_json::from_str(&package_json_text)
                .expect("parse app package.json for version");
            package_json_value
                .get("version")
                .and_then(serde_json::Value::as_str)
                .filter(|version| !version.trim().is_empty())
                .expect("app package.json version must be a non-empty string")
                .trim()
                .to_owned()
        });
    println!("cargo:rustc-env=LIVEAGENT_APP_VERSION={app_version}");

    // 应用显示名（托盘 tooltip / 标题栏 / 启动屏）的唯一真源是 tauri.conf.json 的
    // productName——`productName` 与 `identifier` 一起决定"这是哪个应用"（安装目录、
    // 开始菜单、MSI 升级链、单实例锁），所以显示名必须跟着它走，不能再各自硬编码。
    // 显式设 `LIVEAGENT_DISPLAY_NAME` 可覆盖（与 LIVEAGENT_APP_VERSION 同构）。
    let tauri_conf = std::path::Path::new(&manifest_dir).join("tauri.conf.json");
    println!("cargo:rerun-if-changed={}", tauri_conf.display());
    println!("cargo:rerun-if-env-changed=LIVEAGENT_DISPLAY_NAME");
    let display_name_from_config = std::env::var("LIVEAGENT_DISPLAY_NAME")
        .ok()
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .is_none();
    let display_name = std::env::var("LIVEAGENT_DISPLAY_NAME")
        .ok()
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| {
            let tauri_conf_text =
                std::fs::read_to_string(&tauri_conf).expect("read tauri.conf.json for productName");
            let tauri_conf_value: serde_json::Value =
                serde_json::from_str(&tauri_conf_text).expect("parse tauri.conf.json");
            tauri_conf_value
                .get("productName")
                .and_then(serde_json::Value::as_str)
                .filter(|name| !name.trim().is_empty())
                .expect("tauri.conf.json productName must be a non-empty string")
                .trim()
                .to_owned()
        });
    println!("cargo:rustc-env=LIVEAGENT_DISPLAY_NAME={display_name}");
    // 让测试能区分"来自配置"与"被显式覆盖"——前者才该断言等于 productName。
    println!(
        "cargo:rustc-env=LIVEAGENT_DISPLAY_NAME_FROM_CONFIG={}",
        if display_name_from_config { "1" } else { "0" }
    );

    // 应用标识符（identifier）决定 Windows 上 WebView2 的用户数据目录
    // （`%LOCALAPPDATA%\<identifier>\EBWebView`）。启动期清理 code cache 需要它，
    // 而 `tauri::generate_context!()` 一个 crate 里只能展开一次，所以与显示名同源
    // 在这里注入，不在 Rust 里再硬编码一份。
    println!("cargo:rerun-if-env-changed=LIVEAGENT_APP_IDENTIFIER");
    let identifier = std::env::var("LIVEAGENT_APP_IDENTIFIER")
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| {
            let tauri_conf_text =
                std::fs::read_to_string(&tauri_conf).expect("read tauri.conf.json for identifier");
            let tauri_conf_value: serde_json::Value =
                serde_json::from_str(&tauri_conf_text).expect("parse tauri.conf.json");
            tauri_conf_value
                .get("identifier")
                .and_then(serde_json::Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .expect("tauri.conf.json identifier must be a non-empty string")
                .trim()
                .to_owned()
        });
    println!("cargo:rustc-env=LIVEAGENT_APP_IDENTIFIER={identifier}");

    // v2 业务消息与 WebSocket 帧壳共用 agent-gateway 目录为 include 根。
    let gateway_root = std::path::Path::new(&manifest_dir)
        .join("..")
        .join("..")
        .join("agent-gateway");
    let proto_v2 = gateway_root.join("proto").join("v2").join("gateway.proto");
    let proto_v2_ws = gateway_root
        .join("proto")
        .join("v2")
        .join("gateway_ws.proto");

    println!("cargo:rerun-if-changed={}", proto_v2.display());
    println!("cargo:rerun-if-changed={}", proto_v2_ws.display());

    prost_build::Config::new()
        .compile_protos(&[proto_v2, proto_v2_ws], &[gateway_root])
        .expect("compile gateway protos");

    let is_windows_msvc = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    if is_windows_msvc {
        let manifest_path = std::path::Path::new(
            &std::env::var("OUT_DIR").expect("OUT_DIR for Windows app manifest"),
        )
        .join("windows-app-manifest.xml");
        std::fs::write(
            &manifest_path,
            r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
</assembly>
"#,
        )
        .expect("write Windows app manifest");
        let attributes = tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        tauri_build::try_build(attributes).expect("run Tauri build script");
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg=/MANIFESTINPUT:{}",
            manifest_path.display()
        );
    } else {
        tauri_build::build();
    }
}
