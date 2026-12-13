import { describe, expect, it } from 'vitest';
import { bitsOf, diff, lostIn, quotedIn, type Part } from '../../src/ui/logic/text';

const said = (message: string, quoted?: string[]) =>
  bitsOf(message, quoted)
    .map(({ t, v }) => (t === 'text' ? v : `[${t} ${v}]`))
    .join('');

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

  it('underlines the evidence a reason names', () => {
    const reason = 'the source says "42", this one says "24"';
    expect(said('Compare 24 ferries', quotedIn(reason))).toBe('Compare [hit 24] ferries');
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
    const { old, fresh } = diff('closes 30 minutes before', 'closes 60 minutes before', 'en');
    expect(show(old)).toBe('closes -30- minutes before');
    expect(show(fresh)).toBe('closes +60+ minutes before');
  });

  // Proved able to fail by leaving each space on its own: five chips in a row for one sentence.
  it('marks a stretch of new words as one', () => {
    const { old, fresh } = diff('No se cobró.', 'No se cobró. Prueba otra vez.', 'es');
    expect(show(old)).toBe('No se cobró.');
    expect(show(fresh)).toBe('No se cobró. +Prueba otra vez.+');
  });

  it('keeps a value whole instead of cutting it at its braces', () => {
    const { fresh } = diff('Hola {name}', 'Hola {user}', 'es');
    expect(show(fresh)).toBe('Hola +{user}+');
  });

  it('finds the word in a language that writes without spaces', () => {
    const { old, fresh } = diff('猫が好きです', '犬が好きです', 'ja');
    expect(show(old)).toBe('-猫-が好きです');
    expect(show(fresh)).toBe('+犬+が好きです');
  });

  it('shows a text that is new or gone as one mark', () => {
    expect(diff('', 'Hola a todos', 'es')).toEqual({
      old: [],
      fresh: [{ t: 'new', v: 'Hola a todos' }],
    });
    expect(show(diff('Hola', '', 'es').old)).toBe('-Hola-');
  });

  it('does not compare two walls of text word by word', () => {
    const long = (word: string) => `${word} `.repeat(2000);
    const started = performance.now();
    expect(diff(long('uno'), long('dos'), 'es').fresh).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('takes a tag no language has without failing', () => {
    expect(show(diff('a b', 'a c', 'not a tag').fresh)).toBe('a +c+');
  });
});
