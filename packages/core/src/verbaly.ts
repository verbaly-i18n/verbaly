import { dateFormats } from './dates';
import { createRuntime, table } from './instance';
import { listFormats } from './lists';
import { numberFormats } from './numbers';
import type { DictionaryInput, Verbaly, VerbalyOptions } from './types';

// in a file of its own: Turbopack keeps a file whole, and this one brings every format with it
export function createVerbaly<const D extends DictionaryInput = DictionaryInput>(
  options: VerbalyOptions<D> = {},
): Verbaly<D> {
  return createRuntime(options, table(numberFormats, dateFormats, listFormats));
}
