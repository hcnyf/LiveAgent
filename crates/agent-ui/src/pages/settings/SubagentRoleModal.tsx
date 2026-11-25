import type { CustomProvider, SubagentRole } from "@liveagent/app/lib/settings";
import { FormField } from "@liveagent/ui/components/settings/FormField";
import { useLocale } from "@liveagent/ui/i18n/index";
import { useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";

export type SubagentRoleDraft = Omit<SubagentRole, "id">;

/** 强项标签的分隔符：中英文逗号、顿号、分号、换行都当分隔。 */
function parseStrengths(value: string): string[] {
  return value
    .split(/[,，、;；\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function SubagentRoleModal(props: {
  initialData?: SubagentRole;
  providers: readonly CustomProvider[];
  onSave: (data: SubagentRoleDraft) => void;
  onClose: () => void;
}) {
  const { initialData, providers, onSave, onClose } = props;
  const { t } = useLocale();
  const isEditing = Boolean(initialData);

  const [name, setName] = useState(initialData?.name ?? "");
  const [description, setDescription] = useState(initialData?.description ?? "");
  const [strengthsText, setStrengthsText] = useState((initialData?.strengths ?? []).join("，"));
  const [prompt, setPrompt] = useState(initialData?.prompt ?? "");
  const [followSessionModel, setFollowSessionModel] = useState(
    initialData?.followSessionModel ?? true,
  );
  const [providerId, setProviderId] = useState(initialData?.providerId ?? "");
  const [model, setModel] = useState(initialData?.model ?? "");
  const [mode, setMode] = useState<SubagentRole["mode"]>(initialData?.mode ?? "readonly");
  const [enabled, setEnabled] = useState(initialData?.enabled ?? true);

  // 只有带模型的供应商能出现在这里；一个都没有时禁用“指定模型”，退回跟随主会话。
  const modelProviders = useMemo(
    () => providers.filter((provider) => provider.models.length > 0),
    [providers],
  );
  const activeProvider = modelProviders.find((provider) => provider.id === providerId);
  const modelOptions = useMemo(() => {
    if (!activeProvider) return [];
    const ids = activeProvider.activeModels?.length
      ? activeProvider.activeModels
      : activeProvider.models.map((item) => item.id);
    return ids.map((id) => ({
      id,
      label: activeProvider.models.find((item) => item.id === id)?.displayName?.trim() || id,
    }));
  }, [activeProvider]);

  const strengths = parseStrengths(strengthsText);
  const modelReady = followSessionModel || (Boolean(providerId) && Boolean(model));
  const canSave = Boolean(name.trim()) && modelReady;

  function handleSave() {
    if (!canSave) return;
    onSave({
      name: name.trim(),
      description: description.trim(),
      strengths,
      prompt: prompt.trim(),
      followSessionModel,
      providerId: followSessionModel ? "" : providerId,
      model: followSessionModel ? "" : model,
      mode,
      enabled,
    });
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex h-[min(46rem,calc(100dvh-2rem))] max-w-xl flex-col"
        closeLabel={t("settings.cancel")}
        showCloseButton
      >
        <DialogHeader>
          <DialogTitle>{isEditing ? t("settings.rolesEdit") : t("settings.rolesAdd")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <FormField>
            <Label htmlFor="subagent-role-name">{t("settings.rolesName")}</Label>
            <Input
              variant="plain"
              id="subagent-role-name"
              value={name}
              placeholder={t("settings.rolesNamePlaceholder")}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("settings.rolesNameHint")}
            </p>
          </FormField>

          <FormField>
            <Label htmlFor="subagent-role-description">{t("settings.rolesDescription")}</Label>
            <Input
              variant="plain"
              id="subagent-role-description"
              value={description}
              placeholder={t("settings.rolesDescriptionPlaceholder")}
              onChange={(event) => setDescription(event.currentTarget.value)}
            />
          </FormField>

          <FormField>
            <Label htmlFor="subagent-role-strengths">{t("settings.rolesStrengths")}</Label>
            <Input
              variant="plain"
              id="subagent-role-strengths"
              value={strengthsText}
              placeholder={t("settings.rolesStrengthsPlaceholder")}
              onChange={(event) => setStrengthsText(event.currentTarget.value)}
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("settings.rolesStrengthsHint")}
            </p>
          </FormField>

          <FormField>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="subagent-role-prompt">{t("settings.rolesPrompt")}</Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {prompt.length.toLocaleString()} {t("settings.agentsCharacters")}
              </span>
            </div>
            <Textarea
              variant="plain"
              id="subagent-role-prompt"
              value={prompt}
              placeholder={t("settings.rolesPromptPlaceholder")}
              onChange={(event) => setPrompt(event.currentTarget.value)}
              className="min-h-40 resize-y font-mono text-sm leading-6"
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("settings.rolesPromptHint")}
            </p>
          </FormField>

          <div className="space-y-3 rounded-xl bg-settings-tile px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">
                  {t("settings.rolesFollowSession")}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t("settings.rolesFollowSessionHint")}
                </p>
              </div>
              <Switch
                checked={followSessionModel}
                onCheckedChange={(checked) => setFollowSessionModel(checked)}
                aria-label={t("settings.rolesFollowSession")}
              />
            </div>
            {followSessionModel ? null : modelProviders.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("settings.rolesNoProviders")}</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField>
                  <Label>{t("settings.rolesProvider")}</Label>
                  <Select
                    value={providerId}
                    onValueChange={(value) => {
                      setProviderId(value);
                      setModel("");
                    }}
                  >
                    <SelectTrigger variant="plain" aria-label={t("settings.rolesProvider")}>
                      <SelectValue placeholder={t("settings.rolesProviderPlaceholder")}>
                        {(value) =>
                          modelProviders.find((provider) => provider.id === value)?.name ?? ""
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {modelProviders.map((provider) => (
                        <SelectItem key={provider.id} value={provider.id}>
                          {provider.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField>
                  <Label>{t("settings.rolesModelName")}</Label>
                  <Select value={model} onValueChange={setModel} disabled={!providerId}>
                    <SelectTrigger variant="plain" aria-label={t("settings.rolesModelName")}>
                      <SelectValue placeholder={t("settings.rolesModelPlaceholder")}>
                        {(value) => modelOptions.find((option) => option.id === value)?.label ?? ""}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {modelOptions.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <FormField>
              <Label>{t("settings.rolesMode")}</Label>
              <Select
                value={mode}
                onValueChange={(value) => setMode(value === "worktree" ? "worktree" : "readonly")}
              >
                <SelectTrigger variant="plain" aria-label={t("settings.rolesMode")}>
                  <SelectValue>
                    {(value) =>
                      value === "worktree"
                        ? t("settings.rolesModeWorktree")
                        : t("settings.rolesModeReadonly")
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="readonly">{t("settings.rolesModeReadonly")}</SelectItem>
                  <SelectItem value="worktree">{t("settings.rolesModeWorktree")}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("settings.rolesModeHint")}
              </p>
            </FormField>
            <div className="flex items-center justify-between gap-3 sm:pt-7">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">
                  {t("settings.rolesEnabled")}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t("settings.rolesEnabledHint")}
                </p>
              </div>
              <Switch
                checked={enabled}
                onCheckedChange={(checked) => setEnabled(checked)}
                aria-label={t("settings.rolesEnabled")}
              />
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogActions>
            <Button size="sm" variant="outline" onClick={onClose}>
              {t("settings.cancel")}
            </Button>
            <Button size="sm" onClick={handleSave} disabled={!canSave}>
              {t("settings.save")}
            </Button>
          </DialogActions>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
