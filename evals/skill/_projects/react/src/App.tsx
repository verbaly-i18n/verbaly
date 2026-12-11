import { useT } from '@verbaly/react';

export function App() {
  const t = useT();
  return <h1>{t`Bookshop`}</h1>;
}
