import { copyText } from '../browser/copy';
import type { Before, Change, Changes, Check, Job, KeyCommit, PastCommit, StudioApi } from './api';
import { handWork, type Handoff } from '../logic/handoff';
import {
  applyState,
  keptCell,
  savedCell,
  toPanel,
  type Cell,
  type Panel,
  type RawState,
  type Row,
} from '../logic/model';
import {
  areasOf,
  arrived,
  ASKS,
  COUNTED,
  countsOf,
  itemsOf,
  readingOf,
  type Area,
  type Counts,
  type Held,
  type Item,
  type Kind,
  WORK,
} from '../logic/work';
import { BILL, CHANGES, EDIT, extractNews, LIST, TOAST } from '../logic/words';

export type View = 'home' | 'list' | 'read' | 'changes' | 'setup';

export interface Toast {
  text: string;
  bad?: boolean;
  undo?: () => Promise<void>;
}

// texts somebody read, with their words and the ones they were read next to
interface Seen {
  locale: string;
  cells: Cell[];
  old: Record<string, string>;
  read: Record<string, string>;
  sources: Record<string, string>;
}

// a fixed list of texts: one that is settled stays in it, so the count never jumps under you
export interface Run {
  locale: string;
  keys: string[];
  at: number;
  kept: number;
  changed: number;
  back: View;
}

export interface Bill {
  locale: string;
  total: number;
}

// what somebody was writing when the row closed, and the text it answered to
export interface Typed {
  draft: string;
  base: string;
}

export interface Language {
  locale: string;
  items: Item[];
  counts: Counts;
}

// how long "new texts are arriving" stays after the last one: an agent saves them in bursts
const QUIET = 2500;
// a note goes by itself; an undo and a failure stay until you answer them
const NOTE = 5000;
// doctor reads the whole project, so a run of saves asks it once and the setup screen always does
const DOCTOR = 15_000;

// What the panel knows and what it can do. Components draw it, and only this talks to the server.
export class Studio {
  panel: Panel;
  view: View = $state('home');
  locale: string = $state('');
  held: Held | null = $state(null);
  run: Run | null = $state(null);
  // the row a search or a tick points at: the list scrolls to it and lets go
  focus: string | null = $state(null);
  toast: Toast | null = $state(null);
  // a machine is writing while the panel is open
  arriving: boolean = $state(false);
  // the server answers no more
  stopped: boolean = $state(false);
  // or it is another run of it, with a key this tab does not have
  replaced: boolean = $state(false);

  changes: Changes | null = $state(null);
  // null has not answered yet, which is not the same as a project with nothing to say
  checks: Check[] | null = $state(null);
  commits: PastCommit[] | null = $state(null);
  // the commit whose texts are open under it in Changes
  past: { id: string; changes: Change[] } | null = $state(null);
  job: Job | null = $state(null);
  bill: Bill | null = $state(null);
  finding: boolean = $state(false);

  handoff: Handoff | null = $state(null);
  adding: boolean = $state(false);
  searching: boolean = $state(false);

