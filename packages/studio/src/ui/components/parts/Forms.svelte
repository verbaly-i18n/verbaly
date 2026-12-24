<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import Bits from './Bits.svelte';
  import { bitsOf, withSlot } from '../../logic/text';
  import {
    emptyPlural,
    readForm,
    slipOf,
    writePlural,
    type Plural,
    type Slip,
  } from '../../logic/plural';
  import { EDIT, nameOf } from '../../logic/words';

  // a plural with no code in it: a line for each number the language tells apart
  interface Props {
    plural: Plural;
    // the message the lines are written back into: the translation or, with none, your text
    message: string;
    // nothing is translated yet: your text lends its lines and none of its words
    blank: boolean;
    locale: string;
    source: string;
    invalid: boolean;
    // the message as it stands, and why it does not say what the lines do
    onWrite: (message: string, slip?: Slip) => void;
  }

  const { plural, message, blank, locale, source, invalid, onWrite }: Props = $props();

  let next: Plural = $state(
    untrack(() => {
      const mine = structuredClone($state.snapshot(plural));
      return blank ? emptyPlural(mine) : mine;
    }),
  );
  let root: HTMLElement | undefined = $state();
  let at: HTMLInputElement | undefined;

  const filled = $derived(next.forms.filter(({ text }) => text.trim()));
  const empty = $derived(next.forms.filter(({ text, key }) => !text.trim() && key !== 'other'));

  onMount(() => {
    const [first] = root?.querySelectorAll('input') ?? [];
    first?.focus();
    first?.setSelectionRange(first.value.length, first.value.length);
  });

  function write(): void {
    const said = writePlural(message, next);
    onWrite(said, slipOf(said, next, locale));
  }

  // a value goes in the line somebody is in
  export async function insert(name: string): Promise<void> {
    const field = at ?? root?.querySelector('input');
    if (!field) return;
    const start = field.selectionStart ?? field.value.length;
    const put = withSlot(field.value, start, field.selectionEnd ?? start, name, locale);
    field.value = put.text;
    // the line hears it as it hears the keyboard, so there is one way in
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    field.focus();
    field.setSelectionRange(put.at, put.at);
  }
</script>

{#snippet line(label: string, value: string, set: (value: string) => void)}
  <label>
    <span>{label}</span>
    <input
      type="text"
      lang={locale}
      dir="auto"
      autocomplete="off"
      placeholder={EDIT.empty}
      aria-label="{label}, {nameOf(locale)}: {source}"
      aria-invalid={invalid}
      {value}
      onfocus={(event) => (at = event.currentTarget)}
      oninput={(event) => {
        set(event.currentTarget.value);
        write();
      }}
    />
  </label>
{/snippet}

<div class="forms" bind:this={root}>
  <p>{EDIT.forms} <code>#</code> {EDIT.hash}</p>
  {#if plural.before}
    {@render line(EDIT.before, next.before, (value) => (next.before = value))}
  {/if}
  {#each next.forms as form (form.key)}
    {@render line(form.label, form.text, (value) => (form.text = value))}
  {/each}
  {#if plural.after}
    {@render line(EDIT.after, next.after, (value) => (next.after = value))}
  {/if}
  {#if filled.length}
    <p class="reads" lang={locale} dir="auto">
      <span lang="en">{EDIT.reads}</span>
      {#each filled as form, i (form.key)}{#if i}<i aria-hidden="true">/</i>{/if}<b
          ><Bits bits={bitsOf(readForm(next, form, locale))} /></b
        >{/each}
    </p>
  {/if}
  {#if filled.length && empty.length}
    <p class="gap" data-kind="missing">{EDIT.gaps(empty.map(({ label }) => label))}</p>
  {/if}
</div>

<style>
  .forms {
    display: grid;
    gap: 8px;
    min-width: 0;
  }

  p {
    color: var(--mute);
    font-size: 13px;
  }

  code {
    color: var(--ink);
  }

  label {
    display: grid;
    grid-template-columns: 88px minmax(0, 1fr);
    gap: 12px;
    align-items: center;
  }

  label span {
    font-variant-numeric: tabular-nums;
  }

  input {
    width: 100%;
    min-height: 40px;
    padding: 0 12px;
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    background: var(--sheet);
    color: var(--ink);
    font: 400 16px/1.4 var(--sans);
  }

  input::placeholder {
    color: var(--missing);
    opacity: 1;
  }

  input:focus-visible {
    border-color: transparent;
    border-radius: 9px;
    outline: 2px solid var(--leaf);
    outline-offset: 0;
  }

  .reads {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 8px;
    font-size: 14px;
  }

  .reads b {
    color: var(--ink);
    font-weight: 500;
  }

  .reads i {
    font-style: normal;
  }

  .gap {
    color: var(--kind);
  }
</style>
