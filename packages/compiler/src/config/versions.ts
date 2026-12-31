import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ownVersion, packageManager, readDependencies, readManifest } from './host';
import { warnOnce } from '../util/warn';

// a whole name and nothing after it: upgrade hands these to a shell
const isOurs = (name: string): boolean => /^(?:verbaly|@verbaly\/[a-z-]+)$/.test(name);

// what a registry never answers for: a folder, a tarball, a repository, a workspace of the project
const ELSEWHERE = /^(?:workspace|file|link|portal|patch|git|github|https?|npm)\b|[/\\]/;

// where Node would find it from the project, hoisted to a workspace root or not
function installedVersion(root: string, name: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    const version = readManifest(join(dir, 'node_modules', name))?.version;
    if (typeof version === 'string') return version;
    if (dirname(dir) === dir) return undefined;
  }
}

// the Verbaly packages this project asks for and has; a manager with no node_modules shows none
export function installedPackages(root: string): Record<string, string> {
  const found = Object.keys(readDependencies(root))
    .filter(isOurs)
    .map((name) => [name, installedVersion(root, name)] as const);
  return Object.fromEntries(found.filter((entry): entry is [string, string] => Boolean(entry[1])));
}

// 0.108.2 is of the line 0.108: what comes out of it works together, a fix released apart included
const lineOf = (version: string): [number, number] => {
  const [major = 0, minor = 0] = version.split('.').map((part) => Number.parseInt(part, 10) || 0);
  return [major, minor];
};
const isOlder = (one: string, two: string): boolean => {
  const [a, b] = [lineOf(one), lineOf(two)];
  return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
};

export interface MixedVersions {
  // each package with its version, as a person reads them
  shown: string;
  // the newer package that can ask the runtime for something it does not have yet
  ahead?: string;
}

// thirteen packages, one release: two of them from different ones is a project half moved
export function mixedVersions(installed: Record<string, string>): MixedVersions | undefined {
  const entries = Object.entries(installed);
  const [first] = entries;
  if (!first || entries.every(([, version]) => `${lineOf(version)}` === `${lineOf(first[1])}`)) {
    return undefined;
  }
  const { verbaly } = installed;
  const newer = entries.filter(([, version]) => verbaly && isOlder(verbaly, version));
  return {
    shown: entries.map(([name, version]) => `${name} ${version}`).join(', '),
    ...(newer[0] && { ahead: newer[0].join(' ') }),
  };
}

// said before the bundler stops on a name verbaly does not export, which never says why
export function warnMixedVersions(root: string): void {
  const own = ownVersion();
  const mixed = mixedVersions({
    ...(own !== 'latest' && { '@verbaly/compiler': own }),
    ...installedPackages(root),
  });
  if (!mixed) return;
  const upgrade = upgradeCommand(root);
  warnOnce(
    `your Verbaly packages are from different releases (${mixed.shown}), and they only work ` +
      `together at the same one, so this build can fail: ${upgrade ? `run \`${upgrade}\`` : 'move them to one version'}`,
    `versions:${root}`,
  );
}

// yarn 1 and the ones after it name this another way
function isClassicYarn(root: string): boolean {
  const declared = readManifest(root)?.packageManager;
  const major = typeof declared === 'string' ? /^yarn@(\d+)/.exec(declared)?.[1] : undefined;
  if (major) return major === '1';
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.yarnrc.yml'))) return false;
    if (dirname(dir) === dir) return true;
  }
}

export interface Upgradable {
  names: string[];
  // the ones this project takes from a place of its own, which no registry can move
  left: string[];
}

export function upgradable(root: string): Upgradable {
  const ours = Object.entries(readDependencies(root)).filter(([name]) => isOurs(name));
  // these two write the new version back into the catalog a range points at
  const catalogs = ['pnpm', 'bun'].includes(packageManager(root));
  const stays = (range: string): boolean =>
    ELSEWHERE.test(range) || (range.startsWith('catalog:') && !catalogs);
  return {
    names: ours.filter(([, range]) => !stays(range)).map(([name]) => name),
    left: ours.filter(([, range]) => stays(range)).map(([name]) => name),
  };
}

// all of them in one go: each asks for the others at its own version, so one by one npm refuses
export function upgradeCommand(root: string): string | undefined {
  const { names } = upgradable(root);
  if (names.length === 0) return undefined;
  const list = names.join(' ');
  switch (packageManager(root)) {
    case 'pnpm':
      return `pnpm update --latest ${list}`;
    case 'bun':
      return `bun update --latest ${list}`;
    case 'yarn':
      return isClassicYarn(root) ? `yarn upgrade --latest ${list}` : `yarn up ${list}`;
    case 'npm': {
      // npm writes ^ over an exact version unless it is told to keep it
      const deps = readDependencies(root);
      const exact = names.every((name) => /^\d/.test(deps[name]!)) ? ' --save-exact' : '';
      return `npm install${exact} ${names.map((name) => `${name}@latest`).join(' ')}`;
    }
  }
}
