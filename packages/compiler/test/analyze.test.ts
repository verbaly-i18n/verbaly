import { createVerbaly, parseTags } from 'verbaly';
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/scan/analyze';
import { MessageRegistry } from '../src/scan/registry';
import { analyzeFile } from '../src/scan/sfc';
import { stableKey } from '../src/util/key';
import { transformCode } from '../src/scan/transform';
import { wrapCode } from '../src/scan/wrap';

describe('analyze', () => {
  it('extracts tagged templates', () => {
    const { tagged } = analyze('const a = t`Hola ${name}`;', 'app.ts');
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.message).toBe('Hola {name}');
    expect(tagged[0]?.key).toBe(stableKey('Hola {name}'));
    expect(tagged[0]?.params.map((p) => p.name)).toEqual(['name']);
  });

  it('supports member tags', () => {
    const { tagged } = analyze('i18n.t`Bye ${user.name}`;', 'app.ts');
    expect(tagged[0]?.message).toBe('Bye {name}');
  });

  it('names complex expressions positionally', () => {
    const { tagged } = analyze('t`Total ${a + b}`;', 'app.ts');
    expect(tagged[0]?.message).toBe('Total {_0}');
  });

  it('reuses the name for identical expressions', () => {
    const { tagged } = analyze('t`${name} y ${name}`;', 'app.ts');
    expect(tagged[0]?.message).toBe('{name} y {name}');
  });

  it('suffixes colliding names from different expressions', () => {
    const { tagged } = analyze('t`${user.name} vs ${account.name}`;', 'app.ts');
    expect(tagged[0]?.message).toBe('{name} vs {name2}');
  });

  it('escapes literal braces', () => {
    const { tagged } = analyze('t`set {mode} on`;', 'app.ts');
    expect(tagged[0]?.message).toBe('set {{mode}} on');
  });

  it('records explicit keys', () => {
    const { usedKeys } = analyze("t('home.title'); v.t('nav.back');", 'app.ts');
    expect(usedKeys.map((u) => u.key)).toEqual(['home.title', 'nav.back']);
  });

  it('records the keys a key module declares, which no call site spells out', () => {
    // the shape a project with shared keys already writes: a texts.ts read as t(text.title)
    const code = `export const BannerText = defineKeys({
      title: 'alerts_banner_title',
      subtitle: 'alerts_banner_subtitle',
      marketLabel: '',
    });`;
    const { usedKeys } = analyze(code, 'texts.ts');
    expect(usedKeys.map((u) => u.key)).toEqual(['alerts_banner_title', 'alerts_banner_subtitle']);
  });

  it('walks a nested key module, because one entry can hold a whole dialog', () => {
    const code = `export const ErrorText = defineKeys({
      [Code.invalid]: { title: 'err_title', ok: 'err_ok' },
      generic: { title: 'generic_title' },
    });`;
    const { usedKeys } = analyze(code, 'texts.ts');
    expect(usedKeys.map((u) => u.key)).toEqual(['err_title', 'err_ok', 'generic_title']);
  });

  it('takes nothing from a defineKeys it cannot read', () => {
    const { usedKeys } = analyze('defineKeys(fromElsewhere); defineKeys();', 'texts.ts');
    expect(usedKeys).toHaveLength(0);
  });

  it('ignores unrelated tags and calls', () => {
    const { tagged, usedKeys } = analyze('css`color: red`; fetch("/x");', 'app.ts');
    expect(tagged).toHaveLength(0);
    expect(usedKeys).toHaveLength(0);
  });

  it('parses tsx', () => {
    const { tagged } = analyze('export const A = () => <p>{t`Hi ${n}`}</p>;', 'App.tsx');
    expect(tagged[0]?.message).toBe('Hi {n}');
  });

  it('ignores calls without a string literal key', () => {
    const { tagged, usedKeys } = analyze('t(); t(key); t(123);', 'app.ts');
    expect(tagged).toHaveLength(0);
    expect(usedKeys).toHaveLength(0);
  });

  it('bails the outer template on a nested t but extracts the inner one', () => {
    const { tagged } = analyze("t`a ${t.id('inner')`b`}`;", 'app.ts');
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.key).toBe('inner');
    expect(tagged[0]?.message).toBe('b');
  });

  it('keeps templates whose params hold unrelated tags', () => {
    const { tagged } = analyze('t`x ${css`red`}`;', 'app.ts');
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.message).toBe('x {_0}');
  });

  it('falls back to raw text when an escape has no cooked value', () => {
    const { tagged } = analyze('t`bad \\uXYZ end`;', 'app.ts');
    expect(tagged[0]?.message).toBe('bad \\uXYZ end');
  });

  it('names computed member expressions positionally', () => {
    const { tagged } = analyze("t`Hi ${user['name']}`;", 'app.ts');
    expect(tagged[0]?.message).toBe('Hi {_0}');
  });

  it('names private member expressions positionally', () => {
    const code = 'class A { #n = 1; m() { return t`v ${this.#n}`; } }';
    const { tagged } = analyze(code, 'app.ts');
    expect(tagged[0]?.message).toBe('v {_0}');
  });

  it('walks arrays with holes', () => {
    const { tagged } = analyze('const x = [1, , 2]; t`Hola`;', 'app.ts');
    expect(tagged[0]?.message).toBe('Hola');
  });
});

