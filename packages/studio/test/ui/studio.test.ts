import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job, StudioApi } from '../../src/ui/data/api';
import type { RawState } from '../../src/ui/logic/model';
import { Studio } from '../../src/ui/data/studio.svelte';
import type { Answer } from '../../src/ui/data/wire';

// the disk and the server in one: the agent writes to it with `agent`, and the panel with its api
function server() {
  const disk = {
    rev: 1,
    es: { hi: 'Hola', bye: 'Adiós', new: '' } as Record<string, string>,
    drafts: ['bye'],
    // what an agent approved and no person has read: drafts the project lets it settle
    byAgent: [] as string[],
    locales: ['en', 'es'],
    down: false,
    token: true,
    job: null as Job | null,
  };
  const ok = <T>(value: T): Answer<T> => ({ value, status: 200 });
  const held: (() => void)[] = [];
  let hold = false;
  const raw = (): RawState => ({
    root: '/app',
    dir: '/app/locales',
    rev: String(disk.rev),
    sourceLocale: 'en',
    locales: disk.locales,
    scanning: true,
    catalogs: { en: { hi: 'Hi', bye: 'Bye', new: 'New' }, es: { ...disk.es } },
    origins: {},
    drafts: { es: disk.drafts.filter((key) => !disk.byAgent.includes(key)) },
    approvedByAgent: { es: disk.byAgent.filter((key) => disk.drafts.includes(key)) },
    triage: {},
    check: { broken: [] },
    problems: [],
  });
  const write = (key: string, text: string, draft: boolean) => {
    const undo = { text: disk.es[key] ?? '', draft: disk.drafts.includes(key) };
    disk.es[key] = text;
    disk.drafts = disk.drafts.filter((other) => other !== key);
    if (draft) disk.drafts.push(key);
    disk.rev += 1;
    return undo;
  };
  const lost = (now: string): Answer<never> => ({ error: 'es.json changed', status: 409, now });
  const api: StudioApi = {
    pulse: async () => {
      if (!disk.token) return { error: 'wrong token', status: 401 };
      return disk.down ? { error: 'no answer', status: 0 } : ok({ rev: String(disk.rev) });
    },
    state: async () => {
      const answer = raw();
      if (hold) await new Promise<void>((resolve) => held.push(resolve));
      return ok(answer);
    },
    health: async () => ok({ ok: true, entries: [] }),
    changes: async () => ok({ git: true, since: 'commit', changes: [], files: [] }),
    history: async () => ok({ commits: [] }),
    past: async (id) => ok({ changes: [{ locale: 'es', key: 'hi', before: id, now: 'Hola' }] }),
    commit: async (key) => ok({ key, commit: null }),
    save: async (locale, key, text, was) => {
      if ((disk.es[key] ?? '') !== was) return lost(disk.es[key]!);
      const undo = write(key, text, false);
      return ok({ locale, key, text, clearedDraft: undo.draft, undo });
    },
    restore: async (locale, key, was, undo) => {
      if ((disk.es[key] ?? '') !== was) return lost(disk.es[key]!);
      const to = undo ?? { text: 'From the commit', draft: true };
      const before = write(key, to.text, to.draft);
      return ok({ locale, key, text: to.text, draft: to.draft, undo: before });
    },
    approve: async (locale, texts) => {
      const keys = Object.keys(texts).filter((key) => disk.es[key] === texts[key]);
      disk.drafts = disk.drafts.filter((key) => !keys.includes(key));
      disk.rev += 1;
      return ok({ locale, approved: keys.length, keys, byAgent: {} });
    },
    unapprove: async (locale, keys) => {
      disk.drafts.push(...keys);
      disk.rev += 1;
      return ok({ locale, approved: keys.length, keys, byAgent: {} });
    },
    keep: async (locale) =>
      ok({ locale, keys: [], undo: { stamps: {}, drafts: [], approved: {} } }),
    unkeep: async (locale) =>
      ok({ locale, keys: [], undo: { stamps: {}, drafts: [], approved: {} } }),
    extract: async () => ok({ added: {}, found: 0, replaced: 0, messages: 3 }),
    plan: async () => ok({ pending: { es: ['new'] }, total: 1 }),
    translate: async () => {
      disk.job = { id: 'translate-1', kind: 'translate', state: 'running', total: 1, done: 0 };
      return ok(disk.job);
    },
    job: async () => ok(disk.job && { ...disk.job }),
  };
  return {
    disk,
    api,
    raw,
    agent: (key: string, text: string) => void write(key, text, true),
    // written and approved between two pulses, as review: 'agent' lets it
    approves: (key: string, text: string) => {
      write(key, text, true);
      disk.byAgent.push(key);
    },
    holdReads: () => (hold = true),
    release: () => {
      hold = false;
      for (const go of held.splice(0)) go();
    },
  };
}

