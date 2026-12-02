/**
 * MFE Entry Module Federation Type Definitions
 *
 * MfeEntryMF routes an entry to the Module Federation handler. It adds no
 * fields: the manifest serving it is found by lookup, and the exposed module
 * is the `exposes` record that names the entry.
 *
 * @packageDocumentation
 */

import type { MfeEntry } from './index';

/**
 * Module Federation 2.0 implementation of MfeEntry
 * GTS Type: gts.frontx.mfes.mfe.entry.v1~frontx.mfes.mfe.entry_mf.v1~
 */
export interface MfeEntryMF extends MfeEntry {}
