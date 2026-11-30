/**
 * Stripe webhook handler tests. Covers three of the doc's hand-written
 * test cases:
 *
 *   #2 - webhook replay. Fire the same event three times. One
 *        payment, one order (i.e. exactly one state transition;
 *        subsequent deliveries no-op).
 *   #3 - out-of-order events. succeeded then failed. Payment stays
 *        succeeded.
 *   #4 - unknown intent. Returns processed=ignored, does not throw.
 *
 * The pure handler processStripeEvent() is called directly with a
 * synthesised Stripe.Event object. Signature verification is a
 * property of the HTTP layer (route.ts); we test the state machine.
 *
 * A separate integration test could exercise the full HTTP path via
 * stripe.webhooks.generateTestHeaderString() - deferring that until
 * we hit a real signature-verification bug (route is 20 lines).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import type Stripe from "stripe";

// The email gate inside processStripeEvent is the whole point of the
// typed-union fix from the launch review — `startsWith("flipped")`
// used to drop the confirmation on card-declined-then-retried flows.
// Stub the send module here so the state machine can be driven under
// the real DB tx while assertions happen on mock call-counts, not on
// Resend side effects. `vi.mock` is hoisted above every other import
// in the file, so the pattern matches tests/require-admin.test.ts.
vi.mock("@/lib/email/send", () => ({
  sendOrderEmails: vi
    .fn()
    .mockResolvedValue({ buyer: "sent", shop: "sent" }),
  sendPaymentFailedEmail: vi.fn().mockResolvedValue("sent"),
}));

import * as schema from "@/db/schema";
import { product, productVariant } from "@/db/schema/catalogue";
import { deliveryRun, deliveryZone, deliveryZonePlz } from "@/db/schema/delivery";
import { order, orderLine } from "@/db/schema/order";
import { payment, stripeEvent } from "@/db/schema/payment";
import { taxRate as taxRateTable } from "@/db/schema/settings";
import { processStripeEvent } from "@/lib/checkout/webhook";
import {
  sendOrderEmails,
  sendPaymentFailedEmail,
} from "@/lib/email/send";

const mockSendOrderEmails = vi.mocked(sendOrderEmails);
const mockSendPaymentFailedEmail = vi.mocked(sendPaymentFailedEmail);

const URL_STR =
  process.env.DATABASE_URL ??
  "postgres://magenta:magenta_dev@localhost:5433/magenta_blumen";

const TEST_TAG = "__webhook_test__";
const TEST_PLZ = "9994";
const TEST_ORT = "Testort Webhook";
const TEST_ZONE_NAME = TEST_TAG + " zone";
const TEST_PRODUCT_SLUG = TEST_TAG + "-product";
const TEST_WINDOW_START = "04:50:00";
const TEST_INTENT_ID = "pi_test_webhook_placeholder";

const adminClient = postgres(URL_STR, { max: 2 });
const admin = drizzle(adminClient, { schema });

let productId: number;
let zoneId: number;
let runId: number;
let orderId: number;
let paymentId: number;
// variantId inserted so cleanup finds it; not otherwise referenced by
// tests, hence the void assignment inside beforeAll.

async function cleanupByLookup(): Promise<void> {
  // Wipe any stripe_event rows we may have inserted for this test.
  // Match by our fixed event-id prefix so we can't nuke real events.
  const staleEvents = await admin
    .select({ id: stripeEvent.id, sid: stripeEvent.stripeEventId })
    .from(stripeEvent);
  for (const e of staleEvents) {
    if (e.sid.startsWith("evt_test_webhook_")) {
      await admin.delete(stripeEvent).where(eq(stripeEvent.id, e.id));
    }
  }

  const staleRuns = await admin
    .select({ id: deliveryRun.id })
    .from(deliveryRun)
    .where(eq(deliveryRun.windowStart, TEST_WINDOW_START));
  for (const r of staleRuns) {
    const orders = await admin
      .select({ id: order.id })
      .from(order)
      .where(eq(order.deliveryRunId, r.id));
    for (const o of orders) {
      await admin.delete(orderLine).where(eq(orderLine.orderId, o.id));
      await admin.delete(payment).where(eq(payment.orderId, o.id));
      await admin.delete(order).where(eq(order.id, o.id));
    }
    await admin.delete(deliveryRun).where(eq(deliveryRun.id, r.id));
  }
  await admin.delete(deliveryZonePlz).where(eq(deliveryZonePlz.plz, TEST_PLZ));
  await admin.delete(deliveryZone).where(eq(deliveryZone.nameDe, TEST_ZONE_NAME));
  const staleProducts = await admin
    .select({ id: product.id })
    .from(product)
    .where(eq(product.slug, TEST_PRODUCT_SLUG));
  for (const p of staleProducts) {
    await admin
      .delete(productVariant)
      .where(eq(productVariant.productId, p.id));
    await admin.delete(product).where(eq(product.id, p.id));
  }
}

beforeAll(async () => {
  await cleanupByLookup();

  const [rate] = await admin
    .select({ id: taxRateTable.id })
    .from(taxRateTable)
    .where(eq(taxRateTable.code, "reduced"))
    .limit(1);

  const [p] = await admin
    .insert(product)
    .values({
      slug: TEST_PRODUCT_SLUG,
      nameDe: TEST_TAG + " product",
      pricingMode: "variant",
      taxRateId: rate?.id ?? null,
      isAvailable: true,
      isOnlineOrderable: true,
    })
    .returning({ id: product.id });
  productId = p.id;

  await admin
    .insert(productVariant)
    .values({
      productId,
      sizeLabelDe: "Test",
      priceGross: "50.00",
      isAvailable: true,
    });

  const [z] = await admin
    .insert(deliveryZone)
    .values({
      nameDe: TEST_ZONE_NAME,
      method: "own_van",
      feeGross: "10.00",
      minOrderGross: "40.00",
      freeOverGross: "120.00",
    })
    .returning({ id: deliveryZone.id });
  zoneId = z.id;

  await admin.insert(deliveryZonePlz).values({
    plz: TEST_PLZ,
    ortschaft: TEST_ORT,
    zoneId,
  });

  const runDate = new Date();
  runDate.setDate(runDate.getDate() + 1);
  const iso = runDate.toISOString().slice(0, 10);
  const [r] = await admin
    .insert(deliveryRun)
    .values({
      runDate: iso,
      windowStart: TEST_WINDOW_START,
      windowEnd: "05:50:00",
      capacity: 5,
      isClosed: false,
    })
    .returning({ id: deliveryRun.id });
  runId = r.id;

  // Insert an order + payment directly, skipping reserveOrder (which
  // would create a real Stripe PaymentIntent). Test uses a fake intent
  // id so the webhook can find the payment by
  // provider_payment_intent_id.
  const [o] = await admin
    .insert(order)
    .values({
      orderNumber: "MB-99999999-WHTEST01",
      status: "new",
      buyerName: "Test Webhook",
      buyerEmail: "webhook@example.invalid",
      buyerPhone: "+41 79 000 00 00",
      recipientName: "Test Recipient",
      deliveryStreet: "Teststrasse 1",
      deliveryPlz: TEST_PLZ,
      deliveryCity: TEST_ORT,
      deliveryZoneName: TEST_ZONE_NAME,
      deliveryContext: "residential",
      fulfilment: "run",
      deliveryRunId: runId,
      deliveryDate: iso,
      sortTime: TEST_WINDOW_START,
      subtotalGross: "50.00",
      deliveryFeeGross: "10.00",
      totalGross: "60.00",
      amountDueGross: "60.00",
    })
    .returning({ id: order.id });
  orderId = o.id;

  const [pay] = await admin
    .insert(payment)
    .values({
      orderId,
      method: "card",
      providerPaymentIntentId: TEST_INTENT_ID,
      amountGross: "60.00",
      status: "pending",
    })
    .returning({ id: payment.id });
  paymentId = pay.id;
});

afterAll(async () => {
  await cleanupByLookup();
  await adminClient.end();
});

/**
 * Build a minimal Stripe.Event-shaped object for payment_intent.*
 * events. Only fields the handler reads need to be real.
 */
