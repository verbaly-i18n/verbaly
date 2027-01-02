import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config/config';
import { parseModule } from '../src/scan/ast';
import { analyzeFile } from '../src/scan/sfc';
import { formatWrapResult, wrapProject, type WrapResult } from '../src/scan/wrap';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const VITE = { vite: '8', react: '19', '@verbaly/react': '*', '@verbaly/vite': '*' };
const NEXT = { next: '16', react: '19', '@verbaly/react': '*', '@verbaly/next': '*' };

interface Run {
  code: string;
  result: WrapResult;
  again: () => Promise<WrapResult>;
}

async function wrap(
  source: string,
  file = 'src/App.tsx',
  dependencies: Record<string, string> = VITE,
  extra: Record<string, string> = { 'index.html': '' },
): Promise<Run> {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-bind-'));
  roots.push(root);
  const files = { 'package.json': JSON.stringify({ dependencies }), ...extra, [file]: source };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const cfg = resolveConfig({ root, include: ['**/*.{jsx,tsx}'] });
  const result = await wrapProject(cfg, { write: true });
  const code = readFileSync(join(root, file), 'utf8');
  return { code, result, again: () => wrapProject(cfg, { write: true }) };
}

const next = (source: string, file: string, extra: Record<string, string> = {}): Promise<Run> =>
  wrap(source, file, NEXT, { 'app/layout.tsx': '', ...extra });

describe('wrap brings t to a component that plainly has none', () => {
  const T = "import { useT } from '@verbaly/react';";
  it.each([
    [
      'a function',
      'export default function App() {\n  return <h1>Welcome back</h1>;\n}\n',
      `${T}\n\nexport default function App() {\n  const t = useT();\n  return <h1>{t\`Welcome back\`}</h1>;\n}\n`,
    ],
    [
      'an arrow with braces',
      'export const App = () => {\n  return <h1>Welcome back</h1>;\n};\n',
      `${T}\n\nexport const App = () => {\n  const t = useT();\n  return <h1>{t\`Welcome back\`}</h1>;\n};\n`,
    ],
    [
      'an arrow with none',
      'export const App = () => <h1>Welcome back</h1>;\n',
      `${T}\n\nexport const App = () => {\n  const t = useT();\n  return <h1>{t\`Welcome back\`}</h1>;\n};\n`,
    ],
    [
      'an arrow whose value is in parentheses',
      'export const App = () => (\n  <h1>Welcome back</h1>\n);\n',
      `${T}\n\nexport const App = () => {\n  const t = useT();\n  return (\n  <h1>{t\`Welcome back\`}</h1>\n);\n};\n`,
    ],
    [
      'memo and forwardRef, with their imports and quotes',
      'import { forwardRef, memo } from "react"\n\nexport const App = memo(forwardRef((props, ref) => {\n  // the title\n  return <h1 ref={ref}>Welcome back</h1>\n}))\n',
      'import { forwardRef, memo } from "react"\nimport { useT } from "@verbaly/react"\n\nexport const App = memo(forwardRef((props, ref) => {\n  const t = useT()\n  // the title\n  return <h1 ref={ref}>{t`Welcome back`}</h1>\n}))\n',
    ],
    [
      'a default export inside memo, by the name of its function',
      "import { memo } from 'react';\nexport default memo(function App() { return <h1>Welcome back</h1>; });\n",
      `import { memo } from 'react';\n${T}\nexport default memo(function App() { const t = useT(); return <h1>{t\`Welcome back\`}</h1>; });\n`,
    ],
    [
      'a statement that would go on with the line, in a file with no semicolons',
      "import { x } from './x'\nexport function App() {\n  [x].forEach(x)\n  return <h1>Welcome back</h1>\n}\n",
      `import { x } from './x'\nimport { useT } from '@verbaly/react'\nexport function App() {\n  const t = useT();\n  [x].forEach(x)\n  return <h1>{t\`Welcome back\`}</h1>\n}\n`,
    ],
  ])('%s', async (_, source, expected) => {
    const { code, result, again } = await wrap(source);
    expect(code).toBe(expected);
    expect(result.blocked).toEqual([]);
    expect(result.bound).toEqual([
      {
        file: 'src/App.tsx',
        components: ['App'],
        line: 'const t = useT()',
        from: '@verbaly/react',
      },
    ]);
    // what it wrote parses, is what extract reads, and has nothing left to wrap
    expect((parseModule(code, true) as { errors?: unknown[] }).errors).toEqual([]);
    expect(analyzeFile(code, 'App.tsx').tagged.map((msg) => msg.message)).toEqual(['Welcome back']);
    expect((await again()).wrapped).toEqual([]);
  });

  it('writes the line once per component, and in none that has no text', async () => {
    const { code, result } = await wrap(
      `export function One() {\n  return <h1>First title</h1>;\n}\nexport function Two({ rows }) {\n  return <ul>{rows.map((row) => <li key={row}>Open it</li>)}<li>Close it</li></ul>;\n}\nexport function Three() {\n  return <hr />;\n}\n`,
    );
    expect(result.bound[0]!.components).toEqual(['One', 'Two']);
    expect(code.match(/const t = useT\(\);/g)).toHaveLength(2);
    expect(code.slice(code.indexOf('Three'))).not.toContain('useT');
  });

  it('leaves alone the component that has its own, in a file with both', async () => {
    const one =
      "import { useT } from '@verbaly/react';\nexport function One() {\n  const t = useT();\n  return <h1>First title</h1>;\n}\n";
    const { code, result } = await wrap(
      `${one}export function Two() {\n  return <h1>Second title</h1>;\n}\n`,
    );
    expect(result.bound[0]!.components).toEqual(['Two']);
    expect(code.match(/const t = useT\(\);/g)).toHaveLength(2);
    expect(code.match(/import \{ useT \}/g)).toHaveLength(1);
    expect(code).toContain('{t`First title`}');
    expect(code).toContain('{t`Second title`}');
  });

  it('goes in the import the file already has, and after use client', async () => {
    const held = await wrap(
      'import { Trans } from \'@verbaly/react\';\nexport function App() {\n  return <p title="Good day"><Trans>Read <b>it</b></Trans></p>;\n}\n',
    );
    expect(held.code).toContain("import { Trans, useT } from '@verbaly/react';");
    const { code } = await next(
      "'use client';\n\nexport function Card() {\n  return <p>Hello there</p>;\n}\n",
      'components/Card.tsx',
    );
    expect(code).toMatch(/^'use client';\n\nimport { useT } from '@verbaly\/next\/client';\n/);
  });

  it('keeps the line endings of the file', async () => {
    const { code } = await wrap(
      'export function App() {\r\n  return <h1>Welcome back</h1>;\r\n}\r\n',
    );
    expect(code).toContain('  const t = useT();\r\n');
    expect(code.replaceAll('\r\n', '')).not.toContain('\n');
  });

  it('says what it adds, before it writes and after', async () => {
    const { result } = await wrap('export const App = () => <h1>Welcome back</h1>;\n');
    const line = '  src/App.tsx  `const t = useT()` from @verbaly/react, in App';
    expect(formatWrapResult(result, false)).toMatchObject({
      counts: 'would wrap 1 text in 1 file',
      lines: expect.arrayContaining(['  and would add the line that brings t:', line]),
    });
    expect(formatWrapResult(result, true).lines).toEqual(
      expect.arrayContaining(['  added the line that brings t:', line]),
    );
  });
});

