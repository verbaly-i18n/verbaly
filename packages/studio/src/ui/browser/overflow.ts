// A row that scrolls with no bar says, at the edge it fades, that something is past it.
export type More = '' | 'before' | 'after' | 'both';

// a browser can stop half a pixel short of the end, and that is the end
const SLACK = 1;

export function moreOf(left: number, width: number, total: number): More {
  const before = left > SLACK;
  const after = left + width < total - SLACK;
  return before && after ? 'both' : before ? 'before' : after ? 'after' : '';
}

// an attachment: the row and every item in it are watched, since a new language widens it
export const edges = (tell: (more: More) => void) => (row: HTMLElement) => {
  const update = () => tell(moreOf(row.scrollLeft, row.clientWidth, row.scrollWidth));
  const sizes = new ResizeObserver(update);
  const watch = () => {
    sizes.disconnect();
    sizes.observe(row);
    for (const item of row.children) sizes.observe(item);
    update();
  };
  const items = new MutationObserver(watch);
  items.observe(row, { childList: true });
  row.addEventListener('scroll', update, { passive: true });
  watch();
  return () => {
    sizes.disconnect();
    items.disconnect();
    row.removeEventListener('scroll', update);
  };
};
