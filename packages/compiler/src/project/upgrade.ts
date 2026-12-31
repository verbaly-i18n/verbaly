import { installedPackages, upgradable, upgradeCommand } from '../config/versions';

export interface UpgradeOptions {
  root?: string;
  dryRun?: boolean;
  // runs one command in the project, false when it failed
  run: (command: string) => Promise<boolean>;
}

export interface UpgradeResult {
  // the command of the project's package manager; none when it has nothing of ours to move
  command?: string;
  // packages this project takes from a folder or a repository, which stay where they are
  left: string[];
  ran: boolean;
  ok: boolean;
  before: Record<string, string>;
  after: Record<string, string>;
}

// Verbaly asks nobody which version is out: the package manager does, by its own rules
export async function upgrade(options: UpgradeOptions): Promise<UpgradeResult> {
  const root = options.root ?? process.cwd();
  const command = upgradeCommand(root);
  const before = installedPackages(root);
  const ran = command !== undefined && options.dryRun !== true;
  const ok = !ran || (await options.run(command));
  const after = ran ? installedPackages(root) : before;
  return { command, left: upgradable(root).left, ran, ok, before, after };
}

// what a person reads after it: each package that moved, or that there was nowhere to go
export function formatUpgrade({ before, after }: UpgradeResult): string[] {
  const moved = Object.entries(after).filter(([name, version]) => before[name] !== version);
  return moved.map(([name, version]) => `${name} ${before[name] ?? 'none'} → ${version}`);
}
