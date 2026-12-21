import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCatalogs, readCatalog, writeCatalog } from '../src/catalog/catalog';
import { clearDrafts, loadState, parseState, saveState, STATE_FILE } from '../src/catalog/lock';
import {
  outdatedTranslations,
  recordTranslations,
  unreadDrafts,
  updateState,
} from '../src/catalog/state';
import { runCli } from '../src/cli/run';
import { loadConfig, resolveConfig, type ResolvedConfig } from '../src/config/config';
import { writeDrafts } from '../src/exchange/translate';
import { status } from '../src/gate/status';
import { approveAsAgent, formatAgentApproval } from '../src/project/approve';
import { MessageRegistry } from '../src/scan/registry';
import { stableKey } from '../src/util/key';

const EN = { title: 'Welcome back', pay: 'Pay in 30 days', bye: 'See you' };
const ES = { title: 'Bienvenido', pay: 'Paga en 30 días', bye: 'Hasta pronto' };

// a project whose Spanish a machine wrote, with or without the line that lets an agent approve it
function project(
  options: {
    review?: 'person' | 'agent' | null;
    en?: Record<string, string>;
    catalogs?: Record<string, Record<string, string>>;
  } = {},
): ResolvedConfig {
  const { review = 'agent', en = EN, catalogs = { es: ES } } = options;
  const root = mkdtempSync(join(tmpdir(), 'verbaly-approve-'));
  mkdirSync(join(root, 'locales'));
  const locales = Object.keys(catalogs);
  const config = { locales, ...(review && { review }) };
  writeFileSync(join(root, 'verbaly.config.json'), JSON.stringify(config));
  const cfg = resolveConfig({ root, ...config });
  for (const [locale, catalog] of Object.entries({ en, ...catalogs })) {
    writeCatalog(cfg, locale, catalog);
  }
  for (const [locale, catalog] of Object.entries(catalogs)) {
    const entries = Object.entries(catalog).map(([key, text]) => ({ key, text }));
    recordTranslations(cfg, en, [{ locale, entries, draft: true }]);
  }
  return cfg;
}

const approve = (cfg: ResolvedConfig, reads: { key: string; text?: string }[], locale = 'es') =>
  approveAsAgent(cfg, locale, reads, new MessageRegistry());
const unread = (cfg: ResolvedConfig) => unreadDrafts(cfg, loadCatalogs(cfg), loadState(cfg));
// a person read the whole language
const clearAll = (cfg: ResolvedConfig, locale: string): void => {
  const state = loadState(cfg);
  clearDrafts(state.drafts, locale, Object.keys(ES));
  saveState(cfg, state);
};
const lockOf = (cfg: ResolvedConfig) =>
  JSON.parse(readFileSync(join(cfg.root, STATE_FILE), 'utf8')) as Record<string, unknown>;

let log: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  process.exitCode = undefined;
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
});

const output = (spy: { mock: { calls: unknown[][] } }): string =>
  spy.mock.calls.map((call) => call.join(' ')).join('\n');

describe('who reviews, in the config', () => {
  it('is a person until the project says an agent does', () => {
    expect(resolveConfig({}).review).toBe('person');
    expect(resolveConfig({ review: 'agent' }).review).toBe('agent');
    expect(warn).not.toHaveBeenCalled();
  });

  it('a word it does not know lets no agent approve, and is said', () => {
    expect(resolveConfig({ review: 'Agent' as 'agent' }).review).toBe('person');
    expect(output(warn)).toContain(
      'review is "Agent" in your verbaly config, so a person approves',
    );
  });
});

