import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Catalogs } from '../src/catalog/catalog';
import { resolveConfig } from '../src/config/config';
import { exportCatalogs, importCatalogs, parseExchangeFile } from '../src/exchange/exchange';

function cfg(locales: string[] = ['en', 'es']) {
  return resolveConfig({
    root: mkdtempSync(join(tmpdir(), 'verbaly-')),
    sourceLocale: 'en',
    locales,
  });
}

function scratch(name: string, content: string): string {
  const file = join(mkdtempSync(join(tmpdir(), 'verbaly-')), name);
  writeFileSync(file, content);
  return file;
}

describe('exportCatalogs', () => {
  it('writes one XLIFF per target locale with source + target', () => {
    const config = cfg(['en', 'es', 'pt']);
    const catalogs: Catalogs = {
      en: { greet: 'Hello {name}', bye: 'Bye' },
      es: { greet: 'Hola {name}', bye: '' },
      pt: {},
    };
    const result = exportCatalogs(config, catalogs);
    expect(result.format).toBe('xliff');
    expect(result.files.map((f) => f.locale)).toEqual(['es', 'pt']);
    const es = readFileSync(result.files[0]!.path, 'utf8');
    expect(es).toContain('srcLang="en"');
    expect(es).toContain('trgLang="es"');
    expect(es).toContain('<unit id="greet">');
    expect(es).toContain('<source>Hello <ph id="name" disp="{name}"/></source>');
    expect(es).toContain('<target>Hola <ph id="name" disp="{name}"/></target>');
    expect(es).toContain('state="translated"');
    expect(es).toContain('state="initial"');
    expect(result.files[0]).toMatchObject({ total: 2, untranslated: 1 });
  });

  it('escapes XML, protects rich tags as <pc> and skips empty source entries', () => {
    const config = cfg();
    const catalogs: Catalogs = {
      en: { rich: 'The <em>gate</em> & more', blank: '' },
      es: {},
    };
    const result = exportCatalogs(config, catalogs);
    const es = readFileSync(result.files[0]!.path, 'utf8');
    expect(es).toContain(
      'The <pc id="em" dispStart="&lt;em&gt;" dispEnd="&lt;/em&gt;">gate</pc> &amp; more',
    );
    expect(es).not.toContain('blank');
  });

  it('csv format quotes fields and honors --missing', () => {
    const config = cfg();
    const catalogs: Catalogs = {
      en: { a: 'Hello, "world"', b: 'Done' },
      es: { a: '', b: 'Hecho' },
    };
    const result = exportCatalogs(config, catalogs, { format: 'csv', missing: true });
    const es = readFileSync(result.files[0]!.path, 'utf8');
    expect(es.startsWith('\uFEFFkey,source,target,location\r\n')).toBe(true);
    expect(es).toContain('a,"Hello, ""world""",,');
    expect(es).not.toContain('Done');
  });

  it('tolerates a missing source catalog and a target with no catalog', () => {
    const config = cfg(['en', 'es']);
    // no en entry at all, es present but empty: export must not throw, just write empty files
    const result = exportCatalogs(config, { es: {} });
    expect(result.files.map((f) => f.locale)).toEqual(['es']);
    expect(result.files[0]).toMatchObject({ total: 0, untranslated: 0 });
  });

  it('mobile export tolerates a missing source and target catalog', () => {
    const config = cfg(['en', 'es']);
    const result = exportCatalogs(config, {}, { format: 'ios-strings' });
    expect(result.files.map((f) => f.locale)).toEqual(['en', 'es']);
    expect(result.files.every((f) => f.total === 0)).toBe(true);
  });

  it('writes origins as xliff location notes and a csv column', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { a: 'Hello' }, es: { a: '' } };
    const origins = { a: ['src/App.tsx', 'src/pages/home.vue'] };

    const xliff = exportCatalogs(config, catalogs, { origins });
    const xlf = readFileSync(xliff.files[0]!.path, 'utf8');
    expect(xlf).toContain('<note category="location">src/App.tsx</note>');
    expect(xlf).toContain('<note category="location">src/pages/home.vue</note>');

    const csv = exportCatalogs(config, catalogs, { format: 'csv', origins });
    const es = readFileSync(csv.files[0]!.path, 'utf8');
    expect(es).toContain('a,Hello,,src/App.tsx; src/pages/home.vue');
  });

  // Proved able to fail by reading origins[key] bare: constructor found Object, and .map threw.
  it('exports a key named like a member of Object with no origin of its own', () => {
    const config = cfg();
    const en = JSON.parse('{"constructor":"Builder","toString":"Text"}') as Record<string, string>;
    const catalogs: Catalogs = { en, es: {} };
    const result = exportCatalogs(config, catalogs, { origins: { other: ['src/a.ts'] } });
    const xlf = readFileSync(result.files[0]!.path, 'utf8');
    expect(xlf).toContain('id="constructor"');
    expect(xlf).not.toContain('category="location"');
    const csv = exportCatalogs(config, catalogs, { format: 'csv', origins: {} });
    expect(readFileSync(csv.files[0]!.path, 'utf8')).toContain('constructor,Builder,,');
  });

  it('round-trips an xliff with location notes through import', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { a: 'Hello' }, es: { a: '' } };
    const result = exportCatalogs(config, catalogs, { origins: { a: ['src/App.tsx'] } });
    const path = result.files[0]!.path;
    const translated = readFileSync(path, 'utf8').replace(
      '<target></target>',
      '<target>Hola</target>',
    );
    writeFileSync(path, translated);
    const imported = importCatalogs(config, catalogs, [path]);
    expect(imported.imported.es).toEqual(['a']);
    expect(catalogs.es!.a).toBe('Hola');
  });
});

