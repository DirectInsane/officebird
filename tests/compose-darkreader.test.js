import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Classic script; the experiment runs it in a sandbox, so do the same.
const context = {};
vm.runInNewContext(readFileSync(new URL("../experiments/compose/darkreader.js", import.meta.url), "utf8"), context);
const DR = context.qolDarkReader;

// A fake element for declarationsFor: inline longhands, attributes, its text, its size, its
// computed display and background (as measured without the sheet) and its parent.
const fakeView = { getComputedStyle: e => ({ display: e.display, backgroundColor: e.background }) };
function fakeElement({ localName = "p", props = [], attrs = {}, text = "x", width = 200, height = 40,
  display = "block", background = "rgba(0, 0, 0, 0)", parent = null } = {}) {
  return {
    localName,
    display,
    background,
    parentElement: parent,
    ownerDocument: { defaultView: fakeView },
    textContent: text,
    style: { length: props.length, item: i => props[i] },
    hasAttribute: name => Object.hasOwn(attrs, name),
    getAttribute: name => (Object.hasOwn(attrs, name) ? attrs[name] : null),
    getBoundingClientRect: () => ({ width, height }),
  };
}
const declared = (original, copy) => Object.fromEntries(DR.declarationsFor(fakeElement(original), fakeElement(copy)));

test("declarationsFor: a removed inline color reverts", () => {
  assert.deepEqual(declared({ props: ["color", "margin-top"] }, { props: ["margin-top"] }), { color: "revert" });
});
test("declarationsFor: a removed bgcolor with a kept inline background-color adds nothing", () => {
  assert.deepEqual(declared({ localName: "td", props: ["background-color"], attrs: { bgcolor: "#fff" } },
    { localName: "td", props: ["background-color"] }), {});
});
test("declarationsFor: a removed bgcolor without an inline value reverts the background color", () => {
  assert.deepEqual(declared({ localName: "td", attrs: { bgcolor: "#fff" } }, { localName: "td" }), { "background-color": "revert" });
});
test("declarationsFor: a removed font color reverts", () => {
  assert.deepEqual(declared({ localName: "font", attrs: { color: "#444444" } }, { localName: "font" }), { color: "revert" });
});
test("declarationsFor: all nine removed background longhands revert", () => {
  const props = ["background-color", "background-image", "background-position-x", "background-position-y", "background-size",
    "background-repeat", "background-attachment", "background-origin", "background-clip"];
  const result = declared({ localName: "div", props }, { localName: "div" });
  assert.equal(Object.keys(result).length, 9);
  for (const name of props) {
    assert.equal(result[name], "revert");
  }
});
test("declarationsFor: a changed SVG text fill without an inline fill becomes currentColor", () => {
  assert.deepEqual(declared({ localName: "text", attrs: { fill: "#333333" } }, { localName: "text", attrs: { fill: "currentColor" } }),
    { fill: "currentColor" });
});
test("declarationsFor: a changed SVG text fill with an inline fill adds nothing", () => {
  assert.deepEqual(declared({ localName: "text", props: ["fill"], attrs: { fill: "#333333" } },
    { localName: "text", props: ["fill"], attrs: { fill: "currentColor" } }), {});
});
test("declarationsFor: nothing changed gives an empty Map", () => {
  const same = { props: ["color"], attrs: { style: "color: #eee" } };
  assert.equal(DR.declarationsFor(fakeElement(same), fakeElement(same)).size, 0);
});

