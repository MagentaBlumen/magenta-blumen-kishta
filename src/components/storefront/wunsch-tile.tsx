import Link from "next/link";

/**
 * "Nichts Passendes dabei? — Wunschstrauss anfragen" card. Shared by
 * the collection pages (kategorie/[slug]) at the end of the product
 * grid. Carries the tel: CTA forward from the deleted
 * category-browser so paginated / filtered catalogue pages still have
 * a visible "call us" affordance.
 */
export function WunschTile() {
  return (
    <div className="flex flex-col justify-between gap-6 p-7 rounded bg-rose text-ivory h-full min-h-[360px]">
      <div className="flex flex-col gap-3.5">
        <span className="text-[12px] font-semibold tracking-[0.12em] uppercase opacity-85">
          Nach Wunsch
        </span>
        <span className="font-display text-[1.8rem] leading-[1.15] font-light">
          Nichts Passendes <em className="italic">dabei?</em>
        </span>
        <span className="text-[15px] leading-[1.6] opacity-95">
          Sagen Sie uns Anlass, Farben und Budget — wir binden Ihren Strauss
          von Hand.
        </span>
      </div>
      <div className="flex flex-col gap-2.5">
        <Link
          href="tel:+41565565609"
          className="inline-flex items-center justify-center h-12 rounded bg-ivory text-bark font-semibold text-[15px] hover:text-rose transition-colors"
        >
          Wunschstrauss anfragen
        </Link>
        <a
          href="tel:+41565565609"
          className="text-center text-[14px] text-ivory/95 underline hover:opacity-80"
        >
          oder anrufen: 056 556 56 09
        </a>
      </div>
    </div>
  );
}
