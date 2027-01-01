/** `max` counts UTF-16 code units. Never split a surrogate pair or a run of digits, dots and commas. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const lineEnd = text.lastIndexOf('\n', max);
  if (lineEnd > 0) return text.slice(0, lineEnd);
  const space = text.slice(0, max + 1).search(/\s\S*$/);
  if (space > 0) return text.slice(0, space);
  let end = max;
  while (end > 0 && /[\d.,]/.test(text.charAt(end - 1)) && /[\d.,]/.test(text.charAt(end))) end--;
  if (/[\ud800-\udbff]/.test(text[end - 1] ?? '')) end--;
  return text.slice(0, end);
}
