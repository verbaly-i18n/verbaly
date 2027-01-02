import { getT, Trans } from '@verbaly/next/server';
import { Counter } from './counter';
import { Notice } from './notice';

const name = 'Ada';
const count: number = 2;
const total = 1234.5;
const days = -1;

export default async function Page() {
  const t = await getT();
  return (
    <main>
      <h1>{t`Welcome back`}</h1>
      <p>{t`Hello ${name}`}</p>
      <p>{t`You have {${count} | one: # message | other: # messages}`}</p>
      <p>{t`Total: {${total}:currency/EUR}`}</p>
      <p>{t`Updated {${days}:relative/day}`}</p>
      <p>{t('guests', { count: 3 })}</p>
      <p>
        <Trans>
          Read the <a href="/terms">terms</a> before you go on
        </Trans>
      </p>
      <Notice />
      <Counter />
    </main>
  );
}
