import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS, normalizeSettings, toExperimentConfig, loadSettings, saveSettings,
  normalizeComposeState, STYLE_SETS, TODAY_HIGHLIGHTS,
} from "../background/settings.js";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("undefined input gives defaults", () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings("garbage"), DEFAULT_SETTINGS);
});

test("hostile and out-of-range values are clamped or replaced", () => {
  const s = normalizeSettings({
    preview: { lines: 9 },
    bar: { opacity: -5, background: "red;} * {display:none", text: "#ABCDEF" },
    icons: { senders: "nobody", freemailExtra: [" A.EXAMPLE ", "a.example", ""], bimi: { use: "maybe", resolver: "evil" } },
  });
  assert.equal(s.preview.lines, 5);
  assert.equal(s.bar.opacity, 0);
  assert.equal(s.bar.background, "#e8e8e8");
  assert.equal(s.bar.text, "#abcdef");
  assert.equal(s.icons.senders, "off");
  assert.deepEqual(s.icons.freemailExtra, ["a.example"]);
  assert.deepEqual(s.icons.bimi, { use: "off", resolver: "system" });
});

test("numeric coercion and lower bound", () => {
  assert.equal(normalizeSettings({ preview: { lines: 0 } }).preview.lines, 1);
  assert.equal(normalizeSettings({ preview: { lines: "3" } }).preview.lines, 3);
  assert.equal(normalizeSettings({ preview: { lines: "x" } }).preview.lines, 2);
  assert.equal(normalizeSettings({ preview: { lines: 2.6 } }).preview.lines, 3);
});

test("booleans and non-array lists", () => {
  const s = normalizeSettings({ icons: { enabled: "yes", freemailExtra: "a.com" }, bar: { compact: true } });
  assert.equal(s.icons.enabled, true);
  assert.deepEqual(s.icons.freemailExtra, []);
  assert.equal(s.bar.compact, true);
});

test("toExperimentConfig maps defaults", () => {
  assert.deepEqual(toExperimentConfig(DEFAULT_SETTINGS), {
    iconsEnabled: true,
    preview: { enabled: true, lines: 2, tableLines: 1, tone: 45 },
    bar: { background: "#e8e8e8", text: "#333333", opacity: 60, compact: false },
    table: { dateStyle: "smart" },
    style: { outlook: true, barWidth: 6, cardRadius: 7, cardGap: 4, readSender: 62, readSubject: 100, groupHeaders: true, expandGroups: true, cardLook: "theme" },
    compose: { ribbon: true, styleSet: "default" },
    search: { enabled: true, scope: "folder" },
    todayPane: { enabled: true, highlight: "red", customColor: "#d70022" },
  });
});

test("outlook style sliders are clamped", () => {
  const s = normalizeSettings({ style: { barWidth: 14, cardRadius: -2, cardGap: "6" } });
  assert.equal(s.style.barWidth, 10);
  assert.equal(s.style.cardRadius, 0);
  assert.equal(s.style.cardGap, 6);
  assert.equal(normalizeSettings({ style: { barWidth: 1, cardRadius: 40, cardGap: 30 } }).style.barWidth, 2);
  assert.equal(normalizeSettings({ style: { cardRadius: 40 } }).style.cardRadius, 12);
  assert.equal(normalizeSettings({ style: { cardGap: 30 } }).style.cardGap, 12);
});

test("read mail and preview tones are clamped percentages", () => {
  const s = normalizeSettings({ style: { readSender: 10, readSubject: "150" }, preview: { tone: 99 } });
  assert.equal(s.style.readSender, 40);
  assert.equal(s.style.readSubject, 100);
  assert.equal(s.preview.tone, 80);
  assert.equal(normalizeSettings({ preview: { tone: 5 } }).preview.tone, 30);
  assert.equal(normalizeSettings({ style: { readSender: "x" } }).style.readSender, 62);
});

test("card look must be a known look", () => {
  for (const look of ["theme", "outline", "filled", "both"]) {
    assert.equal(normalizeSettings({ style: { cardLook: look } }).style.cardLook, look);
  }
  assert.equal(normalizeSettings({ style: { cardLook: "neon" } }).style.cardLook, "theme");
  assert.equal(normalizeSettings({}).style.cardLook, "theme");
});

test("compact group headers are a boolean, on by default", () => {
  assert.equal(normalizeSettings({}).style.groupHeaders, true);
  assert.equal(normalizeSettings({ style: { groupHeaders: false } }).style.groupHeaders, false);
});