describe('exportCatalogs: xliff inline codes', () => {
  it('keeps variant params raw so translators can edit their bodies', () => {
    const config = cfg();
    const catalogs: Catalogs = {
      en: { count: '{n | one: One file | other: # files} in {dir}' },
      es: {},
    };
    const result = exportCatalogs(config, catalogs);
    const es = readFileSync(result.files[0]!.path, 'utf8');
    expect(es).toContain('{n | one: One file | other: # files}');
    expect(es).toContain('<ph id="dir" disp="{dir}"/>');
  });

  it('gives repeated names unique ids and protects self-closing tags', () => {
    const config = cfg();
    const catalogs: Catalogs = {
      en: { two: '{name} vs {name}, then <br/>' },
      es: {},
    };
    const result = exportCatalogs(config, catalogs);
    const es = readFileSync(result.files[0]!.path, 'utf8');
    expect(es).toContain('<ph id="name" disp="{name}"/>');
    expect(es).toContain('<ph id="name2" disp="{name}"/>');
    expect(es).toContain('<ph id="br" disp="&lt;br/&gt;"/>');
  });

  // Proved able to fail with the old scanner: <br> went out as text a translator could drop.
  it('protects a void tag written without a slash, as the runtime reads it', () => {
    const config = cfg();
    const result = exportCatalogs(config, { en: { lines: 'one<br>two<br />three' }, es: {} });
    const es = readFileSync(result.files[0]!.path, 'utf8');
    expect(es).toContain(
      '<source>one<ph id="br" disp="&lt;br&gt;"/>two<ph id="br2" disp="&lt;br /&gt;"/>three</source>',
    );
  });

  it('round-trips params, tags, formats and escapes losslessly through import', () => {
    const config = cfg();
    const message =
      'Pay {price:currency/EUR} to <em>{name}</em>, use {{literal}} and <a>{n | one: one | other: # things}</a>';
    const catalogs: Catalogs = { en: { pay: message }, es: {} };
    const result = exportCatalogs(config, catalogs);
    const path = result.files[0]!.path;
    const xlf = readFileSync(path, 'utf8');
    expect(xlf).toContain('<ph id="price" disp="{price:currency/EUR}"/>');
    // translate = copy the source segment into the target, codes included
    const source = /<source>([\s\S]*?)<\/source>/.exec(xlf)![1]!;
    writeFileSync(path, xlf.replace('<target></target>', `<target>${source}</target>`));
    const imported = importCatalogs(config, catalogs, [path]);
    expect(imported.imported.es).toEqual(['pay']);
    expect(catalogs.es!.pay).toBe(message);
  });

  it('reconstructs from the semantic id when a TMS strips disp attributes', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { greet: 'Hello {name}', rich: 'A <em>b</em>' } };
    const file = scratch(
      'es.xlf',
      `<xliff version="2.0" srcLang="en" trgLang="es"><file id="v">` +
        `<unit id="greet"><segment><source>x</source><target>Hola <ph id="name"/></target></segment></unit>` +
        `<unit id="rich"><segment><source>x</source><target>El <pc id="em">be</pc></target></segment></unit>` +
        `</file></xliff>`,
    );
    const result = importCatalogs(config, catalogs, [file]);
    expect(result.imported.es).toEqual(['greet', 'rich']);
    expect(catalogs.es).toEqual({ greet: 'Hola {name}', rich: 'El <em>be</em>' });
  });

  // a TMS that turns our 2.0 file into 1.2 writes <x/> for a <ph> and <g> for a <pc>
  it('reads the inline codes of a 1.2 file: <x/> as a param, <g> as a tag', () => {
    const config = cfg();
    const catalogs: Catalogs = {
      en: { greet: 'Hello {name}', rich: 'Read <b>this <em>now</em></b>', total: 'Total: {total}' },
    };
    const unit = (id: string, target: string) =>
      `<trans-unit id="${id}"><source>x</source><target>${target}</target></trans-unit>`;
    const file = scratch(
      'es.xlf',
      `<xliff version="1.2"><file source-language="en" target-language="es"><body>` +
        unit('greet', 'Hola <x id="name"/>') +
        unit('rich', 'Lee <g id="b">esto <g id="em">ya</g></g>') +
        unit('total', 'Total: <x id="1" equiv-text="{total}"/>') +
        `</body></file></xliff>`,
    );
    const result = importCatalogs(config, catalogs, [file]);
    expect(result.imported.es).toEqual(['greet', 'rich', 'total']);
    expect(catalogs.es).toEqual({
      greet: 'Hola {name}',
      rich: 'Lee <b>esto <em>ya</em></b>',
      total: 'Total: {total}',
    });
  });
});

describe('exportCatalogs: po format', () => {
  it('writes gettext PO with msgctxt keys, locations and a Language header', () => {
    const config = cfg();
    const catalogs: Catalogs = {
      en: { greet: 'Hello {name}', multi: 'Line one\nsays "hi"' },
      es: { greet: 'Hola {name}', multi: '' },
    };
    const result = exportCatalogs(config, catalogs, {
      format: 'po',
      origins: { greet: ['src/App.tsx', 'src/pages/home.vue'] },
    });
    expect(result.format).toBe('po');
    expect(result.files[0]!.path.endsWith('es.po')).toBe(true);
    const es = readFileSync(result.files[0]!.path, 'utf8');
    expect(es).toContain('"Language: es\\n"');
    expect(es).toContain('#: src/App.tsx src/pages/home.vue');
    expect(es).toContain('msgctxt "greet"');
    expect(es).toContain('msgid "Hello {name}"');
    expect(es).toContain('msgstr "Hola {name}"');
    expect(es).toContain('msgid "Line one\\nsays \\"hi\\""');
    expect(es).toContain('msgstr ""');
    expect(result.files[0]).toMatchObject({ total: 2, untranslated: 1 });
  });

  it('full cycle: export po → translate the file → import', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { greet: 'Hello {name}' }, es: {} };
    const [exported] = exportCatalogs(config, catalogs, { format: 'po' }).files;
    const translated = readFileSync(exported!.path, 'utf8').replace(
      /msgstr ""(\r?\n\r?\n|\r?\n$)/,
      'msgstr "Hola {name}"$1',
    );
    writeFileSync(exported!.path, translated);
    const result = importCatalogs(config, catalogs, [exported!.path]);
    expect(result.imported).toEqual({ es: ['greet'] });
    expect(catalogs.es!.greet).toBe('Hola {name}');
  });
});

