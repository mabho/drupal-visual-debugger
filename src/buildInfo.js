/* global __VD_BUILD_INFO__ */

/**
 * How this bundle was built, stamped by build.mjs. `dev` is true only for
 * `npm run watch` / `npm run build:dev` output, never for a release build.
 * Falls back to an unstamped value when the source is used unbundled.
 *
 * @type {{version: string|null, dev: boolean, builtAt: string|null}}
 */
export const buildInfo = typeof __VD_BUILD_INFO__ !== 'undefined'
  ? __VD_BUILD_INFO__
  : { version: null, dev: false, builtAt: null };

/**
 * One-line description of a dev build, e.g.
 * "Dev build · v1.3.1 · compiled 14:32:05". Includes the date when the
 * build isn't from today.
 *
 * @returns {string}
 */
export function describeDevBuild() {
  const builtAt = buildInfo.builtAt ? new Date(buildInfo.builtAt) : null;
  const sameDay = builtAt && builtAt.toDateString() === new Date().toDateString();
  const when = builtAt ? (sameDay ? builtAt.toLocaleTimeString() : builtAt.toLocaleString()) : 'unknown time';
  return `Dev build · v${buildInfo.version ?? '?'} · compiled ${when}`;
}
