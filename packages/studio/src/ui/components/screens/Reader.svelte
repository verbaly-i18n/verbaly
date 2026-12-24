<script lang="ts">
  import { tick } from 'svelte';
  import Editor from '../parts/Editor.svelte';
  import Mark from '../parts/Mark.svelte';
  import Msg from '../parts/Msg.svelte';
  import Place from '../parts/Place.svelte';
  import { handWork } from '../../logic/handoff';
  import { quotedIn } from '../../logic/text';
  import { WORK } from '../../logic/work';
  import type { Run, Studio } from '../../data/studio.svelte';
  import { KIND, LIST, nameOf, READ } from '../../logic/words';

  const { studio, run }: { studio: Studio; run: Run } = $props();

  const total = $derived(run.keys.length);
  const over = $derived(run.at >= total);
  const item = $derived(over ? undefined : studio.item(run.keys[run.at]!, run.locale));
  const name = $derived(nameOf(run.locale));
  const writes = $derived(item?.kind === 'broken' || item?.kind === 'missing');
  const quoted = $derived(quotedIn(item?.why ?? ''));
  const others = $derived(
    (item?.row.cells ?? []).filter(
      (cell) => cell.locale !== run.locale && cell.text && cell.state !== 'broken',
    ),
  );

  let editing: boolean = $state(false);
  let root: HTMLElement | undefined = $state();
  let acts: HTMLElement | undefined = $state();
  let height: number = $state(0);
  // the size a long text came down to, so the buttons stay on screen; none keeps the big one
  let size: number | undefined = $state();
  // past this a text is no longer read at a glance, and it scrolls instead
  const SMALLEST = 16;

  async function fit(): Promise<void> {
    await tick();
    const text = root?.querySelector<HTMLElement>('.text');
    if (!root || !acts || !text) return;
    let px = parseFloat(getComputedStyle(text).fontSize);
    const floor = () => root!.getBoundingClientRect().bottom - 12;
    while (px > SMALLEST && acts.getBoundingClientRect().bottom > floor()) {
      px = Math.max(SMALLEST, px - 2);
      size = px;
      await tick();
    }
  }

  // reading with the keyboard means never scrolling to the buttons, whatever the length
  $effect(() => {
    void [item?.row.key, item?.cell.text, editing, height];
    size = undefined;
    void fit();
  });

  async function go(step: number): Promise<void> {
    studio.step(step);
    editing = false;
    await tick();
    root?.focus();
  }

  // it moves on at once: the mark is written behind, and a text that changed comes back by itself
  function good(): void {
    if (!item || writes) {
      editing = true;
      return;
    }
    if (item.kind !== 'ready') {
      void studio.good(item.row.key);
    }
    void go(1);
  }

  function saved(did: boolean, next: boolean, read: boolean): void {
    if (did) studio.wrote();
    // saved as it was: the same as Enter on the page, counted as good as it was
    if (read && item) void studio.good(item.row.key);
    if (did || read || next) void go(1);
    else {
      editing = false;
      root?.focus();
    }
  }

  function keys(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'escape') studio.leave();
    else if (key === 'enter' && event.target === root) {
      event.preventDefault();
      if (over) studio.leave();
      else good();
    } else if (key === 'e' && item) {
      event.preventDefault();
      editing = true;
    } else if (key === 'arrowright' && !over) void go(1);
    else if (key === 'arrowleft') void go(-1);
  }

  $effect(() => root?.focus({ preventScroll: true }));
</script>

<!-- the section takes the keys: reading is one hand on Enter, and Tab still finds every button -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<section
  class="reader scroll"
  bind:this={root}
  bind:clientHeight={height}
  tabindex="0"
  aria-label={READ.label(name)}
  onkeydown={keys}
