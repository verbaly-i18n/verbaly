<script lang="ts" module>
  // what opened the first of a chain: one dialog can hand over to another that nobody pressed
  let opener: HTMLElement | null = null;
</script>

<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { Snippet } from 'svelte';

  // the browser's own dialog: it holds the focus and closes with Escape
  interface Props {
    label: string;
    top?: boolean;
    width?: number;
    // a state of the whole page, which nothing in it can close
    modal?: 'closes' | 'stays';
    onClose?: () => void;
    children: Snippet;
  }

  const { label, top = false, width = 620, modal = 'closes', onClose, children }: Props = $props();
  let box: HTMLDialogElement | undefined = $state();

  onMount(() => {
    const dialog = box!;
    const from = document.activeElement as HTMLElement | null;
    if (from && from !== document.body && !from.closest('dialog')) opener = from;
    dialog.showModal();
    return () => {
      dialog.close();
      void tick().then(() => {
        const free = document.activeElement === document.body;
        if (free && !document.querySelector('dialog[open]')) opener?.focus();
      });
    };
  });

  function outside(event: MouseEvent): void {
    if (event.target === box && modal === 'closes') onClose?.();
  }

  function cancel(event: Event): void {
    event.preventDefault();
    if (modal === 'closes') onClose?.();
  }

  // the page under it has keys of its own, and none of them is for whoever is in here
  const hush = (event: KeyboardEvent) => event.stopPropagation();
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={box}
  class={{ top }}
  aria-label={label}
  style="--width:{width}px"
  oncancel={cancel}
  onclick={outside}
  onkeydown={hush}
>
  <div class="box">{@render children()}</div>
</dialog>

<style>
  dialog {
    width: min(var(--width), calc(100% - 32px));
    max-width: none;
    max-height: calc(100% - 32px);
    margin: auto;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 16px;
    background: var(--sheet);
    color: var(--body);
    box-shadow: var(--lift);
  }

  dialog::backdrop {
    background: var(--veil);
  }

  .top {
    margin-top: 72px;
  }

  .box {
    display: flex;
    flex-direction: column;
    max-height: calc(100vh - 34px);
  }
</style>
