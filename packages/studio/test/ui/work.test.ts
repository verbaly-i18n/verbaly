import { describe, expect, it } from 'vitest';
import { toPanel, type Panel, type RawState } from '../../src/ui/logic/model';
import {
  areasOf,
  arrived,
  ASKS,
  countsOf,
  ORDER,
  fitsName,
  itemsOf,
  lit,
  READS,
  readingOf,
  sectionsOf,
  ticksOf,
  WORK,
  worstFirst,
  zonesOf,
} from '../../src/ui/logic/work';

const en = {
  'nav.home': 'Home',
  'nav.out': 'Log out',
  'pay.total': 'Total: {n}',
  'pay.now': 'Pay now',
  'pay.old': 'Pay within 2 days',
  'help.us': 'Write to us',
};
const es = {
  'nav.home': 'Inicio',
  'nav.out': 'Salir',
  'pay.total': 'Total',
  'pay.now': '',
  'pay.old': 'Paga en 3 días',
  'help.us': 'Escríbenos',
};

function raw(over: Partial<RawState> = {}): RawState {
  return {
    root: '/app',
    dir: '/app/locales',
    sourceLocale: 'en',
    locales: ['en', 'es'],
    scanning: true,
    catalogs: { en, es },
    origins: {},
    drafts: { es: ['nav.out', 'help.us'] },
    triage: {
      es: {
        'nav.out': [{ signal: 'echo', text: 'still the source text' }],
        'nav.home': [{ signal: 'echo', text: 'still the source text' }],
      },
    },
    check: {
      broken: [{ locale: 'es', key: 'pay.total', severity: 'error', issue: 'it lost {n}' }],
      outdated: [{ locale: 'es', key: 'pay.old' }],
    },
    problems: [],
    ...over,
  };
}

const panel = toPanel(raw());
const items = itemsOf(panel, 'es');
const kinds = () => Object.fromEntries(items.map((item) => [item.row.key, item.kind]));

describe('a text an agent approved', () => {
  const mine = toPanel(raw({ drafts: { es: ['nav.out'] }, approvedByAgent: { es: ['help.us'] } }));
  const list = itemsOf(mine, 'es');

  it('asks nothing of you, and is counted apart from what is ready', () => {
    const { agent, ready, todo, total } = countsOf(list);
    expect({ agent, ready, todo, total }).toEqual({ agent: 1, ready: 1, todo: 4, total: 6 });
    expect(list.find((item) => item.row.key === 'help.us')!.kind).toBe('agent');
    expect(readingOf(list, ASKS)).not.toContain('help.us');
    expect(
      sectionsOf(list)
        .map((section) => section.kind)
        .slice(-2),
    ).toEqual(['agent', 'ready']);
  });

  it('asks again when the text you wrote changes, like any other', () => {
    const old = toPanel(raw({ drafts: {}, approvedByAgent: { es: ['pay.old'] } }));
    expect(itemsOf(old, 'es').find((item) => item.row.key === 'pay.old')!.kind).toBe('outdated');
  });

  // written and approved between two pulses, it came in as "Watching your files" (ST-21)
  it('arrives like any other, for whoever watches the texts come in', () => {
    const before = toPanel(raw({ catalogs: { en, es: { ...es, 'help.us': '' } }, drafts: {} }));
    expect(arrived(before, mine)).toBe(true);
  });

  it('lights its language up once nothing else waits (ST-12)', () => {
    const done = { ...es, 'pay.total': 'Total: {n}', 'pay.now': 'Paga ya' };
    const quiet = { drafts: {}, triage: {}, check: { broken: [] } };
    const one = (over: Partial<RawState>) => itemsOf(toPanel(raw({ ...quiet, ...over })), 'es');
    expect(lit(one({ catalogs: { en, es: done }, approvedByAgent: { es: ['help.us'] } }))).toBe(
      true,
    );
    expect(lit(one({ catalogs: { en, es: done }, drafts: { es: ['help.us'] } }))).toBe(false);
    expect(lit(items)).toBe(false);
    expect(lit([])).toBe(false);
  });
});

