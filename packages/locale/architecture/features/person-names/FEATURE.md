---
version: 1
description: Feature specification of the locale package's person-names entry point — formatting a structured person name with CLDR's person-name patterns for the display locale and the name's own script.
---

# Feature: Person Names

- [x] `p1` - **ID**: `cpt-frontx-locale-featstatus-person-names`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Show A Person's Name](#show-a-persons-name)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Name Locale Resolution](#name-locale-resolution)
  - [Pattern Selection And Filling](#pattern-selection-and-filling)
- [4. States (CDSL)](#4-states-cdsl)
  - [Name Formatting State Machine](#name-formatting-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Person-Name Formatting](#person-name-formatting)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-locale-featstatus-person-names` above carries this feature's identity instead.

### 1.1 Overview

Covers the `./name` entry point: the structured person-name type and the formatter that selects a CLDR person-name pattern by order, length, usage and formality, for the display locale or the name's own script, and fills it from the name's fields.

### 1.2 Purpose

Realizes the person-name requirement. `Intl` formats no names, and name order, spacing, initials and monograms vary by locale and by the script the name is written in; the generated CLDR patterns carry those rules.

**Requirements**: `cpt-frontx-locale-fr-person-name`, `cpt-frontx-locale-nfr-tree-shaking`

**Principles**: `cpt-frontx-locale-principle-standard-vocabulary`, `cpt-frontx-locale-principle-caller-owns-locale`

**Components**: `cpt-frontx-locale-component-person-names`, `cpt-frontx-locale-component-cldr-data`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-locale-actor-application-developer` | Supplies the name's fields, optionally its locale and the person's preferred order, and chooses length, usage and formality for the place the name is shown |
| `cpt-frontx-locale-actor-end-user` | Reads names shown in lists, greetings and compact labels |
| `cpt-frontx-locale-actor-cldr-release` | Source of the person-name patterns and per-locale name settings |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**: The locale-facts feature, for locale canonicalization and resolution and the formatter cache (`cpt-frontx-locale-algo-locale-facts-resolve-locale`, `cpt-frontx-locale-algo-locale-facts-cached-formatter`).

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-locale-usecase-display-value`

### Show A Person's Name

- [x] `p1` - **ID**: `cpt-frontx-locale-flow-person-names-format`

**Actor**: `cpt-frontx-locale-actor-application-developer`

**Realizes**: `cpt-frontx-locale-seq-format-value`

**Success Scenarios**:
- Developer shows a member list with referring names, a greeting with an addressing name, and an avatar label with a monogram, all from one structured name.
- A name written in a different script from the display locale is ordered and spaced by its own script's conventions.

**Error Scenarios**:
- The locale tag or the name's locale is malformed: `RangeError`.
- The requested combination of order, length, usage and formality has no pattern: `RangeError`.

**Steps**:
1. [x] - `p1` - Accept the display locale first, then the structured name and optional length, usage, formality and order. The name entry point exports the corresponding name and option types - `inst-call-format-name`
2. [x] - `p1` - System resolves the locales the name is formatted with (`cpt-frontx-locale-algo-person-names-resolve-locales`) - `inst-resolve-name-locales`
3. [x] - `p1` - Take length and formality from the options or the formatting locale's defaults, usage from the options or referring, and order from the options, the person's preferred order, or the order the name's locale implies - `inst-take-name-settings`
   1. [x] - `p1` - For locale-derived order, check the name's locale and its CLDR parents against the formatting locale's order lists, including region-only matches. Try the language and region without the script before the language alone. Default to given name first if no entry matches - `inst-locale-name-order`
4. [x] - `p1` - Find the pattern choices in the formatting locale's pattern set for that order, length, usage and formality - `inst-find-pattern-choices`
5. [x] - `p1` - **IF** the pattern set lacks an entry for those settings - `inst-if-no-pattern`
   1. [x] - `p1` - Throw `RangeError` - `inst-throw-no-pattern`
6. [x] - `p1` - Choose and fill a pattern from the matching choices (`cpt-frontx-locale-algo-person-names-fill-pattern`) - `inst-fill-name-pattern`
7. [x] - `p1` - **RETURN** the formatted name - `inst-return-name`

## 3. Processes / Business Logic (CDSL)

### Name Locale Resolution

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-person-names-resolve-locales`

**Input**: The display locale argument and the structured name

**Output**: The formatting locale and its name settings, the locale that decides order and the locale used for spacing and case

**Steps**:
1. [x] - `p1` - Resolve one display locale (`cpt-frontx-locale-algo-locale-facts-resolve-locale`) - `inst-resolve-display-locale`
2. [x] - `p1` - Infer the name's script from the first character with a known script in the surname (the surname core when no full surname is supplied), then the given name. Reuse bounded script lookups by character - `inst-infer-name-script`
   1. [x] - `p1` - Match characters against four-letter script codes from the generated CLDR table, skipping codes the runtime's Unicode engine lacks - `inst-supported-name-scripts`
3. [x] - `p1` - Use the explicit `nameLocale` or the likely locale of the inferred script for order, spacing and case. Apply the inferred script to the explicit locale when considering it for pattern selection - `inst-name-locale`
4. [x] - `p1` - **IF** the name's script is known and incompatible with the display locale's likely script. Treat scripts in a shared script group, such as Han within Japanese, as compatible - `inst-if-script-differs`
   1. [x] - `p1` - Use the name's locale with its inferred script when its inherited CLDR name-order lists differ from the root lists. Otherwise use the likely locale for the name's script and region - `inst-format-in-name-locale`
5. [x] - `p1` - **ELSE** format with the display locale - `inst-format-in-display-locale`
6. [x] - `p1` - Look up the formatting locale's name settings through its CLDR parent chain, requiring a matching script when the formatting locale specifies one and falling back to the root settings - `inst-lookup-name-settings`
7. [x] - `p1` - **RETURN** the formatting locale, its settings, the explicit name locale or the inferred one for ordering, and the name's own locale - `inst-return-name-locales`

### Pattern Selection And Filling

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-person-names-fill-pattern`

**Input**: The pattern choices for the selected settings, the structured name, the name's own locale and the formatting locale's name settings

**Output**: The formatted name

**Steps**:
1. [x] - `p1` - Read each candidate pattern's fields, modifiers and literal text, reusing a bounded cache of parsed patterns - `inst-parse-pattern`
2. [x] - `p1` - Choose the pattern whose fields the name fills most, preferring fewer empty fields on a tie - `inst-choose-pattern`
3. [x] - `p1` - Read each field from the name: an informal given name where the pattern asks for the informal form and one is given; the surname's prefix, core or whole surname as the pattern asks, joining a separately supplied prefix and core when no whole surname is given - `inst-read-fields`
4. [x] - `p1` - Apply each field's modifiers: a monogram takes the first grapheme, and an initial takes the first grapheme of each word with the locale's initial and initial-sequence patterns. Preserve intervening punctuation when the initial modifier requests it. Apply all-caps and initial-cap using the name locale's case rules - `inst-apply-modifiers`
5. [x] - `p1` - **IF** the name has a given name but no surname, and the pattern needs a surname and has no given-name field without the initial modifier - `inst-if-mononym`
   1. [x] - `p1` - Read the given name in the surname's place, as CLDR specifies for a single-name person - `inst-mononym`
6. [x] - `p1` - Fill the pattern, dropping empty fields together with the punctuation attached to them while keeping the whitespace at the join - `inst-populate-pattern`
7. [x] - `p1` - Replace spaces with the formatting locale's native space replacement when the selected formatting locale's language and the name's language are the same, or are both among Japanese, Chinese and Cantonese, and with its foreign space replacement otherwise - `inst-replace-spaces`
8. [x] - `p1` - **RETURN** the filled pattern - `inst-return-filled`

## 4. States (CDSL)

### Name Formatting State Machine

- [x] `p2` - **ID**: `cpt-frontx-locale-state-person-names-formatting`

**States**: REQUESTED, LOCALE_RESOLVED, PATTERN_SELECTED, FORMATTED, REJECTED

**Initial State**: REQUESTED

**Transitions**:
1. [x] - `p1` - **FROM** REQUESTED **TO** REJECTED **WHEN** the display locale or the name's `nameLocale` is malformed - `inst-st-name-malformed`
2. [x] - `p1` - **FROM** REQUESTED **TO** LOCALE_RESOLVED **WHEN** the formatting locale, its name settings, the ordering locale and the name's own locale are resolved - `inst-st-name-resolved`
3. [x] - `p1` - **FROM** LOCALE_RESOLVED **TO** REJECTED **WHEN** the formatting locale's pattern set has no pattern for the selected order, length, usage and formality - `inst-st-name-no-pattern`
4. [x] - `p1` - **FROM** LOCALE_RESOLVED **TO** PATTERN_SELECTED **WHEN** the pattern the name's fields fill most is chosen - `inst-st-name-selected`
5. [x] - `p1` - **FROM** PATTERN_SELECTED **TO** FORMATTED **WHEN** the pattern is filled and spaces are replaced - `inst-st-name-formatted`

## 5. Definitions of Done

### Person-Name Formatting

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-person-names-format`

The system **MUST** format a structured name with the generated CLDR patterns, selecting order, length, usage and formality from the options, the person's preferred order or the locale's defaults; **MUST** use the name's own script's conventions when it differs from the display locale's; **MUST** throw `RangeError` for a combination with no pattern; and **MUST** keep the person-name data reachable only from this entry point.

**Implements**:
- `cpt-frontx-locale-flow-person-names-format`
- `cpt-frontx-locale-algo-person-names-resolve-locales`
- `cpt-frontx-locale-algo-person-names-fill-pattern`
- `cpt-frontx-locale-state-person-names-formatting`

**Constraints**: `cpt-frontx-locale-constraint-generated-data`

**Touches**:
- Entities: `Person name`

## 6. Acceptance Criteria

- [x] A long formal monogram of a name with a given name, a secondary given name and a surname is the three initials in capitals, and a Japanese name's monogram is its first grapheme.
- [x] `{ given: 'Wei', surname: 'Wang', nameLocale: 'zh' }` in `en` formats surname first as `Wang Wei`.
- [x] `{ given: 'Zendaya' }` with a short formal monogram formats as `Z`, though the pattern asks only for a surname.
- [x] With the person's preferred order surname first, `en` formats `Wang Wei`; the `order` option `givenFirst` formats `Wei Wang`.
- [x] A Latin-script name shown with a Japanese display locale formats as the name's own locale formats it.
- [x] A malformed display locale or `nameLocale` throws `RangeError`.
- [x] An option combination with no pattern throws `RangeError`.
- [x] A sample of CLDR's own person-name test cases formats as CLDR expects.
