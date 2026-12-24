import { describe, expect, it } from 'vitest';
import type { Change } from '../../src/git/changes';
import {
  byLanguage,
  commitOf,
  groupsOf,
  textsOf,
  whyOfText,
  type Text,
} from '../../src/ui/logic/changes';
import { toPanel, type RawState } from '../../src/ui/logic/model';

const en = { a: 'Boards in 30 minutes', b: 'Pick your seat', c: 'Hi {name}', d: 'Pay', e: 'Help' };
const es = { a: 'Embarca en 60 minutos', b: 'Elige asiento', c: 'Hola', d: 'Pagar', e: 'Ayuda' };
const fr = { a: 'Dans 30 minutes', b: 'Choisissez', c: 'Salut {name}', d: 'Payer', e: 'Aide' };

const DIGITS = [{ signal: 'digits', text: 'the source says "30", this one says "60"' }];
const raw = (over: Partial<RawState> = {}): RawState => ({
  root: '/app',
  dir: '/app/locales',
  sourceLocale: 'en',
  locales: ['en', 'es', 'fr'],
  scanning: true,
  catalogs: { en, es, fr },
  origins: {},
  drafts: {},
  triage: { es: { a: DIGITS } },
  check: { broken: [] },
  problems: [],
  ...over,
});
const change = (locale: string, key: string, before: string, now: string): Change => ({
  locale,
  key,
  before,
  now,
});
const CHANGES = [
  change('en', 'b', '', en.b),
  change('es', 'd', 'Abonar', es.d),
  change('es', 'b', '', es.b),
  change('es', 'a', 'Embarca en 30 minutos', es.a),
  change('fr', 'b', '', fr.b),
  change('fr', 'gone', 'Vieux', ''),
];

const shown = (over: Partial<RawState> = {}) => groupsOf(textsOf(toPanel(raw(over)), CHANGES));
const ids = (over: Partial<RawState> = {}) =>
  shown(over).map(({ id, texts }) => `${id}: ${texts.map(({ key }) => key).join(' ')}`);

describe('what changed, a text at a time', () => {
  // 33 rows in five languages were 19 texts, and the same one was read five times
  it('has each text once with its languages, in the order of the app', () => {
    const texts = textsOf(toPanel(raw()), CHANGES);
    expect(texts.map(({ key }) => key)).toEqual(['a', 'b', 'd', 'gone']);
    const seat = texts[1]!;
    expect(seat.wrote?.now).toBe('Pick your seat');
    expect(seat.said.map((said) => said.change.locale)).toEqual(['es', 'fr']);
    expect(texts[3]!.source).toBeUndefined();
  });

  // The bug: an agent wrote 60 for 30 and approved it, and Changes said "Nothing in them needs you"
  it('puts first what an agent approved over a doubt, and says which one', () => {
    const mine = { approvedByAgent: { es: ['a', 'b'] } };
    expect(ids(mine)).toEqual(['agent: a', 'new: b', 'rest: d gone']);
    expect(whyOfText(shown(mine)[0]!.texts[0]!)).toContain('"60"');
  });

  it('asks for a look where nobody approved it, and leaves out a text somebody read', () => {
    expect(ids({ drafts: { es: ['a'] } })[0]).toBe('look: a');
    expect(ids()).toEqual(['new: b', 'rest: a d gone']);
  });

  it('puts what breaks the site before any doubt', () => {
    const broken = [{ locale: 'es', key: 'd', severity: 'error', issue: 'it lost {n}' }];
    expect(ids({ drafts: { es: ['a'] }, check: { broken } })).toEqual([
      'broken: d',
      'look: a',
      'new: b',
      'rest: gone',
    ]);
  });

  it('says nothing of today about what a past commit did', () => {
    const drafts = { es: ['a'] };
    const texts = textsOf(toPanel(raw({ drafts })), CHANGES, false);
    expect(texts.flatMap(({ said }) => said).every(({ item }) => item === undefined)).toBe(true);
  });
});

describe('the same changes, a language at a time', () => {
  it('starts with the texts you wrote, and has in each language only its own', () => {
    const panel = toPanel(raw());
    const said = (texts: Text[]) => texts.map(({ key, said: some }) => `${key} ${some.length}`);
    expect(
      byLanguage(panel, textsOf(panel, CHANGES)).map(({ locale, texts }) => [locale, said(texts)]),
    ).toEqual([
      ['en', ['b 0']],
      ['es', ['a 1', 'b 1', 'd 1']],
      ['fr', ['b 1', 'gone 1']],
    ]);
  });
});

describe('the command Studio copies', () => {
  it('adds every file and counts texts, not translations', () => {
    const files = ['locales/es.json', 'my locales/fr.json', 'verbaly.lock'];
    expect(commitOf({ files, changes: CHANGES })).toBe(
      'git add locales/es.json "my locales/fr.json" verbaly.lock\ngit commit -m "English, Spanish, and French: 4 texts"',
    );
    expect(commitOf({ files, changes: CHANGES.slice(0, 1) })).toContain('"English: 1 text"');
  });
});
