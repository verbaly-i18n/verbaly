import { Trans, useLocale, useT } from '@verbaly/next/client';

// no 'use client': the page renders it on the server and the counter in the browser
export function Notice({ fresh }: { fresh?: boolean }) {
  const t = useT();
  const [locale] = useLocale();
  if (!fresh) return <p data-locale={locale}>{t`Free for everyone`}</p>;
  return (
    <p data-locale={locale}>
      <Trans>
        New this <b>month</b>
      </Trans>
    </p>
  );
}
