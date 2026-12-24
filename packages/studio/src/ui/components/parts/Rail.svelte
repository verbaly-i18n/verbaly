<script lang="ts">
  import { onMount } from 'svelte';
  import Mark from './Mark.svelte';
  import Strip from './Strip.svelte';
  import logo from '../../logo.svg';
  import { edges, type More } from '../../browser/overflow';
  import { choose, otherTheme, readChoice, saveChoice, themeOf, type Theme } from '../../browser/theme';
  import type { Studio } from '../../data/studio.svelte';
  import { projectName } from '../../logic/model';
  import { LIVE, LIVE_SHORT, liveOf, nameOf, NAV, THEME } from '../../logic/words';

  // the way around: the screens, the languages and what Studio is doing. Reading hides it whole
  const { studio, hidden }: { studio: Studio; hidden: boolean } = $props();

  const name = $derived(projectName(studio.panel.root));
  const views = $derived([
    { id: 'home' as const, label: NAV.home, n: 0, bad: false },
    {
      id: 'changes' as const,
      label: NAV.changes,
      n: studio.changed,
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

  onMount(() => {
    const follow = () => (system = media.matches ? 'dark' : 'light');
    media.addEventListener('change', follow);
    return () => media.removeEventListener('change', follow);
  });

  const shortcut = /Mac|iP/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
</script>

<nav class={{ off: hidden }} aria-label={NAV.label}>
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
  <button class="find" aria-label="{NAV.search} {shortcut}" onclick={() => (studio.searching = true)}>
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
    <span>{NAV.search}</span><kbd>{shortcut}</kbd>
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

<style>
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

  nav.off {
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

  /* half a window, next to an editor, is where Studio lives: the rail becomes one row */
  @container studio (max-width: 900px) {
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
