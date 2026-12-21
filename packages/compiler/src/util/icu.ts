// the same test the runtime uses, asked of the catalogs so the parser ships only where it is read
export const ICU_ARG =
  /(^|[^{])\{\s*[a-zA-Z0-9_]+\s*,\s*(?:plural|selectordinal|select|number|date|time)\b/;

// one message, for whoever has to read its braces the way the runtime will
export function isIcu(message: string): boolean {
  return ICU_ARG.test(message);
}