>
  <header>
    <button class="btn bare sm" onclick={() => studio.leave()}>{READ.close} <kbd>Esc</kbd></button>
    <b>{name}</b>
    <span class="count">{READ.of(Math.min(run.at + 1, total), total)}</span>
    <span class="track" aria-hidden="true">
      {#if total > 60}
        <i class="whole"><span style="width:{(run.at / total) * 100}%"></span></i>
      {:else}
        {#each run.keys as key, i (key)}
          <i
            data-kind={studio.item(key, run.locale)?.kind}
            class={{ past: i < run.at, here: i === run.at }}
          ></i>
        {/each}
      {/if}
    </span>
  </header>

  <div class="page" aria-live="polite">
    {#if item}
      <div>
        <p class="lang">{nameOf(studio.panel.sourceLocale)}</p>
        <p class="source"><Msg text={item.row.source} locale={studio.panel.sourceLocale} quoted={quoted.source} /></p>
      </div>
      <div>
        <p class="lang">{name}</p>
        {#if editing}
          {#key item.row.key}<Editor {studio} {item} big onDone={saved} />{/key}
        {:else}
          <button
            class={['text', { none: !item.cell.text }]}
            style={size ? `font-size:${size}px` : undefined}
            onclick={() => (editing = true)}
          >
            {#if item.cell.text}
              <Msg
                text={item.cell.text}
                locale={run.locale}
                quoted={quoted.here}
                breaks={item.kind === 'broken' ? item.row.source : undefined}
              />
            {:else}{READ.empty}{/if}
          </button>
        {/if}
        {#if !(editing && writes)}
          <p class="why" data-kind={item.kind}>
            <Mark kind={item.kind} />
            <span><b>{KIND[item.kind]}.</b> {item.why}</span>
          </p>
        {/if}
      </div>
      {#if !editing}
        <div class="acts" bind:this={acts}>
          <button class="btn go" onclick={good}>
            {item.kind === 'missing'
              ? READ.write
              : item.kind === 'broken'
                ? READ.fix
                : item.kind === 'outdated'
                  ? READ.still
                  : READ.good}
            <kbd>Enter</kbd>
          </button>
          {#if !writes}
            <button class="btn" onclick={() => (editing = true)}>{READ.edit} <kbd>E</kbd></button>
          {/if}
          <button class="btn bare" onclick={() => go(1)}>{READ.skip} <kbd>→</kbd></button>
          {#if WORK.includes(item.kind)}
            <button
              class="btn bare hand"
              onclick={() => (studio.handoff = handWork(studio.panel, [item]))}>{LIST.hand}</button
            >
          {/if}
        </div>
      {/if}
      <div class="around">
        {#if others.length}
          <dl>
            {#each others as cell (cell.locale)}
              <div>
                <dt>{nameOf(cell.locale)}</dt>
                <dd><Msg text={cell.text} locale={cell.locale} /></dd>
              </div>
            {/each}
          </dl>
        {/if}
        {#key item.row.key}<Place {studio} row={item.row} />{/key}
      </div>
    {:else}
      <div class="end">
        <h1>{READ.end(name)}</h1>
        <p>{READ.sum(run.kept, run.changed, Math.max(0, total - run.kept - run.changed))}</p>
        {#if run.kept || run.changed}
          <p>{READ.saved(`${studio.panel.dir}/${run.locale}.json`, studio.changes?.git ?? true)}</p>
        {/if}
        <button class="btn go" onclick={() => studio.leave()}>{READ.done} <kbd>Enter</kbd></button>
      </div>
    {/if}
  </div>
</section>

<style>
  .reader {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    height: 100%;
    background: var(--sheet);
  }

  .reader:focus-visible {
    outline: none;
  }

  header {
    position: sticky;
    z-index: 1;
    top: 0;
    display: flex;
    flex: none;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 0 20px;
    background: var(--sheet);
  }

  header b {
    color: var(--ink);
    font-weight: 600;
  }

  .count {
    color: var(--mute);
    font-variant-numeric: tabular-nums;
  }

  .track {
    display: flex;
    flex: 1;
    gap: 3px;
    max-width: 420px;
    margin-inline-start: auto;
  }

  .track i {
    flex: 1;
    height: 6px;
    border-radius: 3px;
    background: var(--kind, var(--tick));
    opacity: 0.45;
  }

  .track .past[data-kind='ready'] {
    background: var(--leaf);
    opacity: 1;
  }

  .track .here {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    opacity: 1;
  }

  .track .whole {
    overflow: hidden;
    background: var(--sunk);
    opacity: 1;
  }

  .whole span {
    display: block;
    height: 100%;
    background: var(--leaf);
  }

  .page {
    display: grid;
    gap: 28px;
    width: min(760px, 100%);
    margin: auto;
    padding: 24px 28px 40px;
  }

  .page > div {
    min-width: 0;
  }

  .lang {
    margin-bottom: 6px;
    color: var(--mute);
    font-size: 13px;
  }

  .source {
    color: var(--body);
    font-size: clamp(17px, 2cqi, 20px);
    line-height: 1.45;
  }

  .text {
    display: block;
    width: calc(100% + 24px);
    margin: 0 -12px;
    padding: 6px 12px;
    border-radius: 12px;
    color: var(--ink);
    font-size: clamp(24px, 3.4cqi, 36px);
    line-height: 1.28;
    letter-spacing: -0.012em;
    text-wrap: pretty;
    cursor: text;
  }

  .text:hover {
    background: var(--sunk);
  }

  .none {
    color: var(--mute);
  }

  .why {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin-top: 14px;
  }

  .why span {
    padding-top: 1px;
  }

  .why b {
    color: var(--kind);
    font-weight: 600;
  }

  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .acts .btn {
    min-height: 44px;
    padding: 0 18px;
    font-size: 14.5px;
  }

  .acts .hand {
    margin-inline-start: auto;
  }

  .around {
    padding-top: 18px;
    border-top: 1px solid var(--line);
  }

  dl {
    display: grid;
    gap: 8px;
    margin-bottom: 14px;
  }

  dl div {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr);
    gap: 12px;
  }

  dt {
    color: var(--mute);
    font-size: 13px;
  }

  .end {
    display: grid;
    gap: 14px;
    justify-items: start;
  }

  .end h1 {
    font-size: clamp(30px, 5cqi, 48px);
  }

  .end p {
    max-width: 46ch;
    font-size: 16px;
  }

  @container studio (max-width: 620px) {
    .track {
      display: none;
    }

    .page {
      padding: 16px 18px 32px;
    }

    .acts .hand {
      margin-inline-start: 0;
    }
  }
</style>