describe('exportCatalogs: mobile formats', () => {
  it('android-xml writes drop-in values dirs, ships the source as default, skips untranslated', () => {
    const config = cfg(['en', 'es', 'pt-BR']);
    const catalogs: Catalogs = {
      en: { greet: 'Hello {name}', bye: "It's over" },
      es: { greet: 'Hola {name}', bye: '' },
      'pt-BR': { greet: 'Olá {name}', bye: 'Acabou' },
    };
    const result = exportCatalogs(config, catalogs, { format: 'android-xml' });
    expect(result.format).toBe('android-xml');
    expect(result.files.map((f) => f.locale)).toEqual(['en', 'es', 'pt-BR']);
    const [en, es, pt] = result.files;
    expect(en!.path.replace(/\\/g, '/')).toContain('/values/strings.xml');
    expect(es!.path.replace(/\\/g, '/')).toContain('/values-es/strings.xml');
    expect(pt!.path.replace(/\\/g, '/')).toContain('/values-pt-rBR/strings.xml');
    const esXml = readFileSync(es!.path, 'utf8');
    expect(esXml).toContain('<string name="greet">Hola {name}</string>');
    expect(esXml).not.toContain('bye');
    expect(es).toMatchObject({ total: 1, untranslated: 1 });
    const enXml = readFileSync(en!.path, 'utf8');
    expect(enXml).toContain("It\\'s over");
    expect(en).toMatchObject({ total: 2, untranslated: 0 });
  });

  it('android-xml uses BCP-47 b+ qualifier for script-tagged locales', () => {
    const config = cfg(['en', 'zh-Hant-TW']);
    const catalogs: Catalogs = { en: { a: 'A' }, 'zh-Hant-TW': { a: '甲' } };
    const result = exportCatalogs(config, catalogs, { format: 'android-xml' });
    const zh = result.files.find((f) => f.locale === 'zh-Hant-TW')!;
    expect(zh.path.replace(/\\/g, '/')).toContain('/values-b+zh+Hant+TW/strings.xml');
  });

  it('android-xml escapes markup and sanitizes resource names', () => {
    const config = cfg();
    const catalogs: Catalogs = {
      en: { 'hero.title': 'The <em>gate</em> & more', '7days': '@home?\nok' },
      es: { 'hero.title': 'La <em>puerta</em> & más', '7days': '@casa' },
    };
    const result = exportCatalogs(config, catalogs, { format: 'android-xml' });
    const es = readFileSync(result.files[1]!.path, 'utf8');
    expect(es).toContain(
      '<string name="hero_title">La &lt;em&gt;puerta&lt;/em&gt; &amp; más</string>',
    );
    expect(es).toContain('<string name="_7days">\\@casa</string>');
    const en = readFileSync(result.files[0]!.path, 'utf8');
    expect(en).toContain('\\@home?\\nok');
  });

  it('android-xml rejects keys that collide after sanitizing', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { 'a.b': 'One', a_b: 'Two' }, es: {} };
    expect(() => exportCatalogs(config, catalogs, { format: 'android-xml' })).toThrow(
      /both become resource name "a_b"/,
    );
  });

  it('ios-strings writes lproj folders with escaped values', () => {
    const config = cfg();
    const catalogs: Catalogs = {
      en: { greet: 'Say "hi"\nnow', bye: 'Bye' },
      es: { greet: 'Di "hola"', bye: '' },
    };
    const result = exportCatalogs(config, catalogs, { format: 'ios-strings' });
    expect(result.files.map((f) => f.locale)).toEqual(['en', 'es']);
    expect(result.files[1]!.path.replace(/\\/g, '/')).toContain('es.lproj/Localizable.strings');
    const es = readFileSync(result.files[1]!.path, 'utf8');
    expect(es).toBe('"greet" = "Di \\"hola\\"";\n');
    const en = readFileSync(result.files[0]!.path, 'utf8');
    expect(en).toContain('"bye" = "Bye";');
    expect(en).toContain('"greet" = "Say \\"hi\\"\\nnow";');
  });
});

describe('importCatalogs: the language of a file is one the project already has', () => {
  const po = (language: string) =>
    `msgid ""\nmsgstr ""\n"Language: ${language}\\n"\n\nmsgctxt "greet"\nmsgid "Hello"\nmsgstr "Olá"\n`;

  // Proved able to fail by reading the tag as written: pt_BR becomes a second, empty Portuguese.
  it('reads pt_BR, the way gettext writes it, as the pt-BR the project has', () => {
    const config = cfg(['en', 'pt-BR']);
    const catalogs: Catalogs = { en: { greet: 'Hello' }, 'pt-BR': { greet: '' } };
    const result = importCatalogs(config, catalogs, [scratch('pt.po', po('pt_BR'))]);
    expect(result.imported).toEqual({ 'pt-BR': ['greet'] });
    expect(result.mapped).toEqual([expect.objectContaining({ from: 'pt_BR', to: 'pt-BR' })]);
    expect(catalogs['pt-BR']!.greet).toBe('Olá');
    expect(Object.keys(catalogs).sort()).toEqual(['en', 'pt-BR']);
  });

  it('writes nothing for a language the project does not have, and says which one it was', () => {
    const config = cfg(['en', 'pt-BR']);
    const catalogs: Catalogs = { en: { greet: 'Hello' }, 'pt-BR': { greet: '' } };
    const result = importCatalogs(config, catalogs, [scratch('fr.po', po('fr'))]);
    expect(result.imported).toEqual({});
    expect(result.unmatched).toEqual([
      expect.objectContaining({ locale: 'fr', reason: 'undeclared' }),
    ]);
    expect(catalogs.fr).toBeUndefined();
  });

  // with no list written down, the file is how a language arrives: under its right name
  it('starts pt-BR from a pt_BR file when the project never declared its locales', () => {
    const config = resolveConfig({
      root: mkdtempSync(join(tmpdir(), 'verbaly-')),
      sourceLocale: 'en',
    });
    const catalogs: Catalogs = { en: { greet: 'Hello' } };
    const result = importCatalogs(config, catalogs, [scratch('pt.po', po('pt_BR'))]);
    expect(result.imported).toEqual({ 'pt-BR': ['greet'] });
    expect(result.mapped).toEqual([expect.objectContaining({ from: 'pt_BR', to: 'pt-BR' })]);
    expect(catalogs['pt-BR']!.greet).toBe('Olá');
    expect(catalogs.pt_BR).toBeUndefined();
  });

  it('never starts a catalog under a name Intl cannot read', () => {
    const config = resolveConfig({
      root: mkdtempSync(join(tmpdir(), 'verbaly-')),
      sourceLocale: 'en',
    });
    const catalogs: Catalogs = { en: { greet: 'Hello' } };
    const result = importCatalogs(config, catalogs, [scratch('odd.po', po('en-1'))]);
    expect(result.unmatched).toEqual([
      expect.objectContaining({ locale: 'en-1', reason: 'invalid' }),
    ]);
    expect(Object.keys(catalogs)).toEqual(['en']);
  });
});

