// The clipboard can be denied, and half of what Studio does for an agent is a copy: the way back.
function selectAndCopy(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;top:-1000px;opacity:0';
  // inside the open dialog: outside it nothing can take the focus, and an empty copy says it worked
  (document.querySelector('dialog[open]') ?? document.body).append(field);
  const before = document.activeElement as HTMLElement | null;
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    before?.focus();
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return selectAndCopy(text);
  }
}
