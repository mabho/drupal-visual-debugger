let counter = 0;

/**
 * Returns a page-unique id such as `element-12`.
 *
 * @param {string} prefix
 * @returns {string}
 */
export function uniqueId(prefix) {
  counter += 1;
  return `${prefix}-${counter}`;
}
