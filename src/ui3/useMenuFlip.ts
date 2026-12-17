import { useEffect } from "react";

const MARGIN = 8;

/**
 * Wysuwane okienka (.k-menu) otwierają się domyślnie w jedną stronę. Jeśli wychodzą poza ekran albo są zbyt
 * blisko krawędzi, odwracamy kierunek (góra/dół, lewo/prawo), a gdy i to nie wystarcza — przesuwamy je do środka.
 * Pomiar odbywa się w callbacku MutationObserver, czyli przed pierwszym narysowaniem, więc nic nie miga.
 */
export function placeMenu(el: HTMLElement): void {
  const anchor = el.offsetParent as HTMLElement | null;
  if (!anchor) return;
  el.style.top = el.style.bottom = el.style.left = el.style.right = el.style.transform = "";

  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const a = anchor.getBoundingClientRect();
  let r = el.getBoundingClientRect();

  const openedUp = r.bottom <= a.top + 2;
  const openedDown = r.top >= a.bottom - 2;
  if (openedDown && r.bottom > vh - MARGIN) {
    const below = vh - a.bottom - MARGIN;
    const above = a.top - MARGIN;
    if (above > below) {
      el.style.top = "auto";
      el.style.bottom = "calc(100% + 8px)";
    }
  } else if (openedUp && r.top < MARGIN) {
    const below = vh - a.bottom - MARGIN;
    const above = a.top - MARGIN;
    if (below > above) {
      el.style.bottom = "auto";
      el.style.top = "calc(100% + 8px)";
    }
  }

  r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const stretched = cs.left !== "auto" && cs.right !== "auto" && el.style.width === "" && r.width >= a.width - 1 && r.left <= a.left + 1 && r.right >= a.right - 1;
  if (!stretched) {
    if (r.right > vw - MARGIN && a.right - r.width >= MARGIN) {
      el.style.left = "auto";
      el.style.right = "0";
    } else if (r.left < MARGIN && a.left + r.width <= vw - MARGIN) {
      el.style.right = "auto";
      el.style.left = "0";
    }
  }

  r = el.getBoundingClientRect();
  let dx = 0;
  let dy = 0;
  if (r.right > vw - MARGIN) dx = vw - MARGIN - r.right;
  if (r.left + dx < MARGIN) dx = MARGIN - r.left;
  if (r.bottom > vh - MARGIN) dy = vh - MARGIN - r.bottom;
  if (r.top + dy < MARGIN) dy = MARGIN - r.top;
  if (dx || dy) el.style.transform = `translate(${Math.round(dx)}px, ${Math.round(dy)}px)`;
}

const ITEM_SELECTOR = ".k-menu-item:not([disabled])";

/** Role ARIA + fokus na pierwszej pozycji (poza menu z polem wyszukiwania, gdzie fokus ma zostać w polu). */
export function prepareMenu(el: HTMLElement): void {
  const isListbox = el.getAttribute("role") === "listbox";
  if (!el.getAttribute("role")) el.setAttribute("role", "menu");
  el.querySelectorAll<HTMLElement>(".k-menu-item").forEach((item) => {
    if (!item.getAttribute("role")) item.setAttribute("role", isListbox ? "option" : "menuitem");
    if (item.classList.contains("is-on") && !item.hasAttribute("aria-checked") && !isListbox) item.setAttribute("aria-checked", "true");
  });
  if (el.querySelector("input, textarea")) return;
  const first = el.querySelector<HTMLElement>(ITEM_SELECTOR);
  first?.focus({ preventScroll: true });
}

/** Strzałki / Home / End poruszają się po pozycjach otwartego menu; Tab nie gubi fokusu w ukrytych elementach. */
export function handleMenuKey(e: KeyboardEvent): void {
  const target = e.target as HTMLElement | null;
  const menu = target?.closest<HTMLElement>(".k-menu");
  if (!menu) return;
  const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const items = Array.from(menu.querySelectorAll<HTMLElement>(ITEM_SELECTOR));
  if (!items.length) return;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  }
  e.preventDefault();
  const idx = items.indexOf(document.activeElement as HTMLElement);
  let next = 0;
  if (e.key === "ArrowDown") next = idx < 0 ? 0 : (idx + 1) % items.length;
  else if (e.key === "ArrowUp") next = idx < 0 ? items.length - 1 : (idx - 1 + items.length) % items.length;
  else if (e.key === "End") next = items.length - 1;
  items[next].focus({ preventScroll: false });
}

export function useMenuFlip(): void {
  useEffect(() => {
    const observer = new MutationObserver((records) => {
      for (const rec of records) {
        rec.addedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement)) return;
          const menus = node.matches(".k-menu") ? [node] : [];
          node.querySelectorAll<HTMLElement>(".k-menu").forEach((m) => menus.push(m));
          menus.forEach((m) => { placeMenu(m); prepareMenu(m); });
        });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("keydown", handleMenuKey);
    return () => { observer.disconnect(); document.removeEventListener("keydown", handleMenuKey); };
  }, []);
}
