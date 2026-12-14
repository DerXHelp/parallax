import { LOCAL_HOST_ID } from '@shared/common';
import type { HiddenProject } from '@shared/model';
import { pathFlavorOfShape, pathRules } from '@shared/paths';
import { useT } from '@web/i18n';
import { useHostLabels } from '@web/state/hosts';
import {
  setPresentationActive,
  setProjectHiddenWhilePresenting,
  usePresentation,
} from '@web/state/presentation';
import { Button } from '@web/ui/button';
import { Switch } from '@web/ui/switch';
import { SettingField } from '../components/SettingField';

/**
 * WP-164 (ADR-325): the presentation mode in "General" – on/off and the projects marked for it
 * (`settings.presentation` of THIS computer, saved at once like the settings menu does). While the mode
 * is on, the list shows only how many there are: the page may be on a shared screen.
 */
export function PresentationField() {
  const t = useT();
  const presentation = usePresentation();
  return (
    <SettingField
      name="presentation"
      label={t('preferences.general.presentation')}
      description={t('preferences.general.presentationHint')}
      control={({ id, describedBy }) => (
        <Switch
          id={id}
          aria-describedby={describedBy}
          data-action="presentation-switch"
          checked={presentation.active}
          onCheckedChange={(active) => {
            setPresentationActive(active);
          }}
        />
      )}
      below={() => <MarkedProjects />}
    />
  );
}

function MarkedProjects() {
  const t = useT();
  const { active, hiddenProjects } = usePresentation();
  if (hiddenProjects.length === 0) {
    return <p className="text-muted-foreground text-xs">{t('preferences.general.presentationNone')}</p>;
  }
  if (active) {
    return (
      <p data-slot="presentation-projects-concealed" className="text-muted-foreground text-xs">
        {t('preferences.general.presentationConcealed', { count: hiddenProjects.length })}
      </p>
    );
  }
  return (
    <ul
      data-slot="presentation-projects"
      aria-label={t('preferences.general.presentationList')}
      className="grid max-w-xl gap-1"
    >
      {hiddenProjects.map((project) => (
        <MarkedProject key={`${project.hostId}|${project.path}`} project={project} />
      ))}
    </ul>
  );
}

function MarkedProject({ project }: { project: HiddenProject }) {
  const t = useT();
  const hosts = useHostLabels();
  const name = pathRules(pathFlavorOfShape(project.path)).baseName(project.path) || project.path;
  const host =
    project.hostId === LOCAL_HOST_ID
      ? null
      : (hosts.get(project.hostId)?.name ?? t('preferences.general.presentationUnknownHost'));
  return (
    <li data-hidden-project={project.path} className="flex min-h-7 min-w-0 items-center gap-2 text-xs">
      <span className="shrink-0 font-medium">{name}</span>
      <span className="text-muted-foreground min-w-0 truncate font-mono text-2xs">{project.path}</span>
      {host === null ? null : <span className="text-muted-foreground shrink-0 text-2xs">{host}</span>}
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('preferences.general.presentationRemoveLabel', { name })}
        className="ml-auto shrink-0"
        onClick={() => {
          setProjectHiddenWhilePresenting(project.hostId, project.path, false);
        }}
      >
        {t('preferences.general.presentationRemove')}
      </Button>
    </li>
  );
}
