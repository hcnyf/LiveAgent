import {
  SettingsSelectContent,
  SettingsSelectTrigger,
} from "@liveagent/ui/components/settings/SettingsSelect";
import { Button } from "@liveagent/ui/components/ui/button";
import { Select, SelectItem, SelectValue } from "@liveagent/ui/components/ui/select";
import { toast } from "@liveagent/ui/components/ui/toast-manager";
import { useLocale } from "@liveagent/ui/i18n/index";
import {
  AgentActivationSwitch,
  SettingsGroup,
  SettingsRow,
} from "@liveagent/ui/pages/settings/shared";
import { invoke } from "@tauri-apps/api/core";
import { useMemo } from "react";
import { inferRuntimePlatform } from "../lib/runtimePlatform";
import { CLOSE_WINDOW_BEHAVIOR_OPTIONS } from "../lib/settings";
import { useTrayPrefs, writeTrayPrefs } from "../lib/tray/trayPrefs";
import type { SettingsSectionProps } from "../pages/settings/types";

export {
  buildFontFamilySelectOptions,
  FONT_FAMILY_CUSTOM_SELECT_VALUE,
  FONT_FAMILY_DEFAULT_SELECT_VALUE,
  fromFontFamilySelectValue,
  toFontFamilySelectValue,
} from "@liveagent/ui/lib/shared/fontFamily";

let fontFamiliesRequest: Promise<string[]> | undefined;

export function listLocalFontFamilies(): Promise<string[]> {
  fontFamiliesRequest ??= invoke<string[]>("system_list_font_families").catch(() => {
    fontFamiliesRequest = undefined;
    return [];
  });
  return fontFamiliesRequest;
}

export function SystemSettingsExtensions(props: SettingsSectionProps) {
  const { settings, setSettings } = props;
  const { t } = useLocale();
  const trayPrefs = useTrayPrefs();
  const isMacPlatform = useMemo(() => inferRuntimePlatform() === "macos", []);
  const backgroundOpacity = Math.round((settings.themeBackground?.opacity ?? 0.35) * 100);

  const pickBackground = async () => {
    try {
      const picked = await invoke<string | null>("system_pick_file", {
        filter_name: "Images",
        extensions: ["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"],
      });
      if (!picked) return;
      // 复制到 ~/.liveagent/background/，原图移走也不影响背景。
      const stored = await invoke<string>("system_set_theme_background", { path: picked });
      setSettings((previous) => ({
        ...previous,
        themeBackground: { path: stored, opacity: previous.themeBackground?.opacity ?? 0.35 },
      }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const clearBackground = async () => {
    try {
      await invoke("system_clear_theme_background");
    } catch {
      // 文件已不存在时也照样清掉设置。
    }
    setSettings((previous) => {
      const next = { ...previous };
      delete next.themeBackground;
      return next;
    });
  };

  return (
    <>
      <SettingsGroup title={t("settings.themeBackground")}>
        <SettingsRow
          title={t("settings.themeBackgroundImage")}
          description={t("settings.themeBackgroundDesc")}
          control={
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void pickBackground()}>
                {settings.themeBackground
                  ? t("settings.themeBackgroundReplace")
                  : t("settings.themeBackgroundChoose")}
              </Button>
              {settings.themeBackground ? (
                <Button size="sm" variant="ghost" onClick={() => void clearBackground()}>
                  {t("settings.themeBackgroundClear")}
                </Button>
              ) : null}
            </div>
          }
        />
        <SettingsRow
          title={t("settings.themeBackgroundOpacity")}
          description={t("settings.themeBackgroundOpacityDesc")}
          control={
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={backgroundOpacity}
              aria-label={t("settings.themeBackgroundOpacity")}
              disabled={!settings.themeBackground}
              onChange={(event) => {
                const opacity = Number(event.target.value) / 100;
                setSettings((previous) =>
                  previous.themeBackground
                    ? { ...previous, themeBackground: { ...previous.themeBackground, opacity } }
                    : previous,
                );
              }}
              className="w-40 accent-foreground disabled:opacity-40"
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t("settings.closeWindowBehavior")}>
        <SettingsRow
          title={t("settings.defaultCloseWindowBehavior")}
          description={
            settings.closeWindowBehavior === "minimize"
              ? t("settings.closeWindowMinimizeDesc")
              : t("settings.closeWindowExitDesc")
          }
          control={
            <Select
              value={settings.closeWindowBehavior}
              onValueChange={(value) =>
                setSettings((previous) => ({
                  ...previous,
                  closeWindowBehavior: value as (typeof CLOSE_WINDOW_BEHAVIOR_OPTIONS)[number],
                }))
              }
            >
              <SettingsSelectTrigger className="min-w-32 justify-between">
                <SelectValue>
                  {settings.closeWindowBehavior === "minimize"
                    ? t("settings.closeWindowMinimize")
                    : t("settings.closeWindowExit")}
                </SelectValue>
              </SettingsSelectTrigger>
              <SettingsSelectContent>
                {CLOSE_WINDOW_BEHAVIOR_OPTIONS.map((behavior) => (
                  <SelectItem key={behavior} value={behavior}>
                    {behavior === "minimize"
                      ? t("settings.closeWindowMinimize")
                      : t("settings.closeWindowExit")}
                  </SelectItem>
                ))}
              </SettingsSelectContent>
            </Select>
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t("settings.trayTitle")}>
        <SettingsRow
          title={t("settings.trayShowTitles")}
          description={t("settings.trayShowTitlesDesc")}
          control={
            <AgentActivationSwitch
              checked={trayPrefs.showConversationTitles}
              title={t("settings.trayShowTitles")}
              onToggle={() =>
                writeTrayPrefs({ showConversationTitles: !trayPrefs.showConversationTitles })
              }
            />
          }
        />
        {isMacPlatform ? (
          <SettingsRow
            title={t("settings.trayRunningBadge")}
            description={t("settings.trayRunningBadgeDesc")}
            control={
              <AgentActivationSwitch
                checked={trayPrefs.showRunningBadge}
                title={t("settings.trayRunningBadge")}
                onToggle={() => writeTrayPrefs({ showRunningBadge: !trayPrefs.showRunningBadge })}
              />
            }
          />
        ) : null}
      </SettingsGroup>
    </>
  );
}
