import { EyeIcon } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import type { PlanDecision } from '@shared/model';
import { useT } from '@web/i18n';
import { joinPlanFeedback, planHintsSection } from '@web/lib/plan-feedback';
import { Button } from '@web/ui/button';
import { CopyButton } from '@web/ui/copy-button';
import { Popover, PopoverContent, PopoverTrigger } from '@web/ui/popover';
import { ToggleGroup, ToggleGroupItem } from '@web/ui/toggle-group';
import { useDraft } from '../../composer/state/drafts';
import { usePlanFeedbackSection } from '../lib/revise';
import { TOOL_LABEL } from '../lib/plan-toolbar';
import { usePlanAnnotationsToSend } from '../state/annotations';

/**
 * WP-140 §1: "View feedback" in the annotation bar of the plan tab – the exact text "Keep planning"
 * would send now (annotations and the composer text), switchable to the section "Implement with
 * notes" appends to the plan. Read-only, with "Copy". Nothing here answers.
 */

type PreviewMode = 'feedback' | 'hints';

function PreviewBody({ sessionKey, decision }: { sessionKey: string; decision: PlanDecision }) {
  const t = useT();
  const textId = useId();
  const [mode, setMode] = useState<PreviewMode>('feedback');
  const draft = useDraft(sessionKey);
  const annotations = usePlanAnnotationsToSend(decision);
  const section = usePlanFeedbackSection(decision);
  const feedback = joinPlanFeedback(section, draft, t);
  const hints = useMemo(
    () => planHintsSection(decision.plan, annotations, draft, t),
    [annotations, decision.plan, draft, t],
  );
  const text = mode === 'feedback' ? feedback : hints;
  return (
    <div className="grid gap-2" data-slot="plan-feedback-preview" data-mode={mode}>
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-ui min-w-0 flex-1 truncate font-semibold">{t('decisions.preview.title')}</span>
        {text === '' ? null : <CopyButton text={text} label={t('decisions.preview.copy')} />}
      </div>
      <ToggleGroup
        type="single"
        size="sm"
        variant="outline"
        value={mode}
        aria-label={t('decisions.preview.view')}
        onValueChange={(next) => {
          if (next === 'feedback' || next === 'hints') setMode(next);
        }}
      >
        <ToggleGroupItem value="feedback" className="flex-none px-2">
          {t('decisions.preview.asFeedback')}
        </ToggleGroupItem>
        <ToggleGroupItem value="hints" className="flex-none px-2">
          {t('decisions.preview.asHints')}
        </ToggleGroupItem>
      </ToggleGroup>
      <p id={textId} className="text-muted-foreground text-2xs">
        {mode === 'feedback' ? t('decisions.preview.feedbackHint') : t('decisions.preview.hintsHint')}
      </p>
      {text === '' ? (
        <p className="text-muted-foreground text-xs" data-slot="plan-feedback-preview-empty">
          {t('decisions.preview.empty')}
        </p>
      ) : (
        <pre
          data-slot="plan-feedback-preview-text"
          aria-describedby={textId}
          // Scrollable, so reachable by keyboard.
          tabIndex={0}
          className="bg-muted/40 max-h-80 overflow-auto rounded-md border p-2 font-mono text-2xs break-words whitespace-pre-wrap"
        >
          {text}
        </pre>
      )}
    </div>
  );
}

export function FeedbackPreview({ sessionKey, decision }: { sessionKey: string; decision: PlanDecision }) {
  const t = useT();
  const contentRef = useRef<HTMLDivElement>(null);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" data-action="preview-feedback" title={t('decisions.preview.open')}>
          <EyeIcon aria-hidden />
          <span className={TOOL_LABEL}>{t('decisions.preview.open')}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        align="end"
        aria-label={t('decisions.preview.title')}
        className="w-[min(36rem,calc(100vw-2rem))]"
        onOpenAutoFocus={(event) => {
          // The text (else the chosen view) – not "Copy text", the first focusable element: its
          // tooltip opens on focus and would take the first Escape (live check WP-140).
          event.preventDefault();
          const content = contentRef.current;
          (
            content?.querySelector<HTMLElement>('[data-slot="plan-feedback-preview-text"]') ??
            content?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
          )?.focus();
        }}
      >
        <PreviewBody sessionKey={sessionKey} decision={decision} />
      </PopoverContent>
    </Popover>
  );
}
