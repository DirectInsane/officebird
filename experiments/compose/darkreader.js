// Signature dark reader for the compose editor. Display only: it never changes the mail.
// Thunderbird's message reader adapts a mail for dark mode by removing colors
// (chrome://messenger/content/DarkReader.mjs, adaptMessageForDarkMode). This calls that
// function on a detached copy of the signature and shows the difference through a USER style
// sheet: a user `revert !important` rolls a property back to the user-agent value, as if the
// mail's own (author) declaration for it were removed.
"use strict";

var qolDarkReader = (() => {
  // Inline longhands the dark reader may remove.
  const TRACKED = /^(?:color|background(?:-[a-z-]+)?|mix-blend-mode)$/;
  const BACKGROUND = /^background(?:-|$)/;
  // A divider line or a color bar: an element without text at most this high or this wide
  // (CSS px, as rendered). Larger elements without text (spacers, image cells) are areas.
  const THIN_HEIGHT_PX = 8;
  const THIN_WIDTH_PX = 16;
  // The compose signature is a direct body child; quoted signatures sit deeper.
  const ANCHOR = ":root > body > .moz-signature";
  const SHEET_MARKER = "/* officebird signature dark reader */";
  const SHEET_PREFIX = "data:text/css;charset=utf-8,";
  const DEBOUNCE_MS = 150;
  const WATCHED = ".moz-signature, style, link";
  // Where style rules come from: a change inside or of these can recolor the signature.
  const SHEET_SOURCES = "style, link";
  const OBSERVED_ATTRIBUTES = ["style", "class", "bgcolor", "color", "fill", "href", "media"];
  const DEFERRING = new Set(["", "inherit", "initial", "unset", "revert", "revert-layer", "currentcolor"]);
  // Text colors that come from Thunderbird's sheets, not from the mail.
  const SHEET_COLORED = ':any-link, span[_moz_quote="true"]';

  function longhands(style) {
    const names = new Set();
    for (let i = 0; i < (style?.length ?? 0); i++) {
      names.add(style.item(i));
    }
    return names;
  }

  const isTransparent = color => color === "transparent" || /,\s*0(?:\.0*)?\)$/.test(String(color ?? ""));

  // A divider line or a color bar, measured on the live element while no sheet is loaded:
  // no text, not inline (a highlighted space is text-like), thin, and in another color than
  // the background behind it (one in the same color is a spacer).
  function isLine(el) {
    if (String(el.textContent ?? "").trim()) {
      return false;
    }
    const view = el.ownerDocument?.defaultView;
    const style = view?.getComputedStyle(el);
    if (!style || style.display === "inline") {
      return false;
    }
    const box = el.getBoundingClientRect?.();
    if (!box || !(box.height <= THIN_HEIGHT_PX || box.width <= THIN_WIDTH_PX)) {
      return false;
    }
    for (let a = el.parentElement; a; a = a.parentElement) {
      const behind = view.getComputedStyle(a).backgroundColor;
      if (!isTransparent(behind)) {
        return behind !== style.backgroundColor;
      }
    }
    return true;
  }

  // What the copy lost compared to the original, as user-sheet declarations.
  function declarationsFor(original, copy) {
    const decls = new Map();
    const before = longhands(original.style);
    const after = longhands(copy.style);
    for (const name of before) {
      if (TRACKED.test(name) && !after.has(name)) {
        decls.set(name, "revert");
      }
    }
    if (original.hasAttribute("bgcolor") && !copy.hasAttribute("bgcolor") && !after.has("background-color")) {
      decls.set("background-color", "revert");
    }
    if (original.hasAttribute("color") && !copy.hasAttribute("color") && !after.has("color")) {
      decls.set("color", "revert");
    }
    if (original.localName === "text" && original.getAttribute("fill") !== copy.getAttribute("fill") && !before.has("fill")) {
      decls.set("fill", "currentColor");
    }
    if (!decls.size) {
      return decls;
    }
    // Intended difference from Thunderbird's reader, which removes every bgcolor: a line or a
    // bar (a 1px divider cell, a color bar, see isLine) keeps its background. No text can
    // become unreadable on it, and the signature keeps its lines and bars. Everything else
    // gets the reader's result.
    if (isLine(original)) {
      for (const name of [...decls.keys()]) {
        if (BACKGROUND.test(name)) {
          decls.delete(name);
        }
      }
    }
    return decls;
  }

  function overridesFor(live, copy) {
    const a = [live, ...live.querySelectorAll("*")];
    const b = [copy, ...copy.querySelectorAll("*")];
    if (a.length !== b.length) {
      throw new Error("signature copy differs");
    }
    const result = [];
    for (let i = 0; i < a.length; i++) {
      const decls = declarationsFor(a[i], b[i]);
      if (decls.size) {
        result.push({ element: a[i], decls });
      }
    }
    return result;
  }

  // isSameNode, not ===: elements can arrive from another sandbox through another wrapper.
  function selectorFor(root, el) {
    const chain = [];
    for (let e = el; !e.isSameNode(root); e = e.parentElement) {
      let k = 1;
      for (let s = e.previousElementSibling; s; s = s.previousElementSibling) {
        k++;
      }
      chain.unshift(`:nth-child(${k})`);
    }
    return [ANCHOR, ...chain].join(" > ");
  }

  function buildSheet(root, overrides) {
    return overrides
      .map(({ element, decls }) => `${selectorFor(root, element)} { ${[...decls].map(([n, v]) => `${n}: ${v} !important;`).join(" ")} }`)
      .join("\n");
  }

  function sheetURL(css) {
    return SHEET_PREFIX + encodeURIComponent(`${SHEET_MARKER}\n${css}`);
  }

  // The exact state of a subtree (deep) or of one element: every node in document order with
  // its type, name, attributes, value and child count, which also fixes the tree's shape.
  function fingerprint(root, deep = true) {
    const parts = [];
    const add = n => parts.push(n.nodeType === 1
      ? `${n.localName} ${n.childNodes.length} ${[...n.attributes].map(a => `${a.name}=${a.value}`).join("\u0001")}`
      : `#${n.nodeType} ${n.childNodes.length} ${n.nodeValue}`);
    if (!deep) {
      add(root);
      return parts.join("\u0000");
    }
    const walker = root.ownerDocument.createTreeWalker(root, 0xFFFFFFFF); // NodeFilter.SHOW_ALL
    for (let n = walker.currentNode; n; n = walker.nextNode()) {
      add(n);
    }
    return parts.join("\u0000");
  }

  // The "browser" adaptMessageForDarkMode gets: the detached copy and getComputedStyle only.
  // Any other access to the editor window fails, and the evaluation with it (no sheet loads).
  function browserFor(copyDocument, view) {
    return { contentDocument: copyDocument, contentWindow: { getComputedStyle: (e, p) => view.getComputedStyle(e, p) } };
  }

  // Thunderbird's skip rule for mails that handle dark mode themselves, applied to the signature.
  function isDarkHandled(filter) {
    return String(filter).includes("invert(1)") || String(filter).includes("prefers-color-scheme: dark");
  }

  // True when an author style rule colors an element of the signature: a revert can't
  // reproduce the reader's per-rule edits, so such signatures are shown as they are.
  function authorRulesTouch(root, IU) {
    if (root.ownerDocument.styleSheets.length === 0) {
      return false;
    }
    if (!IU?.getMatchingCSSRules) {
      return true;
    }
    for (const el of [root, ...root.querySelectorAll("*")]) {
      for (const rule of IU.getMatchingCSSRules(el)) {
        if (rule?.parentStyleSheet?.parsingMode !== "author") {
          continue;
        }
        for (const name of longhands(rule.style)) {
          if (TRACKED.test(name) || name === "fill") {
            return true;
          }
        }
      }
    }
    return false;
  }

  // Only a literal color is the mail's own: var(), currentcolor, color-mix() with currentcolor
  // and relative colors ("from") can resolve to the editor's display color.
  function isLiteralColor(value, IU) {
    const text = String(value ?? "").trim();
    const lower = text.toLowerCase();
    if (DEFERRING.has(lower) || /var\(|\bfrom\s|currentcolor/.test(lower)) {
      return false;
    }
    try {
      return IU?.isValidCSSColor?.(text) === true;
    } catch (e) {
      return false;
    }
  }

  // The literal author color this element declares, or null.
  function declaredColor(el, IU, hasAuthorSheets) {
    const inline = String(el.style?.getPropertyValue("color") ?? "").trim();
    if (isLiteralColor(inline, IU)) {
      return inline;
    }
    // A legacy color attribute counts only while no inline color overrides it.
    if (!inline && el.localName === "font" && el.getAttribute("color")?.trim()) {
      return el.getAttribute("color").trim();
    }
    if (!inline && el.localName === "body" && el.getAttribute("text")?.trim()) {
      return el.getAttribute("text").trim();
    }
    if (!hasAuthorSheets || !IU?.getMatchingCSSRules) {
      return null;
    }
    try {
      // The last matching author rule with a color is the one that applies (or the !important one,
      // which the comparison with the shown color catches).
      const value = IU.getMatchingCSSRules(el)
        .filter(rule => rule?.parentStyleSheet?.parsingMode === "author" && rule.style?.getPropertyValue("color"))
        .at(-1)?.style.getPropertyValue("color");
      return isLiteralColor(value, IU) ? String(value).trim() : null;
    } catch (e) {
      return null;
    }
  }

  // InspectorUtils.colorToRGBA, also for a legacy attribute color written without "#".
  function rgbaOf(value, IU) {
    const text = String(value ?? "").trim();
    try {
      return IU?.colorToRGBA?.(text) ?? (/^[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(text) ? IU?.colorToRGBA?.(`#${text}`) : null) ?? null;
    } catch (e) {
      return null;
    }
  }

  function sameColor(a, b, IU) {
    const x = rgbaOf(a, IU);
    const y = rgbaOf(b, IU);
    return Boolean(x && y) && ["r", "g", "b"].every(c => Math.round(x[c]) === Math.round(y[c])) && Math.abs(x.a - y.a) < 0.01;
  }

  // The color the sent mail gives this text: the nearest literal author color up to the body,
  // or null when only the editor's (or Thunderbird's link) default applies.
  function realTextColor(el, { InspectorUtils: IU = null, realStyleOf = () => null } = {}) {
    const doc = el?.ownerDocument;
    const view = doc?.defaultView;
    if (!view) {
      return null;
    }
    const hasAuthorSheets = doc.styleSheets.length > 0;
    for (let e = el; e; e = e.localName === "body" ? null : e.parentElement) {
      const declared = declaredColor(e, IU, hasAuthorSheets);
      if (declared !== null) {
        // Measured without the display sheet where it overrides this element.
        const shown = realStyleOf(e)?.color ?? view.getComputedStyle(e).color;
        // Another color wins over the declared one (Thunderbird's !important quote color, an
        // author !important var() rule): its value is a display color or unknown. No color is
        // safer than an ancestor's, which this text does not show either.
        return sameColor(declared, shown, IU) ? shown : null;
      }
      if (e.matches(SHEET_COLORED)) {
        return null;
      }
    }
    return null;
  }

  /** adapt(browser): Thunderbird's adaptMessageForDarkMode; isEnabled(): pref and Officebird setting. */
  function create(win, { adapt, InspectorUtils: IU = null, isEnabled, log }) {
    // Thunderbird's globals (GetCurrentEditor, gMsgCompose) are hidden behind Xrays (as in engine.js:52-53).
    const page = win.wrappedJSObject || win;
    let doc = null;
    let observer = null;
    let media = null;
    let timer = null;
    let sheet = null; // { doc, url }
    let realStyles = new Map(); // selector path -> { color, backgroundColor } without the sheet
    let warnedRules = false;
    let destroyed = false;
    let disabled = false; // Thunderbird's dark reader changed the mail: never evaluate again.
    const onMedia = () => schedule(0);
    const onFromChanged = () => schedule();
    // Sizes decide which elements are lines (isLine): re-evaluate when the layout changes.
    // An image in the signature that loads (or fails) changes its cell; schedule debounces.
    const onImage = event => {
      if (event.target?.localName === "img" && event.target.closest?.(ANCHOR)) {
        schedule();
      }
    };
    const onResize = () => schedule();
    win.addEventListener("compose-from-changed", onFromChanged);

    function editorDocument() {
      try {
        return page.GetCurrentEditor()?.document ?? null;
      } catch (e) {
        return null; // No editor yet.
      }
    }
    function signature() {
      const found = doc ? doc.querySelectorAll(ANCHOR) : [];
      return found.length === 1 ? found[0] : null;
    }
    // The measured colors belong to the sheet: they always go together.
    function clearSheet() {
      realStyles = new Map();
      if (!sheet) {
        return;
      }
      const { doc: owner, url } = sheet;
      sheet = null;
      try {
        const utils = owner.defaultView?.windowUtils;
        utils?.removeSheetUsingURIString(url, utils.USER_SHEET);
      } catch (e) {
        // The document is gone.
      }
    }
    function stopLayoutListeners(target) {
      target?.removeEventListener("load", onImage, true);
      target?.removeEventListener("error", onImage, true);
      target?.defaultView?.removeEventListener("resize", onResize);
    }
    function unbind() {
      observer?.disconnect();
      media?.removeEventListener("change", onMedia);
      stopLayoutListeners(doc);
      observer = null;
      media = null;
      clearSheet();
      doc = null;
    }
    function bind() {
      if (destroyed) {
        return;
      }
      try {
        const next = editorDocument();
        if (next !== doc) {
          unbind();
          if (next?.documentElement && next.body && next.defaultView) {
            // doc is set only once both watchers are attached: without them nothing is shown.
            let nextObserver = null;
            let nextMedia = null;
            try {
              nextObserver = new next.defaultView.MutationObserver(onMutations);
              // The whole document: <style> and <link> in the head color the signature too.
              nextObserver.observe(next.documentElement, {
                childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: OBSERVED_ATTRIBUTES,
              });
              nextMedia = next.defaultView.matchMedia("(prefers-color-scheme: dark)");
              nextMedia.addEventListener("change", onMedia);
              // Image load and error events don't bubble: listen in the capture phase.
              next.addEventListener("load", onImage, true);
              next.addEventListener("error", onImage, true);
              next.defaultView.addEventListener("resize", onResize);
            } catch (e) {
              nextObserver?.disconnect();
              nextMedia?.removeEventListener("change", onMedia);
              stopLayoutListeners(next);
              throw e;
            }
            observer = nextObserver;
            media = nextMedia;
            doc = next;
          }
        }
      } catch (e) {
        log("signature dark reader not bound", e);
      }
      schedule(0);
    }
    function onMutations(records) {
      let relevant = false;
      let clear = false;
      for (const m of records) {
        const node = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        const sheetSource = Boolean(node?.closest(SHEET_SOURCES));
        // Cheap for typing anywhere in the mail: no search of the whole document. ANCHOR also
        // finds the signature from inside a .moz-signature nested in it.
        const inside = Boolean(node?.closest(ANCHOR));
        if (m.type === "characterData") {
          // Typing outside the signature does nothing here. Inside it, only whether an element
          // holds text can change, not its colors: re-evaluate, the measured colors stay right.
          if (sheetSource) {
            relevant = clear = true;
          } else if (inside) {
            relevant = true;
          }
        } else if (m.type === "childList") {
          const touches = [...m.addedNodes, ...m.removedNodes].some(n =>
            n.nodeType === 1 && (n.matches(WATCHED) || n.querySelector(WATCHED)));
          if (inside || touches || sheetSource) {
            relevant = clear = true;
          }
        } else if (inside || sheetSource || (m.attributeName === "class" && m.target.parentElement === doc?.body)) {
          relevant = clear = true;
        }
      }
      if (clear) {
        // The :nth-child paths and the measured colors may be stale now.
        clearSheet();
      }
      if (relevant) {
        schedule();
      }
    }
    function schedule(ms = DEBOUNCE_MS) {
      if (destroyed || disabled) {
        return;
      }
      win.clearTimeout(timer);
      timer = win.setTimeout(() => {
        timer = null;
        evaluate();
      }, ms);
    }
    function compute() {
      const view = doc?.defaultView;
      if (!observer || !doc?.body || !view || !isEnabled()) {
        return null;
      }
      if (!view.matchMedia("(prefers-color-scheme: dark)").matches || page.gMsgCompose?.composeHTML !== true) {
        return null;
      }
      const sig = signature();
      if (!sig || isDarkHandled(view.getComputedStyle(sig).filter)) {
        return null;
      }
      if (authorRulesTouch(sig, IU)) {
        if (!warnedRules) {
          warnedRules = true;
          log("signature dark reader skipped: style rules color the signature");
        }
        return null;
      }
      const scratch = doc.implementation.createHTMLDocument("");
      const copy = scratch.importNode(sig, true);
      scratch.body.append(copy);
      // Thunderbird's own dark reader, on the detached copy only. A data document has no
      // window: the editor's window computes the styles of its elements.
      // The observer's records, the live signature's fingerprint (one walk over a few hundred
      // nodes, at most once per debounce), the body's attributes (text, link and vlink are not
      // observed; the reader clears them) and the editor's modification count tell whether the
      // call reached the mail. Records still pending from before the call are handled first.
      const pending = observer.takeRecords();
      if (pending.length) {
        onMutations(pending);
      }
      const editor = page.GetCurrentEditor();
      const mailState = () => [fingerprint(sig), fingerprint(doc.body, false), editor.getModificationCount()];
      const before = mailState();
      adapt(browserFor(scratch, view));
      if (observer.takeRecords().length || mailState().some((value, i) => value !== before[i])) {
        // Never expected: stay off in this window rather than show anything on a changed mail.
        disabled = true;
        log("signature dark reader turned off in this window: Thunderbird's dark reader changed the mail");
        return null;
      }
      const overrides = overridesFor(sig, copy);
      return overrides.length ? { sig, overrides } : null;
    }
    function evaluate() {
      if (destroyed || disabled) {
        clearSheet();
        return;
      }
      try {
        // Sizes and colors are measured without the sheet; the new one loads in the same task.
        clearSheet();
        const result = compute();
        if (!result) {
          return;
        }
        const view = doc.defaultView;
        // Without the sheet these are the mail's own colors: keep them for the painter.
        const real = new Map();
        for (const { element, decls } of result.overrides) {
          if (decls.has("color") || decls.has("background-color")) {
            const style = view.getComputedStyle(element);
            real.set(selectorFor(result.sig, element), { color: style.color, backgroundColor: style.backgroundColor });
          }
        }
        const url = sheetURL(buildSheet(result.sig, result.overrides));
        view.windowUtils.loadSheetUsingURIString(url, view.windowUtils.USER_SHEET);
        sheet = { doc, url };
        realStyles = real;
      } catch (e) {
        log("signature dark reader failed", e);
        clearSheet();
      }
    }
    function realStyleOf(el) {
      const sig = sheet ? signature() : null;
      if (!sig || !el || !sig.contains(el)) {
        return null;
      }
      return realStyles.get(selectorFor(sig, el)) ?? null;
    }
    function destroy() {
      destroyed = true;
      win.clearTimeout(timer);
      win.removeEventListener("compose-from-changed", onFromChanged);
      unbind();
    }
    return { bind, schedule, realStyleOf, destroy };
  }

  return {
    ANCHOR, SHEET_MARKER,
    longhands, declarationsFor, overridesFor, selectorFor, buildSheet, sheetURL, browserFor, fingerprint,
    isDarkHandled, authorRulesTouch, isLiteralColor, declaredColor, realTextColor, create,
  };
})();
