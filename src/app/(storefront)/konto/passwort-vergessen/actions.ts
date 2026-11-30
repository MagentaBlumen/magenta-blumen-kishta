"use server";

import { redirect } from "next/navigation";
import {
  isCustomerAuthRateLimited,
  recordCustomerAuthFailure,
} from "@/lib/customer-auth/rate-limit";
import { sendPasswordResetEmail } from "@/lib/email/send";

/**
 * Request a password-reset email. Always redirects to ?sent=1 unless
 * the IP is rate-limited — we never tell the browser whether the
 * email matched a real customer row (standard anti-enumeration).
 *
 * Timing-side-channel: `sendPasswordResetEmail` short-circuits with
 * one DB query (~5 ms) for unknown or anonymised rows, versus the
 * full Resend round-trip (~300 ms) for a real hit. The difference is
 * trivially measurable and would defeat the anti-enumeration above.
 * We floor the response at `MIN_RESPONSE_MS` so the two code paths
 * are indistinguishable from the caller's timer.
 */

const MIN_RESPONSE_MS = 600;

export async function requestPasswordResetAction(
  formData: FormData,
): Promise<void> {
  if (await isCustomerAuthRateLimited()) {
    redirect("/konto/passwort-vergessen?error=rate-limited");
  }

  const startedAt = Date.now();

  const emailRaw = String(formData.get("email") ?? "");
  if (emailRaw.includes("@")) {
    // Await the send so the slow path — real customer, actual Resend
    // round-trip — is the one that defines the baseline latency we're
    // flooring against below.
    await sendPasswordResetEmail(emailRaw);
  } else {
    // Malformed input: still count a failure so a script hammering
    // the endpoint eventually rate-limits itself.
    await recordCustomerAuthFailure();
  }

  const elapsed = Date.now() - startedAt;
  if (elapsed < MIN_RESPONSE_MS) {
    await new Promise((resolve) =>
      setTimeout(resolve, MIN_RESPONSE_MS - elapsed),
    );
  }

  redirect("/konto/passwort-vergessen?sent=1");
}
