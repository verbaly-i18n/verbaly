import { describe, expect, it } from 'vitest';
import { moreOf } from '../../src/ui/browser/overflow';

// ST-22: at half a window the fifth language sat past the edge of the row, and nothing said so
describe('a row that scrolls', () => {
  it('says on which side something does not fit', () => {
    expect(moreOf(0, 397, 397)).toBe('');
    expect(moreOf(0, 397, 474)).toBe('after');
    expect(moreOf(40, 397, 474)).toBe('both');
    expect(moreOf(77, 397, 474)).toBe('before');
  });

  // a browser can land half a pixel short of the end, which is the end
  it('calls the last pixel the edge', () => {
    expect(moreOf(76.5, 397, 474)).toBe('before');
    expect(moreOf(0, 397, 397.6)).toBe('');
  });
});