describe('a block written around a ${…} value', () => {
  it('extracts a plural block the way the catalog writes it', () => {
    const code = 't`Tienes {${count} | one: # mensaje | other: # mensajes}`;';
    const { tagged } = analyze(code, 'app.ts');
    expect(tagged[0]?.message).toBe('Tienes {count | one: # mensaje | other: # mensajes}');
    expect(tagged[0]?.key).toBe(stableKey('Tienes {count | one: # mensaje | other: # mensajes}'));
    expect(tagged[0]?.params.map((p) => p.name)).toEqual(['count']);
  });

  it('extracts a select block and a format the same way', () => {
    const select = analyze('t`{${role} | admin: Administra | other: Mira}`;', 'app.ts');
    expect(select.tagged[0]?.message).toBe('{role | admin: Administra | other: Mira}');
    const format = analyze('t`Total: {${total}:currency/EUR}`;', 'app.ts');
    expect(format.tagged[0]?.message).toBe('Total: {total:currency/EUR}');
    const fixed = analyze("t.id('inbox.count')`{${count}|one:#|other:#+}`;", 'app.ts');
    expect(fixed.tagged[0]).toMatchObject({
      key: 'inbox.count',
      message: '{count|one:#|other:#+}',
    });
  });

  // a literal } right after a value or a format: what the template says is what shows
  it('keeps a literal closing brace after a value or a format as text', () => {
    const shows = (code: string, params: Record<string, unknown>) => {
      const message = analyze(code, 'app.ts').tagged[0]!.message;
      const v = createVerbaly({ locale: 'en', messages: { en: { m: message } } });
      return { message, shown: v.t('m', params as never) };
    };
    expect(shows('t`${count}}`;', { count: 5 })).toEqual({ message: '{count}}}', shown: '5}' });
    expect(shows('t`{${count}}`;', { count: 5 }).shown).toBe('{5}');
    expect(shows('t`Set {"limit": ${count}}`;', { count: 5 }).shown).toBe('Set {"limit": 5}');
    expect(shows('t`{${total}:number}}`;', { total: 5 })).toEqual({
      message: '{total:number}}}',
      shown: '5}',
    });
  });

  it('reads a value inside a variant as a param, and a block inside one as a block', () => {
    const friends = analyze(
      't`{${count} | one: ${name} tiene # amigo | other: ${name} tiene # amigos}`;',
      'app.ts',
    );
    expect(friends.tagged[0]?.message).toBe(
      '{count | one: {name} tiene # amigo | other: {name} tiene # amigos}',
    );
    expect(new Set(friends.tagged[0]?.params.map((p) => p.name))).toEqual(
      new Set(['count', 'name']),
    );
    const spaced = analyze(
      't`{${gender} | female: {${count} | one: # invitada | other: # invitadas} | other: {${count} | one: # invitado | other: # invitados} }`;',
      'app.ts',
    );
    expect(spaced.tagged[0]?.message).toBe(
      '{gender | female: {count | one: # invitada | other: # invitadas} | other: {count | one: # invitado | other: # invitados} }',
    );
  });

  it('closes two blocks with }}, the way the core reads them, and renders through it', () => {
    const code =
      't`{${gender} | female: {${count} | one: # invitada | other: # invitadas} | other: {${count} | one: # invitado | other: # invitados}}`;';
    const msg = analyze(code, 'app.ts').tagged[0]!;
    expect(msg.message).toBe(
      '{gender | female: {count | one: # invitada | other: # invitadas} | other: {count | one: # invitado | other: # invitados}}',
    );
    const { t } = createVerbaly({ locale: 'es', messages: { es: { [msg.key]: msg.message } } });
    expect(t(msg.key, { gender: 'female', count: 2 })).toBe('2 invitadas');
    const mixed = analyze(
      't`{${a} | x: lit }} here | y: {${b} | one: uno | other: varios}} after`;',
      'app.ts',
    );
    expect(mixed.tagged[0]?.message).toBe(
      '{a | x: lit }} here | y: {b | one: uno | other: varios}} after',
    );
    // a } of its own inside one block stays the escape it is in a catalog
    const lone = analyze('t`{${count} | one: a }} b | other: c}`;', 'app.ts');
    expect(lone.tagged[0]?.message).toBe('{count | one: a }} b | other: c}');
  });

  it('keeps the escapes of the catalog syntax inside a block and escapes the text around it', () => {
    const { tagged } = analyze('t`{set} {${count} | one: a || b | other: ##} {on}`;', 'app.ts');
    expect(tagged[0]?.message).toBe('{{set}} {count | one: a || b | other: ##} {{on}}');
    const brace = analyze('t`{${count} | one: a {{ b | other: c}`;', 'app.ts');
    expect(brace.tagged[0]?.message).toBe('{count | one: a {{ b | other: c}');
  });

  it('leaves text that only looks like a block as text, with the key it always had', () => {
    const cases: [string, string][] = [
      ['t`{${a} | ${b}}`;', '{{{a} | {b}}}'],
      ['t`{${key}: value}`;', '{{{key}: value}}'],
      ['t`{${h}:${m}}`;', '{{{h}:{m}}}'],
      ['t`{${count} | one: a | other: b`;', '{{{count} | one: a | other: b'],
    ];
    for (const [code, message] of cases) {
      expect(analyze(code, 'app.ts').tagged[0]?.message).toBe(message);
    }
  });

  it('reads a template of any length, a long page of text included', () => {
    const long = 'a'.repeat(300_000);
    expect(analyze(`t\`${long} {\${n} | one: # | other: #}\`;`, 'app.ts').tagged[0]?.message).toBe(
      `${long} {n | one: # | other: #}`,
    );
  });

  it('renders through the core once the call is rewritten', () => {
    const code =
      'export const f = (count) => t`Tienes {${count} | one: # mensaje | other: # mensajes}`;';
    const msg = analyze(code, 'app.ts').tagged[0]!;
    expect(transformCode(code, 'app.ts')?.code).toContain(
      `t(${JSON.stringify(msg.key)}, { "count": count })`,
    );
    const { t } = createVerbaly({ locale: 'es', messages: { es: { [msg.key]: msg.message } } });
    expect(t(msg.key, { count: 1 })).toBe('Tienes 1 mensaje');
    expect(t(msg.key, { count: 5 })).toBe('Tienes 5 mensajes');
  });
});

