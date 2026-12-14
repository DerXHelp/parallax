import { CheckIcon } from 'lucide-react';
import { Checkbox as CheckboxPrimitive, RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@web/lib/cn';
import { Kbd } from './kbd';

/**
 * Choice rows: a whole row is the radio or checkbox (Radix item without its own dot or box), so
 * the click target is the row and its state reads at a glance – brand tint and edge when checked.
 * The caller draws the content (key cap, label, description) and an `OptionMark`. A row that holds
 * a text field cannot be a button: it takes `optionRowClassName` plus `data-state` and puts a
 * `RadioMark`/`CheckboxMark` (the control alone) at its end.
 */
export const optionRowClassName =
  'group/option grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 rounded-md border px-2.5 py-1.5 text-left transition-colors outline-none hover:not-data-[state=checked]:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[state=checked]:border-brand/55 data-[state=checked]:bg-brand/10';

export function RadioRow({ className, ...props }: ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-row"
      className={cn(optionRowClassName, className)}
      {...props}
    />
  );
}

export function CheckboxRow({ className, ...props }: ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox-row"
      className={cn(optionRowClassName, className)}
      {...props}
    />
  );
}

const MARK_CONTROL =
  'group/option mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

/** The radio alone, drawn as its mark (for a row with a text field). */
export function RadioMark({
  className,
  ...props
}: Omit<ComponentProps<typeof RadioGroupPrimitive.Item>, 'children'>) {
  return (
    <RadioGroupPrimitive.Item data-slot="radio-mark" className={cn(MARK_CONTROL, className)} {...props}>
      <OptionMark kind="radio" />
    </RadioGroupPrimitive.Item>
  );
}

/** The checkbox alone, drawn as its mark (for a row with a text field). */
export function CheckboxMark({
  className,
  ...props
}: Omit<ComponentProps<typeof CheckboxPrimitive.Root>, 'children'>) {
  return (
    <CheckboxPrimitive.Root data-slot="checkbox-mark" className={cn(MARK_CONTROL, className)} {...props}>
      <OptionMark kind="checkbox" />
    </CheckboxPrimitive.Root>
  );
}

/**
 * State mark at the end of a row, following the nearest `group/option`: a tick for a radio (only
 * when checked – one answer), a box for a checkbox (always – several answers).
 */
export function OptionMark({ kind }: { kind: 'radio' | 'checkbox' }) {
  if (kind === 'radio') {
    return (
      <CheckIcon
        aria-hidden
        data-slot="option-mark"
        className="text-brand mt-0.5 size-3.5 shrink-0 opacity-0 group-data-[state=checked]/option:opacity-100"
      />
    );
  }
  return (
    <span
      aria-hidden
      data-slot="option-mark"
      className="border-input text-brand-foreground group-data-[state=checked]/option:bg-brand group-data-[state=checked]/option:border-brand mt-0.5 inline-flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border"
    >
      <CheckIcon className="size-3 opacity-0 group-data-[state=checked]/option:opacity-100" />
    </span>
  );
}

/** Key cap at the start of a row ("1" selects the first option); brand tinted when checked. */
export function OptionKey({ children }: { children: ReactNode }) {
  return (
    <Kbd
      aria-hidden
      className="group-data-[state=checked]/option:bg-brand/20 group-data-[state=checked]/option:text-brand mt-px group-data-[state=checked]/option:border-transparent"
    >
      {children}
    </Kbd>
  );
}
