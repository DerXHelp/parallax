/**
 * WP-140 §3 (ADR-292): `fake:plan-checkpoints` of the interactive fake scenario – `fake:plan` (plan.ts:
 * plan mode, the plan file written for real, ExitPlanMode, feedback → next version, approve →
 * IMPLEMENTED) with a plan that has the sections of the plan template (`docs/plan-vorlage.md`): one
 * decision, two open questions (an assumption in the first person), one risk and a verification, in
 * German like a plan of a German `~/.claude/CLAUDE.md`, and enough headings for the outline.
 */

export const FAKE_PLAN_CHECKPOINTS_KEYWORD = 'fake:plan-checkpoints';

export const FAKE_PLAN_CHECKPOINTS = [
  '# Plan: hello.txt anlegen',
  '',
  'Legt `hello.txt` an und meldet IMPLEMENTED.',
  '',
  '## Zu entscheiden',
  '',
  '- Dateiname: `hello.txt` oder `greeting.txt`?',
  '',
  '## Offene Fragen',
  '',
  '1. Ich nehme an, dass die Datei im Projektordner liegen soll – stimmt das?',
  '2. Soll die Datei mit einem Zeilenumbruch enden?',
  '',
  '## Schritte',
  '',
  '1. `hello.txt` mit dem Inhalt `hello` anlegen.',
  '2. Antworte genau mit: IMPLEMENTED',
  '',
  '## Risiken',
  '',
  '- Eine vorhandene `hello.txt` würde überschrieben.',
  '',
  '## Prüfung',
  '',
  '- `hello.txt` enthält `hello`.',
  '',
].join('\n');

/** The first plan of a plan keyword (`fake:plan` keeps its own), else null. */
export function initialPlanText(keyword: string): string | null {
  return keyword === FAKE_PLAN_CHECKPOINTS_KEYWORD ? FAKE_PLAN_CHECKPOINTS : null;
}
