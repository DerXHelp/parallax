import { useId } from 'react';
import type { PermissionMode } from '@shared/common';
import type { ProfileSummary } from '@shared/model';
import { useT } from '@web/i18n';
import { Label } from '@web/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@web/ui/select';
import { useScheduleT } from '../i18n-lazy';
import type { ModeChoice } from '../lib/form';
import type { CatalogState } from '../lib/use-form-data';

/** Select value of "Profile default" (no model name or mode starts with a colon). */
const PROFILE_DEFAULT = ':default';
/** `supportedModels()` lists the CLI default as `default` – the plan's null covers it. */
const CLI_DEFAULT_MODEL = 'default';

/**
 * Model and mode of a plan (WP-160 §4.2): the model "Profile default" or one of the profile's stored
 * catalog (`profile.models`); the mode – Auto preselected, the profile default when the catalog says
 * the model cannot use Auto (then Auto is disabled), Auto with a hint when there is no catalog;
 * "Never ask for permission" (`dontAsk`) with its honest explanation, bypass only when the profile
 * allows it (`scheduleModes`).
 */
export function ModelModeFields({
  profile,
  catalog,
  model,
  modeChoice,
  mode,
  modes,
  auto,
  disabled,
  onModelChange,
  onModeChange,
}: {
  profile: ProfileSummary | null;
  catalog: CatalogState;
  model: string | null;
  modeChoice: ModeChoice;
  /** The mode the plan gets (`effectiveMode`). */
  mode: PermissionMode | null;
  /** The modes the form offers with this profile. */
  modes: readonly PermissionMode[];
  /** The model can use Auto (catalog); null = unknown. */
  auto: boolean | null;
  disabled: boolean;
  onModelChange: (model: string | null) => void;
  onModeChange: (mode: PermissionMode | null) => void;
}) {
  const t = useScheduleT();
  const tShell = useT();
  const ids = { model: useId(), modelHint: useId(), mode: useId(), modeHint: useId() };
  const models = catalog.status === 'done' ? catalog.models : null;
  const options = (models ?? []).filter((option) => option.value !== CLI_DEFAULT_MODEL);
  // A stored model the catalog does not list (yet) stays choosable.
  const unlisted = model !== null && !options.some((option) => option.value === model);
  const defaults = profile?.defaults ?? { model: null, permissionMode: null, effort: null };
  const modeLabel = (value: PermissionMode) =>
    value === 'dontAsk' ? t('form.dontAsk') : tShell(`shell.permissionMode.${value}`);
  let modeHint: string | null = null;
  if (mode === 'dontAsk') modeHint = t('form.dontAskHint');
  else if (mode === 'auto' && auto === null && catalog.status === 'done') modeHint = t('form.autoUnknown');
  const noCatalog = catalog.status === 'done' && models === null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
      <div className="grid min-w-0 content-start gap-1.5">
        <Label htmlFor={ids.model}>{t('form.model')}</Label>
        <Select
          value={model ?? PROFILE_DEFAULT}
          disabled={disabled}
          onValueChange={(value) => {
            onModelChange(value === PROFILE_DEFAULT ? null : value);
          }}
        >
          <SelectTrigger
            id={ids.model}
            data-action="schedule-model"
            aria-describedby={noCatalog ? ids.modelHint : undefined}
            className="w-full justify-between"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={PROFILE_DEFAULT}>
              {defaults.model === null
                ? t('form.profileDefault')
                : t('form.profileDefaultNamed', { value: defaults.model })}
            </SelectItem>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.displayName === '' ? option.value : option.displayName}
              </SelectItem>
            ))}
            {unlisted ? <SelectItem value={model}>{model}</SelectItem> : null}
          </SelectContent>
        </Select>
        {noCatalog ? (
          <p id={ids.modelHint} className="text-muted-foreground text-2xs">
            {t('form.noCatalog')}
          </p>
        ) : null}
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        <Label htmlFor={ids.mode}>{t('form.mode')}</Label>
        <Select
          value={mode ?? PROFILE_DEFAULT}
          disabled={disabled}
          onValueChange={(value) => {
            const chosen = modes.find((candidate) => candidate === value) ?? null;
            onModeChange(chosen);
          }}
        >
          <SelectTrigger
            id={ids.mode}
            data-action="schedule-mode"
            data-mode={mode ?? 'profile-default'}
            data-explicit={modeChoice.explicit ? 'true' : 'false'}
            aria-describedby={modeHint === null ? undefined : ids.modeHint}
            className="w-full justify-between"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {modes.map((value) => (
              <SelectItem key={value} value={value} disabled={value === 'auto' && auto === false}>
                {value === 'auto' && auto === false
                  ? t('form.autoUnsupported', { mode: modeLabel(value) })
                  : modeLabel(value)}
              </SelectItem>
            ))}
            <SelectItem value={PROFILE_DEFAULT}>
              {defaults.permissionMode === null
                ? t('form.profileDefault')
                : t('form.profileDefaultNamed', { value: modeLabel(defaults.permissionMode) })}
            </SelectItem>
          </SelectContent>
        </Select>
        {modeHint === null ? null : (
          <p id={ids.modeHint} data-slot="schedule-mode-hint" className="text-muted-foreground text-2xs">
            {modeHint}
          </p>
        )}
      </div>
    </div>
  );
}
