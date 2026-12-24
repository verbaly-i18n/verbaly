<script lang="ts">
  import Cap from '../parts/Cap.svelte';
  import Changed from '../parts/Changed.svelte';
  import Slice from '../parts/Slice.svelte';
  import type { Change } from '../../data/api';
  import type { Studio } from '../../data/studio.svelte';
  import { byLanguage, commitOf, groupsOf, textsOf, type Text } from '../../logic/changes';
  import { CHANGES, LIST, nameOf } from '../../logic/words';

  const { studio }: { studio: Studio } = $props();

  let by = $state<'text' | 'language'>('text');

  const panel = $derived(studio.panel);
  const git = $derived(studio.changes?.git ?? true);
  const since = $derived(studio.changes?.since ?? 'commit');
  const texts = $derived(textsOf(panel, studio.changes?.changes ?? []));
  const groups = $derived(groupsOf(texts));
  const languages = $derived(by === 'language' ? byLanguage(panel, texts) : []);
  const known = $derived(new Set(panel.rows.map((row) => row.key)));
  const count = (id: string) => groups.find((group) => group.id === id)?.texts.length ?? 0;

  // a new text in every language says so: that is the question somebody comes here with
  const whole = (some: Text[]) => some.every(({ said }) => said.length === panel.targets.length);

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

{#snippet line(text: Text, named: boolean)}
  <Changed {text} {named} sourceLocale={panel.sourceLocale}>
    {#snippet acts(change: Change)}
      {#if known.has(change.key)}
        <button
          class="btn sm bare"
          aria-label={CHANGES.backIn(change.key, nameOf(change.locale))}
          onclick={() => studio.putBack(change)}>{CHANGES.back}</button
        >
      {/if}
    {/snippet}
  </Changed>
{/snippet}

<div class="changes scroll">
  <header>
    <div>
      <!-- nothing new is one line, and what you committed is what is left to look at -->
      <h1 class={{ small: !texts.length }}>
        {texts.length ? CHANGES.title(texts.length, since) : CHANGES.none(since)}
      </h1>
      {#if texts.length || since === 'start'}
        <p>
          {#if !texts.length}{CHANGES.startWhy(git)}
          {:else if count('broken')}
            <b data-kind="broken">{CHANGES.broken(count('broken'))}</b>
            {CHANGES.brokenWhy(count('broken'), git)}
          {:else if count('look')}<b data-kind="look">{CHANGES.look(count('look'))}</b> {CHANGES.rest}
          {:else if count('agent')}<b data-kind="agent">{CHANGES.agent(count('agent'))}</b>
            {CHANGES.rest}
          {:else}{CHANGES.fine}{/if}
        </p>
      {/if}
    </div>
    {#if texts.length}
      <div class="acts">
        <div class="by" role="group" aria-label={CHANGES.by}>
          <button aria-pressed={by === 'text'} onclick={() => (by = 'text')}>{CHANGES.byText}</button>
          <button aria-pressed={by === 'language'} onclick={() => (by = 'language')}
            >{CHANGES.byLanguage}</button
          >
        </div>
        {#if git && studio.changes}
          {const command = $derived(commitOf(studio.changes))}
          <button
            class={['btn', { go: !count('broken') }]}
            title={command}
            onclick={() => studio.copy(command, CHANGES.copied)}>{CHANGES.copy}</button
          >
        {/if}
      </div>
    {/if}
  </header>

  {#if by === 'text'}
    {#each groups as { id, texts: some } (id)}
      {const all = $derived(id === 'new' && whole(some))}
      <section aria-label={CHANGES.group[id]}>
        <Cap title={CHANGES.group[id]} note={`${some.length}${all ? CHANGES.whole : ''}`} />
        <Slice items={some} by={(text) => text.key}>
          {#snippet row(text)}{@render line(text, true)}{/snippet}
        </Slice>
      </section>
    {/each}
  {:else}
    {#each languages as { locale, texts: some } (locale)}
      {const mine = $derived(locale === panel.sourceLocale)}
      <section aria-label={nameOf(locale)}>
        <Cap title={nameOf(locale)} note={`${some.length}${mine ? ` · ${CHANGES.source}` : ''}`} />
        <Slice items={some} by={(text) => text.key}>
          {#snippet row(text)}{@render line(text, false)}{/snippet}
        </Slice>
      </section>
    {/each}
  {/if}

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
                {#each textsOf(panel, studio.past.changes, false) as text (text.key)}
                  <Changed {text} sourceLocale={panel.sourceLocale} />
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

  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .by {
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: 10px;
    background: var(--sunk);
  }

  .by button {
    min-height: 30px;
    padding: 0 12px;
    border-radius: 7px;
    font-size: 13px;
    font-weight: 500;
  }

  .by [aria-pressed='true'] {
    background: var(--sheet);
    color: var(--ink);
    box-shadow: 0 0 0 1px var(--line);
  }

  h1 {
    max-width: 32ch;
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
