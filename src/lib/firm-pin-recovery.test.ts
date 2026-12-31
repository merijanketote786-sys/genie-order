import { test } from "node:test";
import { strict as assert } from "node:assert";
import { reauthenticateOwner, type ReauthDeps, type ReauthSession } from "./firm-pin-recovery.core";

const USER = "u-1";
import { OAUTH_ONLY_RECOVERY_MESSAGE } from "./firm-pin-recovery.core";
function make(opts: { kind?: "password" | "oauth_only"; email?: string | null; pw?: string; sessionUser?: string; factors?: { id: string; type: string }[]; code?: string } = {}) {
  const log = { signIns: 0, fails: 0, oks: 0, issued: 0, locked: 0 };
  const d: ReauthDeps = {
    userId: USER,
    email: opts.email === undefined ? "owner@example.com" : opts.email,
    kind: opts.kind ?? "password",
    async signIn(_e, p) {
      log.signIns++;
      if (p !== (opts.pw ?? "right")) return null;
      const s: ReauthSession = { userId: opts.sessionUser ?? USER, factors: async () => opts.factors ?? [], verifyTotp: async (_id, c) => c === (opts.code ?? "123456") };
      return s;
    },
    async throttle(e) {
      if (e === "fail") { log.fails++; if (log.fails >= 5) { log.locked = 900; return 900; } return 0; }
      if (e === "ok") { log.oks++; log.fails = 0; return 0; }
      return log.locked;
    },
    async issue() { log.issued++; return "2030-01-01T00:00:00Z"; },
  };
  return { d, log };
}

test("re-auth: right password, no MFA -> a ticket is issued", async () => {
  const { d, log } = make();
  const r = await reauthenticateOwner(d, { password: "right" });
  assert.equal(r.ok, true);
  assert.equal(log.issued, 1);
});

test("re-auth: a wrong or empty password issues nothing and is counted", async () => {
  const { d, log } = make();
  assert.equal((await reauthenticateOwner(d, { password: "" })).ok, false);
  assert.equal(log.signIns, 0, "no sign-in attempt for an empty password");
  const r = await reauthenticateOwner(d, { password: "nope" });
  assert.deepEqual([r.ok, log.issued, log.fails], [false, 0, 1]);
});

test("re-auth: the password must belong to the signed-in user (another account's password is useless)", async () => {
  const { d, log } = make({ sessionUser: "someone-else" });
  const r = await reauthenticateOwner(d, { password: "right" });
  assert.deepEqual([r.ok, log.issued, log.fails], [false, 0, 1]);
});

test("re-auth: with an enrolled authenticator the code is mandatory and checked", async () => {
  const { d, log } = make({ factors: [{ id: "f1", type: "totp" }] });
  const need = await reauthenticateOwner(d, { password: "right" });
  assert.deepEqual([need.ok, (need as { needMfa?: boolean }).needMfa, log.issued, log.fails], [false, true, 0, 0]);
  const wrong = await reauthenticateOwner(d, { password: "right", mfaCode: "000000" });
  assert.deepEqual([wrong.ok, log.issued, log.fails], [false, 0, 1]);
  assert.equal((await reauthenticateOwner(d, { password: "right", mfaCode: "12ab56" })).ok, false);
  const good = await reauthenticateOwner(d, { password: "right", mfaCode: "123456" });
  assert.deepEqual([good.ok, log.issued], [true, 1]);
  // a right code with a WRONG password is still refused
  assert.equal((await reauthenticateOwner(d, { password: "bad", mfaCode: "123456" })).ok, false);
  assert.equal(log.issued, 1);
});

test("re-auth: an unsupported MFA factor fails closed", async () => {
  const { d, log } = make({ factors: [{ id: "p1", type: "phone" }] });
  const r = await reauthenticateOwner(d, { password: "right", mfaCode: "123456" });
  assert.deepEqual([r.ok, log.issued], [false, 0]);
});

test("re-auth: a password account whose email is missing is refused without signing in", async () => {
  const { d, log } = make({ email: null });
  const r = await reauthenticateOwner(d, { password: "right" });
  assert.deepEqual([r.ok, log.signIns, log.issued], [false, 0, 0]);
});

test("re-auth: a Google-only owner never gets a ticket - not with a password guess, not with a code, not with a live session", async () => {
  const { d, log } = make({ kind: "oauth_only", factors: [{ id: "f1", type: "totp" }] });
  for (const input of [{ password: "right" }, { password: "" }, { password: "right", mfaCode: "123456" }, { password: "anything" }]) {
    const r = await reauthenticateOwner(d, input);
    assert.deepEqual([r.ok, (r as { code?: string }).code, (r as { error: string }).error], [false, "no_password", OAUTH_ONLY_RECOVERY_MESSAGE]);
  }
  // nothing was tried, counted, or issued: the request itself (an ordinary session) carries no weight
  assert.deepEqual([log.signIns, log.fails, log.oks, log.issued], [0, 0, 0, 0]);
});

test("re-auth: the ticket is only ever issued AFTER a fresh sign-in succeeded (never from the session alone)", async () => {
  const order: string[] = [];
  const base = make().d;
  const d: ReauthDeps = { ...base, signIn: async (e, p) => { order.push("signIn"); return base.signIn(e, p); }, issue: async () => { order.push("issue"); return "t"; } };
  await reauthenticateOwner(d, { password: "wrong" });
  assert.deepEqual(order, ["signIn"]);
  await reauthenticateOwner(d, { password: "right" });
  assert.deepEqual(order, ["signIn", "signIn", "issue"]);
});

test("re-auth: a password account that also uses Google is treated as a password account (password still required)", async () => {
  const { d, log } = make({ kind: "password" });
  assert.equal((await reauthenticateOwner(d, { password: "bad" })).ok, false);
  assert.deepEqual([log.signIns, log.issued], [1, 0]);
});

test("re-auth: five failures lock it; even the right password is then refused", async () => {
  const { d, log } = make();
  for (let i = 0; i < 5; i++) await reauthenticateOwner(d, { password: "x" });
  const r = await reauthenticateOwner(d, { password: "right" });
  assert.equal(r.ok, false);
  assert.equal((r as { locked?: boolean }).locked, true);
  assert.equal(log.issued, 0);
  const signIns = log.signIns;
  await reauthenticateOwner(d, { password: "right" });
  assert.equal(log.signIns, signIns, "no password is even tried during the lock");
});
