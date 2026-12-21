import type { ExtractResult, Plan } from '../../jobs/actions';
import type { ApproveResult, Before, KeepResult, KeptBefore, PutResult } from '../../project/write';
import type { WriteMessageResult } from '../../project/write';
import type { Changes } from '../../git/changes';
import type { Commit, KeyCommit, PastCommit } from '../../git/history';
import type { Job } from '../../jobs/jobs';
import { ask, type Answer } from './wire';
import type { RawState } from '../logic/model';

// The server's own answers, as types: restated by hand they fell behind what the server sends.
export type Saved = WriteMessageResult;
export type { Before, Changes, Commit, Job, KeptBefore, KeyCommit, PastCommit, Plan };
export type Change = Changes['changes'][number];

export interface Check {
  level: 'ok' | 'warn' | 'error';
  check: string;
  message: string;
  fix?: string;
}

export interface Health {
  ok: boolean;
  entries: Check[];
}

// the texts that were on screen, by key: the server leaves alone one that says something else now
export type Texts = Record<string, string>;

// Everything the panel can ask for, as one object it is handed rather than one it imports.
export interface StudioApi {
  // the mark of the files, cheap enough to ask once a second
  pulse(): Promise<Answer<{ rev: string }>>;
  state(): Promise<Answer<RawState>>;
  health(): Promise<Answer<Health>>;
  changes(): Promise<Answer<Changes>>;
  history(): Promise<Answer<{ commits: PastCommit[] }>>;
  // the texts one commit changed, before and after it
  past(id: string): Promise<Answer<{ changes: Change[] }>>;
  commit(key: string): Promise<Answer<KeyCommit>>;
  // `was` and `source` are what the row showed: another `was` on disk, and nothing is written
  save(
    locale: string,
    key: string,
    text: string,
    was: string,
    source?: string,
  ): Promise<Answer<Saved>>;
  // back to what `undo` says, or to the last commit without it
  restore(locale: string, key: string, was: string, undo?: Before): Promise<Answer<PutResult>>;
  approve(locale: string, texts: Texts): Promise<Answer<ApproveResult>>;
  unapprove(
    locale: string,
    keys: string[],
    byAgent: Record<string, string>,
  ): Promise<Answer<ApproveResult>>;
  // a translation of an older text that still holds, and back with what keeping it answered
  keep(locale: string, texts: Texts, sources: Texts): Promise<Answer<KeepResult>>;
  unkeep(locale: string, undo: KeptBefore): Promise<Answer<KeepResult>>;
  extract(): Promise<Answer<ExtractResult>>;
  // the plan is its own call so that seeing the cost can never start the spending
  plan(locale: string): Promise<Answer<Plan>>;
  translate(locale: string): Promise<Answer<Job>>;
  job(id?: string): Promise<Answer<Job | null>>;
}

export function serverApi(token: string): StudioApi {
  const get = <T>(path: string) => ask<T>(token, path);
  const post = <T>(path: string, body: unknown) => ask<T>(token, path, { method: 'POST', body });
  const part = encodeURIComponent;
  return {
    pulse: () => get('/api/pulse'),
    state: () => get('/api/state'),
    health: () => get('/api/health'),
    changes: () => get('/api/changes'),
    history: () => get('/api/history'),
    past: (id) => get(`/api/history/${part(id)}`),
    commit: (key) => get(`/api/commit/${part(key)}`),
    save: (locale, key, text, was, source) =>
      ask(token, `/api/message/${part(locale)}/${part(key)}`, {
        method: 'PUT',
        body: { text, was, source },
      }),
    restore: (locale, key, was, undo) => post('/api/restore', { locale, key, was, undo }),
    approve: (locale, texts) => post('/api/approve', { locale, keys: Object.keys(texts), texts }),
    unapprove: (locale, keys, byAgent) =>
      post('/api/approve', { locale, keys, byAgent, undo: true }),
    keep: (locale, texts, sources) =>
      post('/api/keep', { locale, keys: Object.keys(texts), texts, sources }),
    unkeep: (locale, undo) => post('/api/keep', { locale, undo }),
    extract: () => ask(token, '/api/extract', { method: 'POST' }),
    plan: (locale) => get(`/api/translate?locale=${part(locale)}`),
    translate: (locale) => post('/api/translate', { locales: [locale] }),
    // without an id it asks what is running, which is how a reloaded page finds its bar again
    job: (id) => get(id ? `/api/job/${part(id)}` : '/api/job'),
  };
}
