import { test } from "node:test";
import assert from "node:assert/strict";
import { createIconResolver } from "../background/icons.js";
import { IconCache, memoryStore } from "../background/cache.js";
import { normalizeSettings } from "../background/settings.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9]);
const AUTH_OK = "mx.provider.example; dkim=pass header.d=example.com; dmarc=pass header.from=example.com";
const AUTH_FAIL = "mx.provider.example; dkim=none; dmarc=fail header.from=example.com";
const DDG = "https://icons.duckduckgo.com/ip3/example.com.ico";

function setup({ settings = {}, fetchFn, contact = null, contactDomains = [], lookupTxt = async () => [] } = {}) {
  const calls = [];
  const s = normalizeSettings({ icons: { senders: "all", ...settings } });
  const fetchImpl = fetchFn ?? (async () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } }));
  const resolver = createIconResolver({
    cache: new IconCache(memoryStore()),
    fetchFn: async (url, opts) => { calls.push({ url, opts }); return fetchImpl(url, opts); },
    lookupContactPhoto: async () => contact,
    isContactDomain: async domain => contactDomains.includes(domain),
    lookupTxt,
    getSettings: () => s,
  });
  return { resolver, calls };
}

async function bimiFetch(url) {
  if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
    return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 16, data: '"v=BIMI1; l=https://ex.com/logo.svg"' }] }));
  }
  if (url === "https://ex.com/logo.svg") {
    return new Response("<svg/>", { status: 200, headers: { "content-type": "image/svg+xml" } });
  }
  return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
}

const card = (email, authResults = AUTH_OK) => ({ id: `f#${email}`, email, displayName: "", authResults });

test("contact photo wins without any fetch", async () => {
  const { resolver, calls } = setup({ contact: "data:c" });
  assert.deepEqual(await resolver.resolve(card("a@example.com", "")), { dataUrl: "data:c", unverified: false });
  assert.equal(calls.length, 0);
});

test("freemail gives initials", async () => {
  const { resolver, calls } = setup();
  assert.deepEqual(await resolver.resolve(card("x@gmx.de", "mx.provider.example; dmarc=pass")), { dataUrl: null, unverified: false });
  assert.equal(calls.length, 0);
});

test("mail that failed the check gives initials with a marker and no lookup", async () => {
  const { resolver, calls } = setup({ settings: { bimi: { use: "all" } }, contactDomains: ["example.com"] });
  assert.deepEqual(await resolver.resolve(card("a@example.com", AUTH_FAIL)), { dataUrl: null, unverified: true });
  assert.equal(calls.length, 0);
});

test("mail without a failed check gets the logo", async () => {
  for (const authResults of ["", AUTH_OK, "dkim=none; dmarc=none", "mx.provider.example; spf=fail"]) {
    const { resolver, calls } = setup();
    const result = await resolver.resolve(card("a@example.com", authResults));
    assert.match(result.dataUrl, /^data:image\/png/, authResults);
    assert.equal(result.unverified, false);
    assert.deepEqual(calls.map(c => c.url), [DDG]);
  }
});

test("with external icons off nothing is looked up, photos and the marker stay", async () => {
  const settings = { senders: "off", bimi: { use: "all" } };
  const { resolver, calls } = setup({ settings, contactDomains: ["example.com"], fetchFn: bimiFetch });
  assert.deepEqual(await resolver.resolve(card("a@example.com")), { dataUrl: null, unverified: false });
  assert.deepEqual(await resolver.resolve(card("a@example.com", AUTH_FAIL)), { dataUrl: null, unverified: true });
  assert.equal(calls.length, 0);
  const withPhoto = setup({ settings, contact: "data:c" });
  assert.deepEqual(await withPhoto.resolver.resolve(card("a@example.com")), { dataUrl: "data:c", unverified: false });
});