// Dividers and color bars: thin elements without text keep their backgrounds.
test("declarationsFor: a removed bgcolor of a thin line without text adds nothing", () => {
  assert.deepEqual(declared({ localName: "td", attrs: { bgcolor: "#dfe3ea" }, text: "", width: 320, height: 1 },
    { localName: "td", text: "" }), {});
});
test("declarationsFor: removed inline backgrounds of a narrow bar with only white space add nothing", () => {
  const props = ["background-color", "background-image"];
  assert.deepEqual(declared({ localName: "td", props, text: " \u00a0\n", width: 6, height: 120 },
    { localName: "td", text: " \u00a0\n" }), {});
});
test("declarationsFor: the limits are 8 px high or 16 px wide", () => {
  const bgcolor = { localName: "td", attrs: { bgcolor: "#ffffff" }, text: "" };
  assert.deepEqual(declared({ ...bgcolor, width: 300, height: 8 }, { localName: "td" }), {});
  assert.deepEqual(declared({ ...bgcolor, width: 16, height: 300 }, { localName: "td" }), {});
  assert.deepEqual(declared({ ...bgcolor, width: 17, height: 9 }, { localName: "td" }), { "background-color": "revert" });
});
test("declarationsFor: a large element without text (a spacer, an image cell) reverts its background", () => {
  assert.deepEqual(declared({ localName: "td", attrs: { bgcolor: "#ffffff" }, text: "\u00a0", width: 40, height: 40 },
    { localName: "td", text: "\u00a0" }), { "background-color": "revert" });
  assert.deepEqual(declared({ localName: "p", props: ["background-color"], text: "", width: 600, height: 18 },
    { localName: "p", text: "" }), { "background-color": "revert" });
});
test("declarationsFor: a thin element without text still reverts its removed text color", () => {
  assert.deepEqual(declared({ localName: "td", props: ["background-color", "color"], text: "", width: 6, height: 6 },
    { localName: "td", text: "" }), { color: "revert" });
});
test("declarationsFor: an inline element without text (a highlighted space) reverts its background", () => {
  assert.deepEqual(declared({ localName: "span", props: ["background-color"], text: " ", width: 4, height: 18, display: "inline",
    background: "rgb(255, 255, 255)" }, { localName: "span", text: " " }), { "background-color": "revert" });
});
test("declarationsFor: an inline-block bar keeps its background", () => {
  assert.deepEqual(declared({ localName: "span", props: ["background-color"], text: "", width: 6, height: 40, display: "inline-block",
    background: "rgb(230, 145, 56)" }, { localName: "span", text: "" }), {});
});
test("declarationsFor: a thin element in the color of the background behind it is a spacer and reverts", () => {
  const table = fakeElement({ localName: "table", background: "rgb(255, 255, 255)" });
  const row = fakeElement({ localName: "tr", parent: table });
  assert.deepEqual(declared({ localName: "td", attrs: { bgcolor: "#ffffff" }, text: "", width: 300, height: 4, display: "table-cell",
    background: "rgb(255, 255, 255)", parent: row }, { localName: "td", text: "" }), { "background-color": "revert" });
});
test("declarationsFor: a thin element in another color than the background behind it keeps its background", () => {
  const table = fakeElement({ localName: "table", background: "rgb(255, 255, 255)" });
  const row = fakeElement({ localName: "tr", parent: table });
  assert.deepEqual(declared({ localName: "td", attrs: { bgcolor: "#dfe3ea" }, text: "", width: 300, height: 1, display: "table-cell",
    background: "rgb(223, 227, 234)", parent: row }, { localName: "td", text: "" }), {});
});
test("declarationsFor: nothing lost means neither the text nor the size is read", () => {
  const element = fakeElement({ props: ["color"] });
  Object.defineProperty(element, "textContent", { get: () => assert.fail("textContent read") });
  element.getBoundingClientRect = () => assert.fail("size read");
  assert.equal(DR.declarationsFor(element, fakeElement({ props: ["color"] })).size, 0);
});
test("overridesFor: the divider and the bars keep their backgrounds, the cell with text does not", () => {
  const tree = (cells) => {
    const root = fakeElement({ localName: "div", text: cells.map(c => c.text).join("") });
    root.querySelectorAll = () => cells.map(fakeElement);
    return root;
  };
  const live = tree([
    { localName: "td", attrs: { bgcolor: "#0b5394" }, text: "", width: 6, height: 120 },
    { localName: "td", attrs: { bgcolor: "#dfe3ea" }, props: ["height", "font-size", "line-height"], text: "", width: 320, height: 1 },
    { localName: "td", attrs: { bgcolor: "#ffffff" }, text: "Light cell" },
  ]);
  const copy = tree([
    { localName: "td", text: "" },
    { localName: "td", props: ["height", "font-size", "line-height"], text: "" },
    { localName: "td", text: "Light cell" },
  ]);
  const result = DR.overridesFor(live, copy);
  assert.equal(result.length, 1);
  assert.equal(result[0].element.textContent, "Light cell");
  assert.deepEqual(Object.fromEntries(result[0].decls), { "background-color": "revert" });
});

