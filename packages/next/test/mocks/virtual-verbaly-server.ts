// live binding: a test picks whether this project's Next can read the root segment
export let rootLocale: (() => Promise<string | undefined>) | undefined;

export function setRootLocale(next: (() => Promise<string | undefined>) | undefined): void {
  rootLocale = next;
}

type PageMessages = (locale: string) => Promise<Record<string, string> | undefined>;

// what a build writes and development does not
export let pageMessages: PageMessages | undefined;

export function setPageMessages(next: PageMessages | undefined): void {
  pageMessages = next;
}
