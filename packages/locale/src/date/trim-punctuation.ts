const trailingPunctuation = /[.,;\s]/u;

export function trimTrailingPunctuation(text: string): string {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-normalize-date
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-clock
  let end = text.length;
  while (end > 0 && trailingPunctuation.test(text[end - 1])) end--;
  return text.slice(0, end);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-clock
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-normalize-date
}