test("date groups open expanded unless switched off", () => {
  assert.equal(normalizeSettings({}).style.expandGroups, true);
  assert.equal(normalizeSettings({ style: { expandGroups: false } }).style.expandGroups, false);
});

test("outlook style is a boolean, on by default", () => {
  assert.equal(normalizeSettings({}).style.outlook, true);
  assert.equal(normalizeSettings({ style: { outlook: false } }).style.outlook, false);
});

test("table preview lines are clamped to 1-3", () => {
  assert.equal(normalizeSettings({ preview: { tableLines: 7 } }).preview.tableLines, 3);
  assert.equal(normalizeSettings({ preview: { tableLines: 0 } }).preview.tableLines, 1);
  assert.equal(normalizeSettings({ preview: { tableLines: "2" } }).preview.tableLines, 2);
});

test("date style must be a known style", () => {
  assert.equal(normalizeSettings({ table: { dateStyle: "relative" } }).table.dateStyle, "relative");
  assert.equal(normalizeSettings({ table: { dateStyle: "thunderbird" } }).table.dateStyle, "thunderbird");
  assert.equal(normalizeSettings({ table: { dateStyle: "<script>" } }).table.dateStyle, "smart");
});

test("load/save round-trip through a storage area", async () => {
  const data = {};
  const area = {
    async get(key) { return { [key]: data[key] }; },
    async set(obj) { Object.assign(data, obj); },
  };
  assert.deepEqual(await loadSettings(area), DEFAULT_SETTINGS);
  const changed = normalizeSettings({ preview: { lines: 4 } });
  await saveSettings(area, changed);
  assert.equal((await loadSettings(area)).preview.lines, 4);
});

test("by default sender icons are on, without any external icon", () => {
  assert.equal(DEFAULT_SETTINGS.icons.enabled, true);
  assert.equal(DEFAULT_SETTINGS.icons.senders, "off");
  assert.equal(DEFAULT_SETTINGS.icons.bimi.use, "off");
});

test("logos set up in earlier versions stay on, accounts without a server stay without", () => {
  const senders = icons => normalizeSettings({ icons }).icons.senders;
  assert.equal(senders({ trustedByServer: { server1: ["mx.provider.example"] } }), "all");
  assert.equal(senders({ trustedByServer: {} }), "off");
  assert.equal(senders({ trustedByServer: { server1: [] } }), "off");
  assert.equal(senders({ trustedByServer: "garbage" }), "off");
  assert.equal(senders({ senders: "off", trustedByServer: { server1: ["mx.provider.example"] } }), "off");
});

test("settings from before the sender logo rules keep BIMI and drop the server lists", () => {
  const on = normalizeSettings({ icons: { trustedByServer: { server1: ["mx.provider.example"] }, bimi: { enabled: true, resolver: "quad9" } } });
  assert.deepEqual(on.icons, { enabled: true, senders: "all", freemailExtra: [], bimi: { use: "all", resolver: "quad9" } });
  assert.equal(normalizeSettings({ icons: { bimi: { enabled: false } } }).icons.bimi.use, "off");
  assert.equal(normalizeSettings({ icons: { bimi: { enabled: true, use: "contacts" } } }).icons.bimi.use, "contacts");
});

test("known icon choices are kept", () => {
  assert.equal(normalizeSettings({ icons: { senders: "all" } }).icons.senders, "all");
  const s = normalizeSettings({ icons: { senders: "contacts", bimi: { use: "contacts", resolver: "cloudflare" } } });
  assert.equal(s.icons.senders, "contacts");
  assert.deepEqual(s.icons.bimi, { use: "contacts", resolver: "cloudflare" });
});

test("compose ribbon is on by default and a boolean", () => {
  assert.equal(normalizeSettings({}).compose.ribbon, true);
  assert.equal(normalizeSettings({ compose: { ribbon: false } }).compose.ribbon, false);
  assert.deepEqual(toExperimentConfig(DEFAULT_SETTINGS).compose, { ribbon: true, styleSet: "default" });
});

test("new mails start with Default unless another style set is chosen", () => {
  assert.equal(normalizeSettings({}).compose.styleSet, "default");
  assert.equal(normalizeSettings({ compose: { styleSet: "classic" } }).compose.styleSet, "classic");
  assert.equal(toExperimentConfig(normalizeSettings({ compose: { styleSet: "modern" } })).compose.styleSet, "modern");
  for (const bad of ["fancy", "", 3, null, "__proto__"]) {
    assert.equal(normalizeSettings({ compose: { styleSet: bad } }).compose.styleSet, "default", String(bad));
  }
});

