import { useT } from '@web/i18n';
import type { StartSessionInput } from '../lib/start-session';

/** WP-165: what `start_session` would do – folder, title and first message in full instead of JSON. */
export function StartSessionSummary({ input }: { input: StartSessionInput }) {
  const t = useT();
  const rows: { key: string; label: string; value: string; mono?: boolean }[] = [
    {
      key: 'folder',
      label: input.createFolder
        ? t('decisions.permission.startSession.folderCreate')
        : t('decisions.permission.startSession.folder'),
      value: input.folder,
      mono: true,
    },
    ...(input.title === null
      ? []
      : [{ key: 'title', label: t('decisions.permission.startSession.name'), value: input.title }]),
    {
      key: 'prompt',
      label: t('decisions.permission.startSession.prompt'),
      value: input.prompt ?? t('decisions.permission.startSession.noPrompt'),
    },
  ];
  return (
    <>
      <dl
        data-slot="start-session-summary"
        className="bg-muted/60 mt-1 grid gap-1.5 rounded-md px-2 py-1.5 text-xs"
      >
        {rows.map((row) => (
          <div key={row.key} data-field={row.key}>
            <dt className="text-muted-foreground text-2xs">{row.label}</dt>
            <dd
              className={
                row.mono === true
                  ? 'font-mono break-all'
                  : 'max-h-32 overflow-auto break-words whitespace-pre-wrap'
              }
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground mt-1 text-2xs">{t('decisions.permission.startSession.modeHint')}</p>
    </>
  );
}
