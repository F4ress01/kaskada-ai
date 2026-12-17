export type SheetName = "memory" | "usage";

/** Proste zdarzenia między polem wiadomości a resztą interfejsu (arkusze, lista modeli). */
export function openSheet(name: SheetName): void {
  window.dispatchEvent(new CustomEvent("kaskada:sheet", { detail: name }));
}

export function openModelPicker(): void {
  window.dispatchEvent(new Event("kaskada:picker"));
}
