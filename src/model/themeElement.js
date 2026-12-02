/**
 * A panel row the overlay engine keeps in sync without synthetic DOM events.
 *
 * @typedef {object} ElementRow
 * @property {(checked: boolean) => void} setActivated
 * @property {(visible: boolean) => void} setVisible
 * @property {() => void} remove
 */

/**
 * @typedef {object} ThemeElement
 * @property {string|null} id            Unique id assigned once matched to a DOM node.
 * @property {string|null} propertyHook   Full theme hook, e.g. "node__article".
 * @property {string|null} objectType     Base object type, e.g. "node" (hook split on "__").
 * @property {Array<{suggestion: string, activated: boolean}>|null} suggestions
 * @property {string|null} filePath       Path to the active template file.
 * @property {Element|null} dataNode      The real DOM element this entry describes.
 * @property {Element|null} instanceLayer Populated later by the overlay engine.
 * @property {import('../render/overlayLayer.js').StickyGroup|null} stickyGroup
 *   Set by the overlay engine's `setupStickyTracking` if `dataNode` sits
 *   under a `position: sticky` ancestor — the shared group object (one
 *   per distinct ancestor) used to flip positioning strategy live.
 * @property {Map<string, ElementRow>} rows The panel's rows for this
 *   element, keyed by view (`'listed'`, `'branched'`, `'grouped'`,
 *   `'cache'`). The overlay engine notifies every entry on selection and
 *   visibility changes, so a view can't be forgotten.
 */

/**
 * Creates a fresh, empty theme element. Used while scanning comment nodes,
 * and once per match.
 *
 * @returns {ThemeElement}
 */
export function createEmptyThemeElement() {
  return {
    id: null,
    propertyHook: null,
    objectType: null,
    suggestions: null,
    filePath: null,
    dataNode: null,
    instanceLayer: null,
    stickyGroup: null,
    rows: new Map(),
  };
}
