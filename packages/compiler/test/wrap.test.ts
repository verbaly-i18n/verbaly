import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config/config';
import { analyzeFile } from '../src/scan/sfc';
import { formatWrapResult, wrapCode, wrapProject } from '../src/scan/wrap';

const APP_WITH_T = 'const t = useT();\nexport const x = <h1>Welcome back</h1>;\n';

describe('wrapCode', () => {
  it('wraps a plain text child', () => {
    const out = wrapCode('const x = <h1>Welcome back</h1>;', 'App.tsx');
    expect(out.code).toBe('const x = <h1>{t`Welcome back`}</h1>;');
    expect(out.wrapped).toEqual([{ file: 'App.tsx', line: 1, text: 'Welcome back', kind: 'text' }]);
  });

  it('leaves the contents of code and pre alone', () => {
    const code = 'const x = <pre><code>python -m research.experiment --seed 42</code></pre>;';
    const out = wrapCode(code, 'App.tsx');
    expect(out.code).toBeUndefined();
    expect(out.wrapped).toEqual([]);
  });

  it('leaves a lone lowercase token alone, in text and in attributes', () => {
    // demo credentials, slugs and handles read as copy to a scanner that only looks for letters
    expect(wrapCode('const x = <span>analyst</span>;', 'App.tsx').code).toBeUndefined();
    expect(wrapCode('const x = <span>hapi-demo</span>;', 'App.tsx').code).toBeUndefined();
    expect(wrapCode('const x = <img alt="logo.png" />;', 'App.tsx').code).toBeUndefined();
    // a capital says a human wrote it as a word, so a one-word label still gets wrapped
    expect(wrapCode('const x = <span>Save</span>;', 'App.tsx').code).toContain('{t`Save`}');
  });

  it('refuses a message that opens with an interpolation', () => {
    const code = 'const x = <p>{lead} and the rest of the sentence follows.</p>;';
    const out = wrapCode(code, 'App.tsx');
    expect(out.code).toBeUndefined();
    expect(out.skipped[0]?.reason).toContain('starts with an interpolation');
  });

  it('knows whether t is bound, however it was bound', () => {
    const jsx = 'export const x = <h1>Welcome back</h1>;';
    expect(wrapCode(jsx, 'App.tsx').hasT).toBe(false);
    expect(wrapCode(`const t = useT();\n${jsx}`, 'App.tsx').hasT).toBe(true);
    expect(wrapCode(`const { t } = useI18n();\n${jsx}`, 'App.tsx').hasT).toBe(true);
    expect(wrapCode(`import { t } from './i18n';\n${jsx}`, 'App.tsx').hasT).toBe(true);
    expect(wrapCode(`function C({ t }) { return ${jsx.slice(17)} }`, 'App.tsx').hasT).toBe(true);
  });

  it('joins text and expressions into one message', () => {
    const out = wrapCode('const x = <p>Hello {name}, you have {count} new</p>;', 'App.tsx');
    expect(out.code).toBe('const x = <p>{t`Hello ${name}, you have ${count} new`}</p>;');
  });

  it('what wrap writes is exactly what extraction reads back', () => {
    const out = wrapCode('const x = <p>Hello {user.name}, bye</p>;', 'App.tsx');
    const { tagged } = analyzeFile(out.code!, 'App.tsx');
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.message).toBe('Hello {name}, bye');
  });

  it('keeps indentation outside the wrap', () => {
    const code = 'const x = (\n  <h1>\n    Welcome back\n  </h1>\n);';
    const out = wrapCode(code, 'App.tsx');
    expect(out.code).toBe('const x = (\n  <h1>\n    {t`Welcome back`}\n  </h1>\n);');
  });

  it('wraps user-visible string attributes', () => {
    const out = wrapCode(
      'const x = <img alt="Company logo" src="/a.png" width="20" />;',
      'App.tsx',
    );
    expect(out.code).toBe('const x = <img alt={t`Company logo`} src="/a.png" width="20" />;');
    expect(out.wrapped[0]).toMatchObject({ kind: 'attribute', attribute: 'alt' });
  });

  it('leaves text without letters alone', () => {
    const out = wrapCode('const x = <span>42 %</span>;', 'App.tsx');
    expect(out.code).toBeUndefined();
    expect(out.wrapped).toHaveLength(0);
  });

  it('reports mixed text and markup instead of splitting the sentence', () => {
    const out = wrapCode('const x = <p>Hello <b>world</b> friend</p>;', 'App.tsx');
    expect(out.code).toBeUndefined();
    expect(out.skipped).toHaveLength(1);
    expect(out.skipped[0]?.reason).toContain('<Trans>');
  });

  it('recurses into pure element children', () => {
    const out = wrapCode('const x = <div><p>First</p><p>Second</p></div>;', 'App.tsx');
    expect(out.code).toBe('const x = <div><p>{t`First`}</p><p>{t`Second`}</p></div>;');
  });

  it('skips segments that already use t', () => {
    const out = wrapCode('const x = <p>Hi {t`there`} friend</p>;', 'App.tsx');
    expect(out.code).toBeUndefined();
    expect(out.skipped[0]?.reason).toContain('already uses t');
  });

  it.each([
    ['what it was given to show', '<p>Signed in as {children}</p>', ''],
    ['an icon it was given', '<p>Saved by {props.icon}</p>', ''],
    ['what a function draws', '<p>Saved by {renderName()}</p>', ''],
    ['a prop typed as an element', '<p>Saved by {who}</p>', 'type P = { who: React.ReactNode };\n'],
    ['a constant that is one', '<p>Saved by {who}</p>', 'const who = on ? <b>me</b> : null;\n'],
  ])('leaves for a person %s, which a message shows as [object Object]', (_, jsx, before) => {
    const out = wrapCode(`${before}const x = ${jsx};`, 'App.tsx');
    expect(out.wrapped.filter(({ text }) => text.includes('by') || text.includes('as'))).toEqual(
      [],
    );
    expect(out.skipped.at(-1)?.reason).toContain('a value may be an element');
  });

  it('keeps every piece of a sentence it leaves, in a fragment too', () => {
    const jsx = '<p>Costs <b>{n}</b> {on ? <>per year</> : <>per month</>} with tax</p>';
    const out = wrapCode(`const x = ${jsx};`, 'App.tsx');
    expect(out.code).toBeUndefined();
    expect(out.skipped).toHaveLength(1);
    const parts = '<p>Costs more <><section>Read about it</section></></p>';
    expect(wrapCode(`const x = ${parts};`, 'App.tsx').wrapped).toHaveLength(1);
  });

  it('never takes the name of a font icon for a word', () => {
    const jsx = '<a><i className="material-icons">Home</i> Home page</a>';
    expect(wrapCode(`const x = ${jsx};`, 'App.tsx').code).toBe(
      `const x = ${jsx.replace('> Home page', '> {t`Home page`}')};`,
    );
  });

  it.each([
    ['a plural', "<p>Delete {n} {n > 1 ? 'tasks' : 'task'}</p>"],
    ['an ending', "<p>You have {n} item{n === 1 ? '' : 's'}</p>"],
    ['a word now and then', "<p>Saved {auto && 'by itself'}</p>"],
    ['a sentence with a value', '<p>Paid {late ? `${days} days late` : null}</p>'],
  ])('leaves for a person %s picked in the code, which would stay in its language', (_, jsx) => {
    const out = wrapCode(`const x = ${jsx};`, 'App.tsx');
    expect(out.code).toBeUndefined();
    expect(out.skipped[0]?.reason).toBe(
      'picks its words in the code: write them in the text, as a plural or a select',
    );
  });

  it('takes a value picked in the code when it is no word', () => {
    const jsx =
      "<p>Due {late ? format(day, 'MMM d') : day} or {format(day, long ? 'MMMM d' : 'd')} {n > 9 ? '9+' : n}</p>";
    expect(wrapCode(`const x = ${jsx};`, 'App.tsx').wrapped).toHaveLength(1);
  });

  it('skips expressions that render markup, subtree included', () => {
    const out = wrapCode(
      'const x = <p>State {ok ? <b>ready</b> : <i>loading</i>} now</p>;',
      'App.tsx',
    );
    expect(out.code).toBeUndefined();
    expect(out.skipped).toHaveLength(1);
  });

  it('leaves <Trans> children and data-verbaly subtrees untouched', () => {
    const trans = wrapCode('const x = <Trans>Already handled</Trans>;', 'App.tsx');
    expect(trans.code).toBeUndefined();
    const bound = wrapCode('const x = <p data-verbaly="key">Fallback text</p>;', 'App.tsx');
    expect(bound.code).toBeUndefined();
  });

  it('escapes backticks and interpolation markers in literal text', () => {
    const out = wrapCode("const x = <p>{'a `quoted` ${x} text'}</p>;", 'App.tsx');
    expect(out.code).toBe('const x = <p>{t`a \\`quoted\\` \\${x} text`}</p>;');
    const { tagged } = analyzeFile(out.code!, 'App.tsx');
    // {{ }} is the message-format escape: it renders as the literal ${x}
    expect(tagged[0]?.message).toBe('a `quoted` ${{x}} text');
  });

  it('survives an unparseable file', () => {
    const out = wrapCode('const x = <p>oops', 'App.tsx');
    expect(out.wrapped).toHaveLength(0);
  });
});