  readonly languages: Language[] = $derived.by(() =>
    this.panel.targets.map((locale) => {
      const items = itemsOf(this.panel, locale);
      return { locale, items, counts: countsOf(items) };
    }),
  );
  // a first commit can hold every text there is: finding each one by walking the rows would not do
  readonly #rows: Map<string, Row> = $derived.by(
    () => new Map(this.panel.rows.map((row) => [row.key, row])),
  );
  readonly areas: Area[] = $derived.by(() => areasOf(this.panel.rows));
  readonly todo: number = $derived.by(() =>
    this.languages.reduce((n, { counts }) => n + counts.todo, 0),
  );
  // written by a machine, read by nobody and with nothing odd in them
  readonly unreadCount: number = $derived.by(() =>
    this.languages.reduce((n, { counts }) => n + counts.unread, 0),
  );
  readonly setup: Check[] = $derived.by(() =>
    (this.checks ?? []).filter((entry) => !COUNTED.includes(entry.check)),
  );
  readonly setupIssues: Check[] = $derived.by(() =>
    this.setup
      .filter((entry) => entry.level !== 'ok')
      .sort((a, b) => Number(b.level === 'error') - Number(a.level === 'error')),
  );
  // what doctor found and the keys with no text: the setup is fine when there is neither
  readonly toFix: number = $derived.by(() => this.setupIssues.length + this.panel.undefined.length);
  // texts, and not translations: one text in four languages is one
  readonly changed: number = $derived.by(
    () => new Set(this.changes?.changes.map(({ key }) => key)).size,
  );

  readonly #api: StudioApi;
  #rev: string;
  #asking = false;
  #doctorAt = 0;
  // doctor was asked too soon after the last time: the next pulse that can asks it
  #doctorDue = false;
  // the failed read already told: the same one is not said again every second
  #told = '';
  readonly #typed = new Map<string, Typed>();
  #misses = 0;
  // moves with every write, so a state read before one never paints over it
  #writes = 0;
  // moves with every read, so the answer of an older one is dropped when a newer one is asked
  #reads = 0;
  // one write after another, in the order you made them
  #line: Promise<unknown> = Promise.resolve();
  #quiet: ReturnType<typeof setTimeout> | undefined;
  #note: ReturnType<typeof setTimeout> | undefined;
  readonly #asked = new Map<string, Promise<KeyCommit | null>>();

  constructor(api: StudioApi, first: RawState) {
    this.#api = api;
    this.#rev = first.rev ?? '';
    // $state deep-proxies it, so a cell written back repaints its row; a plain object does not
    const panel = $state(toPanel(first));
    this.panel = panel;
    this.locale = panel.targets[0] ?? '';
  }

  // what the first screen can wait for: none of it holds the texts back
  async start(): Promise<void> {
    const running = this.#api.job().then(({ value }) => {
      if (value) this.job = value;
    });
    await Promise.all([this.#around(), running]);
  }

  language(locale = this.locale): Language | undefined {
    return this.languages.find((entry) => entry.locale === locale);
  }

  cell(locale: string, key: string): Cell | undefined {
    return this.#rows.get(key)?.cells[this.panel.targets.indexOf(locale)];
  }

  item(key: string, locale = this.locale): Item | undefined {
    return this.language(locale)?.items.find((item) => item.row.key === key);
  }

  say(text: string, undo?: () => Promise<void>): void {
    clearTimeout(this.#note);
    this.toast = { text, undo };
    if (!undo) this.#note = setTimeout(() => (this.toast = null), NOTE);
  }

  // the notice goes first, so what the undo says is not taken away with it
  async undo(): Promise<void> {
    const back = this.toast?.undo;
    this.toast = null;
    await back?.();
  }

  fail(text: string): void {
    clearTimeout(this.#note);
    this.toast = { text, bad: true };
  }

  // what Studio copies, and what it says when the browser keeps the clipboard to itself
  async copy(text: string, said = ''): Promise<void> {
    if (!(await copyText(text))) this.fail(TOAST.noClipboard);
    else if (said) this.say(said);
  }

  go(view: View): void {
    this.view = view;
    this.held = null;
    if (view !== 'read') this.run = null;
    if (view === 'setup') this.recheck();
  }

  // Your code is in no mark: opening the setup or coming back to the page reads it again
  recheck(): void {
    if (this.stopped) return;
    void this.#doctor(this.view === 'setup' ? 0 : DOCTOR);
    void this.refresh();
  }

  // leaving a row half written keeps what was typed until that text is opened again
  hold(locale: string, key: string, typed: Typed): void {
    this.#typed.set(`${locale}\u0000${key}`, typed);
  }

  typed(locale: string, key: string): Typed | undefined {
    const at = `${locale}\u0000${key}`;
    const held = this.#typed.get(at);
    this.#typed.delete(at);
    return held;
  }

  open(locale: string, key: string | null = null): void {
    this.locale = locale;
    this.focus = key;
    this.go('list');
  }

  // one part of a language, opened where its first text is: a folded part unfolds for it
  openKind(locale: string, kind: Kind): void {
    const first = this.language(locale)?.items.find((item) => item.kind === kind);
    this.open(locale, first?.row.key ?? null);
  }

  read(locale: string, keys: string[]): void {
    if (!keys.length) return;
    const back = this.run?.back ?? this.view;
    this.locale = locale;
    this.held = null;
    this.run = { locale, keys, at: 0, kept: 0, changed: 0, back };
    this.view = 'read';
  }

  // what waits, worst first, and with nothing waiting what an agent approved
  review(locale: string): void {
    const items = this.language(locale)?.items ?? [];
    const asked = readingOf(items, ASKS);
    this.read(locale, asked.length ? asked : readingOf(items, ['agent']));
  }

  // everything that needs work in one request: of a language, or of them all with the lost keys
  hand(locale?: string): void {
    const some = this.languages.filter((entry) => !locale || entry.locale === locale);
    const work = some.flatMap(({ items }) => items.filter(({ kind }) => WORK.includes(kind)));
    this.handoff = handWork(this.panel, work, locale ? [] : this.panel.undefined);
  }

  step(by: number): void {
    if (this.run) this.run.at = Math.max(0, Math.min(this.run.keys.length, this.run.at + by));
  }

  wrote(): void {
    if (this.run) this.run.changed += 1;
  }

  // counted at once, and taken back when the text changed before the mark was written
  async good(key: string): Promise<void> {
    const { run } = this;
    if (!run) return;
    run.kept += 1;
    const done = await this.approve(run.locale, [key]);
    if (!done.length) run.kept -= 1;
  }

  leave(): void {
    this.go(this.run?.back ?? 'home');
  }

  // once a second while somebody looks: a mark that did not move costs one small answer
  async pulse(): Promise<void> {
    if (this.#asking) return;
    this.#asking = true;
    try {
      const { value, status } = await this.#api.pulse();
      if (!value) {
        // one lost answer is a hiccup; a wrong key is another start, with a link of its own
        this.#misses += 1;
        this.replaced = status === 401;
        if (this.#misses > 1 || this.replaced) this.stopped = true;
        return;
      }
      this.#misses = 0;
      this.stopped = false;
      this.replaced = false;
      if (this.job) await this.#progress(this.job.id);
      if (value.rev !== this.#rev) await this.refresh();
      else if (this.#doctorDue) await this.#doctor();
    } finally {
      this.#asking = false;
    }
  }

  // the files moved, so the panel reads them again instead of guessing what changed
  async refresh(): Promise<void> {
    const writes = this.#writes;
    const read = (this.#reads += 1);
    const { value, error } = await this.#api.state();
    if (!value) {
      if (error && error !== this.#told) this.fail(error);
      this.#told = error ?? '';
      return;
    }
    this.#told = '';
    // a write landed while it was read: that state is older than the panel, so it is asked again
    if (writes !== this.#writes || read !== this.#reads) return;
    this.#rev = value.rev ?? '';
    this.#asked.clear();
    const next = toPanel(value);
    const came = arrived(this.panel, next);
    applyState(this.panel, value);
    if (!this.panel.targets.includes(this.locale)) this.locale = this.panel.targets[0] ?? '';
    // a run of your provider says what it wrote when it ends
    if (came && !this.job) this.#tell();
    this.#forget();
    await this.#around();
  }

  #tell(): void {
    this.arriving = true;
    clearTimeout(this.#quiet);
    this.#quiet = setTimeout(() => (this.arriving = false), QUIET);
  }

  // a reading whose texts are gone
  #forget(): void {
    if (!this.run) return;
    const rows = this.#rows;
    if (!this.panel.targets.includes(this.run.locale)) this.leave();
    else if (!this.run.keys.every((key) => rows.has(key))) {
      const before = this.run.keys.slice(0, this.run.at).filter((key) => rows.has(key)).length;
      this.run.keys = this.run.keys.filter((key) => rows.has(key));
      this.run.at = before;
    }
  }

  async #around(): Promise<void> {
    await Promise.all([
      this.#api.changes().then(({ value }) => {
        if (value) this.changes = value;
      }),
      this.#api.history().then(({ value }) => {
        this.commits = value?.commits ?? [];
      }),
      this.#doctor(),
    ]);
  }

  async #doctor(every = DOCTOR): Promise<void> {
    this.#doctorDue = Date.now() - this.#doctorAt < every;
    if (this.#doctorDue) return;
    this.#doctorAt = Date.now();
    const { value } = await this.#api.health();
    if (value) this.checks = value.entries;
  }

  // Writes go one after another, and the panel reads the disk again when the last one lands.
  async #write<T>(work: () => Promise<T>): Promise<T> {
    this.#writes += 1;
    const turn = this.#line.then(work);
    this.#line = turn.catch(() => {});
    try {
      return await turn;
    } finally {
      this.#writes += 1;
      void this.#settle(this.#writes);
    }
  }

  async #settle(writes: number): Promise<void> {
    await this.#line;
    if (writes === this.#writes) await this.refresh();
  }

  // null is saved; `clash` is a text somebody else wrote first, and the row now shows it
  async save(locale: string, key: string, text: string, was: string): Promise<string | null> {
    const source = this.item(key, locale)?.row.source;
    const answer = await this.#write(() => this.#api.save(locale, key, text, was, source));
    const cell = this.cell(locale, key);
    if (!answer.value) {
      if (answer.now !== undefined && cell) {
        cell.text = answer.now;
        return 'clash';
      }
      return answer.error ?? '';
    }
    const { text: stored, undo } = answer.value;
    if (cell) savedCell(cell, stored);
    this.say(EDIT.saved(locale), () => this.#undo(locale, key, stored, undo));
    return null;
  }

  async #undo(locale: string, key: string, was: string, undo: Before): Promise<void> {
    const { value, error } = await this.#write(() => this.#api.restore(locale, key, was, undo));
    if (!value) return this.fail(error ?? '');
    const cell = this.cell(locale, key);
    if (cell) cell.text = value.text;
    this.say(EDIT.back);
  }

  // A person read them and they hold. The mark moves at once, and comes back if the disk disagrees.
  async approve(locale: string, keys: string[]): Promise<string[]> {
    return (await this.#approve(this.#seen(locale, keys))).done;
  }

  // The words on screen when somebody said they hold: the server refuses one that changed after.
  #seen(locale: string, keys: string[]): Seen {
    const items = keys.map((key) => this.item(key, locale)).filter((item) => item !== undefined);
    const texts = (kind: (item: Item) => boolean) =>
      Object.fromEntries(items.filter(kind).map(({ row, cell }) => [row.key, cell.text]));
    const old = texts((item) => item.kind === 'outdated');
    const sources = Object.fromEntries(items.map(({ row }) => [row.key, row.source]));
    const read = texts(({ kind }) => kind === 'look' || kind === 'unread' || kind === 'agent');
    return { locale, cells: items.map(({ cell }) => cell), old, read, sources };
  }

  // what an agent had approved comes back with it, so undoing a whole list is exact
  async #approve({
    locale,
    cells,
    old,
    read,
    sources,
  }: Seen): Promise<{ done: string[]; byAgent: Record<string, string> }> {
    for (const cell of cells) keptCell(cell);

    const [kept, approved] = await this.#write(async () => [
      Object.keys(old).length ? await this.#api.keep(locale, old, sources) : undefined,
      Object.keys(read).length ? await this.#api.approve(locale, read) : undefined,
    ]);
    const done = [...(kept?.value?.keys ?? []), ...(approved?.value?.keys ?? [])];
    const error = kept?.error ?? approved?.error;
    if (error) this.fail(error);
    else if (done.length < cells.length) this.fail(EDIT.moved);
    return { done, byAgent: approved?.value?.byAgent ?? {} };
  }

  // the texts with nothing odd in them: of all the project, a language or an area. One undo
  async approveUnread(locale?: string, area = ''): Promise<void> {
    const lots = this.languages
      .filter((entry) => !locale || entry.locale === locale)
      .map((entry) => {
        const items = entry.items.filter(({ row }) => !area || row.area === area);
        return this.#seen(entry.locale, readingOf(items, ['unread']));
      })
      .filter(({ cells }) => cells.length);
    const read: { locale: string; done: string[]; byAgent: Record<string, string> }[] = [];
    for (const lot of lots) {
      const { done, byAgent } = await this.#approve(lot);
      if (done.length) read.push({ locale: lot.locale, done, byAgent });
      // the reason is on screen, and saying "marked as read" over it would hide it
      if (done.length < lot.cells.length) return;
    }
    this.say(LIST.wasRead(read.reduce((n, { done }) => n + done.length, 0)), async () => {
      for (const { locale: from, done, byAgent } of read) {
        const { error } = await this.#write(() => this.#api.unapprove(from, done, byAgent));
        if (error) return this.fail(error);
      }
    });
  }

  async keep(locale: string, key: string): Promise<void> {
    const item = this.item(key, locale);
    if (!item) return;
    const texts = { [key]: item.cell.text };
    const sources = { [key]: item.row.source };
    const { value, error } = await this.#write(() => this.#api.keep(locale, texts, sources));
    if (!value) return this.fail(error ?? '');
    if (!value.keys.length) return this.fail(EDIT.moved);
    keptCell(item.cell);
    this.say(LIST.kept, async () => {
      const back = await this.#write(() => this.#api.unkeep(locale, value.undo));
      if (back.error) this.fail(back.error);
    });
  }

  async putBack({ locale, key, now }: Change): Promise<void> {
    const { value, error } = await this.#write(() => this.#api.restore(locale, key, now));
    if (!value) return this.fail(error ?? '');
    if (this.changes) {
      const left = this.changes.changes.filter((c) => c.locale !== locale || c.key !== key);
      this.changes.changes = left;
    }
    const cell = this.cell(locale, key);
    if (cell) cell.text = value.text;
    const since = this.changes?.since ?? 'commit';
    this.say((value.text ? CHANGES.isBack : CHANGES.isGone)[since], () =>
      this.#undo(locale, key, value.text, value.undo),
    );
  }

  async find(): Promise<void> {
    if (!this.panel.scanning) return this.fail(TOAST.scanOff);
    this.finding = true;
    const { value, error } = await this.#write(() => this.#api.extract());
    this.finding = false;
    if (!value) return this.fail(error ?? '');
    this.say(extractNews(value) ?? TOAST.nothingNew);
  }

  // the bill comes first, always: nothing is sent until somebody says yes to it
  async price(locale: string): Promise<void> {
    const { value, error } = await this.#api.plan(locale);
    if (!value) return this.fail(error ?? '');
    if (value.total) this.bill = { locale, total: value.total };
    else this.say(BILL.nothing);
  }

  async translate(): Promise<void> {
    const bill = this.bill;
    if (!bill) return;
    this.bill = null;
    const { value, error } = await this.#api.translate(bill.locale);
    if (value) this.job = { ...value, locale: bill.locale };
    else this.fail(error ?? '');
  }

  // asked and never pushed: the run writes as it goes, so a reload finds it where it was
  async #progress(id: string): Promise<void> {
    const { value, error, status } = await this.#api.job(id);
    if (!value) {
      // no answer says nothing about the run: the next pulse asks again
      if (!status) return;
      this.job = null;
      return this.fail(error ?? '');
    }
    if (value.state === 'running') {
      this.job = { ...value, locale: value.locale ?? this.job?.locale };
      return;
    }
    await this.refresh();
    this.job = null;
    if (value.state === 'failed') return this.fail(value.message ?? '');
    const kept = value.kept ? `. ${BILL.kept(value.kept)}` : '';
    this.say(BILL.landed(value.written ?? value.done) + kept);
  }

  // a commit opens under itself, and the same press folds it: one is open at a time
  async see(id: string): Promise<void> {
    if (this.past?.id === id) {
      this.past = null;
      return;
    }
    const { value, error } = await this.#api.past(id);
    if (!value) return this.fail(error ?? '');
    this.past = { id, changes: value.changes };
  }

  // the server walks git once and answers from what it kept, and the panel asks once per text
  lastChange(key: string): Promise<KeyCommit | null> {
    let held = this.#asked.get(key);
    if (!held) {
      held = this.#api.commit(key).then(({ value }) => value ?? null);
      this.#asked.set(key, held);
    }
    return held;
  }
}