let host: ReturnType<typeof server>;
let studio: Studio;
const text = (key: string) => studio.cell('es', key)!.text;
const state = (key: string) => studio.cell('es', key)!.state;
// every write asks for the disk again on its own, so a test waits for that to land
const settled = () => vi.waitFor(() => expect(studio.item('hi')).toBeDefined());
const calm = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await settled();
};

beforeEach(() => {
  host = server();
  studio = new Studio(host.api, host.raw());
});

afterEach(() => vi.useRealTimers());

describe('an agent that writes while Studio is open', () => {
  it('shows on the next pulse, unread, and Studio says that it arrives', async () => {
    host.agent('new', 'Nuevo');
    await studio.pulse();
    expect(text('new')).toBe('Nuevo');
    expect(state('new')).toBe('draft');
    expect(studio.arriving).toBe(true);
    expect(studio.unreadCount).toBe(2);
  });

  // ST-21: it came in already approved, and the panel said "Watching your files" all along
  it('arrives too when the agent approved it before the pulse', async () => {
    host.approves('new', 'Nuevo');
    await studio.pulse();
    expect(state('new')).toBe('agent');
    expect(studio.arriving).toBe(true);
  });

  it('asks for nothing more while the mark holds', async () => {
    const spy = vi.spyOn(host.api, 'state');
    await studio.pulse();
    await studio.pulse();
    expect(spy).not.toHaveBeenCalled();
  });

  it('never says that something arrives for what you just did yourself', async () => {
    await studio.save('es', 'hi', 'Buenas', 'Hola');
    await studio.undo();
    await studio.pulse();
    await calm();
    expect(text('hi')).toBe('Hola');
    expect(studio.arriving).toBe(false);
  });

  it('follows a language that appears, and lets go of one that leaves', async () => {
    host.disk.locales = ['en', 'es', 'it'];
    host.disk.rev += 1;
    await studio.pulse();
    expect(studio.panel.targets).toEqual(['es', 'it']);
    studio.review('es');
    host.disk.locales = ['en', 'it'];
    host.disk.rev += 1;
    await studio.pulse();
    expect(studio.locale).toBe('it');
    expect(studio.view).toBe('home');
  });
});

describe('two people writing the same text, one of them an agent', () => {
  // The bug this replaces: the panel wrote over the agent and said "Saved in es.json".
  it('writes nothing, shows the text that won and says there is a clash', async () => {
    host.agent('hi', 'Buenas tardes');
    expect(await studio.save('es', 'hi', 'Ey', 'Hola')).toBe('clash');
    expect(host.disk.es.hi).toBe('Buenas tardes');
    expect(text('hi')).toBe('Buenas tardes');
    expect(studio.toast).toBeNull();
  });

  // two saves in a row: the first is on screen while the second is still on its way to the disk
  it('never paints a state that was read before your save over it', async () => {
    host.agent('bye', 'Chao');
    host.holdReads();
    const reading = studio.pulse();
    await Promise.resolve();
    const { save } = host.api;
    let arrive = () => {};
    const road = new Promise<void>((resolve) => (arrive = resolve));
    host.api.save = async (...args) => {
      if (args[1] === 'new') await road;
      return save(...args);
    };
    const first = studio.save('es', 'hi', 'Buenas', 'Hola');
    const second = studio.save('es', 'new', 'Nuevo', '');
    await first;
    host.release();
    await reading;
    expect(text('hi')).toBe('Buenas');
    arrive();
    await second;
    await calm();
    await studio.pulse();
    expect([text('hi'), text('new'), text('bye')]).toEqual(['Buenas', 'Nuevo', 'Chao']);
  });

  it('never calls read a text that changed after you read it', async () => {
    host.agent('bye', 'Hasta luego');
    expect(await studio.approve('es', ['bye'])).toEqual([]);
    expect(studio.toast).toMatchObject({ bad: true });
    await calm();
    expect(state('bye')).toBe('draft');
    expect(text('bye')).toBe('Hasta luego');
  });
});

describe('every write can be taken back', () => {
  it('puts back the text and who wrote it after a save', async () => {
    await studio.save('es', 'bye', 'Chao', 'Adiós');
    expect(state('bye')).toBe('done');
    await studio.undo();
    await calm();
    expect(text('bye')).toBe('Adiós');
    expect(state('bye')).toBe('draft');
  });

  it('puts back the marks after reading them all at once', async () => {
    await studio.approveUnread('es');
    expect(host.disk.drafts).toEqual([]);
    await studio.undo();
    expect(host.disk.drafts).toEqual(['bye']);
  });
});