function fakeEvent(
  eventId: string,
  type:
    | "payment_intent.succeeded"
    | "payment_intent.payment_failed"
    | "payment_intent.canceled"
    | "customer.updated",
  intentId: string,
): Stripe.Event {
  return {
    id: eventId,
    object: "event",
    api_version: "2026-08-26.dahlia",
    created: Math.floor(Date.now() / 1000),
    type,
    livemode: false,
    pending_webhooks: 0,
    request: { id: null, idempotency_key: null },
    data: {
      object: {
        id: intentId,
        object: "payment_intent",
        amount: 6000,
        currency: "chf",
        status:
          type === "payment_intent.succeeded"
            ? "succeeded"
            : type === "payment_intent.canceled"
              ? "canceled"
              : "requires_payment_method",
        // The rest of PaymentIntent's fields the handler doesn't read.
      } as unknown as Stripe.PaymentIntent,
    },
  } as Stripe.Event;
}

async function readPayment(): Promise<{ status: string; paidAt: Date | null }> {
  const [row] = await admin
    .select({ status: payment.status, paidAt: payment.paidAt })
    .from(payment)
    .where(eq(payment.id, paymentId))
    .limit(1);
  return { status: row.status, paidAt: row.paidAt };
}

async function countEvents(prefix: string): Promise<number> {
  const rows = await admin
    .select({ sid: stripeEvent.stripeEventId })
    .from(stripeEvent);
  return rows.filter((r) => r.sid.startsWith(prefix)).length;
}

