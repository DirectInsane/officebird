// Wires settings, the icon resolver and the qol, qolCompose, qolSearch and qolTodayPane experiments together.
import {
  normalizeSettings,
  toExperimentConfig,
  normalizeComposeState,
  COMPOSE_STATE_KEY,
} from "./settings.js";
import { createIconResolver } from "./icons.js";
import { IconCache, idbStore } from "./cache.js";
import { lookupContactPhoto, isContactDomain, clearContactCache } from "./contacts.js";
import { buildStylesheet } from "../experiments/qol/styles.mjs";
import { initialsFor, colorFor } from "../experiments/qol/avatar.mjs";

const BIMI_ORIGINS = { origins: ["https://*/*"] };
const RESULT_BATCH_MS = 30;
const THUNDERBIRD_SETTINGS = ["listView", "markReadOnView", "unifiedFolders", "glodaIndex"];
// Thunderbird's Today Pane settings, changed by the qolTodayPane experiment.
const CALENDAR_SETTINGS = ["todayPaneShown", "weekNumbers", "agendaDays"];

// With a listener registered, Thunderbird keeps an update for the next start instead of
// swapping the experiments' privileged code while it runs. No runtime.reload() here.
try {
  browser.runtime.onUpdateAvailable.addListener(async ({ version }) => {
    try {
      await messenger.qol.showUpdateNotice(version);
    } catch (e) {
      console.warn("[qol] update notice not shown", e);
    }
  });
} catch (e) {
  console.warn("[qol] update notice unavailable", e);
}

async function loadStoredSettings() {
  const storage = browser.storage.local;
  const { settings: stored } = await storage.get("settings");
  const loaded = normalizeSettings(stored);
  // Settings of earlier versions are stored in today's form.
  if (stored && JSON.stringify(stored) !== JSON.stringify(loaded)) {
    await storage.set({ settings: loaded });
  }
  return loaded;
}

let settings = await loadStoredSettings();
let composeState = normalizeComposeState((await browser.storage.local.get(COMPOSE_STATE_KEY))[COMPOSE_STATE_KEY]);
let bimiAllowed = await browser.permissions.contains(BIMI_ORIGINS);
const cache = new IconCache(idbStore());

// BIMI stays off until the optional host permission has been granted.
function effectiveSettings() {
  if (bimiAllowed) {
    return settings;
  }
  return { ...settings, icons: { ...settings.icons, bimi: { ...settings.icons.bimi, use: "off" } } };
}

const resolver = createIconResolver({
  cache,
  fetchFn: (url, options) => fetch(url, options),
  lookupContactPhoto,
  isContactDomain,
  lookupTxt: name => messenger.qol.lookupTxt(name),
  getSettings: effectiveSettings,
});

// Sent in small batches as they arrive so one slow fetch doesn't hold back the other cards.
let outgoing = {};
let outgoingTimer = null;
function sendResult(id, result) {
  outgoing[id] = result;
  if (!outgoingTimer) {
    outgoingTimer = setTimeout(() => {
      const map = outgoing;
      outgoing = {};
      outgoingTimer = null;
      messenger.qol.setIcons(map);
    }, RESULT_BATCH_MS);
  }
}

messenger.qol.onCardsRendered.addListener(cards => {
  for (const card of cards) {
    const avatar = { initials: initialsFor(card.displayName, card.email), color: colorFor(card.email) };
    resolver
      .resolve(card)
      .catch(e => {
        console.warn("[qol] icon resolution failed", e);
        return { dataUrl: null, unverified: false };
      })
      .then(result => sendResult(card.id, { ...result, ...avatar, generation: card.generation }));
  }
});

function applyConfig(method) {
  const config = toExperimentConfig(settings);
  return messenger.qol[method](config, buildStylesheet(config));
}

// The compose ribbon is a separate experiment: any failure there (missing namespace,
// throw, rejection) must only disable the ribbon, never icons, cards or previews.
async function callCompose(method, ...args) {
  try {
    return await messenger.qolCompose[method](...args);
  } catch (e) {
    console.warn("[qol] compose ribbon", method, e);
    return undefined;
  }
}

function applyComposeConfig(method) {
  const config = { ...toExperimentConfig(settings).compose, state: composeState };
  return callCompose(method, config);
}

// The search is a separate experiment too: a failure there only disables the search.
async function callSearch(method, ...args) {
  try {
    return await messenger.qolSearch[method](...args);
  } catch (e) {
    console.warn("[qol] search", method, e);
    return undefined;
  }
}

