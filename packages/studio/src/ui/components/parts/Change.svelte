<script lang="ts">
  import type { Snippet } from 'svelte';
  import Bits from './Bits.svelte';
  import Mark from './Mark.svelte';
  import Msg from './Msg.svelte';
  import type { Change } from '../../data/api';
  import { diff, partBits } from '../../logic/text';
  import type { Kind } from '../../logic/work';
  import { CHANGES } from '../../logic/words';

  // one text before and now, word by word: what Changes lists, and what a past commit opens
  interface Props {
    change: Change;
    // the text you wrote, when this is a translation of it
    source?: string;
    sourceLocale: string;
    // a text of the source itself: new where a translation would be missing
    mine: boolean;
    kind?: Kind | null;
    // the language, where the list around it does not say it
    label?: string;
    acts?: Snippet;
  }

  const { change, source, sourceLocale, mine, kind = null, label, acts }: Props = $props();

  const parts = $derived(diff(change.before, change.now, change.locale));
  const old = $derived(partBits(parts.old));
  const fresh = $derived(partBits(parts.fresh));
</script>

<li>
  <div class="of">
    {#if kind}<Mark {kind} />{:else}<span class="blank"></span>{/if}
    <div>
      {#if label}<p class="label">{label}</p>{/if}
      {#if !mine && source}<p><Msg text={source} locale={sourceLocale} /></p>{/if}
      <code>{change.key}</code>
    </div>
  </div>
  <p class="before" lang={change.locale} dir="auto">
    <span class="sr">{CHANGES.before}: </span>
    {#if change.before}
      {#each old as part, i (i)}{#if part.t === 'gone'}<del><Bits bits={part.bits} /></del
          >{:else}<Bits bits={part.bits} />{/if}{/each}
    {:else}<span lang="en">{mine ? CHANGES.wasNew : CHANGES.wasMissing}</span>{/if}
  </p>
  <p class="now" lang={change.locale} dir="auto">
    <span class="sr">{CHANGES.now}: </span>
    {#if change.now}
      {#each fresh as part, i (i)}{#if part.t === 'new'}<ins><Bits bits={part.bits} /></ins
          >{:else}<Bits bits={part.bits} />{/if}{/each}
    {:else}<span class="gone" lang="en">{CHANGES.removed}</span>{/if}
  </p>
  <div class="acts">{@render acts?.()}</div>
</li>

<style>
  li {
    display: grid;
    grid-template-columns: minmax(0, 4fr) minmax(0, 4fr) minmax(0, 4fr) 92px;
    gap: 6px 24px;
    padding: 14px 28px;
    border-bottom: 1px solid var(--line);
  }

  .of {
    display: flex;
    gap: 12px;
    color: var(--mute);
    font-size: 14.5px;
  }

  .of > div {
    min-width: 0;
  }

  .label {
    color: var(--body);
    font-weight: 500;
  }

  .blank {
    flex: none;
    width: 24px;
  }

  code {
    color: var(--mute);
    font: 400 12px/1.6 var(--mono);
    overflow-wrap: anywhere;
  }

  .before,
  .now {
    min-width: 0;
    font-size: 15.5px;
    line-height: 1.5;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .before,
  .gone {
    color: var(--mute);
  }

  .now {
    color: var(--ink);
  }

  del {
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

  .acts {
    display: flex;
    align-items: flex-start;
    justify-content: flex-end;
  }

  @container studio (max-width: 900px) {
    li {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
      padding: 14px 18px;
    }

    .before,
    .now {
      margin-inline-start: 36px;
    }

    .acts {
      justify-content: flex-start;
      margin-inline-start: 26px;
    }
  }
</style>
