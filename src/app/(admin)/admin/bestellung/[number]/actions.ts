"use server";

import { and, asc, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db/client";
import { order } from "@/db/schema/order";
import { payment } from "@/db/schema/payment";
import {
  ALL_STATUSES,
  allowedNextStatuses,
  isValidTransition,
  type OrderStatus,
} from "@/lib/admin/order-status";
import { requireAdmin } from "@/lib/admin/require-admin";
import { sendBuyerStatusEmail } from "@/lib/email/send";
import type { StatusEmailKind } from "@/lib/email/templates";

/**
 * Server actions for /admin/bestellung/[number]. Each re-checks admin
 * auth itself (actions are public URL endpoints; the layout gate is
 * belt + braces, not a replacement for in-action checks per
 * CLAUDE.md's red zone).
 */

const VALID_MARKED_BY = new Set(["Shop", "Sandra", "Inhaberin", "Andere"]);

/**
 * Flip payment.status to 'succeeded' for a cash or invoice payment
 * that just received its money. Fills marked_paid_by with the human
 * identifier Sandra picked from the dropdown.
 *
 * Card / TWINT payments are deliberately refused here - those flip
 * via the Stripe webhook, not manually. If someone needs to force-
 * mark a card payment paid (because the webhook was lost), that's a
 * separate escape hatch for Session 8+.
 */
export async function markPaymentPaidAction(
  paymentId: number,
  markedPaidBy: string,
): Promise<void> {
  await requireAdmin();
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    throw new Error("Ungültige Zahlungs-ID");
  }
  const by = String(markedPaidBy ?? "").trim();
  if (!VALID_MARKED_BY.has(by)) {
    throw new Error("Ungültiger Wert für 'Markiert von'");
  }

  const [row] = await db
    .select({
      id: payment.id,
      orderId: payment.orderId,
      method: payment.method,
      status: payment.status,
    })
    .from(payment)
    .where(eq(payment.id, paymentId))
    .limit(1);
  if (!row) throw new Error("Zahlung existiert nicht");
  if (row.method !== "cash" && row.method !== "invoice") {
    throw new Error(
      "Nur Bar- und Rechnungszahlungen können hier manuell markiert werden. Karte/TWINT läuft über Stripe.",
    );
  }
  if (row.status === "succeeded") {
    // Idempotent - clicking twice just no-ops.
    return;
  }

  await db
    .update(payment)
    .set({
      status: "succeeded",
      paidAt: new Date(),
      markedPaidBy: by,
    })
    .where(eq(payment.id, paymentId));

  // Figure out the order number for a precise revalidate path.
  const [ord] = await db
    .select({ orderNumber: order.orderNumber })
    .from(order)
    .where(eq(order.id, row.orderId))
    .limit(1);

  revalidatePath("/admin");
  if (ord) {
    revalidatePath(`/admin/bestellung/${ord.orderNumber}`);
  }
}

/**
 * Save internal notes - shop-only text that never appears to the
 * customer. "Called about address", "second attempt Saturday", etc.
 * Updated-at bumps automatically via the column default.
 */
export async function updateInternalNotesAction(
  orderNumberRaw: string,
  notesRaw: string,
): Promise<void> {
  await requireAdmin();
  const orderNumber = String(orderNumberRaw ?? "").trim();
  if (!orderNumber) throw new Error("Ungültige Bestellnummer");

  const trimmed = String(notesRaw ?? "").trim();
  const notes = trimmed.length === 0 ? null : trimmed.slice(0, 2000);

  const result = await db
    .update(order)
    .set({ internalNotes: notes, updatedAt: new Date() })
    .where(eq(order.orderNumber, orderNumber));

  // `result` from drizzle-postgres returns a Response-like object with
  // `count` on it; we don't strictly need to check, but a missing
  // orderNumber is a 404 the UI should surface.
  void result;

  revalidatePath(`/admin/bestellung/${orderNumber}`);
}

