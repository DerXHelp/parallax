/**
 * Data model shared by server and web: profiles, settings, registry entries, transcript items,
 * decisions, context/rate limits, host state, session summary and detail.
 * Design (normative): docs/wp/WP-02.md §5. Persisted schemas: new fields always with a default
 * (old files load without migration); otherwise bump the schema version (§13).
 */
export { turnInfoSchema, type TurnInfo } from './status';

export * from './model/url';
export * from './model/profiles';
export * from './model/settings';
export * from './model/computers';
export * from './model/host';
export * from './model/entries';
export * from './model/items';
export * from './model/decisions';
export * from './model/session';
export * from './model/files';
export * from './model/session-info';
export * from './model/git';
