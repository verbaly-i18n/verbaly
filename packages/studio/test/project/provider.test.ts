import { resolveConfig } from '@verbaly/compiler';
import { describe, expect, it } from 'vitest';
import { hasProvider } from '../../src/project/provider';

const project = (translate = {}) =>
  resolveConfig({ root: '/app', sourceLocale: 'en', locales: ['en', 'es'], translate });

// the button was in every project, and what was missing came out after the bill was accepted
describe('whether a translation run can work here', () => {
  it('takes a provider of the project, or the package of the one the compiler brings', () => {
    const own = project({ provider: async () => ({}) });
    expect(hasProvider(own, () => false)).toBe(true);
    expect(hasProvider(project(), () => true)).toBe(true);
    expect(hasProvider(project(), () => false)).toBe(false);
  });

  it('looks for it from the compiler, which has it in this repository', () => {
    const asked: string[] = [];
    hasProvider(project(), (name) => !asked.push(name));
    expect(asked).toEqual(['@anthropic-ai/sdk']);
    expect(hasProvider(project())).toBe(true);
  });
});
