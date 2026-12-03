/**
 * Module Federation Manifest Type Definitions
 *
 * MfManifest contains package-level Module Federation 2.0 metadata shared
 * across all entries from the same MFE package. Per-module data (entries,
 * expose chunk, stylesheets) is carried by `exposes`.
 *
 * @packageDocumentation
 */
// @cpt-dod:cpt-frontx-dod-mfe-loading-manifest-field-discovery:p1

import type { SharedDepFetchList, SharedDepUnit } from '../unit-format/fetch-list';

/**
 * One `exposes[K]` record of a manifest: the entries the exposed module K
 * serves, its entry module chunk and its stylesheets.
 */
export interface MfManifestExpose {
  /** Ids of the registered `entry_mf.v1` instances this exposed module serves. */
  entries: string[];
  /** The entry module chunk, resolved against `metaData.publicPath`. */
  module: string;
  /** Stylesheets injected at mount, resolved against `metaData.publicPath`; absent means none. */
  css?: string[];
}

/**
 * Package-level metadata from `MfManifest.metaData`.
 * Contains everything needed to locate and load remote chunks.
 */
export interface MfManifestMetaData {
  /**
   * Public URL base path for all chunk assets.
   * All relative chunk paths in the exposes record and its assets are
   * resolved against this value (e.g. 'http://localhost:3001/' or '/').
   * A relative value ('/' or a document-relative path) is resolved against
   * the host document's base URL (`document.baseURI`) when the MFE is
   * loaded, and every relative chunk, shared-dependency and stylesheet path
   * resolves against that absolute base. The base always ends with '/': a value without
   * a trailing '/' names a directory ('https://cdn/mfe/x' is
   * 'https://cdn/mfe/x/'), and a query or hash is dropped. The empty string
   * names the document's own directory, like './'. A relative value needs a
   * host document; outside one, publicPath must be absolute. The resolved
   * URL must be http(s); any other scheme, such as data:, blob:, javascript:
   * or file:, fails the load. This is the contract of the mfe-loading
   * FEATURE (`cpt-frontx-algo-mfe-loading-manifest-discovery`,
   * `inst-md-read-public-path`), which binds every manifest producer.
   */
  publicPath: string;
  /**
   * Optional shared-file base location for resolving shared-file
   * locations — shared-unit locations — separate from the asset base location
   * (`publicPath`). When present, every shared-file location the manifest
   * carries — each unit's `location` — resolves against this value
   * (`cpt-frontx-algo-mfe-loading-manifest-discovery`,
   * `inst-md-resolve-shared-base`, `inst-md-resolve-location`); the own
   * chunks, the entry module and the stylesheets always resolve against
   * `publicPath`. When absent, shared-file locations resolve against the
   * asset base location (`publicPath`) instead. An absolute value (http(s)
   * URL) resolves to itself; a relative value resolves against the resolved
   * `publicPath` directory, and every unit location resolves against that
   * absolute base. The resolved URL must be
   * http(s); any other scheme fails the load. This is the contract of the
   * mfe-loading FEATURE, which binds every manifest producer
   * (see `cpt-frontx-adr-mfe-asset-discovery`).
   */
  sharedBase?: string;
}

/**
 * MFE manifest — package-level metadata for an MFE package.
 *
 * Contains metaData (publicPath, sharedBase), the exposes record, the unit
 * table and the fetch lists.
 *
 *
 * GTS Type: gts.frontx.mfes.mfe.mf_manifest.v1~
 */
export interface MfManifest {
  /** The GTS type ID for this manifest. */
  id: string;
  /** Package-level metadata: the asset base and shared base locations. */
  metaData: MfManifestMetaData;
  /** The exposed modules, keyed by exposed module name K (the `lists` key). */
  exposes: Record<string, MfManifestExpose>;
  /**
   * The unit table: every shared chunk the manifest's lists reference,
   * held once — location, content identity, answered specifiers and import
   * edges (`cpt-frontx-adr-shared-dep-reuse`). Required; empty when the
   * manifest's lists name no shared unit.
   */
  units: SharedDepUnit[];
  /**
   * Every fetch list, held once under its canonical key
   * (`cpt-frontx-algo-unit-format-contract-fetch-list-schema`,
   * `inst-emit-lazy-chunk-keys`): the exposed module name (e.g.
   * `'./lifecycle'`) for a module's list, and for a lazy target's or
   * pattern-import matching file's list the key a lazy call computes for
   * it, or the bare specifier of a target a bare dynamic import of a shared
   * package reaches. A lookup matches a key as an exact string. Each value is
   * a flat {@link SharedDepFetchList}, which references units of the unit
   * table by content identity and the lists it reaches by key. When the
   * entry being loaded has a list, the runtime requests the entry module,
   * every listed unit missing from the realm text cache and the list's
   * `ownChunks` in one round and mints per load in dependency order, with no
   * graph discovery. A manifest names a list for every exposed module it
   * serves: an exposed module without one fails the load.
   */
  lists: Record<string, SharedDepFetchList>;
}
