import { describe, expect, it } from 'vitest';
import { deniedTitleKey } from './permission-denied';

describe('deniedTitleKey', () => {
  it('names who decided', () => {
    expect(deniedTitleKey('classifier')).toBe('system.denied.classifier');
    expect(deniedTitleKey('rule')).toBe('system.denied.rule');
    expect(deniedTitleKey('subcommandResults')).toBe('system.denied.rule');
    expect(deniedTitleKey('mode')).toBe('system.denied.mode');
    expect(deniedTitleKey('asyncAgent')).toBe('system.denied.asyncAgent');
    expect(deniedTitleKey('hook')).toBe('system.denied.hook');
    expect(deniedTitleKey('safetyCheck')).toBe('system.denied.safetyCheck');
    expect(deniedTitleKey('workingDir')).toBe('system.denied.workingDir');
  });

  it('falls back to the plain title for no, unknown or prototype reason types', () => {
    expect(deniedTitleKey(null)).toBe('system.denied.unknown');
    expect(deniedTitleKey('somethingNew')).toBe('system.denied.unknown');
    expect(deniedTitleKey('toString')).toBe('system.denied.unknown');
  });
});