describe('analyze t.id', () => {
  it('extracts explicit readable keys', () => {
    const { tagged } = analyze("const a = t.id('home.greet')`Hola ${name}`;", 'app.ts');
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.key).toBe('home.greet');
    expect(tagged[0]?.message).toBe('Hola {name}');
    expect(tagged[0]?.params.map((p) => p.name)).toEqual(['name']);
  });

  it('supports member t references', () => {
    const { tagged } = analyze("i18n.t.id('nav.back')`Volver`;", 'app.ts');
    expect(tagged[0]?.key).toBe('nav.back');
  });

  it('skips dynamic ids', () => {
    const { tagged, usedKeys } = analyze('t.id(key)`Hola`;', 'app.ts');
    expect(tagged).toHaveLength(0);
    expect(usedKeys).toHaveLength(0);
  });

  it('ignores unrelated .id tags', () => {
    const { tagged } = analyze("css.id('x')`color: red`;", 'app.ts');
    expect(tagged).toHaveLength(0);
  });

  it('ignores call tags whose callee is not a member', () => {
    const { tagged } = analyze("fn('k')`msg`;", 'app.ts');
    expect(tagged).toHaveLength(0);
  });

  it('ignores computed id access', () => {
    const { tagged } = analyze("t['id']('k')`msg`;", 'app.ts');
    expect(tagged).toHaveLength(0);
  });

  it('ignores member tags whose property is not id', () => {
    const { tagged } = analyze("t.plural('k')`msg`;", 'app.ts');
    expect(tagged).toHaveLength(0);
  });

  it('ignores private-name member tags', () => {
    const code = "class A { #id = 0; m() { return t.#id('k')`msg`; } }";
    const { tagged } = analyze(code, 'app.ts');
    expect(tagged).toHaveLength(0);
  });

  it('skips id calls with the wrong arity', () => {
    const { tagged, usedKeys } = analyze("t.id('a', 'b')`msg`; t.id()`msg`;", 'app.ts');
    expect(tagged).toHaveLength(0);
    expect(usedKeys).toHaveLength(0);
  });
});

