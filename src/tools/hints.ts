import { mintMeta } from '@chrischall/mcp-utils/mint';

/**
 * `_meta.mint` context-group hints for a PickUp Patrol tool — every tool here
 * is in the `school` group. The contract (intents, keys, alias limits) lives in
 * `@chrischall/mcp-utils/mint`.
 */
export const schoolMeta = mintMeta('school');

/** What people call changing how a child leaves school. */
export const DISMISSAL_ALIASES = ['pickup', 'dismissal', 'carpool', 'bus', 'going home', 'after school', 'school pickup'];