// A fake tree for selectorFor: parentElement, previousElementSibling and isSameNode.
function fakeNode(parent = null) {
  const node = { parentElement: parent, previousElementSibling: null, children: [] };
  node.isSameNode = other => other === node;
  if (parent) {
    node.previousElementSibling = parent.children.at(-1) ?? null;
    parent.children.push(node);
  }
  return node;
}

test("selectorFor: the root is the anchor", () => {
  const root = fakeNode();
  assert.equal(DR.selectorFor(root, root), ":root > body > .moz-signature");
});
test("selectorFor: a nested element is a :nth-child chain under the anchor", () => {
  const root = fakeNode();
  fakeNode(root);
  const second = fakeNode(root);
  const inner = fakeNode(second);
  fakeNode(second);
  assert.equal(DR.selectorFor(root, inner), ":root > body > .moz-signature > :nth-child(2) > :nth-child(1)");
});

test("buildSheet and sheetURL: important revert or currentColor rules in a marked data URL", () => {
  const root = fakeNode();
  const cell = fakeNode(root);
  const text = fakeNode(root);
  const css = DR.buildSheet(root, [
    { element: root, decls: new Map([["color", "revert"]]) },
    { element: cell, decls: new Map([["background-color", "revert"], ["color", "revert"]]) },
    { element: text, decls: new Map([["fill", "currentColor"]]) },
  ]);
  const declarations = [...css.matchAll(/([a-z-]+): ([^;]+);/g)];
  assert.equal(declarations.length, 4);
  for (const [, , value] of declarations) {
    assert.match(value, /^(?:revert|currentColor) !important$/);
  }
  const url = DR.sheetURL(css);
  assert.ok(url.startsWith("data:text/css;charset=utf-8,"));
  assert.ok(decodeURIComponent(url).includes(DR.SHEET_MARKER));
  assert.ok(decodeURIComponent(url).includes(css));
});

test("browserFor gives Thunderbird's dark reader the copy and getComputedStyle only", () => {
  const scratch = { title: "copy" };
  const calls = [];
  // Any other access to the editor window fails.
  const view = new Proxy({}, {
    get: (target, name) => {
      if (name === "getComputedStyle") {
        return (e, p) => {
          calls.push([e, p]);
          return { filter: "none" };
        };
      }
      throw new Error(`editor window read: ${String(name)}`);
    },
  });
  const browser = DR.browserFor(scratch, view);
  assert.deepEqual(Object.keys(browser), ["contentDocument", "contentWindow"]);
  assert.equal(browser.contentDocument, scratch);
  assert.deepEqual(Object.keys(browser.contentWindow), ["getComputedStyle"]);
  const element = { id: "e" };
  assert.equal(browser.contentWindow.getComputedStyle(element, "::before").filter, "none");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], element);
  assert.equal(calls[0][1], "::before");
});

test("isDarkHandled follows Thunderbird's skip rule", () => {
  assert.equal(DR.isDarkHandled("invert(1) hue-rotate(180deg)"), true);
  assert.equal(DR.isDarkHandled("none"), false);
});

