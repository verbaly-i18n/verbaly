import { useT } from '@verbaly/react';

export function Inbox({ count }: { count: number }) {
  const t = useT();
  return (
    <section>
      <h2>{t`Inbox`}</h2>
      <p>You have {count} new messages</p>
    </section>
  );
}
