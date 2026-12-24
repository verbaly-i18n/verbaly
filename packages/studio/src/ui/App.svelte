<script lang="ts">
  import { onMount } from 'svelte';
  import AddLanguage from './components/dialogs/AddLanguage.svelte';
  import Ask from './components/dialogs/Ask.svelte';
  import Changes from './components/screens/Changes.svelte';
  import Handoff from './components/dialogs/Handoff.svelte';
  import Home from './components/screens/Home.svelte';
  import List from './components/screens/List.svelte';
  import Rail from './components/parts/Rail.svelte';
  import Reader from './components/screens/Reader.svelte';
  import Search from './components/dialogs/Search.svelte';
  import Setup from './components/screens/Setup.svelte';
  import { projectName } from './logic/model';
  import type { Studio } from './data/studio.svelte';
  import { BILL, DOOR, nameOf, STOPPED, TOAST } from './logic/words';

  const { studio }: { studio: Studio } = $props();

  // how often the files are looked at while somebody has the page in front
  const BEAT = 1000;
  // and how many of those go by between two tries once Studio stopped
  const REST = 5;

  const name = $derived(projectName(studio.panel.root));

  // the tab says what waits for you, which is all you see of it while your agent works
  $effect(() => {
    document.title = `${studio.todo ? `(${studio.todo}) ` : ''}${name} · Verbaly Studio`;
  });

  onMount(() => {
    let beats = 0;
    const look = () => {
      beats += 1;
      if (studio.stopped && beats % REST) return;
      if (document.visibilityState === 'visible') void studio.pulse();
    };
    void studio.start();
    const beat = setInterval(look, BEAT);
    document.addEventListener('visibilitychange', look);
    const back = () => studio.recheck();
    addEventListener('focus', back);
    return () => {
      clearInterval(beat);
      document.removeEventListener('visibilitychange', look);
      removeEventListener('focus', back);
    };
  });

  function keys(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      studio.searching = true;
    }
  }
</script>

<svelte:window onkeydown={keys} />

<div class="app">
  <div class="frame">
    <Rail {studio} hidden={studio.view === 'read'} />

    <main>
      <div class="stage">
        {#if studio.view === 'read' && studio.run}
          <Reader {studio} run={studio.run} />
        {:else if studio.view === 'changes'}
          <Changes {studio} />
        {:else if studio.view === 'setup'}
          <Setup {studio} />
        {:else if studio.view === 'list' && studio.language()}
          {#key studio.locale}<List {studio} />{/key}
        {:else}
          <Home {studio} />
        {/if}
      </div>
    </main>
  </div>

  <div class="toasts" role="status">
    {#if studio.toast}
      {const toast = $derived(studio.toast)}
      <div class={['toast', { bad: toast.bad }]}>
        <p>{toast.text}</p>
        {#if toast.undo}
          <button onclick={() => studio.undo()}>{TOAST.undo}</button>
        {/if}
        <button aria-label={TOAST.dismiss} onclick={() => (studio.toast = null)}>✕</button>
      </div>
    {/if}
  </div>
</div>

{#if studio.searching}<Search {studio} />{/if}
{#if studio.adding}<AddLanguage {studio} />{/if}
{#if studio.handoff}
  <Handoff handoff={studio.handoff} onClose={() => (studio.handoff = null)} />
{/if}
{#if studio.bill}
  <Ask
    title={BILL.title(studio.bill.total, nameOf(studio.bill.locale))}
    why={BILL.why}
    yes={BILL.go(studio.bill.total)}
    no={BILL.cancel}
    onYes={() => studio.translate()}
    onNo={() => (studio.bill = null)}
  />
{/if}
{#if studio.replaced}
  <Ask title={DOOR.old.title} why={DOOR.old.why} />
{:else if studio.stopped}
  <Ask
    title={STOPPED.title}
    why={STOPPED.why}
    code={STOPPED.command}
    yes={STOPPED.copy}
    onYes={() => studio.copy(STOPPED.command)}
  />
{/if}

<style>
  .app {
    container: studio / inline-size;
    position: relative;
    height: 100%;
  }

  /* a container cannot answer its own query, so what turns lives one step in */
  .frame {
    display: flex;
    height: 100%;
  }

  main {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .stage {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .toasts {
    position: absolute;
    z-index: 15;
    bottom: 20px;
    left: 50%;
    max-width: calc(100% - 32px);
    transform: translateX(-50%);
  }

  .toast {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 8px 8px 18px;
    border-radius: 12px;
    background: var(--ink);
    color: var(--sheet);
    box-shadow: var(--lift);
  }

  .toast p {
    padding: 4px 0;
    overflow-wrap: anywhere;
  }

  .toast button {
    flex: none;
    padding: 6px 12px;
    border-radius: 8px;
    font-weight: 600;
  }

  .toast button:hover {
    background: color-mix(in oklab, var(--sheet) 16%, transparent);
  }

  .toast button:focus-visible {
    outline-color: var(--sheet);
    outline-offset: -2px;
  }

  @container studio (max-width: 900px) {
    .frame {
      flex-direction: column;
    }
  }
</style>
