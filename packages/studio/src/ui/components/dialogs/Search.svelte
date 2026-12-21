<script lang="ts">
  import { onMount } from 'svelte';
  import Dialog from './Dialog.svelte';
  import { marked, search } from '../../logic/model';
  import type { Studio } from '../../data/studio.svelte';
  import { nameOf, SEARCH } from '../../logic/words';

  const { studio }: { studio: Studio } = $props();

  let query: string = $state('');
  let at: number = $state(0);
  let field: HTMLInputElement | undefined = $state();
  let list: HTMLElement | undefined = $state();

  const hits = $derived(search(studio.panel, query));
  const close = () => (studio.searching = false);

  onMount(() => field?.focus());

  function choose(i: number): void {
    const hit = hits[i];
    if (!hit) return;
    close();
    // the language it was found in, the one on screen first, and never the one you write in code
    const { targets } = studio.panel;
    const found = hit.locales.filter((locale) => targets.includes(locale));
    const locale = found.includes(studio.locale) ? studio.locale : (found[0] ?? studio.locale);
    if (locale) studio.open(locale, hit.key);
  }

  function keys(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      // the row takes the focus, and this same Enter would press it and open its editor
      event.preventDefault();
      choose(at);
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step || !hits.length) return;
    event.preventDefault();
    at = (at + step + hits.length) % hits.length;
    list?.children[at]?.scrollIntoView({ block: 'nearest' });
  }
</script>

<Dialog label={SEARCH.label} top onClose={close}>
  <input
    type="text"
    bind:this={field}
    bind:value={query}
    oninput={() => (at = 0)}
    onkeydown={keys}
    placeholder={SEARCH.placeholder}
    aria-label={SEARCH.placeholder}
    role="combobox"
    aria-expanded={hits.length > 0}
    aria-controls="hits"
    aria-activedescendant={hits.length ? `hit-${at}` : undefined}
    autocomplete="off"
    spellcheck="false"
  />
  {#if query.trim()}
    <p class="sr" role="status">{hits.length ? SEARCH.hits(hits.length) : SEARCH.none}</p>
    {#if hits.length}
      <ul id="hits" role="listbox" class="scroll" aria-label={SEARCH.label} bind:this={list}>
        {#each hits as hit, i (hit.key)}
          {const [before, match, after] = $derived(marked(hit.text, query))}
          <!-- the field keeps the focus and takes the keys: an option is what the mouse uses -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            id="hit-{i}"
            role="option"
            tabindex="-1"
            aria-selected={i === at}
            class={{ on: i === at }}
            onclick={() => choose(i)}
            onpointermove={() => (at = i)}
          >
            <span>{before}<mark>{match}</mark>{after}</span>
            <em>{hit.locales.map(nameOf).join(', ')}</em>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="none">{SEARCH.none}</p>
    {/if}
  {/if}
</Dialog>

<style>
  input {
    flex: none;
    width: 100%;
    padding: 17px 20px;
    border: 0;
    background: none;
    color: var(--ink);
    font: 400 18px/1.4 var(--sans);
  }

  input::placeholder {
    color: var(--mute);
    opacity: 1;
  }

  /* the whole sheet is the field: a ring around one line of it would say less */
  input:focus-visible {
    outline: none;
  }

  ul {
    min-height: 0;
    max-height: 420px;
    padding: 6px;
    border-top: 1px solid var(--line);
  }

  li {
    display: flex;
    align-items: baseline;
    gap: 16px;
    padding: 10px 14px;
    border-radius: 10px;
    color: var(--ink);
    font-size: 15px;
    cursor: pointer;
  }

  .on {
    background: var(--sunk);
  }

  li span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  mark {
    border-radius: 3px;
    background: var(--marker);
    color: inherit;
  }

  em {
    flex: none;
    max-width: 45%;
    overflow: hidden;
    color: var(--mute);
    font-size: 13px;
    font-style: normal;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .none {
    padding: 14px 20px 18px;
    border-top: 1px solid var(--line);
    color: var(--mute);
  }
</style>
