import { useEffect, useState } from "react";
import { loadSharedDoc } from "../services/firebaseSync";
import { parseSharePayload, type SharePayload } from "../utils/share";
import { MarkdownContent } from "./MarkdownContent";

/** Widok tylko do odczytu udostępnionej rozmowy (adres #/s/<id>); nie wymaga logowania. */
export function SharedView({ shareId }: { shareId: string }) {
  const [state, setState] = useState<"loading" | "missing" | { payload: SharePayload }>("loading");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const doc = await loadSharedDoc(shareId).catch(() => null);
      const payload = doc ? parseSharePayload(doc.payload) : null;
      if (!cancelled) setState(payload ? { payload } : "missing");
    })();
    return () => { cancelled = true; };
  }, [shareId]);

  return (
    <main className="k-shared">
      <header>
        <strong>Kaskada</strong>
        <a href={window.location.pathname}>Otwórz aplikację</a>
      </header>
      {state === "loading" && <p className="k-faint">Wczytuję rozmowę…</p>}
      {state === "missing" && <p role="alert">Ta rozmowa nie istnieje albo przestała być udostępniana.</p>}
      {typeof state === "object" && (
        <article>
          <h1>{state.payload.title}</h1>
          <p className="k-faint">Udostępniona rozmowa (tylko do odczytu){state.payload.sharedAt ? ` · ${new Date(state.payload.sharedAt).toLocaleDateString("pl-PL")}` : ""}</p>
          {state.payload.messages.map((m, i) => (
            <section key={i} className={m.role === "user" ? "k-shared-user" : "k-shared-assistant"}>
              {m.role === "assistant" && m.model && <small className="k-faint">{m.model}</small>}
              <MarkdownContent content={m.content} messageId={`shared-${i}`} />
            </section>
          ))}
        </article>
      )}
    </main>
  );
}
