import { describe, expect, it } from 'vitest';
import { createVerbaly, parseIcu } from 'verbaly';
import { emptyPlural, pluralOf, readForm, slipOf, writePlural } from '../../src/ui/logic/plural';

const ICU = '{count, plural, one {# passageiro} other {# passageiros}}';
const NATIVE = '{count | one: # passageiro | other: # passageiros}';

const lines = (message: string, locale: string) =>
  pluralOf(message, locale)?.forms.map(({ key, label, text }) => [key, label, text]);

function typed(message: string, locale: string, words: Record<string, string>) {
  const plural = pluralOf(message, locale)!;
  const forms = plural.forms.map((form) => ({ ...form, text: words[form.key] ?? form.text }));
  const next = { ...plural, forms };
  return { next, said: writePlural(message, next) };
}

describe('a plural, one line for each form', () => {
  it('names a form by the numbers the language says with it, in both syntaxes', () => {
    for (const message of [ICU, NATIVE]) {
      expect(lines(message, 'pt')).toEqual([
        ['one', '0, 1', '# passageiro'],
        ['other', '2, 3, 4…', '# passageiros'],
      ]);
    }
    expect(lines(ICU, 'es')![0]).toEqual(['one', '1', '# passageiro']);
  });

  it('asks for the forms a language has and the message does not', () => {
    expect(lines('{n, plural, one {# pasażer} other {# pasażera}}', 'pl')).toEqual([
      ['one', '1', '# pasażer'],
      ['few', '2, 3, 4…', ''],
      ['many', '0, 5, 6…', ''],
      // only a fraction reads it in Polish
      ['other', '1,5', '# pasażera'],
    ]);
    expect(lines(ICU, 'ar')).toHaveLength(6);
    expect(lines(ICU, 'ja')!.map(([key]) => key)).toEqual(['one', 'other']);
  });

  it('keeps an exact case first, and takes its number away from the form that had it', () => {
    expect(lines('{n, plural, =0 {Vazio} one {# item} other {# itens}}', 'pt')).toEqual([
      ['=0', '0', 'Vazio'],
      ['one', '1', '# item'],
      ['other', '2, 3, 4…', '# itens'],
    ]);
  });

  it('opens as code what is not one plural', () => {
    const code = [
      'Hello',
      'Hi {name}',
      '{role, select, admin {A} other {B}}',
      '{role | admin: A | other: B}',
      '{n, selectordinal, one {#st} other {#th}}',
      '{n, plural, offset:1 one {#} other {#}}',
      '{a, plural, one {#} other {#}} {b, plural, one {#} other {#}}',
      '{a, plural, one {{b, plural, one {x} other {y}}} other {#}}',
      "{n, plural, one {'{'#} other {#}}",
      '{{n}} {n | one: a | other: b}',
      '{n, plural, one {# day}}',
      '{n, plural, one {# day',
    ];
    for (const message of code) expect(pluralOf(message, 'en'), message).toBeUndefined();
    expect(pluralOf(ICU, 'not a locale')).toBeUndefined();
  });
});

describe('the words around the block', () => {
  const text = 'Your refund arrives in {days, plural, one {# day} other {# days}}, {name}.';

  it('are lines of their own, and keep the space nobody sees in a field', () => {
    const plural = pluralOf(text, 'en')!;
    expect([plural.before, plural.after]).toEqual(['Your refund arrives in', ', {name}.']);
    const next = { ...plural, before: 'It arrives in' };
    expect(writePlural(text, next)).toBe(
      'It arrives in {days, plural, one {# day} other {# days}}, {name}.',
    );
    expect(readForm(next, next.forms[1]!, 'en')).toBe('It arrives in 2 days, {name}.');
  });

  it('lend their shape to a translation nobody has written, and none of their words', () => {
    const empty = emptyPlural(pluralOf(text, 'es')!);
    expect(writePlural(text, empty)).toBe('');
    const [one, other] = empty.forms;
    const next = {
      ...empty,
      before: 'Llega en',
      after: ', {name}.',
      forms: [
        { ...one!, text: '# día' },
        { ...other!, text: '# días' },
      ],
    };
    expect(writePlural(text, next)).toBe(
      'Llega en {days, plural, one {# día} other {# días}}, {name}.',
    );
  });
});

