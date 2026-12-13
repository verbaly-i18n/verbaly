// Every route answers JSON and every failure has to read like a sentence, so it is asked once here.
export interface Answer<T> {
  value?: T;
  error?: string;
  // 0 is a server that did not answer at all
  status: number;
  // a save that lost to another writer brings the text that is on disk
  now?: string;
}

export async function ask<T>(
  token: string,
  path: string,
  // an intersection narrows body, it does not replace it, so the fetch shape is omitted first
  init?: Omit<RequestInit, 'body'> & { body?: unknown },
): Promise<Answer<T>> {
  const join = path.includes('?') ? '&' : '?';
  let response: Response;
  try {
    response = await fetch(`${path}${join}t=${encodeURIComponent(token)}`, {
      ...init,
      headers: init?.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    return { error: 'Studio is not answering, is it still running?', status: 0 };
  }
  const { status } = response;
  const body = (await response.json().catch(() => ({}))) as T & { error?: string; now?: string };
  if (!response.ok) {
    const error = body.error?.replace(/^\[verbaly\] /, '') ?? `Studio answered ${status}`;
    return { error, status, ...(typeof body.now === 'string' && { now: body.now }) };
  }
  return { value: body, status };
}
