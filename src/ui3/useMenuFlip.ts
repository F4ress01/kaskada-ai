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

export function useMenuFlip(): void {
  useEffect(() => {
    const observer = new MutationObserver((records) => {
      for (const rec of records) {
        rec.addedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement)) return;
          if (node.matches(".k-menu")) placeMenu(node);
          node.querySelectorAll<HTMLElement>(".k-menu").forEach(placeMenu);
        });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
}
