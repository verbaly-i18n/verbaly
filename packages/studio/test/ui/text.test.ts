import { describe, expect, it } from 'vitest';
import {
  bitsOf,
  changeBits,
  diff,
  lostIn,
  withSlot,
  quotedIn,
  type Bit,
  type Part,
} from '../../src/ui/logic/text';

const said = (message: string, quoted?: string[]) =>
  bitsOf(message, quoted)
    .map(({ t, v }) => (t === 'text' ? v : `[${t} ${v}]`))
    .join('');

// what each bit shows, with the look of the tags around it
const toned = (bits: Bit[]) =>
  bits
    .map((bit) => {
      if (bit.t === 'text') return bit.v;
      return bit.t === 'rich' ? `[${bit.tones!.join('+')} ${bit.v}]` : `[${bit.t} ${bit.v}]`;
    })
    .join('');

// ST-16: every tag was underlined, so a bold text read like a link
describe('a tag, as the visitor sees it', () => {
  it('is bold, code or a link, and any other tag Verbaly renders is underlined as before', () => {
    const message =
      '<strong>Pets</strong> ride on <code>deck 5</code>: read <a>the rules</a>, <guide>this</guide> and <em>so</em>';
    expect(toned(bitsOf(message))).toBe(
      '[bold Pets] ride on [code deck 5]: read [link the rules], [link this] and [plain so]',
    );
    expect(toned(bitsOf('<b><a>both</a></b> <kbd>Esc</kbd>'))).toBe('[bold+link both] [code Esc]');
  });
});

const changed = (before: string, now: string, locale = 'es') =>
  changeBits(before, now, locale).map(({ t, bits }) => `${t}:${toned(bits)}`);

// ST-24: Changes showed <a>…</a> and {time} as text, beside a source drawn as the visitor sees it
describe('a change, read as the list reads it', () => {
  it('is only itself when the text is new, with its slots, its tags and its forms', () => {
    const now = 'Aceita as <a>condições</a> às {time} de {n | one: # dia | other: # dias}';
    expect(changed('', now, 'pt')).toEqual([
      'same:Aceita as [link condições] às [slot time] de [slot n] dia[or /]dias',
    ]);
    expect(changed('Hola {name}', '')).toEqual(['gone:Hola [slot name]']);
  });

  it('is one line, with what left beside what came', () => {
    expect(changed('Read <b>the rules</b>', 'Read <b>our rules</b>', 'en')).toEqual([
      'same:Read ',
      'gone:[bold the]',
      'new:[bold our]',
      'same:[bold  rules]',
    ]);
  });

  // Proved able to fail by one set of open tags for both: a word that lost its bold was still bold
  it('names a tag that came or left, and draws the words as they are now', () => {
    expect(changed('la <b>zona</b> de', 'la zona de')).toEqual([
      'same:la ',
      'gone:[slot <b>]',
      'same:zona',
      'same: de',
    ]);
    expect(changed('la zona de', 'la <b>zona</b> de')).toEqual([
      'same:la ',
      'new:[slot <b>]',
      'same:[bold zona]',
      'same: de',
    ]);
  });

  // word by word it was {days, plural, one {# day}…, the code nobody has to read here
  it('changes a plural whole, and never shows the code it is written in', () => {
    const [one, two] = ['día', 'dia'].map((day) => `{n, plural, one {# ${day}} other {# ${day}s}}`);
    expect(changed(one!, two!)).toEqual([
      'gone:[slot n] día[or /]días',
      'new:[slot n] dia[or /]dias',
    ]);
  });

  it('underlines the evidence of a doubt in a text that is new', () => {
    const [part] = changeBits('', 'Compare 24 ferries', 'en', ['24']);
    expect(toned(part!.bits)).toBe('Compare [hit 24] ferries');
  });
});

// ST-20: "Insert name" wrote おかえりなさい {name}, with a space Japanese does not have
describe('a slot put in where the cursor is', () => {
  it('takes a space before it only in a language that puts spaces between words', () => {
    expect(withSlot('おかえりなさい', 7, 7, 'name', 'ja')).toEqual({
      text: 'おかえりなさい{name}',
      at: 13,
    });
    expect(withSlot('欢迎回来', 4, 4, 'name', 'zh-Hans')).toEqual({
      text: '欢迎回来{name}',
      at: 10,
    });
    expect(withSlot('Hola', 4, 4, 'name', 'es')).toEqual({ text: 'Hola {name}', at: 11 });
    expect(withSlot('Hola ', 5, 5, 'name', 'es')).toEqual({ text: 'Hola {name}', at: 11 });
    expect(withSlot('', 0, 0, 'n', 'es')).toEqual({ text: '{n}', at: 3 });
  });

  it('takes the place of what is selected', () => {
    expect(withSlot('Hola Ana, qué tal', 5, 8, 'name', 'es')).toEqual({
      text: 'Hola {name}, qué tal',
      at: 11,
    });
  });
});