describe('a notice', () => {
  // an undo that times out is no undo for whoever was reading: the note of a copy can go
  it('goes by itself when there is nothing to answer, and waits when there is', async () => {
    vi.useFakeTimers();
    studio.say('Copied');
    vi.advanceTimersByTime(6000);
    expect(studio.toast).toBeNull();

    studio.say('Copied');
    studio.say('Saved', async () => {});
    vi.advanceTimersByTime(60_000);
    expect(studio.toast?.text).toBe('Saved');
    studio.fail('It could not be saved');
    vi.advanceTimersByTime(60_000);
    expect(studio.toast?.text).toBe('It could not be saved');
  });
});

// one screen, one button, one paste: eight requests for fourteen texts was the heavy part
describe('what is handed to an agent', () => {
  it('is everything that needs work, and nothing that only waits to be read', () => {
    studio.hand();
    expect(studio.handoff!.title).toBe('Hand 1 text to your agent');
    expect(studio.handoff!.text).toContain('- es new');
    expect(studio.handoff!.text).not.toContain('bye');
  });

  it('can be one language, and then it says nothing of the others', async () => {
    host.disk.locales = ['en', 'es', 'it'];
    host.disk.rev += 1;
    await studio.pulse();
    studio.hand('es');
    expect(studio.handoff!.title).toBe('Hand 1 text to your agent');
    studio.hand();
    expect(studio.handoff!.title).toBe('Hand 4 texts to your agent');
    expect(studio.handoff!.text).toContain('- it hi, bye, new');
  });
});

describe('reading one by one', () => {
  it('goes through what waits and, with nothing waiting, through what an agent approved', async () => {
    studio.review('es');
    expect(studio.run!.keys).toEqual(['new', 'bye']);
    host.approves('new', 'Nuevo');
    host.approves('bye', 'Adiós');
    await studio.pulse();
    studio.review('es');
    expect(studio.run!.keys).toEqual(['bye', 'new']);
  });
});

describe('a reading', () => {
  it('is a fixed list, and goes back to the screen it was opened from', () => {
    studio.go('changes');
    studio.read('es', ['bye']);
    expect(studio.view).toBe('read');
    studio.leave();
    expect(studio.view).toBe('changes');
    expect(studio.run).toBeNull();
  });

  it('is not opened for nothing', () => {
    studio.read('es', []);
    expect(studio.view).toBe('home');
  });
});

// "33 texts changed" was 19 of them, each once for every language it is in
describe('what changed since the last commit', () => {
  it('counts texts and not translations', async () => {
    const some = (locale: string, key: string) => ({ locale, key, before: '', now: 'x' });
    const changes = [some('en', 'new'), some('es', 'new'), some('es', 'hi')];
    host.api.changes = async () => ({
      value: { git: true, since: 'commit', changes, files: [] },
      status: 200,
    });
    await studio.start();
    expect(studio.changed).toBe(2);
  });
});

// ST-14: "See" under a commit opens the texts it changed, and the same press folds them again
describe('a commit of the past', () => {
  it('opens its texts, and closes them', async () => {
    await studio.see('abc1234');
    expect(studio.past).toEqual({
      id: 'abc1234',
      changes: [{ locale: 'es', key: 'hi', before: 'abc1234', now: 'Hola' }],
    });
    await studio.see('abc1234');
    expect(studio.past).toBeNull();
  });
});

// ST-12: "N approved by your agent" under a ready language opens those texts
describe('a part of a language', () => {
  it('opens the list at its first text', async () => {
    host.approves('new', 'Nuevo');
    await studio.pulse();
    studio.openKind('es', 'agent');
    expect(studio.view).toBe('list');
    expect(studio.locale).toBe('es');
    expect(studio.focus).toBe('new');
  });
});

describe('what you read and what you type', () => {
  // The bug: it was counted before the answer, so the last page called it good as it was.
  it('does not count as good a text that changed under you', async () => {
    studio.read('es', ['bye', 'hi']);
    host.agent('bye', 'Chao');
    await studio.good('bye');
    expect(studio.run!.kept).toBe(0);
    await calm();
    await studio.good('bye');
    expect(studio.run!.kept).toBe(1);
  });

  it('keeps what you were writing until that text is opened again, and gives it once', () => {
    studio.hold('es', 'hi', { draft: 'Buen', base: 'Hola' });
    studio.go('changes');
    expect(studio.typed('es', 'bye')).toBeUndefined();
    expect(studio.typed('es', 'hi')).toEqual({ draft: 'Buen', base: 'Hola' });
    expect(studio.typed('es', 'hi')).toBeUndefined();
  });
});