// the shape of most buttons and menus: nothing of the sentence is on the other side of the icon
describe('wrapCode: an icon beside a text', () => {
  const LUCIDE =
    "import { LogOut, Loader2 } from 'lucide-react';\nimport { Term } from './lexicon';\n";
  const inside = (jsx: string, head = LUCIDE): string | undefined =>
    wrapCode(`${head}const x = <a>${jsx}</a>;`, 'App.tsx').code?.slice(
      head.length + '            '.length + 1,
      -'</a>;'.length,
    );

  it.each([
    ['before it', '<LogOut /> Log out', '<LogOut /> {t`Log out`}'],
    ['after it', 'Log out <LogOut />', '{t`Log out`} <LogOut />'],
    ['at both ends', '<LogOut />Log out<Loader2 />', '<LogOut />{t`Log out`}<Loader2 />'],
    ['by its name', '<Icons.google /> Google account', '<Icons.google /> {t`Google account`}'],
    ['of its own', '<MenuIcon /> menu of today', '<MenuIcon /> {t`menu of today`}'],
    ['drawn here', '<svg><path d="M0" /></svg> Close', '<svg><path d="M0" /></svg> {t`Close`}'],
    ['a class', '<i className="fa fa-x"></i> Close', '<i className="fa fa-x"></i> {t`Close`}'],
    ['in a box', '<b><LogOut /></b> Log out', '<b><LogOut /></b> {t`Log out`}'],
    [
      'a field',
      '<input type="checkbox" /> Remember me',
      '<input type="checkbox" /> {t`Remember me`}',
    ],
    [
      'a field of theirs',
      '<Checkbox id="a" /> Remember me',
      '<Checkbox id="a" /> {t`Remember me`}',
    ],
    ['a break', 'All done<br />', '{t`All done`}<br />'],
    ['now and then', '{busy && <Loader2 />} Save all', '{busy && <Loader2 />} {t`Save all`}'],
    ['one or another', '{busy ? <Loader2 /> : null} Save', '{busy ? <Loader2 /> : null} {t`Save`}'],
    ['and a value', '<LogOut /> Bye {name}', '<LogOut /> {t`Bye ${name}`}'],
  ])('writes the text, with the icon %s', (_, jsx, out) => {
    expect(inside(jsx)).toBe(out);
  });

  it('keeps the space somebody wrote as an expression out of the message', () => {
    expect(inside('Read more{" "}\n<LogOut />')).toBe('{t`Read more`}{" "}\n<LogOut />');
    expect(inside('<LogOut />\n{" "}\nRead more')).toBe('<LogOut />\n{" "}\n{t`Read more`}');
  });

  it('reads the words of the icon too', () => {
    expect(inside('<LogOut aria-label="Way out" /> Log out')).toBe(
      '<LogOut aria-label={t`Way out`} /> {t`Log out`}',
    );
  });

  it.each([
    ['a break in the middle', 'Not yet. <br /> Stay tuned'],
    ['an icon in the middle', 'Press <LogOut /> to leave'],
    ['a value that somebody draws', '<Price of={plan} /> per month'],
    ['a word a module named almost like icons hands out', '<Term id="a" /> is a word'],
    ['a name at the end', 'Signed in as <UserName />'],
    ['a value in an element', '<b>{count}</b> Items left'],
    ['words on both sides', '<b>Stripe</b> payments'],
    ['a price before its unit', '<Price of={plan} /> USD per month'],
    [
      'a link that only has an icon in its name',
      'Read our <LinkWithIcon to="/">terms</LinkWithIcon>',
    ],
    ['a list', '{rows.map((row) => <Row key={row} />)} In total'],
  ])('leaves for a person %s', (_, jsx) => {
    const out = wrapCode(`${LUCIDE}const x = <a>${jsx}</a>;`, 'App.tsx');
    expect(out.code).toBeUndefined();
    expect(out.skipped).toHaveLength(1);
  });
});