describe('analyze <Trans>', () => {
  it('extracts plain text', () => {
    const { tagged } = analyze('const A = () => <Trans>Hello world</Trans>;', 'App.tsx');
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.message).toBe('Hello world');
    expect(tagged[0]?.key).toBe(stableKey('Hello world'));
    expect(tagged[0]?.jsx?.name).toBe('Trans');
  });

  it('extracts params from expressions', () => {
    const { tagged } = analyze(
      'const A = () => <Trans>Hello {user.name}, you have {count} messages</Trans>;',
      'App.tsx',
    );
    expect(tagged[0]?.message).toBe('Hello {name}, you have {count} messages');
    expect(tagged[0]?.params.map((p) => p.name)).toEqual(['name', 'count']);
  });

  it('extracts nested elements as named tags', () => {
    const { tagged } = analyze(
      'const A = () => <Trans>Read the <a href="/terms">terms</a> now</Trans>;',
      'App.tsx',
    );
    expect(tagged[0]?.message).toBe('Read the <a>terms</a> now');
    expect(tagged[0]?.jsx?.components).toEqual([{ name: 'a', source: '<a href="/terms" />' }]);
  });

  it('lowercases component tags and keeps self-closing', () => {
    const { tagged } = analyze(
      'const A = () => <Trans>Line one<Break/>line two</Trans>;',
      'App.tsx',
    );
    expect(tagged[0]?.message).toBe('Line one<break/>line two');
    expect(tagged[0]?.jsx?.components).toEqual([{ name: 'break', source: '<Break/>' }]);
  });

  it('suffixes colliding tag names with different sources', () => {
    const { tagged } = analyze(
      'const A = () => <Trans><a href="/a">one</a> y <a href="/b">two</a></Trans>;',
      'App.tsx',
    );
    expect(tagged[0]?.message).toBe('<a>one</a> y <a2>two</a2>');
    expect(tagged[0]?.jsx?.components.map((c) => c.name)).toEqual(['a', 'a2']);
  });

  it('collapses jsx whitespace exactly like React', () => {
    const code = `const A = () => (
      <Trans>
        Read the <em>terms</em>
        before continuing
      </Trans>
    );`;
    const { tagged } = analyze(code, 'App.tsx');
    // React drops the newline after </em>: faithful extraction does too
    expect(tagged[0]?.message).toBe('Read the <em>terms</em>before continuing');
  });

  it("honors the {' '} idiom", () => {
    const code = `const A = () => (
      <Trans>
        Read the <em>terms</em>{' '}
        before continuing
      </Trans>
    );`;
    const { tagged } = analyze(code, 'App.tsx');
    expect(tagged[0]?.message).toBe('Read the <em>terms</em> before continuing');
  });

  it('records <Trans id> as a used key and skips extraction', () => {
    const { tagged, usedKeys } = analyze('const A = () => <Trans id="home.title" />;', 'App.tsx');
    expect(tagged).toHaveLength(0);
    expect(usedKeys.map((u) => u.key)).toEqual(['home.title']);
  });

  it('extracts <Trans id> with children under the explicit key', () => {
    const { tagged, usedKeys } = analyze(
      'const A = () => <Trans id="home.title">Hello {user.name}</Trans>;',
      'App.tsx',
    );
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.key).toBe('home.title');
    expect(tagged[0]?.message).toBe('Hello {name}');
    expect(usedKeys).toHaveLength(0);
  });

  it('keeps <Trans id> with extra props runtime-first', () => {
    const { tagged, usedKeys } = analyze(
      'const A = () => <Trans id="home.title" values={{ name }}>Hello</Trans>;',
      'App.tsx',
    );
    expect(tagged).toHaveLength(0);
    expect(usedKeys.map((u) => u.key)).toEqual(['home.title']);
  });

  it('bails on a nested Trans, and says where', () => {
    const { tagged, skipped } = analyze(
      'const A = 1;\nconst B = () => <Trans>x<Trans>y</Trans></Trans>;',
      'App.tsx',
    );
    expect(tagged.filter((m) => m.jsx)).toHaveLength(1); // only the inner y
    expect(tagged[0]?.message).toBe('y');
    expect(skipped).toEqual([expect.objectContaining({ file: 'App.tsx', line: 2, why: 'trans' })]);
  });

  it('reads a fragment as what is inside it', () => {
    const code =
      'const A = () => <Trans>Read <>the <b>docs</b></> and <React.Fragment>go</React.Fragment></Trans>;';
    const { tagged } = analyze(code, 'App.tsx');
    expect(tagged[0]?.message).toBe('Read the <b>docs</b> and go');
  });

  it('names a component of a namespace by its last word, and hands the whole one over', () => {
    const code =
      'const A = () => <Trans>Read <UI.Link to="/a">docs</UI.Link> or <Link to="/b">more</Link><UI.Icon /></Trans>;';
    const { tagged } = analyze(code, 'App.tsx');
    expect(tagged[0]?.message).toBe('Read <link>docs</link> or <link2>more</link2><icon/>');
    expect(transformCode(code, 'App.tsx')?.code).toContain(
      'components={{ "link": <UI.Link to="/a" />, "link2": <Link to="/b" />, "icon": <UI.Icon /> }}',
    );
  });

  it('keeps the key of a list on the element it writes', () => {
    const code = 'const A = () => items.map((it) => <Trans key={it.id}>Hello {it.name}</Trans>);';
    expect(analyze(code, 'App.tsx').tagged[0]?.message).toBe('Hello {name}');
    expect(transformCode(code, 'App.tsx')?.code).toMatch(
      /<Trans key=\{it\.id\} id="[\w-]{8}" values=\{\{ "name": it\.name \}\} \/>/,
    );
  });

  // Proved able to fail by leaving the text as babel hands it over: <b> became bold on the page.
  it('keeps a tag and an entity somebody wrote as text', () => {
    const shown = (body: string): string => {
      const { tagged } = analyze(`const A = () => <Trans>${body}</Trans>;`, 'App.tsx');
      const v = createVerbaly({ locale: 'en', messages: { en: { m: tagged[0]!.message } } });
      const text = v.t('m' as never, { tag: 'i', n: 3 } as never);
      return parseTags(text)
        .map((node) => (typeof node === 'string' ? node : `[${node.name}]`))
        .join('');
    };
    expect(shown('Write &lt;b&gt;bold&lt;/b&gt; please')).toBe('Write <b>bold</b> please');
    expect(shown('Close with &lt;br/&gt;')).toBe('Close with <br/>');
    expect(shown('Write &lt;{tag}&gt; and &lt;/{tag}&gt;')).toBe('Write <i> and </i>');
    expect(shown('Write &amp;lt; for it')).toBe('Write &lt; for it');
    expect(shown("Type {'<b>'} here")).toBe('Type <b> here');
    // what the core never reads as markup keeps the text, and with it the key, it had
    const plain = analyze('const A = () => <Trans>{n} &lt; 5 &amp; a&lt;5</Trans>;', 'App.tsx');
    expect(plain.tagged[0]?.message).toBe('{n} < 5 & a<5');
  });

  it('ignores other jsx elements', () => {
    const { tagged } = analyze('const A = () => <p>Hello</p>;', 'App.tsx');
    expect(tagged).toHaveLength(0);
  });

  it('skips <Trans> with a dynamic id', () => {
    const { tagged, usedKeys } = analyze('const A = () => <Trans id={key}>Hi</Trans>;', 'App.tsx');
    expect(tagged).toHaveLength(0);
    expect(usedKeys).toHaveLength(0);
  });

  it('skips <Trans> with a bare id attribute', () => {
    const { tagged, usedKeys } = analyze('const A = () => <Trans id>Hi</Trans>;', 'App.tsx');
    expect(tagged).toHaveLength(0);
    expect(usedKeys).toHaveLength(0);
  });

  it('records the key when id children are only whitespace', () => {
    const { tagged, usedKeys } = analyze(
      'const A = () => <Trans id="home.title">   </Trans>;',
      'App.tsx',
    );
    expect(tagged).toHaveLength(0);
    expect(usedKeys.map((u) => u.key)).toEqual(['home.title']);
  });

  it('records the key when id children bail on a nested t', () => {
    const { tagged, usedKeys } = analyze(
      'const A = () => <Trans id="home.title">{t`inner`}</Trans>;',
      'App.tsx',
    );
    // the nested t`inner` is still extracted on its own
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.message).toBe('inner');
    expect(usedKeys.map((u) => u.key)).toEqual(['home.title']);
  });

  it('skips <Trans> with hand-written props and no id', () => {
    const code = 'const A = () => <Trans count={n}>Hi</Trans>;';
    const { tagged, usedKeys, skipped } = analyze(code, 'App.tsx');
    expect(tagged).toHaveLength(0);
    expect(usedKeys).toHaveLength(0);
    expect(skipped).toEqual([expect.objectContaining({ line: 1, why: 'props' })]);
  });

  it('skips <Trans> without children, which has no text to lose', () => {
    for (const body of ['<Trans></Trans>', '<Trans {...rest} />', '<Trans a={1}> </Trans>']) {
      const { tagged, usedKeys, skipped } = analyze(`const A = () => ${body};`, 'App.tsx');
      expect(tagged).toHaveLength(0);
      expect(usedKeys).toHaveLength(0);
      expect(skipped).toBeUndefined();
    }
  });

  it('drops empty jsx expressions', () => {
    const { tagged } = analyze('const A = () => <Trans>a{/* note */}b</Trans>;', 'App.tsx');
    expect(tagged[0]?.message).toBe('ab');
  });

  it('dedupes repeated components with identical sources', () => {
    const { tagged } = analyze(
      'const A = () => <Trans><b>one</b> and <b>two</b></Trans>;',
      'App.tsx',
    );
    expect(tagged[0]?.message).toBe('<b>one</b> and <b>two</b>');
    expect(tagged[0]?.jsx?.components).toEqual([{ name: 'b', source: '<b />' }]);
  });

  it('marks a value that is an element, which a message cannot show', () => {
    const marks = (code: string) =>
      analyze(code, 'App.tsx').tagged[0]?.params.map((param) => param.element === true);
    expect(marks('const A = () => <Trans>Read {<b>x</b>} now, {name}</Trans>;')).toEqual([
      true,
      false,
    ]);
    expect(marks('const a = t`Hi ${ok ? <b>x</b> : null}`;')).toEqual([true]);
    expect(marks('const a = t`Hi ${name}`;')).toEqual([false]);
  });

  it('drops blank lines between a param and following text', () => {
    const code = 'const A = () => <Trans>{n}\n\nhello</Trans>;';
    const { tagged } = analyze(code, 'App.tsx');
    expect(tagged[0]?.message).toBe('{n}hello');
  });
});

