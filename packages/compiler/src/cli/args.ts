import { parseArgs } from 'node:util';

const OPTIONS = {
  root: { type: 'string' },
  dir: { type: 'string' },
  source: { type: 'string' },
  locales: { type: 'string' },
  prune: { type: 'boolean' },
  watch: { type: 'boolean' },
  write: { type: 'boolean' },
  json: { type: 'boolean' },
  drafts: { type: 'boolean' },
  outdated: { type: 'boolean' },
  draft: { type: 'boolean' },
  approve: { type: 'boolean' },
  agent: { type: 'boolean' },
  reporter: { type: 'string' },
  model: { type: 'string' },
  locale: { type: 'string' },
  site: { type: 'string' },
  attribute: { type: 'string' },
  base: { type: 'string' },
  'base-url': { type: 'string' },
  redirect: { type: 'boolean' },
  sitemap: { type: 'boolean' },
  clean: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  plurals: { type: 'boolean' },
  format: { type: 'string' },
  out: { type: 'string' },
  missing: { type: 'boolean' },
  overwrite: { type: 'boolean' },
  port: { type: 'string' },
  'no-open': { type: 'boolean' },
  'no-install': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

// one generated key in 64 opens with a dash; --aprove, with two, is a flag written wrong
const DASHED_KEY = /^-\w[\w-]{6}$/;

// -approve has the shape of a key too, and it is a flag somebody wrote wrong
function isKey(arg: string): boolean {
  return DASHED_KEY.test(arg) && !Object.hasOwn(OPTIONS, arg.slice(1));
}

export function parseCli(args: string[]) {
  const keys = args[0] === 'review' && !args.includes('--') ? args.filter(isKey) : [];
  const said = keys.length ? [...args.filter((arg) => !isKey(arg)), '--', ...keys] : args;
  return parseArgs({ args: said, allowPositionals: true, options: OPTIONS });
}

export type CliValues = ReturnType<typeof parseCli>['values'];

// "es, pt" is how a person types a list: a space must not become part of a locale
export function csv(value: string | undefined): string[] | undefined {
  return value
    ?.split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}