describe('wrapProject', () => {
  it('leaves tests and stories alone: no visitor reads what they render', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-wrap-'));
    mkdirSync(join(root, 'src/__tests__'), { recursive: true });
    for (const file of ['a.stories.tsx', 'a.test.tsx', '__tests__/a.tsx']) {
      writeFileSync(join(root, 'src', file), APP_WITH_T);
    }
    const result = await wrapProject(resolveConfig({ root }), { write: true });
    expect(result).toMatchObject({ files: 0, wrapped: [], skipped: [], blocked: [] });
    expect(readFileSync(join(root, 'src/a.stories.tsx'), 'utf8')).toBe(APP_WITH_T);
  });

  function makeProject(source = APP_WITH_T): string {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-wrap-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'App.tsx'), source);
    writeFileSync(join(root, 'src', 'util.ts'), "export const label = 'not jsx';\n");
    return root;
  }

  it('reports without touching files by default', async () => {
    const root = makeProject();
    const result = await wrapProject(resolveConfig({ root }));
    expect(result.changed).toEqual(['src/App.tsx']);
    expect(result.wrapped).toHaveLength(1);
    expect(readFileSync(join(root, 'src', 'App.tsx'), 'utf8')).toContain('<h1>Welcome back</h1>');
  });

  it('rewrites files with write: true, jsx carriers only', async () => {
    const root = makeProject();
    const result = await wrapProject(resolveConfig({ root }), { write: true });
    expect(result.changed).toEqual(['src/App.tsx']);
    expect(result.blocked).toEqual([]);
    expect(readFileSync(join(root, 'src', 'App.tsx'), 'utf8')).toContain('{t`Welcome back`}');
    expect(readFileSync(join(root, 'src', 'util.ts'), 'utf8')).toContain("'not jsx'");
  });

  it('writes nothing into a file with no t, and says how many texts wait there', async () => {
    // the reported failure: 149 texts written across 32 files, none of which declared t
    const root = makeProject('export const x = <h1>Welcome back</h1>;\n');
    const result = await wrapProject(resolveConfig({ root }), { write: true });
    expect(result.blocked).toEqual([
      {
        file: 'src/App.tsx',
        texts: 1,
        client: false,
        binding: 'in the component: `const t = useT()` from @verbaly/react',
      },
    ]);
    expect(readFileSync(join(root, 'src', 'App.tsx'), 'utf8')).toContain('<h1>Welcome back</h1>');
  });

  it('reports which side a blocked file renders on, because it picks the binding', async () => {
    const root = makeProject("'use client';\nexport const x = <h1>Welcome back</h1>;\n");
    const result = await wrapProject(resolveConfig({ root }), { write: true });
    expect(result.blocked[0]).toMatchObject({ client: true });
  });
});