// --prune deletes what the scanner cannot see, so a key spelled another way lost its translation
describe('a key written as a literal in any spelling', () => {
  // Proved able to fail by accepting StringLiteral only again: the four keys come back empty.
  it('reads t(`key`), <Trans id={"x"}>, {`x`} and defineKeys backticks as used keys', () => {
    const code = [
      'const a = t(`nav.home`);',
      'const b = <Trans id={"cta.buy"} />;',
      'const c = <Trans id={`cta.sell`} />;',
      'const keys = defineKeys({ title: `page.title`, nested: { body: `page.body` } });',
    ].join('\n');
    const { usedKeys } = analyze(code, 'App.tsx');
    const keys = usedKeys.map((used) => used.key);
    expect(keys.sort()).toEqual(['cta.buy', 'cta.sell', 'nav.home', 'page.body', 'page.title']);
    // Proved able to fail by marking them loose again: check never saw the five as keys.
    expect(usedKeys.some((used) => used.loose)).toBe(false);
    expect(analyze("t('quoted');", 'a.ts').usedKeys).toEqual([{ key: 'quoted', file: 'a.ts' }]);
  });

  it('never reads a template literal with a hole as a key, since the key is decided at runtime', () => {
    const { usedKeys } = analyze('const a = t(`nav.${section}`);', 'app.ts');
    expect(usedKeys).toEqual([]);
  });

  // Proved able to fail by accepting a quoted id only again: both texts stayed in the source.
  it('extracts t.id(`key`)`…` and <Trans id={"x"}> with children under their id, like quotes', () => {
    const tagged = analyze('const a = t.id(`hero.title`)`Welcome`;', 'app.ts').tagged;
    expect(tagged.map((msg) => [msg.key, msg.message])).toEqual([['hero.title', 'Welcome']]);
    const trans = analyze(
      'const A = () => <Trans id={"intro"}>Hello</Trans>;\nconst B = () => <Trans id={`outro`}>Bye</Trans>;',
      'App.tsx',
    );
    expect(trans.tagged.map((msg) => [msg.key, msg.message])).toEqual([
      ['intro', 'Hello'],
      ['outro', 'Bye'],
    ]);
    expect(trans.usedKeys).toEqual([]);
  });

  it('rewrites them to the keyed call the quoted forms become', () => {
    const code =
      'const a = t.id(`hero.title`)`Welcome ${name}`;\nconst B = <Trans id={`intro`}>Hello</Trans>;';
    const out = transformCode(code, 'App.tsx')!.code;
    expect(out).toContain('t("hero.title", { "name": name })');
    expect(out).toContain('<Trans id="intro" />');
  });
});