describe('what each text asks of you', () => {
  it('is one thing, worst first, so a language adds up to its texts', () => {
    expect(kinds()).toEqual({
      'nav.home': 'ready',
      'nav.out': 'look',
      'pay.total': 'broken',
      'pay.now': 'missing',
      'pay.old': 'outdated',
      'help.us': 'unread',
    });
    expect(countsOf(items)).toMatchObject({ broken: 1, look: 1, ready: 1, unread: 1, total: 6 });
  });

  // "43 texts need you" when 29 of them had nothing odd: reading them was never needed to ship
  it('is work only where something does not ship right, and unread is not that', () => {
    expect(countsOf(items).todo).toBe(4);
    expect(WORK).not.toContain('unread');
    expect(readingOf(items, WORK)).not.toContain('help.us');
  });

  it('puts first the language with the worst, and then the one with more of it', () => {
    const none = countsOf([]);
    const list = [
      { ...none, unread: 30 },
      { ...none, missing: 2, todo: 2 },
      { ...none, broken: 1, todo: 1 },
      { ...none, missing: 5, todo: 5 },
    ];
    expect(list.sort(worstFirst).map(({ todo }) => todo)).toEqual([1, 5, 2, 0]);
  });

  // "Total: {amount}" is the same in Spanish: somebody read it, and it led the list for ever
  it('lets a signal go once a person has read the text, and keeps what it said at hand', () => {
    const read = items.find((item) => item.row.key === 'nav.home')!;
    expect(read.kind).toBe('ready');
    expect(read.why).toBe('Still the source text.');
  });

  it('has nothing to say about a language the project does not translate into', () => {
    expect(itemsOf(panel, 'en')).toEqual([]);
    expect(itemsOf(panel, 'xx')).toEqual([]);
  });
});

describe('the list, which is its parts', () => {
  const titles = (area = '') =>
    sectionsOf(items, area).map(({ kind, items: mine }) => `${kind} ${mine.length}`);

  // The bug: "2 break your site, so they are first", and they came out ninth and twenty-fourth.
  it('opens with what breaks the site, and leaves out a part with nothing in it', () => {
    expect(titles()).toEqual([
      'broken 1',
      'missing 1',
      'outdated 1',
      'look 1',
      'unread 1',
      'ready 1',
    ]);
    expect(titles('nav')).toEqual(['look 1', 'ready 1']);
  });

  // Proved able to fail without `held`: the row moved to "unread" and took the half typed text away
  it('keeps the row being written in where it was while an agent fills it', () => {
    const written = toPanel(
      raw({
        catalogs: { en, es: { ...es, 'pay.now': 'Pagar ya' } },
        drafts: { es: ['pay.now'] },
      }),
    );
    const now = itemsOf(written, 'es');
    const held = { key: 'pay.now', kind: 'missing' as const };
    const missing = sectionsOf(now, '', held).find((section) => section.kind === 'missing');
    expect(missing?.items.map((item) => item.cell.text)).toEqual(['Pagar ya']);
    expect(sectionsOf(now).some((section) => section.kind === 'missing')).toBe(false);
  });

  it('opens the ready ones with those a signal still points at', () => {
    const all = toPanel(
      raw({ drafts: {}, check: { broken: [] }, catalogs: { en, es: { ...es, 'pay.now': 'Ya' } } }),
    );
    const ready = sectionsOf(itemsOf(all, 'es')).at(-1)!;
    expect(ready.items.slice(0, 2).map((item) => item.row.key)).toEqual(['nav.home', 'nav.out']);
  });
});

// ST-19: "Save and next" on a text left as it was moved on, and the text stayed unread
describe('saving a text as it was', () => {
  it('is reading it, where reading it is what the text asks', () => {
    expect(ORDER.filter((kind) => READS.includes(kind))).toEqual([
      'outdated',
      'look',
      'unread',
      'agent',
    ]);
  });
});

describe('going one by one', () => {
  it('takes them worst first, and only the kinds it was asked for', () => {
    expect(readingOf(items, ASKS)).toEqual([
      'pay.total',
      'pay.now',
      'pay.old',
      'nav.out',
      'help.us',
    ]);
    expect(readingOf(items, ['unread'])).toEqual(['help.us']);
  });
});

describe('what a machine wrote while the panel was open', () => {
  const after = (catalog: Record<string, string>, drafts: string[], more: Partial<RawState> = {}) =>
    arrived(
      panel,
      toPanel(raw({ catalogs: { en, es: catalog }, drafts: { es: drafts }, ...more })),
    );

  it('is a text that is new or different, and that no person wrote', () => {
    expect(after({ ...es, 'pay.now': 'Pagar' }, ['pay.now'])).toBe(true);
    expect(after({ ...es, 'pay.now': 'Pagar', 'nav.home': 'Portada' }, [])).toBe(false);
  });

  it('is nothing when the disk says what the panel already shows', () => {
    expect(after(es, ['nav.out', 'help.us'])).toBe(false);
    // the mark came back, the text did not change: an undo is not an arrival
    expect(after(es, ['nav.out', 'help.us', 'nav.home'])).toBe(false);
  });

  it('is a language an agent adds', () => {
    const added = raw({
      locales: ['en', 'es', 'it'],
      catalogs: { en, es, it: { 'nav.home': 'Inizio' } },
      drafts: { es: ['nav.out'], it: ['nav.home'] },
    });
    expect(arrived(panel, toPanel(added))).toBe(true);
  });

  // a catalog half written for an instant cannot be read, and the next read is not 44 new texts
  it('is nothing for a catalog that could not be read a moment ago', () => {
    const lost = toPanel(raw({ problems: [{ scope: 'es', message: 'not valid JSON' }] }));
    expect(arrived(lost, panel)).toBe(false);
  });
});

