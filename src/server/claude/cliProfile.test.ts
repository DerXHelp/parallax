import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bundledCliProfile, parseCliProfile, testedCliVersion } from './cliProfile';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('CLI profile (WP-62)', () => {
  it('the committed profile is valid; its lists are sorted and free of duplicates (diff-friendly)', () => {
    const raw: unknown = JSON.parse(readFileSync(path.join(here, 'cli-profile.json'), 'utf8'));
    const profile = parseCliProfile(raw);
    expect(profile).not.toBeNull();
    if (profile === null) return;
    for (const [key, value] of Object.entries(profile)) {
      if (!Array.isArray(value)) continue;
      expect([...new Set(value)].sort(), key).toEqual(value);
    }
    expect(profile.tools.some((tool) => tool.startsWith('mcp__'))).toBe(false);
    // The bundled copy is the same file; the server reports its version as testedVersion.
    expect(bundledCliProfile()).toEqual(profile);
    expect(testedCliVersion()).toBe(profile.cliVersion);
  });

  it('WP-64: remoteControl – a profile written before WP-64 reads as null (not checked)', () => {
    const raw: unknown = JSON.parse(readFileSync(path.join(here, 'cli-profile.json'), 'utf8'));
    const profile = parseCliProfile(raw);
    if (profile === null) throw new Error('profile invalid');
    const { remoteControl: _ignored, ...older } = profile;
    expect(parseCliProfile(older)?.remoteControl).toBeNull();
    expect(parseCliProfile({ ...older, remoteControl: true })?.remoteControl).toBe(true);
    expect(parseCliProfile({ ...older, remoteControl: 'yes' })).toBeNull();
  });

  it('rejects files that do not match the schema', () => {
    expect(parseCliProfile({})).toBeNull();
    expect(parseCliProfile({ schemaVersion: 2 })).toBeNull();
    expect(parseCliProfile(null)).toBeNull();
  });
});
