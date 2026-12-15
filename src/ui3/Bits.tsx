import type { ModelConfig } from "../types";
import { modelAccess, priceLabel } from "./pricing";

/** Oznaczenie płatnego modelu. Darmowe i nieznane nie dostają znaczka, żeby nie zaśmiecać widoku. */
export function PaidBadge({ model }: { model: Pick<ModelConfig, "provider" | "isFree" | "inputPer1MUsd" | "outputPer1MUsd"> }) {
  if (modelAccess(model) !== "paid") return null;
  const price = priceLabel(model);
  return (
    <span className="k-badge k-badge-paid" title={price ? `Model płatny: ${price}` : "Model płatny"}>
      Płatny
    </span>
  );
}

export function FreeBadge({ model }: { model: Pick<ModelConfig, "provider" | "isFree" | "inputPer1MUsd" | "outputPer1MUsd"> }) {
  if (modelAccess(model) !== "free") return null;
  return <span className="k-badge k-badge-free">Darmowy</span>;
}

export function BrokenBadge({ reason }: { reason?: string }) {
  if (!reason) return null;
  return (
    <span className="k-badge k-badge-broken" title={reason}>
      Nie działa
    </span>
  );
}

export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 6.5c4 0 4 5 8 5s4-5 8-5" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M4 12.5c4 0 4 5 8 5s4-5 8-5" stroke="var(--accent)" strokeOpacity=".55" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}
