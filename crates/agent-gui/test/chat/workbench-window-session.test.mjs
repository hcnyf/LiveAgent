import { readStyleSource } from "../../../agent-ui/test-support/style-values.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const workbench = loader.loadModule("@liveagent/ui/lib/workbench/index.ts");

function pane(paneId, conversationId) {
  return {
    paneId,
    surface: {
      kind: "conversation",
      conversationId,
      project: { projectId: `p-${conversationId}`, projectPathKey: `/w/${conversationId}` },
    },
    view: {},
  };
}

function terminalPane(paneId, surfaceId) {
  return {
    paneId,
    surface: {
      kind: "localTerminal",
      surfaceId,
      project: { projectId: `p-${surfaceId}`, projectPathKey: `/w/${surfaceId}` },
      launchSpec: { cwd: `/w/${surfaceId}` },
    },
    view: {},
  };
}

function unsupportedPane(paneId) {
  return {
    paneId,
    surface: {
      kind: "unsupported",
      originalKind: "future-kind",
      raw: { kind: "future-kind" },
    },
    view: {},
  };
}

function threePaneLayout() {
  return {
    schemaVersion: workbench.WORKBENCH_LAYOUT_SCHEMA_VERSION,
    revision: 7,
    root: {
      type: "split",
      splitId: "s1",
      axis: "horizontal",
      ratio: 0.5,
      first: { type: "leaf", paneId: "pane-a" },
      second: {
        type: "split",
        splitId: "s2",
        axis: "vertical",
        ratio: 0.5,
        first: { type: "leaf", paneId: "pane-b" },
        second: { type: "leaf", paneId: "pane-c" },
      },
    },
    panes: {
      "pane-a": pane("pane-a", "conv-a"),
      "pane-b": pane("pane-b", "conv-b"),
      "pane-c": pane("pane-c", "conv-c"),
    },
    focusedPaneId: "pane-b",
  };
}

function mixedLayout() {
  const layout = threePaneLayout();
  layout.panes["pane-b"] = terminalPane("pane-b", "term-b");
  layout.panes["pane-c"] = unsupportedPane("pane-c");
  return layout;
}

test("layout validation reports a terminal cwd outside its project", () => {
  const layout = mixedLayout();
  layout.panes["pane-b"].surface.launchSpec.cwd = "/w/term-b/../../etc";
  const issues = workbench.collectWorkbenchLayoutIssues(layout);
  assert.equal(
    issues.some((entry) => entry.code === "terminal-cwd-outside-project"),
    true,
  );
  assert.equal(workbench.isWorkbenchLayoutValid(layout), false);
});

