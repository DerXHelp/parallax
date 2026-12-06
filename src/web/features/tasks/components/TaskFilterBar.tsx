import {
  BotIcon,
  CircleXIcon,
  LayersIcon,
  LoaderCircleIcon,
  SquareTerminalIcon,
  WorkflowIcon,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { memo } from 'react';
import type { TaskKind } from '@shared/tasks';
import { useT, type TranslationKey } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { ToggleGroup, ToggleGroupItem } from '@web/ui/toggle-group';
import {
  TASK_STATUS_FILTERS,
  isTaskKind,
  isTaskStatusFilter,
  type TaskFacets,
  type TaskFilter,
  type TaskStatusFilter,
} from '../lib/rows';
import { setTaskKindFilter, setTaskStatusFilter } from '../state/view';

const STATUS_ICON: Readonly<Record<TaskStatusFilter, LucideIcon | null>> = {
  all: null,
  running: LoaderCircleIcon,
  failed: CircleXIcon,
  done: null,
};

const KIND_ICON: Readonly<Record<TaskKind, LucideIcon>> = {
  agent: BotIcon,
  bash: SquareTerminalIcon,
  workflow: WorkflowIcon,
  other: LayersIcon,
};

const KIND_LABEL: Readonly<Record<TaskKind, TranslationKey>> = {
  agent: 'tasks.filter.kind.agent',
  bash: 'tasks.filter.kind.bash',
  workflow: 'tasks.filter.kind.workflow',
  other: 'tasks.filter.kind.misc',
};

/**
 * Filter chips of the task panel (WP-154): the status (All · Running · Failed · Done, one at a time,
 * always one chosen) and – once the conversation has two kinds – the kind (Agents · Shells · …, a chosen
 * chip again shows every kind). Each chip counts its rows within the other group's choice; a status
 * without rows is disabled unless chosen.
 */
export const TaskFilterBar = memo(function TaskFilterBar({
  sessionKey,
  filter,
  facets,
}: {
  sessionKey: string;
  filter: TaskFilter;
  facets: TaskFacets;
}) {
  const t = useT();
  // A chosen kind stays a chip (to undo it) even when its rows are gone.
  const kinds =
    filter.kind === null || facets.kinds.includes(filter.kind)
      ? facets.kinds
      : [...facets.kinds, filter.kind];
  const showKinds = kinds.length > 1 || filter.kind !== null;
  return (
    <div data-slot="tasks-filter" className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={filter.status}
        aria-label={t('tasks.filter.statusLabel')}
        onValueChange={(value) => {
          // A click on the chosen chip would leave none: the status stays.
          if (isTaskStatusFilter(value)) setTaskStatusFilter(sessionKey, value);
        }}
      >
        {TASK_STATUS_FILTERS.map((status) => {
          const Icon = STATUS_ICON[status];
          const count = facets.status[status];
          return (
            <ToggleGroupItem
              key={status}
              value={status}
              data-status={status}
              aria-label={t('tasks.filter.chip', { label: t(`tasks.filter.status.${status}`), count })}
              disabled={count === 0 && filter.status !== status}
              className="flex-none px-2"
            >
              {Icon === null ? null : (
                <Icon
                  aria-hidden
                  className={cn('size-3', status === 'failed' && count > 0 && 'text-destructive')}
                />
              )}
              {t(`tasks.filter.status.${status}`)}
              <span className="text-muted-foreground tabular-nums">{count}</span>
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
      {showKinds ? (
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={filter.kind ?? ''}
          aria-label={t('tasks.filter.kindLabel')}
          onValueChange={(value) => {
            setTaskKindFilter(sessionKey, isTaskKind(value) ? value : null);
          }}
        >
          {kinds.map((kind) => {
            const Icon = KIND_ICON[kind];
            return (
              <ToggleGroupItem
                key={kind}
                value={kind}
                data-kind={kind}
                aria-label={t('tasks.filter.chip', { label: t(KIND_LABEL[kind]), count: facets.kind[kind] })}
                className="flex-none px-2"
              >
                <Icon aria-hidden className="size-3" />
                {t(KIND_LABEL[kind])}
                <span className="text-muted-foreground tabular-nums">{facets.kind[kind]}</span>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
      ) : null}
    </div>
  );
});
