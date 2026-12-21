<script lang="ts">
  import { onMount } from 'svelte';
  import AddLanguage from './components/dialogs/AddLanguage.svelte';
  import Ask from './components/dialogs/Ask.svelte';
  import Changes from './components/screens/Changes.svelte';
  import Handoff from './components/dialogs/Handoff.svelte';
  import Home from './components/screens/Home.svelte';
  import List from './components/screens/List.svelte';
  import Mark from './components/parts/Mark.svelte';
  import Reader from './components/screens/Reader.svelte';
  import Search from './components/dialogs/Search.svelte';
  import Setup from './components/screens/Setup.svelte';
  import Strip from './components/parts/Strip.svelte';
  import logo from './logo.svg';
  import { copyText } from './browser/copy';
  import { edges, type More } from './browser/overflow';
  import { projectName } from './logic/model';
  import type { Studio } from './data/studio.svelte';
  import { choose, otherTheme, readChoice, saveChoice, themeOf, type Theme } from './browser/theme';
  import { UNREAD } from './logic/work';
  import {
    BILL,
    DOOR,
    LIVE,
    LIVE_SHORT,
    liveOf,
    nameOf,
    NAV,
    NEWS,
    STOPPED,
    THEME,
    TOAST,
  } from './logic/words';

  const { studio }: { studio: Studio } = $props();

  // how often the files are looked at while somebody has the page in front
  const BEAT = 1000;
  // and how many of those go by between two tries once Studio stopped
  const REST = 5;

  const name = $derived(projectName(studio.panel.root));
  const views = $derived([
    { id: 'home' as const, label: NAV.home, n: 0, bad: false },
    {
      id: 'changes' as const,
      label: NAV.changes,
      n: studio.changes?.changes.length ?? 0,
      bad: false,
    },
    {
      id: 'setup' as const,
      label: NAV.setup,
      n:
        studio.panel.undefined.length +
        studio.setupIssues.filter((entry) => entry.level === 'error').length,
      bad: true,
    },
  ]);
  const live = $derived(liveOf(studio));
  // which side of the row of languages hides one, at half a window
  let more: More = $state('');

  const store = () => localStorage;
  const media = matchMedia('(prefers-color-scheme: dark)');
  let system: Theme = $state(media.matches ? 'dark' : 'light');
  let choice = $state(readChoice(store));
  const theme = $derived(themeOf(choice, system));

  function flip(): void {
    choice = choose(otherTheme(theme), system);
    saveChoice(store, choice);
  }

  $effect(() => {
    document.documentElement.dataset.theme = theme;
  });

  // the tab says what waits for you, which is all you see of it while your agent works
  $effect(() => {
    document.title = `${studio.todo ? `(${studio.todo}) ` : ''}${name} · Verbaly Studio`;
  });

  onMount(() => {
    const follow = () => (system = media.matches ? 'dark' : 'light');
    let beats = 0;
    const look = () => {
      beats += 1;
      if (studio.stopped && beats % REST) return;
      if (document.visibilityState === 'visible') void studio.pulse();
    };
    void studio.start();
    const beat = setInterval(look, BEAT);
    media.addEventListener('change', follow);
    document.addEventListener('visibilitychange', look);
    const back = () => studio.recheck();
    addEventListener('focus', back);
    return () => {
      clearInterval(beat);
      media.removeEventListener('change', follow);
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

  async function copyCommand(): Promise<void> {
    if (!(await copyText(STOPPED.command))) studio.fail(TOAST.noClipboard);
  }

  const apple = /Mac|iP/.test(navigator.platform);
</script>

<svelte:window onkeydown={keys} />

<div class="app">
  <div class={['frame', { reading: studio.view === 'read' }]}>
  <nav aria-label={NAV.label}>
    <div class="brand" title={studio.panel.root}>
      <img src={logo} alt="" width="26" height="26" />
      <b>{name}</b>
    </div>
    <button class="theme" aria-label={THEME[otherTheme(theme)]} title={THEME[otherTheme(theme)]} onclick={flip}>
      <svg
        viewBox="0 0 20 20"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <g class={{ off: theme === 'light' }}>
          <circle cx="10" cy="10" r="3.4" />
          <path
            d="M10 2.6v1.6M10 15.8v1.6M2.6 10h1.6M15.8 10h1.6M4.8 4.8l1.1 1.1M14.1 14.1l1.1 1.1M15.2 4.8l-1.1 1.1M5.9 14.1l-1.1 1.1"
          />
        </g>
        <path class={{ off: theme === 'dark' }} d="M16.6 11.9A7 7 0 1 1 8.1 3.4a5.6 5.6 0 0 0 8.5 8.5Z" />
      </svg>
    </button>
    <button class="find" aria-label={NAV.search} onclick={() => (studio.searching = true)}>
      <svg
        viewBox="0 0 16 16"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.4 10.4l3.2 3.2" />
      </svg>
      <span>{NAV.search}</span><kbd>{apple ? '⌘ K' : 'Ctrl K'}</kbd>
    </button>
    <ul class="views">
      {#each views as view (view.id)}
        {const here = $derived(studio.view === view.id)}
        <li>
          <button
            class={{ on: here }}
            aria-current={here ? 'page' : undefined}
            onclick={() => studio.go(view.id)}
          >
            <span>{view.label}</span>
            {#if view.n}
              <em class={{ bad: view.bad }}
                >{view.n}{#if view.bad}<span class="sr"> {NAV.toFix}</span>{/if}</em
              >
            {/if}
          </button>
        </li>
      {/each}
    </ul>
    <h2>{NAV.languages}</h2>
    <ul class="langs" data-more={more} {@attach edges((side) => (more = side))}>
      {#each studio.languages as { locale, items, counts } (locale)}
        {const here = $derived(studio.view === 'list' && studio.locale === locale)}
        <li>
          <button
            class={{ on: here }}
            aria-current={here ? 'page' : undefined}
            onclick={() => studio.open(locale)}
          >
            <span class="row">
              <span>{nameOf(locale)}</span>
              <em>{#if counts.todo}{counts.todo}{:else}<Mark kind="ready" plain />{/if}</em>
            </span>
            <Strip {items} areas={studio.areas} small />
          </button>
        </li>
      {/each}
    </ul>
    <button class="add" aria-label={NAV.add} onclick={() => (studio.adding = true)}>
      <svg
        viewBox="0 0 16 16"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg
      >
      <span>{NAV.add}</span>
    </button>
    <!-- what a machine writes carries its mark and the Glaciar; a stopped Studio, a hollow dot -->
    <p class={['live', live]}>
      {#if live === 'arriving'}<Mark kind="agent" />{:else}<span class="dot" aria-hidden="true"
        ></span>{/if}
      <span class="word">{LIVE[live]}</span><span class="short">{LIVE_SHORT[live] ?? LIVE[live]}</span>
    </p>
  </nav>

  <main>
    {#if studio.view !== 'home'}
      {#each studio.news as news (news.locale)}
        <div class="news" role="status">
          <p><b>{NEWS.wrote(news.keys.length, nameOf(news.locale))}</b></p>
          <button class="btn sm bare" onclick={() => studio.later(news.locale)}>{NEWS.later}</button>
          <button class="btn sm" onclick={() => studio.review(news.locale, UNREAD)}>{NEWS.read}</button>
        </div>
      {/each}
    {/if}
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
    onYes={copyCommand}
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

  nav {
    position: relative;
    display: flex;
    flex: none;
    flex-direction: column;
    width: 232px;
    padding: 14px 12px;
    overflow-y: auto;
    scrollbar-width: none;
    border-inline-end: 1px solid var(--line);
  }

  .reading nav {
    display: none;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 32px;
    padding: 0 44px 0 8px;
    color: var(--ink);
    font-size: 15px;
  }

  .brand img {
    flex: none;
  }

  .brand b {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .theme {
    position: absolute;
    top: 12px;
    right: 12px;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 9px;
    color: var(--mute);
  }

  .theme:hover {
    background: var(--sunk);
    color: var(--ink);
  }

  /* it answers a press, so it turns: the sun and the moon share one place */
  .theme g,
  .theme svg > path {
    transform-origin: 10px 10px;
    transition:
      transform 0.35s var(--ease),
      opacity 0.2s;
  }

  .theme .off {
    opacity: 0;
    transform: rotate(-60deg) scale(0.5);
  }

  .find {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    min-height: 36px;
    margin: 12px 0 14px;
    padding: 0 8px 0 11px;
    border: 1px solid var(--line);
    border-radius: 9px;
    background: var(--sheet);
    color: var(--mute);
    font-size: 13.5px;
  }

  .find:hover {
    border-color: var(--line-strong);
  }

  .find span {
    flex: 1;
    white-space: nowrap;
  }

  .views button,
  .langs button {
    display: block;
    width: 100%;
    padding: 8px 10px;
    border-radius: 9px;
    color: var(--body);
    font-size: 14px;
    font-weight: 500;
  }

  .views button {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .views button:hover,
  .langs button:hover,
  .add:hover {
    background: var(--sunk);
  }

  .views button.on,
  .langs button.on {
    background: var(--sheet);
    color: var(--ink);
    box-shadow: 0 0 0 1px var(--line);
  }

  em {
    color: var(--mute);
    font-style: normal;
    font-variant-numeric: tabular-nums;
  }

  em.bad {
    min-width: 22px;
    padding: 0 6px;
    border-radius: 7px;
    background: var(--broken-tint);
    color: var(--broken);
    font-weight: 600;
    text-align: center;
  }

  h2 {
    margin: 20px 10px 6px;
    color: var(--mute);
    font: 500 13px/1.4 var(--sans);
    letter-spacing: 0;
  }

  .langs {
    display: grid;
    flex: none;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }

  .row {
    display: flex;
    justify-content: space-between;
    margin-bottom: 6px;
  }

  .add {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
    padding: 8px 10px;
    border-radius: 9px;
    color: var(--mute);
  }

  .add:hover {
    color: var(--ink);
  }

  .live {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 24px;
    margin-top: auto;
    padding: 14px 10px 8px;
    color: var(--mute);
    font-size: 13px;
  }

  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--leaf);
  }

  .translating .dot,
  .finding .dot {
    background: var(--machine);
  }

  /* stopped is a shape too, not only a colour */
  .stopped .dot,
  .replaced .dot {
    background: none;
    box-shadow: inset 0 0 0 1.5px var(--mute);
  }

  .arriving {
    color: var(--machine);
  }

  .short {
    display: none;
  }

  .news {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 20px;
    background: var(--machine-tint);
  }

  .news p {
    flex: 1;
    min-width: 0;
  }

  .news b {
    color: var(--machine);
    font-weight: 600;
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

  /* half a window, next to an editor, is where Studio lives: the rail becomes one row */
  @container studio (max-width: 900px) {
    .frame {
      flex-direction: column;
    }

    nav {
      flex-direction: row;
      align-items: center;
      gap: 6px;
      width: auto;
      padding: 8px 12px;
      overflow: visible;
      border-inline-end: 0;
      border-bottom: 1px solid var(--line);
    }

    .brand {
      padding: 0 8px;
    }

    .brand b,
    h2,
    .live .word,
    .add span,
    .find span,
    .find kbd,
    .langs :global(.strip) {
      display: none;
    }

    .theme {
      position: relative;
      top: 0;
      right: 0;
      flex: none;
      order: 5;
    }

    /* Studio still says that it watches, in the row it lives in beside an editor */
    .live {
      flex: none;
      order: 3;
      margin: 0 0 0 auto;
      padding: 0 6px;
      white-space: nowrap;
    }

    .live .short {
      display: inline;
    }

    .find {
      order: 4;
      margin: 0;
      padding: 0 10px;
    }

    .views,
    .langs {
      display: flex;
      gap: 2px;
    }

    .views {
      order: 1;
      padding-inline-end: 6px;
      border-inline-end: 1px solid var(--line);
    }

    .views button {
      gap: 6px;
    }

    .langs {
      flex: 0 1 auto;
      order: 2;
      min-width: 0;
      padding: 2px;
      overflow-x: auto;
      scrollbar-width: none;
    }

    /* a language past the edge, with no bar to say so: the edge fades where one waits */
    .langs[data-more='after'] {
      mask-image: linear-gradient(to right, #000 calc(100% - 32px), transparent);
    }

    .langs[data-more='before'] {
      mask-image: linear-gradient(to left, #000 calc(100% - 32px), transparent);
    }

    .langs[data-more='both'] {
      mask-image: linear-gradient(to right, transparent, #000 32px, #000 calc(100% - 32px), transparent);
    }

    .row {
      gap: 6px;
      margin: 0;
      white-space: nowrap;
    }

    .add {
      order: 2;
      margin: 0;
      padding: 10px;
    }
  }

  @container studio (max-width: 620px) {
    nav {
      flex-wrap: wrap;
      gap: 2px 4px;
    }

    .brand {
      display: none;
    }

    .views {
      padding: 0;
      border: 0;
    }

    .views button,
    .langs button {
      padding-inline: 8px;
    }

    .langs {
      flex: 1 1 60%;
      order: 8;
    }

    .add {
      order: 9;
    }
  }
</style>
