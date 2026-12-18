import { Trans, useLocale, useT } from '@verbaly/react';

const name = 'Ada';
const count: number = 2;
const total = 1234.5;
const days = -1;

export default function App() {
  const t = useT();
  const [, setLocale] = useLocale();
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
      <button data-switch onClick={() => setLocale('es')}>
        es
      </button>
    </main>
  );
}
