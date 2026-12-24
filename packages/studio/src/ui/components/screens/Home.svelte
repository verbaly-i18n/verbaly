<script lang="ts">
  import Mark from '../parts/Mark.svelte';
  import Strip from '../parts/Strip.svelte';
  import type { Studio } from '../../data/studio.svelte';
  import { handPermission } from '../../logic/handoff';
  import { fitsName, worstFirst } from '../../logic/work';
  import { HOME, LIST, LIVE, nameOf, NAV, partsOf } from '../../logic/words';

  const { studio }: { studio: Studio } = $props();

  const panel = $derived(studio.panel);
  const total = $derived(panel.rows.length);
  const behind = $derived(studio.languages.filter(({ counts }) => counts.todo).length);
  // a catalog nobody can read is a language too: one broken file is not "no other language yet"
  const alone = $derived(!panel.targets.length && !panel.unreadable.length);
  const title = $derived(
    !total
      ? HOME.empty
      : alone
        ? HOME.single(total, nameOf(panel.sourceLocale))
        : studio.todo
          ? HOME.todo(studio.todo, behind)
          : HOME.ready,
  );
  const lost = $derived(panel.undefined);
  const worse = $derived(studio.toFix);
  const notes = $derived(panel.problems.length + lost.length + studio.unreadCount > 0);

  // past these a line for each no longer fits a window, and the ready ones share one
  const FEW = 6;
  const sorted = $derived(
    [...studio.languages].sort((a, b) => worstFirst(a.counts, b.counts)),
  );
  const many = $derived(sorted.length > FEW);
  const done = $derived(many ? sorted.filter(({ counts }) => !counts.todo && !counts.unread) : []);
  const names = new Intl.ListFormat('en');

  let width: number = $state(0);
  const crowded = $derived(studio.areas.length > 14);

  const fileOf = (scope: string) => (panel.locales.includes(scope) ? `${scope}.json` : scope);
  const plain = (message: string) => message.replace(/^\[verbaly\] /, '');
</script>