describe('wrap in Next takes the side of the component', () => {
  it('waits for getT in a page, which starts to be async', async () => {
    const { code, result } = await next(
      'export default function Page() {\n  return <h1>Welcome back</h1>;\n}\n',
      'app/about/page.tsx',
    );
    expect(code).toBe(
      "import { getT } from '@verbaly/next/server';\n\nexport default async function Page() {\n  const t = await getT();\n  return <h1>{t`Welcome back`}</h1>;\n}\n",
    );
    expect(result.bound[0]).toMatchObject({ line: 'const t = await getT()' });
  });

  it('does the same in any component that already waits', async () => {
    const { code } = await next(
      'export const Card = async () => <p>Hello there</p>;\n',
      'components/Card.tsx',
    );
    expect(code).toContain('export const Card = async () => {\n  const t = await getT();\n');
  });

  // the one that works on both sides, so nobody has to know which one the file is on
  const SHARED = "import { useT } from '@verbaly/next/client';\n\n";
  it.each([
    ['a shared component', 'components/Card.tsx', 'const on = true;'],
    ['a file called page outside the App Router', 'features/about/page.tsx', 'const on = true;'],
    ['a page that calls a hook, which cannot wait', 'app/page.tsx', 'use(params);'],
  ])('takes useT in %s', async (_, file, first) => {
    const body = `\n  ${first}\n  return <h1>`;
    const page = `export default function Page({ params }) {${body}Welcome back</h1>;\n}\n`;
    const { code, result } = await next(page, file);
    expect(code).toBe(
      SHARED +
        page
          .replace('{ params }) {', '{ params }) {\n  const t = useT();')
          .replace('Welcome back', '{t`Welcome back`}'),
    );
    expect(result.bound).toEqual([
      { file, components: ['Page'], line: 'const t = useT()', from: '@verbaly/next/client' },
    ]);
  });

  it('gives each component of a file its own, with one import for each', async () => {
    const { code, result } = await next(
      'export default async function Page() {\n  return <Row><h1>Welcome back</h1></Row>;\n}\n\nfunction Row({ name }) {\n  useId();\n  return <p>Hi there {name}</p>;\n}\n',
      'app/page.tsx',
    );
    expect(code).toBe(
      "import { getT } from '@verbaly/next/server';\nimport { useT } from '@verbaly/next/client';\n\nexport default async function Page() {\n  const t = await getT();\n  return <Row><h1>{t`Welcome back`}</h1></Row>;\n}\n\nfunction Row({ name }) {\n  const t = useT();\n  useId();\n  return <p>{t`Hi there ${name}`}</p>;\n}\n",
    );
    expect(result.bound.map(({ components }) => components)).toEqual([['Page'], ['Row']]);
    expect(formatWrapResult(result, true).counts).toBe('wrapped 2 texts in 1 file');
  });

  it.each([
    ['a page of the pages folder', 'pages/index.tsx', '', {}],
    ['a component one of them may show', 'components/Card.tsx', '', { 'pages/index.tsx': '' }],
    ['one written in js', 'components/Card.tsx', '', { 'pages/index.js': '' }],
    ['one in a folder of theirs', 'components/Card.tsx', '', { 'src/pages/shop/[id].tsx': '' }],
    ['a cached page', 'app/page.tsx', "'use cache';", {}],
  ])('waits in %s', async (_, file, first, extra) => {
    const source = `export default function Page({ params }) {\n  ${first}\n  return <h1>Welcome back</h1>;\n}\n`;
    const { code, result } = await next(source, file, extra);
    expect(code).toBe(source);
    expect(result.blocked).toHaveLength(1);
  });

  it('takes no endpoint for a page of theirs', async () => {
    const source = 'export const Card = () => <h1>Welcome back</h1>;\n';
    const { code } = await next(source, 'components/Card.tsx', { 'pages/api/auth.ts': '' });
    expect(code).toContain('const t = useT();');
  });

  // Next calls these, or something else draws them: a hook there ends the route
  it.each([
    ['the icon of the app', 'app/icon.tsx', ''],
    ['the image of a page', 'app/blog/[slug]/opengraph-image2.tsx', ''],
    ['a route', 'app/feed/route.tsx', ''],
    ['an image drawn anywhere', 'lib/card.tsx', "import { ImageResponse } from 'next/og';\n"],
    ['an email', 'components/Hi.tsx', "import { Html } from '@react-email/components';\n"],
    ['a folder of emails', 'emails/hi.tsx', ''],
  ])('leaves %s alone, and says whose language it is in', async (_, file, before) => {
    for (const kind of ['function', 'async function']) {
      const source = `${before}export default ${kind} Hi() {\n  return <h1>Welcome back</h1>;\n}\n`;
      const { code, result } = await next(source, file);
      expect(code).toBe(source);
      expect(result.blocked[0]?.binding).toContain('`await getT({ locale })`');
    }
    const shown = 'export const MenuIcon = () => <b title="Open it" />;\n';
    expect((await next(shown, 'components/icon.tsx')).code).toContain('const t = useT();');
  });

  it('takes useT where the type of a page is written, since a promise would not fit it', async () => {
    const source =
      'export default function Page(): JSX.Element {\n  return <h1>Welcome back</h1>;\n}\n';
    expect((await next(source, 'app/page.tsx')).code).toContain(
      'Page(): JSX.Element {\n  const t = useT();',
    );
    const arrow =
      'const Page: FC = () => {\n  return <h1>Welcome back</h1>;\n};\nexport default Page;\n';
    expect((await next(arrow, 'app/page.tsx')).code).toContain(
      'const Page: FC = () => {\n  const t = useT();',
    );
  });
});

