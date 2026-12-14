const trailingPunctuation = /[.,;\s]/u;

export function trimTrailingPunctuation(text: string): string {
  let end = text.length;
  while (end > 0 && trailingPunctuation.test(text[end - 1])) end--;
  return text.slice(0, end);
}