// A fake document and elements for realTextColor.
function fakeDocument() {
  return { styleSheets: { length: 0 }, defaultView: { getComputedStyle: e => ({ color: e.computed }) } };
}
function fakeText(doc, { localName = "span", color = "", attrs = {}, computed = "rgb(249, 249, 250)", link = false, parent = null } = {}) {
  return {
    localName,
    computed,
    ownerDocument: doc,
    parentElement: parent,
    style: { getPropertyValue: name => (name === "color" ? color : "") },
    getAttribute: name => (Object.hasOwn(attrs, name) ? attrs[name] : null),
    matches: () => link,
  };
}
// Accepts more than a real browser would (var(), color-mix, relative colors), so the
// tests show that realTextColor itself rejects the values that are not literal colors.
// colorToRGBA reads #rgb, #rrggbb, rgb() and rgba() (test-only parser), else null.
function colorToRGBA(color) {
  const c = String(color ?? "").trim().toLowerCase();
  let m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(c);
  if (m) {
    const [r, g, b] = m.slice(1).map(h => parseInt(h + h, 16));
    return { r, g, b, a: 1 };
  }
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(c);
  if (m) {
    const [r, g, b] = m.slice(1).map(h => parseInt(h, 16));
    return { r, g, b, a: 1 };
  }
  m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(c);
  return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) } : null;
}
const IU = { isValidCSSColor: c => Boolean(c.trim()) && !/^(?:inherit|initial|unset|revert|revert-layer)$/i.test(c.trim()), colorToRGBA };
const realTextColor = (el, options = {}) => DR.realTextColor(el, { InspectorUtils: IU, ...options });

test("realTextColor: the nearest inline color", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const p = fakeText(doc, { localName: "p", color: "#ff0000", computed: "rgb(255, 0, 0)", parent: body });
  const span = fakeText(doc, { color: "#333333", computed: "rgb(51, 51, 51)", parent: p });
  assert.equal(realTextColor(span), "rgb(51, 51, 51)");
});
test("realTextColor: an ancestor font color", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const font = fakeText(doc, { localName: "font", attrs: { color: "#444444" }, computed: "rgb(68, 68, 68)", parent: body });
  const b = fakeText(doc, { localName: "b", computed: "rgb(68, 68, 68)", parent: font });
  assert.equal(realTextColor(b), "rgb(68, 68, 68)");
});
test("realTextColor: color inherit defers to the parent's inline color", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const p = fakeText(doc, { localName: "p", color: "rgb(102, 102, 102)", computed: "rgb(102, 102, 102)", parent: body });
  const span = fakeText(doc, { color: "inherit", computed: "rgb(102, 102, 102)", parent: p });
  assert.equal(realTextColor(span), "rgb(102, 102, 102)");
});
test("realTextColor: no color up to the body is null", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const p = fakeText(doc, { localName: "p", parent: body });
  const span = fakeText(doc, { parent: p });
  assert.equal(realTextColor(span), null);
});
test("realTextColor: body text gives the body color", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body", attrs: { text: "#000080" }, computed: "rgb(0, 0, 128)" });
  const p = fakeText(doc, { localName: "p", computed: "rgb(0, 0, 128)", parent: body });
  assert.equal(realTextColor(p), "rgb(0, 0, 128)");
});
test("realTextColor: a link without its own color is null", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const p = fakeText(doc, { localName: "p", color: "#ff0000", computed: "rgb(255, 0, 0)", parent: body });
  const a = fakeText(doc, { localName: "a", computed: "rgb(0, 0, 238)", link: true, parent: p });
  assert.equal(realTextColor(a), null);
});
test("realTextColor: realStyleOf wins over the computed color", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const p = fakeText(doc, { localName: "p", color: "#333333", computed: "rgb(249, 249, 250)", parent: body });
  assert.equal(realTextColor(p, { realStyleOf: e => (e === p ? { color: "rgb(51, 51, 51)" } : null) }), "rgb(51, 51, 51)");
});