// a sentence with marked words goes whole, so a translator can move them
describe('wrap writes a <Trans> around a sentence with marked words', () => {
  const page = (jsx: string, before = '') =>
    `${before}export const App = () => (\n  <p>${jsx}</p>\n);\n`;
  const IMPORT = "import { Trans } from '@verbaly/react';\n\n";

  it.each([
    ['a link', 'New here? <Link to="/up">Sign up</Link>', 'New here? <link>Sign up</link>'],
    ['a tag of the browser', 'Ship <b>twice</b> as fast', 'Ship <b>twice</b> as fast'],
    [
      'a value inside one',
      'You are on <strong>{plan.name}</strong>',
      'You are on <strong>{name}</strong>',
    ],
    [
      'two of the same',
      '<a href="/a">Terms</a> and <a href="/b">Privacy</a>',
      '<a>Terms</a> and <a2>Privacy</a2>',
    ],
    ['a break', 'Not yet. <br /> Stay tuned', 'Not yet. <br/> Stay tuned'],
    ['an icon among the words', 'Press <PlayIcon /> to start', 'Press <playicon/> to start'],
    [
      'words in words',
      'Read <a href="/"><b>all</b> of it</a> now',
      'Read <a><b>all</b> of it</a> now',
    ],
  ])('with %s, as the message extract reads back', async (_, jsx, message) => {
    const { code, result } = await wrap(page(jsx));
    expect(code).toBe(IMPORT + page(`<Trans>${jsx}</Trans>`));
    expect(result.wrapped).toEqual([{ file: 'src/App.tsx', line: 2, text: message, kind: 'rich' }]);
    expect(analyzeFile(code, 'App.tsx').tagged.map((found) => found.message)).toEqual([message]);
    expect(analyzeFile(code, 'App.tsx').skipped ?? []).toEqual([]);
  });

  it('keeps the indentation and the icons of both ends outside', async () => {
    const { code } = await wrap(
      page('\n    <PlayIcon />{" "}\n    New here?{" "}\n    <a href="/up">Sign up</a>\n  '),
    );
    expect(code).toBe(
      IMPORT +
        page(
          '\n    <PlayIcon />{" "}\n    <Trans>New here?{" "}\n    <a href="/up">Sign up</a></Trans>\n  ',
        ),
    );
  });

  it('brings t and Trans in one import, and adds to the one the file has', async () => {
    const both = 'export const App = () => <div><h1>Hi you</h1><p>Ship <b>it</b></p></div>;\n';
    expect((await wrap(both)).code).toContain("import { useT, Trans } from '@verbaly/react';\n");
    const has = "import { useT } from '@verbaly/react';\n";
    expect((await wrap(has + page('Ship <b>it</b>'))).code).toContain(
      "import { useT, Trans } from '@verbaly/react';\n",
    );
    const own = "import { Trans } from '@verbaly/react';\n";
    expect((await wrap(own + page('Ship <b>it</b>'))).code).toBe(
      own + page('<Trans>Ship <b>it</b></Trans>'),
    );
  });

  it('takes the side of the component in Next, and the one that works on both for two', async () => {
    const shown = (name: string, kind = '') =>
      `export ${kind}function ${name}() {\n  return <p>Ship <b>it</b></p>;\n}\n`;
    const from = async (source: string, file: string) =>
      /Trans \} from '(.*)'/.exec((await next(source, file)).code)?.[1];
    expect(await from(shown('Page', 'default '), 'app/page.tsx')).toBe('@verbaly/next/server');
    expect(await from(shown('Card', 'async '), 'components/Card.tsx')).toBe('@verbaly/next/server');
    expect(await from(shown('Card'), 'components/Card.tsx')).toBe('@verbaly/next/client');
    expect(await from(`'use client';\n${shown('Card')}`, 'app/Card.tsx')).toBe(
      '@verbaly/next/client',
    );
    const two = shown('Card', 'async ') + shown('Row');
    expect(await from(two, 'components/Card.tsx')).toBe('@verbaly/next/client');
  });

  it.each([
    [
      'a part of the screen',
      'Name <Input /> <p>As in your passport</p> or so',
      'As in your passport',
    ],
    ['a component with parts', 'Billing <Card><h2>Press B</h2></Card>', 'Press B'],
  ])(
    'leaves the sentence to a person beside %s, and still reads inside',
    async (_, jsx, inside) => {
      const { code, result } = await wrap(page(jsx));
      expect(result.skipped).toHaveLength(1);
      expect(result.wrapped.map(({ text }) => text)).toEqual([inside]);
      expect(code).toContain(`{t\`${inside}\`}`);
      expect(code).not.toContain('<Trans>');
    },
  );

  it.each([
    ['words picked in the code', "Delete <b>{n}</b> {n > 1 ? 'tasks' : 'task'}"],
    ['markup picked in the code', 'Billed yearly {on && <b>save 20%</b>} or not'],
    ['a label of its own inside', 'Read <a title="The terms" href="/">this</a> first'],
    ['a component that may be one of its words', 'Press <Key>Enter</Key> to go on'],
    ['a value that opens it', '{lead} and <b>the rest</b> of it'],
    ['a t somebody started', 'Read {t`this`} <b>first</b>'],
  ])('leaves to a person a sentence with %s', async (_, jsx) => {
    const { code, result } = await wrap(page(jsx));
    expect(code).toBe(page(jsx));
    expect(result.skipped).toHaveLength(1);
  });

  it('leaves it where Trans is the word of somebody else, or nothing says where it comes from', async () => {
    for (const from of ['react-i18next', './i18n']) {
      const source = page(
        'Ship <b>it</b>',
        `import { Trans } from '${from}';\nexport const x = Trans;\n`,
      );
      expect((await wrap(source)).code).toBe(source);
    }
    const plain = page('Ship <b>it</b>');
    expect((await wrap(plain, 'src/App.tsx', { vite: '8', react: '19' })).code).toBe(plain);
    const ship = 'return <p>Ship <b>it</b></p>;';
    for (const cached of [
      `'use cache';\nexport default async function Page() {\n  ${ship}\n}\n`,
      `export async function getTerms() {\n  'use cache';\n  ${ship}\n}\n`,
      `export async function Page() {\n  'use cache';\n  const Row = () => {\n    ${ship}\n  };\n  return <Row />;\n}\n`,
    ]) {
      expect((await next(cached, 'app/page.tsx')).code).toBe(cached);
    }
  });
});