test("logos can be limited to domains in the address book", async () => {
  const { resolver, calls } = setup({ settings: { senders: "contacts", bimi: { use: "all" } }, contactDomains: ["example.com"], fetchFn: async () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } }) });
  assert.deepEqual(await resolver.resolve(card("a@other.com", "mx.provider.example; dmarc=pass")), { dataUrl: null, unverified: false });
  assert.equal(calls.length, 0);
  assert.deepEqual(await resolver.resolve(card("a@other.com", "mx.provider.example; dmarc=fail")), { dataUrl: null, unverified: true });
  assert.match((await resolver.resolve(card("a@mail.example.com", ""))).dataUrl, /^data:image\/png/);
});

test("the sender's main domain is looked up at DuckDuckGo with private fetch options", async () => {
  const { resolver, calls } = setup();
  const result = await resolver.resolve(card("a@mail.example.com"));
  assert.match(result.dataUrl, /^data:image\/png;base64,/);
  assert.equal(result.unverified, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://icons.duckduckgo.com/ip3/example.com.ico");
  assert.equal(calls[0].opts.credentials, "omit");
  assert.equal(calls[0].opts.referrerPolicy, "no-referrer");
  assert.equal(calls[0].opts.cache, "no-store");
});

async function usesBimi({ use, contactDomains, authResults, resolver: dns = "cloudflare" }) {
  const { resolver, calls } = setup({ settings: { bimi: { use, resolver: dns } }, contactDomains, fetchFn: bimiFetch });
  const result = await resolver.resolve(card("a@example.com", authResults));
  const bimi = calls.some(c => !c.url.includes("duckduckgo"));
  assert.match(result.dataUrl, bimi ? /^data:image\/svg/ : /^data:image\/png/);
  return bimi;
}

test("BIMI is off by default", async () => {
  assert.equal(await usesBimi({ contactDomains: ["example.com"], authResults: AUTH_OK }), false);
});

test("BIMI for contacts covers their domains, checked or not, and nobody else", async () => {
  const contactDomains = ["example.com"];
  assert.equal(await usesBimi({ use: "contacts", contactDomains, authResults: "" }), true);
  assert.equal(await usesBimi({ use: "contacts", contactDomains, authResults: AUTH_OK }), true);
  assert.equal(await usesBimi({ use: "contacts", authResults: AUTH_OK }), false);
});

test("BIMI for all covers other domains only when dmarc passes", async () => {
  assert.equal(await usesBimi({ use: "all", authResults: AUTH_OK }), true);
  assert.equal(await usesBimi({ use: "all", authResults: "mx.provider.example; dkim=pass header.d=example.com; dmarc=none" }), false);
  assert.equal(await usesBimi({ use: "all", contactDomains: ["example.com"], authResults: "" }), true);
});

test("the BIMI logo download refuses redirects", async () => {
  const { resolver, calls } = setup({ settings: { bimi: { use: "all", resolver: "cloudflare" } }, fetchFn: bimiFetch });
  await resolver.resolve(card("a@example.com"));
  assert.equal(calls.find(c => c.url === "https://ex.com/logo.svg").opts.redirect, "error");
});

test("BIMI over the system DNS contacts no DNS-over-HTTPS server", async () => {
  const names = [];
  const lookupTxt = async name => { names.push(name); return ["v=BIMI1; l=https://ex.com/logo.svg"]; };
  const { resolver, calls } = setup({ settings: { bimi: { use: "all", resolver: "system" } }, fetchFn: bimiFetch, lookupTxt });
  assert.match((await resolver.resolve(card("a@example.com"))).dataUrl, /^data:image\/svg/);
  assert.deepEqual(names, ["default._bimi.example.com"]);
  assert.deepEqual(calls.map(c => c.url), ["https://ex.com/logo.svg"]);
});

test("an empty system DNS answer is retried later, not stored", async () => {
  const store = memoryStore();
  const make = answers => createIconResolver({
    cache: new IconCache(store),
    fetchFn: bimiFetch,
    lookupContactPhoto: async () => null,
    isContactDomain: async () => false,
    lookupTxt: async () => answers,
    getSettings: () => normalizeSettings({ icons: { senders: "all", bimi: { use: "all", resolver: "system" } } }),
  });
  assert.match((await make([]).resolve(card("a@example.com"))).dataUrl, /^data:image\/png/);
  assert.match((await make(["v=BIMI1; l=https://ex.com/logo.svg"]).resolve(card("a@example.com"))).dataUrl, /^data:image\/svg/);
});

test("cache hit avoids a second fetch for the same domain", async () => {
  const { resolver, calls } = setup();
  await resolver.resolve(card("a@example.com"));
  await resolver.resolve(card("b@sub.example.com"));
  assert.equal(calls.length, 1);
});

test("failures are negatively cached (no retry storm)", async () => {
  const { resolver, calls } = setup({ fetchFn: async () => { throw new Error("offline"); } });
  assert.deepEqual(await resolver.resolve(card("a@example.com")), { dataUrl: null, unverified: false });
  for (let i = 0; i < 10; i++) {
    await resolver.resolve(card(`u${i}@example.com`));
  }
  assert.equal(calls.length, 1);
});

test("concurrent resolves for one domain fetch once", async () => {
  const { resolver, calls } = setup();
  await Promise.all([resolver.resolve(card("a@example.com")), resolver.resolve(card("b@example.com"))]);
  assert.equal(calls.length, 1);
});

test("at most 4 fetches in flight", async () => {
  let inFlight = 0;
  let peak = 0;
  const releases = [];
  const fetchFn = () => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    return new Promise(resolve => releases.push(() => {
      inFlight--;
      resolve(new Response(PNG, { status: 200, headers: { "content-type": "image/png" } }));
    }));
  };
  const { resolver } = setup({ fetchFn });
  const all = Promise.all(Array.from({ length: 10 }, (_, i) => resolver.resolve(card(`a@d${i}.com`))));
  let done = false;
  all.then(() => { done = true; });
  while (!done) {
    await new Promise(r => setTimeout(r, 1));
    while (releases.length) {
      releases.shift()();
    }
  }
  assert.equal(peak, 4);
});

