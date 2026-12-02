import { CLASS_NAMES, IDS, LAYER_ATTRIBUTES, STORAGE_KEYS, DEFAULTS } from '../constants.js';
import { webStorageAdapter } from '../storage/webStorageAdapter.js';
import { defaultStrings } from '../i18n/defaultStrings.js';
import { createOnOffSwitch } from './onOffSwitch.js';
import { buildInfo, describeDevBuild } from '../buildInfo.js';
import { uniqueId } from '../uniqueId.js';
// Generated at build time (build.mjs's buildPanelStyles(), gitignored) —
// the panel's compiled CSS plus base64-embedded icon font/Open Sans, for
// the panel's Shadow DOM (separate from the overlay's dist/*.css copies).
import panelStyles from '../../generated/panelStyles.css';

/**
 * Builds the fly-out inspector panel: activation toggle, active element
 * info, the Selected / Items (Listed/Branched/Grouped sub-views) / Cache
 * tabs, and the click-drag resize handle.
 *
 * A factory, not a singleton — each call returns an independent instance
 * with its own closured state.
 *
 * @param {object} [options]
 * @param {import('../storage/webStorageAdapter.js').StorageAdapter} [options.storage]
 *   Persistence for the activation toggle and panel width. Defaults to
 *   `webStorageAdapter` (`localStorage`); pass `createMemoryStorageAdapter()`
 *   or a `chrome.storage`-backed adapter in other hosting contexts.
 * @param {Partial<typeof defaultStrings>} [options.strings] Overrides
 *   merged over `defaultStrings` — e.g. `Drupal.t()`-resolved translations.
 * @param {import('../model/themeElement.js').ThemeElement[]} [options.themeElements]
 *   Every theme element found on the page — needed to build the Items tab.
 * @param {ReturnType<typeof import('./overlayLayer.js').createOverlayEngine>} [options.overlay]
 *   Used by the Items tab to select/show/hide/hover a theme element's
 *   overlay without going through synthetic DOM click()s.
 * @param {import('../model/cacheElement.js').CacheElement[]} [options.cacheElements]
 *   Every cache-debug block found on the page — needed to build the Cache
 *   tab. Independent of `themeElements`/`overlay` (see
 *   `drupalCacheDebugParser.js`); the Cache tab only appears when non-empty.
 * @param {ReturnType<typeof import('./overlayLayer.js').createOverlayEngine>} [options.cacheOverlay]
 *   A second, independent overlay engine instance driving `cacheElements`'
 *   overlays — only ever constructed over the subset with a resolved
 *   `dataNode` (see `index.js`).
 * @returns {object} Controller panel instance (see bottom of file for shape).
 */
