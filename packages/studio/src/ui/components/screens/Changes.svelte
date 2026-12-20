<script lang="ts">
  import Mark from '../parts/Mark.svelte';
  import Msg from '../parts/Msg.svelte';
  import type { Change } from '../../data/api';
  import { copyText } from '../../browser/copy';
  import { englishName } from '../../logic/handoff';
  import type { Studio } from '../../data/studio.svelte';
  import { diff } from '../../logic/text';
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
  function kind({ locale, key }: Change): Kind | null {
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

  const toRead = (rows: { change: Change; kind: Kind | null }[]) =>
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
      <h1>{list.length ? CHANGES.title(list.length, since) : CHANGES.none(since)}</h1>
      <p>
        {#if !list.length}{since === 'start' ? CHANGES.startWhy(git) : CHANGES.noneWhy}
        {:else if broken}
          <b data-kind="broken">{CHANGES.broken(broken)}</b> {CHANGES.brokenWhy(broken, git)}
        {:else if unread}
          <b data-kind="unread">{CHANGES.unread(unread)}</b> {CHANGES.unreadWhy(unread, git)}
        {:else}{CHANGES.fine}{/if}
      </p>
    </div>
    {#if git && list.length}
      <button class="btn" class:go={!broken} title={command} onclick={copy}>{CHANGES.copy}</button>
    {/if}
  </header>

  {#each groups as { locale, mine, rows } (locale)}
    {@const read = toRead(rows)}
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
          {@const parts = diff(change.before, change.now, locale)}
          <li>
            <div class="of">
              {#if state}<Mark kind={state} />{:else}<span class="blank"></span>{/if}
              <div>
                {#if !mine && sources.has(change.key)}
                  <p>
                    <Msg text={sources.get(change.key) ?? ''} locale={panel.sourceLocale} />
                  </p>
                {/if}
                <code>{change.key}</code>
              </div>
            </div>
            <p class="before" lang={locale} dir="auto">
              <span class="sr">{CHANGES.before}: </span>
              {#if change.before}
                {#each parts.old as part, i (i)}{#if part.t === 'gone'}<del>{part.v}</del
                    >{:else}{part.v}{/if}{/each}
              {:else}<span lang="en">{mine ? CHANGES.wasNew : CHANGES.wasMissing}</span>{/if}
            </p>
            <p class="now" lang={locale} dir="auto">
              <span class="sr">{CHANGES.now}: </span>
              {#if change.now}
                {#each parts.fresh as part, i (i)}{#if part.t === 'new'}<ins>{part.v}</ins
                    >{:else}{part.v}{/if}{/each}
              {:else}<span class="gone" lang="en">{CHANGES.removed}</span>{/if}
            </p>
            <div class="acts">
              {#if !mine && sources.has(change.key)}
                <button
                  class="btn sm bare"
                  aria-label={CHANGES.backIn(change.key, nameOf(locale))}
                  onclick={() => studio.putBack(change)}>{CHANGES.back}</button
                >
              {/if}
            </div>
          </li>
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
    <section class="past">
      <h2>{CHANGES.past}</h2>
      <ul>
        {#each studio.commits as commit (commit.sha)}
          <li>
            <b>{commit.subject}</b><span>{commit.author}, {when(commit.date)}</span><code
              >{commit.sha}</code
            >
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
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 36px 28px 26px;
  }

  h1 {
    max-width: 22ch;
    font-size: 30px;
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
    padding: 6px 28px;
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

  .changes > section:not(.past) li {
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

  .rest {
    margin: 14px 28px 24px;
  }

  .past {
    max-width: 900px;
    padding: 26px 28px 36px;
  }

  .past h2 {
    margin-bottom: 8px;
    font-size: 16px;
  }

  .past li {
    display: flex;
    flex-wrap: wrap;
    gap: 0 18px;
    padding: 6px 0;
  }

  .past b {
    flex: 1 1 260px;
    min-width: 0;
    font-weight: 400;
  }

  .past span {
    color: var(--mute);
  }

  @container studio (max-width: 900px) {
    header {
      padding: 22px 18px 18px;
    }

    .cap {
      padding: 6px 18px;
    }

    .changes > section:not(.past) li {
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

    .past {
      padding: 22px 18px 28px;
    }
  }
</style>
