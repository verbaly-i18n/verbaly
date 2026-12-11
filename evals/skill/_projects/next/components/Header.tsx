import { getT } from '@verbaly/next/server';

export async function Header() {
  const t = await getT();
  return <h1>{t`Welcome to the magazine`}</h1>;
}
