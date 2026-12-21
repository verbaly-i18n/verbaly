<script lang="ts">
  import { onMount } from 'svelte';
  import Dialog from './Dialog.svelte';
  import { copyText } from '../../browser/copy';
  import type { Handoff } from '../../logic/handoff';
  import { HAND, TOAST } from '../../logic/words';

  // the request, in full and before it goes anywhere: what leaves Studio is what you paste
  const { handoff, onClose }: { handoff: Handoff; onClose: () => void } = $props();

  let said: string = $state('');
  let go: HTMLButtonElement | undefined = $state();

  onMount(() => go?.focus());

  async function copy(): Promise<void> {
    said = (await copyText(handoff.text)) ? HAND.copied : TOAST.noClipboard;
  }
</script>

<Dialog label={handoff.title} width={660} {onClose}>
  <div class="hand">
    <h2>{handoff.title}</h2>
    <p>{HAND.why}</p>
    <!-- it scrolls, so the keyboard has to reach it -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <pre class="scroll" tabindex="0">{handoff.text}</pre>
    <div>
      <button class="btn go" bind:this={go} onclick={copy}
        >{said === HAND.copied ? HAND.copied : HAND.copy}</button
      >
      <button class="btn bare" onclick={onClose}>{HAND.close}</button>
      <span role="status" class={{ sr: said === HAND.copied }}>{said}</span>
    </div>
  </div>
</Dialog>

<style>
  .hand {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
    padding: 22px 24px;
  }

  h2 {
    font-size: 21px;
  }

  p {
    max-width: 62ch;
  }

  pre {
    flex: 1;
    min-height: 80px;
    max-height: 46vh;
    padding: 14px 16px;
    border-radius: 10px;
    background: var(--sunk);
    color: var(--body);
    font-size: 12.5px;
    line-height: 1.6;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .hand > div {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  span {
    color: var(--broken);
    font-size: 13px;
  }
</style>
