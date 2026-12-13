<script lang="ts">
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
  >{#each bits as { t, v }, i (i)}{#if t === 'slot'}<span class="slot">{v}</span
      >{:else if t === 'rich'}<u>{v}</u>{:else if t === 'hit'}<mark>{v}</mark
      >{:else if t === 'or'}<span class="or">{v}</span>{:else}{v}{/if}{/each}{#each lost as name (name)}<del
      class="slot gone">{name}</del
    >{/each}</span
>

<style>
  .msg {
    overflow-wrap: anywhere;
  }

  .slot {
    display: inline-block;
    margin: 0 0.06em;
    padding: 0 0.4em;
    border-radius: 5px;
    background: var(--sunk);
    color: var(--body);
    font: 500 0.82em/1.5 var(--mono);
  }

  /* what the translation lost stays in sight, where it should have been */
  .slot.gone {
    margin-inline-start: 0.5em;
    background: none;
    color: var(--broken);
    box-shadow: inset 0 0 0 1px var(--broken);
  }

  .or {
    margin: 0 0.35em;
    color: var(--mute);
  }

  u {
    text-decoration-color: var(--line-strong);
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