describe('an agent approving what it wrote', () => {
  it('is refused without the line, naming the file the person would change', () => {
    const cfg = project({ review: null });
    expect(() => approve(cfg, [{ key: 'title' }])).toThrow(
      /a person approves translations, not an agent[\s\S]*add "review": "agent" to verbaly\.config\.json/,
    );
    expect(lockOf(cfg)).not.toHaveProperty('approvedByAgent');
  });

  it('leaves the text a draft and writes which words it approved', () => {
    const cfg = project();
    const result = approve(cfg, [{ key: 'title', text: ES.title }, { key: 'bye' }]);
    expect(result).toEqual({
      approved: ['title', 'bye'],
      overDoubts: [],
      held: [],
      changed: [],
      notDrafts: [],
    });
    expect(lockOf(cfg)).toMatchObject({
      version: 1,
      drafts: { es: ['bye', 'pay', 'title'] },
      approvedByAgent: { es: { bye: stableKey(ES.bye), title: stableKey(ES.title) } },
    });
    expect(unread(cfg)).toEqual({ waiting: { es: ['pay'] }, byAgent: { es: ['bye', 'title'] } });
  });

  it('asks a person again for all of it once the line is gone', () => {
    const cfg = project();
    approve(cfg, [{ key: 'title' }, { key: 'pay' }, { key: 'bye' }]);
    expect(unread(cfg).waiting).toEqual({});
    expect(unread({ ...cfg, review: 'person' })).toEqual({
      waiting: { es: ['bye', 'pay', 'title'] },
      byAgent: {},
    });
  });

  it('stops where the catalog no longer holds the words it read', () => {
    const cfg = project();
    const result = approve(cfg, [{ key: 'title', text: 'Bienvenida' }]);
    expect(result).toMatchObject({ approved: [], changed: ['title'] });
    expect(unread(cfg).waiting.es).toContain('title');
  });

  // The project gave the agent the decision: before, a doubt stopped it and waited for a person.
  it('decides over what a signal points at too, and names the doubt it approved over', () => {
    const cfg = project({ catalogs: { es: { ...ES, pay: 'Paga en 60 días' } } });
    const result = approve(cfg, [{ key: 'pay' }, { key: 'title' }]);
    expect(result.approved).toEqual(['pay', 'title']);
    expect(result.overDoubts).toEqual([
      { key: 'pay', reasons: ['the source says "30", this one says "60"'] },
    ]);
    expect(result.held).toEqual([]);
    expect(unread(cfg)).toEqual({ waiting: { es: ['bye'] }, byAgent: { es: ['pay', 'title'] } });
    expect(formatAgentApproval('es', result).join('\n')).toContain(
      '  pay: the source says "30", this one says "60"',
    );
  });

  it('keeps a draft written for an older text, stamped for the one it has now', () => {
    const en = { bio: 'Our story' };
    const cfg = project({ en, catalogs: { es: { bio: 'Historia' } } });
    const now = { bio: 'Our whole story' };
    writeCatalog(cfg, 'en', now);
    const result = approve(cfg, [{ key: 'bio' }]);
    expect(result.approved).toEqual(['bio']);
    expect(result.overDoubts[0]!.reasons).toEqual(['the source text changed after it was written']);
    const shipped = { en: now, es: { bio: 'Historia' } };
    expect(outdatedTranslations(cfg, shipped, loadState(cfg).fingerprints)).toEqual([]);
    expect(unread(cfg).byAgent).toEqual({ es: ['bio'] });
  });

  it('keeps one a person had read, and it is the agent who read it for the new text', () => {
    const cfg = project();
    const state = loadState(cfg);
    clearDrafts(state.drafts, 'es', ['title']);
    saveState(cfg, state);
    writeCatalog(cfg, 'en', { ...EN, title: 'Welcome back!' });
    const result = approve(cfg, [{ key: 'title' }]);
    expect(result).toMatchObject({ approved: ['title'], notDrafts: [] });
    expect(unread(cfg).byAgent).toEqual({ es: ['title'] });
  });

  it('still leaves what cannot render, to be written again', () => {
    const en = { hi: 'Hi {name}' };
    const cfg = project({ en, catalogs: { es: { hi: 'Hola' } } });
    const result = approve(cfg, [{ key: 'hi' }]);
    expect(result).toMatchObject({ approved: [], overDoubts: [] });
    expect(result.held).toEqual([
      { key: 'hi', reasons: ['the translation lost {name}, so the value never reaches the text'] },
    ]);
    expect(formatAgentApproval('es', result).join('\n')).toContain('write it again');
  });

  it('has nothing to approve in a text a person read, or that nobody wrote', () => {
    const cfg = project();
    const state = loadState(cfg);
    clearDrafts(state.drafts, 'es', ['title']);
    saveState(cfg, state);
    const result = approve(cfg, [{ key: 'title' }, { key: 'nope' }, { key: 'toString' }]);
    expect(result.notDrafts).toEqual(['title', 'nope', 'toString']);
  });

  it('refuses a language the project lacks, and the one it is written in', () => {
    const cfg = project();
    expect(() => approve(cfg, [{ key: 'title' }], 'fr')).toThrow(/locale names "fr"/);
    expect(() => approve(cfg, [{ key: 'title' }], 'en')).toThrow(/not a language this project/);
  });
});

