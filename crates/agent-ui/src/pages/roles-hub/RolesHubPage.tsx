import type { SettingsSectionProps } from "@liveagent/app/pages/settings/types";
import { HubHeader } from "@liveagent/ui/components/hub/HubChrome";
import { useLocale } from "@liveagent/ui/i18n";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { RolesSection } from "../settings/RolesSection";

/**
 * 侧边栏「角色」快捷入口的落地页。
 *
 * 和技能/MCP 一样是 hub 视图：直接复用设置页的角色分区，避免两套编辑界面漂移。
 */
export function RolesHubPage({ settings, setSettings }: SettingsSectionProps) {
  const { t } = useLocale();
  return (
    <div
      className={cn(
        "hub-page relative flex h-full min-h-0 flex-1 flex-col overflow-hidden",
        "bg-background",
      )}
    >
      <HubHeader title={t("settings.navRoles")} prominent />
      <div className="hub-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-6 sm:px-6 lg:px-8 xl:px-10">
        <div className="mx-auto w-full max-w-1320px">
          <RolesSection settings={settings} setSettings={setSettings} />
        </div>
      </div>
    </div>
  );
}