describe('importCatalogs', () => {
  const XLIFF = `<?xml version="1.0" encoding="UTF-8"?>
<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="es">
  <file id="verbaly" original="es.json">
    <unit id="greet">
      <segment state="translated">
        <source>Hello {name}</source>
        <target>Hola {name}</target>
      </segment>
    </unit>
    <unit id="rich">
      <segment state="translated">
        <source>The &lt;em&gt;gate&lt;/em&gt;</source>
        <target>El &lt;em&gt;gate&lt;/em&gt;</target>
      </segment>
    </unit>
  </file>
</xliff>
`;

  it('round-trips an exported XLIFF back into the catalog', () => {
    const config = cfg();
    const catalogs: Catalogs = {
      en: { greet: 'Hello {name}', rich: 'The <em>gate</em>' },
      es: { greet: '', rich: '' },
    };
    const file = scratch('es.xlf', XLIFF);
    const result = importCatalogs(config, catalogs, [file]);
    expect(result.imported).toEqual({ es: ['greet', 'rich'] });
    expect(catalogs.es).toEqual({ greet: 'Hola {name}', rich: 'El <em>gate</em>' });
  });

  it('full cycle: export → translate the file → import', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { greet: 'Hello {name}' }, es: {} };
    const [exported] = exportCatalogs(config, catalogs).files;
    const translated = readFileSync(exported!.path, 'utf8').replace(
      '<target></target>',
      '<target>Hola {name}</target>',
    );
    writeFileSync(exported!.path, translated);
    const result = importCatalogs(config, catalogs, [exported!.path]);
    expect(result.imported).toEqual({ es: ['greet'] });
    expect(catalogs.es!.greet).toBe('Hola {name}');
  });

  it('rejects targets that break params or tags, keeps catalog intact', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { greet: 'Hello {name}' }, es: { greet: '' } };
    const file = scratch('es.csv', 'key,source,target\r\ngreet,Hello {name},Hola {nombre}\r\n');
    const result = importCatalogs(config, catalogs, [file]);
    expect(result.rejected).toEqual({
      es: { greet: expect.stringContaining('the translation lost {name}') },
    });
    expect(catalogs.es!.greet).toBe('');
  });

  it('keeps existing translations unless overwrite', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { greet: 'Hello' }, es: { greet: 'Hola' } };
    const file = scratch('es.csv', 'key,source,target\r\ngreet,Hello,Buenas\r\n');
    const kept = importCatalogs(config, catalogs, [file]);
    expect(kept.skipped).toEqual({ es: ['greet'] });
    expect(catalogs.es!.greet).toBe('Hola');
    const replaced = importCatalogs(config, catalogs, [file], { overwrite: true });
    expect(replaced.imported).toEqual({ es: ['greet'] });
    expect(catalogs.es!.greet).toBe('Buenas');
  });

  it('ignores unknown keys and empty targets, dry-run writes nothing', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { greet: 'Hello' }, es: { greet: '' } };
    const file = scratch(
      'es.csv',
      'key,source,target\r\ngreet,Hello,Hola\r\ngone,Old,Viejo\r\nempty,Hey,\r\n',
    );
    const result = importCatalogs(config, catalogs, [file], { dryRun: true });
    expect(result.imported).toEqual({ es: ['greet'] });
    expect(result.unknown).toEqual({ es: ['gone'] });
    expect(catalogs.es!.greet).toBe('');
  });

  it('rejects a garbage locale from a renamed file', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { greet: 'Hello' } };
    const file = scratch('es (1).csv', 'key,source,target\r\ngreet,Hello,Hola\r\n');
    expect(() => importCatalogs(config, catalogs, [file])).toThrow(/--locale/);
    expect(importCatalogs(config, catalogs, [file], { locale: 'es' }).imported).toEqual({
      es: ['greet'],
    });
  });

  it('refuses to import into the source locale', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { greet: 'Hello' } };
    const file = scratch('en.csv', 'key,source,target\r\ngreet,Hello,Hi\r\n');
    expect(() => importCatalogs(config, catalogs, [file])).toThrow(
      'targets the source locale "en": import fills translations, not the source, so pass --locale if the detection is wrong',
    );
  });
});