test("no local copy yet gives a neutral pending result without fetching", async () => {
  const { resolver, calls } = setup();
  assert.deepEqual(await resolver.resolve(card("a@example.com", null)), { dataUrl: null, unverified: false, pending: true });
  assert.equal(calls.length, 0);
});

test("transient failures are not persisted, definitive ones are", async () => {
  const store = memoryStore();
  const make = fetchFn => createIconResolver({
    cache: new IconCache(store),
    fetchFn,
    lookupContactPhoto: async () => null,
    isContactDomain: async () => false,
    lookupTxt: async () => [],
    getSettings: () => normalizeSettings({ icons: { senders: "all" } }),
  });
  await make(async () => { throw new Error("offline"); }).resolve(card("a@example.com"));
  await make(async () => new Response("", { status: 503 })).resolve(card("a@example.com"));
  let calls = 0;
  const online = make(async () => { calls++; return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } }); });
  assert.match((await online.resolve(card("a@example.com"))).dataUrl, /^data:image\/png/);
  assert.equal(calls, 1);
  await make(async () => new Response(PNG, { status: 404, headers: { "content-type": "image/png" } })).resolve(card("b@other.com"));
  let calls404 = 0;
  await make(async () => { calls404++; return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } }); }).resolve(card("b@other.com"));
  assert.equal(calls404, 0);
});

test("missing email and disabled icons", async () => {
  const { resolver } = setup();
  assert.deepEqual(await resolver.resolve({ id: "x", email: "", displayName: "", authResults: AUTH_OK }), { dataUrl: null, unverified: false });
  const off = setup({ settings: { enabled: false } });
  assert.deepEqual(await off.resolver.resolve(card("a@example.com")), { dataUrl: null, unverified: false });
  assert.equal(off.calls.length, 0);
});
