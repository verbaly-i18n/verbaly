import { redirect } from 'next/navigation';
import { getRequestLocale } from '@verbaly/next/server';

export async function GET() {
  redirect(`/${await getRequestLocale()}`);
}
