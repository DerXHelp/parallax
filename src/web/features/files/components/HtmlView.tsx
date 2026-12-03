import { AppWindowIcon, RefreshCwIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useT } from '@web/i18n';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';

/**
 * WP-129 (ADR-271): an HTML file as the page it describes – an `<iframe>` of GET /api/file with
 * `view=html`. Twice sandboxed: the attribute `sandbox="allow-scripts"` and the answer's CSP
 * (`FILE_HTML_CSP`) give the page an opaque origin (no cookie, no access to the app or the parent
 * window, no forms, popups or top navigation); scripts and styles of the page itself run, nothing
 * loads from the network. `external`: the page names resources on the internet – a hint that they
 * are missing here, with "Open with default program" when the host allows it. `version` remounts
 * the frame after a change on disk.
 *
 * A CSP cannot forbid the frame to navigate itself (a link, `location = …`, a meta refresh), and the
 * new document would not carry our CSP. So the frame counts its loads: the first is the page, any
 * further one means it left – the frame goes away and a notice offers to reload the page.
 */
export function HtmlView({
  src,
  name,
  version,
  external,
  onOpenDefault,
}: {
  src: string;
  name: string;
  version: number;
  external: boolean;
  /** null: no default program (another computer, or the host cannot open one). */
  onOpenDefault: (() => void) | null;
}) {
  const t = useT();
  const [attempt, setAttempt] = useState(0);
  const frameKey = `${String(version)}:${String(attempt)}`;
  // Loads per frame (the key of the mounted frame); `leftKey` = the frame that navigated away.
  const loads = useRef({ key: '', count: 0 });
  const [leftKey, setLeftKey] = useState<string | null>(null);
  const left = leftKey === frameKey;
  return (
    <div data-slot="html-view" className="flex min-h-0 flex-1 flex-col">
      {external && !left ? (
        <div className="shrink-0 px-3 pt-3" data-slot="html-external">
          <Alert
            tone="info"
            actions={
              onOpenDefault === null ? undefined : (
                <Button variant="outline" size="sm" onClick={onOpenDefault}>
                  <AppWindowIcon aria-hidden />
                  {t('files.actions.default')}
                </Button>
              )
            }
          >
            {t('files.viewer.htmlExternal')}
          </Alert>
        </div>
      ) : null}
      {left ? (
        <div className="shrink-0 px-3 pt-3" data-slot="html-left">
          <Alert
            tone="warning"
            actions={
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setAttempt((value) => value + 1);
                  }}
                >
                  <RefreshCwIcon aria-hidden />
                  {t('files.viewer.htmlReload')}
                </Button>
                {onOpenDefault === null ? null : (
                  <Button variant="outline" size="sm" onClick={onOpenDefault}>
                    <AppWindowIcon aria-hidden />
                    {t('files.actions.default')}
                  </Button>
                )}
              </>
            }
          >
            {t('files.viewer.htmlLeft')}
          </Alert>
        </div>
      ) : (
        <iframe
          key={frameKey}
          src={src}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          title={t('files.viewer.html', { name })}
          className="min-h-0 w-full flex-1 border-0"
          onLoad={() => {
            const seen = loads.current;
            if (seen.key !== frameKey) loads.current = { key: frameKey, count: 1 };
            else seen.count += 1;
            if (loads.current.count > 1) setLeftKey(frameKey);
          }}
        />
      )}
    </div>
  );
}

export default HtmlView;
