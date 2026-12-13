<script lang="ts">
  import { copyText } from '../../browser/copy';
  import type { Row } from '../../logic/model';
  import type { Studio } from '../../data/studio.svelte';
  import { LIST, TOAST } from '../../logic/words';

  // where a text lives: its key, the files that use it and the commit that last touched it
  const { studio, row }: { studio: Studio; row: Row } = $props();

  const change = $derived(studio.lastChange(row.key));

  async function copy(): Promise<void> {
    if (await copyText(row.key)) studio.say(LIST.copied);
    else studio.fail(TOAST.noClipboard);
  }
</script>

<div class="place">
  <button class="key" title={LIST.copyKey} onclick={copy}>{row.key}</button>
  <p>
    {#if row.origins.length}
      {LIST.usedIn} <code>{row.origins.slice(0, 4).join(', ')}</code>{row.origins.length > 4
        ? ` +${row.origins.length - 4}`
        : ''}
    {:else}{studio.panel.scanning ? LIST.noFiles : LIST.scanOff}{/if}
  </p>
  {#await change then found}
    {#if found?.commit}
      <p title={found.commit.sha}>{LIST.last(found.commit.subject, found.commit.author)}</p>
    {/if}
  {/await}
</div>

<style>
  .place {
    display: grid;
    gap: 2px;
    justify-items: start;
    margin-top: 8px;
    color: var(--mute);
    font-size: 12.5px;
    line-height: 1.55;
  }

  .place p {
    overflow-wrap: anywhere;
  }

  .key,
  code {
    font: 400 12px/1.6 var(--mono);
    overflow-wrap: anywhere;
  }

  .key {
    min-height: 24px;
  }

  .key:hover {
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
