import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ExtractResult } from '../../src/jobs/actions';
import { COUNTED } from '../../src/ui/logic/work';
import {
  CHANGES,
  doorOf,
  extractNews,
  HEALTH,
  liveOf,
  nameOf,
  partsOf,
  whyOf,
} from '../../src/ui/logic/words';

const result = (more: Partial<ExtractResult> = {}): ExtractResult => ({
  added: {},
  found: 0,
  replaced: 0,
  messages: 4,
  ...more,
});

describe('what Find new text says, which is also whether the panel reads the catalogs again', () => {
  it('has no news when the run changed nothing on disk', () => {
    expect(extractNews(result())).toBeUndefined();
  });

  it('counts the messages the code uses and the catalogs did not have', () => {
    expect(extractNews(result({ found: 2 }))).toBe('2 new texts from your code');
  });

  // the catalog changed on disk with nothing new in it: saying "nothing new" left the old text up
  it('has news when the code rewrote a source text and nothing else is new', () => {
    expect(extractNews(result({ replaced: 1 }))).toBe('1 text now reads as your code writes it');
    expect(extractNews(result({ replaced: 3 }))).toBe('3 texts now read as your code writes them');
  });

  it('says both when a run found new text and rewrote one', () => {
    expect(extractNews(result({ found: 1, replaced: 2 }))).toBe(
      '1 new text from your code. 2 texts now read as your code writes them',
    );
  });

  it('never hides a lock it could not write behind good news, or behind none', () => {
    const problem = 'verbaly.lock is not valid JSON';
    expect(extractNews(result({ stateProblem: problem }))).toBe(
      'verbaly.lock is not valid JSON, so drafts are not tracked',
    );
    expect(extractNews(result({ found: 1, stateProblem: problem }))).toBe(
      '1 new text from your code. verbaly.lock is not valid JSON, so drafts are not tracked',
    );
  });
});

describe('what the changes are compared with', () => {
  it('names the last commit only where there is one', () => {
    expect(CHANGES.title(2, 'commit')).toBe('2 texts changed since your last commit');
    const start = [CHANGES.title(2, 'start'), CHANGES.none('start')];
    start.push(CHANGES.isBack.start, CHANGES.isGone.start);
    for (const said of start) expect(said).not.toMatch(/commit/);
  });

  it('asks nobody to commit in a project with no git', () => {
    expect(CHANGES.startWhy(true)).toContain('has no commit yet');
    for (const said of [CHANGES.startWhy(false), CHANGES.brokenWhy(1, false)]) {
      expect(said).not.toMatch(/commit/);
    }
  });
});

describe('a page the panel cannot fill', () => {
  it('tells an address with no key from one of an earlier start', () => {
    expect(doorOf(401, '').title).toBe('This address is missing its key');
    expect(doorOf(401, 'kQ7pVn2XsL4b').title).toBe('Studio started again');
    for (const token of ['', 'old']) expect(doorOf(401, token).why).toContain('your terminal');
  });

  it('says what went wrong when the project could not be read', () => {
    const why = 'verbaly.config.ts could not be read';
    expect(doorOf(500, 'good', why)).toEqual({ title: 'Studio could not read your project', why });
  });
});

// doctor types every name an entry can carry: a new one with no title shows its raw name
describe('the setup view', () => {
  it('has a title for every check doctor can name', () => {
    const doctor = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../../compiler/src/project/doctor.ts'),
      'utf8',
    );
    const union = /type CheckName =([^;]+);/.exec(doctor)?.[1] ?? '';
    const names = [...union.matchAll(/'([^']+)'/g)].map((match) => match[1]!);
    expect(names).toContain('config');
    expect(names.filter((name) => !Object.hasOwn(HEALTH, name))).toEqual([]);
    // a name doctor drops would leave its line in the setup for good, or hide another one
    expect(COUNTED.filter((name) => !names.includes(name))).toEqual([]);
  });
});

// ST-15 and ST-18: one word for what Studio is doing, short where the window is narrow
describe('the live line', () => {
  const quiet = { stopped: false, replaced: false, job: null, finding: false, arriving: false };

  it('says the one thing that matters most right now', () => {
    expect(liveOf(quiet)).toBe('watching');
    expect(liveOf({ ...quiet, arriving: true })).toBe('arriving');
    expect(liveOf({ ...quiet, arriving: true, finding: true })).toBe('finding');
    expect(liveOf({ ...quiet, arriving: true, job: {} })).toBe('translating');
    expect(liveOf({ ...quiet, job: {}, stopped: true })).toBe('stopped');
    expect(liveOf({ ...quiet, stopped: true, replaced: true })).toBe('replaced');
  });
});

describe('what a line says', () => {
  it('starts with a capital in the language itself, and falls back to the code', () => {
    expect(nameOf('es')).toBe('Español');
    expect(nameOf('tr')).toBe('Türkçe');
    expect(nameOf('not a tag')).toBe('not a tag');
  });

  it('names what is left in a language worst first, and only what there is', () => {
    const none = { broken: 0, missing: 0, outdated: 0, look: 0, unread: 0, agent: 0, ready: 5 };
    const some = { ...none, broken: 1, unread: 2, ready: 2, todo: 1, total: 5 };
    expect(partsOf(some)).toEqual([
      { kind: 'broken', text: '1 breaks your site' },
      { kind: 'unread', text: '2 unread', quiet: true },
    ]);
    // read by nobody and with nothing odd in it, a language ships as it is
    expect(partsOf({ ...none, unread: 2, ready: 3, todo: 0, total: 5 })).toEqual([
      { kind: 'ready', text: 'Ready to ship' },
      { kind: 'unread', text: '2 unread', quiet: true },
    ]);
    expect(partsOf({ ...none, todo: 0, total: 5 })).toEqual([
      { kind: 'ready', text: 'Ready to ship' },
    ]);
    // nothing waits, so it is ready, and the line still says whose word part of it is (ST-12)
    expect(partsOf({ ...none, agent: 3, ready: 2, todo: 0, total: 5 })).toEqual([
      { kind: 'ready', text: 'Ready to ship' },
      { kind: 'agent', text: '3 approved by your agent', quiet: true },
    ]);
    // while something waits, what an agent approved is one more part of the line
    const waits = { ...none, missing: 1, agent: 2, ready: 2, todo: 1, total: 5 };
    expect(partsOf(waits).map((part) => part.text)).toEqual([
      '1 missing',
      '2 approved by your agent',
    ]);
  });

  // the row of a broken text used to say nothing, and the reason was in the answer all along
  it('gives a broken text the reason the server sent, as a sentence', () => {
    const cell = { locale: 'es', text: 'Hola', reasons: [] };
    expect(
      whyOf({ ...cell, state: 'broken', issue: 'the translation lost {name}' }, 'broken'),
    ).toBe('The translation lost {name}.');
  });

  // a build only fails when the project asks it to: what always fails is `verbaly check`
  it('never says that the build fails', () => {
    const file = join(dirname(fileURLToPath(import.meta.url)), '../../src/ui/logic/words.ts');
    expect(readFileSync(file, 'utf8')).not.toMatch(/build (?:fails|passes)/);
  });
});
