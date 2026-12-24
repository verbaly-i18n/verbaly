<script lang="ts">
  import type { Snippet } from 'svelte';
  import Bits from './Bits.svelte';
  import Msg from './Msg.svelte';
  import type { Change } from '../../data/api';
  import { whyOfText, type Said, type Text } from '../../logic/changes';
  import { changeBits, quotedIn } from '../../logic/text';
  import { CHANGES, nameOf } from '../../logic/words';

  // a text once, with what changed of it in each language beside it, in one line each
  interface Props {
    text: Text;
    sourceLocale: string;
    // the language, where the list around it does not say it
    named?: boolean;
    acts?: Snippet<[Change]>;
  }

  const { text, sourceLocale, named = true, acts }: Props = $props();

  // a new text of yours is on the left already: only one that changed has a before to show
  const rewrote = $derived(text.wrote?.before ? text.wrote : undefined);
  const source = $derived(text.wrote?.now || text.source);
  const why = $derived(whyOfText(text));

  const doubtOf = ({ item }: Said): string =>
    item && (item.kind === 'look' || item.kind === 'agent' || item.kind === 'broken') ? item.why : '';
</script>

{#snippet line(change: Change, quoted?: string[])}
  <!-- a reader that says no struck words hears both texts, whole and one after the other -->
  {#if change.before}
    <span class="sr">{CHANGES.before}: <Msg text={change.before} locale={change.locale} /></span>
    <span class="sr"
      >{CHANGES.now}: {#if change.now}<Msg text={change.now} locale={change.locale} />{:else}{CHANGES.removed}{/if}</span
    >
  {:else}<span class="sr"><Msg text={change.now} locale={change.locale} /></span>{/if}
  <span aria-hidden="true" dir="auto"
    >{#each changeBits(change.before, change.now, change.locale, quoted) as part, i (i)}{#if part.t === 'gone'}<del
          ><Bits bits={part.bits} /></del
        >{:else if part.t === 'new'}<ins><Bits bits={part.bits} /></ins>{:else}<Bits
          bits={part.bits}
        />{/if}{/each}{#if !change.now}<em>{CHANGES.removed}</em>{/if}</span
  >
{/snippet}

<li>
  <div class="source">
    {#if rewrote}<p>{@render line(rewrote)}</p>
    {:else if source}<p>
        <Msg text={source} locale={sourceLocale} quoted={quotedIn(why).source} />
      </p>{/if}
    <code>{text.key}</code>
  </div>
  <div class="said">
    {#each text.said as said (said.change.locale)}
      {const doubt = $derived(doubtOf(said))}
      <div class={['one', { named }]}>
        {#if named}<b>{nameOf(said.change.locale)}</b>{/if}
        <div>
          <p>{@render line(said.change, doubt ? quotedIn(doubt).here : undefined)}</p>
          {#if doubt}<p class="why" data-kind={said.item?.kind}>{doubt}</p>{/if}
        </div>
        {#if acts}<div class="acts">{@render acts(said.change)}</div>{/if}
      </div>
    {/each}
  </div>
</li>

<style>
  li {
    display: grid;
    grid-template-columns: minmax(0, 4fr) minmax(0, 8fr);
    gap: 6px 32px;
    padding: 14px var(--pad);
    border-bottom: 1px solid var(--line);
  }

  .source {
    color: var(--mute);
    font-size: 14.5px;
  }

  code {
    color: var(--mute);
    font: 400 12px/1.6 var(--mono);
    overflow-wrap: anywhere;
  }

  p {
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .one {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 12px;
    align-items: start;
    min-height: 30px;
    color: var(--ink);
    font-size: 15.5px;
    line-height: 1.5;
  }

  .named {
    grid-template-columns: 84px minmax(0, 1fr) auto;
  }

  b {
    padding-top: 2px;
    color: var(--mute);
    font-size: 13px;
    font-weight: 400;
  }

  .why {
    margin-top: 2px;
    color: var(--kind);
    font-size: 13px;
  }

  del {
    color: var(--mute);
    text-decoration-color: var(--broken);
    text-decoration-thickness: 1.5px;
  }

  ins {
    margin: 0 -1px;
    padding: 1px 3px;
    border-radius: 4px;
    background: var(--marker);
    color: var(--ink);
    text-decoration: none;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }

  del + ins {
    margin-inline-start: 5px;
  }

  em {
    margin-inline-start: 8px;
    color: var(--missing);
    font-style: normal;
  }

  /* thirty rows with the same button are thirty buttons to read: it shows on the row in hand */
  .acts {
    opacity: 0;
  }

  .one:hover .acts,
  .acts:focus-within {
    opacity: 1;
  }

  @media (hover: none) {
    .acts {
      opacity: 1;
    }
  }

  @container studio (max-width: 900px) {
    li {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @container studio (max-width: 620px) {
    .named {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 0 8px;
    }

    .named b {
      grid-column: 1 / -1;
    }
  }
</style>