describe('a message as a person reads it', () => {
  it('shows a value as the slot it is, with its name and not its format', () => {
    expect(said('Hi {name}, you owe {total:currency/EUR}')).toBe(
      'Hi [slot name], you owe [slot total]',
    );
  });

  it('shows a plural as its count and the forms it takes, in either syntax', () => {
    const forms = '[slot n] file[or /]files';
    expect(said('{n | one: # file | other: # files}')).toBe(forms);
    expect(said('{n, plural, one {# file} other {# files}}')).toBe(forms);
  });

  it('keeps the # of a form that does not start with it, and of every form beside it', () => {
    expect(said('{n | one: a file | other: # files}')).toBe('[slot n] a file[or /]# files');
  });

  it('marks what goes inside a tag and never shows the tag', () => {
    expect(said('Read <b>the rules</b> first')).toBe('Read [rich the rules] first');
    expect(said('One<br>two<br/>three')).toBe('Onetwothree');
    expect(said('<b>Hi {name}</b> bye')).toBe('[rich Hi ][slot name] bye');
  });

  it('underlines the evidence a reason names, each side its own', () => {
    const { source, here } = quotedIn('The source says "42", this one says "24".');
    expect([source, here]).toEqual([['42'], ['24']]);
    expect(said('Compare 24 ferries', here)).toBe('Compare [hit 24] ferries');
    expect(said('Compare 42 ferries in 24 hours', source)).toBe(
      'Compare [hit 42] ferries in 24 hours',
    );
    expect(quotedIn('This one says "7" and the source does not.')).toEqual({
      source: [],
      here: ['7'],
    });
    // another language that says it differently is not a word of the source
    expect(quotedIn('Fr has the same source text and says "Salut".').source).toEqual([]);
  });

  // Proved able to fail with indexOf: the 4 of a reason was found inside 24
  it('finds a number whole', () => {
    expect(said('24 horas, 4 días', ['4'])).toBe('24 horas, [hit 4] días');
  });

  it('shows a message nobody can parse as it was written', () => {
    expect(said('{n, plural, one {# file')).toContain('{n, plural, one {# file');
  });
});

describe('what a translation dropped', () => {
  it('names the values and the tags, once each', () => {
    expect(lostIn('Hi {name}, <b>read</b> <b>this</b>', 'Hola, lee esto')).toEqual(['name', '<b>']);
    expect(lostIn('<b>a</b> <b>b</b>', '<b>a</b> b')).toEqual(['<b>']);
    expect(lostIn('Hi {name}', 'Hola {name}')).toEqual([]);
  });
});

const show = (parts: Part[]) =>
  parts.map(({ t, v }) => (t === 'same' ? v : t === 'gone' ? `-${v}-` : `+${v}+`)).join('');

describe('what changed, word by word', () => {
  it('points at the one word that is different', () => {
    expect(show(diff('closes 30 minutes before', 'closes 60 minutes before', 'en'))).toBe(
      'closes -30-+60+ minutes before',
    );
  });

  // Proved able to fail by leaving each space on its own: five chips in a row for one sentence.
  it('marks a stretch of words as one, and never the space around it', () => {
    expect(show(diff('No se cobró.', 'No se cobró. Prueba otra vez.', 'es'))).toBe(
      'No se cobró. +Prueba otra vez.+',
    );
    expect(show(diff('El gato negro duerme', 'La gata blanca duerme', 'es'))).toBe(
      '-El gato negro-+La gata blanca+ duerme',
    );
    expect(show(diff('a b c', 'a c', 'en'))).toBe('a -b- c');
  });

  it('keeps a value whole instead of cutting it at its braces', () => {
    expect(show(diff('Hola {name}', 'Hola {user}', 'es'))).toBe('Hola -{name}-+{user}+');
  });

  it('finds the word in a language that writes without spaces', () => {
    expect(show(diff('猫が好きです', '犬が好きです', 'ja'))).toBe('-猫-+犬+が好きです');
  });

  it('shows a text that is new or gone as one mark', () => {
    expect(show(diff('', 'Hola a todos', 'es'))).toBe('+Hola a todos+');
    expect(show(diff('Hola', '', 'es'))).toBe('-Hola-');
  });

  it('does not compare two walls of text word by word', () => {
    const long = (word: string) => `${word} `.repeat(2000);
    const started = performance.now();
    expect(diff(long('uno'), long('dos'), 'es')).toHaveLength(2);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('takes a tag no language has without failing', () => {
    expect(show(diff('a b', 'a c', 'not a tag'))).toBe('a -b-+c+');
  });
});