/**
 * Transition order.status to a new value. Re-reads the CURRENT status
 * from the DB (not from form data) and validates against the state
 * machine in src/lib/admin/order-status.ts. A stale tab clicking
 * "Delivered" on an order someone else just cancelled must throw,
 * not silently reset it.
 *
 * We don't attempt to detect "no-op" transitions here (status == next)
 * - the UI already greys those buttons out, and the extra round trip
 * is harmless.
 */
export async function updateOrderStatusAction(
  orderNumberRaw: string,
  nextStatusRaw: string,
): Promise<void> {
  await requireAdmin();
  const orderNumber = String(orderNumberRaw ?? "").trim();
  if (!orderNumber) throw new Error("Ungültige Bestellnummer");

  if (!ALL_STATUSES.includes(nextStatusRaw as OrderStatus)) {
    throw new Error("Ungültiger Bestellstatus");
  }
  const nextStatus = nextStatusRaw as OrderStatus;

  const [row] = await db
    .select({
      id: order.id,
      status: order.status,
      buyerNotifiedOutForDeliveryAt: order.buyerNotifiedOutForDeliveryAt,
      buyerNotifiedDeliveredAt: order.buyerNotifiedDeliveredAt,
      buyerNotifiedFailedAt: order.buyerNotifiedFailedAt,
    })
    .from(order)
    .where(eq(order.orderNumber, orderNumber))
    .limit(1);
  if (!row) throw new Error("Bestellung nicht gefunden");

  if (!isValidTransition(row.status, nextStatus)) {
    throw new Error(
      `Übergang ${row.status} → ${nextStatus} ist nicht erlaubt.`,
    );
  }

  // Email idempotency: track per-kind "already notified" so bouncing
  // status (ready -> delivery_failed -> ready) doesn't resend. The
  // flag + status both get set in the same UPDATE so a crash between
  // them can't desync.
  const kind = statusEmailKindFor(nextStatus);
  const alreadyNotified =
    (kind === "unterwegs" && row.buyerNotifiedOutForDeliveryAt !== null) ||
    (kind === "zugestellt" && row.buyerNotifiedDeliveredAt !== null) ||
    (kind === "fehlgeschlagen" && row.buyerNotifiedFailedAt !== null);
  const shouldEmail = kind !== null && !alreadyNotified;

  const now = new Date();
  const updates: Partial<typeof order.$inferInsert> = {
    status: nextStatus,
    updatedAt: now,
  };
  if (shouldEmail) {
    if (kind === "unterwegs") updates.buyerNotifiedOutForDeliveryAt = now;
    else if (kind === "zugestellt") updates.buyerNotifiedDeliveredAt = now;
    else if (kind === "fehlgeschlagen") updates.buyerNotifiedFailedAt = now;
  }

  await db.update(order).set(updates).where(eq(order.id, row.id));

  // Fire-and-forget: the DB flip is already committed, and Resend's
  // P99 is multi-second with worst-case timeouts in the 30s range.
  // Blocking the admin's spinner on that is worse than a slow email -
  // we have Sentry + console.error for drops. The flag above was
  // committed in the same transaction so we won't re-attempt.
  if (shouldEmail) {
    sendBuyerStatusEmail(row.id, kind).catch((err) => {
      console.error(
        `[email] background status-email dispatch failed for order ${row.id}:`,
        err,
      );
    });
  }

  revalidatePath("/admin");
  revalidatePath(`/admin/bestellung/${orderNumber}`);
}

// Multi-step status advance for the Heute dropdown. Walks the pipeline
// from the order's CURRENT status toward the target 4-stage DB equiv:
//   neu       → stays at new/confirmed (no-op)
//   fertig    → ready
//   unterwegs → out_for_delivery
//   geliefert → delivered
//   storniert → cancelled
//
// Each hop is run through updateOrderStatusAction so the state machine
// and the email-idempotency logic apply per transition. Safety cap
// prevents runaway loops if transitions start cycling.
export type UiStage =
  | "neu"
  | "fertig"
  | "unterwegs"
  | "geliefert"
  | "storniert";