describe('the strip', () => {
  const areas = areasOf(panel.rows);

  it('has one tick per text when they fit', () => {
    const ticks = ticksOf(items, areas, 100);
    expect(ticks.map((tick) => tick.key)).toEqual(items.map((item) => item.row.key));
  });

  // the label a zone shows on the pointer or the focus says these two, and Enter opens the worst
  it('groups its ticks by area, with how many texts each holds and the worst of them', () => {
    const zones = zonesOf(ticksOf(items, areas, 100));
    expect(zones.map(({ name, n, worst }) => [name, n, worst])).toEqual([
      ['nav', 2, 'nav.out'],
      ['pay', 3, 'pay.total'],
      ['help', 1, 'help.us'],
    ]);
  });

  it('writes the name of a zone only where it fits over its own part, in the letters of code', () => {
    // thirteen characters of JetBrains Mono at 12px: 7.2 each
    expect(fitsName('changelog_rel', 50, 100, 400)).toBe(true);
    expect(fitsName('changelog_rel', 10, 100, 400)).toBe(false);
    expect(fitsName('', 50, 100, 400)).toBe(false);
  });

  // Proved able to fail by showing the first of each group: the one broken text vanished.
  it('shares a tick among neighbours when they do not, and shows the worst of them', () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < 1500; i++) many[`a${i % 30}.k${i}`] = `Text ${i}`;
    const big: Panel = toPanel(
      raw({
        catalogs: { en: many, es: { ...many } },
        drafts: {},
        triage: {},
        check: { broken: [{ locale: 'es', key: 'a7.k907', severity: 'error', issue: 'x' }] },
      }),
    );
    const list = itemsOf(big, 'es');
    const ticks = ticksOf(list, areasOf(big.rows), 120);
    expect(ticks.length).toBeLessThanOrEqual(120);
    expect(ticks.reduce((n, tick) => n + 1 + tick.more, 0)).toBe(1500);
    const zones = zonesOf(ticks);
    expect(zones).toHaveLength(30);
    expect(zones.reduce((n, zone) => n + zone.n, 0)).toBe(1500);
    expect(zones.find((zone) => zone.name === 'a7')!.worst).toBe('a7.k907');
    expect(ticks.filter((tick) => tick.kind === 'broken').map((tick) => tick.key)).toEqual([
      'a7.k907',
    ]);
  });

  // 71% of a language was ready and one tick in 132 said so: the worst of sixteen filled each
  it('fills a shared tick with what waits in it, and one that breaks takes it whole', () => {
    const texts = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`a.k${i}`, 'Text']));
    const waits = { ...texts, 'a.k3': '', 'a.k4': '' };
    const ticksFor = (over: Partial<RawState>) => {
      const some = toPanel(raw({ drafts: {}, triage: {}, check: { broken: [] }, ...over }));
      return ticksOf(itemsOf(some, 'es'), areasOf(some.rows), 10);
    };
    const catalogs = { en: texts, es: waits };
    const [first, second] = ticksFor({ catalogs, drafts: { es: ['a.k5', 'a.k6', 'a.k7'] } });
    expect(first).toMatchObject({ kind: 'missing', key: 'a.k3', more: 9 });
    // the tallest first, so the shorter one is drawn over it: 3 unread and 2 missing of 10
    expect(first!.fill).toEqual([
      { kind: 'missing', to: 50 },
      { kind: 'unread', to: 30 },
    ]);
    expect(second!.fill).toEqual([]);
    const broken = [{ locale: 'es', key: 'a.k9', severity: 'error', issue: 'x' }];
    expect(ticksFor({ catalogs, check: { broken } })[0]!.fill).toEqual([
      { kind: 'broken', to: 100 },
    ]);
  });

  it('has nothing to fill where every text has its own tick', () => {
    expect(ticksOf(items, areas, 100).some((tick) => tick.fill)).toBe(false);
  });

  it('keeps a tick for every area, however little room there is', () => {
    expect(ticksOf(items, areas, 1)).toHaveLength(3);
    expect(ticksOf([], [], 100)).toEqual([]);
  });

  // read as "they all fit", it drew one mark per text of every language and threw them away
  it('draws nothing until the strip knows its width', () => {
    expect(ticksOf(items, areas, 0)).toEqual([]);
  });
});