describe('stray imports', () => {
  it('records t imported from the core package', () => {
    const { strayImports } = analyze("import { t } from 'verbaly';", 'app.ts');
    expect(strayImports).toEqual([{ name: 't', source: 'verbaly', file: 'app.ts' }]);
  });

  it('records t imported from a scoped verbaly package', () => {
    const { strayImports } = analyze("import { useT, t } from '@verbaly/react';", 'App.tsx');
    expect(strayImports.map((entry) => entry.source)).toEqual(['@verbaly/react']);
  });

  it('records t imported from an entry under a package, which exports none either', () => {
    const code =
      "import { t } from '@verbaly/react/server';\nimport { t as u } from '@verbaly/next/server';";
    expect(analyze(code, 'App.tsx').strayImports.map((entry) => entry.source)).toEqual([
      '@verbaly/react/server',
      '@verbaly/next/server',
    ]);
  });

  it('ignores a renamed binding that is not t, and other packages', () => {
    const code = "import { useT as t } from '@verbaly/react';\nimport { t } from './local';";
    expect(analyze(code, 'App.tsx').strayImports).toEqual([]);
  });

  it('ignores the exports the packages really have', () => {
    const code = "import { createVerbaly, bindDom } from 'verbaly';";
    expect(analyze(code, 'app.ts').strayImports).toEqual([]);
  });

  it('never flags t or defineKeys from verbaly/app, the project module the docs teach', () => {
    const code = "import { t, defineKeys } from 'verbaly/app';";
    expect(analyze(code, 'app.ts').strayImports).toEqual([]);
  });
});

describe('a t under another name', () => {
  const names = (code: string, file = 'app.tsx') =>
    (analyze(code, file).missed ?? []).map((call) => call.name);

  it('reports a tagged template on a binding of useT, getT, a destructured t or a renamed import', () => {
    expect(names('const tr = useT(); tr`Hola`;')).toEqual(['tr']);
    expect(names('async function f() { const tr = await getT(); return tr`Hola`; }')).toEqual([
      'tr',
    ]);
    expect(names('const { t: tr } = useVerbaly(); tr.id("k")`Hola`;')).toEqual(['tr']);
    expect(names("import { t as tr } from 'virtual:verbaly'; tr`Hola`;")).toEqual(['tr']);
  });

  it('follows the project module by the name the docs teach, verbaly/app', () => {
    expect(names("import { t as tr } from 'verbaly/app'; tr`Hola app`;")).toEqual(['tr']);
    const astro =
      "import { createRequestInstance } from 'verbaly/app';\n" +
      "const { t: tr } = await createRequestInstance('es');\ntr`Hola astro`;";
    expect(names(astro, 'page.ts')).toEqual(['tr']);
  });

  it('extracts nothing from it: the report is how its text reaches the catalogs', () => {
    expect(analyze('const tr = useT(); tr`Hola`;', 'app.tsx').tagged).toEqual([]);
  });

  // Proved able to fail by marking it loose again: check said nothing about a key no catalog has.
  it('still reads its keys as keys, so prune keeps their translations and check knows them', () => {
    const { usedKeys } = analyze("const tr = useT(); tr('about.bio');", 'app.tsx');
    expect(usedKeys).toEqual([{ key: 'about.bio', file: 'app.tsx' }]);
  });

  it('says nothing about a binding named t, or one that never becomes a tag', () => {
    expect(names('const t = useT(); t`Hola`;')).toEqual([]);
    expect(names('const tr = useT(); render(tr);')).toEqual([]);
    expect(names('const tr = translate(); tr`Hola`;')).toEqual([]);
    expect(analyze('const t = useT(); t`Hola`;', 'app.tsx').missed).toEqual([]);
  });

  // Proved able to fail by accepting any useT and any { t: x }: all three were reported.
  it('follows only what verbaly hands out, judged by where the name was imported from', () => {
    expect(names("import { useT } from './hooks'; const tr = useT(); tr`Hola`;")).toEqual([]);
    expect(names("import { useT } from '@verbaly/react'; const tr = useT(); tr`Hola`;")).toEqual([
      'tr',
    ]);
    expect(
      names("import { useT as useCopy } from '@verbaly/react'; const tr = useCopy(); tr`Hola`;"),
    ).toEqual(['tr']);
    const i18next = analyze(
      "import { useTranslation } from 'react-i18next'; const { t: tc } = useTranslation(); tc('save'); tc`Hola`;",
      'app.tsx',
    );
    expect(i18next.missed).toEqual([]);
    expect(i18next.usedKeys).toEqual([]);
    expect(
      names("import { getT } from '@verbaly/next/server'; const tr = await getT(); tr`Hola`;"),
    ).toEqual(['tr']);
  });

  // Proved able to fail by recording no key for the tag: prune deleted home.title and its hash.
  it('keeps the key behind each tag it reports, so prune never deletes its translations', () => {
    const { usedKeys } = analyze(
      "const tr = useT(); tr.id('home.title')`Hola`; tr`Adiós ${name}`;",
      'app.tsx',
    );
    expect(usedKeys).toEqual([
      { key: 'home.title', file: 'app.tsx', loose: true },
      { key: stableKey('Adiós {name}'), file: 'app.tsx', loose: true },
    ]);
  });

  it('gives each report and each message the line it is written on', () => {
    const analysis = analyze("\nconst tr = useT();\n\ntr`Hola`;\nt.id('k')`Chau`;", 'app.tsx');
    expect(analysis.missed.map((call) => call.line)).toEqual([4]);
    expect(analysis.tagged.map((msg) => msg.line)).toEqual([5]);
  });
});

