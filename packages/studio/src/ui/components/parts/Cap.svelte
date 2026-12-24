<script lang="ts">
  import type { Snippet } from 'svelte';
  import Mark from './Mark.svelte';
  import type { Kind } from '../../logic/work';

  // the head of a part of a list, in sight while its rows go by under it
  interface Props {
    title: string;
    note?: string;
    kind?: Kind;
    children?: Snippet;
  }

  const { title, note = '', kind, children }: Props = $props();
</script>

<div class="cap">
  {#if kind}<Mark {kind} />{/if}
  <h2>{title}</h2>
  <p>{note}</p>
  {@render children?.()}
</div>

<style>
  .cap {
    position: sticky;
    z-index: 1;
    top: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 48px;
    margin-top: -1px;
    padding: 8px var(--pad);
    border-block: 1px solid var(--line);
    background: var(--bg);
  }

  h2 {
    font: 600 14.5px/1.3 var(--sans);
    letter-spacing: 0;
    white-space: nowrap;
  }

  p {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--mute);
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @container studio (max-width: 620px) {
    .cap {
      flex-wrap: wrap;
    }

    p {
      display: none;
    }

    h2 {
      flex: 1;
      white-space: normal;
    }
  }
</style>
