import { getT } from '@verbaly/next/server';
import { Header } from '../components/Header';

export default async function Page() {
  const t = await getT();
  return (
    <main>
      <Header />
      <p>{t`Read the latest issue`}</p>
    </main>
  );
}
