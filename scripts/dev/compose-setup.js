// Run via marionette.mjs. A "none" server can't be the default account, so
// compose-tests.js passes this identity explicitly.
const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
const EMAIL = "tester@example.org";
let account = MailServices.accounts.accounts.find(a => a.defaultIdentity?.email === EMAIL);
if (!account) {
  let local = null;
  try {
    local = MailServices.accounts.localFoldersServer;
  } catch (e) {}
  if (!local) {
    MailServices.accounts.createLocalMailAccount();
  }
  const server = MailServices.accounts.createIncomingServer("tester", "ribbon.test", "none");
  server.prettyName = "Ribbon Test";
  const identity = MailServices.accounts.createIdentity();
  identity.email = EMAIL;
  identity.fullName = "Ribbon Tester";
  identity.composeHtml = true;
  account = MailServices.accounts.createAccount();
  account.incomingServer = server;
  account.addIdentity(identity);
  MailServices.accounts.saveAccountInfo?.();
}
// Second identity with an HTML signature for the signature dark reader tests.
const SIG_EMAIL = "signature@example.org";
const SIG_HTML = '<p style="color: #333333;">Signature Tester</p><table><tbody><tr><td bgcolor="#ffffff" style="color: #444444;">Light cell</td></tr></tbody></table>';
let sigIdentity = account.identities.find(i => i.email === SIG_EMAIL);
if (!sigIdentity) {
  sigIdentity = MailServices.accounts.createIdentity();
  sigIdentity.email = SIG_EMAIL;
  sigIdentity.fullName = "Signature Tester";
  account.addIdentity(sigIdentity);
}
sigIdentity.composeHtml = true;
sigIdentity.attachSignature = false;
sigIdentity.htmlSigFormat = true;
sigIdentity.htmlSigText = SIG_HTML;
MailServices.accounts.saveAccountInfo?.();
return { account: account.key, identity: account.defaultIdentity.email };
