import type { IncomingMessage } from 'node:http';
import type { Before, KeptBefore } from '../project/write';
import { HttpError, badRequest } from '../util/errors';

export type Body = Record<string, unknown>;

const MAX_BODY = 1_000_000;

export async function readJson(req: IncomingMessage): Promise<Body> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'request body too large');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw badRequest('body is not valid JSON');
  }
  // null and an array both pass typeof 'object', and reading .text off them is a 500
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw badRequest('body must be a JSON object');
  }
  return parsed as Body;
}

export function segment(raw: string | undefined, what: string): string {
  let value: string;
  try {
    value = decodeURIComponent(raw ?? '');
  } catch {
    throw badRequest(`the ${what} in the url is not valid percent-encoding`);
  }
  if (!value) throw badRequest(`the url is missing a ${what}`);
  return value;
}

// two fingerprints with a dot between them: nothing else is ever a stamp in the lock
const STAMP = /^[\w-]{8}[.][\w-]{8}$/;
// and one alone is the text an agent approved
const PRINT = /^[\w-]{8}$/;

export const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string') : [];
}

export function localeOf(body: Body): string {
  if (typeof body.locale !== 'string') throw badRequest('body needs a "locale" string');
  return body.locale;
}

// the texts the panel showed, by key: anything that is not a text is a caller that sent none
export function textsOf(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const out: Record<string, string> = Object.create(null);
  for (const [key, text] of Object.entries(value)) if (typeof text === 'string') out[key] = text;
  return out;
}

// the approvals of an agent an undo hands back: anything that is not one is left out
export function printsOf(value: unknown): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const [key, print] of Object.entries(textsOf(value) ?? {})) {
    if (PRINT.test(print)) out[key] = print;
  }
  return out;
}

// what a keep answered, handed back: anything else would write the lock by hand
export function keptBefore(value: unknown): KeptBefore {
  const { stamps, drafts, approved } = (value ?? {}) as Partial<Record<keyof KeptBefore, unknown>>;
  const entries = typeof stamps === 'object' && stamps !== null ? Object.entries(stamps) : [];
  if (!entries.length || !entries.every(([, s]) => typeof s === 'string' && STAMP.test(s))) {
    throw badRequest('undoing needs the "undo" that keeping answered');
  }
  return {
    stamps: stamps as Record<string, string>,
    drafts: strings(drafts),
    approved: printsOf(approved),
  };
}

// what a write answered in `undo`, handed back: a stamp that is not one never reaches the lock
export function beforeOf(value: unknown): Before {
  const { text, draft, stamp, approved } = (value ?? {}) as Partial<Record<keyof Before, unknown>>;
  const fits = (print: unknown, shape: RegExp): print is string | undefined =>
    print === undefined || (typeof print === 'string' && shape.test(print));
  const fine = typeof text === 'string' && typeof draft === 'boolean';
  if (!fine || !fits(stamp, STAMP) || !fits(approved, PRINT)) {
    throw badRequest('undoing needs the "undo" that the write answered');
  }
  return { text, draft, stamp, approved };
}