export function createControllerPanel(options = {}) {
  const storage = options.storage ?? webStorageAdapter;
  const strings = { ...defaultStrings, ...options.strings };
  const themeElements = options.themeElements ?? [];
  const overlay = options.overlay ?? null;
  const cacheElements = options.cacheElements ?? [];
  const cacheOverlay = options.cacheOverlay ?? null;

  let activeThemeElement = null;
  let defaultThemeElement = null;
  // The panel's styled root, inside the shadow root — every function here
  // that queries/styles "the panel" operates on this, not panelHost.
  let panelRoot = null;
  // The light-DOM element appended to the document; owns the shadow root
  // panelRoot lives in. Exposed externally as `controllerLayer`.
  let panelHost = null;
  // Named handlers (not inline arrows) so destroy() can removeEventListener
  // them — registered on `document`, which outlives the panel. Assigned in
  // generateSliderButton().
  let handleSliderMouseMove = null;
  let handleSliderMouseUp = null;
  // Watches document.body; disconnected in destroy().
  let bodyOffsetObserver = null;
  // Collapse state that survives Branched/Grouped's full rebuilds: keyed
  // by `themeElement.id` and by `objectType`; no entry means expanded.
  const collapsedById = new Map();
  const groupCollapsedByType = new Map();
  // Rebuilt with each Grouped rebuild, but read by the Aggregate switch
  // and group disclosures in between.
  let groupSectionsByType = new Map();
  let currentGroupTypes = null;
  let aggregateSwitchControl = null;
  // The Items filter's text. Kept in this closure only, so it survives
  // tab and sub-view switches (and tab rebuilds) but not a page reload.
  let itemsFilterQuery = '';
  // Branched rows are matched by walking the tree's DOM; this maps each
  // `.branched-item` back to its theme element.
  const themeElementByTreeItem = new WeakMap();
  const branchedView = createLazySubView(CLASS_NAMES.branchedElementContent, rebuildBranchedView);
  const groupedView = createLazySubView(CLASS_NAMES.groupedElementContent, rebuildGroupedView);

  /**
   * Is `element` a `CacheElement`? Distinguishes the two kinds of
   * selectable element wherever `activeThemeElement`/`defaultThemeElement`
   * is read, by checking for `cacheHit` rather than an explicit `kind` tag.
   *
   * @param {import('../model/themeElement.js').ThemeElement|import('../model/cacheElement.js').CacheElement|null} element
   * @returns {boolean}
   */
  function isCacheElement(element) {
    return element !== null && 'cacheHit' in element;
  }

  /**
   * The label to show for a cache element, wherever it's identified:
   * its own cache keys joined (e.g. `entity_view:node:1:full`) if
   * present, else the Hit/Miss text (Drupal emits no keys on a hit).
   *
   * @param {import('../model/cacheElement.js').CacheElement} cacheElement
   * @returns {string}
   */
  function getCacheElementLabel(cacheElement) {
    if (cacheElement.keys && cacheElement.keys.length > 0) return cacheElement.keys.join(':');
    return cacheElement.cacheHit ? strings.cacheHit : strings.cacheMiss;
  }

  // ---- DOM builders ------------------------------------------------------

  /**
   * Builds a labeled `<input readonly>` + copy-to-clipboard button row,
   * used for theme suggestions and the template file path. On a
   * successful copy, briefly swaps the button's icon to
   * `CLASS_NAMES.iconSelectedTrue`, then reverts.
   *
   * @param {string|null} itemLabel Visible label, or `null` (e.g.
   *   suggestion rows use an icon instead, and per-value cache detail
   *   rows have no label at all — see `appendCacheDetail`).
   * @param {string|null} itemLabelClass Class for the label wrapper, or
   *   `null` alongside a `null` `itemLabel` to skip the label wrapper
   *   entirely rather than leaving an empty one in the row.
   * @param {string} itemContent Value shown in the input and copied.
   * @returns {Element} The row wrapper, not yet attached to the DOM.
   */
  function generateContentCopyData(itemLabel, itemLabelClass, itemContent) {
    const itemWrapper = document.createElement('div');
    const clipboardContent = document.createElement('input');
    const clipboardButton = document.createElement('button');

    itemWrapper.classList.add(CLASS_NAMES.contentCopyData);

    if (itemLabel || itemLabelClass) {
      const itemLabelWrapper = document.createElement('div');
      itemLabelWrapper.classList.add(itemLabelClass);
      itemLabelWrapper.textContent = itemLabel;
      itemWrapper.appendChild(itemLabelWrapper);
    }

    clipboardContent.value = itemContent;
    clipboardContent.readOnly = true;

    clipboardButton.classList.add(CLASS_NAMES.iconCopyToClipboard);
    clipboardButton.setAttribute('aria-label', strings.copyToClipboard);

    // Closured per button so a second click restarts the revert timer
    // instead of racing the first.
    let feedbackTimeoutId = null;
    clipboardButton.addEventListener('click', () => {
      clipboardCopy(clipboardContent).then((succeeded) => {
        if (!succeeded) return;
        if (feedbackTimeoutId !== null) clearTimeout(feedbackTimeoutId);
        clipboardButton.classList.replace(CLASS_NAMES.iconCopyToClipboard, CLASS_NAMES.iconCheck);
        feedbackTimeoutId = setTimeout(() => {
          feedbackTimeoutId = null;
          clipboardButton.classList.replace(CLASS_NAMES.iconCheck, CLASS_NAMES.iconCopyToClipboard);
        }, DEFAULTS.copyFeedbackDuration);
      });
    });

    itemWrapper.append(clipboardContent, clipboardButton);
    return itemWrapper;
  }

  /**
   * Copies a read-only input's value to the clipboard: the async
   * Clipboard API where available, else `document.execCommand('copy')`.
   *
   * @param {Element} contentRefField The `<input readonly>` whose value to copy.
   * @returns {Promise<boolean>} Resolves `true` if the copy succeeded.
   */
  function clipboardCopy(contentRefField) {
    const textToCopy = contentRefField.value;
    if (navigator.clipboard) {
      return navigator.clipboard.writeText(textToCopy).then(() => true, () => false);
    }
    contentRefField.select();
    const succeeded = document.execCommand('copy');
    contentRefField.focus();
    return Promise.resolve(succeeded);
  }

  /**
   * Builds the "nothing to show" placeholder tag used across the Active
   * Element / Selected Element panels.
   *
   * @param {string} infoType Which empty message to show: `'active'` for
   *   `strings.noActiveElement`, anything else for `strings.noSelectedElement`.
   * @returns {Element} The empty-state tag, not yet attached to the DOM.
   */
  function generateEmptyTag(infoType) {
    const wrapper = document.createElement('div');
    wrapper.classList.add(CLASS_NAMES.elementInfoTextContent, CLASS_NAMES.elementInfoEmpty);
    wrapper.textContent = infoType === 'active' ? strings.noActiveElement : strings.noSelectedElement;
    return wrapper;
  }

  /**
   * Builds the "Active Element" panel: a title and an empty info container
   * (populated later by `updateActiveElement`) reflecting whichever theme
   * element is currently hovered.
   *
   * @returns {Element} The panel, not yet attached to the DOM.
   */
  function generateActiveElementLayer() {
    const layer = document.createElement('div');
    layer.classList.add(CLASS_NAMES.activeElementLayer);

    const title = document.createElement('h3');
    title.textContent = strings.activeElement;

    const info = document.createElement('div');
    info.id = IDS.controllerActiveElementInfo;
    info.classList.add(CLASS_NAMES.activeElementInfo);

    layer.append(title, info);
    return layer;
  }

  /**
   * Builds the tab bar (Selected / Items / Cache) and its bottom
   * separator. Each button's click hands off to `switchToTab`; the
   * "Selected" button also gets the `tabsNavigationTabSelected` class,
   * which the CSS uses to show the object-type-colored cue dot that
   * `setTabCue` maintains. The Cache tab is included only when
   * `cacheElements` is non-empty — a page with render-cache debugging
   * off has nothing for it to show.
   *
   * @returns {Element} The tab navigation bar, not yet attached to the DOM.
   */
  function generateTabsNavigation() {
    const nav = document.createElement('div');
    nav.classList.add(CLASS_NAMES.tabsNavigation);

    const tabsRow = document.createElement('div');
    tabsRow.classList.add(CLASS_NAMES.tabsNavigationTabs);

    tabsRow.append(
      createTabButton(IDS.controllerButtonSelected, strings.tabSelected, IDS.controllerElementSelected, [CLASS_NAMES.tabsNavigationTabSelected]),
      createTabButton(IDS.controllerButtonList, strings.tabItems, IDS.controllerElementList),
    );
    if (cacheElements.length > 0) tabsRow.appendChild(createCacheTabButton());

    const separator = document.createElement('div');
    separator.classList.add(CLASS_NAMES.tabsNavigationSeparator);

    nav.append(tabsRow, separator);
    return nav;
  }

  /**
   * Builds one tab button that switches to `targetId` on click.
   *
   * @param {string} id
   * @param {string} label
   * @param {string} targetId The tab panel's element `id`.
   * @param {string[]} [extraClasses]
   * @returns {Element}
   */
  function createTabButton(id, label, targetId, extraClasses = []) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.setAttribute('data-target-tab', targetId);
    button.setAttribute('aria-label', label);
    button.classList.add(CLASS_NAMES.tabsNavigationTab, ...extraClasses);
    button.textContent = label;
    button.addEventListener('click', () => switchToTab(targetId));
    return button;
  }

  /**
   * @returns {Element} The Cache tab's button.
   */
  function createCacheTabButton() {
    return createTabButton(IDS.controllerButtonCache, strings.tabCache, IDS.controllerElementCache);
  }

  /**
   * Activates a tab: shows the panel matching `targetId` and hides its
   * siblings, and marks the corresponding tab button active. A no-op if
   * either the button or the panel can't be found (e.g. called before
   * `generateControllerLayer` has finished building the DOM).
   *
   * @param {string} targetId The target panel's element `id` — one of
   *   `IDS.controllerElementSelected`/`controllerElementList`/`controllerElementCache`.
   * @returns {void}
   */
  function switchToTab(targetId) {
    const button = panelRoot.querySelector(`[data-target-tab="${targetId}"]`);
    const panel = panelRoot.querySelector(`#${targetId}`);
    if (!button || !panel) return;

    Array.from(button.parentElement.children).forEach((sibling) => {
      sibling.classList.remove(CLASS_NAMES.tabActive);
    });
    button.classList.add(CLASS_NAMES.tabActive);

    Array.from(panel.parentElement.children).forEach((sibling) => {
      sibling.classList.remove(CLASS_NAMES.tabActive);
    });
    panel.classList.add(CLASS_NAMES.tabActive);
  }

  /**
   * Builds the "Items" tab (internal DOM vocabulary — `CLASS_NAMES.listElement`
   * etc. — stays as-is even though the rendered label is "Items"; see
   * `tabItems`): the filter (`generateItemsFilter`), the
   * Listed/Branched/Grouped sub-view switcher, a shared "All Elements"
   * switch acting on the filtered elements (`generateAllElementsRow`), the
   * Listed view, and the Branched/Grouped views (built lazily — see
   * `applyItemsSubView`).
   *
   * @returns {Element} The Items tab panel, not yet attached to the DOM.
   */
  function generateItemsTab() {
    const layer = document.createElement('div');
    layer.id = IDS.controllerElementList;
    layer.classList.add(CLASS_NAMES.listElement, CLASS_NAMES.navTarget);

    const filter = generateItemsFilter();
    const switcher = generateItemsSubViewSwitcher();
    const allElementsRow = generateAllElementsRow(getFilteredThemeElements, overlay);

    // Not `CLASS_NAMES.navTarget` on the sub-view containers: their own
    // `__content` rules already set `display: flex` at the same
    // specificity as `.nav-target`'s `display: none`, so which one wins
    // isn't guaranteed — see the `:not(.active)` SCSS rules instead.
    const listedContainer = generateListedSubView();

    const branchedContainer = document.createElement('div');
    branchedContainer.classList.add(CLASS_NAMES.branchedElementContent);

    const groupedContainer = document.createElement('div');
    groupedContainer.classList.add(CLASS_NAMES.groupedElement, CLASS_NAMES.groupedElementContent);

    layer.append(filter, switcher, allElementsRow, listedContainer, branchedContainer, groupedContainer);

    // Passed explicitly since `layer` isn't attached to `panelRoot` yet.
    applyItemsSubView(storage.get(STORAGE_KEYS.itemsSubView, DEFAULTS.itemsSubView), layer);
    applyItemsFilter(layer);

    return layer;
  }

  // ---- Items tab: filter ----------------------------------------------------

  /**
   * Does `themeElement`'s name (its theme hook, the row label) contain the
   * filter text? Case-insensitive; always true while the filter is empty.
   *
   * @param {import('../model/themeElement.js').ThemeElement} themeElement
   * @returns {boolean}
   */
  function matchesItemsFilter(themeElement) {
    const needle = itemsFilterQuery.trim().toLowerCase();
    return !needle || (themeElement.propertyHook ?? '').toLowerCase().includes(needle);
  }

  /**
   * @returns {import('../model/themeElement.js').ThemeElement[]} The theme
   *   elements the filter currently shows (all of them while it's empty).
   */
  function getFilteredThemeElements() {
    return themeElements.filter(matchesItemsFilter);
  }

  /**
   * Builds the Items tab's filter: a labelled search box with a clear
   * button, plus a status line ("12 items found") that screen readers
   * announce.
   *
   * Key events are stopped at the input: they are composed, so they would
   * otherwise leave the shadow root and reach the page's own shortcuts.
   *
   * @returns {Element} The filter, not yet attached to the DOM.
   */
  function generateItemsFilter() {
    const wrapper = document.createElement('div');
    wrapper.classList.add(CLASS_NAMES.itemsFilter);

    const field = document.createElement('div');
    field.classList.add(CLASS_NAMES.itemsFilterField);

    const input = document.createElement('input');
    input.type = 'search';
    input.id = uniqueId('vd-items-filter');
    input.classList.add(CLASS_NAMES.itemsFilterInput);
    input.placeholder = strings.filterItemsPlaceholder;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = itemsFilterQuery;

    const label = document.createElement('label');
    label.htmlFor = input.id;
    label.classList.add(CLASS_NAMES.visuallyHidden);
    label.textContent = strings.filterItemsLabel;

    const clear = document.createElement('button');
    clear.type = 'button';
    clear.classList.add(CLASS_NAMES.itemsFilterClear, CLASS_NAMES.iconClear);
    clear.setAttribute('aria-label', strings.clearFilter);

    const status = document.createElement('div');
    status.classList.add(CLASS_NAMES.itemsFilterStatus);
    status.setAttribute('role', 'status');

    const setQuery = (value) => {
      itemsFilterQuery = value;
      applyItemsFilter(panelRoot);
    };

    input.addEventListener('input', () => setQuery(input.value));
    ['keydown', 'keyup', 'keypress'].forEach((type) => {
      input.addEventListener(type, (event) => event.stopPropagation());
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !input.value) return;
      event.preventDefault();
      input.value = '';
      setQuery('');
    });
    clear.addEventListener('click', () => {
      input.value = '';
      setQuery('');
      input.focus();
    });

    field.append(label, input, clear);
    wrapper.append(field, status);
    return wrapper;
  }

  /**
   * Applies the filter to every Items sub-view present under `root` and
   * updates the clear button and status line.
   *
   * @param {Element|null} root `panelRoot`, or the Items tab itself while
   *   `generateItemsTab` builds it.
   * @returns {void}
   */
  function applyItemsFilter(root) {
    const tab = root?.id === IDS.controllerElementList ? root : root?.querySelector(`#${IDS.controllerElementList}`);
    if (!tab) return;

    themeElements.forEach((themeElement) => {
      themeElement.rows.get('listed')?.item.classList.toggle(CLASS_NAMES.filteredOut, !matchesItemsFilter(themeElement));
    });
    filterBranchedView(tab.querySelector(`.${CLASS_NAMES.branchedElementContent}`));
    filterGroupedView();
    updateItemsFilterStatus(tab);
  }

  /**
   * Shows the clear button and the match count while the filter has text.
   *
   * @param {Element|null} [tab] The Items tab; looked up in `panelRoot` if omitted.
   * @returns {void}
   */
  function updateItemsFilterStatus(tab = panelRoot?.querySelector(`#${IDS.controllerElementList}`)) {
    if (!tab) return;
    const query = itemsFilterQuery.trim();
    const count = getFilteredThemeElements().length;

    let text = '';
    if (query && count === 0) text = strings.noItemsMatch.replace('@query', query);
    else if (query && count === 1) text = strings.itemsFoundOne;
    else if (query) text = strings.itemsFound.replace('@count', String(count));

    const status = tab.querySelector(`.${CLASS_NAMES.itemsFilterStatus}`);
    if (status && status.textContent !== text) status.textContent = text;
    const clear = tab.querySelector(`.${CLASS_NAMES.itemsFilterClear}`);
    if (clear) clear.hidden = !itemsFilterQuery;
  }

  /**
   * Filters the Branched tree: a row stays if it matches or has a
   * matching descendant. Non-matching ancestors stay dimmed, to show
   * where a match sits, and collapsed ancestors of a match expand.
   *
   * @param {Element|null} container The Branched content container.
   * @returns {void}
   */
  function filterBranchedView(container) {
    if (!container) return;
    const filtering = Boolean(itemsFilterQuery.trim());

    const visit = (item) => {
      let descendantMatches = false;
      item.querySelectorAll(`:scope > .${CLASS_NAMES.branchedItemChildren} > .${CLASS_NAMES.branchedItem}`).forEach((child) => {
        if (visit(child)) descendantMatches = true;
      });
      const selfMatches = matchesItemsFilter(themeElementByTreeItem.get(item));
      item.classList.toggle(CLASS_NAMES.filteredOut, !selfMatches && !descendantMatches);
      item.classList.toggle(CLASS_NAMES.branchedItemFilterContext, filtering && !selfMatches && descendantMatches);
      if (filtering && selfMatches) expandCollapsedAncestors(item);
      return selfMatches || descendantMatches;
    };

    container.querySelectorAll(`:scope > .${CLASS_NAMES.branchedItem}`).forEach(visit);
  }

  /**
   * Filters the Grouped view: hides non-matching rows and groups with no
   * match, and shows each group's match count in its header.
   *
   * @returns {void}
   */
  function filterGroupedView() {
    groupSectionsByType.forEach((section, type) => {
      const matched = section.members.filter(matchesItemsFilter);
      section.members.forEach((themeElement) => {
        themeElement.rows.get('grouped')?.item.classList.toggle(CLASS_NAMES.filteredOut, !matchesItemsFilter(themeElement));
      });
      section.groupEl.classList.toggle(CLASS_NAMES.filteredOut, matched.length === 0);
      section.setCount(matched.length);
      syncGroupSwitchForType(type);
    });
    syncAggregateSwitchState();
  }

  /**
   * Builds an "All Elements" on/off switch that shows/hides every element
   * `getElements()` returns. A pure batch action: it shows the state last
   * set, not individual elements drifting out of sync. The Items tab
   * places it outside the sub-views, so Branched/Grouped rebuilds leave it alone.
   *
   * @param {() => Array<{instanceLayer: Element|null}>} getElements Read on
   *   each click, so later additions are included.
   * @param {ReturnType<typeof import('./overlayLayer.js').createOverlayEngine>|null} engine
   * @returns {Element} The row, not yet attached to the DOM.
   */
  function generateAllElementsRow(getElements, engine) {
    const allItem = document.createElement('div');
    allItem.classList.add(CLASS_NAMES.listElementItemSelectAll);

    // Reuses `listItemActivation`'s styling (full-width, labeled), not
    // the narrow icon-only `listItemVisibility`.
    const allSwitch = createOnOffSwitch({
      label: strings.allElements,
      checked: true,
      wrapperClasses: [CLASS_NAMES.listItemActivation],
      iconOn: CLASS_NAMES.iconToggleOn,
      iconOff: CLASS_NAMES.iconToggleOff,
    });

    allSwitch.wrapper.addEventListener('click', () => {
      const next = !allSwitch.input.checked;
      allSwitch.setChecked(next);
      getElements().forEach((element) => engine?.setThemeElementVisible(element, next));
    });

    allItem.appendChild(allSwitch.wrapper);
    return allItem;
  }

  /**
   * Builds a row's activation (select) and visibility (show/hide)
   * switches for `element`, wired to `engine`, and registers the row in
   * `element.rows` under `view` so the engine can keep it in sync.
   *
   * @param {{objectType: string|null, rows: Map<string, object>}} element
   * @param {Element} item The row's container — scrolled to on selection,
   *   removed by the registered row's `remove()`.
   * @param {object} options
   * @param {string} options.view Key in `element.rows`.
   * @param {ReturnType<typeof import('./overlayLayer.js').createOverlayEngine>|null} options.engine
   * @param {string} options.label Activation switch label.
   * @param {(item: Element) => void} [options.reveal] Makes `item`
   *   renderable (e.g. expands collapsed ancestors) before scrolling to it.
   * @param {(visible: boolean) => void} [options.onVisible] Runs on every
   *   visibility change, from any source.
   * @param {(visible: boolean) => void} [options.onVisibilityToggled] Runs
   *   only after this row's own visibility click (e.g. Branched's cascade).
   * @returns {{activation: ReturnType<typeof createOnOffSwitch>, visibility: ReturnType<typeof createOnOffSwitch>}}
   */
  function buildElementRow(element, item, { view, engine, label, reveal, onVisible, onVisibilityToggled }) {
    const initialVisible = engine?.isThemeElementVisible(element) ?? true;
    const activation = createOnOffSwitch({
      label,
      checked: engine?.isThemeElementSelected(element) ?? false,
      wrapperClasses: [CLASS_NAMES.listItemActivation, CLASS_NAMES.objectTypeTyped(element.objectType)],
      wrapperAttributes: { [LAYER_ATTRIBUTES.visible]: String(initialVisible) },
      iconOn: CLASS_NAMES.iconSelectedTrue,
      iconOff: CLASS_NAMES.iconSelectedFalse,
    });

    activation.wrapper.addEventListener('click', () => {
      // A hidden element (e.g. by its group's switch or a hidden Branched
      // ancestor) isn't selectable.
      if (activation.wrapper.getAttribute(LAYER_ATTRIBUTES.visible) === 'true') {
        engine?.toggleThemeElementSelection(element);
      }
    });
    activation.wrapper.addEventListener('mouseenter', () => engine?.hoverThemeElement(element));
    activation.wrapper.addEventListener('mouseleave', () => engine?.unhoverThemeElement(element));

    const visibility = createOnOffSwitch({
      checked: initialVisible,
      wrapperClasses: [CLASS_NAMES.listItemVisibility],
      iconOn: CLASS_NAMES.iconToggleOn,
      iconOff: CLASS_NAMES.iconToggleOff,
    });

    const applyVisible = (visible) => {
      visibility.setChecked(visible);
      activation.wrapper.setAttribute(LAYER_ATTRIBUTES.visible, String(visible));
    };

    visibility.wrapper.addEventListener('click', () => {
      const nextVisible = !visibility.input.checked;
      applyVisible(nextVisible);
      engine?.setThemeElementVisible(element, nextVisible);
      onVisibilityToggled?.(nextVisible);
    });

    element.rows.set(view, {
      item,
      setActivated: (checked) => {
        activation.setChecked(checked);
        if (!checked) return;
        reveal?.(item);
        scrollRowIntoView(item);
      },
      setVisible: (visible) => {
        applyVisible(visible);
        onVisible?.(visible);
      },
      remove: () => item.remove(),
    });

    return { activation, visibility };
  }

  /**
   * Builds the Listed sub-view's content: one row per theme element, in
   * document order.
   *
   * @returns {Element} The Listed sub-view content, not yet attached to the DOM.
   */
  function generateListedSubView() {
    const content = document.createElement('div');
    content.classList.add(CLASS_NAMES.listElementContent);
    themeElements.forEach((themeElement) => content.appendChild(generateItemRow(themeElement, 'listed')));
    return content;
  }

  /**
   * Builds a flat Items-tab row (Listed or Grouped) for a theme element.
   *
   * @param {import('../model/themeElement.js').ThemeElement} themeElement
   * @param {'listed'|'grouped'} view
   * @param {{reveal?: (item: Element) => void, onVisible?: (visible: boolean) => void}} [hooks]
   *   Passed through to `buildElementRow`.
   * @returns {Element} The row, not yet attached to the DOM.
   */
  function generateItemRow(themeElement, view, hooks = {}) {
    const item = document.createElement('div');
    item.classList.add(CLASS_NAMES.listItem);

    const { activation, visibility } = buildElementRow(themeElement, item, {
      view,
      engine: overlay,
      label: themeElement.propertyHook,
      ...hooks,
    });

    item.append(activation.wrapper, visibility.wrapper);
    return item;
  }

  /**
   * Builds an expand/collapse button toggling `collapsedClass` on `container`.
   *
   * @param {Element} container The element that collapses.
   * @param {string} buttonClass
   * @param {string} collapsedClass
   * @param {() => boolean} toggleState Flips the caller's stored state and
   *   returns the new "collapsed" value.
   * @returns {{button: Element, applyCollapsed: (collapsed: boolean) => void}}
   */
  function createDisclosure(container, buttonClass, collapsedClass, toggleState) {
    const button = document.createElement('button');
    button.type = 'button';
    button.classList.add(buttonClass, CLASS_NAMES.iconNavigateNext);
    button.setAttribute('aria-label', strings.toggleExpandCollapse);

    const applyCollapsed = (collapsed) => {
      container.classList.toggle(collapsedClass, collapsed);
      button.setAttribute('aria-expanded', String(!collapsed));
    };
    button.addEventListener('click', () => applyCollapsed(toggleState()));

    return { button, applyCollapsed };
  }

  /**
   * Expands every collapsed ancestor of `item` (a Branched row) — a
   * collapsed ancestor is `display:none`, and `scrollIntoView` no-ops on
   * a non-rendered element. Reuses each ancestor's own disclosure
   * button's click handling via a synthetic `.click()`, rather than
   * duplicating its `collapsedById` bookkeeping — safe here since
   * expanding is one-directional (unlike overlay ↔ list selection, which
   * avoids synthetic clicks to prevent a bounce-back loop).
   *
   * @param {Element} item A `.branched-item` row, possibly nested inside
   *   one or more collapsed ancestors.
   * @returns {void}
   */
  function expandCollapsedAncestors(item) {
    let ancestor = item.parentElement?.closest(`.${CLASS_NAMES.branchedItem}.${CLASS_NAMES.branchedItemCollapsed}`);
    while (ancestor) {
      ancestor.querySelector(`:scope > .${CLASS_NAMES.branchedItemRow} > .${CLASS_NAMES.branchedItemDisclosure}`)?.click();
      ancestor = item.parentElement?.closest(`.${CLASS_NAMES.branchedItem}.${CLASS_NAMES.branchedItemCollapsed}`);
    }
  }

  /**
   * Scrolls a row into view. Sets `scroll-margin-top` to the sticky tab
   * nav's height first, or `scrollIntoView` can land the row underneath
   * it (visually hidden despite being "in view").
   *
   * @param {Element} item The row to scroll into view.
   * @returns {void}
   */
  function scrollRowIntoView(item) {
    const nav = panelRoot?.querySelector(`.${CLASS_NAMES.tabsNavigation}`);
    item.style.scrollMarginTop = `${nav?.getBoundingClientRect().height ?? 0}px`;
    item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /**
   * Recursively cascades a visibility change from `themeElement` to every
   * descendant in `childrenOf` (from `deriveThemeElementTree`) — an
   * unconditional batch action: re-showing a parent re-shows every
   * descendant regardless of prior individual state.
   *
   * @param {import('../model/themeElement.js').ThemeElement} themeElement
   *   The node whose descendants (not itself) should cascade.
   * @param {boolean} visible New visibility state to cascade.
   * @param {Map<import('../model/themeElement.js').ThemeElement, import('../model/themeElement.js').ThemeElement[]>} childrenOf
   *   The full tree's children-by-parent map, from `deriveThemeElementTree`.
   * @returns {void}
   */
  function cascadeVisibilityToDescendants(themeElement, visible, childrenOf) {
    (childrenOf.get(themeElement) ?? []).forEach((child) => {
      overlay?.setThemeElementVisible(child, visible);
      cascadeVisibilityToDescendants(child, visible, childrenOf);
    });
  }

  /**
   * Derives the Branched sub-view's tree from the current `themeElements`
   * and live DOM ancestry — recomputed fresh on every call rather than
   * incrementally maintained, so reparenting after a removal happens for
   * free. An element's parent is the nearest ancestor that's also a
   * tracked `dataNode` (not necessarily its immediate DOM parent);
   * elements with none are roots.
   *
   * @returns {{
   *   roots: import('../model/themeElement.js').ThemeElement[],
   *   childrenOf: Map<import('../model/themeElement.js').ThemeElement, import('../model/themeElement.js').ThemeElement[]>,
   * }} In `themeElements` order.
   */
  function deriveThemeElementTree() {
    const byDataNode = new Map();
    themeElements.forEach((themeElement) => byDataNode.set(themeElement.dataNode, themeElement));

    const roots = [];
    const childrenOf = new Map();

    themeElements.forEach((themeElement) => {
      let node = themeElement.dataNode.parentElement;
      let parent = null;
      while (node) {
        if (byDataNode.has(node)) {
          parent = byDataNode.get(node);
          break;
        }
        node = node.parentElement;
      }

      if (parent) {
        if (!childrenOf.has(parent)) childrenOf.set(parent, []);
        childrenOf.get(parent).push(themeElement);
      } else {
        roots.push(themeElement);
      }
    });

    return { roots, childrenOf };
  }

  /**
   * Builds one Branched-sub-view row for `themeElement`, plus (if it has
   * children) a nested container of recursively-built child rows. A
   * childless element gets a static "minus" glyph in the disclosure slot,
   * keeping its row aligned with siblings that have a disclosure button.
   *
   * @param {import('../model/themeElement.js').ThemeElement} themeElement
   * @param {Map<import('../model/themeElement.js').ThemeElement, import('../model/themeElement.js').ThemeElement[]>} childrenOf
   *   The full tree's children-by-parent map, from `deriveThemeElementTree`.
   * @returns {Element} The tree item, not yet attached to the DOM.
   */
  function generateTreeItem(themeElement, childrenOf) {
    const children = childrenOf.get(themeElement) ?? [];

    const item = document.createElement('div');
    item.classList.add(CLASS_NAMES.branchedItem);
    themeElementByTreeItem.set(item, themeElement);

    const row = document.createElement('div');
    row.classList.add(CLASS_NAMES.branchedItemRow);

    let disclosure;
    let childrenContainer = null;

    if (children.length > 0) {
      const { button, applyCollapsed } = createDisclosure(item, CLASS_NAMES.branchedItemDisclosure, CLASS_NAMES.branchedItemCollapsed, () => {
        const collapsed = !collapsedById.get(themeElement.id);
        collapsedById.set(themeElement.id, collapsed);
        return collapsed;
      });
      applyCollapsed(collapsedById.get(themeElement.id) ?? false);
      disclosure = button;

      childrenContainer = document.createElement('div');
      childrenContainer.classList.add(CLASS_NAMES.branchedItemChildren);
      children.forEach((child) => childrenContainer.appendChild(generateTreeItem(child, childrenOf)));
    } else {
      disclosure = document.createElement('span');
      disclosure.classList.add(CLASS_NAMES.branchedItemDisclosure, CLASS_NAMES.iconMinus);
      disclosure.setAttribute('aria-hidden', 'true');
    }

    const { activation, visibility } = buildElementRow(themeElement, item, {
      view: 'branched',
      engine: overlay,
      label: themeElement.propertyHook,
      reveal: expandCollapsedAncestors,
      onVisibilityToggled: (visible) => cascadeVisibilityToDescendants(themeElement, visible, childrenOf),
    });

    row.append(disclosure, activation.wrapper, visibility.wrapper);
    item.appendChild(row);
    if (childrenContainer) item.appendChild(childrenContainer);

    return item;
  }

  /**
   * Builds the Items tab's Listed/Branched/Grouped sub-view switcher.
   *
   * @returns {Element} The switcher, not yet attached to the DOM.
   */
  function generateItemsSubViewSwitcher() {
    const switcher = document.createElement('div');
    switcher.classList.add(CLASS_NAMES.itemsSubViewSwitcher);

    [
      { id: 'listed', label: strings.subViewListed },
      { id: 'branched', label: strings.subViewBranched },
      { id: 'grouped', label: strings.subViewGrouped },
    ].forEach(({ id, label }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.classList.add(CLASS_NAMES.itemsSubViewButton);
      button.setAttribute('data-subview', id);
      button.textContent = label;
      button.addEventListener('click', () => setItemsSubView(id));
      switcher.appendChild(button);
    });

    return switcher;
  }

  /**
   * Persists and applies a new Items sub-view choice (the click path; the
   * Items tab is already attached by then, so this works on `panelRoot`).
   *
   * @param {'listed'|'branched'|'grouped'} subview
   * @returns {void}
   */
  function setItemsSubView(subview) {
    storage.set(STORAGE_KEYS.itemsSubView, subview);
    applyItemsSubView(subview, panelRoot);
  }

  /**
   * Shows the chosen sub-view's container and hides the others within
   * `root`, updates the switcher buttons, and brings Branched/Grouped up
   * to date if chosen.
   *
   * @param {'listed'|'branched'|'grouped'} subview
   * @param {Element} root Subtree to query within — `panelRoot`, except
   *   `generateItemsTab` passes its own not-yet-attached `layer`.
   * @returns {void}
   */
  function applyItemsSubView(subview, root) {
    const containers = {
      listed: CLASS_NAMES.listElementContent,
      branched: CLASS_NAMES.branchedElementContent,
      grouped: CLASS_NAMES.groupedElementContent,
    };
    Object.entries(containers).forEach(([id, containerClass]) => {
      root.querySelector(`.${containerClass}`)?.classList.toggle(CLASS_NAMES.tabActive, id === subview);
    });
    root.querySelectorAll(`.${CLASS_NAMES.itemsSubViewButton}`).forEach((button) => {
      button.classList.toggle(CLASS_NAMES.tabActive, button.getAttribute('data-subview') === subview);
    });

    if (subview === 'branched') branchedView.update(root);
    if (subview === 'grouped') groupedView.update(root);
  }

  /**
   * Tracks a sub-view that is rebuilt wholesale from `themeElements`:
   * rebuilt when shown while stale, or — if already showing when it goes
   * stale — on the next microtask.
   *
   * The microtask matters for correctness: `index.js` calls the panel's
   * `removeThemeElement` before the overlay splices the element out of
   * `themeElements`, so a synchronous rebuild would read a stale array.
   *
   * @param {string} containerClass The sub-view's content container class.
   * @param {(container: Element) => void} rebuild Empties and refills `container`.
   * @returns {{update: (root?: Element) => void, invalidate: () => void}}
   */
  function createLazySubView(containerClass, rebuild) {
    let built = false;
    let stale = false;
    let scheduled = false;
    const findContainer = (root = panelRoot) => root?.querySelector(`.${containerClass}`) ?? null;

    function update(root) {
      const container = findContainer(root);
      if (!container || (built && !stale)) return;
      rebuild(container);
      built = true;
      stale = false;
    }

    function invalidate() {
      stale = true;
      if (scheduled || !findContainer()?.classList.contains(CLASS_NAMES.tabActive)) return;
      scheduled = true;
      Promise.resolve().then(() => {
        scheduled = false;
        update();
      });
    }

    return { update, invalidate };
  }

  /**
   * Rebuilds the Branched sub-view's tree from scratch (see
   * `deriveThemeElementTree`). Collapse state survives via `collapsedById`.
   *
   * @param {Element} container
   * @returns {void}
   */
  function rebuildBranchedView(container) {
    container.innerHTML = '';
    const { roots, childrenOf } = deriveThemeElementTree();
    roots.forEach((themeElement) => container.appendChild(generateTreeItem(themeElement, childrenOf)));
    filterBranchedView(container);
  }

  // ---- Items tab: Grouped sub-view + Aggregate switch --------------------

  /**
   * Expands `item`'s own group if collapsed (a group has exactly one
   * possible collapsed ancestor, so a single `closest()` suffices — see
   * `expandCollapsedAncestors` for Branched's arbitrary-depth version).
   * Clicks the group's disclosure, which also keeps the Aggregate switch in sync.
   *
   * @param {Element} item A `.list-item` row inside a Grouped-sub-view
   *   group, possibly currently collapsed.
   * @returns {void}
   */
  function expandCollapsedGroupAncestor(item) {
    const ancestor = item.closest(`.${CLASS_NAMES.groupedItem}.${CLASS_NAMES.groupedItemCollapsed}`);
    ancestor?.querySelector(`:scope > .${CLASS_NAMES.groupedItemHeader} > .${CLASS_NAMES.groupedItemDisclosure}`)?.click();
  }

  /**
   * A click on a group's switch sets every member's overlay to `visible`.
   * The checked state isn't sticky — each member's `'grouped'` row calls
   * `syncGroupSwitchForType`, converging the switch to the real "at least
   * one member visible" state.
   *
   * @param {ReturnType<typeof createOnOffSwitch>} groupSwitch
   * @param {import('../model/themeElement.js').ThemeElement[]} members
   * @param {boolean} visible New visibility state for the whole group.
   * @returns {void}
   */
  function applyGroupVisible(groupSwitch, members, visible) {
    groupSwitch.setChecked(visible);
    groupSwitch.wrapper.setAttribute(LAYER_ATTRIBUTES.visible, String(visible));
    members.forEach((themeElement) => overlay?.setThemeElementVisible(themeElement, visible));
  }

  /**
   * Builds one Grouped-sub-view group for `type`/`members`: a header
   * (disclosure button plus a batch show/hide switch for the whole group)
   * and the member rows. Registers the group in `groupSectionsByType` so
   * the Aggregate switch can collapse/expand it without a rebuild.
   *
   * The switch reads "on" while at least one member is visible (kept in
   * sync by `syncGroupSwitchForType`).
   *
   * @param {string} type The `objectType` this group represents.
   * @param {import('../model/themeElement.js').ThemeElement[]} members
   * @returns {Element} The group section, not yet attached to the DOM.
   */
  function generateGroupSection(type, members) {
    const groupEl = document.createElement('div');
    groupEl.classList.add(CLASS_NAMES.groupedItem);

    const header = document.createElement('div');
    header.classList.add(CLASS_NAMES.groupedItemHeader);

    const { button: disclosure, applyCollapsed } = createDisclosure(groupEl, CLASS_NAMES.groupedItemDisclosure, CLASS_NAMES.groupedItemCollapsed, () => {
      const collapsed = !groupCollapsedByType.get(type);
      groupCollapsedByType.set(type, collapsed);
      syncAggregateSwitchState();
      return collapsed;
    });
    applyCollapsed(groupCollapsedByType.get(type) ?? false);

    const childrenContainer = document.createElement('div');
    childrenContainer.classList.add(CLASS_NAMES.groupedItemChildren);
    members.forEach((themeElement) => childrenContainer.appendChild(generateItemRow(themeElement, 'grouped', {
      reveal: expandCollapsedGroupAncestor,
      onVisible: () => syncGroupSwitchForType(type),
    })));

    const initialGroupVisible = members.some((themeElement) => overlay?.isThemeElementVisible(themeElement) ?? true);
    const groupSwitch = createOnOffSwitch({
      label: `${type} - (${members.length})`,
      checked: initialGroupVisible,
      wrapperClasses: [CLASS_NAMES.groupedItemSwitch, CLASS_NAMES.objectType, CLASS_NAMES.objectTypeTyped(type)],
      wrapperAttributes: { [LAYER_ATTRIBUTES.visible]: String(initialGroupVisible) },
      iconOn: CLASS_NAMES.iconToggleOn,
      iconOff: CLASS_NAMES.iconToggleOff,
      iconBullet: CLASS_NAMES.iconSquare,
      labelFirst: false,
    });

    groupSwitch.wrapper.addEventListener('click', () => {
      applyGroupVisible(groupSwitch, getFilteredGroupMembers(members), !groupSwitch.input.checked);
    });

    const groupLabel = groupSwitch.wrapper.querySelector('label');
    const setCount = (count) => {
      if (groupLabel) groupLabel.textContent = `${type} - (${count})`;
    };

    groupSectionsByType.set(type, { setCollapsed: applyCollapsed, groupSwitch, members, groupEl, setCount });

    header.append(disclosure, groupSwitch.wrapper);
    groupEl.append(header, childrenContainer);
    return groupEl;
  }

  /**
   * Resyncs a group's switch to its members' real visibility — "on" if at
   * least one member is visible. No-op if `type` has no group.
   *
   * @param {string} type The `objectType` whose group switch to resync.
   * @returns {void}
   */
  function syncGroupSwitchForType(type) {
    const section = groupSectionsByType.get(type);
    if (!section) return;
    const visible = getFilteredGroupMembers(section.members).some((themeElement) => overlay?.isThemeElementVisible(themeElement) ?? true);
    section.groupSwitch.setChecked(visible);
    section.groupSwitch.wrapper.setAttribute(LAYER_ATTRIBUTES.visible, String(visible));
  }

  /**
   * A group's switch acts on its members that match the filter — or on
   * all of them when none do (the group is hidden then anyway).
   *
   * @param {import('../model/themeElement.js').ThemeElement[]} members
   * @returns {import('../model/themeElement.js').ThemeElement[]}
   */
  function getFilteredGroupMembers(members) {
    const matched = members.filter(matchesItemsFilter);
    return matched.length > 0 ? matched : members;
  }

  /**
   * @param {Map<string, import('../model/themeElement.js').ThemeElement[]>} groups
   * @returns {string[]} The types of the groups the filter leaves on screen.
   */
  function getShownGroupTypes(groups) {
    return Array.from(groups).filter(([, members]) => members.some(matchesItemsFilter)).map(([type]) => type);
  }

  /**
   * Is every group on screen collapsed? Backs the Aggregate switch's state.
   *
   * @param {Map<string, import('../model/themeElement.js').ThemeElement[]>} groups
   * @returns {boolean}
   */
  function computeAggregateAllGroups(groups) {
    const shown = getShownGroupTypes(groups);
    return shown.length > 0 && shown.every((type) => groupCollapsedByType.get(type) === true);
  }

  /**
   * Pushes the Aggregate switch's computed state to its control.
   *
   * @returns {void}
   */
  function syncAggregateSwitchState() {
    if (!aggregateSwitchControl || !currentGroupTypes) return;
    aggregateSwitchControl.setChecked(computeAggregateAllGroups(currentGroupTypes));
  }

  /**
   * The Aggregate switch's click: collapses (or expands) every group on
   * screen in place, without a rebuild. Groups the filter hides keep
   * their state.
   *
   * @param {boolean} next New collapsed state for every group.
   * @returns {void}
   */
  function applyAggregateToAllGroups(next) {
    if (!currentGroupTypes) return;
    getShownGroupTypes(currentGroupTypes).forEach((type) => {
      groupCollapsedByType.set(type, next);
      groupSectionsByType.get(type)?.setCollapsed(next);
    });
    aggregateSwitchControl?.setChecked(next);
  }

  /**
   * Rebuilds the Grouped sub-view from scratch: the Aggregate row plus one
   * `generateGroupSection` per distinct `objectType`.
   *
   * `groupCollapsedByType` survives the rebuild: pruned for removed types,
   * and a new type starts in the Aggregate state from before the rebuild —
   * otherwise a group arriving while Aggregate reads "on" would flip it off.
   *
   * @param {Element} container
   * @returns {void}
   */
  function rebuildGroupedView(container) {
    const groups = new Map();
    themeElements.forEach((themeElement) => {
      if (!groups.has(themeElement.objectType)) groups.set(themeElement.objectType, []);
      groups.get(themeElement.objectType).push(themeElement);
    });
    const wasAggregated = currentGroupTypes ? computeAggregateAllGroups(currentGroupTypes) : false;

    Array.from(groupCollapsedByType.keys()).forEach((type) => {
      if (!groups.has(type)) groupCollapsedByType.delete(type);
    });
    groups.forEach((members, type) => {
      if (!groupCollapsedByType.has(type)) groupCollapsedByType.set(type, wasAggregated);
    });

    container.innerHTML = '';
    groupSectionsByType = new Map();

    const aggregateRow = document.createElement('div');
    aggregateRow.classList.add(CLASS_NAMES.groupedAggregateRow);

    aggregateSwitchControl = createOnOffSwitch({
      label: strings.aggregateGroups,
      checked: false,
      wrapperClasses: [CLASS_NAMES.listItemActivation],
      iconOn: CLASS_NAMES.iconToggleOn,
      iconOff: CLASS_NAMES.iconToggleOff,
    });
    aggregateSwitchControl.wrapper.addEventListener('click', () => {
      applyAggregateToAllGroups(!aggregateSwitchControl.input.checked);
    });
    aggregateRow.appendChild(aggregateSwitchControl.wrapper);
    container.appendChild(aggregateRow);

    groups.forEach((members, type) => {
      container.appendChild(generateGroupSection(type, members));
    });

    currentGroupTypes = groups;
    filterGroupedView();
  }

  // ---- Cache tab ------------------------------------------------------

  /**
   * Appends a field group to the Cache Details container: an `<h4>`
   * heading plus one copyable row per value. No-op if `values` is empty.
   *
   * @param {Element} container The Cache Details container.
   * @param {string} label
   * @param {string[]|null} values
   * @returns {void}
   */
  function appendCacheDetail(container, label, values) {
    if (!values || values.length === 0) return;

    const field = document.createElement('div');
    field.classList.add(CLASS_NAMES.selectedElementCacheDetailsField);

    const heading = document.createElement('h4');
    heading.textContent = label;
    field.appendChild(heading);

    values.forEach((value) => field.appendChild(generateContentCopyData(null, null, value)));
    container.appendChild(field);
  }

  /**
   * Builds one Cache-tab row. With a `dataNode` it gets select/show
   * switches driven by `cacheOverlay`; otherwise a plain label, registered
   * with only `remove()` meaningful (no overlay ever drives it).
   *
   * @param {import('../model/cacheElement.js').CacheElement} cacheElement
   * @returns {Element} The row, not yet attached to the DOM.
   */
  function generateCacheItem(cacheElement) {
    const item = document.createElement('div');
    item.classList.add(CLASS_NAMES.cacheItem);

    const header = document.createElement('div');
    header.classList.add(CLASS_NAMES.cacheItemHeader);

    const label = getCacheElementLabel(cacheElement);

    if (cacheElement.dataNode) {
      const { activation, visibility } = buildElementRow(cacheElement, item, { view: 'cache', engine: cacheOverlay, label });
      header.append(activation.wrapper, visibility.wrapper);
    } else {
      const noElementLabel = document.createElement('div');
      noElementLabel.classList.add(CLASS_NAMES.cacheItemNoElement, CLASS_NAMES.objectType, CLASS_NAMES.objectTypeTyped(cacheElement.objectType));
      noElementLabel.textContent = label;
      noElementLabel.title = strings.noElementForCacheEntry;
      header.append(noElementLabel);
      cacheElement.rows.set('cache', { setActivated() {}, setVisible() {}, remove: () => item.remove() });
    }

    item.appendChild(header);
    return item;
  }

  /**
   * Builds the "Cache" tab: an "All Elements" switch (affecting entries
   * with a `dataNode` — the rest have no overlay), then one row per cache
   * block, in document order.
   *
   * @returns {Element} The Cache tab panel, not yet attached to the DOM.
   */
  function generateCacheTab() {
    const layer = document.createElement('div');
    layer.id = IDS.controllerElementCache;
    layer.classList.add(CLASS_NAMES.cacheElement, CLASS_NAMES.navTarget);

    const allElementsRow = generateAllElementsRow(
      () => cacheElements.filter((cacheElement) => cacheElement.dataNode),
      cacheOverlay,
    );

    const content = document.createElement('div');
    content.classList.add(CLASS_NAMES.cacheElementContent);
    cacheElements.forEach((cacheElement) => content.appendChild(generateCacheItem(cacheElement)));

    layer.append(allElementsRow, content);
    return layer;
  }

  /**
   * Builds the "no debug data" placeholder shown instead of the tab bar
   * when `themeElements` is empty — e.g. the Chrome extension activated
   * on a non-Drupal page, or Twig debugging turned off.
   *
   * @returns {Element} The placeholder panel, not yet attached to the DOM.
   */
  function generateEmptyStateLayer() {
    const layer = document.createElement('div');
    layer.classList.add(CLASS_NAMES.emptyState);

    const title = document.createElement('h3');
    title.classList.add(CLASS_NAMES.emptyStateTitle);
    title.textContent = strings.noDebugDataTitle;

    const message = document.createElement('p');
    message.classList.add(CLASS_NAMES.emptyStateMessage);
    message.textContent = strings.noDebugDataMessage;

    const hint = document.createElement('p');
    hint.classList.add(CLASS_NAMES.emptyStateHint);
    hint.textContent = strings.noDebugDataHint;

    layer.append(title, message, hint);
    return layer;
  }

  /**
   * Builds the "Selected Element" panel: basic info, theme suggestions,
   * template file path, and cache details — empty containers filled by
   * `updateSelectedElement`. A `ThemeElement` fills suggestions/file path,
   * a `CacheElement` fills cache details, never both.
   *
   * @returns {Element} The panel, not yet attached to the DOM.
   */
  function generateSelectedElementLayer() {
    const layer = document.createElement('div');
    layer.id = IDS.controllerElementSelected;
    layer.classList.add(CLASS_NAMES.selectedElement, CLASS_NAMES.navTarget);

    layer.append(
      generateSelectedSection(CLASS_NAMES.selectedElementInfoWrapper, CLASS_NAMES.selectedElementInfo, IDS.controllerElementInfo, strings.basicInfo),
      generateSelectedSection(CLASS_NAMES.selectedElementSuggestionsWrapper, CLASS_NAMES.selectedElementSuggestions, IDS.controllerElementSuggestions, strings.themeSuggestions),
      generateSelectedSection(CLASS_NAMES.selectedElementTemplateFilePathWrapper, CLASS_NAMES.selectedElementTemplateFilePath, IDS.controllerElementTemplateFilePath, strings.templateFilePath),
      // Untitled: each cache field gets its own heading (`appendCacheDetail`).
      generateSelectedSection(CLASS_NAMES.selectedElementCacheDetailsWrapper, CLASS_NAMES.selectedElementCacheDetails, IDS.controllerElementCacheDetails, null),
    );
    return layer;
  }

  /**
   * Builds one Selected-panel section: an optional `<h4>` title above an
   * empty content container.
   *
   * @param {string} wrapperClass
   * @param {string} contentClass
   * @param {string} contentId
   * @param {string|null} title
   * @returns {Element}
   */
  function generateSelectedSection(wrapperClass, contentClass, contentId, title) {
    const wrapper = document.createElement('div');
    wrapper.classList.add(wrapperClass);
    if (title) {
      const heading = document.createElement('h4');
      heading.textContent = title;
      wrapper.appendChild(heading);
    }
    const content = document.createElement('div');
    content.id = contentId;
    content.classList.add(contentClass);
    wrapper.appendChild(content);
    return wrapper;
  }

  /**
   * Builds the panel content below the activation form: Active Element,
   * the tab bar, and the tab panels (Cache only when there are cache
   * elements).
   *
   * @returns {Element[]}
   */
  function generateTabbedContent() {
    const parts = [
      generateActiveElementLayer(),
      generateTabsNavigation(),
      generateSelectedElementLayer(),
      generateItemsTab(),
    ];
    if (cacheElements.length > 0) parts.push(generateCacheTab());
    return parts;
  }

  /**
   * Builds the whole fly-out panel — activation form, then Active
   * Element/tabs/Selected/Items (or `generateEmptyStateLayer` if
   * `themeElements` is empty) — sealed behind a Shadow DOM boundary.
   * Assigns `panelRoot` (styled content, inside the shadow root) and
   * `panelHost` (the bare light-DOM element owning it).
   *
   * `panelHost` carries no classes, so host-page CSS can't target it; the
   * shadow stylesheet opens with `:host { all: initial; }` so no
   * inherited property (including page-level `--vd-*` overrides) crosses
   * the boundary.
   *
   * @returns {Element} `panelHost` — the element to append to the document.
   */
  function generateControllerLayer() {
    const layer = document.createElement('div');
    layer.classList.add(CLASS_NAMES.visualDebugger, CLASS_NAMES.controllerBaseLayer);

    const content = document.createElement('div');
    content.classList.add(CLASS_NAMES.content);

    const activationCheckbox = document.createElement('input');
    activationCheckbox.type = 'checkbox';
    activationCheckbox.id = IDS.controllerActivationCheckbox;
    activationCheckbox.classList.add(CLASS_NAMES.checkboxToggle);

    const activated = (storage.get(STORAGE_KEYS.debuggerActivated, 'true')) === 'true';
    activationCheckbox.checked = activated;
    layer.setAttribute(LAYER_ATTRIBUTES.controllerActivated, String(activated));

    activationCheckbox.addEventListener('change', function handleToggle() {
      toggleDebuggerActivated(this.checked);
    });

    const iconTrue = document.createElement('span');
    iconTrue.classList.add(CLASS_NAMES.iconEye, CLASS_NAMES.activated, CLASS_NAMES.iconControllerActivated);
    const iconFalse = document.createElement('span');
    iconFalse.classList.add(CLASS_NAMES.iconEyeBlocked, CLASS_NAMES.deactivated, CLASS_NAMES.iconControllerDeactivated);

    const label = document.createElement('label');
    label.setAttribute('for', activationCheckbox.id);
    label.textContent = strings.debuggerActivated;

    const wrapper = document.createElement('div');
    wrapper.classList.add(CLASS_NAMES.formWrapper);
    wrapper.append(activationCheckbox, iconTrue, iconFalse, label);

    const form = document.createElement('form');
    form.classList.add(CLASS_NAMES.form);
    form.appendChild(wrapper);

    if (buildInfo.dev) {
      const badge = document.createElement('div');
      badge.classList.add(CLASS_NAMES.devBuildBadge);
      badge.textContent = describeDevBuild();
      badge.title = buildInfo.builtAt;
      layer.appendChild(badge);
    }

    // Gated on `themeElements` only: render-cache debugging on with Twig
    // debugging off still shows the empty-state message.
    content.append(...(themeElements.length > 0 ? generateTabbedContent() : [generateEmptyStateLayer()]));
    layer.append(form, content);

    const host = document.createElement('div');
    host.id = IDS.controllerHost;
    const shadowRoot = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = panelStyles;
    shadowRoot.append(styleEl, layer);

    panelRoot = layer;
    panelHost = host;
    toggleDebuggerActivated(activated);
    return host;
  }

  // ---- Activation / sizing ------------------------------------------------

  /**
   * Activates or deactivates the whole debugger: toggles the deactivated
   * class on `document.body` (which the CSS uses to hide the overlays),
   * persists the choice, and repositions the panel to match.
   *
   * @param {boolean} [activated] New activation state.
   * @returns {void}
   */
  function toggleDebuggerActivated(activated = true) {
    document.body.classList.toggle(CLASS_NAMES.controllerDeactivated, !activated);
    storage.set(STORAGE_KEYS.debuggerActivated, String(activated));

    if (panelRoot) {
      panelRoot.setAttribute(LAYER_ATTRIBUTES.controllerActivated, String(activated));
      checkControllerActivation();
    }
  }

  /**
   * Reads the panel's current activation state back from the DOM (the
   * attribute `toggleDebuggerActivated` set), rather than from a separate
   * variable — so it's always in sync with what's actually rendered.
   *
   * @returns {boolean} `true` if the debugger is currently activated.
   */
  function getControllerActivationStatus() {
    return panelRoot.getAttribute(LAYER_ATTRIBUTES.controllerActivated) === 'true';
  }

  /**
   * Slides the panel fully into view when activated, or mostly off-screen
   * (leaving a small grab handle showing) when deactivated.
   *
   * @returns {void}
   */
  function checkControllerActivation() {
    if (getControllerActivationStatus()) {
      panelRoot.style.right = '0px';
      return;
    }
    const width = parseInt(panelRoot.style.width, 10) || 0;
    const newPosition = (width - DEFAULTS.controllerDeactivatedGap) * -1;
    panelRoot.style.right = `${newPosition}px`;
  }

  /**
   * Sets the panel's initial width from `storage` (falling back to
   * `DEFAULTS.initialControllerWidth`), clamped so it never exceeds the
   * panel's own CSS `max-width` or the current viewport width.
   *
   * @returns {void}
   */
  function calculateInitialControllerWidth() {
    const stored = storage.get(STORAGE_KEYS.controllerWidth, DEFAULTS.initialControllerWidth);
    let outputWidth = stored;

    const screenWidth = window.innerWidth;
    const maxWidth = window.getComputedStyle(panelRoot).getPropertyValue('max-width');

    if (maxWidth) {
      const maxWidthValue = parseFloat(maxWidth);
      const storedValue = parseFloat(stored);
      outputWidth = maxWidth.endsWith('%')
        ? Math.min((maxWidthValue / 100) * screenWidth, storedValue)
        : Math.min(screenWidth, maxWidthValue, storedValue);
    }

    panelRoot.style.width = `${outputWidth}px`;
  }

  /**
   * Builds and attaches the click-and-drag handle used to resize the
   * panel. Tracks `mousedown` on the handle itself (only while the panel
   * is activated), then `mousemove`/`mouseup` on `document` so dragging
   * keeps working even if the cursor leaves the handle.
   *
   * @returns {void}
   */
  function generateSliderButton() {
    let isMouseDown = false;
    const button = document.createElement('button');
    button.classList.add(CLASS_NAMES.clickDragButton, CLASS_NAMES.iconSlideResize);
    button.setAttribute('aria-label', strings.clickDragButton);

    button.addEventListener('mousedown', () => {
      isMouseDown = getControllerActivationStatus();
    });

    handleSliderMouseMove = (event) => {
      if (!isMouseDown) return;
      resizeControllerLayer(event.clientX);
    };
    document.addEventListener('mousemove', handleSliderMouseMove);

    handleSliderMouseUp = () => {
      if (!isMouseDown) return;
      isMouseDown = false;
      storage.set(STORAGE_KEYS.controllerWidth, panelRoot.style.width);
    };
    document.addEventListener('mouseup', handleSliderMouseUp);

    panelRoot.appendChild(button);
  }

  /**
   * Recomputes the panel's width so its left edge tracks the mouse
   * position during a drag-resize, deferred to the next animation frame to
   * avoid layout thrashing on every `mousemove`.
   *
   * @param {number} [mousePosition] Current horizontal mouse position
   *   (`event.clientX`) during the drag.
   * @returns {void}
   */
  function resizeControllerLayer(mousePosition = 0) {
    const rect = panelRoot.getBoundingClientRect();
    requestAnimationFrame(() => {
      const newWidth = rect.width + rect.left - mousePosition;
      panelRoot.style.width = `${newWidth}px`;
    });
  }

  /**
   * Mirrors an ancestor's top offset (e.g. a sticky admin toolbar pushing
   * body padding-top) onto the controller panel's own top position, so the
   * panel doesn't end up underneath a toolbar.
   *
   * @returns {void}
   */
  function observeBodyOffset() {
    bodyOffsetObserver = new MutationObserver((mutations) => {
      if (!panelRoot) return;
      const newTop = mutations[0].target.style.paddingTop || 0;
      panelRoot.style.top = newTop;
    });
    bodyOffsetObserver.observe(document.body, { attributes: true, attributeFilter: ['style'] });
  }

  // ---- Info rendering ------------------------------------------------------

  /**
   * Renders a theme element's basic info (object type tag + property hook
   * tag, skipping the hook if it's identical to the object type) into a
   * target container, replacing whatever was there before. Used by both
   * the Active Element and Selected Element panels.
   *
   * @param {import('../model/themeElement.js').ThemeElement|null} themeElement
   *   The element to describe, or `null` to render the empty-state tag.
   * @param {Element} targetLayer Container to render into; its existing
   *   contents are cleared first.
   * @param {string} [infoType] Which empty-state message to use when
   *   `themeElement` is `null` — see `generateEmptyTag`.
   * @returns {void}
   */
  function setElementInfo(themeElement, targetLayer, infoType = 'active') {
    targetLayer.innerHTML = '';

    if (themeElement === null) {
      targetLayer.append(generateEmptyTag(infoType));
      return;
    }

    let objectTypeText = '';
    if (themeElement.objectType) {
      const wrapper = document.createElement('div');
      wrapper.classList.add(CLASS_NAMES.elementInfoTextContent, CLASS_NAMES.objectTypeTyped(themeElement.objectType));
      // Color class stays keyed on the raw `objectType` (cache-hit/miss);
      // the displayed text uses the same coherent label as the Cache tab.
      objectTypeText = isCacheElement(themeElement) ? getCacheElementLabel(themeElement) : themeElement.objectType;
      wrapper.textContent = objectTypeText;
      targetLayer.append(wrapper);
    }

    if (themeElement.propertyHook && objectTypeText !== themeElement.propertyHook) {
      const wrapper = document.createElement('div');
      wrapper.classList.add(CLASS_NAMES.elementInfoTextContent);
      wrapper.textContent = themeElement.propertyHook;
      targetLayer.append(wrapper);
    }
  }

  /**
   * Empties a Selected-panel section and shows or hides it (title included).
   *
   * @param {string} wrapperClass
   * @param {string} contentId
   * @param {boolean} show
   * @returns {Element|null} The emptied content container if shown, else `null`.
   */
  function resetSelectedSection(wrapperClass, contentId, show) {
    const content = panelRoot.querySelector(`#${contentId}`);
    if (!content) return null;
    content.innerHTML = '';
    const wrapper = panelRoot.querySelector(`.${wrapperClass}`);
    if (wrapper) wrapper.hidden = !show;
    return show ? content : null;
  }

  /**
   * The selected element if it's a `ThemeElement`, else `null`.
   *
   * @returns {import('../model/themeElement.js').ThemeElement|null}
   */
  function getSelectedThemeOnly() {
    return isCacheElement(defaultThemeElement) ? null : defaultThemeElement;
  }

  /**
   * Renders the selected theme element's suggestions (one copyable row
   * each, marked active or not). Hidden unless a `ThemeElement` is selected.
   *
   * @returns {void}
   */
  function setSelectedElementSuggestions() {
    const themeElement = getSelectedThemeOnly();
    const layer = resetSelectedSection(CLASS_NAMES.selectedElementSuggestionsWrapper, IDS.controllerElementSuggestions, themeElement !== null);
    if (!layer) return;

    (themeElement.suggestions || []).forEach((item) => {
      const row = generateContentCopyData(
        null,
        item.activated ? CLASS_NAMES.iconSelectedTrue : CLASS_NAMES.iconSelectedFalse,
        item.suggestion,
      );
      layer.appendChild(row);
    });
  }

  /**
   * Renders the selected theme element's template file path as a copyable
   * row (or the empty tag if it has none). Hidden unless a `ThemeElement`
   * is selected.
   *
   * @returns {void}
   */
  function setSelectedElementTemplateFilePath() {
    const themeElement = getSelectedThemeOnly();
    const target = resetSelectedSection(CLASS_NAMES.selectedElementTemplateFilePathWrapper, IDS.controllerElementTemplateFilePath, themeElement !== null);
    if (!target) return;

    if (!themeElement.filePath) {
      target.append(generateEmptyTag('selected'));
      return;
    }

    const row = generateContentCopyData(null, null, themeElement.filePath);
    target.appendChild(row);
  }

  /**
   * Renders the selected cache element's metadata. Hidden unless a
   * `CacheElement` is selected.
   *
   * @returns {void}
   */
  function setSelectedElementCacheDetails() {
    const cacheElement = isCacheElement(defaultThemeElement) ? defaultThemeElement : null;
    const layer = resetSelectedSection(CLASS_NAMES.selectedElementCacheDetailsWrapper, IDS.controllerElementCacheDetails, cacheElement !== null);
    if (!layer) return;

    appendCacheDetail(layer, strings.cacheHit, cacheElement.cacheHit === null ? null : [cacheElement.cacheHit ? strings.yes : strings.no]);
    appendCacheDetail(layer, strings.cacheTags, cacheElement.tags);
    appendCacheDetail(layer, strings.cacheContexts, cacheElement.contexts);
    appendCacheDetail(layer, strings.cacheKeys, cacheElement.keys);
    appendCacheDetail(layer, strings.cacheMaxAge, cacheElement.maxAge ? [cacheElement.maxAge] : null);
    appendCacheDetail(layer, strings.preBubblingCacheTags, cacheElement.preBubblingTags);
    appendCacheDetail(layer, strings.preBubblingCacheContexts, cacheElement.preBubblingContexts);
    appendCacheDetail(layer, strings.preBubblingCacheKeys, cacheElement.preBubblingKeys);
    appendCacheDetail(layer, strings.preBubblingCacheMaxAge, cacheElement.preBubblingMaxAge ? [cacheElement.preBubblingMaxAge] : null);
    appendCacheDetail(layer, strings.renderingTime, cacheElement.renderingTime ? [cacheElement.renderingTime] : null);
  }

  /**
   * Refreshes the Active Element panel to reflect `activeThemeElement`
   * (the currently-hovered theme element, or `null`). Call after changing
   * `activeThemeElement`.
   *
   * @returns {void}
   */
  function updateActiveElement() {
    const layer = panelRoot.querySelector(`#${IDS.controllerActiveElementInfo}`);
    if (!layer) return;
    setElementInfo(activeThemeElement, layer, 'active');
  }

  /**
   * Refreshes everything driven by `defaultThemeElement` (the currently
   * selected element — a `ThemeElement`, a `CacheElement`, or `null`):
   * the Selected Element panel's basic info, plus whichever of
   * suggestions/file path (`ThemeElement`) or cache details
   * (`CacheElement`) applies — the other pair renders empty — and the
   * Selected tab's color cue. Call after changing `defaultThemeElement`.
   *
   * @returns {void}
   */
  function updateSelectedElement() {
    const layer = panelRoot.querySelector(`#${IDS.controllerElementInfo}`);
    if (!layer) return;
    setElementInfo(defaultThemeElement, layer, 'selected');
    setSelectedElementSuggestions();
    setSelectedElementTemplateFilePath();
    setSelectedElementCacheDetails();
    setTabCue();
  }

  /**
   * Colors the "Selected" tab's `::before` dot to match the selected
   * element's object type, via the same `--color--object-type` cascade the
   * overlay/Items tab rows use (see `base/_types.scss`). Clears any
   * previous object-type class off the tab button first, then — if
   * something's selected — adds the current one.
   *
   * @returns {void}
   */
  function setTabCue() {
    const button = panelRoot.querySelector(`#${IDS.controllerButtonSelected}`);
    if (!button) return;

    const emptyObjectTypeClass = CLASS_NAMES.objectTypeTyped('');
    Array.from(button.classList).forEach((className) => {
      if (className.startsWith(emptyObjectTypeClass)) button.classList.remove(className);
    });

    if (defaultThemeElement === null) return;
    button.classList.add(CLASS_NAMES.objectTypeTyped(defaultThemeElement.objectType));
  }

  // ---- Public hooks (consumed by the overlay engine) ------------------------

  /**
   * `ControllerHooks.setActiveThemeElement` — a theme element became hovered.
   *
   * @param {import('../model/themeElement.js').ThemeElement} themeElement
   * @returns {void}
   */
  function setActiveThemeElement(themeElement) {
    activeThemeElement = themeElement;
    updateActiveElement();
  }

  /**
   * `ControllerHooks.resetActiveThemeElement` — the hovered element stopped
   * being hovered.
   *
   * @returns {void}
   */
  function resetActiveThemeElement() {
    activeThemeElement = null;
    updateActiveElement();
  }

  /**
   * `ControllerHooks.setDefaultThemeElement` — a theme *or cache* element
   * became selected (both `overlay` and `cacheOverlay` report through
   * this hook). Each engine only enforces single selection within its
   * own array, so deselects the other kind here if it was selected.
   *
   * @param {import('../model/themeElement.js').ThemeElement|import('../model/cacheElement.js').CacheElement} element
   * @returns {void}
   */
  function setDefaultThemeElement(element) {
    if (defaultThemeElement && isCacheElement(defaultThemeElement) !== isCacheElement(element)) {
      (isCacheElement(defaultThemeElement) ? cacheOverlay : overlay)?.toggleThemeElementSelection(defaultThemeElement);
    }
    defaultThemeElement = element;
    updateSelectedElement();
  }

  /**
   * `ControllerHooks.resetDefaultThemeElement` — the selected element was
   * deselected.
   *
   * @returns {void}
   */
  function resetDefaultThemeElement() {
    defaultThemeElement = null;
    updateSelectedElement();
  }

  // ---- Dynamic content (AJAX/BigPipe) ---------------------------------------

  /**
   * Incorporates a theme element discovered after construction (see
   * `index.js`'s `reconcileDynamicContent`). `themeElement` must already
   * be in the shared `themeElements` array — `overlayLayer.js`'s own
   * `addThemeElement` owns pushing it, and must run first.
   *
   * If the panel is showing the empty-state placeholder, replaces it with
   * the full tab UI (`generateTabbedContent`, which also builds the Cache
   * tab from any cache elements found meanwhile). Otherwise appends one
   * Listed row and marks Branched/Grouped stale.
   *
   * @param {import('../model/themeElement.js').ThemeElement} themeElement
   *   The newly-discovered theme element (already in `themeElements`).
   * @returns {void}
   */
  function addThemeElement(themeElement) {
    const emptyStateEl = panelRoot.querySelector(`.${CLASS_NAMES.emptyState}`);
    if (emptyStateEl) {
      const content = panelRoot.querySelector(`.${CLASS_NAMES.content}`);
      emptyStateEl.remove();
      content.append(...generateTabbedContent());
      updateActiveElement();
      updateSelectedElement();
      switchToTab(IDS.controllerElementSelected);
      return;
    }

    const listContent = panelRoot.querySelector(`#${IDS.controllerElementList} .${CLASS_NAMES.listElementContent}`);
    const row = generateItemRow(themeElement, 'listed');
    row.classList.toggle(CLASS_NAMES.filteredOut, !matchesItemsFilter(themeElement));
    listContent?.appendChild(row);
    branchedView.invalidate();
    groupedView.invalidate();
    updateItemsFilterStatus();
  }

  /**
   * Reverses `addThemeElement`'s incremental path — call BEFORE
   * `overlayLayer.js`'s own `removeThemeElement` for the same element,
   * while its `rows`/`instanceLayer` are still intact. Resets
   * Active/Selected panels if pointing at `themeElement`, removes its
   * Listed row, and marks Branched/Grouped stale.
   *
   * @param {import('../model/themeElement.js').ThemeElement} themeElement
   *   The theme element to stop tracking.
   * @returns {void}
   */
  function removeThemeElement(themeElement) {
    if (activeThemeElement === themeElement) resetActiveThemeElement();
    if (defaultThemeElement === themeElement) resetDefaultThemeElement();

    themeElement.rows.get('listed')?.remove();
    collapsedById.delete(themeElement.id);
    branchedView.invalidate();
    groupedView.invalidate();
    // After the overlay splices `themeElement` out (see `createLazySubView`).
    Promise.resolve().then(() => updateItemsFilterStatus());
  }

  /**
   * Incorporates a cache element discovered after construction (`index.js`
   * has already pushed it to `cacheElements`). Appends a row if the Cache
   * tab exists, otherwise adds the tab. While the empty-state placeholder
   * shows, does nothing: `addThemeElement` builds the tab later.
   *
   * @param {import('../model/cacheElement.js').CacheElement} cacheElement
   * @returns {void}
   */
  function addCacheElement(cacheElement) {
    if (panelRoot.querySelector(`.${CLASS_NAMES.emptyState}`)) return;

    const existingContent = panelRoot.querySelector(`#${IDS.controllerElementCache} .${CLASS_NAMES.cacheElementContent}`);
    if (existingContent) {
      existingContent.appendChild(generateCacheItem(cacheElement));
      return;
    }

    panelRoot.querySelector(`.${CLASS_NAMES.tabsNavigationTabs}`)?.appendChild(createCacheTabButton());
    panelRoot.querySelector(`.${CLASS_NAMES.content}`)?.appendChild(generateCacheTab());
  }

  /**
   * Reverses `addCacheElement`. Call BEFORE `cacheOverlay`'s own
   * `removeThemeElement` (if this element had one), same as
   * `removeThemeElement` requires for `overlayLayer.js`.
   *
   * @param {import('../model/cacheElement.js').CacheElement} cacheElement
   * @returns {void}
   */
  function removeCacheElement(cacheElement) {
    if (activeThemeElement === cacheElement) resetActiveThemeElement();
    if (defaultThemeElement === cacheElement) resetDefaultThemeElement();
    cacheElement.rows.get('cache')?.remove();
  }

  /**
   * One-time setup that must run after the panel's DOM is attached (so
   * `getBoundingClientRect`/computed styles are meaningful): resize
   * handle, panel sizing/position, initial Active/Selected panels, and
   * the "Selected" tab. Called once by `src/index.js`.
   *
   * @returns {void}
   */
  function executePostActivation() {
    generateSliderButton();
    calculateInitialControllerWidth();
    checkControllerActivation();
    updateActiveElement();
    updateSelectedElement();
    switchToTab(IDS.controllerElementSelected);
  }

  /**
   * Tears down everything registered outside `panelHost` (the two
   * `document`-level slider listeners, the body-offset observer — all
   * registered on `document`/`document.body`, which would otherwise keep
   * this closure alive), then removes `panelHost` itself. Everything else
   * lives inside its shadow tree and goes with it.
   *
   * @returns {void}
   */
  function destroy() {
    if (handleSliderMouseMove) document.removeEventListener('mousemove', handleSliderMouseMove);
    if (handleSliderMouseUp) document.removeEventListener('mouseup', handleSliderMouseUp);
    bodyOffsetObserver?.disconnect();
    document.body.classList.remove(CLASS_NAMES.controllerDeactivated);
    panelHost?.remove();
  }

  // ---- Build ----------------------------------------------------------------

  generateControllerLayer();
  observeBodyOffset();

  return {
    /**
     * The Shadow DOM host (`panelHost`) — append it to the document once.
     *
     * @returns {Element}
     */
    get controllerLayer() {
      return panelHost;
    },
    executePostActivation,
    setActiveThemeElement,
    resetActiveThemeElement,
    setDefaultThemeElement,
    resetDefaultThemeElement,
    addThemeElement,
    removeThemeElement,
    addCacheElement,
    removeCacheElement,
    destroy,
  };
}
