// counts read like text, so the tool that translates apps never prints "1 messages"
export function counted(count: number, noun: string, many = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : many}`;
}

export function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

// what .replace(/\/+$/, '') returns, read from the end: that regex retries every run of slashes
export function trimTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 47) end -= 1;
  return text.slice(0, end);
}

// a string literal in single quotes, for the code we write where the rest of it uses them
export function singleQuoted(text: string): string {
  return `'${text.replace(/[\\']/g, '\\$&')}'`;
}

// a text in a string of a script: a component's block would end at a closing tag inside it
export function scriptText(text: string): string {
  return JSON.stringify(text).replace(/<(?=[/!])/g, '\\x3c');
}

// a text in a string of a template: a brace, a quote or a tag there ends the expression around it
export function markupText(text: string): string {
  const safe = text.replace(
    // eslint-disable-next-line no-control-regex -- a control character ends a string, or reads as space
    /[\u0000-\u001f\\'"`{}<>&\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `'${safe}'`;
}

// code unit order: localeCompare follows the machine's language, and two machines would disagree
export function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// a byte order mark is not part of what a file says: every reader of a file drops it first
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
