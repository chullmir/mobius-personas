// Largo de un posteo según cuenta X: links 23, y emojis o alfabetos no latinos valen 2.
export const MAX = 280;
export function largo(text) {
  const plain = text.normalize('NFC').replace(/https?:\/\/\S+/gi, 'x'.repeat(23));
  let total = 0;
  for (const ch of plain) {
    const c = ch.codePointAt(0);
    total += c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247) ? 1 : 2;
  }
  return total;
}
