'use client';
import { useState } from 'react';
import { Trans, useSwitchLocale, useT } from '@verbaly/next/client';

export function Counter() {
  const t = useT();
  const switchLocale = useSwitchLocale();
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
      <button data-switch onClick={() => void switchLocale('es')}>
        es
      </button>
    </section>
  );
}
