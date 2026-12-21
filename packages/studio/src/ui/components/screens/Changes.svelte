<script lang="ts">
  import Change from '../parts/Change.svelte';
  import type { Change as Changed } from '../../data/api';
  import { copyText } from '../../browser/copy';
  import { englishName } from '../../logic/handoff';
  import type { Studio } from '../../data/studio.svelte';
  import { kindOf, type Kind } from '../../logic/work';
  import { CHANGES, LIST, nameOf, TOAST } from '../../logic/words';

  const { studio }: { studio: Studio } = $props();

  const STEP = 60;
  const limits: Record<string, number> = $state({});
  const limit = (locale: string) => limits[locale] ?? STEP;

  const panel = $derived(studio.panel);
  const git = $derived(studio.changes?.git ?? true);
  const since = $derived(studio.changes?.since ?? 'commit');
  const list = $derived(studio.changes?.changes ?? []);
  const sources = $derived(new Map(panel.rows.map((row) => [row.key, row.source])));

  // a text of the source, or one only a translation has, is in no state: it just changed
  function kind({ locale, key }: Changed): Kind | null {
    const cell = studio.cell(locale, key);
    return cell ? kindOf(cell) : null;
  }

  const groups = $derived(
    panel.locales
      .map((locale) => ({
        locale,
        mine: locale === panel.sourceLocale,
        rows: list
          .filter((change) => change.locale === locale)
          .map((change) => ({ change, kind: kind(change) })),
      }))
      .filter((group) => group.rows.length),
  );
  const all = $derived(groups.flatMap((group) => group.rows));
  const broken = $derived(all.filter((row) => row.kind === 'broken').length);
  const unread = $derived(all.filter((row) => row.kind === 'look' || row.kind === 'unread').length);

  const toRead = (rows: { change: Changed; kind: Kind | null }[]) =>
    rows.filter((row) => row.kind === 'look' || row.kind === 'unread').map((row) => row.change.key);

  const names = new Intl.ListFormat('en');
  const quoted = (path: string) => (/[^\w./-]/.test(path) ? `"${path}"` : path);
  const command = $derived(
    [
      `git add ${(studio.changes?.files ?? []).map(quoted).join(' ')}`,
      `git commit -m "${names.format(groups.map((group) => englishName(group.locale)))}: ${list.length} ${list.length === 1 ? 'text' : 'texts'}"`,
    ].join('\n'),
  );

  async function copy(): Promise<void> {
    if (await copyText(command)) studio.say(CHANGES.copied);
    else studio.fail(TOAST.noClipboard);
  }

  const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

  // when, and not a timestamp: a date somebody has to subtract is not an answer
  function when(iso: string): string {
    const days = Math.round((Date.parse(iso) - Date.now()) / 86_400_000);
    if (days > -31) return relative.format(Math.min(days, 0), 'day');
    return days > -365
      ? relative.format(Math.round(days / 30), 'month')
      : relative.format(Math.round(days / 365), 'year');
  }
</script>

