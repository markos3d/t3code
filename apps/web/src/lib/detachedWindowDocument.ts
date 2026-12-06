const STYLE_SELECTOR = 'style, link[rel~="stylesheet"]';

function isStyleElement(node: Node): node is HTMLStyleElement | HTMLLinkElement {
  return node.nodeType === Node.ELEMENT_NODE && (node as Element).matches(STYLE_SELECTOR);
}

function copyAttributes(from: Element, to: Element): void {
  for (const name of to.getAttributeNames()) {
    if (!from.hasAttribute(name)) to.removeAttribute(name);
  }
  for (const name of from.getAttributeNames()) {
    const value = from.getAttribute(name);
    if (value !== null && to.getAttribute(name) !== value) to.setAttribute(name, value);
  }
}

function cloneStyleElement(node: HTMLStyleElement | HTMLLinkElement): Node {
  const clone = node.cloneNode(true) as HTMLStyleElement | HTMLLinkElement;
  // The blank window's base URL is not the app's, so a relative href would miss.
  if ("href" in node && node.href) clone.setAttribute("href", node.href);
  return clone;
}

/**
 * Makes `target` (a blank window this page opened) render this page's React tree. Nodes come
 * from `source`'s factories, so `instanceof` checks and custom elements keep working; a
 * webview comes from `target` so Electron attaches it there. Styles and root attributes follow.
 */
export function mirrorDocument(
  source: Document,
  target: Document,
  options: { readonly subscribeAdoptedStyles?: (listener: () => void) => () => void } = {},
): () => void {
  // Electron routes input to a webview only through the window whose own document created it.
  const createTargetElement = target.createElement.bind(target);
  Object.defineProperty(target, "createElement", {
    configurable: true,
    value: (tagName: string, options?: ElementCreationOptions) =>
      tagName === "webview"
        ? createTargetElement(tagName, options)
        : source.createElement(tagName, options),
  });
  for (const factory of [
    "createElementNS",
    "createTextNode",
    "createComment",
    "createDocumentFragment",
  ] as const) {
    Object.defineProperty(target, factory, {
      configurable: true,
      value: source[factory].bind(source),
    });
  }

  const clones = new Map<Node, Node>();
  const syncStyleElements = () => {
    let previous: Node | null = null;
    const live = new Set<Node>();
    for (const node of source.head.querySelectorAll(STYLE_SELECTOR)) {
      live.add(node);
      let clone = clones.get(node);
      if (clone === undefined) {
        clone = cloneStyleElement(node as HTMLStyleElement | HTMLLinkElement);
        clones.set(node, clone);
      } else if (node instanceof HTMLStyleElement && clone.textContent !== node.textContent) {
        clone.textContent = node.textContent;
      }
      const expectedPosition: Node | null =
        previous === null ? target.head.firstChild : previous.nextSibling;
      // Moving a stylesheet re-applies it, so only out-of-order clones move.
      if (clone !== expectedPosition) {
        target.head.insertBefore(clone, expectedPosition);
      }
      previous = clone;
    }
    for (const [node, clone] of clones) {
      if (live.has(node)) continue;
      clones.delete(node);
      clone.parentNode?.removeChild(clone);
    }
  };

  // A constructed sheet belongs to one document, so the target gets copies of the rules.
  const copySheets = (sheets: readonly CSSStyleSheet[]): CSSStyleSheet[] => {
    const TargetStyleSheet = target.defaultView?.CSSStyleSheet;
    if (!TargetStyleSheet) return [];
    return sheets.map((sheet) => {
      const copy = new TargetStyleSheet();
      copy.replaceSync(Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n"));
      return copy;
    });
  };

  const syncAdoptedStyles = () => {
    target.adoptedStyleSheets = copySheets(source.adoptedStyleSheets);
  };

  // Moving a shadow host into the target drops the sheets its shadow root adopted (the code
  // viewer and file tree style themselves this way). A fresh instance shows what it had.
  const customElementSheets = new Map<string, CSSStyleSheet[]>();
  const restoreShadowStyles = (root: Element | ShadowRoot) => {
    const descendants = root.querySelectorAll("*");
    const hosts =
      root.nodeType === Node.ELEMENT_NODE ? [root as Element, ...descendants] : descendants;
    for (const host of hosts) {
      const shadowRoot = host.shadowRoot;
      if (shadowRoot === null) continue;
      const tag = host.localName;
      if (
        shadowRoot.adoptedStyleSheets.length === 0 &&
        source.defaultView?.customElements.get(tag)
      ) {
        let sheets = customElementSheets.get(tag);
        if (sheets === undefined) {
          sheets = copySheets(source.createElement(tag).shadowRoot?.adoptedStyleSheets ?? []);
          customElementSheets.set(tag, sheets);
        }
        if (sheets.length > 0) shadowRoot.adoptedStyleSheets = sheets;
      }
      restoreShadowStyles(shadowRoot);
    }
  };

  copyAttributes(source.documentElement, target.documentElement);
  syncStyleElements();
  syncAdoptedStyles();

  const rootObserver = new MutationObserver(() =>
    copyAttributes(source.documentElement, target.documentElement),
  );
  rootObserver.observe(source.documentElement, { attributes: true });
  const headObserver = new MutationObserver((records) => {
    const touchesStyles = records.some(
      (record) =>
        isStyleElement(record.target) ||
        (record.target.parentNode !== null && isStyleElement(record.target.parentNode)) ||
        Array.from(record.addedNodes).some(isStyleElement) ||
        Array.from(record.removedNodes).some(isStyleElement),
    );
    if (touchesStyles) syncStyleElements();
  });
  headObserver.observe(source.head, { childList: true, subtree: true, characterData: true });
  const bodyObserver = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) restoreShadowStyles(node as Element);
      }
    }
  });
  bodyObserver.observe(target.body, { childList: true, subtree: true });
  const stopAdoptedStyles = options.subscribeAdoptedStyles?.(syncAdoptedStyles);

  return () => {
    rootObserver.disconnect();
    headObserver.disconnect();
    bodyObserver.disconnect();
    stopAdoptedStyles?.();
  };
}
