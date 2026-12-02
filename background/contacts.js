// Address book lookups (MV2 `contacts` API): photos, memoized per address, and the
// domains of all contacts.
import { domainOf, orgDomain } from "./domain.js";

const memo = new Map();
let domains = null; // promise of a Set of main domains
const AVATAR_PX = 64;

async function toAvatarDataUrl(file) {
  const bitmap = await createImageBitmap(file);
  const scale = AVATAR_PX / Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_PX;
  const ctx = canvas.getContext("2d");
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  ctx.drawImage(bitmap, (AVATAR_PX - w) / 2, (AVATAR_PX - h) / 2, w, h);
  bitmap.close();
  return canvas.toDataURL("image/png");
}

async function findPhoto(email) {
  const nodes = await messenger.contacts.quickSearch({ searchString: email, includeRemote: false });
  for (const node of nodes) {
    const props = node.properties || {};
    const addresses = [props.PrimaryEmail, props.SecondEmail].filter(Boolean).map(a => a.toLowerCase());
    if (!addresses.includes(email)) {
      continue;
    }
    const file = await messenger.contacts.getPhoto(node.id);
    if (file) {
      return toAvatarDataUrl(file);
    }
  }
  return null;
}

// `email` must already be lowercased.
export function lookupContactPhoto(email) {
  if (!memo.has(email)) {
    memo.set(email, findPhoto(email).catch(() => null));
  }
  return memo.get(email);
}

async function readDomains() {
  const found = new Set();
  // Remote (LDAP) books would be a network request.
  const books = (await messenger.addressBooks.list()).filter(book => !book.remote);
  for (const book of books) {
    const nodes = await messenger.contacts.list(book.id).catch(() => []);
    for (const { properties = {} } of nodes) {
      for (const email of [properties.PrimaryEmail, properties.SecondEmail]) {
        const domain = domainOf(email);
        if (domain) {
          found.add(orgDomain(domain));
        }
      }
    }
  }
  return found;
}

// `domain` must be a main domain, see orgDomain().
export async function isContactDomain(domain) {
  const reading = (domains ??= readDomains());
  try {
    return (await reading).has(domain);
  } catch {
    if (domains === reading) {
      domains = null;
    }
    return false;
  }
}

export function clearContactCache() {
  memo.clear();
  domains = null;
}