describe('wrapCode: t is bound where the text is, or the file waits', () => {
  // a scope puts its prefix before the key of the text, and the page would show that key
  it('waits where t is a scope of one group, which takes keys and no texts', () => {
    const at = (init: string, from = 'verbaly') =>
      wrapCode(
        `import { scoped } from '${from}';\nconst A = () => { const t = ${init}; return <h1>Welcome back</h1>; };\n`,
        'A.jsx',
      ).hasT;
    expect(at(`scoped(useT(), 'nav')`)).toBe(false);
    expect(at(`useMemo(() => scoped(tr, 'nav'), [tr])`)).toBe(false);
    expect(at(`useT()`)).toBe(true);
    expect(at(`scoped(useT(), 'nav')`, './mine')).toBe(true);
  });

  const bound = (code: string): boolean => wrapCode(code, 'App.tsx').hasT;

  it('never takes the parameter of a callback for the t of a component beside it', () => {
    const code = `export function Tabs({ tabs }) {
  return <div title="All the tabs">{tabs.map((t) => <i key={t.id} />)}<p>Pick a tab</p></div>;
}
`;
    expect(bound(code)).toBe(false);
  });

  it('never writes t inside a callback whose own parameter is named t', () => {
    const code = `export function Tabs({ tabs }) {
  const t = useT();
  return <ul>{tabs.map((t) => <li key={t.id}>Open this tab</li>)}</ul>;
}
`;
    expect(bound(code)).toBe(false);
  });

  it('waits when one component of the file binds t and another does not', () => {
    const code = `export function A() {
  const t = useT();
  return <p>First text</p>;
}
export function B() {
  return <p>Second text</p>;
}
`;
    expect(bound(code)).toBe(false);
  });

  it.each([
    `import { t } from 'verbaly/app';\nexport const A = () => <p>Hello there</p>;\n`,
    `const t = useT();\nexport const A = () => <p>Hello there</p>;\n`,
    `export function A() {\n  const t = useT();\n  return <ul>{[1].map((n) => <li key={n}>Hello there</li>)}</ul>;\n}\n`,
    `export function Card({ t }) {\n  return <p>Hello there</p>;\n}\n`,
    `export const Card = memo(({ t }) => <p>Hello there</p>);\n`,
    `export const row = (t) => <p>Hello there</p>;\n`,
    `function t() {}\nexport const A = () => <p>Hello there</p>;\n`,
    `export async function A() {\n  const t: Translate = await getT();\n  return <p>Hello there</p>;\n}\n`,
    `import { getOgT } from './og';\nconst t = await getOgT();\nexport const A = () => <p>Hello there</p>;\n`,
    `export function A() {\n  const t = use(getT());\n  return <p>Hello there</p>;\n}\n`,
    `export function A() {\n  const t = useMemo(() => v.t, [v]);\n  return <p>Hello there</p>;\n}\n`,
    `export function A({ tr }) {\n  const t = tr ?? useT();\n  return <p>Hello there</p>;\n}\n`,
    `export function A({ on }) {\n  const t = on ? useT() : plain;\n  return <p>Hello there</p>;\n}\n`,
    `export function A(props) {\n  const t = props.t;\n  return <p>Hello there</p>;\n}\n`,
    `export function A(props) {\n  const { t } = props;\n  return <p>Hello there</p>;\n}\n`,
    `export function A() {\n  const t = useVerbaly()!.t as Translate;\n  return <p>Hello there</p>;\n}\n`,
    `export const A = ({ i18n: { t } }) => <p>Hello there</p>;\n`,
    `export const A = ({ translate: t }) => <p>Hello there</p>;\n`,
    `export const A = ({ t = plain }: { t?: Translate }) => <p>Hello there</p>;\n`,
    `import t from './i18n/index';\nexport const A = () => <p>Hello there</p>;\n`,
    `const t = (strings) => strings[0];\nexport const A = () => <p>Hello there</p>;\n`,
    `export const row = (t: T) => <p>Hello there</p>;\n`,
    `export const row = (t: any) => <p>Hello there</p>;\n`,
    `import type { TFunction } from '@verbaly/react';\nexport const row = (t: TFunction) => <p>Hello there</p>;\n`,
    `const t = createTranslator();\nexport const A = () => <p>Hello there</p>;\n`,
    `export const row = (t: ReturnType<typeof useT>) => <p>Hello there</p>;\n`,
    `export const row = (t: typeof useT | undefined) => <p>Hello there</p>;\n`,
    `export const row = (t: (text: string) => string) => <p>Hello there</p>;\n`,
    `import type { Verbaly } from 'verbaly';\nexport const row = (t: Verbaly['t']) => <p>Hello there</p>;\n`,
    `export function A() {\n  const t = useT();\n  for (const t of tasks) save(t);\n  return <p>Hello there</p>;\n}\n`,
  ])('writes where t reaches the text: %s', (code) => {
    expect(bound(code)).toBe(true);
  });

  // t is a short name for a task, a tab or a time: a tag on one of those throws when it renders
  it.each([
    `export const A = ({ task: t }: { task: { title: string } }) => <p>Hello there</p>;\n`,
    `export const A = ({ task: t = {} }) => <p>Hello there</p>;\n`,
    `export const A = ({ a, ...t }) => <p>Hello there</p>;\n`,
    `export const A = ({ t }: { t: Task }) => <p>Hello there</p>;\n`,
    `export const A = () => rows.map(({ task: t }) => <p>Hello there</p>);\n`,
    `export const A = () => rows.map(([t, n]) => <p>Hello there</p>);\n`,
    `export const row = (t: Task) => <p>Hello there</p>;\n`,
    `export const row = (t: number) => <p>Hello there</p>;\n`,
    `export const row = (t = 0) => <p>Hello there</p>;\n`,
    `export const row = <T,>(t: T) => <p>Hello there</p>;\n`,
    `export const row = (t: { translated: boolean }) => <p>Hello there</p>;\n`,
    `export function A(props) {\n  const { task: t } = props;\n  return <p>Hello there</p>;\n}\n`,
    `export function A() {\n  const [t, setT] = useState(0);\n  return <p>Hello there</p>;\n}\n`,
    `export function A({ task }) {\n  const t = task;\n  return <p>Hello there</p>;\n}\n`,
    `export function A() {\n  const t = 5;\n  return <p>Hello there</p>;\n}\n`,
    `export function A() {\n  let t;\n  return <p>Hello there</p>;\n}\n`,
    `export function A({ tasks }) {\n  const t = tasks[0];\n  return <p>Hello there</p>;\n}\n`,
    `export function A({ tasks }) {\n  const t = tasks.find((task) => task.t);\n  return <p>Hello there</p>;\n}\n`,
    `export function A() {\n  const t = setTimeout(() => save(), 9);\n  return <p>Hello there</p>;\n}\n`,
    `import { useRef } from 'react';\nexport function A() {\n  const t = useRef(null);\n  return <p>Hello there</p>;\n}\n`,
    `export function A() {\n  const t = new Date();\n  return <p>Hello there</p>;\n}\n`,
    `import * as t from 'io-ts';\nexport const A = () => <p>Hello there</p>;\n`,
    `import t from 'prop-types';\nexport const A = () => <p>Hello there</p>;\n`,
    `import { task as t } from './task';\nexport const A = () => <p>Hello there</p>;\n`,
    `import type { t } from './types';\nexport const A = () => <p>Hello there</p>;\n`,
    `export function A(props) {\n  const t = translate('title');\n  return <p>Hello there</p>;\n}\n`,
    `export function A(props) {\n  const t = props.t('title');\n  return <p>Hello there</p>;\n}\n`,
    `export function A(props) {\n  const t = deltaT;\n  return <p>Hello there</p>;\n}\n`,
    `export function A(props) {\n  const t = props.maxT;\n  return <p>Hello there</p>;\n}\n`,
    `export const A = ({ startT: t }) => <p>Hello there</p>;\n`,
    `import type { Verbaly } from 'verbaly';\nexport const row = (t: Verbaly) => <p>Hello there</p>;\n`,
    `import type { ScopedT } from 'verbaly';\nexport const row = (t: ScopedT) => <p>Hello there</p>;\n`,
    `class t {}\nexport const A = () => <p>Hello there</p>;\n`,
    `export const A = ({ translations: t }) => <p>Hello there</p>;\n`,
    `export const A = ({ translated: t }) => <p>Hello there</p>;\n`,
    `export function A() {\n  const t = useI18n();\n  return <p>Hello there</p>;\n}\n`,
    `import t from './translations/en.json';\nexport const A = () => <p>Hello there</p>;\n`,
    `import t from './i18n/en';\nexport const A = () => <p>Hello there</p>;\n`,
  ])('waits where t is something else: %s', (code) => {
    expect(bound(code)).toBe(false);
  });

  it.each([
    `for (const t of tasks) rows.push(<p>Hello there</p>);`,
    `try { save(); } catch (t) { return <p>Hello there</p>; }`,
    `try { save(); } catch ({ code: t }) { return <p>Hello there</p>; }`,
    `if (late) { const t = 5; return <p>Hello there</p>; }`,
  ])('waits inside a block that takes the name of the t outside it: %s', (block) => {
    expect(bound(`export function A() {\n  const t = useT();\n  ${block}\n}\n`)).toBe(false);
  });

  // the text would never be extracted, or would be compiled on a t that does not know its key
  it.each([
    ['react-i18next', `const { t } = useTranslation();`, 'useTranslation'],
    ['react-i18next', `const [t] = useTranslation();`, 'useTranslation'],
    ['next-intl', `const t = useTranslations('home');`, 'useTranslations'],
    ['next-intl/server', `const t = await getTranslations('home');`, 'getTranslations'],
    ['@lingui/react/macro', `const { t } = useLingui();`, 'useLingui'],
    ['i18next', `const t = i18next.t;`, 'i18next'],
    ['i18next', `const t = i18next.getFixedT('en');`, 'i18next'],
    ['./i18n', `const { t } = await useTranslation(lang);`, 'useTranslation'],
  ])('never writes on the t of %s: %s', (source, line, name) => {
    const code = `import { ${name} } from '${source}';\nexport async function A() {\n  ${line}\n  return <p>Hello there</p>;\n}\n`;
    expect(bound(code)).toBe(false);
  });

  it.each([
    `const A = ({ t }: WithTranslation) => <p>Hello there</p>;`,
    `const A = (props) => { const { t } = props; return <p>Hello there</p>; };`,
    `const A = (props) => { const t = props.t; return <p>Hello there</p>; };`,
    `class A extends C { render() { const { t } = this.props; return <p>Hello there</p>; } }`,
  ])('never writes on the t withTranslation passes down: %s', (component) => {
    const from = (source: string): string =>
      `import { withTranslation, type WithTranslation } from '${source}';\n${component}\nexport default withTranslation()(A);\n`;
    expect(bound(from('react-i18next'))).toBe(false);
    expect(bound(from('./mine'))).toBe(true);
  });

  it('never writes on a t imported from another library', () => {
    const at = (source: string): boolean =>
      bound(`import { t } from '${source}';\nexport const A = () => <p>Hello there</p>;\n`);
    expect(at('@lingui/core/macro')).toBe(false);
    expect(at('i18next')).toBe(false);
    expect(at('@acme/i18n')).toBe(true);
  });
});

