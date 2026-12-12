import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config/config';
import { check } from '../src/gate/check';
import { doctor } from '../src/project/doctor';
import { loadCatalogs } from '../src/catalog/catalog';
import { extractProject } from '../src/scan/extract';
import { MessageRegistry } from '../src/scan/registry';
import { analyzeFile } from '../src/scan/sfc';
import { pruneCatalogs } from '../src/scan/sync';
import { namedByClientCode } from '../src/emit/site';

const IMPORT = `import { t } from 'verbaly/app';\nimport { scoped } from 'verbaly';\n`;

function read(code: string, file = 'app.tsx') {
  const registry = new MessageRegistry();
  registry.update(file, analyzeFile(code, file));
  return {
    strict: [...registry.usedKeys(true).keys()].sort(),
    all: [...registry.usedKeys().keys()].sort(),
    open: registry
      .scopes()
      .filter((s) => s.open)
      .map((s) => s.prefix),
    prefixes: registry.scopes().map((s) => s.prefix),
  };
}

describe('the keys read through scoped(t, prefix)', () => {
  it('are whole keys, whatever the name and however the key is quoted', () => {
    const found = read(
      `${IMPORT}const p = scoped(t, 'nav.menu');\np('open', { name });\np(\`close\`);\nscoped(t, 'cart')('empty');\n`,
    );
    expect(found).toEqual({
      strict: ['cart.empty', 'nav.menu.close', 'nav.menu.open'],
      all: ['cart.empty', 'nav.menu.close', 'nav.menu.open'],
      open: [],
      prefixes: ['nav.menu', 'cart'],
    });
  });

  it('follows the import, so another scoped, or one renamed, is told apart', () => {
    expect(
      read(`import { scoped } from './mine';\nconst p = scoped(t, 'nav');\np('home');\n`),
    ).toEqual({ strict: [], all: [], open: [], prefixes: [] });
    expect(
      read(`import { scoped as under } from 'verbaly';\nconst p = under(t, 'nav');\np('home');\n`)
        .strict,
    ).toEqual(['nav.home']);
  });

  // two components in one file, each with its own p: the nearest function that declares it wins
  it('reads each one in the function that holds it', () => {
    const found = read(
      `${IMPORT}const A = () => { const p = scoped(t, 'a'); return p('one'); };\n` +
        `const B = () => { const p = scoped(t, 'b'); return [1].map(() => p('two')); };\n`,
    );
    expect(found).toMatchObject({ strict: ['a.one', 'b.two'], open: [] });
  });

  it('unwraps what keeps it between renders', () => {
    expect(
      read(`${IMPORT}const p = useMemo(() => scoped(t, 'nav'), [t]);\np('home');\n`),
    ).toMatchObject({ strict: ['nav.home'], open: [] });
  });

  // the nearest binding is what a name reads, and a scope called t is the natural one to write
  it('never takes another thing with that name for the scope, nor a scope named t for t', () => {
    const found = read(
      `${IMPORT}const p = scoped(t, 'nav');\np('home');\nitems.map((p) => p('price'));\n`,
    );
    expect(found).toMatchObject({ strict: ['nav.home'], open: [] });
    expect(
      read(
        `import { scoped } from 'verbaly';\n` +
          `const A = () => { const t = useT(); return t('cta'); };\n` +
          `const B = () => { const t = scoped(useT(), 'nav'); if (x) { const t = useT(); t('other'); } return t('home'); };\n`,
      ),
    ).toMatchObject({ strict: ['cta', 'nav.home', 'other'], open: [] });
  });

  // whatever declares a nearer p takes the name, and the scope stays closed around it
  it('stops at every other way of declaring the name', () => {
    for (const inner of [
      `const f = ({ p }) => p('no');`,
      `const f = ({ a: [p] }) => p('no');`,
      `const f = (p = other) => p('no');`,
      `function f(...p) { p('no'); }`,
      `function f() { function p() {} p('no'); }`,
      `function f() { class p {} p('no'); }`,
      `try { x(); } catch (p) { p('no'); }`,
      `for (const p of list) p('no');`,
      `{ let { ...p } = rest; p('no'); }`,
      `class K { constructor(private p: X) { p('no'); } p = 1; p2() {} }`,
      `const o = { p() {}, q: 1 };`,
    ]) {
      const found = read(`${IMPORT}const p = scoped(t, 'nav');\np('home');\n${inner}\n`, 'app.ts');
      expect([inner, found.strict, found.open]).toEqual([inner, ['nav.home'], []]);
    }
    // a var belongs to its function and not to the block it sits in
    expect(
      read(`${IMPORT}function f() { { var p = scoped(t, 'nav'); } return p('home'); }\n`).strict,
    ).toEqual(['nav.home']);
  });

  it('reads a prefix held in a const of the file, wherever it is written', () => {
    const at = (code: string) => read(IMPORT + code);
    expect(at(`const G = 'nav';\nconst p = scoped(t, G);\np('home');\n`).strict).toEqual([
      'nav.home',
    ]);
    expect(at(`const p = scoped(t, G);\nconst G = 'nav' as const;\np('home');\n`).strict).toEqual([
      'nav.home',
    ]);
    // another G, nearer, is the one it reads
    expect(
      at(`const G = 'a';\nconst f = () => { const G = 'b'; return scoped(t, G)('one'); };\n`)
        .strict,
    ).toEqual(['b.one']);
  });

  it('is open when a key comes from data or the scope leaves the file', () => {
    for (const rest of [
      `p(name);`,
      `render(p);`,
      `const x = <Row t={p} />;`,
      `export { p };`,
      `const other = { p };`,
    ]) {
      expect(read(`${IMPORT}const p = scoped(t, 'nav');\n${rest}\n`).open).toEqual(['nav']);
    }
    expect(read(`${IMPORT}export const p = scoped(t, 'nav');\n`).open).toEqual(['nav']);
    expect(read(`${IMPORT}render(scoped(t, 'nav'));\n`).open).toEqual(['nav']);
    // the name as a property of something else is not the scope
    expect(
      read(`${IMPORT}const p = scoped(t, 'nav');\np('home');\nconst y = { p: 1 };\ny.p;\n`).open,
    ).toEqual([]);
  });

  it('is followed from the script of a component to its markup', () => {
    const script = `import { scoped } from 'verbaly';\n`;
    expect(
      read(
        `<script setup>\n${script}const p = scoped(useT(), 'nav');\n</script>\n` +
          `<template><a :title="p('title')">{{ p('home') }}</a></template>\n`,
        'Nav.vue',
      ),
    ).toMatchObject({ strict: ['nav.home', 'nav.title'], open: [] });
    expect(
      read(
        `<script>\n${script}const t = useT();\nconst p = $derived(scoped($t, 'nav'));\n</script>\n<a>{p('home')}</a>\n`,
        'Nav.svelte',
      ),
    ).toMatchObject({ strict: ['nav.home'], open: [] });
    expect(
      read(
        `---\n${script}const p = scoped(t, 'nav');\n---\n<a>{p('home')}</a> p('prose')\n`,
        'Nav.astro',
      ),
    ).toMatchObject({ strict: ['nav.home'], open: [] });
    // a <p> is a tag and not the scope
    expect(
      read(
        `---\n${script}const p = scoped(t, 'nav');\n---\n{xs.map((x) => <p>{x}</p>)}<a>{p('home')}</a>\n`,
        'Nav.astro',
      ),
    ).toMatchObject({ strict: ['nav.home'], open: [] });
    // handed on, or asked for a key from data: each one alone leaves the group open
    for (const markup of ['<Row :t="p" />', '{{ p(name) }}']) {
      const vue = `<script setup>\n${script}const p = scoped(useT(), 'nav');\n</script>\n`;
      expect(read(`${vue}<template>${markup}</template>\n`, 'Nav.vue').open).toEqual(['nav']);
    }
  });
});

