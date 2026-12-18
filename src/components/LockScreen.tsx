import { useState, type FormEvent } from "react";
import { unlockWithPassword } from "../utils/lock";

/** Ekran odblokowania, gdy dane lokalne są chronione hasłem. */
export function LockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pass || busy) return;
    setBusy(true);
    setError("");
    const ok = await unlockWithPassword(pass);
    setBusy(false);
    if (ok) onUnlocked();
    else setError("Nieprawidłowe hasło.");
  };

  const reset = () => {
    if (!window.confirm("Usunąć WSZYSTKIE dane lokalne (rozmowy, klucze API, ustawienia) z tego urządzenia? Tego nie można cofnąć. Dane zsynchronizowane z kontem w chmurze pozostaną.")) return;
    try {
      for (const k of Object.keys(localStorage)) if (/^(cascade|kaskada)_/.test(k)) localStorage.removeItem(k);
    } catch {
      // ignore
    }
    window.location.reload();
  };

  return (
    <main className="k-lock">
      <form className="k-lock-card" onSubmit={(e) => void submit(e)}>
        <h1>Kaskada</h1>
        <p>Dane na tym urządzeniu są chronione hasłem.</p>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          placeholder="Hasło"
          aria-label="Hasło"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
        />
        {error && <div className="k-lock-error" role="alert">{error}</div>}
        <button type="submit" className="k-btn is-primary" disabled={busy || !pass}>{busy ? "Odblokowuję…" : "Odblokuj"}</button>
        <button type="button" className="k-lock-forgot" onClick={reset}>Nie pamiętam hasła</button>
      </form>
    </main>
  );
}