// Only literal colors count: the others take their value from the editor's display color.
for (const [name, value] of [
  ["var()", "var(--x)"],
  ["color-mix with currentcolor", "color-mix(in srgb, currentcolor 50%, red)"],
  ["a relative color from currentcolor", "rgb(from currentcolor r g b)"],
  ["currentcolor", "currentColor"],
]) {
  test(`realTextColor: ${name} is not an author color`, () => {
    const doc = fakeDocument();
    const body = fakeText(doc, { localName: "body" });
    const p = fakeText(doc, { localName: "p", parent: body });
    const span = fakeText(doc, { color: value, parent: p });
    assert.equal(realTextColor(span), null);
  });
}
test("realTextColor: a value isValidCSSColor rejects is not an author color", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const span = fakeText(doc, { color: "#333333", parent: body });
  assert.equal(DR.realTextColor(span, { InspectorUtils: { isValidCSSColor: () => false } }), null);
  assert.equal(DR.realTextColor(span), null); // No InspectorUtils: never a color.
});
test("realTextColor: a font color under an inline color: inherit is not used", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const p = fakeText(doc, { localName: "p", parent: body });
  const font = fakeText(doc, { localName: "font", color: "inherit", attrs: { color: "#444" }, parent: p });
  assert.equal(realTextColor(font), null);
});
test("realTextColor: a literal color in a matching author rule counts, a var() one does not", () => {
  const doc = { ...fakeDocument(), styleSheets: { length: 1 } };
  const body = fakeText(doc, { localName: "body" });
  const p = fakeText(doc, { localName: "p", computed: "rgb(51, 51, 51)", parent: body });
  const rule = color => ({ parentStyleSheet: { parsingMode: "author" }, style: { getPropertyValue: () => color } });
  const rules = new Map([[p, [rule("rgb(51, 51, 51)")]]]);
  const withRules = { ...IU, getMatchingCSSRules: e => rules.get(e) ?? [] };
  assert.equal(DR.realTextColor(p, { InspectorUtils: withRules }), "rgb(51, 51, 51)");
  rules.set(p, [rule("var(--brand)")]);
  assert.equal(DR.realTextColor(p, { InspectorUtils: withRules }), null);
});

// A literal declaration counts only when the element shows that color.
test("realTextColor: a quote whose inline color loses to Thunderbird's quote color is null", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body", attrs: { text: "#000080" }, computed: "rgb(0, 0, 128)" });
  const quote = fakeText(doc, { localName: "blockquote", color: "#333333", computed: "rgb(114, 159, 207)", parent: body });
  const p = fakeText(doc, { localName: "p", computed: "rgb(114, 159, 207)", parent: quote });
  assert.equal(realTextColor(p), null);
});
test("realTextColor: a literal inline color under an author !important var() rule is null", () => {
  const doc = { ...fakeDocument(), styleSheets: { length: 1 } };
  const body = fakeText(doc, { localName: "body" });
  const span = fakeText(doc, { color: "#333333", computed: "rgb(0, 128, 0)", parent: body });
  const rule = { parentStyleSheet: { parsingMode: "author" }, style: { getPropertyValue: () => "var(--q, rgb(0, 128, 0))" } };
  assert.equal(DR.realTextColor(span, { InspectorUtils: { ...IU, getMatchingCSSRules: () => [rule] } }), null);
});
test("realTextColor: the measured color from realStyleOf is compared too", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const p = fakeText(doc, { localName: "p", color: "#333333", computed: "rgb(249, 249, 250)", parent: body });
  assert.equal(realTextColor(p, { realStyleOf: () => ({ color: "rgb(0, 0, 255)" }) }), null);
});
test("realTextColor: the alpha is compared", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const half = fakeText(doc, { color: "rgba(51, 51, 51, 0.5)", computed: "rgba(51, 51, 51, 0.5)", parent: body });
  const opaque = fakeText(doc, { color: "rgba(51, 51, 51, 0.5)", computed: "rgb(51, 51, 51)", parent: body });
  assert.equal(realTextColor(half), "rgba(51, 51, 51, 0.5)");
  assert.equal(realTextColor(opaque), null);
});
test("realTextColor: a legacy font color without # is compared as #rrggbb", () => {
  const doc = fakeDocument();
  const body = fakeText(doc, { localName: "body" });
  const font = fakeText(doc, { localName: "font", attrs: { color: "444444" }, computed: "rgb(68, 68, 68)", parent: body });
  assert.equal(realTextColor(font), "rgb(68, 68, 68)");
});

