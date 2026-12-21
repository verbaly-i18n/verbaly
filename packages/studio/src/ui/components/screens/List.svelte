<script lang="ts">
  import { tick } from 'svelte';
  import Editor from '../parts/Editor.svelte';
  import Mark from '../parts/Mark.svelte';
  import Msg from '../parts/Msg.svelte';
  import Place from '../parts/Place.svelte';
  import { handTexts } from '../../logic/handoff';
  import type { Studio } from '../../data/studio.svelte';
  import { sectionsOf, settled, type Item, type Kind } from '../../logic/work';
  import { LIST, nameOf, SECTION } from '../../logic/words';

  const { studio }: { studio: Studio } = $props();

  // a window is a slice: past this many rows a part of the list asks before it draws the rest
  const STEP = 60;
  const limits: Partial<Record<Kind, number>> = $state({});
  const limit = (kind: Kind) => limits[kind] ?? STEP;

  let area: string = $state('');
  // what asks nothing of you is folded until you open it
  const shown: Partial<Record<Kind, boolean>> = $state({});
  const open = (kind: Kind) => !settled(kind) || !!shown[kind];
  let compare: boolean = $state(false);
  let body: HTMLElement | undefined = $state();

  const { panel, locale } = $derived(studio);
  const language = $derived(studio.language(locale));
  const counts = $derived(language?.counts);
  const sections = $derived(sectionsOf(language?.items ?? [], area, studio.held));
  const named = $derived(studio.areas.filter((entry) => entry.name));

  const second = (items: Item[]) => items.filter((item) => item.why).length;
  const keysOf = (items: Item[]) => items.map((item) => item.row.key);

  function edit(item: Item | undefined, kind: Kind = 'ready'): void {
    studio.held = item ? { key: item.row.key, kind } : null;
  }

  async function done(item: Item, saved: boolean, next: boolean): Promise<void> {
    const rows = sections.flatMap(({ kind, items }) => items.map((other) => ({ item: other, kind })));
    const after = rows[rows.findIndex((row) => row.item.row.key === item.row.key) + 1];
    const goes = saved && next && after && !settled(after.kind);
    if (goes) edit(after.item, after.kind);
    else edit(undefined);
    await tick();
    if (!goes) rowOf(item.row.key)?.querySelector<HTMLElement>('.text')?.focus();
  }

  const rowOf = (key: string) =>
    body?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`) ?? undefined;

  // up and down walk the texts, so a list is one stop and not a hundred
  function keys(event: KeyboardEvent): void {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const from = event.target as HTMLElement;
    if (!step || !from.classList.contains('text')) return;
    event.preventDefault();
    const all = [...(body?.querySelectorAll<HTMLElement>('.text') ?? [])];
    all[all.indexOf(from) + step]?.focus();
  }

  // a search or a tick points at a row: whatever hides it gives way, and then it scrolls
  $effect(() => {
    const key = studio.focus;
    if (!key) return;
    area = '';
    const all = sectionsOf(language?.items ?? []);
    const section = all.find(({ items }) => items.some((item) => item.row.key === key));
    if (!section) {
      studio.focus = null;
      return;
    }
    shown[section.kind] = true;
    const at = section.items.findIndex((item) => item.row.key === key);
    if (at >= limit(section.kind)) limits[section.kind] = at + STEP;
    void tick().then(() => {
      const row = rowOf(key);
      if (row && body) body.scrollTop = row.offsetTop - body.clientHeight / 2;
      row?.querySelector<HTMLElement>('.text')?.focus({ preventScroll: true });
      studio.focus = null;
    });
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="list scroll" bind:this={body} onkeydown={keys}>
  <header>
    <div>
      <h1>{nameOf(locale)}</h1>
      {#if counts}
        <p>{counts.todo ? LIST.todo(counts.todo, counts.total) : LIST.done(counts.total)}</p>
      {/if}
    </div>
    <div class="go-row">
      {#if named.length > 1}
        <select class="btn" aria-label={LIST.area} bind:value={area}>
          <option value="">{LIST.every}</option>
          {#each named as entry (entry.name)}<option value={entry.name}>{entry.name}</option>{/each}
        </select>
      {/if}
      {#if panel.targets.length > 1}
        <button class="btn" aria-pressed={compare} onclick={() => (compare = !compare)}
          >{LIST.compare}</button
        >
      {/if}
      {#if counts?.todo}
        <button class="btn go" onclick={() => studio.review(locale)}>{LIST.oneByOne}</button>
      {/if}
    </div>
  </header>

  {#each sections as { kind, items } (kind)}
    <section data-kind={kind} aria-label={SECTION[kind].title(items.length)}>
      <div class="cap">
        <Mark {kind} />
        <h2>{SECTION[kind].title(items.length)}</h2>
        <p>{settled(kind) && second(items) ? LIST.second(second(items)) : SECTION[kind].why}</p>
        {#if kind === 'broken' || kind === 'missing'}
          {#if kind === 'missing'}
            <button
              class="btn sm bare"
              disabled={!!studio.job}
              onclick={() => studio.price(locale)}>{LIST.provider}</button
            >
          {/if}
          <button class="btn sm" onclick={() => (studio.handoff = handTexts(panel, items))}
            >{LIST.hand}</button
          >
        {:else if settled(kind)}
          <button
            class="btn sm bare"
            aria-expanded={open(kind)}
            onclick={() => (shown[kind] = !shown[kind])}>{open(kind) ? LIST.hide : LIST.show}</button
          >
          {#if kind === 'agent'}
            <button class="btn sm" onclick={() => studio.read(locale, keysOf(items))}
              >{LIST.read(items.length)}</button
            >
          {/if}
        {:else}
          {#if kind === 'unread'}
            <button class="btn sm bare" onclick={() => studio.approveAll(locale, keysOf(items))}
              >{LIST.readAll}</button
            >
          {/if}
          <button class="btn sm" onclick={() => studio.read(locale, keysOf(items))}
            >{LIST.read(items.length)}</button
          >
        {/if}
      </div>
      {#if open(kind)}
        <ul>
          {#each items.slice(0, limit(kind)) as item (item.row.key)}
            {const held = $derived(studio.held?.key === item.row.key)}
            <li data-row={item.row.key}>
              <div class="source">
                <Msg text={item.row.source} locale={panel.sourceLocale} />
                {#if held}<Place {studio} row={item.row} />{/if}
              </div>
              <div class="target">
                {#if held}
                  <Editor
                    {studio}
                    {item}
                    next={!settled(kind)}
                    onDone={(saved, next, read) => {
                      if (read) void studio.approve(locale, [item.row.key]);
                      void done(item, saved || read, next);
                    }}
                  />
                {:else}
                  <button class={['text', { none: !item.cell.text }]} onclick={() => edit(item, kind)}>
                    {#if item.cell.text}
                      <Msg
                        text={item.cell.text}
                        {locale}
                        source={item.row.source}
                        kind={item.kind}
                        why={item.why}
                      />
                    {:else}{LIST.write}{/if}
                  </button>
                  {#if item.why && kind !== 'missing'}<p class="why">{item.why}</p>{/if}
                  {#if kind === 'outdated'}
                    <button class="btn sm still" onclick={() => studio.keep(locale, item.row.key)}
                      >{LIST.still}</button
                    >
                  {/if}
                {/if}
                {#if compare}
                  <dl>
                    {#each item.row.cells as cell (cell.locale)}
                      {#if cell.locale !== locale}
                        <div>
                          <dt>{cell.locale}</dt>
                          <dd>
                            {#if cell.text}<Msg text={cell.text} locale={cell.locale} />
                            {:else}{LIST.none}{/if}
                          </dd>
                        </div>
                      {/if}
                    {/each}
                  </dl>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
        {#if items.length > limit(kind)}
          <button class="btn sm rest" onclick={() => (limits[kind] = limit(kind) + STEP * 2)}
            >{LIST.more(items.length - limit(kind))}</button
          >
        {/if}
      {/if}
    </section>
  {:else}
    <p class="empty">{LIST.nothingHere}</p>
  {/each}
</div>

<style>
  .list {
    flex: 1;
    min-width: 0;
    height: 100%;
    background: var(--sheet);
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px;
    padding: 28px 28px 20px;
  }

  h1 {
    font-size: 30px;
  }

  header p {
    margin-top: 4px;
    color: var(--mute);
    font-size: 15px;
  }

  .go-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  select {
    max-width: 180px;
    font-family: var(--sans);
    cursor: pointer;
  }

  .cap {
    position: sticky;
    z-index: 1;
    top: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 52px;
    margin-top: -1px;
    padding: 8px 28px;
    border-block: 1px solid var(--line);
    background: var(--bg);
  }

  h2 {
    font: 600 14.5px/1.3 var(--sans);
    letter-spacing: 0;
    white-space: nowrap;
  }

  .cap p {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--mute);
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  li {
    display: grid;
    grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
    gap: 4px 32px;
    padding: 14px 28px;
    border-bottom: 1px solid var(--line);
  }

  .source {
    padding-top: 2px;
    color: var(--mute);
    font-size: 14.5px;
    line-height: 1.55;
  }

  .text {
    display: block;
    width: calc(100% + 16px);
    margin: -3px -8px;
    padding: 3px 8px;
    border-radius: 7px;
    color: var(--ink);
    font-size: 16px;
    line-height: 1.5;
    cursor: text;
  }

  .text:hover {
    background: var(--sunk);
  }

  .none {
    color: var(--missing);
  }

  .why {
    margin-top: 5px;
    color: var(--kind);
    font-size: 13px;
  }

  [data-kind='ready'] .why {
    color: var(--mute);
  }

  .still {
    margin-top: 8px;
  }

  .rest {
    margin: 14px 28px 24px;
  }

  .empty {
    padding: 24px 28px;
    color: var(--mute);
  }

  dl {
    display: grid;
    gap: 4px;
    margin-top: 10px;
    font-size: 14px;
  }

  dl div {
    display: grid;
    grid-template-columns: minmax(26px, auto) minmax(0, 1fr);
    gap: 8px;
  }

  dt {
    color: var(--mute);
    font: 500 12px/1.8 var(--mono);
  }

  @container studio (max-width: 900px) {
    header {
      padding: 20px 18px 16px;
    }

    .cap {
      padding: 8px 18px;
    }

    li {
      grid-template-columns: minmax(0, 1fr);
      padding: 12px 18px;
    }

    .source {
      font-size: 13.5px;
    }

    .rest,
    .empty {
      margin-inline: 18px;
    }
  }

  @container studio (max-width: 620px) {
    .cap {
      flex-wrap: wrap;
    }

    .cap p {
      display: none;
    }

    h2 {
      flex: 1;
      white-space: normal;
    }
  }
</style>