function applySearchConfig(method) {
  return callSearch(method, toExperimentConfig(settings).search);
}

// The Today Pane look is a separate experiment too, for the same reason.
async function callTodayPane(method, ...args) {
  try {
    return await messenger.qolTodayPane[method](...args);
  } catch (e) {
    console.warn("[qol] today pane", method, e);
    return undefined;
  }
}

function applyTodayPaneConfig(method) {
  return callTodayPane(method, toExperimentConfig(settings).todayPane);
}

try {
  messenger.qolCompose.onStateChanged.addListener(async state => {
    composeState = normalizeComposeState(state);
    try {
      await browser.storage.local.set({ [COMPOSE_STATE_KEY]: composeState });
    } catch (e) {
      console.warn("[qol] compose state not stored", e);
    }
  });
} catch (e) {
  console.warn("[qol] compose ribbon unavailable", e);
}

// "Set as default" in the ribbon is stored like an options page change, so it
// reaches every compose window.
try {
  messenger.qolCompose.onDefaultStyleSetChanged.addListener(async styleSet => {
    try {
      await browser.storage.local.set({ settings: normalizeSettings({ ...settings, compose: { ...settings.compose, styleSet } }) });
    } catch (e) {
      console.warn("[qol] default style set not stored", e);
    }
  });
} catch (e) {
  console.warn("[qol] default style set unavailable", e);
}

// "Turn on" in the search's index notice.
try {
  messenger.qolSearch.onTurnOnIndex.addListener(async () => {
    try {
      await messenger.qol.setThunderbirdSetting("glodaIndex", true);
    } catch (e) {
      console.warn("[qol] full-text index not turned on", e);
    }
  });
} catch (e) {
  console.warn("[qol] search index notice unavailable", e);
}

browser.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !changes.settings) {
    return;
  }
  const before = JSON.stringify(settings.icons);
  settings = normalizeSettings(changes.settings.newValue);
  try {
    await applyConfig("updateConfig");
  } catch (e) {
    console.warn("[qol] settings not applied", e);
  }
  await applyComposeConfig("updateConfig");
  await applySearchConfig("updateConfig");
  await applyTodayPaneConfig("updateConfig");
  if (JSON.stringify(settings.icons) !== before) {
    await messenger.qol.clearIcons();
  }
});

async function onPermissionsChanged() {
  bimiAllowed = await browser.permissions.contains(BIMI_ORIGINS);
  await messenger.qol.clearIcons();
}
browser.permissions.onAdded.addListener(onPermissionsChanged);
browser.permissions.onRemoved.addListener(onPermissionsChanged);

async function onContactsChanged() {
  clearContactCache();
  await messenger.qol.clearIcons();
}
messenger.contacts.onCreated.addListener(onContactsChanged);
messenger.contacts.onUpdated.addListener(onContactsChanged);
messenger.contacts.onDeleted.addListener(onContactsChanged);

browser.runtime.onMessage.addListener(async message => {
  switch (message?.type) {
    case "getStatus":
      return {
        features: {
          ...(await messenger.qol.getFeatures()),
          ...((await callCompose("getFeatures")) ?? { composeRibbon: false }),
          ...((await callSearch("getFeatures")) ?? { search: false }),
          ...((await callTodayPane("getFeatures")) ?? { todayPane: false }),
        },
      };
    case "getThunderbirdSettings":
      return {
        ...(await messenger.qol.getThunderbirdSettings()),
        ...((await callTodayPane("getCalendarSettings")) ?? {}),
      };
    case "setThunderbirdSetting":
      if (CALENDAR_SETTINGS.includes(message.name)) {
        const value = message.name === "agendaDays" ? Number(message.value) : Boolean(message.value);
        return callTodayPane("setCalendarSetting", message.name, value);
      }
      if (!THUNDERBIRD_SETTINGS.includes(message.name)) {
        return undefined;
      }
      return messenger.qol.setThunderbirdSetting(message.name, message.name === "listView" ? message.value : Boolean(message.value));
    case "applyViewToAllFolders":
      return messenger.qol.applyViewToAllFolders(message.mode === "threaded" ? "threaded" : "grouped");
    case "clearCache":
      await cache.clear();
      clearContactCache();
      await messenger.qol.clearIcons();
      return { ok: true };
  }
  return undefined;
});

try {
  await applyConfig("init");
} finally {
  await applyComposeConfig("init");
  await applySearchConfig("init");
  await applyTodayPaneConfig("init");
}
console.log("[qol] background started");
