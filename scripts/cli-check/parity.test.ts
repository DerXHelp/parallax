import { describe, expect, it } from 'vitest';
import {
  compareParity,
  menuLines,
  parityBlocksAccept,
  parityGaps,
  readTranscript,
  type Inventory,
} from './parity';
import { evaluate } from './report';
import { sampleProfile, sampleRecord } from './samples';

const side = (p: Partial<Inventory> = {}): Inventory => ({
  commands: ['clear', 'compact'],
  tools: ['Bash', 'mcp__notes__add'],
  servers: ['notes'],
  agents: ['Explore'],
  skills: ['simplify'],
  ...p,
});
const result = (consoleSide: Inventory, parallax: Inventory) => ({
  console: consoleSide,
  parallax,
  detail: null,
  costUsd: 0,
});

describe('parity with the console (WP-169)', () => {
  it('finds nothing when both offer the same, or Parallax more', () => {
    expect(compareParity(result(side(), side({ tools: [...side().tools, 'SendUserFile'] })))).toEqual([]);
  });

  it('every gap without an explanation is a deviation', () => {
    const findings = compareParity(
      result(
        side({
          commands: ['clear', 'brand-new'],
          tools: ['Bash', 'NewTool'],
          agents: ['Explore', 'new-agent'],
          skills: ['simplify', 'new-skill'],
        }),
        side(),
      ),
    );
    expect(findings.map((finding) => [finding.area, finding.level, finding.added])).toEqual([
      ['parity.commands', 'deviation', ['brand-new']],
      ['parity.tools', 'deviation', ['NewTool']],
      ['parity.agents', 'deviation', ['new-agent']],
      ['parity.skills', 'deviation', ['new-skill']],
    ]);
  });

  it('the case that started it: a missing server counts once, not again per tool', () => {
    const consoleSide = side({
      servers: ['claude-artifacts', 'notes'],
      tools: ['Bash', 'mcp__claude-artifacts__guide', 'mcp__notes__add'],
    });
    expect(parityGaps(consoleSide, side()).missing).toEqual([{ area: 'servers', names: ['claude-artifacts'] }]);
  });

  it('explained gaps pass; one that is closed is a note', () => {
    const consoleSide = side({ commands: ['clear', 'export', 'help'], agents: ['Explore', 'claude-code-guide'] });
    expect(compareParity(result(consoleSide, side()))).toEqual([]);
    const findings = compareParity(
      result(consoleSide, side({ commands: ['clear', 'export'], agents: ['Explore', 'claude-code-guide'] })),
    );
    expect(findings).toMatchObject([{ level: 'note', removed: ['/export', 'claude-code-guide'] }]);
    expect(parityBlocksAccept(findings)).toBe(false);
  });

  it('a comparison that did not come about is a deviation and is not accepted', () => {
    for (const parity of [null, { console: null, parallax: null, detail: 'no menu', costUsd: 0 }]) {
      const evaluation = evaluate(sampleRecord({ parity }), sampleProfile());
      expect(evaluation.exitCode).toBe(1);
      expect(parityBlocksAccept(evaluation.findings)).toBe(true);
    }
    expect(evaluate(sampleRecord(), sampleProfile()).exitCode).toBe(0);
  });
});

describe('menuLines', () => {
  it('reads names (with aliases in brackets) and the selected line', () => {
    const screen = [
      '────────',
      '  /add-dir                 Add a working directory',
      '❯ /clear (reset, new)      Start with empty context',
      '  plain text /not-a-command',
      '  /plugin:docs             A skill of a plugin',
    ];
    expect(menuLines(screen)).toEqual({ commands: ['add-dir', 'clear', 'plugin:docs'], selected: 'clear' });
    expect(menuLines([])).toEqual({ commands: [], selected: null });
  });
});

describe('readTranscript', () => {
  it('collects what the CLI announced and weighs the tokens once per answer', () => {
    const lines = [
      { type: 'user', entrypoint: 'cli' },
      { attachment: { type: 'deferred_tools_delta', addedNames: ['Monitor'], surfacedNames: ['mcp__a_b__x'] } },
      { attachment: { type: 'mcp_instructions_delta', addedNames: ['claude.ai Docs'] } },
      { attachment: { type: 'agent_listing_delta', addedTypes: ['Explore'] } },
      { attachment: { type: 'skill_listing', names: ['simplify'] } },
      { attachment: { type: 'prompt_snapshot', tools: [{ name: 'Bash' }] } },
      { type: 'assistant', message: { id: 'm1', usage: { input_tokens: 2, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 4 } } },
      { type: 'assistant', message: { id: 'm1', usage: { input_tokens: 2, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 4 } } },
    ];
    expect(readTranscript(`${lines.map((line) => JSON.stringify(line)).join('\n')}\nnot json\n`)).toEqual({
      entrypoint: 'cli',
      inventory: {
        tools: ['Bash', 'Monitor', 'mcp__a_b__x'],
        servers: ['a_b', 'claude_ai_Docs'],
        agents: ['Explore'],
        skills: ['simplify'],
      },
      answers: 1,
      weight: 52,
    });
  });
});
