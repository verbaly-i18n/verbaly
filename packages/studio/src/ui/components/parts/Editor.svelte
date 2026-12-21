<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { withSlot } from '../../logic/text';
  import { preview } from '../../logic/validate';
  import { EDIT, nameOf } from '../../logic/words';
  import type { Studio } from '../../data/studio.svelte';
  import { READS, type Item } from '../../logic/work';

  interface Props {
    studio: Studio;
    item: Item;
    big?: boolean;
    next?: boolean;
    // read: saved as it was, which reads it where the text asks to be read
    onDone: (saved: boolean, next: boolean, read: boolean) => void;
  }

  const { studio, item, big = false, next = true, onDone }: Props = $props();

  const { locale } = untrack(() => item.cell);
  const { key } = untrack(() => item.row);
  const first = untrack(() => item.cell.text);
  const held = untrack(() => studio.typed(locale, key));
  let draft: string = $state(held?.draft ?? first);
  // the text this one answers to: what the row said when you started, or what you chose over it
  let base: string = $state(held?.base ?? first);
  let over = false;
  let gone = false;
  let saving: boolean = $state(false);
  let refused: string = $state('');
  let field: HTMLTextAreaElement | undefined = $state();

  const live = $derived(preview(item.row.source, draft));
  const problems = $derived(draft.trim() ? live.problems : []);
  const slots = $derived(live.params.filter((param) => param.inSource));
  // an agent wrote it while you were typing: neither text is thrown away without you
  const theirs = $derived(item.cell.text === base ? null : item.cell.text);

  onMount(() => {
    field?.focus();
    field?.setSelectionRange(draft.length, draft.length);
    // closed by a search or the menu and not by you: what you typed waits for this text
    return () => {
      gone = true;
      if (!over && draft !== base) studio.hold(locale, key, { draft, base });
    };
  });

  function close(saved: boolean, goes: boolean, read = false): void {
    over = true;
    // a save that answers after the row closed leaves nothing to hand back, and nowhere to go
    if (gone) studio.typed(locale, key);
    else onDone(saved, goes, read);
  }

  async function commit(): Promise<void> {
    if (saving || problems.length || theirs !== null) return;
    if (draft === base) return close(false, next, READS.includes(item.kind));
    saving = true;
    const said = await studio.save(locale, key, draft, base);
    saving = false;
    // a clash shows by itself: the row now holds the other text
    if (said === null) close(true, next);
    else if (said !== 'clash') refused = said;
    else field?.focus();
  }

  async function insert(name: string): Promise<void> {
    const start = field?.selectionStart ?? draft.length;
    const put = withSlot(draft, start, field?.selectionEnd ?? start, name, locale);
    draft = put.text;
    field?.focus();
    await tick();
    field?.setSelectionRange(put.at, put.at);
  }

  function take(text: string): void {
    draft = text;
    base = text;
    field?.focus();
  }

  function keys(event: KeyboardEvent): void {
    event.stopPropagation();
    // Enter closes the word an input method is composing, and that is not a save
    if (event.isComposing) return;
    if (event.key === 'Escape') close(false, false);
    else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void commit();
    }
  }
</script>

<div class={['editor', { big }]}>
  <textarea
    bind:this={field}
    bind:value={draft}
    rows={big ? 3 : 2}
    lang={locale}
    dir="auto"
    aria-label="{nameOf(locale)}: {item.row.source}"
    aria-invalid={problems.length > 0}
    oninput={() => (refused = '')}
    onkeydown={keys}
  ></textarea>
  {#if theirs !== null}
    <div class="clash" role="alert">
      <p>
        {theirs ? EDIT.clash : EDIT.clashEmpty}
        {#if theirs}<b lang={locale}>{theirs}</b>{/if}
      </p>
      <button class="btn sm" onclick={() => take(theirs)}>{EDIT.use}</button>
      <button
        class="btn sm bare"
        onclick={() => {
          base = theirs;
          field?.focus();
        }}>{EDIT.mine}</button
      >
    </div>
  {/if}
  <p class="bad" role="status">{[...problems, refused].filter(Boolean).join('. ')}</p>
  <div class="bar">
    <button
      class="btn go sm"
      disabled={saving || problems.length > 0 || theirs !== null}
      onclick={commit}>{next ? EDIT.saveNext : EDIT.save} <kbd>Enter</kbd></button
    >
    <button class="btn bare sm" onclick={() => close(false, false)}
      >{EDIT.cancel} <kbd>Esc</kbd></button
    >
    {#each slots as slot (slot.name)}
      <button
        class={['slot', { gone: !slot.inTarget }]}
        aria-label={EDIT.insert(slot.name)}
        onclick={() => void insert(slot.name)}>{slot.inTarget ? '' : '+ '}{slot.name}</button
      >
    {/each}
  </div>
</div>

<style>
  .editor {
    display: grid;
    gap: 8px;
    min-width: 0;
  }

  textarea {
    width: 100%;
    min-width: 0;
    padding: 9px 12px;
    resize: vertical;
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    background: var(--sheet);
    color: var(--ink);
    font: 400 16px/1.5 var(--sans);
  }

  textarea:focus-visible {
    border-color: transparent;
    border-radius: 9px;
    outline: 2px solid var(--leaf);
    outline-offset: 0;
  }

  .big textarea {
    padding: 14px 18px;
    border-radius: 12px;
    font-size: clamp(20px, 2.6cqi, 28px);
    line-height: 1.35;
  }

  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .bad {
    color: var(--broken);
    font-size: 13px;
  }

  .bad::first-letter {
    text-transform: uppercase;
  }

  .bad:empty {
    display: none;
  }

  .clash {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-radius: 9px;
    background: var(--machine-tint);
    color: var(--machine);
    font-size: 13px;
  }

  .clash p {
    flex: 1 1 200px;
  }

  .clash b {
    color: var(--ink);
    font-weight: 600;
  }

  .slot {
    padding: 4px 8px;
    border-radius: 6px;
    background: var(--sunk);
    color: var(--body);
    font: 500 12px/1.4 var(--mono);
  }

  .slot.gone {
    background: var(--broken-tint);
    color: var(--broken);
    box-shadow: inset 0 0 0 1px var(--broken);
  }
</style>
