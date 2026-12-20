import { describe, expect, it } from 'vitest';
import * as studio from '../src/index';

describe('what the package exports', () => {
  // the server is inside on purpose: a script reads --json or the API, and a person the command
  it('is the start both commands call, and nothing else', () => {
    expect(Object.keys(studio)).toEqual(['runStudio']);
  });
});
