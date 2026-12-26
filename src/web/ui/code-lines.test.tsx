import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CodeBlock } from './code-block';

describe('line numbers of a code block (WP-167)', () => {
  it('an opaque column (long lines scroll beneath it) in the full muted text color', () => {
    const { container } = render(
      <CodeBlock code={'a\nb'} language={null} labels={{ plain: 'Text', copy: 'Copy' }} startLine={7} />,
    );
    const column = container.querySelector('[data-slot="code-line-numbers"]');
    expect(column?.textContent).toBe('78');
    const classes = column?.className.split(' ') ?? [];
    expect(classes).toContain('bg-muted');
    expect(classes).toContain('text-muted-foreground');
    expect(classes.some((name) => name.startsWith('text-muted-foreground/'))).toBe(false);
  });
});