describe('an approval is for the words that were read', () => {
  const approved = (): ResolvedConfig => {
    const cfg = project();
    approve(cfg, [{ key: 'title' }, { key: 'bye' }]);
    return cfg;
  };

  it('is gone when the text is written again, even with the same words', () => {
    const cfg = approved();
    writeDrafts(cfg, 'es', [{ key: 'title', text: ES.title }], { overwrite: true });
    expect(unread(cfg)).toEqual({ waiting: { es: ['pay', 'title'] }, byAgent: { es: ['bye'] } });
  });

  it('is gone when somebody edits the catalog by hand, and the next run drops it', () => {
    const cfg = approved();
    writeCatalog(cfg, 'es', { ...readCatalog(cfg, 'es'), title: 'Hola otra vez' });
    expect(unread(cfg).waiting.es).toContain('title');
    updateState(cfg, loadCatalogs(cfg));
    expect(lockOf(cfg).approvedByAgent).toEqual({ es: { bye: stableKey(ES.bye) } });
  });

  it('is kept by a run that changes nothing, and by one that was not shown the language', () => {
    const cfg = approved();
    const before = lockOf(cfg);
    updateState(cfg, loadCatalogs(cfg));
    expect(lockOf(cfg)).toEqual(before);
    updateState(cfg, { en: EN });
    expect(lockOf(cfg)).toEqual(before);
  });

  it('is over once a person approves the text: nothing of the agent stays', () => {
    const cfg = approved();
    const state = loadState(cfg);
    clearDrafts(state.drafts, 'es', ['title', 'bye']);
    saveState(cfg, state);
    expect(lockOf(cfg)).not.toHaveProperty('approvedByAgent');
    expect(parseState(readFileSync(join(cfg.root, STATE_FILE), 'utf8'))).not.toHaveProperty(
      'approvedByAgent',
    );
  });

  it('survives a merge for the translation the catalog holds, and only for that one', () => {
    const cfg = approved();
    const path = join(cfg.root, STATE_FILE);
    const lock = lockOf(cfg) as { approvedByAgent: { es: Record<string, string> } };
    const side = (es: Record<string, string>): string =>
      JSON.stringify({ ...lock, approvedByAgent: { es } });
    const merge = (ours: string, theirs: string): void =>
      writeFileSync(path, `<<<<<<< HEAD\n${ours}\n=======\n${theirs}\n>>>>>>> two\n`);
    const held = { title: stableKey(ES.title) };
    merge(side({ title: stableKey('Otra cosa') }), side(held));
    expect(unread(cfg).byAgent).toEqual({ es: ['title'] });
    merge(side({ title: stableKey('Otra cosa') }), side({ title: stableKey('Y otra') }));
    expect(unread(cfg).byAgent).toEqual({});
  });

  it('skips entries of the wrong shape instead of reading them as data', () => {
    const cfg = project();
    const lock = { ...lockOf(cfg), approvedByAgent: { es: { title: 7, bye: '' }, pt: 'x' } };
    writeFileSync(join(cfg.root, STATE_FILE), JSON.stringify(lock));
    expect(loadState(cfg).approvedByAgent?.es).toEqual({});
    expect(unread(cfg).byAgent).toEqual({});
  });
});