/**
 * Create a fresh pending order + payment tied to a given fake intent
 * id. The email-gate tests each need an independent payment so the
 * shared `paymentId` fixture at the top of the file isn't disturbed
 * and the state machine's "first transition only" guarantees can be
 * verified in isolation.
 */
async function makeFreshPendingPayment(
  intentId: string,
  orderNumber: string,
  method: "card" | "twint" = "card",
): Promise<{ orderId: number; paymentId: number }> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const [o] = await admin
    .insert(order)
    .values({
      orderNumber,
      status: "new",
      buyerName: "Email Gate Test",
      buyerEmail: "emailgate@example.invalid",
      buyerPhone: "+41 79 000 00 00",
      recipientName: "Email Gate Recipient",
      deliveryStreet: "Teststrasse 9",
      deliveryPlz: TEST_PLZ,
      deliveryCity: TEST_ORT,
      deliveryZoneName: TEST_ZONE_NAME,
      deliveryContext: "residential",
      fulfilment: "run",
      deliveryRunId: runId,
      deliveryDate: todayIso,
      sortTime: TEST_WINDOW_START,
      subtotalGross: "50.00",
      deliveryFeeGross: "10.00",
      totalGross: "60.00",
      amountDueGross: "60.00",
    })
    .returning({ id: order.id });

  const [p] = await admin
    .insert(payment)
    .values({
      orderId: o.id,
      method,
      providerPaymentIntentId: intentId,
      amountGross: "60.00",
      status: "pending",
    })
    .returning({ id: payment.id });

  return { orderId: o.id, paymentId: p.id };
}

