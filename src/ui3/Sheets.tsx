import { loadCompareStats } from "../utils/compareStats";
import { useMemo, useState } from "react";
import { Trash2, X } from "lucide-react";
import { formatUsdPln } from "../utils/cost";
import { addMemory, clearMemory, loadMemory, MAX_MEMORY_CHARS, removeMemory } from "../utils/memory";
import { loadUsageLog, monthKey, startOfMonth, startOfToday, summarizeLog, type UsageLedger } from "../utils/usage";

function Frame({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="k-overlay" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="k-adv k-project">
        <div className="k-sheet-head">
          <strong>{title}</strong>
          <button type="button" className="k-icon" aria-label="Zamknij" onClick={onClose}><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Pamięć: krótkie fakty, które model dostaje w każdej rozmowie. Wszystko zostaje w tej przeglądarce. */
export function MemorySheet({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState(loadMemory);
  const [draft, setDraft] = useState("");
  const add = () => {
    if (!draft.trim()) return;
    setItems(addMemory(draft));
    setDraft("");
  };
  return (
    <Frame title="Pamięć" onClose={onClose}>
      <p className="k-faint k-sheet-note">Fakty, które model ma pamiętać w każdej rozmowie. Zapisane tylko w tej przeglądarce — możesz też wpisać w czacie <code>/pamiętaj …</code></p>
      <div className="k-sheet-save">
        <input value={draft} maxLength={MAX_MEMORY_CHARS} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder="Np. Pracuję w TypeScript i React, odpowiadaj zwięźle." />
        <button type="button" className="k-btn is-primary" disabled={!draft.trim()} onClick={add}>Dodaj</button>
      </div>
      {items.length === 0 ? (
        <p className="k-faint">Pamięć jest pusta.</p>
      ) : (
        <ul className="k-mem-list">
          {items.map((m) => (
            <li key={m.id}>
              <span>{m.text}</span>
              <button type="button" className="k-icon" aria-label="Usuń wpis" onClick={() => setItems(removeMemory(m.id))}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {items.length > 0 && (
        <button type="button" className="k-link" onClick={() => { if (window.confirm("Wyczyścić całą pamięć?")) { clearMemory(); setItems([]); } }}>Wyczyść wszystko</button>
      )}
    </Frame>
  );
}

/** Koszty: dziś i w tym miesiącu, według modeli. Liczone z odpowiedzi zapisanych w tej przeglądarce. */
export function UsageSheet({ usage, onClose }: { usage: UsageLedger; onClose: () => void }) {
  const log = useMemo(loadUsageLog, []);
  const wins = useMemo(loadCompareStats, []);
  const today = useMemo(() => summarizeLog(log, startOfToday()), [log]);
  const month = useMemo(() => summarizeLog(log, startOfMonth()), [log]);
  const ledger = usage[monthKey()];
  const [range, setRange] = useState<"today" | "month">("month");
  const view = range === "today" ? today : month;
  return (
    <Frame title="Koszty i zużycie" onClose={onClose}>
      <div className="k-pills" role="tablist">
        <button type="button" className={`k-pill ${range === "today" ? "is-on" : ""}`} onClick={() => setRange("today")}>Dziś · {formatUsdPln(today.usd)}</button>
        <button type="button" className={`k-pill ${range === "month" ? "is-on" : ""}`} onClick={() => setRange("month")}>Ten miesiąc · {formatUsdPln(ledger?.usd ?? month.usd)}</button>
      </div>
      {view.rows.length === 0 ? (
        <p className="k-faint">Brak odpowiedzi w tym okresie.</p>
      ) : (
        <table className="k-usage">
          <thead><tr><th>Model</th><th>Odp.</th><th>Tokeny</th><th>Koszt</th></tr></thead>
          <tbody>
            {view.rows.map((r) => (
              <tr key={r.model}>
                <td>{r.model}</td>
                <td>{r.responses}</td>
                <td>{r.tokens.toLocaleString("pl-PL")}</td>
                <td>{r.usd === 0 && r.unpriced > 0 ? "brak cennika" : formatUsdPln(r.usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {wins.length > 0 && (
        <>
          <h4 className="k-sheet-sub">Porównania: czyje odpowiedzi wybierasz</h4>
          <table className="k-usage">
            <thead><tr><th>Model</th><th>Porównań</th><th>Wybrano</th><th>Skuteczność</th></tr></thead>
            <tbody>
              {wins.map((w) => (
                <tr key={w.model}>
                  <td>{w.model}</td>
                  <td>{w.shown}</td>
                  <td>{w.wins}</td>
                  <td>{Math.round((w.wins / w.shown) * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="k-faint k-sheet-note">Kwoty to szacunek z cenników modeli (kurs ok. 4 zł/USD). Odpowiedzi bez danych o tokenach nie są wyceniane.</p>
    </Frame>
  );
}
