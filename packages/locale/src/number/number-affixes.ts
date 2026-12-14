import { pasteSpaces } from '../internal/format-pattern.js';
import { getNumberFormat } from '../internal/formatters.js';
import { createBoundedCache } from '../internal/intl-cache.js';

function currencyParts(formatter: Intl.NumberFormat, value: number): string[] {
  return formatter
    .formatToParts(value)
    .filter((part) => part.type === 'currency')
    .map((part) => pasteSpaces(part.value));
}

const symbolOwners = createBoundedCache<{
  all: Map<string, string>;
  standard: Map<string, Set<string>>;
}>();
// CLDR 48 includes historic and special-purpose currencies omitted by Intl.supportedValuesOf.
const cldrCurrencies = [
  'ADP AED AFA AFN ALK ALL AMD ANG AOA AOK AON AOR ARA ARL ARM ARP ARS ATS AUD AWG AZM AZN',
  'BAD BAM BAN BBD BDT BEC BEF BEL BGL BGM BGN BGO BHD BIF BMD BND BOB BOL BOP BOV BRB BRC',
  'BRE BRL BRN BRR BRZ BSD BTN BUK BWP BYB BYN BYR BZD CAD CDF CHE CHF CHW CLE CLF CLP CNH',
  'CNX CNY COP COU CRC CSD CSK CUC CUP CVE CYP CZK DDM DEM DJF DKK DOP DZD ECS ECV EEK EGP',
  'ERN ESA ESB ESP ETB EUR FIM FJD FKP FRF GBP GEK GEL GHC GHS GIP GMD GNF GNS GQE GRD GTQ',
  'GWE GWP GYD HKD HNL HRD HRK HTG HUF IDR IEP ILP ILR ILS INR IQD IRR ISJ ISK ITL JMD JOD',
  'JPY KES KGS KHR KMF KPW KRH KRO KRW KWD KYD KZT LAK LBP LKR LRD LSL LTL LTT LUC LUF LUL',
  'LVL LVR LYD MAD MAF MCF MDC MDL MGA MGF MKD MKN MLF MMK MNT MOP MRO MRU MTL MTP MUR MVP',
  'MVR MWK MXN MXP MXV MYR MZE MZM MZN NAD NGN NIC NIO NLG NOK NPR NZD OMR PAB PEI PEN PES',
  'PGK PHP PKR PLN PLZ PTE PYG QAR RHD ROL RON RSD RUB RUR RWF SAR SBD SCR SDD SDG SDP SEK',
  'SGD SHP SIT SKK SLE SLL SOS SRD SRG SSP STD STN SUR SVC SYP SZL THB TJR TJS TMM TMT TND',
  'TOP TPE TRL TRY TTD TWD TZS UAH UAK UGS UGX USD USN USS UYI UYP UYU UYW UZS VEB VED VEF',
  'VES VND VNN VUV WST XAF XAG XAU XBA XBB XBC XBD XCD XCG XDR XEU XFO XFU XOF XPD XPF XPT',
  'XRE XSU XTS XUA XXX YDD YER YUD YUM YUN YUR ZAL ZAR ZMK ZMW ZRN ZRZ ZWD ZWG ZWL ZWR',
]
  .join(' ')
  .split(' ');
const currencyCodes = new Set([...Intl.supportedValuesOf('currency'), ...cldrCurrencies]);

const nameProbes = createBoundedCache<readonly { value: number; fractionDigits: number }[]>();
const nameOwners = createBoundedCache<Map<string, Set<string>>>();

function currencyNameProbes(locale: string) {
  return nameProbes(locale, () => {
    const samples = [
      ...Array.from({ length: 25 }, (_, value) => value),
      100,
      1_000,
      1_000_000,
      0.1,
      0.11,
      0.2,
      0.5,
      1.1,
      1.11,
      1.2,
      1.5,
      2.1,
      2.11,
      3.1,
    ];
    const byCategory = new Map<string, { value: number; fractionDigits: number }>();
    for (const fractionDigits of [0, 1, 2, 3]) {
      const rules = new Intl.PluralRules(locale, {
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      });
      for (const value of samples) {
        const category = rules.select(value);
        if (!byCategory.has(category)) byCategory.set(category, { value, fractionDigits });
      }
      if (byCategory.size === rules.resolvedOptions().pluralCategories.length) break;
    }
    return [...byCategory.values()];
  });
}

function currencyNames(locale: string, currency: string, numberingSystem: string): Set<string> {
  const names = new Set<string>();
  const formats = new Map<number, Intl.NumberFormat>();
  for (const { value, fractionDigits } of currencyNameProbes(locale)) {
    const formatter =
      formats.get(fractionDigits) ??
      new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        numberingSystem,
        currencyDisplay: 'name',
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      });
    formats.set(fractionDigits, formatter);
    for (const name of currencyParts(formatter, value)) names.add(name);
  }
  return names;
}

function currencyNameOwners(locale: string, numberingSystem: string) {
  return nameOwners(JSON.stringify([locale, numberingSystem]), () => {
    const owners = new Map<string, Set<string>>();
    for (const currency of currencyCodes) {
      for (const name of currencyNames(locale, currency, numberingSystem)) {
        const codes = owners.get(name) ?? new Set<string>();
        codes.add(currency);
        owners.set(name, codes);
      }
    }
    return owners;
  });
}