describe('a t or a Trans another i18n library owns', () => {
  const TRANS = '<Trans>Hello <b>world</b></Trans>';
  const page = (line: string): string => `${line}\nexport const A = () => ${TRANS};\n`;

  it.each([
    `import { Trans } from 'react-i18next';`,
    `import { Trans } from '@lingui/react';`,
    `import { Trans } from '@lingui/react/macro';`,
    `import Trans from 'next-translate/Trans';`,
  ])('leaves the children of its Trans as written: %s', (line) => {
    const code = page(line);
    const found = analyze(code, 'a.tsx');
    expect(found.tagged).toEqual([]);
    expect(transformCode(code, 'a.tsx')).toBeNull();
  });

  it('reads no key from the id of its Trans, which names a message of that library', () => {
    const code = `import { Trans } from '@lingui/react';\nexport const A = () => <Trans id="msg.docs" />;\n`;
    expect(analyze(code, 'a.tsx').usedKeys).toEqual([]);
  });

  it.each([
    ``,
    `import { Trans } from '@verbaly/react';`,
    `import { Trans } from '@/i18n';`,
    `import { Trans } from '../i18n';`,
  ])('still extracts a Trans with no import, verbaly\'s, or the project\'s own: "%s"', (line) => {
    const found = analyze(page(line), 'a.tsx');
    expect(found.tagged.map((entry) => entry.message)).toEqual(['Hello <b>world</b>']);
  });

  it.each([
    `import { t } from '@lingui/core/macro';\nexport const a = (name) => t\`Hello \${name}\`;\n`,
    `import { t } from 'ttag';\nexport const a = (name) => t\`Hello \${name}\`;\n`,
    `import { t } from 'i18next';\nexport const a = (name) => t\`Hello \${name}\`;\n`,
    `import { useTranslations } from 'next-intl';\nexport function A({ name }) {\n  const t = useTranslations();\n  return <p>{t\`Hello \${name}\`}</p>;\n}\n`,
    `import { useI18n } from 'vue-i18n';\nexport function A({ name }) {\n  const { t } = useI18n();\n  return <p>{t\`Hello \${name}\`}</p>;\n}\n`,
    `import { useTranslate } from '@tolgee/react';\nexport function A({ name }) {\n  const { t } = useTranslate();\n  return <p>{t\`Hello \${name}\`}</p>;\n}\n`,
    `import { useLingui } from '@lingui/react/macro';\nexport function A({ name }) {\n  const { t } = useLingui();\n  return <p>{t\`Hello \${name}\`}</p>;\n}\n`,
  ])('leaves a tagged t that came from it as written', (code) => {
    expect(analyze(code, 'a.tsx').tagged).toEqual([]);
    expect(transformCode(code, 'a.tsx')).toBeNull();
  });

  it('keeps a key asked of another library for prune, and never asks a catalog of ours for it', () => {
    const registry = new MessageRegistry();
    const mail = "import { t } from 'i18next';\nexport const subject = t('mail.subject');\n";
    registry.update('functions/mail.ts', analyze(mail, 'functions/mail.ts'));
    registry.update(
      'src/a.ts',
      analyze("import { t } from 'verbaly/app';\nt('home.title');\n", 'src/a.ts'),
    );
    expect([...registry.usedKeys().keys()].sort()).toEqual(['home.title', 'mail.subject']);
    expect([...registry.usedKeys(true).keys()]).toEqual(['home.title']);
  });

  it('keeps the key a call on that t reads, so prune never drops a catalog it still uses', () => {
    const code = `import { useTranslation } from 'react-i18next';\nexport function A() {\n  const { t } = useTranslation();\n  return <p>{t('nav.home')}</p>;\n}\n`;
    expect(analyze(code, 'a.tsx').usedKeys.map((entry) => entry.key)).toEqual(['nav.home']);
  });

  it("still extracts a t`…` next to a hook of that library when t is verbaly's", () => {
    const code = `import { useTranslation } from 'react-i18next';\nimport { t } from 'verbaly/app';\nexport const a = (name) => t\`Hello \${name}\`;\n`;
    expect(analyze(code, 'a.tsx').tagged.map((entry) => entry.message)).toEqual(['Hello {name}']);
  });

  it.each([
    `import { useTranslation } from 'react-i18next';\nimport { t } from 'verbaly/app';\nexport function Old() {\n  const { t } = useTranslation();\n  return <p>{t('nav.home')}</p>;\n}\nexport function New({ name }) {\n  return <p>{t\`Hello \${name}\`}</p>;\n}\n`,
    `import { useLingui } from '@lingui/react/macro';\nimport { useT } from '@verbaly/react';\nexport function Old() {\n  const { t } = useLingui();\n  return <p>{t\`Old text\`}</p>;\n}\nexport const New = ({ name }) => {\n  const t = useT();\n  return <p>{t\`Hello \${name}\`}</p>;\n};\n`,
    `import { t } from 'ttag';\nimport { useT } from '@verbaly/react';\nexport const old = () => t\`Old text\`;\nexport function New({ name }) {\n  const t = useT();\n  return <p>{t\`Hello \${name}\`}</p>;\n}\n`,
  ])('judges each t by the component it is in when one file holds both: %#', (code) => {
    expect(analyze(code, 'a.tsx').tagged.map((entry) => entry.message)).toEqual(['Hello {name}']);
  });
});