describe('wrapProject: what a waiting file is told', () => {
  const told = async (source: string): Promise<string | undefined> => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-wrap-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'App.tsx'), source);
    const { blocked } = await wrapProject(resolveConfig({ root }));
    rmSync(root, { recursive: true, force: true });
    return blocked[0]?.binding;
  };
  const LINE = 'in the component: `const t = useT()` from @verbaly/react';

  // the line was already there, so adding it and running again said the same thing forever
  it('asks for another name, never for the line the component already has', async () => {
    const code = `import { useT } from '@verbaly/react';
export function Tabs({ tabs }) {
  const t = useT();
  return <ul>{tabs.map((t) => <li key={t.id}>Open this tab</li>)}</ul>;
}
`;
    expect(await told(code)).toBe(
      'give the t of line 4 another name (wrap does not know it as a translation function)',
    );
  });

  it('asks for both when the component has no t of its own, in one go', async () => {
    const code = `export function Tabs({ tabs }) {
  return <div title="All the tabs">{tabs.map((t) => <i key={t.id}>Open this tab</i>)}</div>;
}
`;
    expect(await told(code)).toBe(
      `${LINE}, once the t of line 2 has another name (wrap does not know it as a translation function)`,
    );
  });

  it('names the library that owns the t', async () => {
    const code = `import { useTranslation } from 'react-i18next';
export function A() {
  const { t } = useTranslation();
  return <p>Hello there</p>;
}
`;
    expect(await told(code)).toBe(
      `${LINE}, once the t of line 3 has another name (it comes from react-i18next)`,
    );
    expect(await told(code.replace('react-i18next', './i18n'))).toContain(
      '(it comes from useTranslation)',
    );
  });
});