describe('the counts and the gate', () => {
  it('status counts it apart from what waits, and as waiting without the line', () => {
    const cfg = project();
    approve(cfg, [{ key: 'title' }]);
    const { drafts, fingerprints, approvedByAgent } = loadState(cfg);
    const count = (c: ResolvedConfig) =>
      status(c, loadCatalogs(c), new MessageRegistry(), drafts, fingerprints, approvedByAgent)
        .locales[0]!;
    expect(count(cfg)).toMatchObject({ drafts: 2, approvedByAgent: 1 });
    expect(count({ ...cfg, review: 'person' })).toMatchObject({ drafts: 3, approvedByAgent: 0 });
  });

  it('check --drafts takes it where the project says an agent reviews, and only there', async () => {
    const cfg = project();
    approve(cfg, [{ key: 'title' }, { key: 'pay' }, { key: 'bye' }]);
    await runCli(['check', '--root', cfg.root, '--drafts']);
    expect(process.exitCode).toBeUndefined();

    writeFileSync(join(cfg.root, 'verbaly.config.json'), JSON.stringify({ locales: ['es'] }));
    await runCli(['check', '--root', cfg.root, '--drafts']);
    expect(output(error)).toContain('[es] 3 unreviewed: bye, pay, title');
    expect(process.exitCode).toBe(1);
  });
});

describe('verbaly review, with an agent in it', () => {
  it('an agent approves the keys it names, and the answer says no person read them', async () => {
    const cfg = project();
    await runCli(['review', 'title', 'bye', '--root', cfg.root, '--approve', '--agent']);
    expect(output(log)).toContain('es: 2 approved by an agent, and no person has read them');
    expect(output(log)).toContain('[verbaly] 2 translations approved by an agent');
    expect(unread(await loadConfig(cfg.root)).byAgent).toEqual({ es: ['bye', 'title'] });
  });

  it('--agent goes with --approve', async () => {
    const cfg = project();
    await runCli(['review', 'title', '--root', cfg.root, '--agent']);
    expect(output(error)).toContain('--agent goes with --approve');
    expect(process.exitCode).toBe(1);
    expect(lockOf(cfg)).not.toHaveProperty('approvedByAgent');
  });

  // the permission is one line in the config, and after it there is nothing left to ask
  it('an agent approves everything that waits, in every language, with no key named', async () => {
    const cfg = project({ catalogs: { es: { ...ES, pay: 'Paga {x}' }, pt: ES } });
    writeCatalog(cfg, 'en', { ...EN, title: 'Welcome' });
    await runCli(['review', '--root', cfg.root, '--approve', '--agent']);
    expect(output(log)).toContain('[verbaly] 5 translations approved by an agent');
    // one that cannot render still waits, whoever asks
    expect(output(log)).toContain('es: 1 draft not approved, because it cannot render');
    expect(unread(cfg)).toEqual({
      waiting: { es: ['pay'] },
      byAgent: { es: ['bye', 'title'], pt: ['bye', 'pay', 'title'] },
    });
    log.mockClear();
    await runCli(['review', '--root', cfg.root, '--approve', '--agent', '--locale', 'pt']);
    expect(output(log)).toBe('[verbaly] nothing awaiting review ✓');
  });

  it('says nothing of the languages where a named key does not wait, unless it waits in none', async () => {
    const cfg = project({ catalogs: { es: ES, pt: ES } });
    approve(cfg, [{ key: 'title' }], 'pt');
    clearAll(cfg, 'pt');
    const run = (key: string) =>
      runCli(['review', key, '--root', cfg.root, '--approve', '--agent']);
    await run('title');
    expect(output(log)).toContain('es: 1 approved by an agent');
    expect(output(log)).not.toContain('pt:');
    log.mockClear();
    await run('ghost');
    expect(output(log)).toContain('pt: not waiting for review, nothing to approve: ghost');
    expect(output(log)).toContain('[verbaly] 0 translations approved by an agent');
  });

  it('knows an agent by itself: it signs as one, and never as a person', async () => {
    vi.stubEnv('CLAUDECODE', '1');
    const cfg = project();
    await runCli(['review', '--root', cfg.root, '--approve']);
    expect(output(log)).toContain('[verbaly] 3 translations approved by an agent');
    expect(output(log)).not.toContain('marked reviewed');
    expect(unread(cfg).byAgent.es).toHaveLength(3);
    // listing what waits is nobody's signature
    await runCli(['review', '--root', cfg.root]);
    expect(output(log)).toContain('nothing awaiting review');
  });

  it('refuses an agent where a person reviews, and says how that is given', async () => {
    vi.stubEnv('CLAUDECODE', '1');
    const cfg = project({ review: null });
    const run = runCli(['review', '--root', cfg.root, '--approve']);
    await expect(run).rejects.toThrow('a person approves translations, not an agent');
    await expect(run).rejects.toThrow('"review": "agent" to verbaly.config.json');
    expect(unread(cfg).waiting.es).toHaveLength(3);
    // the same words from a person's terminal are a person's
    vi.stubEnv('CLAUDECODE', '');
    await runCli(['review', '--root', cfg.root, '--approve']);
    expect(output(log)).toContain('3 translations marked reviewed ✓');
  });

  it('leaves them out of what waits for a person, and says how many there are', async () => {
    const cfg = project();
    approve(cfg, [{ key: 'title' }, { key: 'bye' }]);
    await runCli(['review', '--root', cfg.root]);
    expect(output(log)).toContain('1 machine translation awaiting review');
    expect(output(log)).not.toContain('Bienvenido');
    expect(output(log)).toContain('2 more translations approved by an agent and read by no person');
  });

  it('a person keeping one of an older text read it, so the approval of the agent is over', async () => {
    const cfg = project();
    approve(cfg, [{ key: 'title' }, { key: 'bye' }]);
    writeCatalog(cfg, 'en', { ...EN, title: 'Welcome back!' });
    await runCli(['review', '--root', cfg.root, '--approve']);
    expect(output(log)).toContain('es: 1 kept for the new source text');
    expect(loadState(cfg).drafts).toEqual({ es: ['bye'] });
  });

  it('a person approving the list leaves them, and approving one by its key is a reading', async () => {
    const cfg = project();
    approve(cfg, [{ key: 'title' }, { key: 'bye' }]);
    await runCli(['review', '--root', cfg.root, '--approve']);
    expect(unread(cfg)).toEqual({ waiting: {}, byAgent: { es: ['bye', 'title'] } });
    log.mockClear();
    await runCli(['review', '--root', cfg.root]);
    expect(output(log)).toContain('nothing awaiting review ✓');
    expect(output(log)).toContain('2 more translations approved by an agent');
    await runCli(['review', 'title', '--root', cfg.root, '--approve']);
    expect(loadState(cfg).drafts).toEqual({ es: ['bye'] });
  });
});