describe('parseExchangeFile', () => {
  it('reads XLIFF 1.2 (trans-unit + target-language) and CDATA', () => {
    const file = scratch(
      'legacy.xlf',
      `<?xml version="1.0"?>
<xliff version="1.2">
  <file source-language="en" target-language="pt" original="pt.json" datatype="plaintext">
    <body>
      <trans-unit id="greet">
        <source>Hello</source>
        <target><![CDATA[Olá <em>you</em>]]></target>
      </trans-unit>
    </body>
  </file>
</xliff>`,
    );
    const parsed = parseExchangeFile(file);
    expect(parsed.locale).toBe('pt');
    expect(parsed.entries).toEqual({ greet: 'Olá <em>you</em>' });
  });

  it('csv falls back to the filename for the locale, --locale wins', () => {
    const file = scratch('pt.csv', 'key,source,target\r\ngreet,Hello,Olá\r\n');
    expect(parseExchangeFile(file).locale).toBe('pt');
    expect(parseExchangeFile(file, 'es').locale).toBe('es');
  });

  it('rejects unsupported extensions and CSV without headers', () => {
    const file = scratch('es.txt', 'whatever');
    expect(() => parseExchangeFile(file)).toThrow(/unsupported format/);
    const noHeader = scratch('es.csv', 'greet,Hello,Hola\r\n');
    expect(() => parseExchangeFile(noHeader)).toThrow(/header/);
  });

  it('decodes numeric entities in XLIFF targets', () => {
    const file = scratch(
      'es.xlf',
      `<xliff version="2.0" srcLang="en" trgLang="es"><file id="v"><unit id="a"><segment><source>Hi</source><target>&#72;ola &#x2014; s&#237;</target></segment></unit></file></xliff>`,
    );
    expect(parseExchangeFile(file).entries).toEqual({ a: 'Hola \u2014 sí' });
  });

  it('throws on an XLIFF with no target language and no --locale', () => {
    const file = scratch(
      'catalog.xlf',
      `<xliff version="2.0" srcLang="en"><file id="v"><unit id="a"><segment><source>Hi</source><target>Hola</target></segment></unit></file></xliff>`,
    );
    expect(() => parseExchangeFile(file)).toThrow(/no trgLang\/target-language/);
    expect(parseExchangeFile(file, 'es').entries).toEqual({ a: 'Hola' });
  });

  it('skips units without an id and reads a missing target as untranslated', () => {
    const file = scratch(
      'es.xlf',
      `<xliff version="2.0" srcLang="en" trgLang="es"><file id="v">` +
        `<unit><segment><source>No id</source><target>Ignorado</target></segment></unit>` +
        `<unit id="empty"><segment><source>Pending</source></segment></unit>` +
        `</file></xliff>`,
    );
    expect(parseExchangeFile(file).entries).toEqual({ empty: '' });
  });

  it('decodes named apos and quot entities in ids and targets', () => {
    const file = scratch(
      'es.xlf',
      `<xliff version="2.0" srcLang="en" trgLang="es"><file id="v">` +
        `<unit id="it&apos;s"><segment><source>x</source><target>a &quot;b&quot; &apos;c&apos;</target></segment></unit>` +
        `</file></xliff>`,
    );
    expect(parseExchangeFile(file).entries).toEqual({ "it's": `a "b" 'c'` });
  });

  it('parses quoted CSV fields with embedded commas, quotes and newlines', () => {
    const file = scratch(
      'es.csv',
      'key,source,target\r\n' + 'multi,"Hello, ""world""","Hola,\nmundo ""x"""\r\n',
    );
    expect(parseExchangeFile(file).entries).toEqual({ multi: 'Hola,\nmundo "x"' });
  });

  it('reads CSV rows shorter than the header as empty targets', () => {
    const file = scratch('es.csv', 'key,source,target\r\nlonely\r\n');
    expect(parseExchangeFile(file).entries).toEqual({ lonely: '' });
  });

  it('po: reads the Language header, fuzzy as untranslated and multiline strings', () => {
    const file = scratch(
      'whatever.po',
      [
        'msgid ""',
        'msgstr ""',
        '"Language: pt\\n"',
        '"Content-Type: text/plain; charset=UTF-8\\n"',
        '',
        'msgctxt "greet"',
        'msgid "Hello"',
        'msgstr ""',
        '"Olá "',
        '"mundo"',
        '',
        '#, fuzzy',
        'msgctxt "draft"',
        'msgid "Bye"',
        'msgstr "Tchau"',
        '',
        'msgid "no context"',
        'msgstr "ignored"',
        '',
      ].join('\n'),
    );
    const parsed = parseExchangeFile(file);
    expect(parsed.locale).toBe('pt');
    expect(parsed.entries).toEqual({ greet: 'Olá mundo', draft: '' });
  });

  it('po: falls back to the filename for the locale, --locale wins', () => {
    const file = scratch('pt.po', 'msgctxt "greet"\nmsgid "Hello"\nmsgstr "Olá"\n');
    expect(parseExchangeFile(file).locale).toBe('pt');
    expect(parseExchangeFile(file, 'es').locale).toBe('es');
    expect(parseExchangeFile(file).entries).toEqual({ greet: 'Olá' });
  });

  it('po: a gettext plural block keeps the singular and discards the rest', () => {
    const file = scratch(
      'es.po',
      [
        'msgctxt "count"',
        'msgid "one item"',
        'msgid_plural "%d items"',
        'msgstr[0] "un elemento"',
        'msgstr[1] "%d "',
        '"elementos"',
        '',
      ].join('\n'),
    );
    expect(parseExchangeFile(file).entries).toEqual({ count: 'un elemento' });
  });

  it('po: a value that is not a quoted string drops its entry, never half-writes it', () => {
    const file = scratch('es.po', 'msgctxt "ok"\nmsgid Hello\nmsgstr "Hola"\n');
    expect(parseExchangeFile(file).entries).toEqual({});
  });

  it('po: msgctxt and msgid wrap across lines the way msgstr already did', () => {
    const file = scratch(
      'es.po',
      ['msgctxt "very"', '"LongKey"', 'msgid "a"', '"b"', 'msgstr "x"', ''].join('\n'),
    );
    expect(parseExchangeFile(file).entries).toEqual({ veryLongKey: 'x' });
  });
  it('po: unescapes backslash sequences in values', () => {
    const file = scratch('es.po', 'msgctxt "path"\nmsgid "x"\nmsgstr "a\\tb\\n\\"c\\" \\\\end"\n');
    expect(parseExchangeFile(file).entries).toEqual({ path: 'a\tb\n"c" \\end' });
  });
});