describe('syntax a source file may hold', () => {
  const texts = (code: string, file = 'a.ts') => analyze(code, file).tagged.map((m) => m.message);

  it('reads the decorators of every library, and an accessor', () => {
    expect(texts('@customElement("a") class A { @property() m = t`Hi`; }')).toEqual(['Hi']);
    expect(texts('class A { constructor(@Inject() b: B) { t`Hi`; } }')).toEqual(['Hi']);
    expect(texts('class A { @state() accessor x = t`Hi`; }')).toEqual(['Hi']);
    expect(texts('export @dec class A { m = t`Hi`; }')).toEqual(['Hi']);
    expect(texts('@Component({}) export class A { m = t`Hi`; }')).toEqual(['Hi']);
  });

  it('reads an import that waits, and one of a phase', () => {
    expect(texts('import defer * as ns from "x"; const m = t`Hi`;')).toEqual(['Hi']);
    expect(texts('import source mod from "x.wasm"; const m = t`Hi`;')).toEqual(['Hi']);
  });

  it('says what the first reading could not take, not what the second one said', () => {
    expect(() => analyze('@dec class { t`Hi`', 'a.ts')).toThrow();
    const { parseError } = analyzeFile('const a = ;', 'a.ts');
    expect(parseError).toMatch(/Unexpected token/);
  });

  it('wrap reads the same files', () => {
    const code = '@dec class A { render() { return <p>Hello there</p>; } }';
    expect(wrapCode(code, 'a.tsx').wrapped.map((entry) => entry.text)).toEqual(['Hello there']);
  });
});

describe('a text that cannot be extracted', () => {
  it('is named with its line when another t is inside it', () => {
    const code = 'const a = 1;\nconst b = t`Hello ${ok ? t`Ana` : t`Bob`}, bye`;';
    const { tagged, skipped } = analyze(code, 'a.ts');
    expect(tagged.map((m) => m.message)).toEqual(['Ana', 'Bob']);
    expect(skipped).toEqual([expect.objectContaining({ file: 'a.ts', line: 2, why: 'nested' })]);
    const inTrans = analyze('const A = () => <Trans>Hi {t`you`}</Trans>;', 'a.tsx');
    expect(inTrans.skipped).toEqual([expect.objectContaining({ why: 'nested' })]);
  });

  // '' is how a catalog says untranslated: extracted, it kept check red and the page showed its key
  it('is named with its line when it has no text, and its key stays in use', () => {
    const code = "const a = t``;\nconst b = t.id('nav.home')``;\nconst c = t` `;";
    const { tagged, skipped, usedKeys } = analyze(code, 'a.ts');
    expect(tagged.map((m) => m.message)).toEqual([' ']);
    expect(skipped).toEqual([
      expect.objectContaining({ file: 'a.ts', line: 1, why: 'empty' }),
      expect.objectContaining({ file: 'a.ts', line: 2, why: 'empty' }),
    ]);
    // --prune keeps its translations, and check never asks a catalog for it
    expect(usedKeys).toEqual([{ key: 'nav.home', file: 'a.ts', loose: true }]);
    expect(transformCode('const a = t``;', 'a.ts')).toBeNull();
  });

  // left out, the next --prune deleted the translations of a text that is still on the page
  it.each([
    `export const Row = ({ t }) => <p>{t\`Hello there\`}</p>;`,
    `export const row = (t) => t\`Hello there\`;`,
    `export function Row({ v: { t } }) { return t\`Hello there\`; }`,
  ])('is ours where a parameter takes the name of the t of another library: %s', (line) => {
    const code = `import { t } from 'i18next';\n${line}\nexport const theirs = t\`Old text\`;`;
    expect(analyze(code, 'a.tsx').tagged.map((m) => m.message)).toEqual(['Hello there']);
  });

  it('is not ours to name when another library owns the empty t', () => {
    const code = "import { t } from '@lingui/core/macro';\nexport const a = t``;";
    expect(analyze(code, 'a.ts').skipped).toBeUndefined();
  });

  it('is reported by a component of one file at its own line', () => {
    const vue =
      '<script setup>\nconst a = 1;\n</script>\n<template>\n  <p>{{ t`A ${t`b`}` }}</p>\n</template>\n';
    expect(analyzeFile(vue, 'a.vue').skipped).toEqual([
      expect.objectContaining({ line: 5, why: 'nested' }),
    ]);
  });
});
