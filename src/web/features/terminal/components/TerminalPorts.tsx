import { EthernetPortIcon } from 'lucide-react';
import { WORKTREE_PORT_ENV, type PortRange } from '@web/lib/worktree-ports';
import { Tooltip, TooltipContent, TooltipTrigger } from '@web/ui/tooltip';
import { useTerminalT } from '../i18n';

/**
 * WP-151: the port block of a worktree session in the terminal tab (ADR-251) – every terminal of the
 * session gets `PARALLAX_WORKTREE_PORT`. `TerminalPortsChip` sits in the tab strip (the hint in its tooltip
 * and for screen readers), `TerminalPortsHint` is the sentence of the empty state.
 */

function texts(ports: PortRange) {
  return { from: String(ports.from), to: String(ports.to), variable: WORKTREE_PORT_ENV };
}

export function TerminalPortsChip({ ports }: { ports: PortRange }) {
  const tt = useTerminalT();
  const params = texts(ports);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-slot="terminal-ports"
          className="text-muted-foreground flex shrink-0 items-center gap-1 px-1 font-mono text-2xs tabular-nums"
        >
          <EthernetPortIcon aria-hidden className="size-3" />
          {tt('ports.chip', params)}
          <span className="sr-only">{tt('ports.hint', params)}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{tt('ports.hint', params)}</TooltipContent>
    </Tooltip>
  );
}

export function TerminalPortsHint({ ports }: { ports: PortRange }) {
  const tt = useTerminalT();
  return (
    <p data-slot="terminal-ports-hint" className="text-muted-foreground text-xs">
      {tt('ports.hint', texts(ports))}
    </p>
  );
}
