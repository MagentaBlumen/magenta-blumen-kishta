"use client";

import { useRef, useState, useTransition } from "react";
import {
  clearCategoryHomeImage,
  setCategoryHomeSortOrder,
  uploadCategoryHomeImage,
} from "../actions";

type Props = {
  categoryId: number;
  slug: string;
  nameDe: string;
  kind: "range" | "occasion";
  homeImageUrl: string | null;
  homeSortOrder: number;
};

/**
 * One row per category on the admin Kategorien screen.
 *
 * - File input calls `uploadCategoryHomeImage` immediately on select
 *   (same persist-on-select pattern the Produkte images editor uses).
 * - Sort-order input persists on blur, debounced through a transition.
 * - "Entfernen" clears `home_image_url` and deletes the R2 object.
 */
export function CategoryHomeRow({
  categoryId,
  slug,
  nameDe,
  kind,
  homeImageUrl,
  homeSortOrder,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sortValue, setSortValue] = useState<string>(String(homeSortOrder));
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    const file = files[0];
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.append("file", file);
        await uploadCategoryHomeImage(categoryId, fd);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Upload fehlgeschlagen");
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    });
  };

  const handleClear = () => {
    setError(null);
    startTransition(async () => {
      try {
        await clearCategoryHomeImage(categoryId);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Entfernen fehlgeschlagen");
      }
    });
  };

  const commitSortOrder = () => {
    const n = Number(sortValue);
    if (!Number.isInteger(n) || n === homeSortOrder) return;
    setError(null);
    startTransition(async () => {
      try {
        await setCategoryHomeSortOrder(categoryId, n);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Speichern fehlgeschlagen");
        setSortValue(String(homeSortOrder));
      }
    });
  };

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "72px 1fr auto auto",
        gap: "1rem",
        alignItems: "center",
        padding: "0.75rem",
        border: "1px solid var(--adm-mist, #E7E0D4)",
        borderRadius: "0.5rem",
        background: homeImageUrl ? "var(--adm-card, #FFFFFF)" : "transparent",
      }}
    >
      {/* Thumbnail */}
      <div
        style={{
          width: 72,
          height: 72,
          borderRadius: "0.375rem",
          background: homeImageUrl ? "#FAF6EF" : "#F2EDE4",
          overflow: "hidden",
          display: "grid",
          placeItems: "center",
          color: "var(--adm-sage, #7B7563)",
          fontSize: "0.7rem",
        }}
      >
        {homeImageUrl ? (
          // Admin only — plain img is fine; bytes are already optimised.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={homeImageUrl}
            alt=""
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          <span>kein Bild</span>
        )}
      </div>

      {/* Name + slug + kind */}
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600 }}>{nameDe}</div>
        <div
          style={{
            fontSize: "0.75rem",
            color: "var(--adm-sage, #7B7563)",
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
          }}
        >
          {slug} · {kind === "range" ? "Sortiment" : "Anlass"}
        </div>
        {error && (
          <div
            style={{
              fontSize: "0.75rem",
              color: "var(--adm-danger, #B23A48)",
              marginTop: "0.25rem",
            }}
          >
            {error}
          </div>
        )}
      </div>

      {/* Sort order */}
      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          fontSize: "0.75rem",
          color: "var(--adm-sage, #7B7563)",
        }}
      >
        Reihenfolge
        <input
          type="number"
          step={1}
          value={sortValue}
          onChange={(e) => setSortValue(e.target.value)}
          onBlur={commitSortOrder}
          disabled={pending}
          style={{
            width: 64,
            padding: "0.375rem 0.5rem",
            border: "1px solid var(--adm-mist, #E7E0D4)",
            borderRadius: "0.375rem",
            fontSize: "0.9rem",
          }}
        />
      </label>

      {/* Actions */}
      <div style={{ display: "flex", gap: "0.5rem" }}>
        <label
          className="btn"
          style={{
            cursor: pending ? "wait" : "pointer",
            opacity: pending ? 0.5 : 1,
          }}
        >
          {homeImageUrl ? "Ersetzen" : "Bild hochladen"}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            onChange={(e) => handleFile(e.target.files)}
            disabled={pending}
            style={{ display: "none" }}
          />
        </label>
        {homeImageUrl && (
          <button
            type="button"
            onClick={handleClear}
            disabled={pending}
            className="btn"
          >
            Entfernen
          </button>
        )}
      </div>
    </div>
  );
}