describe('parseExchangeFile: XLIFF as another tool writes it', () => {
  const unit = (attrs: string, target: string): string =>
    `<unit ${attrs}><segment><source>Hello {name}</source><target>${target}</target></segment></unit>`;

  it('reads attributes in single quotes', () => {
    const file = scratch(
      'catalog.xlf',
      `<xliff version='2.0' srcLang='en' trgLang='es'><file id='v'>` +
        unit("id='hello'", "Hola <ph id='name' disp='{name}'/>") +
        `</file></xliff>`,
    );
    const parsed = parseExchangeFile(file);
    expect(parsed.locale).toBe('es');
    expect(parsed.entries).toEqual({ hello: 'Hola {name}' });
  });

  it('takes id for the key, never xml:id', () => {
    const file = scratch(
      'es.xlf',
      `<xliff version="2.0" srcLang="en" trgLang="es"><file id="v">` +
        unit('xml:id="u1" id="hello"', 'Hola') +
        `</file></xliff>`,
    );
    expect(parseExchangeFile(file).entries).toEqual({ hello: 'Hola' });
  });

  it('keeps a code whole when its disp holds a raw >', () => {
    const file = scratch(
      'es.xlf',
      `<xliff version="2.0" srcLang="en" trgLang="es"><file id="v">` +
        unit('id="hello" name="a>b"', 'A<ph id="br" disp="&lt;br/>"/>B') +
        `</file></xliff>`,
    );
    expect(parseExchangeFile(file).entries).toEqual({ hello: 'A<br/>B' });
  });

  it('pairs a 1.2 <g> only with a body: a self-closing one and <g-x> stay as written', () => {
    const unit = (id: string, target: string) =>
      `<trans-unit id="${id}"><source>x</source><target>${target}</target></trans-unit>`;
    const file = scratch(
      'es.xlf',
      `<xliff version="1.2"><file source-language="en" target-language="es"><body>` +
        unit('a', '<g id="em">A <g id="x"/> B</g>') +
        unit('b', 'A <g-x>B</g>') +
        `</body></file></xliff>`,
    );
    expect(parseExchangeFile(file).entries).toEqual({
      a: '<em>A <g id="x"/> B</em>',
      b: 'A <g-x>B</g>',
    });
  });

  it('reads the language of a 1.2 file in single quotes', () => {
    const file = scratch(
      'catalog.xlf',
      `<xliff version='1.2'><file source-language='en' target-language='pt'><body>` +
        `<trans-unit id='greet'><source>Hello</source><target>Olá</target></trans-unit>` +
        `</body></file></xliff>`,
    );
    const parsed = parseExchangeFile(file);
    expect(parsed.locale).toBe('pt');
    expect(parsed.entries).toEqual({ greet: 'Olá' });
  });
});

describe('parseExchangeFile: an entity that is no character', () => {
  it('keeps a number past the last code point as written, and the file still imports', () => {
    const file = scratch(
      'es.xlf',
      `<xliff version="2.0" srcLang="en" trgLang="es"><file id="v">` +
        `<unit id="a"><segment><source>Hi</source><target>Hola &#99999999; &#xFFFFFFFF; &#72;</target></segment></unit>` +
        `</file></xliff>`,
    );
    expect(parseExchangeFile(file).entries).toEqual({ a: 'Hola &#99999999; &#xFFFFFFFF; H' });
  });
});

describe('exportCatalogs: an ICU message in the xliff', () => {
  const ICU = '{count, plural, one {# item} other {# items}}';

  it('sends a plural whole, so every form is text a translator can edit', () => {
    const catalogs: Catalogs = { en: { items: `${ICU} in {dir}` }, es: {} };
    const es = readFileSync(exportCatalogs(cfg(), catalogs).files[0]!.path, 'utf8');
    expect(es).toContain(`<source>${ICU} in <ph id="dir" disp="{dir}"/></source>`);
  });

  it('protects a format argument and a quoted brace, which are not text to translate', () => {
    const message =
      "{n, number} of {total, number, percent} '{'kept'}' {gender, select, other {x}}";
    const catalogs: Catalogs = { en: { m: message }, es: {} };
    const es = readFileSync(exportCatalogs(cfg(), catalogs).files[0]!.path, 'utf8');
    expect(es).toContain(
      `<source><ph id="n" disp="{n, number}"/> of <ph id="total" disp="{total, number, percent}"/>` +
        ` '{'kept'}' {gender, select, other {x}}</source>`,
    );
  });

  it('comes back translated, form by form', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { items: `${ICU} in {dir}` }, es: {} };
    const path = exportCatalogs(config, catalogs).files[0]!.path;
    const target =
      '{count, plural, one {# elemento} other {# elementos}} en <ph id="dir" disp="{dir}"/>';
    writeFileSync(
      path,
      readFileSync(path, 'utf8').replace('<target></target>', `<target>${target}</target>`),
    );
    expect(importCatalogs(config, catalogs, [path]).imported.es).toEqual(['items']);
    expect(catalogs.es!.items).toBe(
      '{count, plural, one {# elemento} other {# elementos}} en {dir}',
    );
  });
});

describe('parseExchangeFile: a CSV saved by a spreadsheet', () => {
  it('reads the separator from the header: a semicolon where the comma is the decimal mark', () => {
    const file = scratch('es.csv', 'key;source;target\r\ngreet;Hello, you;"Hola; tú"\r\n');
    const parsed = parseExchangeFile(file);
    expect(parsed.entries).toEqual({ greet: 'Hola; tú' });
    expect(parsed.sources).toEqual({ greet: 'Hello, you' });
  });

  it('reads a tab the same way', () => {
    const file = scratch('es.csv', 'key\tsource\ttarget\r\ngreet\tHello, you\tHola, tú\r\n');
    expect(parseExchangeFile(file).entries).toEqual({ greet: 'Hola, tú' });
  });

  it('never counts a separator inside a quoted header cell', () => {
    const file = scratch('es.csv', 'key;"source, note";target\r\ngreet;Hello;Hola, tú\r\n');
    expect(parseExchangeFile(file).entries).toEqual({ greet: 'Hola, tú' });
  });
});

