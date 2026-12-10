import { LayersIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { PRODUCT_NAME } from '@shared/product';
import { cn } from '@web/lib/cn';

/**
 * WP-159 (ADR-312): marks a Parallax add-on – today "Questions in text" – so it never reads as one of
 * Claude's own requests: the app icon ("layers", as `public/favicon.svg`) and the product name, in the
 * teal of "Questions in text" (`text-text-questions`). Text with the icon, never color only.
 */
export function ParallaxBadge({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      data-slot="parallax-badge"
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-sm border border-text-questions-border px-1.5 py-px',
        'text-2xs font-medium whitespace-nowrap text-text-questions [&>svg]:size-3',
        className,
      )}
      {...props}
    >
      <LayersIcon aria-hidden="true" />
      {PRODUCT_NAME}
    </span>
  );
}