const PIPELINE: OrderStatus[] = [
  "new",
  "confirmed",
  "in_production",
  "ready",
  "out_for_delivery",
  "delivered",
];

function targetDbStatusFor(stage: UiStage): OrderStatus {
  switch (stage) {
    case "neu":
      return "new";
    case "fertig":
      return "ready";
    case "unterwegs":
      return "out_for_delivery";
    case "geliefert":
      return "delivered";
    case "storniert":
      return "cancelled";
  }
}

export async function setOrderStageAction(
  orderNumberRaw: string,
  stageRaw: string,
): Promise<void> {
  await requireAdmin();
  const orderNumber = String(orderNumberRaw ?? "").trim();
  if (!orderNumber) throw new Error("Ungültige Bestellnummer");

  const validStages: UiStage[] = [
    "neu",
    "fertig",
    "unterwegs",
    "geliefert",
    "storniert",
  ];
  if (!validStages.includes(stageRaw as UiStage)) {
    throw new Error("Ungültige Stufe");
  }
  const stage = stageRaw as UiStage;
  const target = targetDbStatusFor(stage);

  for (let step = 0; step < 10; step++) {
    const [row] = await db
      .select({ status: order.status })
      .from(order)
      .where(eq(order.orderNumber, orderNumber))
      .limit(1);
    if (!row) throw new Error("Bestellung nicht gefunden");
    if (row.status === target) return;

    const allowed = allowedNextStatuses(row.status);
    const next = pickNextTowardTarget(row.status, target, allowed);
    if (!next) {
      throw new Error(
        `Kein erlaubter Übergang von ${row.status} nach ${target}`,
      );
    }
    await updateOrderStatusAction(orderNumber, next);
  }
  throw new Error("Abgebrochen nach 10 Übergängen");
}

function pickNextTowardTarget(
  from: OrderStatus,
  target: OrderStatus,
  allowed: OrderStatus[],
): OrderStatus | null {
  if (target === "cancelled") {
    return allowed.includes("cancelled") ? "cancelled" : null;
  }
  const fromIdx = PIPELINE.indexOf(from);
  const toIdx = PIPELINE.indexOf(target);
  if (fromIdx < 0 || toIdx < 0 || toIdx <= fromIdx) return null;
  for (let i = fromIdx + 1; i <= toIdx; i++) {
    if (allowed.includes(PIPELINE[i])) return PIPELINE[i];
  }
  return null;
}

function statusEmailKindFor(status: OrderStatus): StatusEmailKind | null {
  switch (status) {
    case "out_for_delivery":
      return "unterwegs";
    case "delivered":
      return "zugestellt";
    case "delivery_failed":
      return "fehlgeschlagen";
    case "cancelled":
      // No `buyerNotifiedCancelledAt` column today, so the state
      // machine is the primary dedup: `cancelled` is terminal
      // (allowedNextStatuses([])), so a direct cancel can only flip
      // once. One exception that is NOT dedup'd: the reaper race in
      // `processStripeEvent` can restore a cancelled order
      // (new → cancelled → new) which could then be cancelled again
      // manually, firing a second "storniert" email. Rare in practice
      // (restore only triggers when capacity is free AND the buyer
      // chooses to cancel again); accept it until it bites, then add
      // the column.
      return "storniert";
    default:
      return null;
  }
}

/**
 * Swap an order up or down one stop within its delivery run.
 *
 * Only applies to run orders (fulfilment='run', delivery_run_id set).
 * Timed, pickup, post orders have no "route" to reorder - they're
 * one-offs or at-shop.
 *
 * Normalisation strategy: before swapping, sequence every order in
 * the run as 1..N based on existing route_stop_order (NULLS last) +
 * placed_at. This way the first click on a brand-new run assigns
 * sensible numbers, and subsequent clicks never leave gaps.
 *
 * Serialisability: at florist scale (one or two admins) the risk of
 * two concurrent reorders is near zero; we rely on wrapping the
 * read-normalise-swap in a single transaction. If two admins ever do
 * clash, the worst case is one swap gets lost - run order is manually
 * verifiable and easy to retry.
 */