// A small fake DOM for fingerprint and the controller: nodes, attributes, a tree walker and
// mutation records for an attached observer.
class FakeNode {
  constructor(doc, nodeType) {
    this.ownerDocument = doc;
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
  }
  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }
  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentNode = this;
      this.childNodes.push(node);
      this.ownerDocument.record({ type: "childList", target: this, addedNodes: [node], removedNodes: [] });
    }
  }
  remove() {
    const parent = this.parentNode;
    if (parent) {
      parent.childNodes.splice(parent.childNodes.indexOf(this), 1);
      this.parentNode = null;
      this.ownerDocument.record({ type: "childList", target: parent, addedNodes: [], removedNodes: [this] });
    }
  }
  contains(node) {
    for (let n = node; n; n = n.parentNode) {
      if (n === this) {
        return true;
      }
    }
    return false;
  }
  isSameNode(node) {
    return node === this;
  }
}
class FakeText extends FakeNode {
  constructor(doc, data) {
    super(doc, 3);
    this.value = data;
  }
  get nodeValue() {
    return this.value;
  }
  set data(value) {
    this.value = value;
    this.ownerDocument.record({ type: "characterData", target: this });
  }
  get textContent() {
    return this.value;
  }
  clone(doc) {
    return new FakeText(doc, this.value);
  }
}
class FakeDomElement extends FakeNode {
  constructor(doc, localName, attrs = {}) {
    super(doc, 1);
    this.localName = localName;
    this.attrs = new Map(Object.entries(attrs));
  }
  get nodeValue() {
    return null;
  }
  get attributes() {
    return [...this.attrs].map(([name, value]) => ({ name, value }));
  }
  getAttribute(name) {
    return this.attrs.get(name) ?? null;
  }
  hasAttribute(name) {
    return this.attrs.has(name);
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    this.ownerDocument.record({ type: "attributes", target: this, attributeName: name });
  }
  removeAttribute(name) {
    this.attrs.delete(name);
    this.ownerDocument.record({ type: "attributes", target: this, attributeName: name });
  }
  get children() {
    return this.childNodes.filter(n => n.nodeType === 1);
  }
  get previousElementSibling() {
    const siblings = this.parentNode?.children ?? [];
    return siblings[siblings.indexOf(this) - 1] ?? null;
  }
  get textContent() {
    return this.childNodes.map(n => n.textContent).join("");
  }
  get style() {
    return { length: 0, item: () => null, getPropertyValue: () => "" };
  }
  querySelectorAll(selector) {
    assert.equal(selector, "*");
    return this.children.flatMap(e => [e, ...e.querySelectorAll("*")]);
  }
  matches() {
    return false;
  }
  // Only the two selectors the controller asks for: the signature anchor and style/link.
  closest(selector) {
    const match = e => (selector === DR.ANCHOR
      ? (e.getAttribute("class") ?? "").split(" ").includes("moz-signature") && e.parentNode === e.ownerDocument.body
      : selector === "style, link" && (e.localName === "style" || e.localName === "link"));
    for (let e = this; e; e = e.parentElement) {
      if (match(e)) {
        return e;
      }
    }
    return null;
  }
  getBoundingClientRect() {
    return { width: 200, height: 40 };
  }
  clone(doc) {
    const copy = new FakeDomElement(doc, this.localName, Object.fromEntries(this.attrs));
    copy.append(...this.childNodes.map(n => n.clone(doc)));
    return copy;
  }
}
class FakeDocument {
  constructor() {
    this.observer = null;
    this.styleSheets = { length: 0 };
    this.documentElement = new FakeDomElement(this, "html");
    this.body = new FakeDomElement(this, "body");
    this.documentElement.append(this.body);
    this.implementation = { createHTMLDocument: () => new FakeDocument() };
    this.listeners = new Set();
  }
  record(record) {
    this.observer?.queue.push(record);
  }
  createTreeWalker(root) {
    const all = [root, ...(function* walk(n) {
      for (const child of n.childNodes) {
        yield child;
        yield* walk(child);
      }
    })(root)];
    let i = 0;
    return { currentNode: root, nextNode: () => all[++i] ?? null };
  }
  importNode(node) {
    return node.clone(this);
  }
  querySelectorAll(selector) {
    assert.equal(selector, DR.ANCHOR);
    return this.body.children.filter(e => (e.getAttribute("class") ?? "").split(" ").includes("moz-signature"));
  }
  addEventListener(type) {
    this.listeners.add(type);
  }
  removeEventListener(type) {
    this.listeners.delete(type);
  }
}
// A signature: <div class="moz-signature"><p>Name</p><table><td bgcolor>cell</td></table></div>.
function fakeSignature(doc) {
  const sig = new FakeDomElement(doc, "div", { class: "moz-signature" });
  const name = new FakeDomElement(doc, "p", { style: "color: #333333" });
  name.append(new FakeText(doc, "Name"));
  const cell = new FakeDomElement(doc, "td", { bgcolor: "#ffffff" });
  cell.append(new FakeText(doc, "cell"));
  const table = new FakeDomElement(doc, "table");
  table.append(cell);
  sig.append(name, table);
  return sig;
}

