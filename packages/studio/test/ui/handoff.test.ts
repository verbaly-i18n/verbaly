import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { handLanguage, handPermission, handWork, languagesFor } from '../../src/ui/logic/handoff';
import { toPanel, type RawState } from '../../src/ui/logic/model';
import { choose, otherTheme, readChoice, saveChoice, themeOf } from '../../src/ui/browser/theme';
import { itemsOf } from '../../src/ui/logic/work';

const RAW: RawState = {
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

// every text of every language, as the panel hands them
const workOf = (over: Partial<RawState> = {}) => {
  const some = toPanel({ ...RAW, ...over });
  return { some, items: some.targets.flatMap((locale) => itemsOf(some, locale)) };
};

describe('the one request an agent gets', () => {
  const { title, text } = handWork(panel, items);

  it('says what is missing and what is wrong, each by its key and its language', () => {
    expect(title).toBe('Hand 2 texts to your agent');
    expect(text).toContain('2 texts in Spanish need work');
    expect(text).toContain('Missing (1):\n- es bye\n');
    expect(text).toContain('Write again (1):\n- es hi: the translation lost {name}');
  });

  it('is one for all the languages, and leaves out what only waits to be read', () => {
    const { some, items: all } = workOf({
      locales: ['en', 'es', 'it'],
      catalogs: { ...RAW.catalogs, it: { hi: 'Ciao {name}', bye: '' } },
      drafts: { it: ['hi'] },
    });
    const request = handWork(some, all);
    expect(request.title).toBe('Hand 3 texts to your agent');
    expect(request.text).toContain('3 texts in 2 languages need work');
    expect(request.text).toContain('- es bye\n- it bye\n');
    expect(request.text).not.toContain('it hi');
  });

  // "Total" is the same word in Spanish: told to write it again, an agent would change a good text
  it('asks to look at a doubt, and to write again only what is wrong', () => {
    const { some, items: all } = workOf({
      check: { broken: [], outdated: [{ locale: 'es', key: 'hi' }] },
      catalogs: { en: { hi: 'Hi', bye: 'Bye 42' }, es: { hi: 'Hola', bye: 'Adiós 24' } },
      drafts: { es: ['bye'] },
      triage: { es: { bye: [{ signal: 'digits', text: 'the source says "42", this one "24"' }] } },
    });
    const request = handWork(some, all).text;
    expect(request).toContain('Write again (1):\n- es hi: the source text changed after it');
    expect(request).toContain(
      'Look at (1), and write again only what is wrong:\n- es bye: the source',
    );
    expect(request).not.toContain('Missing');
  });

  // the longest of 0.103.0 was 23 133 letters, for the 122 texts one language of our site lacked
  it('is as long for two thousand texts as for twenty', () => {
    const texts = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`a.k${i}`, 'Text']));
    const broken = Object.keys(texts)
      .slice(0, 500)
      .map((key) => ({ locale: 'es', key, severity: 'error', issue: 'it lost {n}' }));
    const es = Object.fromEntries(broken.map(({ key }) => [key, 'Texto']));
    const { some, items: all } = workOf({ catalogs: { en: texts, es }, check: { broken } });
    const request = handWork(some, all).text;
    expect(request).toContain('Missing (1500): es 1500. The verbaly_missing tool');
    expect(request).toContain('- and 480 more: verbaly_missing lists them');
    expect(request.length).toBeLessThan(2500);
  });

  it('brings the keys the code calls and no catalog has, alone or with the texts', () => {
    const lost = [{ key: 'nav.gone', files: ['src/Nav.tsx'] }];
    expect(handWork(panel, items, lost).text).toContain('- nav.gone (src/Nav.tsx)');
    const alone = handWork(panel, [], lost);
    expect(alone.title).toBe('Hand 1 key to your agent');
    expect(alone.text).toContain('/en.json');
    expect(alone.text).not.toMatch(/verbaly_write_drafts|approve/);
  });

  // The bug: it said to edit the catalog, so what a machine wrote looked like a person had read it.
  it('keeps what the agent writes a draft, with the MCP tools and without them', () => {
    expect(text).toContain('the verbaly_write_drafts tool, overwrite true.');
    expect(text).toContain('`npx verbaly import <file> --locale <language> --draft --overwrite`');
    expect(text).toContain('Never write in src/locales/<language>.json by hand');
    const language = handLanguage(panel, 'it').text;
    expect(language).toContain('`npx verbaly export --missing --format csv --locales it`');
    expect(language).toContain('`npx verbaly import <file> --draft`');
    for (const request of [text, language]) expect(request).not.toMatch(/\bedit\b/i);
  });

  it('asks the agent to approve only where the project says it may', () => {
    const mine = { ...panel, review: 'agent' as const };
    const request = handWork(mine, items).text;
    expect(request).toContain('overwrite true and approve true');
    expect(request).toContain('--locale <language> --agent --overwrite`');
    expect(request).not.toContain('--draft');
    const language = handLanguage(mine, 'es').text;
    expect(language).toContain('set approve to true in verbaly_write_drafts');
    expect(language).toContain('`npx verbaly review --locale es --approve`');
    for (const one of [request, language]) {
      expect(one).toContain('which ones you approved over a doubt');
      expect(one).not.toContain('do not approve');
    }
  });

  // a person approves unless the config says an agent does, and a request never says otherwise
  it('never asks the agent to approve what it writes', () => {
    for (const request of [text, handLanguage(panel, 'it').text]) {
      expect(request).not.toMatch(/--approve|--agent|approve true|mark .* as read/);
      expect(request).toContain('do not approve anything');
    }
  });

  it('gives the permission by the line of the config, and not by word', () => {
    expect(handPermission().text).toContain("review: 'agent'");
    expect(handPermission().text).toContain('`npx verbaly review --approve`');
  });

  it('names tools and commands that exist', () => {
    const tools = join(import.meta.dirname, '../../../mcp/src/tools');
    const named = readdirSync(tools).map((file) => readFileSync(join(tools, file), 'utf8'));
    const mine = { ...panel, review: 'agent' as const };
    const requests = [text, handWork(mine, items).text, handPermission().text];
    const said = requests.join('\n');
    for (const tool of new Set(said.match(/verbaly_\w+/g))) {
      expect(
        named.some((source) => source.includes(`'${tool}'`)),
        tool,
      ).toBe(true);
    }
    const args = readFileSync(
      join(import.meta.dirname, '../../../compiler/src/cli/run.ts'),
      'utf8',
    );
    const commands = said.match(/(?<=npx verbaly )\w+|--[a-z]+/g)!;
    for (const command of new Set(commands)) expect(args, command).toContain(command);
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
