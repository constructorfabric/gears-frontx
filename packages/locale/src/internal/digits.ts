/** Converts decimal digits from any Unicode numbering system. */

const decimalDigitPattern = /\p{Nd}/u;

const decimalDigitGlobalPattern = /\p{Nd}/gu;

const isDecimalDigit = (code: number): boolean =>
  code >= 0 && decimalDigitPattern.test(String.fromCodePoint(code));

// Unicode encodes every decimal digit set as a run of ten starting at zero, but some
// runs sit back to back (the five mathematical digit styles), so the digit value is
// its distance from the start of the whole run, modulo ten.
/**
 * Converts Unicode decimal digits to their ASCII equivalents.
 *
 * @param text - Text that may contain digits from any Unicode decimal digit set.
 * @returns Text with ASCII digits and all other characters preserved.
 */
// @cpt-algo:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3
// @cpt-dod:cpt-frontx-locale-dod-locale-facts-ascii-digits:p3
export const toAsciiDigits = (text: string): string =>
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-return-ascii
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-foreach-digit
  text.replaceAll(decimalDigitGlobalPattern, (digit) => {
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-foreach-digit
    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-find-run-start
    const code = digit.codePointAt(0) ?? 0;
    let runStart = code;

    while (isDecimalDigit(runStart - 1)) {
      runStart -= 1;
    }
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-find-run-start

    // @cpt-begin:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-replace-digit
    return String((code - runStart) % 10);
    // @cpt-end:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-replace-digit
  });
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-ascii-digits:p3:inst-return-ascii
