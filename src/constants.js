/**
 * Class names, element IDs, data attributes, storage keys and defaults
 * shared by the JS and `sass/visual-debugger.scss`. Add a name here rather
 * than inlining a string in render code or Sass.
 */

export const CLASS_NAMES = {
  // Shared / top-level.
  visualDebugger: 'visual-debugger',
  initialized: 'visual-debugger--initialized',

  // Overlay (instance layers).
  baseLayer: 'visual-debugger--base',
  instanceLayer: 'instance-element',
  instanceLayerUnchecked: 'instance-element--unchecked',
  instanceLayerChecked: 'instance-element--checked',
  instanceLayerHover: 'instance-element--hover',
  objectType: 'object-type',
  /**
   * Builds the per-type modifier class (e.g. `object-type--node`) that
   * `base/_types.scss` uses to set `--vd-color--object-type` in its scope.
   *
   * @param {string} objectType e.g. `'node'`, or `''` for the bare prefix
   *   (used to find and remove a previously applied type class).
   * @returns {string}
   */
  objectTypeTyped: (objectType) => `object-type--${objectType}`,
  iconActivated: 'icon-checkbox-checked',
  iconDeactivated: 'icon-checkbox-unchecked',
  checkboxToggle: 'checkbox-toggle',
  checkboxToggleWrapper: 'checkbox-toggle-wrapper',
  spanToggle: 'span-toggle',
  activated: 'item-activated',
  deactivated: 'item-deactivated',

  // Controller panel.
  controllerBaseLayer: 'visual-debugger--controller',
  controllerDeactivated: 'visual-debugger--deactivated',
  form: 'activation-form',
  formWrapper: 'activation-form-wrapper',
  content: 'content-auto-scroll',
  elementInfoTextContent: 'tag',
  elementInfoEmpty: 'tag--empty',
  activeElementLayer: 'active-element',
  activeElementInfo: 'active-element__info',
  selectedElement: 'selected-element',
  selectedElementInfoWrapper: 'selected-element__info-wrapper',
  selectedElementInfo: 'selected-element__info',
  selectedElementSuggestionsWrapper: 'selected-element__suggestions-wrapper',
  selectedElementSuggestions: 'selected-element__suggestions',
  selectedElementTemplateFilePathWrapper: 'selected-element__template-file-path-wrapper',
  selectedElementTemplateFilePath: 'selected-element__template-file-path',
  selectedElementCacheDetailsWrapper: 'selected-element__cache-details-wrapper',
  selectedElementCacheDetails: 'selected-element__cache-details',
  selectedElementCacheDetailsField: 'selected-element__cache-details__field',
  contentCopyData: 'content-copy-data',
  iconSelectedTrue: 'icon-selected-true',
  iconSelectedFalse: 'icon-selected-false',
  iconEye: 'icon-eye',
  iconEyeBlocked: 'icon-eye-blocked',
  iconToggleOn: 'icon-toggle-on',
  iconToggleOff: 'icon-toggle-off',
  iconControllerActivated: 'icon-controller-activated',
  iconControllerDeactivated: 'icon-controller-deactivated',
  iconCopyToClipboard: 'icon-copy',
  iconCheck: 'icon-circle-checked-outline',
  iconSlideResize: 'icon-slide-resize',
  // Disclosure chevron, rotated by CSS for expanded vs collapsed.
  iconNavigateNext: 'icon-navigate-next',
  // Placeholder in a childless Branched row's disclosure slot, keeping it
  // aligned with sibling rows that have a disclosure button.
  iconMinus: 'icon-minus',
  iconClear: 'icon-clear',
  iconSquare: 'icon-square',
  iconWithinContent: 'icon-within-content',
  clickDragButton: 'click-drag-button',
  // Hidden on screen, still read by screen readers.
  visuallyHidden: 'visually-hidden',
  // Strip at the top of the panel, shown only in dev builds.
  devBuildBadge: 'dev-build-badge',

  // "No debug data" placeholder, shown instead of the tabs when there are
  // no theme elements.
  emptyState: 'empty-state',
  emptyStateTitle: 'empty-state__title',
  emptyStateMessage: 'empty-state__message',
  emptyStateHint: 'empty-state__hint',

  // Tabbed navigation. `tabActive` also marks the active Items sub-view
  // and its switcher button.
  tabsNavigation: 'tabbed-navigation',
  tabsNavigationTabs: 'tabbed-navigation__tabs',
  tabsNavigationTab: 'tabbed-navigation__tab',
  tabsNavigationTabSelected: 'tabbed-navigation__tab--selected',
  tabsNavigationSeparator: 'tabbed-navigation__separator',
  tabActive: 'active',
  navTarget: 'nav-target',

  // Items tab (the "list" names predate the "Items" label) and its rows,
  // which the Cache tab and the Aggregate switch reuse.
  listElement: 'list',
  listElementContent: 'list__content',
  listItem: 'list-item',
  listItemActivation: 'list-item__activation',
  listItemVisibility: 'list-item__visibility',
  listElementItemSelectAll: 'list-item--select-all',

  // Items tab's type-to-filter box, above the sub-view switcher.
  // `filteredOut` hides a row or group that doesn't match.
  itemsFilter: 'items-filter',
  itemsFilterField: 'items-filter__field',
  itemsFilterInput: 'items-filter__input',
  itemsFilterClear: 'items-filter__clear',
  itemsFilterStatus: 'items-filter__status',
  filteredOut: 'filtered-out',

  // Items tab's Listed/Branched/Grouped sub-view switcher.
  itemsSubViewSwitcher: 'items-subview-switcher',
  itemsSubViewButton: 'items-subview-switcher__button',

  // Branched (tree) sub-view. `--collapsed` present = children hidden.
  branchedElementContent: 'branched__content',
  branchedItem: 'branched-item',
  branchedItemRow: 'branched-item__row',
  branchedItemChildren: 'branched-item__children',
  branchedItemDisclosure: 'branched-item__disclosure',
  branchedItemCollapsed: 'branched-item--collapsed',
  // A non-matching ancestor kept (dimmed) to show where a match sits.
  branchedItemFilterContext: 'branched-item--filter-context',

  // Grouped (by objectType) sub-view. `--collapsed` as in Branched.
  groupedElement: 'grouped',
  groupedElementContent: 'grouped__content',
  groupedAggregateRow: 'grouped__aggregate',
  groupedItem: 'grouped-item',
  groupedItemHeader: 'grouped-item__header',
  groupedItemDisclosure: 'grouped-item__disclosure',
  groupedItemCollapsed: 'grouped-item--collapsed',
  groupedItemChildren: 'grouped-item__children',
  // A group's show/hide-all switch, with its per-type color swatch.
  groupedItemSwitch: 'grouped-item__switch',

  // Cache tab.
  cacheElement: 'cache',
  cacheElementContent: 'cache__content',
  cacheItem: 'cache-item',
  cacheItemHeader: 'cache-item__header',
  cacheItemNoElement: 'cache-item__no-element',
};

