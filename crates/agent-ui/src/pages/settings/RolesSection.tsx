import {
  type SubagentRole,
  updateAutoContinueAfterSubagents,
  updateDelegateOnlyMode,
  updateSubagentRoles,
} from "@liveagent/app/lib/settings/index";
import type { SettingsSectionProps } from "@liveagent/app/pages/settings/types";
import { Plus, SquarePen, Trash2 } from "@liveagent/ui/components/IconSet";
import { SettingsSection } from "@liveagent/ui/components/settings/SettingsLayout";
import { Badge } from "@liveagent/ui/components/ui/badge";
import { Button } from "@liveagent/ui/components/ui/button";
import { EmptyState } from "@liveagent/ui/components/ui/empty-state";
import { Switch } from "@liveagent/ui/components/ui/switch";
import { useLocale } from "@liveagent/ui/i18n/index";
import { createUuid } from "@liveagent/ui/lib/shared/id";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { ConfirmDeletePopover } from "@liveagent/ui/pages/settings/shared";
import { useState } from "react";
import { type SubagentRoleDraft, SubagentRoleModal } from "./SubagentRoleModal";

/**
 * 子代理「角色」设置。
 *
 * 角色 = 名字 + 强项 + 提示词 + 模型；主会话可以点名调用（「叫大肥鱼帮我…」），
 * 也可以由强项自动路由。模板（Agents 区）只是提示词库，两者互不替代。
 */
export function RolesSection(props: SettingsSectionProps) {
  const { settings, setSettings } = props;
  const { t } = useLocale();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<SubagentRole | null>(null);

  const roles = settings.system.subagentRoles;
  const enabledCount = roles.filter((role) => role.enabled).length;

  function openAdd() {
    setEditingRole(null);
    setModalOpen(true);
  }

  function openEdit(role: SubagentRole) {
    setEditingRole(role);
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    setEditingRole(null);
  }

  function handleSave(data: SubagentRoleDraft) {
    setSettings((prev) => {
      const current = prev.system.subagentRoles;
      const next = editingRole
        ? current.map((role) => (role.id === editingRole.id ? { ...role, ...data } : role))
        : [...current, { id: createUuid(), ...data }];
      return updateSubagentRoles(prev, next);
    });
  }

  function handleDelete(id: string) {
    setSettings((prev) =>
      updateSubagentRoles(
        prev,
        prev.system.subagentRoles.filter((role) => role.id !== id),
      ),
    );
  }

  function handleToggleEnabled(id: string, enabled: boolean) {
    setSettings((prev) =>
      updateSubagentRoles(
        prev,
        prev.system.subagentRoles.map((role) => (role.id === id ? { ...role, enabled } : role)),
      ),
    );
  }

  function modelLabel(role: SubagentRole) {
    if (role.followSessionModel) return t("settings.rolesFollowSessionShort");
    const provider = settings.customProviders.find((item) => item.id === role.providerId);
    const providerName = provider?.name ?? t("settings.rolesProviderMissing");
    return `${providerName} · ${role.model || t("settings.rolesModelMissing")}`;
  }

  return (
    <>
      <div className="settings-roles-section space-y-7">
        <SettingsSection
          title={t("settings.rolesTitle")}
          description={t("settings.rolesHint")}
          actions={
            <>
              <div className="flex items-center gap-1.5">
                <Badge variant="muted" size="compact" className="h-5 px-2 tabular-nums">
                  {roles.length} {t("settings.rolesCount")}
                </Badge>
                {enabledCount > 0 ? (
                  <Badge variant="muted" size="compact" className="h-5 px-2 tabular-nums">
                    {enabledCount} {t("settings.rolesEnabledCount")}
                  </Badge>
                ) : null}
              </div>
              <Button size="sm" className="gap-1.5" onClick={openAdd}>
                <Plus className="size-3.5" />
                {t("settings.rolesAdd")}
              </Button>
            </>
          }
        >
          <div className="mb-2 flex items-center justify-between gap-3 rounded-xl bg-settings-tile px-4 py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">
                {t("settings.rolesAutoContinue")}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {t("settings.rolesAutoContinueHint")}
              </p>
            </div>
            <Switch
              checked={settings.system.autoContinueAfterSubagents !== false}
              onCheckedChange={(checked) =>
                setSettings((prev) => updateAutoContinueAfterSubagents(prev, checked))
              }
              aria-label={t("settings.rolesAutoContinue")}
            />
          </div>
          <div className="mb-2 flex items-center justify-between gap-3 rounded-xl bg-settings-tile px-4 py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">
                {t("settings.rolesDelegateOnly")}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {t("settings.rolesDelegateOnlyHint")}
              </p>
            </div>
            <Switch
              checked={settings.system.delegateOnlyMode !== false}
              onCheckedChange={(checked) =>
                setSettings((prev) => updateDelegateOnlyMode(prev, checked))
              }
              aria-label={t("settings.rolesDelegateOnly")}
            />
          </div>
          {roles.length === 0 ? (
            <EmptyState variant="settings">
              <div className="space-y-1.5">
                <p className="text-sm font-medium text-foreground">{t("settings.rolesEmpty")}</p>
                <p className="mx-auto max-w-sm text-xs leading-relaxed text-muted-foreground">
                  {t("settings.rolesEmptyHint")}
                </p>
              </div>
            </EmptyState>
          ) : (
            <div className="space-y-2">
              {roles.map((role) => (
                <div key={role.id} className="group rounded-xl bg-settings-tile">
                  <div className="settings-card-row flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(role)}
                          className="cursor-pointer truncate text-left text-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {role.name}
                        </button>
                        <Badge size="compact" variant="muted">
                          {role.mode === "worktree"
                            ? t("settings.rolesModeWorktree")
                            : t("settings.rolesModeReadonly")}
                        </Badge>
                        {role.enabled ? null : (
                          <Badge size="compact" variant="muted">
                            {t("settings.rolesDisabledBadge")}
                          </Badge>
                        )}
                      </div>
                      {role.description ? (
                        <p
                          className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground"
                          title={role.description}
                        >
                          {role.description}
                        </p>
                      ) : null}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {role.strengths.map((tag) => (
                          <span
                            key={tag}
                            className={cn(
                              "rounded-full bg-foreground/[0.06] px-2 py-0.5 text-tiny text-foreground/70",
                            )}
                          >
                            {tag}
                          </span>
                        ))}
                        <span className="text-tiny text-muted-foreground/70">
                          {modelLabel(role)}
                        </span>
                      </div>
                    </div>

                    <div className="settings-card-actions flex items-center gap-1.5">
                      <Switch
                        size="sm"
                        checked={role.enabled}
                        onCheckedChange={(checked) => handleToggleEnabled(role.id, checked)}
                        aria-label={role.enabled ? t("settings.disable") : t("settings.enable")}
                      />
                      <div className={cn("ml-1 flex items-center gap-0.5")}>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-foreground"
                          onClick={() => openEdit(role)}
                          title={t("settings.edit")}
                        >
                          <SquarePen className="size-3.5" />
                        </Button>
                        <ConfirmDeletePopover
                          name={role.name}
                          onConfirm={() => handleDelete(role.id)}
                        >
                          {(open) => (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="text-muted-foreground hover:text-destructive"
                              onClick={open}
                              title={t("settings.delete")}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          )}
                        </ConfirmDeletePopover>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SettingsSection>
      </div>

      {modalOpen ? (
        <SubagentRoleModal
          initialData={editingRole ?? undefined}
          providers={settings.customProviders}
          onSave={handleSave}
          onClose={closeModal}
        />
      ) : null}
    </>
  );
}