<div class="home scroll">
  <header>
    <h1>{title}</h1>
    <div class="acts">
      {#if panel.scanning}
        <button
          class={['btn', { bare: studio.todo }]}
          disabled={studio.finding}
          onclick={() => studio.find()}>{studio.finding ? LIVE.finding : HOME.find}</button
        >
      {/if}
      {#if studio.todo}
        <button class="btn go" onclick={() => studio.hand()}>{HOME.hand(studio.todo)}</button>
      {/if}
    </div>
  </header>

  {#if !total}
    <p class="lead">{HOME.emptyWhy(panel.dir)}</p>
  {:else if alone}
    <p class="lead">{HOME.singleWhy}</p>
    <button class="btn go" onclick={() => (studio.adding = true)}>{NAV.add}</button>
  {/if}

  <div class={['notes', { some: notes }]}>
    {#each panel.problems as problem (problem.scope + problem.message)}
      <div class="note bad" role="alert">
        <Mark kind="broken" />
        <p><b>{HOME.problem(fileOf(problem.scope))}</b> {plain(problem.message)}</p>
      </div>
    {/each}
    {#if lost.length}
      <div class="note bad">
        <Mark kind="broken" />
        <p>
          <b>{HOME.keyLost(lost.length)}</b>
          {HOME.keyLostWhy}
          <code>{lost[0]!.key}</code>{lost.length > 1 ? ` +${lost.length - 1}` : ''}.
        </p>
        <button class="btn" onclick={() => studio.go('setup')}>{HOME.see}</button>
      </div>
    {/if}
    {#if studio.unreadCount}
      {const n = $derived(studio.unreadCount)}
      <div class="note machine" role="status">
        <Mark kind="unread" />
        <p><b>{HOME.unread(n, studio.todo > 0)}</b> {HOME.unreadWhy(n)}</p>
        {#if panel.review !== 'agent'}
          <button class="btn bare" onclick={() => (studio.handoff = handPermission())}
            >{HOME.permit}</button
          >
        {/if}
        <button class="btn" onclick={() => studio.approveUnread()}>{LIST.readAll(n)}</button>
      </div>
    {/if}
  </div>

  {#if total && !alone}
    <div class={['board', { many }]}>
      <div class="line areas" aria-hidden="true">
        <span></span>
        <div bind:clientWidth={width} style="gap:{crowded ? 3 : 9}px">
          {#each studio.areas as area (area.name)}
            <i style="flex:{area.n} 1 0">{fitsName(area.name, area.n, total, width) ? area.name : ''}</i>
          {/each}
        </div>
      </div>
      {#each sorted.filter((entry) => !done.includes(entry)) as { locale, items, counts } (locale)}
        <article class="line">
          <button class="lang" onclick={() => studio.open(locale)}>
            <b>{nameOf(locale)}</b>
            <span>{HOME.share(counts.ready + counts.agent, counts.total)}</span>
          </button>
          <div class="mid">
            <Strip
              {items}
              areas={studio.areas}
              name={nameOf(locale)}
              onPick={(key) => studio.open(locale, key)}
            />
            <p class="parts">
              {#each partsOf(counts) as part (part.kind)}
                {#if part.quiet}
                  <button class="link" onclick={() => studio.openKind(locale, part.kind)}
                    >{part.text}</button
                  >
                {:else}<span data-kind={part.kind}>{part.text}</span>{/if}
              {/each}
            </p>
          </div>
          {#if studio.job?.locale === locale}
            <span class="job" role="status"
              >{HOME.translating(studio.job.done, studio.job.total)}</span
            >
          {:else if counts.todo}
            <button
              class="btn"
              aria-label={HOME.seeWorkIn(counts.todo, nameOf(locale))}
              onclick={() => studio.open(locale)}>{HOME.seeWork(counts.todo)}</button
            >
          {/if}
        </article>
      {/each}
      {#each panel.unreadable as locale (locale)}
        <article class="line">
          <div class="lang"><b>{nameOf(locale)}</b><span>{HOME.unreadable}</span></div>
          <div class="mid">
            <div class="hole"></div>
            <p class="parts">
              <span data-kind="broken">{HOME.unreadableWhy(`${panel.dir}/${locale}.json`)}</span>
            </p>
          </div>
        </article>
      {/each}
      {#if done.length}
        <p class="done">
          <Mark kind="ready" />
          <span><b>{HOME.done}</b> {names.format(done.map(({ locale }) => nameOf(locale)))}</span>
        </p>
      {/if}
    </div>
  {/if}

  <div class="foot">
    <section>
      <h2>{HOME.since[studio.changes?.since ?? 'commit']}</h2>
      {#if studio.changes}
        <p>{HOME.changed(studio.changed)}</p>
        {#if studio.changed}
          <button class="btn sm" onclick={() => studio.go('changes')}>{HOME.seeChanges}</button>
        {/if}
      {/if}
    </section>
    <section>
      <h2>{HOME.setup}</h2>
      {#if studio.checks}
        <p>{worse ? HOME.setupBad(worse) : HOME.setupFine}</p>
        <button class="btn sm" onclick={() => studio.go('setup')}>{HOME.seeSetup}</button>
      {/if}
    </section>
  </div>
</div>

<style>
  .home {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 36px 36px 40px;
    background: var(--sheet);
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
  }

  h1 {
    max-width: 30ch;
    font-size: clamp(28px, 3cqi, 38px);
  }

  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .lead {
    max-width: 56ch;
    margin: 12px 0 18px;
    font-size: 16px;
  }

  .notes {
    display: grid;
    gap: 10px;
  }

  .notes.some {
    margin-top: 22px;
  }

  .note {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 12px 14px;
    border-radius: 12px;
  }

  .note p {
    flex: 1 1 260px;
    min-width: 0;
    font-size: 14.5px;
    overflow-wrap: anywhere;
  }

  .note b {
    font-weight: 600;
  }

  .note code {
    color: var(--ink);
    font-size: 13px;
    font-weight: 500;
  }

  .bad {
    background: var(--broken-tint);
  }

  .bad b {
    color: var(--broken);
  }

  .machine {
    background: var(--machine-tint);
  }

  .machine b {
    color: var(--machine);
  }

  .board {
    margin-top: 24px;
  }

  .line {
    display: grid;
    grid-template-columns: 132px minmax(0, 1fr) 116px;
    gap: 24px;
  }

  .areas {
    padding-bottom: 8px;
  }

  .areas div {
    display: flex;
  }

  /* a zone is the first part of a key: it reads as one, never as a word spelled wrong */
  .areas i {
    min-width: 0;
    color: var(--mute);
    font: 400 12px/1.6 var(--mono);
    white-space: nowrap;
  }

  article {
    align-items: start;
    padding: 14px 0 13px;
    border-top: 1px solid var(--line);
  }

  .many article {
    padding: 9px 0 8px;
  }

  .done {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 0;
    border-top: 1px solid var(--line);
  }

  .done b {
    color: var(--done);
    font-weight: 600;
  }

  .lang b {
    display: block;
    color: var(--ink);
    font: 600 18px/1.25 var(--display);
    letter-spacing: -0.01em;
  }

  button.lang:hover b {
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
  }

  .lang span {
    color: var(--mute);
    font-size: 13px;
  }

  .parts {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 18px;
    margin-top: 6px;
    font-size: 13px;
  }

  .parts [data-kind] {
    color: var(--kind);
    font-weight: 500;
  }

  .link {
    color: var(--mute);
    text-decoration: underline;
    text-decoration-color: var(--line-strong);
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
  }

  .link:hover {
    color: var(--ink);
  }

  article > .btn,
  .job {
    justify-self: end;
  }

  .job {
    padding-top: 8px;
    color: var(--machine);
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
  }

  .hole {
    height: 12px;
    margin-top: 22px;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1px var(--line);
  }

  .foot {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 48px;
    margin-top: 14px;
    padding-top: 24px;
    border-top: 1px solid var(--line);
  }

  h2 {
    font-size: 16px;
    letter-spacing: -0.005em;
  }

  .foot p {
    margin: 8px 0 12px;
    color: var(--mute);
  }

  @container studio (max-width: 900px) {
    .home {
      padding: 24px 20px;
    }

    .areas {
      display: none;
    }

    .line {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 12px 16px;
    }

    .mid {
      grid-row: 2;
      grid-column: 1 / -1;
    }

    .foot {
      grid-template-columns: minmax(0, 1fr);
      gap: 24px;
    }
  }
</style>
