import {
  ChevronDownIcon,
  MessageSquarePlusIcon,
  PlusIcon,
  ReplaceIcon,
  StrikethroughIcon,
  TagIcon,
} from 'lucide-react';
import { useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { LIMITS } from '@shared/common';
import { useT } from '@web/i18n';
import { Button } from '@web/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { Kbd } from '@web/ui/kbd';
import { PLAN_LABELS, type PlanLabel } from '../lib/plan-labels';

/**
 * WP-93 (ADR-234): what the plan tab offers on a marked passage (the selection toolbar) and at the
 * + on a passage's left edge. WP-130 §4 (ADR-276): the toolbar adds "Replace…" and "Label"; the +
 * opens a small menu – "Comment", "Strike passage" (at a heading: "Strike section") and "Label ▸".
 * Menus are Radix menus (arrows, Enter, Escape; → opens the labels). A choice that opens the editor
 * keeps the focus there instead of returning it to the menu's button.
 */

/** Keeps the text selection while a button or menu item is pressed. */
function keepSelection(event: ReactPointerEvent) {
  event.preventDefault();
}

function LabelItems({ onLabel }: { onLabel: (label: PlanLabel) => void }) {
  const t = useT();
  return (
    <>
      {PLAN_LABELS.map((label) => (
        <DropdownMenuItem
          key={label}
          data-label={label}
          onSelect={() => {
            onLabel(label);
          }}
        >
          {t(`decisions.labels.${label}.name`)}
        </DropdownMenuItem>
      ))}
    </>
  );
}

export function SelectionToolbar({
  position,
  full,
  onComment,
  onStrike,
  onReplace,
  onLabel,
  onLabelMenu,
}: {
  position: CSSProperties;
  full: boolean;
  onComment: () => void;
  onStrike: () => void;
  /** WP-130 §4: "Replace…"; null = not offered (WP-130 review: the host does not know the kind). */
  onReplace: (() => void) | null;
  onLabel: (label: PlanLabel) => void;
  /** The label menu opened or closed (the annotator keeps the passage meanwhile). */
  onLabelMenu: (open: boolean) => void;
}) {
  const t = useT();
  const chosenRef = useRef(false);
  const fullTitle = full ? t('decisions.annotations.full', { max: LIMITS.planAnnotations }) : undefined;
  return (
    <div
      role="toolbar"
      aria-label={t('decisions.annotations.toolbar')}
      data-slot="plan-selection-toolbar"
      className="bg-popover text-popover-foreground absolute z-20 flex max-w-full flex-wrap items-center gap-0.5 rounded-md border p-0.5 shadow-md"
      style={position}
      onPointerDown={keepSelection}
    >
      <Button
        variant="ghost"
        size="sm"
        data-action="comment-selection"
        disabled={full}
        title={fullTitle}
        onClick={onComment}
      >
        <MessageSquarePlusIcon aria-hidden />
        {t('decisions.annotations.comment')}
        <Kbd>{t('decisions.annotations.commentKey')}</Kbd>
      </Button>
      <Button variant="ghost" size="sm" data-action="strike-selection" disabled={full} onClick={onStrike}>
        <StrikethroughIcon aria-hidden />
        {t('decisions.annotations.strike')}
      </Button>
      {onReplace === null ? null : (
        <Button
          variant="ghost"
          size="sm"
          data-action="replace-selection"
          disabled={full}
          title={full ? fullTitle : t('decisions.annotations.replaceHint')}
          onClick={onReplace}
        >
          <ReplaceIcon aria-hidden />
          {t('decisions.annotations.replace')}
        </Button>
      )}
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => {
          if (open) chosenRef.current = false;
          onLabelMenu(open);
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" data-action="label-selection" disabled={full} title={fullTitle}>
            <TagIcon aria-hidden />
            {t('decisions.labels.menu')}
            <ChevronDownIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          data-slot="plan-label-menu"
          onPointerDown={keepSelection}
          onCloseAutoFocus={(event) => {
            // The editor took the focus.
            if (chosenRef.current) event.preventDefault();
          }}
        >
          <DropdownMenuLabel>{t('decisions.labels.title')}</DropdownMenuLabel>
          <LabelItems
            onLabel={(label) => {
              chosenRef.current = true;
              onLabel(label);
            }}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The + at a passage's left edge: comment on it, strike it (a heading: its section), a label. */
export function BlockMenu({
  section,
  struck,
  full,
  onComment,
  onStrike,
  onLabel,
}: {
  /** The passage is a heading with content below it: "Strike" strikes the whole section. */
  section: boolean;
  /** The passage is already struck as a whole. */
  struck: boolean;
  full: boolean;
  onComment: () => void;
  onStrike: () => void;
  onLabel: (label: PlanLabel) => void;
}) {
  const t = useT();
  const chosenRef = useRef(false);
  const label = t('decisions.annotations.addBlock');
  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (open) chosenRef.current = false;
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground absolute top-0 left-0 size-5 opacity-0 group-hover/block:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          data-action="annotate-block"
          aria-label={label}
          title={full ? t('decisions.annotations.full', { max: LIMITS.planAnnotations }) : label}
          disabled={full}
        >
          <PlusIcon aria-hidden className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        data-slot="plan-block-menu"
        onCloseAutoFocus={(event) => {
          // "Comment" and a label opened the editor – it keeps the focus.
          if (chosenRef.current) event.preventDefault();
        }}
      >
        <DropdownMenuItem
          data-action="block-comment"
          onSelect={() => {
            chosenRef.current = true;
            onComment();
          }}
        >
          <MessageSquarePlusIcon aria-hidden />
          {t('decisions.annotations.comment')}
        </DropdownMenuItem>
        <DropdownMenuItem data-action="block-strike" disabled={struck} onSelect={onStrike}>
          <StrikethroughIcon aria-hidden />
          {section ? t('decisions.annotations.strikeSection') : t('decisions.annotations.strikeBlock')}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger data-action="block-label">
            <TagIcon aria-hidden />
            {t('decisions.labels.menu')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent data-slot="plan-label-menu">
            <LabelItems
              onLabel={(chosen) => {
                chosenRef.current = true;
                onLabel(chosen);
              }}
            />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
