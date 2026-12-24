<script lang="ts" generics="T">
  import type { Snippet } from 'svelte';
  import { LIST } from '../../logic/words';

  // a window is a slice: past this many rows a list asks before it draws the rest
  const STEP = 60;

  interface Props {
    items: readonly T[];
    by: (item: T) => string;
    row: Snippet<[T]>;
    // a row somebody is taken to, drawn whatever its place in the list
    reach?: number;
  }

  const { items, by, row, reach = -1 }: Props = $props();

  let asked: number = $state(STEP);
  const limit = $derived(reach < asked ? asked : reach + STEP);
</script>

<ul>
  {#each items.slice(0, limit) as item (by(item))}{@render row(item)}{/each}
</ul>
{#if items.length > limit}
  <button class="btn sm rest" onclick={() => (asked = limit + STEP * 2)}
    >{LIST.more(items.length - limit)}</button
  >
{/if}

<style>
  .rest {
    margin: 14px var(--pad, 28px) 24px;
  }
</style>