// what a translation tool hands back is not the file we wrote: the standard lets it split a unit
describe('XLIFF as a translation tool returns it', () => {
  const EN = { save: 'Save', two: 'First. Second.', bold: 'Read <b>this</b> now' };
  const v2 = (unit: string) =>
    `<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="es"><file id="f">${unit}</file></xliff>`;
  const v1 = (unit: string) =>
    `<xliff version="1.2"><file source-language="en" target-language="es"><body>${unit}</body></file></xliff>`;
  function read(xml: string) {
    const catalogs: Catalogs = { en: { ...EN }, es: {} };
    const result = importCatalogs(cfg(), catalogs, [scratch('es.xlf', xml)]);
    return { es: { ...catalogs.es }, result };
  }
  const segment = (source: string, target: string, more = '') =>
    `<segment${more}><source>${source}</source>${target}</segment>`;

  it('joins the segments a tool split a unit into, with what sits between them', () => {
    const between = '<ignorable><source> </source></ignorable>';
    const unit = `<unit id="two">${segment('First.', '<target>Primera.</target>')}${between}${segment('Second.', '<target>Segunda.</target>')}</unit>`;
    const { es, result } = read(v2(unit));
    expect(es).toEqual({ two: 'Primera. Segunda.' });
    expect(result.sources.es!.two).toBe('First. Second.');
  });

  it('puts the segments in the order the target asks for', () => {
    const unit = `<unit id="two">${segment('First. ', '<target order="2">Primera.</target>')}${segment('Second.', '<target order="1">Segunda. </target>')}</unit>`;
    expect(read(v2(unit)).es).toEqual({ two: 'Segunda. Primera.' });
  });

  it('leaves out a unit with a segment nobody translated, and names it', () => {
    const unit = `<unit id="two">${segment('First. ', '<target>Primera. </target>')}${segment('Second.', '<target/>')}</unit>`;
    const { es, result } = read(v2(unit));
    expect(es).toEqual({});
    expect(result.unfinished.es).toEqual(['two']);
  });

  it('never takes a suggestion of a translation memory for the translation', () => {
    const matches =
      '<mtc:matches xmlns:mtc="urn:oasis:names:tc:xliff:matches:2.0"><mtc:match ref="#1"><source>Save as</source><target>Guardar como</target></mtc:match></mtc:matches>';
    const good = `<unit id="save">${matches}${segment('Save', '<target>Guardar</target>')}</unit>`;
    expect(read(v2(good)).es).toEqual({ save: 'Guardar' });
    const empty = `<unit id="save">${matches}${segment('Save', '')}</unit>`;
    expect(read(v2(empty)).es).toEqual({});
    const old =
      '<trans-unit id="save"><source>Save</source><target/><alt-trans match-quality="80%"><source>Save as</source><target>Guardar como</target></alt-trans></trans-unit>';
    expect(read(v1(old)).es).toEqual({});
  });

  it('reads a marked segment as its text', () => {
    const mrk = (id: number, text: string) => `<mrk mid="${id}" mtype="seg">${text}</mrk>`;
    const unit = `<trans-unit id="two"><source>First. Second.</source><seg-source>${mrk(1, 'First.')} ${mrk(2, 'Second.')}</seg-source><target>${mrk(1, 'Primera.')} ${mrk(2, 'Segunda.')}</target></trans-unit>`;
    expect(read(v1(unit)).es).toEqual({ two: 'Primera. Segunda.' });
    const term = `<unit id="save">${segment('Save', '<target><mrk id="m1" type="term">Guardar</mrk></target>')}</unit>`;
    expect(read(v2(term)).es).toEqual({ save: 'Guardar' });
    const spans = `<unit id="save">${segment('Save', '<target><sm id="m1" type="term"/>Guardar<em startRef="m1"/></target>')}</unit>`;
    expect(read(v2(spans)).es).toEqual({ save: 'Guardar' });
  });

  it('leaves out the copy of the source a tool says is not translated yet', () => {
    const unit = (state: string, target: string) =>
      `<trans-unit id="save"><source>Save</source><target${state}>${target}</target></trans-unit>`;
    for (const state of ['new', 'needs-translation']) {
      const { es, result } = read(v1(unit(` state="${state}"`, 'Save')));
      expect(es).toEqual({});
      expect(result.unfinished.es).toEqual(['save']);
    }
    // the same word in both languages is a translation when nothing says otherwise
    expect(read(v1(unit('', 'Save'))).es).toEqual({ save: 'Save' });
    expect(read(v1(unit(' state="translated"', 'Save'))).es).toEqual({ save: 'Save' });
    expect(read(v1(unit(' state="needs-translation"', 'Guardar'))).es).toEqual({ save: 'Guardar' });
  });

  // the matrix caught it: "Total" is a word of both languages, and nobody edits a state by hand
  it('takes the same words in both languages from a file we exported', () => {
    const config = cfg();
    const catalogs: Catalogs = { en: { sum: 'Total: {n:currency/EUR}' }, es: {} };
    const { path } = exportCatalogs(config, catalogs).files[0]!;
    const xlf = readFileSync(path, 'utf8');
    expect(xlf).toContain('state="initial"');
    const source = /<source>([\s\S]*?)<\/source>/.exec(xlf)![1]!;
    writeFileSync(path, xlf.replace('<target></target>', `<target>${source}</target>`));
    expect(importCatalogs(config, catalogs, [path]).unfinished).toEqual({});
    expect(catalogs.es).toEqual({ sum: 'Total: {n:currency/EUR}' });
  });

  it('reads a tag written as two codes, the way a tool splits one', () => {
    const split = 'Lee <sc id="1" disp="&lt;b&gt;"/>esto<ec startRef="1" disp="&lt;/b&gt;"/> ya';
    expect(
      read(v2(`<unit id="bold">${segment('x', `<target>${split}</target>`)}</unit>`)).es,
    ).toEqual({ bold: 'Lee <b>esto</b> ya' });
    const named = 'Lee <sc id="b"/>esto<ec startRef="b"/> ya';
    expect(
      read(v2(`<unit id="bold">${segment('x', `<target>${named}</target>`)}</unit>`)).es,
    ).toEqual({ bold: 'Lee <b>esto</b> ya' });
    const old = [
      'Lee <bx id="b"/>esto<ex id="b"/> ya',
      'Lee <bpt id="1">&lt;b&gt;</bpt>esto<ept id="1">&lt;/b&gt;</ept> ya',
    ];
    for (const target of old) {
      const unit = `<trans-unit id="bold"><source>x</source><target>${target}</target></trans-unit>`;
      expect(read(v1(unit)).es).toEqual({ bold: 'Lee <b>esto</b> ya' });
    }
  });

  it('asks the tool not to split what it exports', () => {
    const result = exportCatalogs(cfg(), { en: EN, es: {} });
    expect(readFileSync(result.files[0]!.path, 'utf8')).toMatch(/<file [^>]*canResegment="no"/);
  });
});

