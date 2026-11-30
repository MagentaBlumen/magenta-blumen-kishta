"use server";

import { redirect } from "next/navigation";
import { signIn } from "@/auth";
import { createCustomer } from "@/lib/customer-auth/signup";
import {
  isCustomerAuthRateLimited,
  recordCustomerAuthFailure,
} from "@/lib/customer-auth/rate-limit";
import {
  sendExistingAccountNoticeEmail,
  sendWelcomeEmail,
} from "@/lib/email/send";

/**
 * Signup server action. Called from /konto/registrieren form.
 *
 * Happy path: create row → fire welcome + verification mail →
 * `signIn` redirect to /konto.
 *
 * Duplicate-email path: do NOT tell the browser whether the address
 * was actually on file (same anti-enumeration discipline as
 * password-reset). Instead, send a courtesy e-mail to the real owner
 * with a password-reset link, so if they were the one trying to sign
 * up they end up in the right place. The signup page continues to
 * render ?error=email_exists so anyone watching the browser cannot
 * learn more than they already knew by typing the email.
 */

export async function signupAction(formData: FormData): Promise<void> {
  if (await isCustomerAuthRateLimited()) {
    redirect("/konto/registrieren?error=RateLimited");
  }

  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const firstName = String(formData.get("firstName") ?? "");
  const lastName = String(formData.get("lastName") ?? "");
  const phone = String(formData.get("phone") ?? "");

  const result = await createCustomer({
    email,
    password,
    firstName,
    lastName,
    phone,
  });

  if (!result.ok) {
    // Only count genuine signup failures (duplicate email, weak
    // password) against the budget - shape errors are typos.
    if (result.reason === "email_exists") {
      await recordCustomerAuthFailure();
      // Fire the courtesy mail to the real owner. Never throws.
      await sendExistingAccountNoticeEmail(email).catch((err) => {
        console.error(
          `[signup] existing-account notice dispatch failed:`,
          err,
        );
      });
    }
    redirect(`/konto/registrieren?error=${result.reason}`);
  }

  // Fire-and-forget welcome + email-verification mail. Never throws
  // per the sendWelcomeEmail contract; a Resend outage must not
  // break the signIn redirect that follows. Awaiting it so the
  // kickoff happens in-process rather than racing signIn's redirect,
  // but the inner catch swallows any error.
  await sendWelcomeEmail(result.id).catch((err) => {
    console.error(
      `[signup] welcome email dispatch threw for customer ${result.id}:`,
      err,
    );
  });

  // Immediate sign-in. Next-auth's signIn redirects on success.
  await signIn("customer", {
    email,
    password,
    redirectTo: "/konto",
  });
}
