import { ChevronDownIcon, ClockIcon, SendHorizontalIcon, ZapIcon } from 'lucide-react';
import { useRef, type ReactNode, type RefObject } from 'react';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { Button } from '@web/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { Popover, PopoverAnchor } from '@web/ui/popover';
import { Spinner } from '@web/ui/spinner';
import { loadSendLater } from './lazy-parts';
import type { Via } from './types';

/**
 * The main button of the composer with its menu ("Send as message", "Send now", "Send later…") and the place
 * of the popovers above it. WP-159: the send guard's popover hangs here (non-modal, like "Implement");
 * WP-161: "Send later" uses the same place – one of them at a time (`children`, see `send-popovers.tsx`).
 */
export function SendButton({
  label,
  canSend,
  sending,
  offerMessage,
  offerNow,
  laterAvailable,
  menuDisabled,
  popoverOpen,
  guardOpenRef,
  onPopoverClose,
  onSend,
  onSubmit,
  onLater,
  focusField,
  children,
}: {
  label: string;
  canSend: boolean;
  sending: boolean;
  /** Enter answers a decision: "Send as a new message instead". */
  offerMessage: boolean;
  offerNow: boolean;
  laterAvailable: boolean;
  menuDisabled: boolean;
  popoverOpen: boolean;
  /** The guard asks right now (read while the menu closes, before the next render). */
  guardOpenRef: RefObject<boolean>;
  onPopoverClose: () => void;
  onSend: () => void;
  onSubmit: (via: Via) => void;
  onLater: () => void;
  focusField: () => void;
  children: ReactNode;
}) {
  const t = useT();
  /** Something was sent from the send menu: the focus goes to the field, not back to the arrow. */
  const sentFromMenuRef = useRef(false);
  /** "Send later…" of the send menu: the popover opens once the menu has closed (`onCloseAutoFocus`). */
  const laterOpeningRef = useRef(false);
  const menu = offerMessage || laterAvailable;
  return (
    <Popover
      open={popoverOpen}
      onOpenChange={(open) => {
        if (open) return;
        onPopoverClose();
      }}
      modal={false}
    >
      <PopoverAnchor asChild>
        <span className="inline-flex items-center gap-px">
          <Button
            size="sm"
            data-action="send"
            disabled={!canSend}
            className={cn(menu && 'rounded-r-none')}
            onClick={() => {
              onSend();
            }}
          >
            {sending ? <Spinner className="size-3" /> : <SendHorizontalIcon aria-hidden />}
            {label}
          </Button>
          {menu ? (
            <DropdownMenu
              modal={false}
              onOpenChange={(open) => {
                if (open && laterAvailable) loadSendLater().catch(() => undefined);
              }}
            >
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon-sm"
                  data-action="send-menu"
                  aria-label={t('composer.moreSend')}
                  title={t('composer.moreSend')}
                  disabled={menuDisabled}
                  className="rounded-l-none"
                >
                  <ChevronDownIcon aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                onCloseAutoFocus={(event) => {
                  // "Send later…" opens the popover only once the menu is gone: a closing menu takes
                  // the focus back (the pointer leaves its item) and that dismissed the popover at once.
                  // The popover takes the focus itself.
                  if (sentFromMenuRef.current) {
                    sentFromMenuRef.current = false;
                    event.preventDefault();
                    if (!guardOpenRef.current) focusField();
                    return;
                  }
                  if (!laterOpeningRef.current) return;
                  laterOpeningRef.current = false;
                  event.preventDefault();
                  onLater();
                }}
              >
                {!offerMessage ? null : (
                  <DropdownMenuItem
                    disabled={!canSend}
                    onSelect={() => {
                      sentFromMenuRef.current = true;
                      onSubmit('message');
                    }}
                  >
                    {t('composer.sendAsMessage')}
                  </DropdownMenuItem>
                )}
                {offerNow ? (
                  <DropdownMenuItem
                    data-action="send-now"
                    disabled={!canSend}
                    onSelect={() => {
                      sentFromMenuRef.current = true;
                      onSubmit('now');
                    }}
                  >
                    {laterAvailable ? <ZapIcon aria-hidden /> : null}
                    {t('composer.sendNow')}
                  </DropdownMenuItem>
                ) : null}
                {laterAvailable ? (
                  <DropdownMenuItem
                    data-action="send-later"
                    onSelect={() => {
                      laterOpeningRef.current = true;
                    }}
                  >
                    <ClockIcon aria-hidden />
                    {t('composer.later.menu')}
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </span>
      </PopoverAnchor>
      {children}
    </Popover>
  );
}
