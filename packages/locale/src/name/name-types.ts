// @cpt-begin:cpt-frontx-locale-flow-person-names-format:p1:inst-call-format-name
type NameOrder = 'givenFirst' | 'surnameFirst';
type NameLength = 'long' | 'medium' | 'short';
type NameUsage = 'referring' | 'addressing' | 'monogram';
type NameFormality = 'formal' | 'informal';

/** Structured name fields consumed by CLDR person name patterns. */
export type PersonName = {
  /** Honorific or title before the name. */
  title?: string;
  /** Primary given name. */
  given?: string;
  /** Secondary given names. */
  given2?: string;
  /** Full primary surname. */
  surname?: string;
  /** Separately supplied prefix of the primary surname. */
  surnamePrefix?: string;
  /** Primary surname without its prefix. */
  surnameCore?: string;
  /** Secondary surname. */
  surname2?: string;
  /** Generational suffix such as Jr. */
  generation?: string;
  /** Credentials or postnominals such as PhD. */
  credentials?: string;
  /** Alternate fields for informal patterns. */
  informal?: {
    /** Informal given name, such as a nickname. */
    given?: string;
  };
  /** Locale of the name used for order and spacing. Defaults to a locale inferred from the name’s script. */
  nameLocale?: string | Intl.Locale;
  /** The person’s given-name-first or surname-first preference. Defaults to the name locale’s ordering rules. */
  preferredOrder?: NameOrder;
};

/** Overrides for the locale’s person name pattern selection. */
export type PersonNameFormatOptions = {
  /** Pattern length for the available space. Defaults to the applicable CLDR length. */
  length?: NameLength;
  /** Referring text, direct address, or a monogram. Defaults to referring. */
  usage?: NameUsage;
  /** Formal or informal pattern. Defaults to the applicable CLDR formality. */
  formality?: NameFormality;
  /** Display order. Defaults to the person’s preferred order or the name locale’s ordering rules. */
  order?: NameOrder;
};
// @cpt-end:cpt-frontx-locale-flow-person-names-format:p1:inst-call-format-name

export type PatternKey = `${NameOrder}-${NameLength}-${NameUsage}-${NameFormality}`;
export type PatternSlot = number | readonly number[];

export type NameLocaleData = {
  readonly givenFirst: readonly string[];
  readonly surnameFirst: readonly string[];
  readonly length: NameLength;
  readonly formality: NameFormality;
  readonly nativeSpaceReplacement: string;
  readonly foreignSpaceReplacement: string;
  readonly initial: string;
  readonly initialSequence: string;
  readonly patternSet: number;
};
