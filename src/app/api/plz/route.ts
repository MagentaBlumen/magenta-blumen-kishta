import { NextResponse } from "next/server";
import { readCheckoutCookie } from "@/lib/checkout/cookie";
import { lookupPlz, resolveZoneByPlzOrtschaft } from "@/lib/checkout/zones";

// Lightweight dynamic island: /api/cart/count's sibling. Returns the
// customer's current delivery-check state so <DeliveryCheck /> can
// hydrate on mount without the parent page becoming dynamic. The
// cached shell of / and /produkt/[slug] stays cached; zone data
// lives here.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PlzStateResponse =
  | { kind: "empty" }
  | {
      kind: "single";
      plz: string;
      ortschaft: string;
      zoneNameDe: string;
      feeGross: string;
      minOrderGross: string;
    }
  | {
      kind: "picker";
      plz: string;
      options: Array<{
        ortschaft: string;
        zoneNameDe: string;
        feeGross: string;
        minOrderGross: string;
      }>;
    };

export async function GET(): Promise<Response> {
  const cookie = await readCheckoutCookie();

  // No PLZ in the cookie → show the empty input.
  if (!cookie.plz) {
    return NextResponse.json<PlzStateResponse>({ kind: "empty" });
  }

  // PLZ + Ortschaft + zone id all present → the customer resolved a
  // specific single-zone match earlier. Re-read the zone so the fee
  // and min-order displayed here are live (an admin edit should be
  // visible immediately).
  if (cookie.ort && cookie.zid) {
    const zone = await resolveZoneByPlzOrtschaft(cookie.plz, cookie.ort);
    if (zone) {
      return NextResponse.json<PlzStateResponse>({
        kind: "single",
        plz: zone.plz,
        ortschaft: zone.ortschaft,
        zoneNameDe: zone.zoneNameDe,
        feeGross: zone.feeGross,
        minOrderGross: zone.minOrderGross,
      });
    }
    // Zone row disappeared (admin deactivated it). Fall through to
    // the lookup below so the customer sees a fresh picker or an
    // empty state rather than a stale "we deliver" hint.
  }

  // PLZ set but no committed Ortschaft → re-run the lookup so the
  // UI can render a picker summary (or "empty" if the zone was
  // deactivated since the cookie was written).
  const result = await lookupPlz(cookie.plz);
  if (result.kind === "none") {
    return NextResponse.json<PlzStateResponse>({ kind: "empty" });
  }
  if (result.kind === "single") {
    return NextResponse.json<PlzStateResponse>({
      kind: "single",
      plz: result.zone.plz,
      ortschaft: result.zone.ortschaft,
      zoneNameDe: result.zone.zoneNameDe,
      feeGross: result.zone.feeGross,
      minOrderGross: result.zone.minOrderGross,
    });
  }
  return NextResponse.json<PlzStateResponse>({
    kind: "picker",
    plz: cookie.plz,
    options: result.options.map((o) => ({
      ortschaft: o.ortschaft,
      zoneNameDe: o.zoneNameDe,
      feeGross: o.feeGross,
      minOrderGross: o.minOrderGross,
    })),
  });
}
