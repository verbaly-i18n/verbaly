import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { handKeys, handLanguage, handTexts, languagesFor } from '../../src/ui/logic/handoff';
import { toPanel } from '../../src/ui/logic/model';
import { choose, otherTheme, readChoice, saveChoice, themeOf } from '../../src/ui/browser/theme';
import { itemsOf } from '../../src/ui/logic/work';

const RAW = {
  root: '/app',
  dir: '/app/src/locales',
  sourceLocale: 'en',
  locales: ['en', 'es'],
  scanning: true,
  catalogs: { en: { hi: 'Hi {name}', bye: 'Bye' }, es: { hi: 'Hola', bye: '' } },
  origins: { hi: ['src/Home.tsx'] },
  drafts: {},
  triage: {},
  check: {
    broken: [{ locale: 'es', key: 'hi', severity: 'error', issue: 'the translation lost {name}' }],
  },
  problems: [],
};
const panel = toPanel(RAW);
const items = itemsOf(panel, 'es');

describe('the request an agent gets', () => {
  const { title, text } = handTexts(panel, items);

  it('stands on its own: each text with where it is, what it says and what is wrong', () => {
    expect(title).toBe('Hand these 2 texts to your agent');
    expect(text).toContain('Write these 2 Spanish translations');
    expect(text).toContain('1. hi (used in src/Home.tsx)\n   English: Hi {name}\n');
    expect(text).toContain('   Spanish now: Hola\n   Problem: The translation lost {name}.');
    expect(text).toContain('2. bye\n   English: Bye\n   Problem: it has no translation');
  });

  // The bug: it said to edit the catalog, so what a machine wrote looked like a person had read it.
  it('keeps what the agent writes a draft, with the MCP tools and without them', () => {
    expect(text).toContain('the verbaly_write_drafts tool: locale "es", overwrite true');
    expect(text).toContain('`npx verbaly import <file> --locale es --draft --overwrite`');
    const language = handLanguage(panel, 'it').text;
    expect(language).toContain('`npx verbaly export --missing --format csv --locales it`');
    expect(language).toContain('`npx verbaly import <file> --draft`');
    for (const request of [text, language]) expect(request).not.toMatch(/\bedit\b/i);
  });

  // Proved able to fail by writing the line always: a text with nothing wrong said "Problem: ".
  it('names no problem for a text that has none', () => {
    const fine = itemsOf(toPanel({ ...RAW, check: { broken: [] } }), 'es')[0]!;
    expect(handTexts(panel, [fine]).text).not.toContain('Problem:');
  });

  it('asks the agent to approve only where the project says it may', () => {
    const mine = { ...panel, review: 'agent' as const };
    for (const request of [handTexts(mine, items).text, handLanguage(mine, 'es').text]) {
      expect(request).toContain('set approve to true in verbaly_write_drafts');
      expect(request).toContain('`npx verbaly review --locale es --approve`');
      expect(request).toContain('which ones you approved over a doubt');
      expect(request).not.toContain('do not approve');
    }
  });

  // a person approves unless the config says an agent does, and a request never says otherwise
  it('never asks the agent to approve what it writes', () => {
    const all = [text, handKeys(panel, [{ key: 'x', files: ['a.ts'] }]).text];
    all.push(handLanguage(panel, 'it').text);
    for (const request of all) expect(request).not.toMatch(/--approve|mark .* as read/);
    expect(text).toContain('do not approve anything');
  });

  it('names a tool and commands that exist', () => {
    const tools = join(import.meta.dirname, '../../../mcp/src/tools');
    const named = readdirSync(tools).map((file) => readFileSync(join(tools, file), 'utf8'));
    for (const tool of ["'verbaly_write_drafts'", "'verbaly_approve'"]) {
      expect(named.some((source) => source.includes(tool))).toBe(true);
    }
    const args = readFileSync(
      join(import.meta.dirname, '../../../compiler/src/cli/run.ts'),
      'utf8',
    );
    const commands = ['check', 'extract', 'export', 'import', '--agent', '--draft', '--overwrite'];
    for (const command of commands) expect(args).toContain(command);
  });

  it('says how to start a language, with the number of texts it takes', () => {
    const hand = handLanguage(panel, 'it');
    expect(hand.title).toBe('Hand Italian to your agent');
    expect(hand.text).toContain('Add Italian (it)');
    expect(hand.text).toContain('Write the 2 translations');
  });
});

describe('choosing a language to add', () => {
  const codes = (query: string, taken = ['en', 'es']) =>
    languagesFor(query, taken).map((offer) => offer.locale);

  it('finds it by its English name, its own name or its code', () => {
    expect(codes('ital')).toEqual(['it']);
    expect(codes('日本')).toEqual(['ja']);
    expect(codes('de')[0]).toBe('de');
  });

  it('never offers one the project has', () => {
    expect(codes('spanish')).not.toContain('es');
    expect(codes('es')).not.toContain('es');
  });

  it('takes a code that is not on the list, and not any word that looks like one', () => {
    expect(codes('pt-AO')).toEqual(['pt-AO']);
    expect(codes('qqqq')).toEqual([]);
    expect(codes('not a language')).toEqual([]);
  });
});

describe('the theme', () => {
  const store = (held: Record<string, string> = {}) => ({
    getItem: (key: string) => held[key] ?? null,
    setItem: (key: string, value: string) => void (held[key] = value),
    removeItem: (key: string) => void delete held[key],
    held,
  });

  it('follows the system until somebody chooses', () => {
    expect(
      themeOf(
        readChoice(() => store()),
        'dark',
      ),
    ).toBe('dark');
    expect(themeOf('light', 'dark')).toBe('light');
  });

  // what makes a third option unnecessary: going back to what the system says follows it again
  it('goes back to the system when the choice is what the system says', () => {
    expect(choose(otherTheme('light'), 'light')).toBe('dark');
    expect(choose(otherTheme('dark'), 'light')).toBe('system');
  });

  it('remembers the choice, and forgets it when it is the system again', () => {
    const memory = store();
    saveChoice(() => memory, 'dark');
    expect(readChoice(() => memory)).toBe('dark');
    saveChoice(() => memory, 'system');
    expect(memory.held).toEqual({});
  });

  it('works in a browser that refuses to store anything, or stored something else', () => {
    const refuse = () => {
      throw new Error('denied');
    };
    expect(readChoice(refuse)).toBe('system');
    expect(() => saveChoice(refuse, 'dark')).not.toThrow();
    expect(readChoice(() => store({ 'verbaly-studio-theme': 'purple' }))).toBe('system');
  });
});
