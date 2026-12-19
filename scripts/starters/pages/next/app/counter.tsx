'use client';
import { useState } from 'react';
import { Trans, useLocale, useT } from '@verbaly/next/client';

export function Counter() {
  const t = useT();
  const [, setLocale] = useLocale();
  const [left, setLeft] = useState<number>(1);
  return (
    <section>
      <p>{t`You have new messages`}</p>
      <p>{t`Only {${left} | one: # seat | other: # seats} left`}</p>
      <p>
        <Trans>
          Ask <b>Ada</b> for help
        </Trans>
      </p>
      <button data-more onClick={() => setLeft(left + 1)}>
        +
      </button>
      <button data-switch onClick={() => setLocale('es')}>
        es
      </button>
    </section>
  );
}