describe('the file for Excel', () => {
  const DASH = '-Ab3dE4f';
  const exported = (source: Record<string, string>, target: Record<string, string> = {}) => {
    const result = exportCatalogs(cfg(), { en: source, es: target }, { format: 'excel' });
    const { path } = result.files[0]!;
    return { path, text: readFileSync(path).toString('utf16le') };
  };

  it('is a .csv in UTF-16 with its mark and tabs, which no list separator changes', () => {
    const { path, text } = exported({ save: 'Save, now' }, { save: 'Guardar ñ' });
    expect(basename(path)).toBe('es.csv');
    expect([...readFileSync(path).subarray(0, 2)]).toEqual([0xff, 0xfe]);
    expect(text).toBe(
      '\uFEFFkey\tsource\ttarget\tlocation\r\n"=""save"""\tSave, now\tGuardar ñ\t\r\n',
    );
  });

  // read in a real Excel: raw, the key came back as #NAME?, 1/2 as 1-Feb and 007 as 7
  it('writes as text what Excel would read as a formula, a number or a date, and only that', () => {
    const cell = (text: string) => exported({ k: text }).text.split('\r\n')[1]!.split('\t')[1];
    for (const text of [
      '- one item',
      '=1+1',
      '+34',
      '(5)',
      '1/2',
      'May 5',
      '007',
      '1e3',
      'True',
      'Falso',
    ]) {
      expect(cell(text), text).toBe(`"=""${text}"""`);
    }
    for (const text of ['Save', 'Hello {name}', 'Boarding closes 30 minutes before departure.']) {
      expect(cell(text), text).toBe(text);
    }
  });

  // in a real Excel a text of 309 characters came back as #NAME?, and joined pieces came back whole
  it('joins a long text from pieces a formula can hold', () => {
    const long = `- ${'one "word" after 😀 another '.repeat(20)}`;
    const { path, text } = exported({ [`k.${'a'.repeat(300)}`]: long }, {});
    const cells = text.split('\r\n')[1]!.split('\t').slice(0, 2);
    for (const cell of cells) {
      const formula = cell.slice(1, -1).replaceAll('""', '"');
      expect(formula).toMatch(/^="/);
      for (const [, piece] of formula.matchAll(/"((?:[^"]|"")*)"/g)) {
        expect(piece!.length).toBeLessThanOrEqual(255);
      }
    }
    expect(Object.values(parseExchangeFile(path).sources)).toEqual([long]);
  });

  it('comes back the same when nobody opened it', () => {
    const texts = ['- a\n- b', 'say "hi"', '="x"', 'tab\there', '1/2', 'a, b; c', '日本 café'];
    const source = Object.fromEntries(texts.map((text, i) => [i ? `k${i}` : DASH, text]));
    const { path } = exported(source, source);
    expect(parseExchangeFile(path)).toEqual({ locale: 'es', entries: source, sources: source });
  });

  it('comes back as Excel saves it, with the plain text in every cell', () => {
    const file = scratch('es.csv', '');
    const saved = `key\tsource\ttarget\tlocation\r\n${DASH}\t1/2\t"Di ""ya"""\tsrc/a.ts\r\n`;
    writeFileSync(file, Buffer.from(`\uFEFF${saved}`, 'utf16le'));
    const { entries, sources } = parseExchangeFile(file);
    expect({ entries, sources }).toEqual({
      entries: { [DASH]: 'Di "ya"' },
      sources: { [DASH]: '1/2' },
    });
  });

  it('leaves alone a text of another CSV that is written like a formula', () => {
    const file = scratch('es.csv', 'key,source,target\r\ncode,"=""x""","=""y"""\r\n');
    expect(parseExchangeFile(file).entries).toEqual({ code: '="y"' });
  });
});

describe('a file saved by a spreadsheet', () => {
  const EN = { save: 'Save', menu: 'Menu' };
  const read = (bytes: Buffer, name = 'es.csv') => {
    const file = join(mkdtempSync(join(tmpdir(), 'verbaly-')), name);
    writeFileSync(file, bytes);
    const catalogs: Catalogs = { en: { ...EN }, es: {} };
    importCatalogs(cfg(), catalogs, [file]);
    return { ...catalogs.es };
  };
  const CSV = 'key,source,target\r\nsave,Save,Guardar café\r\nmenu,Menu,Menú\r\n';

  it('stops on a file that is not UTF-8, and says how to save it', () => {
    expect(() => read(Buffer.from(CSV, 'latin1'))).toThrow(/es\.csv is not UTF-8[\s\S]*CSV UTF-8/);
    expect(() => read(Buffer.from('msgid ""\nmsgstr "é"\n', 'latin1'), 'es.po')).toThrow(/UTF-8/);
  });

  it('reads UTF-8 with its mark, and the UTF-16 of "Unicode text"', () => {
    const both = { save: 'Guardar café', menu: 'Menú' };
    expect(read(Buffer.from(`\uFEFF${CSV}`, 'utf8'))).toEqual(both);
    expect(read(Buffer.from(`\uFEFF${CSV.replaceAll(',', '\t')}`, 'utf16le'))).toEqual(both);
  });

  it('exports a CSV a spreadsheet opens as UTF-8', () => {
    const result = exportCatalogs(cfg(), { en: EN, es: { menu: 'Menú' } }, { format: 'csv' });
    const written = readFileSync(result.files[0]!.path);
    expect([...written.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(read(written)).toEqual({ menu: 'Menú' });
  });
});
