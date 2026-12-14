const unicodeExtension = /(?:^|-)u-((?:[a-z0-9]{2,8}-)*[a-z0-9]{2,8})(?=-|$)/u;

export function getUnicodeKeywords(locale: Intl.Locale): ReadonlyMap<string, string> {
  const tag = locale.toString().split('-x-')[0];
  const subtags = unicodeExtension.exec(tag)?.[1].split('-') ?? [];
  const keywords = new Map<string, string>();
  let key: string | undefined;
  for (const subtag of subtags) {
    if (subtag.length === 2) {
      key = subtag;
      keywords.set(key, '');
    } else if (key !== undefined) {
      const value = keywords.get(key);
      keywords.set(key, value ? `${value}-${subtag}` : subtag);
    }
  }
  return keywords;
}
