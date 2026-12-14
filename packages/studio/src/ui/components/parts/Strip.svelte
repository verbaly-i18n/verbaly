<script lang="ts">
  import { ticksOf, type Area, type Item } from '../../logic/work';
  import { KIND } from '../../logic/words';

  // one tick per text, in the order of your catalog: where the work is, and not only how much
  interface Props {
    items: Item[];
    areas: Area[];
    small?: boolean;
    onPick?: (key: string) => void;
  }

  const { items, areas, small = false, onPick }: Props = $props();

  let width: number = $state(0);
  const crowded = $derived(areas.length > 14);
  const gap = $derived(crowded ? (small ? 0 : 2) : small ? 2 : 7);
  const room = $derived(
    width ? Math.max(1, Math.floor((width - areas.length * gap) / (small ? 3 : 4))) : 0,
  );
  const ticks = $derived(ticksOf(items, areas, room));
  const all = $derived(items.length > 0 && items.every((item) => item.kind === 'ready'));

  const sources = $derived(new Map(items.map(({ row }) => [row.key, row.source])));

  function pick(event: MouseEvent): void {
    const { key } = (event.target as HTMLElement).dataset;
    if (key) onPick?.(key);
  }
</script>

<!-- a shortcut for the mouse: the language and its list say the same to everybody else -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="strip"
  class:small
  class:dense={ticks.length > 90}
  class:all
  aria-hidden="true"
  style="--gap:{gap}px"
  bind:clientWidth={width}
  onclick={pick}
>
  {#each ticks as tick (tick.key)}
    <i
      data-kind={tick.kind}
      data-key={tick.key}
      class:first={tick.first}
      title={small
        ? undefined
        : `${sources.get(tick.key)}\n${KIND[tick.kind]}${tick.more ? `, and ${tick.more} more here` : ''}`}
    ></i>
  {/each}
</div>

<style>
  .strip {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    min-width: 0;
    height: 34px;
    overflow: hidden;
  }

  i {
    flex: 1 1 0;
    min-width: 0;
    height: 34%;
    border-radius: 2px;
    background: var(--kind);
    transition:
      height 0.45s var(--ease),
      background 0.3s;
  }

  i.first {
    margin-inline-start: var(--gap);
  }

  /* the height says how much it matters, so the strip reads without its colours */
  i[data-kind='ready'] {
    background: var(--tick);
  }

  /* whose word it is, and quieter than what still waits for you */
  i[data-kind='agent'] {
    background: color-mix(in srgb, var(--kind) 45%, var(--tick));
  }

  i[data-kind='broken'] {
    height: 100%;
  }

  i[data-kind='missing'] {
    height: 78%;
    background: none;
    box-shadow: inset 0 0 0 1.5px var(--kind);
  }

  i[data-kind='outdated'],
  i[data-kind='look'] {
    height: 64%;
  }

  i[data-kind='unread'] {
    height: 48%;
  }

  .strip:not(.small) i {
    cursor: pointer;
  }

  .strip:not(.small) i:hover {
    filter: brightness(0.72);
  }

  .all i {
    height: 48%;
    background: var(--tick-all);
  }

  .dense {
    gap: 1px;
  }

  .dense i {
    border-radius: 1px;
  }

  /* three pixels are too few for an outline */
  .dense i[data-kind='missing'],
  .small i[data-kind='missing'] {
    background: var(--kind);
    box-shadow: none;
  }

  .small {
    gap: 1px;
    height: 12px;
  }

  .small i {
    border-radius: 1px;
  }
</style>