test("startup paints theme and shell before progressively hydrating pane contents", () => {
  const htmlSource = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const appSource = readFileSync(new URL("../../src/App.tsx", import.meta.url), "utf8");
  const appBootSource = readFileSync(
    new URL("../../src/components/app/AppBootShell.tsx", import.meta.url),
    "utf8",
  );
  const appStyles = readStyleSource(new URL("../../src/index.css", import.meta.url));
  const paneLoadingSource = readFileSync(
    new URL("../../src/components/app/PaneLoadingSkeleton.tsx", import.meta.url),
    "utf8",
  );
  const tauriConfigSource = readFileSync(
    new URL("../../src-tauri/tauri.conf.json", import.meta.url),
    "utf8",
  );
  const tauriMacConfigSource = readFileSync(
    new URL("../../src-tauri/tauri.macos.conf.json", import.meta.url),
    "utf8",
  );
  const tauriWindowsConfigSource = readFileSync(
    new URL("../../src-tauri/tauri.windows.conf.json", import.meta.url),
    "utf8",
  );
  const tauriWindowsReleaseConfigSource = readFileSync(
    new URL("../../src-tauri/tauri.windows.release.conf.json", import.meta.url),
    "utf8",
  );
  const appCommandSource = readFileSync(
    new URL("../../src-tauri/src/commands/app/app.rs", import.meta.url),
    "utf8",
  );
  const tauriLibSource = readFileSync(
    new URL("../../src-tauri/src/lib.rs", import.meta.url),
    "utf8",
  );
  const chatSource = readFileSync(
    new URL("../../src/pages/ChatPage.tsx", import.meta.url),
    "utf8",
  );
  const transcriptLoadingSource = readFileSync(
    new URL("../../src/pages/chat/transcript/TranscriptLoadingStates.tsx", import.meta.url),
    "utf8",
  );
  const transcriptSource = readFileSync(
    new URL("../../src/pages/chat/transcript/ChatTranscript.tsx", import.meta.url),
    "utf8",
  );
  const transcriptListSource = readFileSync(
    new URL("../../src/pages/chat/transcript/TranscriptList.tsx", import.meta.url),
    "utf8",
  );
  const historyActionsSource = readFileSync(
    new URL("../../src/pages/chat/history/useConversationHistoryActions.ts", import.meta.url),
    "utf8",
  );
  const settingsDbSource = readFileSync(
    new URL("../../src-tauri/src/commands/config/settings/db.rs", import.meta.url),
    "utf8",
  );
  const chatRuntimeHostSource = readFileSync(
    new URL("../../src/pages/chat/runtime/ChatRuntimeHost.ts", import.meta.url),
    "utf8",
  );
  const sendChatTurnSource = readFileSync(
    new URL("../../src/pages/chat/runtime/useSendChatTurn.ts", import.meta.url),
    "utf8",
  );
  const extractionControllerSource = readFileSync(
    new URL("../../src/lib/chat/memory/extractionController.ts", import.meta.url),
    "utf8",
  );
  const conversationPaneHostSource = readFileSync(
    new URL("../../src/pages/chat/surfaces/ConversationPaneHost.tsx", import.meta.url),
    "utf8",
  );

  const themeScript = htmlSource.indexOf('localStorage.getItem("liveagent.ui-settings.v1")');
  const staticShell = htmlSource.indexOf('data-static-boot-shell=""');
  const frontendReady = htmlSource.indexOf('invoke("app_frontend_ready")');
  const appScript = htmlSource.indexOf('src="/src/main.tsx"');
  assert.ok(themeScript >= 0 && themeScript < appScript);
  assert.ok(staticShell >= 0 && staticShell < appScript);
  assert.ok(frontendReady >= 0 && frontendReady < appScript);
  // 启动页背景必须与主界面 --background/--foreground 一致，且随主题切换。
  const tokensSource = readFileSync(
    new URL("../../../agent-ui/src/styles/tokens.css", import.meta.url),
    "utf8",
  );
  const readToken = (source, selector, name) => {
    const block = source.slice(source.indexOf(`${selector} {`));
    return block.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim();
  };
  for (const [selector, htmlSelector] of [
    [":root", ":root"],
    [".dark", "html.dark"],
  ]) {
    for (const name of ["background", "foreground"]) {
      assert.equal(
        readToken(htmlSource, htmlSelector, name),
        readToken(tokensSource, selector, name),
        `boot ${htmlSelector} --${name} must match tokens.css`,
      );
    }
  }
  assert.doesNotMatch(htmlSource, /--liveagent-boot-|#12141c/);
  assert.match(htmlSource, /background: hsl\(var\(--background\)\)/);
  assert.match(
    htmlSource,
    /class="app-boot-icon" src="\/src-tauri\/icons\/icon-simple\.png"/,
  );
  assert.match(htmlSource, /class="app-boot-progress"/);
  assert.match(htmlSource, /@keyframes app-boot-progress/);
  assert.doesNotMatch(htmlSource, /boot-sidebar|boot-pane-body|boot-bubble/);
  assert.match(appBootSource, /import iconSimpleUrl from .*icon-simple\.png/);
  assert.match(appBootSource, /className="app-boot-icon" src=\{iconSimpleUrl\}/);
  assert.match(appBootSource, /className="app-boot-progress"/);
  assert.doesNotMatch(appBootSource, /PaneLoadingSkeleton/);
  assert.match(
    htmlSource,
    /requestAnimationFrame\(\(\) => \{\s*window\.requestAnimationFrame\(\(\) => \{/,
  );
  assert.match(htmlSource, /setTimeout\(revealOnce, 250\)/);
  assert.match(tauriConfigSource, /"visible": false/);
  assert.match(tauriMacConfigSource, /"visible": false/);
  // 平台覆盖配置按 RFC 7396 整体替换 app.windows（数组不合并），基础配置里的
  // visible:false 会被静默丢掉 → 窗口创建即可见，先以未渲染的白色 WebView 出现在
  // 系统默认位置，再被 setup() 的还原逻辑"跳"到记忆位置。每个覆盖配置都必须自带。
  assert.match(tauriWindowsConfigSource, /"visible": false/);
  assert.match(tauriWindowsReleaseConfigSource, /"visible": false/);
  // 同理（同一套数组替换）：去掉窗口阴影的 shadow:false 也必须每个覆盖配置自带。
  assert.match(tauriConfigSource, /"shadow": false/);
  assert.match(tauriMacConfigSource, /"shadow": false/);
  assert.match(tauriWindowsConfigSource, /"shadow": false/);
  assert.match(tauriWindowsReleaseConfigSource, /"shadow": false/);
  assert.match(appCommandSource, /pub fn app_frontend_ready/);
  assert.match(appCommandSource, /ready_state\.0\.store\(true, Ordering::SeqCst\)/);
  assert.match(tauriLibSource, /commands::app::app_frontend_ready/);
  assert.match(tauriLibSource, /FrontendReadyState::default/);
  assert.match(tauriLibSource, /if !ready_state\.0\.load\(Ordering::SeqCst\)/);
  assert.match(tauriLibSource, /PageLoadEvent::Started/);
  assert.match(tauriLibSource, /ready_state\.0\.store\(false, Ordering::SeqCst\)/);
  assert.match(tauriLibSource, /window\.hide\(\)/);
  // 前端若始终不上报 ready，窗口会永久隐藏；必须有超时兜底把它显示出来。
  assert.match(tauriLibSource, /fn spawn_frontend_ready_watchdog/);
  assert.match(tauriLibSource, /spawn_frontend_ready_watchdog\(app\.handle\(\)\)/);
  assert.match(appSource, /chatPageModule \?\?= import\("\.\/pages\/ChatPage"\)/);
  assert.match(
    appSource,
    /const persistedSettingsPromise = loadPersistedSettingsWithDefaults\(\);[\s\S]{0,320}void loadChatPage\(\);[\s\S]{0,160}await persistedSettingsPromise/,
  );
  assert.match(appSource, /getBootAlignedDefaultSettings/);
  assert.match(appSource, /document\.documentElement\.classList\.contains\("dark"\)/);
  assert.doesNotMatch(appSource, /\nvoid loadChatPage\(\);/);
  assert.match(appSource, /import\("\.\/lib\/shortcuts\/globalShortcuts"\)/);
  assert.match(appSource, /import\("@liveagent\/ui\/lib\/automation\/index"\)/);
  assert.match(appSource, /backgroundHostsReady/);
  assert.match(appSource, /requestIdleCallback\(revealBackgroundHosts/);
  assert.match(chatRuntimeHostSource, /import\("\.\.\/turns\/runAgentConversationTurn"\)/);
  assert.match(chatRuntimeHostSource, /import\("\.\.\/turns\/runTextConversationTurn"\)/);
  assert.doesNotMatch(
    chatRuntimeHostSource,
    /import \{[\s\S]{0,100}runAgentConversationTurn[\s\S]{0,100}\} from/,
  );
  assert.match(sendChatTurnSource, /import\("\.\.\/\.\.\/\.\.\/lib\/memory\/prompts\/injection"\)/);
  assert.match(
    sendChatTurnSource,
    /import\("\.\.\/\.\.\/\.\.\/lib\/chat\/memory\/injectionController"\)/,
  );
  assert.match(extractionControllerSource, /import\("\.\/extractionEngine"\)/);
  assert.doesNotMatch(extractionControllerSource, /runMemoryExtraction,\s*\} from/);
  assert.doesNotMatch(appSource, /import \{ ChatPage \} from "\.\/pages\/ChatPage"/);
  assert.match(appSource, /if \(!settingsReady\)[\s\S]{0,220}<AppBootShell/);
  assert.ok(chatSource.indexOf("useWorkspaceProjects({") < chatSource.indexOf("sidebarStore.start()"));
  assert.match(chatSource, /import\("\.\/chat\/surfaces\/ConversationPaneHost"\)/);
  assert.doesNotMatch(chatSource, /from "\.\/chat";/);
  assert.match(
    chatSource,
    /<Suspense fallback=\{<PaneLoadingSkeleton label=\{t\("app\.loading"\)\} \/>\}>/,
  );
  assert.match(chatSource, /deferHydration=\{!paneContext\.isFocused\}/);
  assert.match(conversationPaneHostSource, /window\.requestIdleCallback\(hydrate/);
  assert.match(historyActionsSource, /await backgroundHydration/);
  assert.match(settingsDbSource, /SCHEMA_INITIALIZED\.get\(\)\.is_none\(\)/);
  assert.match(transcriptLoadingSource, /<PaneLoadingSkeleton/);
  assert.doesNotMatch(transcriptLoadingSource, /LoaderCircle/);
  assert.match(paneLoadingSource, /data-pane-loading-motion="static"/);
  assert.doesNotMatch(paneLoadingSource.replaceAll("animate-none", ""), /animate-|shimmer|pulse|workbench-pane-restoring/);
  assert.match(paneLoadingSource, /max-w-transcript-web/);
  assert.doesNotMatch(appStyles, /workbench(?:PaneLoadingIn|RestoreThread)/);
  assert.match(transcriptSource, /DEFER_REVEAL_HISTORY_ITEM_THRESHOLD = 120/);
  assert.match(
    transcriptSource,
    /shouldDeferTranscriptReveal \? handleFirstLayoutSettled : undefined/,
  );
  assert.match(transcriptListSource, /stableFrames >= 1/);
  assert.match(transcriptListSource, /performance\.now\(\) - startedAt > 240/);
});

test("startup keeps disk maintenance off the critical path", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const tauriLibSource = read("../../src-tauri/src/lib.rs");
  const skillsBuiltinSource = read("../../src-tauri/src/services/skills/builtin.rs");
  const skillsManagerSource = read("../../src-tauri/src/services/skills/manager.rs");

  // skills 种子 + 扩展同步都是同步目录 IO，必须跑在后台线程；
  // setup 里只留一个 spawn 调用，否则又会把首帧顶后。
  assert.match(tauriLibSource, /spawn_startup_disk_maintenance\(app\.handle\(\)\.clone\(\)\)/);
  const spawnFnStart = tauriLibSource.indexOf("fn spawn_startup_disk_maintenance");
  assert.ok(spawnFnStart >= 0, "缺少 spawn_startup_disk_maintenance");
  const spawnFnBody = tauriLibSource.slice(
    spawnFnStart,
    tauriLibSource.indexOf("\n}\n", spawnFnStart),
  );
  assert.match(spawnFnBody, /std::thread::spawn/);
  assert.match(spawnFnBody, /ensure_builtin_agent_skills_sync/);
  assert.match(spawnFnBody, /sync_bundled_browser_extension/);
  assert.match(spawnFnBody, /mark_builtin_seed_finished/);

  // 种子与「前端一启动就 list skills」之间的竞态：命令入口有界等待，超时放行。
  assert.match(skillsBuiltinSource, /fn wait_for_builtin_seed/);
  assert.match(skillsBuiltinSource, /wait_timeout/);
  assert.match(
    skillsManagerSource,
    /wait_for_builtin_seed\(std::time::Duration::from_secs\(5\)\)/,
  );

  // WebView2 的 code cache 不再自动清理：那是浏览器自己的缓存，删了只会让下一次
  // 启动重新编译；启动期的优化一律走"不阻塞主线程"，不是"删用户的缓存"。
  assert.doesNotMatch(tauriLibSource, /prune_code_cache_if_oversized/);
});

test("memory index rebuild stays off the startup path and stays incremental", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const storeSource = read("../../src-tauri/src/services/memory/store.rs");
  const maintenanceSource = read("../../src-tauri/src/services/memory/maintenance.rs");
  const schemaSource = read("../../src-tauri/src/services/memory/schema.rs");
  const tauriLibSource = read("../../src-tauri/src/lib.rs");

  // 全量重建是秒级 IO（实测 158 个文件 5.5s）。open() 跑在 Tauri/WebView2 初始化
  // 之前，一旦在这里同步重建，这 5.5s 会原封不动加到「点图标到看到窗口」上。
  const openBody = storeSource.slice(
    storeSource.indexOf("pub fn open()"),
    storeSource.indexOf("pub fn list("),
  );
  assert.doesNotMatch(openBody, /reconcile\(\)/, "MemoryStore::open 不得同步重建索引");
  assert.match(tauriLibSource, /spawn_startup_reconcile\(Arc::clone\(&memory_store\)\)/);
  assert.match(maintenanceSource, /pub\(crate\) fn spawn_startup_reconcile/);
  assert.match(maintenanceSource, /std::thread::spawn/);

  // 增量：不再整表清空，而是按 (file_mtime, file_size, archived) 指纹跳过未变文件；
  // 磁盘上消失的文件才删行。
  const reconcileBody = maintenanceSource.slice(
    maintenanceSource.indexOf("fn reconcile"),
    maintenanceSource.indexOf("fn archive_old_dailies"),
  );
  assert.doesNotMatch(reconcileBody, /DELETE FROM memory_meta;/, "reconcile 不得整表清空");
  assert.match(reconcileBody, /load_index_file_stamps/);
  assert.match(reconcileBody, /file_mtime/);
  assert.match(reconcileBody, /delete_index_rows/);
  assert.match(schemaSource, /fn load_index_file_stamps/);

  // 重建期间读者必须看到旧快照：外层 BEGIN IMMEDIATE + 内层 SAVEPOINT
  // （内层若写回 transaction()，SQLite 会拒绝嵌套事务，重建整个失败）。
  assert.match(maintenanceSource, /BEGIN IMMEDIATE/);
  assert.match(maintenanceSource, /ROLLBACK/);
  assert.match(schemaSource, /conn\s*\.savepoint\(\)/);
});

test("planning store resolves the time zone before opening its write transaction", () => {
  const storeSource = readFileSync(
    new URL("../../src-tauri/src/services/planning/store.rs", import.meta.url),
    "utf8",
  );
  const start = storeSource.indexOf("pub fn with_connection");
  assert.ok(start >= 0, "找不到 with_connection");
  // `fn snapshot` 在文件里出现多次（前面还有一个），所以按固定窗口取，不按标记切。
  const body = storeSource.slice(start, start + 6000);
  const tz = body.indexOf("super::time::default_zone()");
  const tx = body.indexOf("conn.transaction()");
  assert.ok(tz >= 0, "with_connection 里找不到时区解析");
  assert.ok(tx >= 0, "with_connection 里找不到写事务");
  // default_zone() 会经 load_runtime_default_time_zone → open_db() 打开同一个
  // config.sqlite 并跑 initialize_schema（写）。放进写事务里就是自己锁自己，
  // 要等满 busy_timeout 的 5 秒（实测启动时 PlanningStore::open 因此 5.55s）。
  assert.ok(tz < tx, "default_zone() 必须在写事务之前解析");
});

test("startup timing probe stays wired", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const probeSource = read("../../src-tauri/src/startup_timing.rs");
  const tauriLibSource = read("../../src-tauri/src/lib.rs");
  const appCommandSource = read("../../src-tauri/src/commands/app/app.rs");

  // 启动慢的归因只能靠分段计时：日志路径、起点、关键边界都必须存在。
  assert.match(probeSource, /startup-timing\.log/);
  assert.match(tauriLibSource, /startup_timing::begin\(\)/);
  for (const mark of [
    "store:planning",
    "store:automation",
    "store:memory",
    "tauri:built",
    "setup:start",
    "setup:history-db",
    "setup:done",
    "event-loop:start",
    "webview:page-load-started",
  ]) {
    assert.ok(
      tauriLibSource.includes(`startup_timing::mark("${mark}")`),
      `lib.rs 缺少启动打点 ${mark}`,
    );
  }
  assert.match(appCommandSource, /startup_timing::mark\("frontend:ready"\)/);
  assert.match(appCommandSource, /startup_timing::mark\("window:shown"\)/);
});


