import { describe, expect, it } from 'vitest';
import { parse, parseIcu, type MessageNode } from 'verbaly';
import { formatGroups } from '../src/catalog/catalog';
import { resolveConfig } from '../src/config/config';
import { clientModules, transformSource } from '../src/emit/plugin';
import { MessageRegistry } from '../src/scan/registry';
import { analyzeFile } from '../src/scan/sfc';
import { stableKey } from '../src/util/key';

const APP = "import { t } from 'verbaly/app';\n";

function carried(files: Record<string, string>): string[] {
  const registry = new MessageRegistry();
  for (const [file, code] of Object.entries(files)) registry.update(file, analyzeFile(code, file));
  const texts = registry.messages();
  return [...registry.carried()].map((key) => texts.get(key)!.message).sort();
}

function written(file: string, code: string): string {
  const { result } = transformSource(code, file, new MessageRegistry(), undefined, { carry: true });
  return result?.code ?? code;
}

describe('a text its call can carry', () => {
  it.each([
    ['the t of verbaly/app', 'a.ts', `${APP}t\`Hi\`;`],
    ['the older name of the module', 'a.ts', "import { t } from 'virtual:verbaly';\nt`Hi`;"],
    [
      'the t a hook gives',
      'a.tsx',
      "import { useT } from '@verbaly/react';\nfunction A() { const t = useT(); return t`Hi`; }",
    ],
    [
      'the t a server awaits',
      'a.tsx',
      "import { getT } from '@verbaly/next/server';\nasync function A() { const t = await getT(); return t`Hi`; }",
    ],
    ['a hook nobody imports, as Nuxt gives it', 'a.ts', 'const t = useT();\nt`Hi`;'],
    [
      'the t of an instance',
      'a.tsx',
      "import { useVerbaly } from '@verbaly/react';\nconst { t } = useVerbaly();\nt`Hi`;",
    ],
    [
      "a Vue template reading its script's t",
      'A.vue',
      "<script setup>\nimport { useT } from '@verbaly/vue';\nconst t = useT();\n</script>\n<template>{{ t`Hi` }}</template>",
    ],
    [
      'a Svelte store',
      'A.svelte',
      "<script>\nimport { useT } from '@verbaly/svelte';\nconst t = useT();\n</script>\n<p>{$t`Hi`}</p>",
    ],
    [
      '<Trans> of React',
      'a.tsx',
      "import { Trans } from '@verbaly/react';\nexport const a = <Trans>Hi</Trans>;",
    ],
    [
      '<Trans> of a Server Component',
      'a.tsx',
      "import { Trans } from '@verbaly/next/server';\nexport const a = <Trans>Hi</Trans>;",
    ],
  ])('%s', (_, file, code) => {
    expect(carried({ [file]: code })).toEqual(['Hi']);
  });

  // each of these may hand on a key and its values alone, and the text would be lost on the way
  it.each([
    ['a t of the project', 'a.ts', "import { t } from './i18n';\nt`Hi`;"],
    ['a t passed as a parameter', 'a.ts', `${APP}export const f = (t) => t\`Hi\`;`],
    ['a t taken from the props', 'a.tsx', 'export function A({ t }) { return t`Hi`; }'],
    ['a t nobody declares', 'a.ts', 't`Hi`;'],
    ['a t made here', 'a.ts', `${APP}function f() { const t = (k, p) => other(k, p); t\`Hi\`; }`],
    ['a t read from an object', 'a.ts', 'ctx.t`Hi`;'],
    [
      'a <Trans> of the project',
      'a.tsx',
      "import { Trans } from './ui';\nexport const a = <Trans>Hi</Trans>;",
    ],
    [
      '<Trans> of Vue, which reads no text',
      'a.tsx',
      "import { Trans } from '@verbaly/vue';\nexport const a = <Trans>Hi</Trans>;",
    ],
    ['a key with a name of its own', 'a.ts', `${APP}t.id('greet')\`Hi\`;`],
    ['a <Trans> with a fixed id', 'a.tsx', '<Trans id="greet">Hi</Trans>;'],
  ])('never %s', (_, file, code) => {
    expect(carried({ [file]: code })).toEqual([]);
  });

  it('stays in the catalog while one place reads it with no text', () => {
    const key = stableKey('Hi');
    expect(carried({ 'a.ts': `${APP}t\`Hi\`; t\`Bye\`;` })).toEqual(['Bye', 'Hi']);
    expect(carried({ 'a.ts': `${APP}t\`Hi\`;`, 'b.ts': `${APP}t('${key}');` })).toEqual([]);
    expect(
      carried({ 'a.ts': `${APP}t\`Hi\`;`, 'b.ts': "import { t } from './i';\nt`Hi`;" }),
    ).toEqual([]);
  });
});

