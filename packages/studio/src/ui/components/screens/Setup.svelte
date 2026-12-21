<script lang="ts">
  import Mark from '../parts/Mark.svelte';
  import type { Check } from '../../data/api';
  import { copyText } from '../../browser/copy';
  import { handKeys } from '../../logic/handoff';
  import type { Studio } from '../../data/studio.svelte';
  import { HEALTH, LIST, nameOf, SETUP, TOAST } from '../../logic/words';

  // one question: is it wired? What the code asks for comes first, and what is fine stays folded
  const { studio }: { studio: Studio } = $props();

  let open: boolean = $state(false);

  const lost = $derived(studio.panel.undefined);
  const extra = $derived(studio.panel.extra);
  const issues = $derived(studio.setupIssues);
  const errors = $derived(issues.filter((entry) => entry.level === 'error').length);
  const good = $derived(studio.setup.filter((entry) => entry.level === 'ok'));
  const title = $derived(
    !studio.checks
      ? SETUP.reading
      : lost.length
        ? SETUP.lost(lost.length)
        : errors
          ? SETUP.errors(errors)
          : issues.length
            ? SETUP.better(issues.length)
            : SETUP.fine,
  );

  const nameOfCheck = ({ check }: Check) => HEALTH[check] ?? check;
  const sentence = (text: string) => {
    const said = text.replaceAll('`', '').trim();
    // a line can open with a file or a setting, and those are written as they are
    const opens = /^[a-z]+(?:\s|$)/.test(said);
    const start = opens ? said.charAt(0).toUpperCase() : said.charAt(0);
    return `${start}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}`;
  };
  // only a command the fix tells you to run: one it names in passing would fix nothing
  const command = (fix = '') => /\brun `(npx [^`]+)`/i.exec(fix)?.[1];

  async function copy(text: string): Promise<void> {
    if (await copyText(text)) studio.say(SETUP.copied);
    else studio.fail(TOAST.noClipboard);
  }
</script>

<div class="setup scroll">
  <h1>{title}</h1>
  <p class="lead">{SETUP.lead}</p>

  {#if lost.length}
    <section>
      <div class="cap">
        <Mark kind="broken" />
        <div>
          <h2>{SETUP.reads(lost.length)}</h2>
          <p>{SETUP.readsWhy(lost.length)}</p>
        </div>
        <button
          class="btn go"
          onclick={() => (studio.handoff = handKeys(studio.panel, lost))}>{LIST.hand}</button
        >
      </div>
      <ul>
        {#each lost as { key, files } (key)}
          <li><code>{key}</code><span>{files.join(', ')}</span></li>
        {/each}
      </ul>
    </section>
  {/if}

  {#each issues as entry, i (i)}
    {const run = $derived(command(entry.fix))}
    <section>
      <div class="cap">
        <Mark kind={entry.level === 'error' ? 'broken' : 'missing'} />
        <div>
          <h2>{nameOfCheck(entry)}</h2>
          <p>{sentence(entry.message)}</p>
          {#if entry.fix}<p class="fix"><b>{SETUP.fix}</b> {entry.fix.replaceAll('`', '')}</p>{/if}
        </div>
        {#if run}<button class="btn" onclick={() => copy(run)}>{SETUP.copy}</button>{/if}
      </div>
    </section>
  {/each}

  {#if extra.length}
    <section>
      <div class="cap">
        <Mark kind="missing" />
        <div>
          <h2>{SETUP.extra(extra.length)}</h2>
          <p>{SETUP.extraWhy(extra.length)}</p>
        </div>
        {#if studio.panel.scanning}
          <button class="btn" onclick={() => copy('npx verbaly extract --prune')}
            >{SETUP.copy}</button
          >
        {/if}
      </div>
      <ul>
        {#each extra as { key, locale, files } (`${locale} ${key}`)}
          <li><code>{key}</code><span>{[nameOf(locale), ...files].join(', ')}</span></li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if good.length}
    <section>
      <div class="cap">
        <Mark kind="ready" />
        <div>
          <h2>{SETUP.good(good.length)}</h2>
          {#if !open}<p>{good.map(nameOfCheck).join(', ')}.</p>{/if}
        </div>
        <button class="btn bare" aria-expanded={open} onclick={() => (open = !open)}
          >{open ? LIST.hide : LIST.show}</button
        >
      </div>
      {#if open}
        <ul>
          {#each good as entry, i (i)}
            <li class="fine"><b>{nameOfCheck(entry)}</b><span>{sentence(entry.message)}</span></li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</div>

<style>
  .setup {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 36px 36px 40px;
    background: var(--sheet);
  }

  h1 {
    max-width: 24ch;
    font-size: 30px;
  }

  .lead {
    margin: 8px 0 22px;
    color: var(--mute);
    font-size: 15px;
  }

  section {
    max-width: 900px;
    padding: 18px 0;
    border-top: 1px solid var(--line);
  }

  .cap {
    display: flex;
    align-items: flex-start;
    gap: 14px;
  }

  .cap > div {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  h2 {
    font: 600 15.5px/1.5 var(--sans);
    letter-spacing: 0;
  }

  .cap p {
    max-width: 66ch;
    margin-top: 1px;
    color: var(--mute);
  }

  .cap .fix {
    color: var(--body);
  }

  .fix b {
    font-weight: 500;
  }

  ul {
    margin: 10px 0 0 38px;
  }

  li {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 18px;
    padding: 6px 0;
    color: var(--ink);
    overflow-wrap: anywhere;
  }

  li span {
    color: var(--mute);
  }

  code {
    font: 400 13px/1.6 var(--mono);
  }

  .fine b {
    flex: 0 0 240px;
    font-weight: 500;
  }

  .fine span {
    flex: 1 1 260px;
  }

  @container studio (max-width: 900px) {
    .setup {
      padding: 22px 18px;
    }

    .fine b {
      flex-basis: 100%;
    }
  }

  @container studio (max-width: 560px) {
    .cap {
      flex-wrap: wrap;
    }

    .cap > div {
      flex-basis: calc(100% - 40px);
    }

    .cap .btn {
      margin-inline-start: 38px;
    }
  }
</style>