describe('wrap still waits where it would have to guess', () => {
  const page = (body: string) => `export function App() {\n  ${body}\n}\n`;
  it.each([
    ['no component around it', 'export const links = [{ label: <b>Open the docs</b> }];\n'],
    ['a function that is no component', 'export function row() {\n  return <b>Open it</b>;\n}\n'],
    ['a constant', 'export const ROW_CELLS = () => <b>Open it</b>;\n'],
    [
      'a class',
      'export class App extends Component {\n  render() {\n    return <b>Open it</b>;\n  }\n}\n',
    ],
    [
      'the default of a prop',
      'export function App({ icon = <b>Open it</b> }) {\n  return icon;\n}\n',
    ],
    [
      'a class inside a component',
      page(
        'class In extends C {\n    render() {\n      return <b>Open it</b>;\n    }\n  }\n  return <In />;',
      ),
    ],
    ['a memo with its list', page('return useMemo(() => <b>Open it</b>, []);')],
    [
      'one that is called and not rendered',
      'function Row() {\n  return <b>Open it</b>;\n}\nexport const App = ({ on }) => (on ? Row() : null);\n',
    ],
    [
      'a t that is something else',
      "import t from './theme';\n" + page('return <b style={t.b}>Open it</b>;'),
    ],
    [
      'a useT of their own',
      "import { useT } from './i18n';\nexport const used = useT;\n" +
        page('return <b>Open it</b>;'),
    ],
    [
      'an async component in a browser',
      'export async function App() {\n  return <b>Hi you</b>;\n}\n',
    ],
    [
      'a comment before the value of the arrow',
      'export const App = () => /* => */ <b>Open it</b>;\n',
    ],
    [
      'one component in doubt beside one that is not',
      page('return <b>Open it</b>;') + 'export const cell = <i>Close it</i>;\n',
    ],
  ])('%s', async (_, source) => {
    const { code, result } = await wrap(source);
    expect(code).toBe(source);
    expect(result.bound).toEqual([]);
    expect(result.blocked).toHaveLength(1);
  });

  const APP = 'export const App = () => <h1>Welcome back</h1>;\n';
  it.each([
    ['an app of Vite a server writes, with no index.html', VITE, {}],
    ['an island of Astro', { ...VITE, astro: '7', '@verbaly/astro': '*' }, { 'index.html': '' }],
    ['a project that also has Vue', { ...VITE, vue: '3' }, { 'index.html': '' }],
    ['a project with no @verbaly/react yet', { vite: '8', react: '19' }, { 'index.html': '' }],
    ['a project nothing builds', { react: '19', '@verbaly/react': '*' }, { 'index.html': '' }],
  ])('%s', async (_, dependencies, extra) => {
    const { code, result } = await wrap(APP, 'src/App.tsx', dependencies, extra);
    expect(code).toBe(APP);
    expect(result.blocked).toHaveLength(1);
  });
});
