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

  it.each([
    ['a shared component, which is on the side of whoever imports it', 'components/Card.tsx', ''],
    ['a page of the pages folder', 'pages/index.tsx', ''],
    ['a file called page outside the App Router', 'features/about/page.tsx', ''],
    ['a page that calls a hook, which cannot wait', 'app/page.tsx', 'use(params);'],
    ['a cached page', 'app/page.tsx', "'use cache';"],
  ])('waits in %s', async (_, file, first) => {
    const source = `export default function Page({ params }) {\n  ${first}\n  return <h1>Welcome back</h1>;\n}\n`;
    const { code, result } = await next(source, file);
    expect(code).toBe(source);
    expect(result.blocked).toHaveLength(1);
  });

  it('waits where the type of a page is written, since a promise would not fit it', async () => {
    const source =
      'export default function Page(): JSX.Element {\n  return <h1>Welcome back</h1>;\n}\n';
    expect((await next(source, 'app/page.tsx')).code).toBe(source);
    const arrow =
      'const Page: FC = () => {\n  return <h1>Welcome back</h1>;\n};\nexport default Page;\n';
    expect((await next(arrow, 'app/page.tsx')).code).toBe(arrow);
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
  it.each(['src/App.test.tsx', 'src/App.stories.tsx', 'src/__tests__/App.tsx'])(
    'an example no visitor reads, %s',
    async (file) => {
      const { code, result } = await wrap(APP, file);
      expect(code).toBe(APP);
      expect(result.blocked).toHaveLength(1);
    },
  );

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