function currencySymbolOwners(locale: string, numberingSystem: string) {
  return symbolOwners(JSON.stringify([locale, numberingSystem]), () => {
    const all = new Map<string, string>();
    const standard = new Map<string, Set<string>>();
    for (const code of currencyCodes) {
      for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
        const formatter = new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: code,
          numberingSystem,
          currencyDisplay,
        });
        for (const token of currencyParts(formatter, 1)) {
          all.set(token, all.has(token) && all.get(token) !== code ? '' : code);
          if (currencyDisplay === 'symbol') {
            const owners = standard.get(token) ?? new Set<string>();
            owners.add(code);
            standard.set(token, owners);
          }
        }
      }
    }
    return { all, standard };
  });
}

function acceptsAlternateSymbol(
  locale: string,
  numberingSystem: string,
  currency: string,
  symbol: string,
): boolean {
  if (symbol === currency) return true;
  const owner = currencySymbolOwners(locale, numberingSystem).all.get(symbol);
  return owner === undefined || owner === currency;
}

const affixes = createBoundedCache<{
  markers: Set<string>;
  accounting: boolean;
  acceptsMarker: (token: string) => boolean;
}>();

export function numberAffixes(formatter: Intl.NumberFormat) {
  const { locale, style, currency, currencyDisplay, numberingSystem } = formatter.resolvedOptions();
  return affixes(
    JSON.stringify([locale, numberingSystem, style, currency, currencyDisplay]),
    () => {
      const markers = new Set<string>();
      let acceptsMarker: (token: string) => boolean = () => true;
      let accounting = false;
      if (currency && style === 'currency') {
        markers.add(currency);
        const options = { style, currency, numberingSystem } as const;
        const nativeSymbols = currencyParts(getNumberFormat(locale, options), 1);
        const names = currencyNames(locale, currency, numberingSystem);
        acceptsMarker = (token) => {
          const marker = pasteSpaces(token);
          if (marker === currency || nativeSymbols.includes(marker)) return true;
          if (names.has(marker) || currencyDisplay === 'name') {
            const owners = currencyNameOwners(locale, numberingSystem).get(marker);
            return !owners || (owners.size === 1 && owners.has(currency));
          }
          return acceptsAlternateSymbol(locale, numberingSystem, currency, marker);
        };
        for (const symbol of nativeSymbols) markers.add(symbol);
        const narrow = getNumberFormat(locale, { ...options, currencyDisplay: 'narrowSymbol' });
        for (const symbol of currencyParts(narrow, 1)) {
          if (acceptsAlternateSymbol(locale, numberingSystem, currency, symbol))
            markers.add(symbol);
        }
        for (const name of names) markers.add(name);
        const negative = getNumberFormat(locale, { ...options, currencySign: 'accounting' }).format(
          -1,
        );
        accounting = negative.startsWith('(') && negative.endsWith(')');
      } else if (style === 'percent') {
        for (const part of formatter.formatToParts(1)) {
          if (part.type === 'percentSign') markers.add(part.value);
        }
      }
      return { markers, accounting, acceptsMarker };
    },
  );
}

export function readAffixes(
  input: string,
  currency: string | undefined,
  markers: { keys: () => Iterable<string> },
  accounting: boolean,
  readBody: (body: string, negative: boolean, marker?: string) => void,
): void {
  const wrapped = accounting && input.startsWith('(') && input.endsWith(')');
  const unsigned = wrapped ? input.slice(1, -1) : input;
  const sign = /^[+−-]/u.exec(unsigned)?.[0];
  if (wrapped && sign) return;
  const negative = wrapped || sign === '-' || sign === '−';
  const signedBody = sign ? unsigned.slice(1) : unsigned;
  readBody(signedBody, negative);
  for (const marker of markers.keys()) {
    const matches = (part: string) =>
      marker === currency || currencyCodes.has(marker)
        ? /^[A-Za-z]{3}$/u.test(part) && part.toUpperCase() === marker
        : part === marker;
    if (matches(signedBody.slice(-marker.length))) {
      readBody(signedBody.slice(0, -marker.length).replace(/ $/u, ''), negative, marker);
    }
    if (matches(signedBody.slice(0, marker.length))) {
      let body = signedBody.slice(marker.length).replace(/^ /u, '');
      const innerSign = /^[+−-]/u.exec(body)?.[0];
      if (innerSign && (sign || wrapped)) continue;
      if (innerSign) body = body.slice(1);
      readBody(body, negative || innerSign === '-' || innerSign === '−', marker);
    }
  }
}

export function hasForeignCurrencyMarker(formatter: Intl.NumberFormat, marker: string): boolean {
  const { locale, numberingSystem, currency } = formatter.resolvedOptions();
  if (!currency || marker === currency) return false;

  const { standard, all } = currencySymbolOwners(locale, numberingSystem);
  const nativeOwners = standard.get(marker);
  const uniqueOwner = all.get(marker);
  if (
    currencyCodes.has(marker) ||
    (nativeOwners && [...nativeOwners].some((owner) => owner !== currency)) ||
    (uniqueOwner && uniqueOwner !== currency)
  ) {
    return true;
  }
  const names = /\p{L}/u.test(marker)
    ? currencyNameOwners(locale, numberingSystem).get(marker)
    : undefined;
  return names !== undefined && [...names].some((owner) => owner !== currency);
}