export async function moveRouteStopAction(
  orderNumberRaw: string,
  directionRaw: string,
): Promise<void> {
  await requireAdmin();
  const orderNumber = String(orderNumberRaw ?? "").trim();
  if (!orderNumber) throw new Error("Ungültige Bestellnummer");

  const direction = directionRaw === "up" ? "up" : directionRaw === "down" ? "down" : null;
  if (!direction) throw new Error("Richtung muss 'up' oder 'down' sein");

  await db.transaction(async (tx) => {
    const [o] = await tx
      .select({
        id: order.id,
        deliveryRunId: order.deliveryRunId,
        fulfilment: order.fulfilment,
      })
      .from(order)
      .where(eq(order.orderNumber, orderNumber))
      .limit(1);
    if (!o) throw new Error("Bestellung nicht gefunden");
    if (o.fulfilment !== "run" || !o.deliveryRunId) {
      throw new Error("Nur Lauf-Bestellungen können umsortiert werden");
    }

    // FOR UPDATE on every non-cancelled order in the run. Two concurrent
    // admins (Sandra on laptop + the owner on a tablet) clicking reorder
    // at the same second would otherwise each independently renumber the
    // run and produce duplicate route_stop_order values. The lock
    // serialises them; the second admin blocks until the first commits.
    const runOrders = await tx
      .select({
        id: order.id,
        orderNumber: order.orderNumber,
        routeStopOrder: order.routeStopOrder,
      })
      .from(order)
      .where(
        and(
          eq(order.deliveryRunId, o.deliveryRunId),
          ne(order.status, "cancelled"),
        ),
      )
      .orderBy(
        // NULLS LAST isn't exposed cleanly in Drizzle for asc; the
        // tiebreaker on placed_at keeps NULL rows at the bottom in
        // deterministic order.
        asc(order.routeStopOrder),
        asc(order.placedAt),
      )
      .for("update");

    // Normalise to 1..N. One UPDATE per row with a changed value;
    // typically zero updates if the run was already sequenced.
    for (let i = 0; i < runOrders.length; i++) {
      const want = i + 1;
      if (runOrders[i].routeStopOrder !== want) {
        await tx
          .update(order)
          .set({ routeStopOrder: want })
          .where(eq(order.id, runOrders[i].id));
        runOrders[i].routeStopOrder = want;
      }
    }

    const idx = runOrders.findIndex((r) => r.id === o.id);
    if (idx === -1) return; // defensive, order dropped between queries

    const swapWith =
      direction === "up"
        ? idx - 1
        : direction === "down"
          ? idx + 1
          : -1;
    if (swapWith < 0 || swapWith >= runOrders.length) {
      // Already at edge - no-op, not an error.
      return;
    }

    const a = runOrders[idx];
    const b = runOrders[swapWith];
    await tx
      .update(order)
      .set({ routeStopOrder: b.routeStopOrder })
      .where(eq(order.id, a.id));
    await tx
      .update(order)
      .set({ routeStopOrder: a.routeStopOrder })
      .where(eq(order.id, b.id));
  });

  revalidatePath("/admin");
}

/**
 * Set order.printed_at = now() so the Heute screen's ⎙ indicator shows
 * the Bon has been printed. Called from the print page after the
 * browser dispatches window.print(). Not a hard lock - Sandra can
 * reprint by clicking the button again - but the indicator helps
 * her avoid remaking an order she already filled.
 *
 * Idempotent: a second call just resets printed_at to a later time.
 * No status change; printing is orthogonal to the state machine.
 */
export async function markOrderPrintedAction(
  orderNumberRaw: string,
): Promise<void> {
  await requireAdmin();
  const orderNumber = String(orderNumberRaw ?? "").trim();
  if (!orderNumber) throw new Error("Ungültige Bestellnummer");

  await db
    .update(order)
    .set({ printedAt: new Date() })
    .where(eq(order.orderNumber, orderNumber));

  revalidatePath("/admin");
  revalidatePath(`/admin/bestellung/${orderNumber}`);
}
