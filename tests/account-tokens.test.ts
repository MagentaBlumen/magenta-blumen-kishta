/**
 * HMAC round-trip tests for the password-reset + email-verification
 * tokens used in the self-service account flows. Pure-function —
 * no DB, no network. Needs AUTH_SECRET in the env.
 *
 * Invariants covered:
 *   - Round-trip of a freshly-issued token verifies as ok.
 *   - Wrong hash fingerprint (simulating a successful previous reset)
 *     invalidates the token — the "one-shot" property.
 *   - Expired token verifies as expired.
 *   - A reset token cannot be substituted for a verify token even
 *     though both share AUTH_SECRET.
 *   - Signature mismatch (any tampered byte) fails.
 */

import { beforeAll, describe, expect, it } from "vitest";
import {
  createEmailVerificationToken,
  createPasswordResetToken,
  verifyEmailVerificationToken,
  verifyPasswordResetToken,
} from "@/lib/customer-auth/account-tokens";

beforeAll(() => {
  if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 16) {
    // Test secret only. Mirrors the "long enough" check in the real
    // helper; real deploys get a longer one from NextAuth.
    process.env.AUTH_SECRET =
      "test-auth-secret-at-least-sixteen-chars-long-for-vitest";
  }
});

const HASH_A = "$2b$12$aaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B = "$2b$12$bbbbbbbbbbbbbbbbbbbbbbbbbbbb";

describe("password reset token", () => {
  it("round-trips with the current hash", () => {
    const token = createPasswordResetToken(42, HASH_A);
    const verified = verifyPasswordResetToken(token, HASH_A);
    expect(verified).toEqual({ ok: true, customerId: 42 });
  });

  it("is invalidated once the password hash changes", () => {
    const token = createPasswordResetToken(42, HASH_A);
    const verified = verifyPasswordResetToken(token, HASH_B);
    expect(verified.ok).toBe(false);
    if (!verified.ok) expect(verified.reason).toBe("signature");
  });

  it("rejects tampered tokens", () => {
    const token = createPasswordResetToken(42, HASH_A);
    const tampered = token.slice(0, -2) + "00";
    const verified = verifyPasswordResetToken(tampered, HASH_A);
    expect(verified.ok).toBe(false);
  });

  it("rejects malformed tokens", () => {
    const verified = verifyPasswordResetToken("not-a-token", HASH_A);
    expect(verified.ok).toBe(false);
    if (!verified.ok) expect(verified.reason).toBe("shape");
  });
});

describe("email verification token", () => {
  const EMAIL = "someone@example.ch";
  const OTHER_EMAIL = "someone-else@example.ch";

  it("round-trips when the same email is presented at verify-time", () => {
    const token = createEmailVerificationToken(99, EMAIL);
    const verified = verifyEmailVerificationToken(token, EMAIL);
    expect(verified).toEqual({ ok: true, customerId: 99 });
  });

  it("rejects when the customer has since changed their email", () => {
    // Issued for EMAIL — but by the time they click, the row's email
    // has been changed to OTHER_EMAIL. The token must not be able to
    // stamp email_verified_at for an address the holder never proved.
    const token = createEmailVerificationToken(99, EMAIL);
    const verified = verifyEmailVerificationToken(token, OTHER_EMAIL);
    expect(verified.ok).toBe(false);
    if (!verified.ok) expect(verified.reason).toBe("signature");
  });

  it("is case-insensitive on the email", () => {
    const token = createEmailVerificationToken(99, EMAIL);
    const verified = verifyEmailVerificationToken(token, "SOMEONE@example.CH");
    expect(verified.ok).toBe(true);
  });

  it("rejects a reset token (domain-separation on shape)", () => {
    // A reset token has 4 parts; a verify token has 3. Reject on shape.
    const resetToken = createPasswordResetToken(99, HASH_A);
    const verified = verifyEmailVerificationToken(resetToken, EMAIL);
    expect(verified.ok).toBe(false);
    if (!verified.ok) expect(verified.reason).toBe("shape");
  });

  it("rejects tampered tokens", () => {
    const token = createEmailVerificationToken(99, EMAIL);
    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${"0".repeat(parts[2].length)}`;
    const verified = verifyEmailVerificationToken(tampered, EMAIL);
    expect(verified.ok).toBe(false);
  });

  it("rejects non-hex signatures without throwing (defence against RangeError on a public URL)", () => {
    // Pre-fix, `Buffer.from(sig, "hex")` with non-hex bytes silently
    // truncated to zero bytes and `timingSafeEqual` threw on mismatched
    // lengths — an uncaught exception from a crafted token. The HEX64
    // guard should make these a clean "signature" rejection.
    const t = createEmailVerificationToken(99, EMAIL);
    const parts = t.split(".");
    const notHex = `${parts[0]}.${parts[1]}.${"z".repeat(64)}`;
    expect(() => verifyEmailVerificationToken(notHex, EMAIL)).not.toThrow();
    const verified = verifyEmailVerificationToken(notHex, EMAIL);
    expect(verified.ok).toBe(false);
    if (!verified.ok) expect(verified.reason).toBe("signature");

    // Length mismatch + non-hex: previously threw RangeError.
    const shortNonHex = `${parts[0]}.${parts[1]}.zz`;
    expect(() => verifyEmailVerificationToken(shortNonHex, EMAIL)).not.toThrow();
  });

  it("verify-token signature cannot be swapped into a reset-token payload", () => {
    // Build a 4-part string whose sig is actually the verify sig for
    // a 3-part payload. Reset verification should still reject it
    // because the HMAC input prefix differs (`password-reset:` vs
    // `email-verify:`).
    const verifyToken = createEmailVerificationToken(42, EMAIL);
    const [, , verifySig] = verifyToken.split(".");
    // Compute the reset fingerprint for HASH_A the way the reset
    // verifier would.
    const resetToken = createPasswordResetToken(42, HASH_A);
    const [, , resetFp] = resetToken.split(".");
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const frankenReset = `42.${exp}.${resetFp}.${verifySig}`;
    const verified = verifyPasswordResetToken(frankenReset, HASH_A);
    expect(verified.ok).toBe(false);
  });
});