describe('a text only a server says', () => {
  const said = (files: Record<string, string>): string[] => {
    const registry = new MessageRegistry();
    for (const [file, code] of Object.entries(files))
      registry.update(file, analyzeFile(code, file));
    const texts = registry.messages();
    return [...registry.serverOnly()].map((key) => texts.get(key)!.message).sort();
  };
  const SERVER = '@verbaly/next/server';
  const page = (line: string, from = SERVER, name = 'getT') =>
    `import { ${name} } from '${from}';\nexport default async function P() { ${line} }`;

  it.each([
    ['the t of getT', page('const t = await getT(); return t`Hi`;')],
    ['one for a language', page("const t = await getT({ locale: 'es' }); return t`Hi`;")],
    ['getT by another name', page('const t = await mine(); return t`Hi`;', SERVER, 'getT as mine')],
    ['the instance', page('const { t } = await getVerbaly(); return t`Hi`;', SERVER, 'getVerbaly')],
    ['<Trans>', page('return <Trans>Hi</Trans>;', SERVER, 'Trans')],
  ])('%s', (_, code) => {
    expect(said({ 'app/page.tsx': code })).toEqual(['Hi']);
  });

  it.each([
    ['a hook', page('const t = useT(); return t`Hi`;', '@verbaly/next/client', 'useT')],
    ['<Trans> of a component', page('return <Trans>Hi</Trans>;', '@verbaly/react', 'Trans')],
    ['a getT of the project', page('const t = await getT(); return t`Hi`;', './i18n')],
    ['the t of verbaly/app', `${APP}t\`Hi\`;`],
    ['a parameter inside that page', page('const t = await getT(); return [1].map((t) => t`Hi`);')],
    ['a key somebody may put together', page("const t = await getT(); return t.id('a.b')`Hi`;")],
  ])('never %s', (_, code) => {
    expect(said({ 'app/page.tsx': code })).toEqual([]);
  });

  it('is one a page still needs while anything else says it, or names its key', () => {
    const server = page('const t = await getT(); return [t`Hi`, t`Bye`];');
    const client =
      "import { useT } from '@verbaly/react';\nfunction A() { const t = useT(); return t`Hi`; }";
    expect(said({ 'a.tsx': server, 'b.tsx': client })).toEqual(['Bye']);
    const names = `${APP}t('${stableKey('Bye')}');`;
    expect(said({ 'a.tsx': server, 'b.tsx': client, 'c.ts': names })).toEqual([]);
  });

  it('leaves the texts of its page and stays in the catalog of the language', () => {
    const cfg = resolveConfig({ root: '.', sourceLocale: 'en', locales: ['en', 'es'] });
    const registry = new MessageRegistry();
    const code = page('const t = await getT(); return t`Hi`;');
    registry.update('app/page.tsx', analyzeFile(code, 'app/page.tsx'));
    const es = { [stableKey('Hi')]: 'Hola', other: 'Otro' };
    const modules = clientModules(cfg, { en: {}, es }, { registry });
    expect(modules.page('es')).toBe('export default {"other":"Otro"};\n');
    expect(modules.locale('es')).toContain('Hola');
    // nothing to leave out, and no scan to know it: the page takes the catalog as it is
    expect(clientModules(cfg, { en: {}, es: { other: 'Otro' } }, { registry }).page('es')).toBe(
      undefined,
    );
    expect(clientModules(cfg, { en: {}, es }).page('es')).toBe(undefined);
  });
});

