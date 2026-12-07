import { describe, expect, it } from 'vitest';
import { isCliDiagnostic, resultErrors, termsUrlOf } from './builders';

describe('result errors (WP22-08)', () => {
  it('leaves the internal CLI diagnostics out, keeps real errors (capped)', () => {
    const diagnostic = '[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=tool_use';
    expect(isCliDiagnostic(diagnostic)).toBe(true);
    expect(isCliDiagnostic('  [some_diagnostic] x')).toBe(true);
    expect(isCliDiagnostic('API Error: 529 overloaded')).toBe(false);
    expect(isCliDiagnostic('see [ede_diagnostic] later')).toBe(false);
    expect(resultErrors([diagnostic, 'API Error: 529 overloaded', 42, 'x'.repeat(5000)])).toEqual([
      'API Error: 529 overloaded',
      'x'.repeat(4000),
    ]);
    expect(resultErrors(undefined)).toEqual([]);
  });
});

describe('Consumer Terms link (WP-156)', () => {
  it('takes the first https link on claude.ai or a subdomain, without trailing punctuation', () => {
    expect(termsUrlOf(['Accept the updated terms at https://claude.ai/settings/terms.'])).toBe(
      'https://claude.ai/settings/terms',
    );
    expect(termsUrlOf([42, 'see (https://www.claude.ai/legal?x=1) now'])).toBe(
      'https://www.claude.ai/legal?x=1',
    );
    expect(termsUrlOf(['first https://example.com/a then https://claude.ai/terms'])).toBe(
      'https://claude.ai/terms',
    );
  });

  it('ignores other hosts, http, credentials, ports and look-alikes', () => {
    expect(
      termsUrlOf([
        'http://claude.ai/terms https://claude.ai.example/terms https://evilclaude.ai/terms',
        'https://user:pw@claude.ai/terms https://claude.ai:8443/terms',
      ]),
    ).toBeNull();
    expect(termsUrlOf([`https://claude.ai/${'x'.repeat(600)}`])).toBeNull();
    expect(termsUrlOf(undefined)).toBeNull();
    expect(termsUrlOf([])).toBeNull();
  });
});
