import { vi } from 'vitest';

export function stubCurrencyNames(
  nameFor: (locale: string, currency: string) => string | undefined,
) {
  const formatToParts = Intl.NumberFormat.prototype.formatToParts;
  return vi.spyOn(Intl.NumberFormat.prototype, 'formatToParts').mockImplementation(function (
    this: Intl.NumberFormat,
    value,
  ) {
    const parts = formatToParts.call(this, value);
    const { locale, currency, currencyDisplay } = this.resolvedOptions();
    const name = currencyDisplay === 'name' && currency ? nameFor(locale, currency) : undefined;
    return name === undefined
      ? parts
      : parts.map((part) => (part.type === 'currency' ? { ...part, value: name } : part));
  });
}