describe('a call written with its text', () => {
  const HI = stableKey('Hi');

  it('puts it third, after the values or in place of none', () => {
    expect(written('a.ts', `${APP}t\`Hi\`;`)).toContain(`t("${HI}", 0, "Hi");`);
    expect(written('a.ts', `${APP}t\`Hi \${name}\`;`)).toContain('{ "name": name }, "Hi {name}");');
  });

  it('writes nothing for a t that is not verbaly own, and nothing at all unless a build asks', () => {
    expect(written('a.ts', "import { t } from './i18n';\nt`Hi`;")).toContain(`t("${HI}");`);
    const { result } = transformSource(`${APP}t\`Hi\`;`, 'a.ts', new MessageRegistry());
    expect(result!.code).toContain(`t("${HI}");`);
  });

  it('gives <Trans> the text beside its id', () => {
    const code = `import { Trans } from '@verbaly/react';\nexport const a = <Trans>Say "hi", <b>{who}</b></Trans>;`;
    expect(written('a.tsx', code)).toContain(' text={"Say \\"hi\\", <b>{who}\\x3c/b>"} values={{');
  });

  it('cannot end the script or the expression it is written in', () => {
    const script = written(
      'A.vue',
      `<script setup>\n${APP}const a = t\`<\\/script> <!-- it\`;\n</script>`,
    );
    expect(script.match(/<\/script/g)).toHaveLength(1);
    expect(script).not.toContain('<!--');
    const text = 'a "b" \\\'c\\\' }} {x} <i> & d';
    const setup = `<script setup>\n${APP}</script>\n`;
    const vue = written('A.vue', `${setup}<template><p>{{ t\`${text}\` }}</p></template>`);
    const inside = /\{\{ (.*?) \}\}/s.exec(vue)![1]!;
    expect(inside).toMatch(/^t\('[\w-]+', 0, '[^'"{}<>&`]*'\)$/);
    // and it reads as the text the source has, with its braces escaped as a message has them
    const read = new Function('t', `return ${inside}`) as (t: unknown) => string;
    expect(read((_key: string, _values: number, said: string) => said)).toBe(
      'a "b" \'c\' }}}} {{x}} <i> & d',
    );
  });
});

describe('the module of a build whose calls carry their texts', () => {
  const files = { 'a.ts': `${APP}t\`Hi\`; t\`Bye\`; t('nav.home');` };
  const catalogs = {
    en: { [stableKey('Hi')]: 'Hi', [stableKey('Bye')]: 'Bye', 'nav.home': 'Home' },
    es: { [stableKey('Hi')]: 'Hola', [stableKey('Bye')]: 'Adiós', 'nav.home': 'Inicio' },
  };
  const modules = (options = {}, config = {}) => {
    const registry = new MessageRegistry();
    for (const [file, code] of Object.entries(files))
      registry.update(file, analyzeFile(code, file));
    const cfg = resolveConfig({ sourceLocale: 'en', locales: ['en', 'es'], ...config });
    return clientModules(cfg, catalogs, { registry, ...options });
  };

  it('keeps what no call says, and a loader for the whole source', () => {
    const code = modules().runtime();
    expect(code).toContain('const source = {"nav.home":"Home"};');
    expect(code).toContain('"en": () => import(');
    expect(code).toContain('partial: ["en", ...(options?.partial ?? [])]');
    // the raw catalog is asked for whole, never answered with the part that ships
    expect(code).not.toContain('return source;');
    expect(modules().locale('en')).toContain('Bye');
  });

  it('is the module of always for a project with no text in its code', () => {
    const cfg = resolveConfig({ sourceLocale: 'en', locales: ['en', 'es'] });
    const plain = clientModules(cfg, catalogs).runtime();
    expect(clientModules(cfg, catalogs, { registry: new MessageRegistry() }).runtime()).toBe(plain);
  });

  it('leaves the pages of render as they are: a slice already brings every text', () => {
    const render = { inlineCatalog: true };
    expect(modules({}, { render }).runtime()).toBe(
      modules({ registry: undefined }, { render }).runtime(),
    );
  });
});

describe('the formats a page carries', () => {
  const names = (text: string): string[] => formatGroups({ en: { k: text } });

  it.each([
    ['{n:currency/EUR}', ['numberFormats']],
    ['{n | one: {total:percent} | other: x}', ['numberFormats']],
    ['{n, number, percent}', ['numberFormats']],
    ['{d:date/long} {l:list}', ['dateFormats', 'listFormats']],
    ['{d, time, short}', ['dateFormats']],
    ['{n | one: # file | other: # files}', []],
    ['Order number: {id}, date: {when}', []],
    ['{n:shout}', []],
  ])('%s', (text, groups) => {
    expect(names(text)).toEqual(groups);
  });

  // the regexes read no message: this holds them against the parser that does
  it('misses none the parser finds', () => {
    const groups: Record<string, string> = {
      number: 'numberFormats',
      integer: 'numberFormats',
      percent: 'numberFormats',
      currency: 'numberFormats',
      unit: 'numberFormats',
      date: 'dateFormats',
      time: 'dateFormats',
      list: 'listFormats',
    };
    const formatsOf = (nodes: MessageNode[]): string[] =>
      nodes.flatMap((node) =>
        node.kind !== 'param'
          ? []
          : [node.format ?? '', ...(node.variants ?? []).flatMap(([, body]) => formatsOf(body))],
      );
    for (const format of Object.keys(groups)) {
      for (const text of [
        `{v:${format}}`,
        `{v: ${format} /X}`,
        `{ v :${format}/X}`,
        `{n | one: a {v:${format}} | other: b}`,
        `{v, ${format === 'list' ? 'number' : format}}`,
        `{n, plural, one {a {v, ${format === 'time' ? 'time' : 'date'}}} other {b}}`,
      ]) {
        const wants = formatsOf(parse(text, parseIcu)).flatMap((name) => groups[name] ?? []);
        expect(names(text), text).toEqual(expect.arrayContaining(wants));
      }
    }
  });

  it('reads the groups the bundle left out too: a slice can bring their texts', () => {
    const cfg = resolveConfig({
      sourceLocale: 'en',
      locales: ['en'],
      bundle: { exclude: ['notes'] },
    });
    const code = clientModules(
      cfg,
      { en: { 'notes.a': '{d:date}', b: 'B' } },
      { target: 'browser' },
    );
    expect(code.runtime()).toContain('lateFormats({ ...dateFormats, }');
  });

  it('are every one in a server and in development, where nothing repaints or weighs', () => {
    const cfg = resolveConfig({ sourceLocale: 'en', locales: ['en', 'es'] });
    for (const target of ['server', undefined] as const) {
      const code = clientModules(cfg, { en: {}, es: {} }, { target }).runtime();
      expect(code).toContain('createVerbaly({');
      expect(code).not.toContain('lateFormats');
    }
  });
});
