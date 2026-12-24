<script lang="ts">
  import { tick } from 'svelte';
  import Cap from '../parts/Cap.svelte';
  import Editor from '../parts/Editor.svelte';
  import Msg from '../parts/Msg.svelte';
  import Place from '../parts/Place.svelte';
  import Slice from '../parts/Slice.svelte';
  import type { Studio } from '../../data/studio.svelte';
  import { quotedIn } from '../../logic/text';
  import { sectionsOf, settled, type Item, type Kind } from '../../logic/work';
  import { LIST, nameOf, SECTION } from '../../logic/words';

  const { studio }: { studio: Studio } = $props();

  // how far down a part a search or a tick took somebody: those rows stay drawn
  const reached: Partial<Record<Kind, number>> = $state({});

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
    reached[section.kind] = section.items.findIndex((item) => item.row.key === key);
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
        <p>
          {counts.todo
            ? LIST.todo(counts.todo, counts.total)
            : counts.unread
              ? LIST.waits(counts.unread)
              : LIST.done(counts.total)}
        </p>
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
      {#if counts && counts.total > counts.ready}
        <button class="btn" onclick={() => studio.review(locale)}>{LIST.oneByOne}</button>
      {/if}
      {#if counts?.todo}
        <button class="btn go" onclick={() => studio.hand(locale)}>{LIST.handAll(counts.todo)}</button>
      {/if}
    </div>
  </header>

  {#each sections as { kind, items } (kind)}
    <section data-kind={kind} aria-label={SECTION[kind].title(items.length)}>
      <Cap
        {kind}
        title={SECTION[kind].title(items.length)}
        note={settled(kind) && second(items) ? LIST.second(second(items)) : SECTION[kind].why}
      >
        {#if kind === 'missing' && panel.provider}
          <button class="btn sm bare" disabled={!!studio.job} onclick={() => studio.price(locale)}
            >{LIST.provider}</button
          >
        {:else if kind === 'unread'}
          <button class="btn sm" onclick={() => studio.approveUnread(locale, area)}
            >{LIST.readAll(items.length)}</button
          >
        {:else if settled(kind)}
          <button
            class="btn sm bare"
            aria-expanded={open(kind)}
            onclick={() => (shown[kind] = !shown[kind])}>{open(kind) ? LIST.hide : LIST.show}</button
          >
        {/if}
      </Cap>
      {#if open(kind)}
        <Slice {items} by={(item) => item.row.key} reach={reached[kind]}>
          {#snippet row(item)}
            {const held = $derived(studio.held?.key === item.row.key)}
            {const quoted = $derived(quotedIn(item.why))}
            <li data-row={item.row.key}>
              <div class="source">
                <Msg text={item.row.source} locale={panel.sourceLocale} quoted={quoted.source} />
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
                        quoted={quoted.here}
                        breaks={item.kind === 'broken' ? item.row.source : undefined}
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
          {/snippet}
        </Slice>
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

    --pad: 28px;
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
    .list {
      --pad: 18px;
    }

    header {
      padding: 20px 18px 16px;
    }

    li {
      grid-template-columns: minmax(0, 1fr);
      padding: 12px 18px;
    }

    .source {
      font-size: 13.5px;
    }

    .empty {
      margin-inline: 18px;
    }
  }
</style>
