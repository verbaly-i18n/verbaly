<script lang="ts">
  import { lit, ticksOf, zonesOf, type Area, type Item, type Zone } from '../../logic/work';
  import { KIND, STRIP } from '../../logic/words';

  // one tick per text, in the order of your catalog: where the work is, and not only how much
  interface Props {
    items: Item[];
    areas: Area[];
    small?: boolean;
    // the language, for whoever reaches the strip with the keyboard
    name?: string;
    onPick?: (key: string) => void;
  }

  const { items, areas, small = false, name = '', onPick }: Props = $props();

  let width: number = $state(0);
  let strip: HTMLElement | undefined = $state();
  const crowded = $derived(areas.length > 14);
  const gap = $derived(crowded ? (small ? 0 : 2) : small ? 2 : 7);
  const room = $derived(
    width ? Math.max(1, Math.floor((width - areas.length * gap) / (small ? 3 : 4))) : 0,
  );
  const ticks = $derived(ticksOf(items, areas, room));
  const zones = $derived(zonesOf(ticks));
  const dense = $derived(ticks.length > 90);
  // the space between two ticks of one zone, which each zone keeps out of what it shares
  const inner = $derived(small || dense ? 1 : 2);
  const all = $derived(lit(items));
  const shared = $derived(ticks.some((tick) => tick.fill));

  const sources = $derived(new Map(items.map(({ row }) => [row.key, row.source])));

  // the one stop of the keyboard, and the zone whose label shows
  let at: number = $state(0);
  let hovered: number = $state(-1);
  let focused: number = $state(-1);
  const shown = $derived(hovered >= 0 ? hovered : focused);
  let place: string = $state('');

  // the label sits under its zone, on the side that has room for it
  function show(zone: HTMLElement): void {
    const left = zone.offsetLeft;
    const right = width - left - zone.offsetWidth;
    place = left + zone.offsetWidth / 2 < width / 2 ? `left:${left}px` : `right:${right}px`;
  }

  function hover(index: number, event: PointerEvent): void {
    hovered = index;
    show(event.currentTarget as HTMLElement);
  }

  function focus(index: number, event: FocusEvent): void {
    at = index;
    focused = index;
    show(event.currentTarget as HTMLElement);
  }

  // a tick under the mouse is that text, and Enter on a zone is the one that asks the most there
  function pick(event: MouseEvent, zone: Zone): void {
    const { key } = (event.target as HTMLElement).dataset;
    onPick?.(key ?? zone.worst);
  }

  function walk(event: KeyboardEvent): void {
    const last = zones.length - 1;
    const to =
      event.key === 'ArrowRight'
        ? Math.min(at + 1, last)
        : event.key === 'ArrowLeft'
          ? Math.max(at - 1, 0)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : -1;
    if (to < 0) return;
    event.preventDefault();
    at = to;
    strip?.querySelectorAll<HTMLElement>('.zone')[to]?.focus();
  }

  const title = (key: string, kind: Item['kind'], more: number) =>
    small
      ? undefined
      : `${sources.get(key)}\n${KIND[kind]}${more ? `, and ${more} more here` : ''}`;
</script>

{#snippet marks(zone: Zone)}
  {#each zone.ticks as tick (tick.key)}
    <i data-kind={tick.kind} data-key={tick.key} title={title(tick.key, tick.kind, tick.more)}
      >{#each tick.fill ?? [] as { kind, to } (kind)}<b data-kind={kind} style="height:{to}%"></b
        >{/each}</i
    >
  {/each}
{/snippet}

{#if onPick}
  <div class="held">
    <div
      class={['strip', { dense, all, shared }]}
      role="toolbar"
      tabindex="-1"
      aria-label={STRIP.label(name)}
      style="--gap:{gap}px;--inner:{inner}px"
      bind:clientWidth={width}
      bind:this={strip}
      onkeydown={walk}
    >
      {#each zones as zone, index (zone.name)}
        <button
          class="zone"
          style="flex:{zone.ticks.length} 1 {(zone.ticks.length - 1) * inner}px"
          tabindex={index === Math.min(at, zones.length - 1) ? 0 : -1}
          aria-label={zone.name ? `${zone.name}, ${STRIP.zone(zone.n)}` : STRIP.zone(zone.n)}
          onclick={(event) => pick(event, zone)}
          onpointerenter={(event) => hover(index, event)}
          onpointerleave={() => (hovered = -1)}
          onfocus={(event) => focus(index, event)}
          onblur={() => (focused = -1)}>{@render marks(zone)}</button
        >
      {/each}
    </div>
    {#if zones[shown]}
      {const zone = $derived(zones[shown]!)}
      <span class="tip" style={place} aria-hidden="true"
        >{#if zone.name}<code>{zone.name}</code>{' · '}{/if}{STRIP.zone(zone.n)}</span
      >
    {/if}
  </div>
{:else}
  <div
    class={['strip', { small, dense, all, shared }]}
    aria-hidden="true"
    style="--gap:{gap}px;--inner:{inner}px"
    bind:clientWidth={width}
  >
    {#each zones as zone (zone.name)}
      <span class="zone" style="flex:{zone.ticks.length} 1 {(zone.ticks.length - 1) * inner}px"
        >{@render marks(zone)}</span
      >
    {/each}
  </div>
{/if}

<style>
  .held {
    position: relative;
    min-width: 0;
  }

  .strip {
    display: flex;
    align-items: flex-end;
    gap: calc(var(--inner) + var(--gap));
    min-width: 0;
    height: 34px;
    overflow: hidden;
  }

  .zone {
    display: flex;
    align-items: flex-end;
    gap: var(--inner);
    min-width: 0;
    height: 100%;
    padding: 0;
    border-radius: 3px;
  }

  button.zone {
    cursor: pointer;
  }

  /* the strip clips what leaves it, so the ring of a zone is drawn inside */
  button.zone:focus-visible {
    outline-offset: -2px;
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

  button.zone i:hover {
    filter: brightness(0.72);
  }

  .all i {
    height: 48%;
    background: var(--tick-all);
  }

  /* lit, and still showing where your agent's word is */
  .all i[data-kind='agent'] {
    background: color-mix(in srgb, var(--machine) 55%, var(--tick-all));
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
    height: 12px;
  }

  .small i {
    border-radius: 1px;
  }

  /* many texts in one tick: how much of it is coloured is how many of them wait */
  .shared i,
  .shared i[data-kind] {
    position: relative;
    height: 100%;
    overflow: hidden;
    background: var(--tick);
    box-shadow: none;
  }

  /* the tallest is drawn first, so each shorter one leaves its end in sight */
  .shared b {
    pointer-events: none;
    position: absolute;
    inset: auto 0 0;
    background: var(--kind);
  }

  .shared.all i,
  .shared.all i[data-kind] {
    height: 48%;
    background: var(--tick-all);
  }

  .tip {
    position: absolute;
    z-index: 2;
    top: calc(100% + 6px);
    padding: 4px 10px;
    border-radius: 7px;
    background: var(--ink);
    color: var(--sheet);
    font-size: 13px;
    white-space: nowrap;
    pointer-events: none;
    box-shadow: var(--lift);
  }

  .tip code {
    color: inherit;
    font: 500 12px/1.5 var(--mono);
  }
</style>
