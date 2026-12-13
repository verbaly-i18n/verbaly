<script lang="ts">
  import { onMount } from 'svelte';
  import Dialog from './Dialog.svelte';
  import { handLanguage, languagesFor } from '../../logic/handoff';
  import type { Studio } from '../../data/studio.svelte';
  import { ADD, NAV } from '../../logic/words';

  const { studio }: { studio: Studio } = $props();

  let query: string = $state('');
  let field: HTMLInputElement | undefined = $state();

  const found = $derived(languagesFor(query, studio.panel.locales));
  const close = () => (studio.adding = false);

  onMount(() => field?.focus());

  function pick(locale: string): void {
    close();
    studio.handoff = handLanguage(studio.panel, locale);
  }

  function keys(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing || !found[0]) return;
    // the next dialog opens on its button, and this same Enter would press it
    event.preventDefault();
    pick(found[0].locale);
  }
</script>

<Dialog label={NAV.add} top width={520} onClose={close}>
  <input
    type="text"
    bind:this={field}
    bind:value={query}
    onkeydown={keys}
    placeholder={ADD.placeholder}
    aria-label={ADD.placeholder}
    autocomplete="off"
    spellcheck="false"
  />
  <ul>
    {#each found as offer (offer.locale)}
      <li>
        <button onclick={() => pick(offer.locale)}>
          <b lang={offer.locale}>{offer.own}</b><span>{offer.name}</span><code>{offer.locale}</code>
        </button>
      </li>
    {:else}
      <li class="none">{ADD.none}</li>
    {/each}
  </ul>
  <p>{ADD.why}</p>
</Dialog>

<style>
  input {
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

  input:focus-visible {
    outline: none;
  }

  ul {
    padding: 6px;
    border-top: 1px solid var(--line);
  }

  button {
    display: flex;
    align-items: baseline;
    gap: 12px;
    width: 100%;
    padding: 10px 14px;
    border-radius: 10px;
  }

  button:hover,
  button:focus-visible {
    background: var(--sunk);
  }

  button:focus-visible {
    outline-offset: -2px;
  }

  b {
    color: var(--ink);
    font-weight: 500;
  }

  span {
    flex: 1;
    color: var(--mute);
  }

  code {
    color: var(--mute);
    font-size: 12.5px;
  }

  p,
  .none {
    padding: 12px 20px 16px;
    color: var(--mute);
    font-size: 13.5px;
  }

  p {
    border-top: 1px solid var(--line);
  }
</style>