describe("webhook handler state machine", () => {
  it("processes a payment_intent.succeeded exactly once, even fired thrice", async () => {
    // Reset payment status for this test (fixtures are shared across
    // suite; tests run sequentially per file with fileParallelism off).
    await admin
      .update(payment)
      .set({ status: "pending", paidAt: null })
      .where(eq(payment.id, paymentId));

    const eventId = "evt_test_webhook_replay_001";
    const ev = fakeEvent(eventId, "payment_intent.succeeded", TEST_INTENT_ID);

    const r1 = await processStripeEvent(ev);
    const r2 = await processStripeEvent(ev);
    const r3 = await processStripeEvent(ev);

    expect(r1.kind).toBe("processed");
    if (r1.kind === "processed") {
      expect(r1.action).toMatch(/flipped/);
    }
    // Second + third are duplicates - the UNIQUE (stripe_event_id)
    // constraint caught them.
    expect(r2.kind).toBe("duplicate");
    expect(r3.kind).toBe("duplicate");

    // Exactly one row in stripe_event for this id.
    expect(await countEvents("evt_test_webhook_replay_001")).toBe(1);

    // Payment reached succeeded exactly once and paid_at is set.
    const p = await readPayment();
    expect(p.status).toBe("succeeded");
    expect(p.paidAt).not.toBeNull();
  });

  it("out-of-order: fails after succeeded is ignored, payment stays succeeded", async () => {
    // Preconditions from previous test: payment already succeeded.
    // Fire a failed event with a fresh id (new event id = new row).
    const failEvent = fakeEvent(
      "evt_test_webhook_outoforder_002",
      "payment_intent.payment_failed",
      TEST_INTENT_ID,
    );
    const result = await processStripeEvent(failEvent);

    // The processing itself is fine - it's just a no-op state
    // transition. Handler returns processed/'ignored fail after success'.
    expect(result.kind).toBe("processed");
    if (result.kind === "processed") {
      expect(result.action).toMatch(/ignored fail after success/);
    }

    const p = await readPayment();
    expect(p.status).toBe("succeeded");
    expect(p.paidAt).not.toBeNull();
  });

  it("unknown intent: returns unknown_intent, does not throw", async () => {
    const strangerEvent = fakeEvent(
      "evt_test_webhook_stranger_003",
      "payment_intent.succeeded",
      "pi_test_intent_we_do_not_know",
    );
    const result = await processStripeEvent(strangerEvent);

    expect(result.kind).toBe("unknown_intent");

    // The event row still exists (idempotency) and is marked processed
    // with the reason so a tail can see what happened.
    const [row] = await admin
      .select({
        processedAt: stripeEvent.processedAt,
        error: stripeEvent.error,
      })
      .from(stripeEvent)
      .where(eq(stripeEvent.stripeEventId, "evt_test_webhook_stranger_003"))
      .limit(1);
    expect(row.processedAt).not.toBeNull();
    expect(row.error).toMatch(/no payment row matches intent/);
  });

  it("payment_intent.canceled on a pending payment flips to failed", async () => {
    // Fresh payment row via a second order - previous test left the
    // shared payment at succeeded and we don't want to undo it.
    const [ord2] = await admin
      .insert(order)
      .values({
        orderNumber: "MB-99999999-WHTEST02",
        status: "new",
        buyerName: "Test Webhook 2",
        buyerEmail: "webhook2@example.invalid",
        buyerPhone: "+41 79 000 00 00",
        recipientName: "Test Recipient",
        deliveryStreet: "Teststrasse 2",
        deliveryPlz: TEST_PLZ,
        deliveryCity: TEST_ORT,
        deliveryZoneName: TEST_ZONE_NAME,
        deliveryContext: "residential",
        fulfilment: "run",
        deliveryRunId: runId,
        deliveryDate: new Date().toISOString().slice(0, 10),
        sortTime: TEST_WINDOW_START,
        subtotalGross: "50.00",
        deliveryFeeGross: "10.00",
        totalGross: "60.00",
        amountDueGross: "60.00",
      })
      .returning({ id: order.id });

    const secondIntentId = "pi_test_second_intent";
    const [pay2] = await admin
      .insert(payment)
      .values({
        orderId: ord2.id,
        method: "twint",
        providerPaymentIntentId: secondIntentId,
        amountGross: "60.00",
        status: "pending",
      })
      .returning({ id: payment.id });

    const cancelEvent = fakeEvent(
      "evt_test_webhook_cancel_004",
      "payment_intent.canceled",
      secondIntentId,
    );
    const result = await processStripeEvent(cancelEvent);
    expect(result.kind).toBe("processed");

    const [row] = await admin
      .select({ status: payment.status })
      .from(payment)
      .where(eq(payment.id, pay2.id))
      .limit(1);
    expect(row.status).toBe("failed");
  });

  it("ignored event type is recorded in audit trail and no-ops on payment", async () => {
    const ev = fakeEvent(
      "evt_test_webhook_ignored_005",
      "customer.updated",
      TEST_INTENT_ID,
    );
    const result = await processStripeEvent(ev);
    expect(result.kind).toBe("ignored");

    const [row] = await admin
      .select({ processedAt: stripeEvent.processedAt })
      .from(stripeEvent)
      .where(eq(stripeEvent.stripeEventId, "evt_test_webhook_ignored_005"))
      .limit(1);
    expect(row.processedAt).not.toBeNull();

    // The original test payment is still at succeeded from the first
    // test - the ignored customer.updated shouldn't have touched it.
    const p = await readPayment();
    expect(p.status).toBe("succeeded");
  });

  it("reaper race: cancelled order + late succeeded webhook + capacity free -> order restored", async () => {
    // Set up: cancelled order with a pending payment on a run that
    // has plenty of capacity (test runId has capacity=5). Payment
    // succeeds late (post-reaper). We expect the handler to flip
    // payment to succeeded AND flip order back to 'new'.
    const [ord3] = await admin
      .insert(order)
      .values({
        orderNumber: "MB-99999999-WHTEST03",
        status: "cancelled",
        buyerName: "Test Reaper Race A",
        buyerEmail: "race-a@example.invalid",
        buyerPhone: "+41 79 000 00 00",
        recipientName: "Test Recipient",
        deliveryStreet: "Teststrasse 3",
        deliveryPlz: TEST_PLZ,
        deliveryCity: TEST_ORT,
        deliveryZoneName: TEST_ZONE_NAME,
        deliveryContext: "residential",
        fulfilment: "run",
        deliveryRunId: runId,
        deliveryDate: new Date().toISOString().slice(0, 10),
        sortTime: TEST_WINDOW_START,
        subtotalGross: "50.00",
        deliveryFeeGross: "10.00",
        totalGross: "60.00",
        amountDueGross: "60.00",
      })
      .returning({ id: order.id });

    const raceIntentId = "pi_test_reaper_race_restore";
    await admin.insert(payment).values({
      orderId: ord3.id,
      method: "card",
      providerPaymentIntentId: raceIntentId,
      amountGross: "60.00",
      status: "pending",
    });

    const ev = fakeEvent(
      "evt_test_webhook_race_restore_006",
      "payment_intent.succeeded",
      raceIntentId,
    );
    const result = await processStripeEvent(ev);

    expect(result.kind).toBe("flagged");
    if (result.kind === "flagged") {
      expect(result.reason).toMatch(/restored/);
    }

    // Order should be back to 'new'.
    const [restored] = await admin
      .select({ status: order.status })
      .from(order)
      .where(eq(order.id, ord3.id))
      .limit(1);
    expect(restored.status).toBe("new");

    // Audit row should carry the RESTORED message.
    const [auditRow] = await admin
      .select({ error: stripeEvent.error })
      .from(stripeEvent)
      .where(eq(stripeEvent.stripeEventId, "evt_test_webhook_race_restore_006"))
      .limit(1);
    expect(auditRow.error).toMatch(/RESTORED/);
  });

  it("reaper race: cancelled order + late succeeded + run full -> order stays cancelled, MANUAL REFUND flag", async () => {
    // Fill the test run to capacity (5) so a restore attempt fails.
    // The run already has one order from the previous test ('new'),
    // so insert four more to reach 5.
    const todayIso = new Date().toISOString().slice(0, 10);
    for (let i = 0; i < 4; i += 1) {
      await admin.insert(order).values({
        orderNumber: `MB-99999999-FILLER${i.toString().padStart(2, "0")}`,
        status: "new",
        buyerName: `Filler ${i}`,
        buyerEmail: `filler${i}@example.invalid`,
        buyerPhone: "+41 79 000 00 00",
        recipientName: "Filler",
        deliveryStreet: `Teststrasse ${i}`,
        deliveryPlz: TEST_PLZ,
        deliveryCity: TEST_ORT,
        deliveryZoneName: TEST_ZONE_NAME,
        deliveryContext: "residential",
        fulfilment: "run",
        deliveryRunId: runId,
        deliveryDate: todayIso,
        sortTime: TEST_WINDOW_START,
        subtotalGross: "50.00",
        deliveryFeeGross: "10.00",
        totalGross: "60.00",
        amountDueGross: "60.00",
      });
    }

    // Our target order: cancelled, with a payment that's about to
    // succeed on a run that's now full.
    const [ord4] = await admin
      .insert(order)
      .values({
        orderNumber: "MB-99999999-WHTEST04",
        status: "cancelled",
        buyerName: "Test Reaper Race B",
        buyerEmail: "race-b@example.invalid",
        buyerPhone: "+41 79 000 00 00",
        recipientName: "Test Recipient",
        deliveryStreet: "Teststrasse 4",
        deliveryPlz: TEST_PLZ,
        deliveryCity: TEST_ORT,
        deliveryZoneName: TEST_ZONE_NAME,
        deliveryContext: "residential",
        fulfilment: "run",
        deliveryRunId: runId,
        deliveryDate: todayIso,
        sortTime: TEST_WINDOW_START,
        subtotalGross: "50.00",
        deliveryFeeGross: "10.00",
        totalGross: "60.00",
        amountDueGross: "60.00",
      })
      .returning({ id: order.id });

    const refundIntentId = "pi_test_reaper_race_refund";
    const [pay4] = await admin
      .insert(payment)
      .values({
        orderId: ord4.id,
        method: "card",
        providerPaymentIntentId: refundIntentId,
        amountGross: "60.00",
        status: "pending",
      })
      .returning({ id: payment.id });

    const ev = fakeEvent(
      "evt_test_webhook_race_refund_007",
      "payment_intent.succeeded",
      refundIntentId,
    );
    const result = await processStripeEvent(ev);

    expect(result.kind).toBe("flagged");
    if (result.kind === "flagged") {
      expect(result.reason).toMatch(/manual refund needed/i);
    }

    // Payment flipped to succeeded (money is on Stripe).
    const [p4] = await admin
      .select({ status: payment.status, paidAt: payment.paidAt })
      .from(payment)
      .where(eq(payment.id, pay4.id))
      .limit(1);
    expect(p4.status).toBe("succeeded");
    expect(p4.paidAt).not.toBeNull();

    // Order stays cancelled.
    const [o4] = await admin
      .select({ status: order.status })
      .from(order)
      .where(eq(order.id, ord4.id))
      .limit(1);
    expect(o4.status).toBe("cancelled");

    // Audit row carries the loud MANUAL REFUND message.
    const [auditRow] = await admin
      .select({ error: stripeEvent.error })
      .from(stripeEvent)
      .where(eq(stripeEvent.stripeEventId, "evt_test_webhook_race_refund_007"))
      .limit(1);
    expect(auditRow.error).toMatch(/MANUAL REFUND REQUIRED/);
  });
});