describe('the folders wrap did not look at', () => {
  const CARD = 'export const Card = () => <h2>Your cart</h2>;\n';
  const OWN = '{src,app}/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts,svelte,vue,astro}';
  const OTHER = 'components/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts,svelte,vue,astro}';

  async function wrapIn(files: Record<string, string>, include = [OWN], write = false) {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-outside-'));
    for (const [file, code] of Object.entries(files)) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), code);
    }
    const result = await wrapProject(resolveConfig({ root, include }), { write });
    return { root, result, lines: formatWrapResult(result, write).lines.join('\n') };
  }

  it('says how many texts each has, and the whole include line that takes them in', async () => {
    const { result, lines } = await wrapIn({
      'app/page.tsx': APP_WITH_T,
      'components/cart.tsx': CARD,
      'components/ui/pay.tsx': CARD.replace('Your cart', 'Pay now'),
    });
    expect(result.wrapped.map((entry) => entry.file)).toEqual(['app/page.tsx']);
    expect(result.outside).toEqual([
      { pattern: OTHER, files: ['components/cart.tsx', 'components/ui/pay.tsx'], texts: 2 },
    ]);
    // the folder alone would take app/ out
    expect(result.include).toBe(`include: ['${OWN}', '${OTHER}']`);
    expect(lines).toContain('components/  2 texts in 2 files');
    expect(lines).toContain(result.include!);
  });

  it('never writes in them', async () => {
    const { root } = await wrapIn({ 'components/cart.tsx': CARD }, undefined, true);
    expect(readFileSync(join(root, 'components/cart.tsx'), 'utf8')).toBe(CARD);
  });

  it.each([
    ['a test', 'components/cart.test.tsx'],
    ['a folder of tests', 'tests/helpers/page.tsx'],
    ['a story', 'components/cart.stories.tsx'],
    ['a build', 'dist/cart.jsx'],
    ['a package', 'node_modules/ui/cart.jsx'],
  ])('keeps quiet about %s', async (_, file) => {
    const { result, lines } = await wrapIn({ [file]: CARD });
    expect(result.outside).toEqual([]);
    expect(result.include).toBeUndefined();
    expect(lines).toBe('');
  });

  it('has nothing to name where the project left include out: wrap reads them all', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-whole-'));
    mkdirSync(join(root, 'components'));
    writeFileSync(join(root, 'components/cart.tsx'), CARD);
    const result = await wrapProject(resolveConfig({ root }));
    expect(result.wrapped.map((entry) => entry.file)).toEqual(['components/cart.tsx']);
    expect(result.outside).toEqual([]);
  });

  it('keeps quiet about a folder with nothing to wrap, and where scanning is off', async () => {
    const plain = { 'components/cart.tsx': 'export const Card = () => <Icon />;\n' };
    expect((await wrapIn(plain)).result.outside).toEqual([]);
    expect((await wrapIn({ 'components/cart.tsx': CARD }, [])).result.outside).toEqual([]);
  });
});
