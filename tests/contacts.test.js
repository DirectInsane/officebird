import { test } from "node:test";
import assert from "node:assert/strict";
import { isContactDomain, clearContactCache } from "../background/contacts.js";

function addressBooks(books) {
  const calls = [];
  globalThis.messenger = {
    addressBooks: { list: async () => books.map(({ id, remote = false }) => ({ id, remote })) },
    contacts: {
      list: async id => {
        calls.push(id);
        const { contacts } = books.find(book => book.id === id);
        if (contacts instanceof Error) {
          throw contacts;
        }
        return contacts.map(properties => ({ properties }));
      },
    },
  };
  clearContactCache();
  return calls;
}

test("the domains of both addresses in every local book count, as main domains", async () => {
  addressBooks([
    { id: "a", contacts: [{ PrimaryEmail: "Jo@Mail.Example.com", SecondEmail: "jo@second.example.org" }] },
    { id: "b", contacts: [{ PrimaryEmail: "x@third.example.net" }, {}, { PrimaryEmail: "not an address" }] },
  ]);
  for (const domain of ["example.com", "example.org", "example.net"]) {
    assert.equal(await isContactDomain(domain), true, domain);
  }
  assert.equal(await isContactDomain("other.com"), false);
});

test("the books are read once until the cache is cleared", async () => {
  const calls = addressBooks([{ id: "a", contacts: [{ PrimaryEmail: "a@example.com" }] }]);
  await Promise.all([isContactDomain("example.com"), isContactDomain("other.com")]);
  await isContactDomain("example.com");
  assert.equal(calls.length, 1);
  clearContactCache();
  await isContactDomain("example.com");
  assert.equal(calls.length, 2);
});

test("remote books are never queried and a broken book does not hide the others", async () => {
  const calls = addressBooks([
    { id: "ldap", remote: true, contacts: [{ PrimaryEmail: "a@remote.com" }] },
    { id: "broken", contacts: new Error("unreadable") },
    { id: "ok", contacts: [{ PrimaryEmail: "a@example.com" }] },
  ]);
  assert.equal(await isContactDomain("example.com"), true);
  assert.equal(await isContactDomain("remote.com"), false);
  assert.ok(!calls.includes("ldap"));
});

test("unavailable address books count as no contacts and are tried again", async () => {
  addressBooks([]);
  globalThis.messenger.addressBooks.list = async () => { throw new Error("unavailable"); };
  assert.equal(await isContactDomain("example.com"), false);
  globalThis.messenger.addressBooks.list = async () => [{ id: "a", remote: false }];
  globalThis.messenger.contacts.list = async () => [{ properties: { PrimaryEmail: "a@example.com" } }];
  assert.equal(await isContactDomain("example.com"), true);
});
