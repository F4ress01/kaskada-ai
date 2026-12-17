export type SheetName = "memory" | "usage";

/** Proste zdarzenia między polem wiadomości a resztą interfejsu (arkusze, lista modeli). */
export function openSheet(name: SheetName): void {
  window.dispatchEvent(new CustomEvent("kaskada:sheet", { detail: name }));
}

export function openModelPicker(): void {
  window.dispatchEvent(new Event("kaskada:picker"));
}

/** Wysyła wiadomość do czatu w imieniu użytkownika (np. wynik CI do poprawy przez model). */
export function sendToChat(text: string): void {
  window.dispatchEvent(new CustomEvent("kaskada:send", { detail: text }));
}
