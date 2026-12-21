<script lang="ts">
  import type { Bit } from '../../logic/text';

  // a message as the visitor sees it: a value is a slot, and a tag is bold, code or a link
  const { bits }: { bits: Bit[] } = $props();
</script>

{#each bits as bit, i (i)}{#if bit.t === 'slot'}<span class="slot">{bit.v}</span
    >{:else if bit.t === 'rich'}<span class={['rich', ...(bit.tones ?? [])]}>{bit.v}</span
    >{:else if bit.t === 'hit'}<mark>{bit.v}</mark>{:else if bit.t === 'or'}<span class="or"
      >{bit.v}</span
    >{:else}{bit.v}{/if}{/each}

<style>
  .slot {
    display: inline-block;
    margin: 0 0.06em;
    padding: 0 0.4em;
    border-radius: 5px;
    background: var(--sunk);
    color: var(--body);
    font: 500 0.82em/1.5 var(--mono);
  }

  .or {
    margin: 0 0.35em;
    color: var(--mute);
  }

  /* a tag Verbaly renders and none of the three below: underlined, as it always was */
  .plain {
    text-decoration: underline;
    text-decoration-color: var(--line-strong);
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
  }

  .bold {
    font-weight: 600;
  }

  .code {
    padding: 0 0.25em;
    border-radius: 4px;
    background: var(--sunk);
    font: 400 0.86em/1.5 var(--mono);
  }

  .link {
    text-decoration: underline;
    text-decoration-color: var(--leaf);
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
  }

  mark {
    background: none;
    color: inherit;
    text-decoration: underline wavy var(--missing) 1.5px;
    text-underline-offset: 4px;
  }
</style>
