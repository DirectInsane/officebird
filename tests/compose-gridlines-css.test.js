import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The agent sheet that hides Thunderbird's red lines on borderless tables in the editor.
const sheet = readFileSync(new URL("../experiments/compose/gridlines.css", import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");

const TABLE = ':root table:is([border="0"], :not([border])):not([rules], [frame])';
const COLORED = ':root table[bordercolor]:is([border="0"], :not([border])):not([rules], [frame])';

// Splits a selector list on commas outside parentheses.
function selectors(list) {
  const out = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
    }
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

const rules = [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, list, body]) => ({
  selectors: selectors(list),
  body: body.trim(),
}));
const allSelectors = rules.flatMap(r => r.selectors);

test("gridlines.css never uses important: an important agent rule would hide the mail's own borders", () => {
  assert.doesNotMatch(sheet, /!\s*important/);
});

test("gridlines.css loads nothing else", () => {
  assert.doesNotMatch(sheet, /@import/);
  assert.doesNotMatch(sheet, /url\(/);
});

test("every selector starts with :root, so it outranks Thunderbird's", () => {
  assert.ok(allSelectors.length > 0);
  for (const s of allSelectors) {
    assert.ok(s.startsWith(":root "), s);
  }
});

test("gridlines.css has exactly the two intended rules", () => {
  assert.equal(rules.length, 2);
  assert.equal(rules[0].body, "border: none;");
  assert.deepEqual(rules[0].selectors, [
    TABLE,
    `${TABLE} > tr > :is(td, th)`,
    `${TABLE} > :is(thead, tbody, tfoot) > tr > :is(td, th)`,
  ]);
  assert.equal(rules[1].body, "border-color: inherit;");
  assert.deepEqual(rules[1].selectors, [
    `${COLORED} > tr > :is(td, th)`,
    `${COLORED} > :is(thead, tbody, tfoot) > tr > :is(td, th)`,
  ]);
});

test("only borderless tables without rules or frame are matched", () => {
  for (const s of allSelectors) {
    assert.ok(s.includes(':is([border="0"], :not([border]))'), s);
    assert.ok(s.includes(":not([rules], [frame])"), s);
    assert.ok(!s.includes("[empty-cells]"), s);
  }
});
