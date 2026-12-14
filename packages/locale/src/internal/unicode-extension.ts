const unicodeExtension = /(?:^|-)u-((?:[a-z0-9]{2,8}-)*[a-z0-9]{2,8})(?=-|$)/u;

export function getUnicodeExtension(locale: Intl.Locale): string {
  const tag = locale.toString().split('-x-')[0];
  return unicodeExtension.exec(tag)?.[1] ?? '';
}
