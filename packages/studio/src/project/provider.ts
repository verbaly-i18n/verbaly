import { createRequire } from 'node:module';
import type { ResolvedConfig } from '@verbaly/compiler';

// what the provider the compiler brings asks a project to install
const SDK = '@anthropic-ai/sdk';

// looked for from the compiler, which is who loads it
function installed(name: string): boolean {
  try {
    createRequire(import.meta.resolve('@verbaly/compiler')).resolve(name);
    return true;
  } catch {
    return false;
  }
}

// With neither a provider of its own nor that package, a translation run can only fail.
export const hasProvider = (cfg: ResolvedConfig, has = installed): boolean =>
  typeof cfg.translate.provider === 'function' || has(SDK);