describe('writing it back', () => {
  // Proved able to fail by always writing the block again: opening a text to look changed the file
  it('leaves a message nobody changed as it was, byte by byte', () => {
    const odd = '{count,plural,one{# a}\n  other{# b}} left';
    for (const message of [ICU, NATIVE, odd]) expect(typed(message, 'es', {}).said).toBe(message);
  });

  it('changes the words and nothing around them', () => {
    expect(typed(ICU, 'pt', { other: '# viajantes' }).said).toBe(
      '{count, plural, one {# passageiro} other {# viajantes}}',
    );
    expect(typed(NATIVE, 'pt', { other: '# viajantes' }).said).toBe(
      '{count | one: # passageiro | other: # viajantes}',
    );
    const around = 'Hi {name}, {n:number/EUR | one: <b>#</b> day | other: # days} left.';
    expect(typed(around, 'en', { one: '<b>#</b> night' }).said).toBe(
      'Hi {name}, {n:number/EUR | one: <b>#</b> night | other: # days} left.',
    );
  });

  it('adds a form where the language wants it, and drops one left empty', () => {
    const pl = '{n, plural, one {# pasażer} other {# pasażera}}';
    expect(typed(pl, 'pl', { few: '# pasażerowie' }).said).toBe(
      '{n, plural, one {# pasażer} few {# pasażerowie} other {# pasażera}}',
    );
    expect(typed(ICU, 'pt', { one: ' ' }).said).toBe('{count, plural, other {# passageiros}}');
    expect(typed(ICU, 'pt', { one: '', other: '' }).said).toBe('');
  });

  it('knows when what was typed does not fit in its line', () => {
    for (const [message, bad] of [
      [ICU, 'a } b'],
      [ICU, 'a { b'],
      [NATIVE, 'a | b'],
      [NATIVE, 'a } b'],
    ] as const) {
      const { next, said } = typed(message, 'pt', { other: bad });
      expect(slipOf(said, next, 'pt'), `${message} ${bad}`).toBe('brace');
    }
    const { next, said } = typed(ICU, 'pt', { other: "# d'{name}" });
    expect(slipOf(said, next, 'pt')).toBe('brace');
    const good = typed(ICU, 'pt', { other: 'l’avion de {name}, #' });
    expect(slipOf(good.said, good.next, 'pt')).toBeUndefined();
  });

  // it blamed a brace nobody had typed, from the first letter of a plural still to be written
  it('says that the last line is empty when that is all that is wrong', () => {
    for (const message of [ICU, NATIVE]) {
      const first = typed(message, 'es', { one: '# cosa', other: '' });
      expect(slipOf(first.said, first.next, 'es'), message).toBe('last');
      const none = typed(message, 'es', { one: '', other: '' });
      expect(slipOf(none.said, none.next, 'es')).toBeUndefined();
      const only = typed(message, 'es', { one: '' });
      expect(slipOf(only.said, only.next, 'es')).toBeUndefined();
    }
  });

  // the runtime is the judge: what the lines say is what a page renders with that number
  it('renders what the editor said a visitor reads, in every language with rules of its own', () => {
    for (const locale of ['en', 'es', 'pt', 'fr', 'pl', 'ru', 'ar', 'cs', 'lt', 'cy', 'ja']) {
      for (const message of ['Got {n, plural, other {#}} left', 'Got {n | other: #} left']) {
        const words = {
          zero: 'z #',
          one: 'o #',
          two: 't #',
          few: 'f #',
          many: 'm #',
          other: '# x',
        };
        const { next, said } = typed(message, locale, words);
        const { t } = createVerbaly({ locale, messages: { [locale]: { m: said } }, icu: parseIcu });
        for (const form of next.forms) {
          expect(t('m', { n: form.sample }), `${locale} ${said}`).toBe(
            readForm(next, form, locale),
          );
        }
      }
    }
  });
});