test("fingerprint: equal trees are equal; an attribute, a style, a text, an added and a removed node change it", () => {
  const doc = new FakeDocument();
  const fresh = () => fakeSignature(doc);
  const base = DR.fingerprint(fresh());
  assert.equal(DR.fingerprint(fresh()), base);
  const changes = {
    attribute: sig => sig.querySelectorAll("*")[2].setAttribute("bgcolor", "#fffffe"),
    style: sig => sig.querySelectorAll("*")[0].setAttribute("style", "color: #444444"),
    text: sig => (sig.querySelectorAll("*")[0].childNodes[0].data = "Nome"),
    added: sig => sig.append(new FakeDomElement(doc, "br")),
    removed: sig => sig.querySelectorAll("*")[1].remove(),
  };
  for (const [name, change] of Object.entries(changes)) {
    const sig = fresh();
    change(sig);
    assert.notEqual(DR.fingerprint(sig), base, name);
  }
  // The same nodes in another shape: the child counts tell them apart.
  const flat = new FakeDomElement(doc, "div");
  flat.append(new FakeDomElement(doc, "b"), new FakeDomElement(doc, "i"));
  const nested = new FakeDomElement(doc, "div");
  const b = new FakeDomElement(doc, "b");
  b.append(new FakeDomElement(doc, "i"));
  nested.append(b);
  assert.notEqual(DR.fingerprint(flat), DR.fingerprint(nested));
  // Shallow: only the element itself (the body's attributes).
  const body = new FakeDomElement(doc, "body", { text: "#000000" });
  const shallow = DR.fingerprint(body, false);
  body.append(new FakeText(doc, "typed"));
  assert.equal(DR.fingerprint(body, false).split(" ").slice(2).join(" "), shallow.split(" ").slice(2).join(" "));
  body.setAttribute("link", "#0000ff");
  assert.notEqual(DR.fingerprint(body, false), shallow);
});