export const IDS = {
  // The Shadow DOM host appended to the document. Its only identifying
  // attribute, so page CSS has nothing to match.
  controllerHost: 'visual-debugger--controller-host',
  controllerActiveElementInfo: 'visual-debugger--controller--active-element--info',
  controllerElementInfo: 'visual-debugger--controller-layer--info',
  controllerElementSuggestions: 'visual-debugger--controller-layer--suggestions',
  controllerElementTemplateFilePath: 'visual-debugger--controller-layer--template-file-path',
  controllerElementCacheDetails: 'visual-debugger--controller-layer--cache-details',
  controllerActivationCheckbox: 'debuggerActivationCheckbox',
  controllerButtonSelected: 'visual-debugger--controller-layer--button--selected',
  controllerElementSelected: 'visual-debugger--controller-layer--selected',
  controllerButtonList: 'visual-debugger--controller-layer--button--list',
  controllerElementList: 'visual-debugger--controller-layer--list',
  controllerButtonCache: 'visual-debugger--controller-layer--button--cache',
  controllerElementCache: 'visual-debugger--controller-layer--cache',
};

export const LAYER_ATTRIBUTES = {
  layerId: 'data-vd-id',
  // A node can be both a themed element and a cached render array, so the
  // cache parser's dedup marker is separate from `layerId`.
  cacheLayerId: 'data-vd-cache-id',
  layerTargetId: 'data-vd-target-id',
  controllerActivated: 'data-controller-activated',
  visible: 'data-vd-visible',
  // `'fixed'` when the node is `position: fixed` or under a clean fixed
  // ancestor (see `classifyPositionStrategy`); absent otherwise.
  positionStrategy: 'data-vd-position-strategy',
  // Marks an ancestor already confirmed as a clean fixed containing block.
  fixedContainingBlock: 'data-vd-fixed-root',
  // Marks sticky-tracking sentinels, so the mutation filter and the
  // parsers can ignore them.
  stickySentinelMarker: 'data-vd-sticky-sentinel',
};

export const STORAGE_KEYS = {
  debuggerActivated: 'debuggerActivated',
  controllerWidth: 'controllerWidth',
  itemsSubView: 'itemsSubView',
};

export const DEFAULTS = {
  initialControllerWidth: '400px',
  controllerDeactivatedGap: 10,
  itemsSubView: 'listed',
  // How long the copy button shows its success icon, in ms.
  copyFeedbackDuration: 1500,
};
