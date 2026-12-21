<script lang="ts">
  import Bits from './Bits.svelte';
  import { bitsOf, lostIn, quotedIn } from '../../logic/text';
  import type { Kind } from '../../logic/work';

  interface Props {
    text: string;
    // a screen reader changes its voice with it, and a browser its font and its direction
    locale: string;
    source?: string;
    kind?: Kind;
    why?: string;
  }

  const { text, locale, source, kind, why = '' }: Props = $props();

  const bits = $derived(
    bitsOf(text, kind === 'look' || kind === 'outdated' ? quotedIn(why) : undefined),
  );
  const lost = $derived(kind === 'broken' && source ? lostIn(source, text) : []);
</script>

<span class="msg" lang={locale} dir="auto"
  ><Bits {bits} />{#each lost as name (name)}<del class="gone">{name}</del>{/each}</span
>

<style>
  .msg {
    overflow-wrap: anywhere;
  }

  /* what the translation lost stays in sight, where it should have been */
  .gone {
    display: inline-block;
    margin-inline-start: 0.5em;
    padding: 0 0.4em;
    border-radius: 5px;
    color: var(--broken);
    font: 500 0.82em/1.5 var(--mono);
    box-shadow: inset 0 0 0 1px var(--broken);
  }
</style>