// A compose window around a fake editor document, with timers run by hand.
function fakeCompose() {
  const doc = new FakeDocument();
  const sig = fakeSignature(doc);
  doc.body.append(sig);
  const loaded = [];
  doc.defaultView = {
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback;
        this.queue = [];
      }
      observe() {
        doc.observer = this;
      }
      disconnect() {
        if (doc.observer === this) {
          doc.observer = null;
        }
      }
      takeRecords() {
        return this.queue.splice(0);
      }
    },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ filter: "none", display: "block", color: "rgb(51, 51, 51)", backgroundColor: "rgb(255, 255, 255)" }),
    addEventListener() {},
    removeEventListener() {},
    windowUtils: {
      USER_SHEET: 1,
      loadSheetUsingURIString: url => loaded.push(url),
      removeSheetUsingURIString: url => loaded.splice(loaded.indexOf(url), 1),
    },
  };
  const editor = { document: doc, count: 0, getModificationCount: () => editor.count };
  const timers = [];
  const win = {
    GetCurrentEditor: () => editor,
    gMsgCompose: { composeHTML: true },
    addEventListener() {},
    removeEventListener() {},
    setTimeout: fn => timers.push(fn),
    clearTimeout() {},
  };
  const runTimers = () => {
    while (timers.length) {
      timers.shift()();
    }
  };
  return { doc, sig, editor, win, loaded, timers, runTimers };
}
function startReader(compose, adapt) {
  const logs = [];
  let calls = 0;
  const reader = DR.create(compose.win, {
    adapt: browser => {
      calls++;
      adapt(browser);
    },
    isEnabled: () => true,
    log: (...args) => logs.push(args.join(" ")),
  });
  reader.bind();
  compose.runTimers();
  return { reader, logs, calls: () => calls };
}
// Thunderbird's dark reader on the copy: the light cell loses its bgcolor.
const adaptCopy = browser => browser.contentDocument.body.children[0].querySelectorAll("*")[2].removeAttribute("bgcolor");

test("controller: Thunderbird's dark reader on the copy only loads one sheet", () => {
  const compose = fakeCompose();
  const { reader, logs } = startReader(compose, adaptCopy);
  assert.equal(compose.loaded.length, 1);
  assert.match(decodeURIComponent(compose.loaded[0]), /background-color: revert !important/);
  assert.deepEqual(logs, []);
  // The image load and error listeners go with the window's controller.
  assert.deepEqual([...compose.doc.listeners].sort(), ["error", "load"]);
  reader.destroy();
  assert.deepEqual([...compose.doc.listeners], []);
  assert.deepEqual(compose.loaded, []);
});
test("controller: records that were pending before the call do not turn it off", () => {
  const compose = fakeCompose();
  const { reader, logs } = startReader(compose, browser => {
    adaptCopy(browser);
  });
  compose.sig.querySelectorAll("*")[0].setAttribute("style", "color: #444444"); // a user edit, not yet delivered
  reader.schedule(0);
  compose.runTimers();
  assert.equal(compose.loaded.length, 1);
  assert.deepEqual(logs, []);
});
for (const [name, change] of [
  ["the live signature changes", ({ sig }) => sig.querySelectorAll("*")[2].attrs.delete("bgcolor")],
  ["a change is undone again (only the observer sees it)", ({ sig }) => {
    sig.setAttribute("title", "x");
    sig.removeAttribute("title");
  }],
  ["the body's attributes change", ({ doc }) => doc.body.attrs.set("text", "#000000")],
  ["the editor's modification count changes", ({ editor }) => editor.count++],
]) {
  test(`controller: when ${name} in the call, the window turns the dark reader off`, () => {
    const compose = fakeCompose();
    const { reader, logs, calls } = startReader(compose, browser => {
      adaptCopy(browser);
      change(compose);
    });
    assert.deepEqual(compose.loaded, []);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /signature dark reader turned off in this window/);
    reader.schedule(0);
    reader.bind();
    compose.runTimers();
    assert.equal(calls(), 1, "never evaluated again");
    assert.deepEqual(compose.loaded, []);
  });
}