describe('a run of your provider', () => {
  // The bug: one lost answer dropped the progress of a run that went on, and that costs money.
  it('outlives an answer that never came', async () => {
    await studio.price('es');
    await studio.translate();
    const { job } = host.api;
    host.api.job = async () => ({ error: 'no answer', status: 0 });
    await studio.pulse();
    expect(studio.job).not.toBeNull();
    expect(studio.toast).toBeNull();
    host.api.job = job;
    Object.assign(host.disk.job!, { state: 'done', written: 1 });
    await studio.pulse();
    expect(studio.job).toBeNull();
  });

  it('sends nothing until somebody says yes to the bill', async () => {
    const spy = vi.spyOn(host.api, 'translate');
    await studio.price('es');
    expect(studio.bill).toEqual({ locale: 'es', total: 1 });
    expect(spy).not.toHaveBeenCalled();
    await studio.translate();
    expect(studio.job).toMatchObject({ state: 'running', locale: 'es' });
  });

  it('says what it wrote when it ends, and not as something that arrives', async () => {
    await studio.price('es');
    await studio.translate();
    host.agent('new', 'Nuevo');
    await studio.pulse();
    expect(studio.arriving).toBe(false);
    Object.assign(host.disk.job!, { state: 'done', written: 1 });
    await studio.pulse();
    expect(studio.job).toBeNull();
    expect(studio.toast?.text).toBe('1 text translated, unread until you read them');
    expect(text('new')).toBe('Nuevo');
  });

  it('is found again by a page that was reloaded', async () => {
    host.disk.job = { id: 'translate-1', kind: 'translate', state: 'running', total: 9, done: 4 };
    await studio.start();
    expect(studio.job).toMatchObject({ done: 4, total: 9 });
  });
});

describe('the check of the setup', () => {
  // it reads every file of the code: one by one, forty texts would ask for it forty times
  it('is asked once for a run of saves, and always when its screen opens', async () => {
    const spy = vi.spyOn(host.api, 'health');
    await studio.start();
    await studio.save('es', 'hi', 'Buenas', 'Hola');
    await studio.save('es', 'hi', 'Ey', 'Buenas');
    await calm();
    expect(spy).toHaveBeenCalledTimes(1);
    studio.go('setup');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  // Your code is in no mark: the key fixed there stayed on the screen that told you to fix it.
  it('reads the keys your code asks for again when you open it or come back to the page', async () => {
    const { state: read } = host.api;
    const lose = (files: string[]) => {
      host.api.state = async () => {
        const { value } = await read();
        const unknown = files.map((file) => ({ key: 'lost', files: [file] }));
        return { value: { ...value!, check: { broken: [], unknown } }, status: 200 };
      };
    };
    lose(['src/App.tsx']);
    studio.go('setup');
    await vi.waitFor(() => expect(studio.panel.undefined).toHaveLength(1));
    expect(studio.toFix).toBe(1);
    lose([]);
    studio.recheck();
    await vi.waitFor(() => expect(studio.panel.undefined).toEqual([]));
    expect(studio.toFix).toBe(0);
  });

  it('is asked later, and not forgotten, when it was asked too soon', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(host.api, 'health');
    await studio.start();
    await studio.refresh();
    expect(spy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    await studio.pulse();
    expect(spy).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    await studio.pulse();
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe('a server that stops', () => {
  // The bug: the notice came back a second after you dismissed it, for as long as it failed.
  it('says once that the files cannot be read, and again if it fails another time', async () => {
    const { state: read } = host.api;
    const broken = async () => ({ error: 'it cannot be read', status: 500 });
    host.api.state = broken;
    host.disk.rev += 1;
    await studio.pulse();
    expect(studio.toast?.bad).toBe(true);
    await studio.undo();
    await studio.pulse();
    expect(studio.toast).toBeNull();
    host.api.state = read;
    await studio.pulse();
    host.api.state = broken;
    host.disk.rev += 1;
    await studio.pulse();
    expect(studio.toast?.bad).toBe(true);
  });

  it('takes one lost answer for a hiccup and two for a stop, and comes back on its own', async () => {
    host.disk.down = true;
    await studio.pulse();
    expect(studio.stopped).toBe(false);
    await studio.pulse();
    expect(studio.stopped).toBe(true);
    expect(studio.replaced).toBe(false);
    host.disk.down = false;
    await studio.pulse();
    expect(studio.stopped).toBe(false);
  });

  it('knows another run by its token, whose link is not this one', async () => {
    host.disk.token = false;
    await studio.pulse();
    expect(studio.stopped).toBe(true);
    expect(studio.replaced).toBe(true);
  });
});