test("the settings know the same style sets as the compose ribbon", () => {
  const context = {};
  vm.runInNewContext(readFileSync(new URL("../experiments/compose/formatting.js", import.meta.url), "utf8"), context);
  assert.deepEqual([...STYLE_SETS], [...context.qolFormatting.STYLE_SET_KEYS]);
});

test("compose state falls back to defaults and is validated", () => {
  assert.deepEqual(normalizeComposeState(undefined), {
    collapsed: false, gridlines: false, recentFonts: [], lastColors: { text: "#c00000", highlight: "#ffff00" },
  });
  const s = normalizeComposeState({
    collapsed: "yes",
    recentFonts: ["Arial", 3, "", "Georgia", "Arial", "A", "B", "C", "D"],
    lastColors: { text: "#00FF00", highlight: "red;}" },
  });
  assert.equal(s.collapsed, true);
  assert.deepEqual(s.recentFonts, ["Arial", "Georgia", "A", "B", "C"]);
  assert.deepEqual(s.lastColors, { text: "#00ff00", highlight: "#ffff00" });
  assert.equal(normalizeComposeState({ recentFonts: ["x".repeat(101)] }).recentFonts.length, 0);
});

test("the gridlines state is off by default and a boolean", () => {
  assert.equal(normalizeComposeState({}).gridlines, false);
  assert.equal(normalizeComposeState({ gridlines: true }).gridlines, true);
  for (const off of [false, null, 0]) {
    assert.equal(normalizeComposeState({ gridlines: off }).gridlines, false, String(off));
  }
  // Same bool() as collapsed.
  assert.equal(normalizeComposeState({ gridlines: "yes" }).gridlines, true);
  for (const raw of ["x", [true]]) {
    assert.equal(normalizeComposeState(raw).gridlines, false, JSON.stringify(raw));
  }
});

test("search is on and searches the current folder by default", () => {
  assert.deepEqual(DEFAULT_SETTINGS.search, { enabled: true, scope: "folder" });
  assert.deepEqual(normalizeSettings({}).search, { enabled: true, scope: "folder" });
});

test("search scope is folder or all", () => {
  assert.equal(normalizeSettings({ search: { scope: "all" } }).search.scope, "all");
  for (const bad of ["everywhere", "", 3, null, "__proto__"]) {
    assert.equal(normalizeSettings({ search: { scope: bad } }).search.scope, "folder", String(bad));
  }
  assert.equal(normalizeSettings({ search: { enabled: 0 } }).search.enabled, false);
});

test("toExperimentConfig passes the search settings", () => {
  const s = normalizeSettings({ search: { enabled: false, scope: "all" } });
  assert.deepEqual(toExperimentConfig(s).search, { enabled: false, scope: "all" });
});

test("the Today Pane look is on by default, red, and can be turned off", () => {
  assert.deepEqual(DEFAULT_SETTINGS.todayPane, { enabled: true, highlight: "red", customColor: "#d70022" });
  assert.deepEqual(normalizeSettings({}).todayPane, DEFAULT_SETTINGS.todayPane);
  assert.equal(normalizeSettings({ todayPane: { enabled: false } }).todayPane.enabled, false);
  assert.equal(normalizeSettings({ todayPane: "off" }).todayPane.enabled, true);
  assert.equal(toExperimentConfig(normalizeSettings({ todayPane: { enabled: 0 } })).todayPane.enabled, false);
});

test("the Today Pane highlight is red, accent or custom with a hex color", () => {
  for (const highlight of TODAY_HIGHLIGHTS) {
    assert.equal(normalizeSettings({ todayPane: { highlight } }).todayPane.highlight, highlight);
  }
  assert.deepEqual(TODAY_HIGHLIGHTS, ["red", "accent", "custom"]);
  for (const bad of ["blue", "", 3, null, "__proto__"]) {
    assert.equal(normalizeSettings({ todayPane: { highlight: bad } }).todayPane.highlight, "red", String(bad));
  }
  assert.equal(normalizeSettings({ todayPane: { customColor: "#00AA33" } }).todayPane.customColor, "#00aa33");
  assert.equal(normalizeSettings({ todayPane: { customColor: "red;}" } }).todayPane.customColor, "#d70022");
  assert.deepEqual(toExperimentConfig(normalizeSettings({ todayPane: { highlight: "custom", customColor: "#123456" } })).todayPane,
    { enabled: true, highlight: "custom", customColor: "#123456" });
});