/**
 * Email-gate coverage. These tests exist because the launch-review
 * reviewer caught a latent bug: the old prose-string gate
 * `action.startsWith("flipped")` excluded the "upgraded failed ->
 * succeeded" branch, so a declined-then-retried card produced a paid
 * order with no confirmation email. The fix was a typed discriminated
 * union; these tests pin the outcomes the typed union is supposed to
 * guarantee so the gate can never silently stop firing again.
 *
 * Every assertion is on the mock call-count, not on payment status —
 * passing the state-machine check is not the same as actually
 * notifying the customer.
 */
describe("email gate on processStripeEvent", () => {
  beforeEach(() => {
    mockSendOrderEmails.mockClear();
    mockSendPaymentFailedEmail.mockClear();
  });

  it("declined-then-retried card: failed then succeeded fires buyer confirmation exactly once", async () => {
    // This is the exact flow that silently dropped the email before
    // the typed-union fix. The second event upgrades the payment
    // from `failed` → `succeeded`, which must trigger the buyer
    // confirmation — even though the string-matcher wouldn't match.
    const intentId = "pi_test_email_gate_retry";
    const { orderId: oid, paymentId: pid } = await makeFreshPendingPayment(
      intentId,
      "MB-99999999-EMAIL01",
    );

    const failEvent = fakeEvent(
      "evt_test_webhook_email_gate_01a",
      "payment_intent.payment_failed",
      intentId,
    );
    const r1 = await processStripeEvent(failEvent);
    expect(r1.kind).toBe("processed");
    if (r1.kind === "processed") {
      expect(r1.action).toMatch(/flipped pending -> failed/);
    }
    // First event: payment-failed email fires exactly once.
    expect(mockSendPaymentFailedEmail).toHaveBeenCalledTimes(1);
    expect(mockSendPaymentFailedEmail).toHaveBeenCalledWith(
      oid,
      expect.anything(),
    );
    expect(mockSendOrderEmails).toHaveBeenCalledTimes(0);

    const successEvent = fakeEvent(
      "evt_test_webhook_email_gate_01b",
      "payment_intent.succeeded",
      intentId,
    );
    const r2 = await processStripeEvent(successEvent);
    expect(r2.kind).toBe("processed");
    if (r2.kind === "processed") {
      // "upgraded failed -> succeeded (out of order)" — the branch the
      // old startsWith("flipped") check silently excluded.
      expect(r2.action).toMatch(/upgraded.*succeeded/);
    }

    // Buyer confirmation fires once, from the retry success — the
    // load-bearing assertion for the whole fix.
    expect(mockSendOrderEmails).toHaveBeenCalledTimes(1);
    expect(mockSendOrderEmails).toHaveBeenCalledWith(oid, expect.anything());
    // Payment-failed email did not fire a second time on the success.
    expect(mockSendPaymentFailedEmail).toHaveBeenCalledTimes(1);

    const [p] = await admin
      .select({ status: payment.status })
      .from(payment)
      .where(eq(payment.id, pid))
      .limit(1);
    expect(p.status).toBe("succeeded");
  });

  it("succeeded then payment_failed: no second email of any kind", async () => {
    // Late failed webhook after a successful payment must NOT send a
    // payment-failed email to a customer whose money has already been
    // taken. The state machine marks the second event `ignored`; the
    // email gate must agree.
    const intentId = "pi_test_email_gate_outoforder";
    const { orderId: oid, paymentId: pid } = await makeFreshPendingPayment(
      intentId,
      "MB-99999999-EMAIL02",
    );

    const successEvent = fakeEvent(
      "evt_test_webhook_email_gate_02a",
      "payment_intent.succeeded",
      intentId,
    );
    const r1 = await processStripeEvent(successEvent);
    expect(r1.kind).toBe("processed");
    if (r1.kind === "processed") {
      expect(r1.action).toMatch(/flipped pending -> succeeded/);
    }
    expect(mockSendOrderEmails).toHaveBeenCalledTimes(1);
    expect(mockSendOrderEmails).toHaveBeenCalledWith(oid, expect.anything());
    expect(mockSendPaymentFailedEmail).toHaveBeenCalledTimes(0);

    const lateFailEvent = fakeEvent(
      "evt_test_webhook_email_gate_02b",
      "payment_intent.payment_failed",
      intentId,
    );
    const r2 = await processStripeEvent(lateFailEvent);
    expect(r2.kind).toBe("processed");
    if (r2.kind === "processed") {
      expect(r2.action).toMatch(/ignored fail after success/);
    }

    // Neither function fired a second time.
    expect(mockSendOrderEmails).toHaveBeenCalledTimes(1);
    expect(mockSendPaymentFailedEmail).toHaveBeenCalledTimes(0);

    const [p] = await admin
      .select({ status: payment.status })
      .from(payment)
      .where(eq(payment.id, pid))
      .limit(1);
    expect(p.status).toBe("succeeded");
  });

  it("succeeded fired twice (duplicate delivery): exactly one buyer email", async () => {
    // Stripe retries on 5xx; our handler's idempotency is the UNIQUE
    // constraint on stripe_event.stripe_event_id. A duplicate delivery
    // of the same event must not re-fire the buyer confirmation.
    const intentId = "pi_test_email_gate_dup";
    const { orderId: oid, paymentId: pid } = await makeFreshPendingPayment(
      intentId,
      "MB-99999999-EMAIL03",
    );

    const ev = fakeEvent(
      "evt_test_webhook_email_gate_03",
      "payment_intent.succeeded",
      intentId,
    );

    const r1 = await processStripeEvent(ev);
    expect(r1.kind).toBe("processed");
    expect(mockSendOrderEmails).toHaveBeenCalledTimes(1);
    expect(mockSendOrderEmails).toHaveBeenCalledWith(oid, expect.anything());

    const r2 = await processStripeEvent(ev);
    expect(r2.kind).toBe("duplicate");
    // The duplicate branch short-circuits before the email gate.
    expect(mockSendOrderEmails).toHaveBeenCalledTimes(1);
    expect(mockSendPaymentFailedEmail).toHaveBeenCalledTimes(0);

    const [p] = await admin
      .select({ status: payment.status })
      .from(payment)
      .where(eq(payment.id, pid))
      .limit(1);
    expect(p.status).toBe("succeeded");
  });
});
