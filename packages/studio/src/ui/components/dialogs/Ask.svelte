<script lang="ts">
  import { onMount } from 'svelte';
  import Dialog from './Dialog.svelte';

  // one question with one answer: the bill before a run, and the command when Studio stopped
  interface Props {
    title: string;
    why: string;
    // none where there is nothing to do in this tab
    yes?: string;
    code?: string;
    no?: string;
    onYes?: () => void;
    onNo?: () => void;
  }

  const { title, why, yes, code, no, onYes, onNo }: Props = $props();

  let go: HTMLButtonElement | undefined = $state();
  onMount(() => go?.focus());
</script>

<Dialog label={title} width={460} modal={onNo ? 'closes' : 'stays'} onClose={onNo}>
  <div class="ask">
    <h2>{title}</h2>
    <p>{why}</p>
    {#if code}<pre>{code}</pre>{/if}
    {#if yes}
      <div>
        <button class="btn go" bind:this={go} onclick={onYes}>{yes}</button>
        {#if no}<button class="btn bare" onclick={onNo}>{no}</button>{/if}
      </div>
    {/if}
  </div>
</Dialog>

<style>
  .ask {
    display: grid;
    gap: 12px;
    justify-items: start;
    padding: 26px 28px;
  }

  h2 {
    font-size: 26px;
  }

  p {
    font-size: 15.5px;
  }

  pre {
    max-width: 100%;
    padding: 10px 14px;
    border-radius: 9px;
    background: var(--sunk);
    color: var(--ink);
    font-size: 14px;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .ask > div {
    display: flex;
    gap: 8px;
    margin-top: 4px;
  }
</style>