describe('what reads the keys of a scope', () => {
  function project(code: string) {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-scoped-'));
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, 'locales'));
    const en = { nav: { home: 'Home', old: 'Old' }, cta: 'Buy' };
    writeFileSync(join(root, 'locales', 'en.json'), JSON.stringify(en));
    writeFileSync(join(root, 'locales', 'es.json'), JSON.stringify(en));
    writeFileSync(join(root, 'src', 'app.ts'), IMPORT + code);
    return resolveConfig({ root });
  }

  it('check names a key its group does not have', async () => {
    const cfg = project(`const p = scoped(t, 'nav');\np('home');\np('hmoe');\n`);
    const result = check(cfg, loadCatalogs(cfg), await extractProject(cfg), {});
    expect(result.unknown.map((entry) => entry.key)).toEqual(['nav.hmoe']);
  });

  it('check lets a scope be handed to a function that calls it t', async () => {
    const cfg = project(
      `const p = scoped(t, 'nav');\nconst line = (t) => t('home') + t('hmoe');\nline(p);\n`,
    );
    const result = check(cfg, loadCatalogs(cfg), await extractProject(cfg), {});
    expect(result.unknown.map((entry) => entry.key)).toEqual(['hmoe']);
  });

  // the group is only known when it runs, so what it asks for may be in any
  it('a prefix it cannot read never fails check, and prune keeps what it may ask for', async () => {
    const asked = project(
      `const A = () => { const t = scoped(useT(), group); return t('home'); };\n`,
    );
    const registry = await extractProject(asked);
    expect(check(asked, loadCatalogs(asked), registry, {}).unknown).toEqual([]);
    expect(pruneCatalogs(asked, loadCatalogs(asked), registry).en).toEqual(['nav.old', 'cta']);

    const any = project(`const p = scoped(t, group);\np(name);\n`);
    expect(pruneCatalogs(any, loadCatalogs(any), await extractProject(any))).toEqual({});
  });

  it('prune and doctor drop what no scope reads, and leave an open group alone', async () => {
    const closed = project(`const p = scoped(t, 'nav');\np('home');\nt('cta');\n`);
    const registry = await extractProject(closed);
    expect(pruneCatalogs(closed, loadCatalogs(closed), registry).en).toEqual(['nav.old']);

    const open = project(`const p = scoped(t, 'nav');\np(name);\n`);
    const read = await extractProject(open);
    expect(pruneCatalogs(open, loadCatalogs(open), read).en).toEqual(['cta']);
    const orphans = (await doctor(open)).entries.find((entry) => entry.check === 'orphans')!;
    expect(orphans.message).toContain('cta');
    expect(orphans.message).not.toContain('nav');
  });
});

