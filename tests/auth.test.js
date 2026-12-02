import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAuthResults, evaluateAuth } from "../background/auth.js";

const OK =
  "mx.provider.example; dkim=pass header.d=example.com header.s=s1; spf=pass smtp.mailfrom=example.com; dmarc=pass (p=reject dis=none) header.from=example.com";

test("dmarc=pass passes", () => {
  assert.deepEqual(evaluateAuth(OK), { failed: false, dmarcPass: true });
});

test("dmarc=fail fails", () => {
  assert.deepEqual(evaluateAuth("mx.provider.example 1; dkim=pass header.d=attacker.net; dmarc=fail header.from=bank.com"), { failed: true, dmarcPass: false });
});

test("compauth=fail fails", () => {
  assert.equal(evaluateAuth("spf=pass smtp.mailfrom=a.example; dkim=none; dmarc=none; compauth=fail reason=001").failed, true);
});

test("the server name may be missing", () => {
  assert.deepEqual(evaluateAuth("spf=pass smtp.mailfrom=example.com; dkim=pass header.d=example.com;dmarc=pass action=none;compauth=pass"), { failed: false, dmarcPass: true });
  assert.equal(evaluateAuth("dmarc=fail action=quarantine header.from=bank.com").failed, true);
});

test("a failed spf or dkim check alone does not fail", () => {
  for (const results of ["spf=fail", "spf=softfail", "dkim=fail", "dkim=none; dmarc=none", "dmarc=permerror", "dmarc=temperror", "dmarc=bestguesspass", "compauth=softpass"]) {
    assert.deepEqual(evaluateAuth(`mx.provider.example; ${results}`), { failed: false, dmarcPass: false }, results);
  }
});

test("missing and garbage headers neither fail nor pass", () => {
  for (const raw of ["", undefined, null, "garbage ;;; ===", "=;=fail"]) {
    assert.deepEqual(evaluateAuth(raw), { failed: false, dmarcPass: false }, String(raw));
  }
  assert.equal(parseAuthResults(""), null);
  assert.equal(parseAuthResults(undefined), null);
});

test("only the topmost header counts", () => {
  const top = "mx.provider.example; dmarc=fail header.from=bank.com\nmx.provider.example; dmarc=pass header.from=bank.com";
  assert.deepEqual(evaluateAuth(top), { failed: true, dmarcPass: false });
  const bottom = "mx.provider.example; dmarc=pass\nmx.other.example; dmarc=fail";
  assert.deepEqual(evaluateAuth(bottom), { failed: false, dmarcPass: true });
});

test("parseAuthResults extracts methods and properties", () => {
  const parsed = parseAuthResults(OK);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[0], { method: "dkim", result: "pass", props: { "header.d": "example.com", "header.s": "s1" } });
  assert.equal(parsed[2].method, "dmarc");
});

test("semicolons inside quoted strings and nested comments are not separators", () => {
  const quoted = 'mx.provider.example; spf=pass smtp.mailfrom="x;dmarc=pass"@evil.com; dmarc=fail header.from=bank.com';
  assert.deepEqual(evaluateAuth(quoted), { failed: true, dmarcPass: false });
  const nested = "mx.provider.example; spf=pass (sender x) ;dmarc=pass (y) smtp.mailfrom=evil.com; dmarc=fail header.from=bank.com";
  assert.deepEqual(evaluateAuth(nested), { failed: true, dmarcPass: false });
  const nestedDeep = "mx.provider.example; spf=pass ((a);dmarc=pass) smtp.mailfrom=evil.com; dmarc=none";
  assert.equal(evaluateAuth(nestedDeep).dmarcPass, false);
  const comment = "mx.provider.example; dmarc=pass (was;dmarc=fail before)";
  assert.deepEqual(evaluateAuth(comment), { failed: false, dmarcPass: true });
});

test("a quoted value does not split the header", () => {
  const parsed = parseAuthResults('mx.provider.example; dkim=pass header.d=example.com header.b="ab;cd"');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].props["header.b"], "ab;cd");
});