<div class="changes scroll">
  <header>
    <div>
      <!-- nothing new is one line, and what you committed is what is left to look at -->
      <h1 class={{ small: !list.length }}>
        {list.length ? CHANGES.title(list.length, since) : CHANGES.none(since)}
      </h1>
      {#if list.length || since === 'start'}
        <p>
          {#if !list.length}{CHANGES.startWhy(git)}
          {:else if broken}
            <b data-kind="broken">{CHANGES.broken(broken)}</b> {CHANGES.brokenWhy(broken, git)}
          {:else if unread}
            <b data-kind="unread">{CHANGES.unread(unread)}</b> {CHANGES.unreadWhy(unread, git)}
          {:else}{CHANGES.fine}{/if}
        </p>
      {/if}
    </div>
    {#if git && list.length}
      <button class={['btn', { go: !broken }]} title={command} onclick={copy}>{CHANGES.copy}</button>
    {/if}
  </header>

  {#each groups as { locale, mine, rows } (locale)}
    {const read = $derived(toRead(rows))}
    <section aria-label={nameOf(locale)}>
      <div class="cap">
        <h2>{nameOf(locale)}</h2>
        <span>{rows.length}{mine ? ` · ${CHANGES.source}` : ''}</span>
        {#if read.length}
          <button class="btn sm" onclick={() => studio.read(locale, read)}
            >{LIST.read(read.length)}</button
          >
        {/if}
      </div>
      <ul>
        {#each rows.slice(0, limit(locale)) as { change, kind: state } (change.key)}
          <Change
            {change}
            source={sources.get(change.key)}
            sourceLocale={panel.sourceLocale}
            {mine}
            kind={state}
          >
            {#snippet acts()}
              {#if !mine && sources.has(change.key)}
                <button
                  class="btn sm bare"
                  aria-label={CHANGES.backIn(change.key, nameOf(locale))}
                  onclick={() => studio.putBack(change)}>{CHANGES.back}</button
                >
              {/if}
            {/snippet}
          </Change>
        {/each}
      </ul>
      {#if rows.length > limit(locale)}
        <button class="btn sm rest" onclick={() => (limits[locale] = limit(locale) + STEP * 2)}
          >{CHANGES.more(rows.length - limit(locale))}</button
        >
      {/if}
    </section>
  {/each}

  {#if git && studio.commits?.length}
    <section class="past" aria-labelledby="past">
      <h2 id="past">{CHANGES.past}</h2>
      <ul>
        {#each studio.commits as commit (commit.id)}
          {const counts = $derived(Object.entries(commit.texts))}
          {const open = $derived(studio.past?.id === commit.id)}
          <li class="commit">
            <div class="line">
              <b>{commit.subject}</b>
              {#if counts.length}
                <button
                  class="btn sm"
                  aria-expanded={open}
                  aria-label={CHANGES.seeIn(commit.subject)}
                  onclick={() => void studio.see(commit.id)}>{open ? LIST.hide : CHANGES.see}</button
                >
              {/if}
            </div>
            <p class="chips">
              {#each counts as [locale, n] (locale)}
                <span class="chip">{CHANGES.texts(n, nameOf(locale))}</span>
              {/each}
              <span class="chip">{commit.author}, {when(commit.date)}</span>
              <code>{commit.sha}</code>
            </p>
            {#if open && studio.past}
              <ul class="opened">
                {#each studio.past.changes as change (`${change.locale} ${change.key}`)}
                  <Change
                    {change}
                    source={sources.get(change.key)}
                    sourceLocale={panel.sourceLocale}
                    mine={change.locale === panel.sourceLocale}
                    label={nameOf(change.locale)}
                  />
                {/each}
              </ul>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  .changes {
    flex: 1;
    min-width: 0;
    height: 100%;
    background: var(--sheet);
    --pad: 28px;
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 36px var(--pad) 26px;
  }

  h1 {
    max-width: 22ch;
    font-size: 30px;
  }

  h1.small {
    max-width: none;
    font-size: 21px;
  }

  header p {
    max-width: 60ch;
    margin-top: 8px;
    font-size: 15px;
  }

  header b {
    color: var(--kind);
    font-weight: 600;
  }

  .cap {
    position: sticky;
    z-index: 1;
    top: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    margin-top: -1px;
    padding: 6px var(--pad);
    border-block: 1px solid var(--line);
    background: var(--bg);
  }

  .cap h2 {
    font: 600 14.5px/1.3 var(--sans);
    letter-spacing: 0;
  }

  .cap span {
    flex: 1;
    color: var(--mute);
  }

  .rest {
    margin: 14px var(--pad) 24px;
  }

  .past {
    padding: 26px var(--pad) 36px;
  }

  .past h2 {
    margin-bottom: 8px;
    font-size: 16px;
  }

  .commit {
    padding: 12px 0;
    border-top: 1px solid var(--line);
  }

  .commit:first-child {
    border-top: 0;
  }

  .line {
    display: flex;
    align-items: baseline;
    gap: 14px;
    max-width: 900px;
  }

  .line b {
    flex: 1;
    min-width: 0;
    font-weight: 500;
    overflow-wrap: anywhere;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
  }

  .chip {
    padding: 2px 10px;
    border: 1px solid var(--line);
    border-radius: 99px;
    color: var(--body);
    font-size: 13px;
  }

  .chips code {
    color: var(--mute);
    font: 400 12px/1.6 var(--mono);
  }

  /* the texts of a commit take the width of the list, as the changes above do */
  .opened {
    margin: 12px calc(var(--pad) * -1) 0;
    border-top: 1px solid var(--line);
  }

  @container studio (max-width: 900px) {
    .changes {
      --pad: 18px;
    }

    header {
      padding: 22px var(--pad) 18px;
    }

    .past {
      padding: 22px var(--pad) 28px;
    }
  }
</style>