describe('a page carries the text its scripts read through a scope', () => {
  const keys = ['nav.home', 'nav.old', 'navbar.home', 'home'];
  const catalogs = { en: Object.fromEntries(keys.map((key) => [key, `The text of ${key}`])) };

  it('finds the prefix and the rest, in one chunk or in two', () => {
    const named = (scripts: string[], prefixes: string[]) => [
      ...namedByClientCode(
        scripts,
        catalogs,
        keys,
        prefixes.map((prefix) => ({ prefix })),
      ),
    ];
    expect(named([`let p=s(t,"nav");p("home")`], ['nav']).sort()).toEqual(['home', 'nav.home']);
    expect(named([`let p=s(t,"nav")`, `p("old")`], ['nav'])).toEqual(['nav.old']);
    // a minifier may fold the prefix into the template it ends up in
    expect(named(['k=>t(`nav.${k}`);p("old")'], ['nav'])).toEqual(['nav.old']);
    // a prefix no script names belongs to code the browser never gets
    expect(named([`p("old")`], ['nav'])).toEqual([]);
    expect(named([`let p=s(t,"nav");p("old")`], [])).toEqual([]);
    // an imported prefix: the scan knows what is asked, and the script holds the group
    expect([
      ...namedByClientCode([`let G="nav",p=s(t,G);p("old")`], catalogs, keys, [{ asks: ['old'] }]),
    ]).toEqual(['nav.old']);
  });
});