describe('verbaly import --agent', () => {
  const file = (cfg: ResolvedConfig) => {
    const path = join(cfg.root, 'es.csv');
    writeFileSync(path, 'key,source,target\ntitle,Welcome back,Hola\npay,,Paga en 30 días\n');
    return path;
  };
  const fresh = (review: 'agent' | null) => {
    const cfg = project({ review, catalogs: { es: {} } });
    return { cfg, path: file(cfg) };
  };

  it('saves and signs in one step where the project lets an agent approve', async () => {
    const { cfg, path } = fresh('agent');
    await runCli(['import', path, '--root', cfg.root, '--agent']);
    expect(output(log)).toContain('es: +2 imported (draft)');
    expect(output(log)).toContain('es: 2 approved by an agent, and no person has read them');
    expect(unread(cfg)).toEqual({ waiting: {}, byAgent: { es: ['pay', 'title'] } });
  });

  it('leaves them as drafts for a person anywhere else', async () => {
    const { cfg, path } = fresh(null);
    await runCli(['import', path, '--root', cfg.root, '--agent']);
    expect(output(log)).toContain('a person reads them in Verbaly Studio');
    expect(unread(cfg)).toEqual({ waiting: { es: ['pay', 'title'] }, byAgent: {} });
    expect(process.exitCode).toBeUndefined();
  });

  it('writes nothing on a dry run', async () => {
    const { cfg, path } = fresh('agent');
    await runCli(['import', path, '--root', cfg.root, '--agent', '--dry-run']);
    expect(output(log)).toContain('es: +2 would import (draft)');
    expect(unread(cfg)).toEqual({ waiting: {}, byAgent: {} });
  });
});
