import { useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  Columns2,
  FlaskConical,
  GitPullRequest,
  Github,
  KeyRound,
  Layers,
  MessageSquare,
  MonitorSmartphone,
  Moon,
  Sparkles,
  Sun,
} from "lucide-react";
import type { AppController } from "../hooks/useAppController";

type ShowcaseTab = "cascade" | "compare" | "sandbox" | "github";

const SHOWCASE_TABS: Array<{
  id: ShowcaseTab;
  label: string;
  title: string;
  summary: string;
}> = [
  {
    id: "cascade",
    label: "Kaskada modeli",
    title: "Płynne przełączanie bez utraty kontekstu",
    summary:
      "Gdy wybrany model osiągnie limit zapytań, Kaskada automatycznie przełącza rozmowę na kolejny gotowy model i zapisuje całą historię w jednym wątku.",
  },
  {
    id: "compare",
    label: "Porównanie 3x",
    title: "Jeden prompt, trzy odpowiedzi równolegle",
    summary:
      "Wyślij zapytanie jednocześnie do GPT, Claude i Gemini. Porównaj koszt, czas odpowiedzi, liczbę tokenów oraz jakość kodu obok siebie.",
  },
  {
    id: "sandbox",
    label: "HTML i Testy",
    title: "Podgląd na urządzeniach i runner testów",
    summary:
      "Testuj wygenerowane strony na symulacji telefonu, tabletu i desktopu z konsolą JS lub uruchamiaj testy jednostkowe JavaScript/TypeScript/React w przeglądarce.",
  },
  {
    id: "github",
    label: "GitHub i PR",
    title: "Edycja plików i Pull Requesty pod pełną kontrolą",
    summary:
      "Podłącz konto GitHub, wskaż repozytorium do kontekstu czatu i zatwierdzaj każdą zmianę z podglądem różnic przed utworzeniem gałęzi lub PR-a.",
  },
];

const HOME_STARTERS = [
  {
    label: "Architektura i porównanie",
    prompt: "Porównaj w tabeli React, Vue i Svelte pod kątem wydajności i utrzymania projektu",
  },
  {
    label: "Interaktywny kod HTML",
    prompt: "Napisz interaktywny kalkulator budżetu w jednym pliku HTML z trybem jasnym i ciemnym",
  },
  {
    label: "Testy w przeglądarce",
    prompt: "Napisz funkcję walidacji formularza w TypeScript oraz zestaw testów jednostkowych describe/it",
  },
];

function HomeLogoMark() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="8" height="8" rx="2.2" fill="var(--accent)" />
      <rect
        x="13.5"
        y="2.5"
        width="8"
        height="8"
        rx="2.2"
        fill="var(--accent)"
        fillOpacity="0.45"
      />
      <rect
        x="2.5"
        y="13.5"
        width="8"
        height="8"
        rx="2.2"
        fill="var(--accent)"
        fillOpacity="0.45"
      />
      <rect x="13.5" y="13.5" width="8" height="8" rx="2.2" fill="var(--accent)" />
    </svg>
  );
}

export function HomePage({ app }: { app: AppController }) {
  const {
    theme,
    setTheme,
    threads,
    configuredProvidersCount,
    selectedGithubRepo,
    enterChat,
    handleSelectThread,
    openAccountSettings,
    setGithubModalOpen,
    scheduleCloudPrefSync,
  } = app;

  const [activeTab, setActiveTab] = useState<ShowcaseTab>("cascade");
  const currentShowcase =
    SHOWCASE_TABS.find((t) => t.id === activeTab) ?? SHOWCASE_TABS[0];

  const recentThreads = useMemo(
    () => [...threads].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4),
    [threads]
  );

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    scheduleCloudPrefSync({ theme: next });
  };

  return (
    <div className="home-page">
      <header className="home-topbar">
        <a
          href="#home"
          className="home-brand"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        >
          <HomeLogoMark />
          <span>Kaskada AI</span>
        </a>

        <nav className="home-nav" aria-label="Sekcje strony głównej">
          <a href="#mozliwosci">Możliwości</a>
          {recentThreads.length > 0 && <a href="#ostatnie">Ostatnie rozmowy</a>}
          <a href="#szybki-start">Szybki start</a>
        </nav>

        <button
          type="button"
          className="home-top-cta"
          onClick={() => enterChat()}
        >
          <span>{threads.length > 0 ? "Wróć do czatu" : "Otwórz czat"}</span>
          <ArrowRight size={15} />
        </button>
      </header>

      <main className="home-main">
        <section className="home-hero">
          <div className="home-hero-copy">
            <p className="home-kicker">
              Własne klucze API · Bezpośrednie połączenie · Synchronizacja w chmurze
            </p>
            <h1>Jedno studio do czatu AI, podglądu kodu i pracy z GitHubem</h1>
            <p className="home-lead">
              Podłącz własne klucze OpenAI, Anthropic, Gemini lub lokalną Ollamę.
              Przełączaj modele w środku rozmowy, testuj wygenerowany kod HTML i JS
              bez opuszczania przeglądarki oraz zatwierdzaj zmiany w repozytorium.
            </p>

            <div className="home-hero-actions">
              <button
                type="button"
                className="home-btn-primary"
                onClick={() => enterChat()}
              >
                <span>{threads.length > 0 ? "Kontynuuj rozmowy" : "Rozpocznij czat"}</span>
                <ArrowRight size={16} />
              </button>

              <button
                type="button"
                className="home-btn-secondary"
                onClick={() => openAccountSettings("keys")}
              >
                <KeyRound size={15} />
                <span>
                  {configuredProvidersCount > 0
                    ? `Klucze API (${configuredProvidersCount})`
                    : "Skonfiguruj klucze API"}
                </span>
              </button>

              <button
                type="button"
                className="home-btn-ghost"
                onClick={() => setGithubModalOpen(true)}
              >
                <Github size={15} />
                <span>
                  {selectedGithubRepo
                    ? selectedGithubRepo.split("/").pop()
                    : "Połącz GitHub"}
                </span>
              </button>
            </div>

            <dl className="home-metrics">
              <div>
                <dt>Obsługiwani dostawcy</dt>
                <dd className="tabular-nums">8 API</dd>
              </div>
              <div>
                <dt>Porównanie równoległe</dt>
                <dd className="tabular-nums">Do 3 modeli</dd>
              </div>
              <div>
                <dt>Twoje rozmowy</dt>
                <dd className="tabular-nums">{threads.length}</dd>
              </div>
              <div>
                <dt>Aktywne klucze</dt>
                <dd className="tabular-nums">{configuredProvidersCount}</dd>
              </div>
            </dl>
          </div>

          <div className="home-showcase" aria-label="Interaktywny podgląd trybów pracy">
            <div className="home-showcase-tabs" role="tablist">
              {SHOWCASE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`home-showcase-tab ${activeTab === tab.id ? "is-active" : ""}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="home-showcase-body">
              <div className="home-showcase-head">
                <h2>{currentShowcase.title}</h2>
                <p>{currentShowcase.summary}</p>
              </div>

              {activeTab === "cascade" && (
                <div className="home-preview-panel">
                  <div className="home-preview-row is-active">
                    <span className="home-preview-name">Claude Sonnet 5.5</span>
                    <span className="home-preview-meta font-mono tabular-nums">
                      Aktywny · 1 420 tok · 0,018 zł
                    </span>
                  </div>
                  <div className="home-preview-row">
                    <span className="home-preview-name">GPT-6.2 Sol / GPT-6 Luna</span>
                    <span className="home-preview-meta font-mono">
                      Automatyczny fallback po limicie 429
                    </span>
                  </div>
                  <div className="home-preview-row">
                    <span className="home-preview-name">Gemini 4 Hydrogen</span>
                    <span className="home-preview-meta font-mono">
                      Gotowy w rezerwie · niski koszt
                    </span>
                  </div>
                </div>
              )}

              {activeTab === "compare" && (
                <div className="home-preview-compare">
                  <div className="home-preview-col is-picked">
                    <div className="home-preview-col-title">
                      <strong>Claude Sonnet 5.5</strong>
                      <span>Wybrany</span>
                    </div>
                    <p>
                      Zwięzła refaktoryzacja z typami generycznymi i testami brzegowymi.
                    </p>
                  </div>
                  <div className="home-preview-col">
                    <div className="home-preview-col-title">
                      <strong>GPT-6.2 Sol</strong>
                      <span>1,4 s</span>
                    </div>
                    <p>
                      Szczegółowy opis krok po kroku wraz z analizą złożoności.
                    </p>
                  </div>
                  <div className="home-preview-col">
                    <div className="home-preview-col-title">
                      <strong>Gemini 4 Neon</strong>
                      <span>1,1 s</span>
                    </div>
                    <p>
                      Alternatywne podejście z wykorzystaniem natywnego API przeglądarki.
                    </p>
                  </div>
                </div>
              )}

              {activeTab === "sandbox" && (
                <div className="home-preview-panel">
                  <div className="home-preview-row is-active">
                    <span className="home-preview-name">Podgląd HTML / SVG / React</span>
                    <span className="home-preview-meta font-mono">
                      Desktop · Tablet 768px · Telefon 390px
                    </span>
                  </div>
                  <div className="home-preview-row">
                    <span className="home-preview-name">Runner testów w przeglądarce</span>
                    <span className="home-preview-meta font-mono tabular-nums">
                      6 / 6 testów zaliczonych · 14 ms
                    </span>
                  </div>
                  <div className="home-preview-row">
                    <span className="home-preview-name">Przechwytywanie konsoli</span>
                    <span className="home-preview-meta font-mono">
                      console.log · warn · error na żywo
                    </span>
                  </div>
                </div>
              )}

              {activeTab === "github" && (
                <div className="home-preview-panel">
                  <div className="home-preview-row">
                    <span className="home-preview-name">1. Odczyt pliku z repozytorium</span>
                    <span className="home-preview-meta font-mono">
                      Pełna zawartość jako załącznik
                    </span>
                  </div>
                  <div className="home-preview-row is-active">
                    <span className="home-preview-name">2. Karta podglądu zmian (diff)</span>
                    <span className="home-preview-meta font-mono">
                      Wymaga Twojego zatwierdzenia
                    </span>
                  </div>
                  <div className="home-preview-row">
                    <span className="home-preview-name">3. Osobna gałąź + Pull Request</span>
                    <span className="home-preview-meta font-mono">
                      Automatyczne odświeżenie drzewa plików
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        <section id="mozliwosci" className="home-section">
          <div className="home-section-head">
            <h2>Zaprojektowane do codziennej pracy z kodem i tekstem</h2>
            <p>
              Bez zbędnych rozpraszaczy — tylko narzędzia potrzebne do szybkiego pisania,
              weryfikacji i publikacji zmian.
            </p>
          </div>

          <div className="home-bento-grid">
            <article className="home-bento-card is-wide">
              <div className="home-bento-top">
                <span className="home-bento-num tabular-nums">01.</span>
                <Layers size={18} />
              </div>
              <h3>Kaskada modeli i własna kolejność fallbacku</h3>
              <p>
                Ustal priorytet modeli lub przełączaj rodziny GPT, Claude i Gemini
                jednym kliknięciem w dolnym pasku. Jeśli dostawca zwróci błąd limitu,
                rozmowa płynie dalej na kolejnym modelu z zachowaniem całej historii.
              </p>
            </article>

            <article className="home-bento-card">
              <div className="home-bento-top">
                <span className="home-bento-num tabular-nums">02.</span>
                <Columns2 size={18} />
              </div>
              <h3>Porównanie równoległe</h3>
              <p>
                Wyślij jedno polecenie do 2 lub 3 modeli naraz, sprawdź różnice w stylu
                oraz kosztach w USD i PLN, a następnie wskaż zwycięską odpowiedź.
              </p>
            </article>

            <article className="home-bento-card">
              <div className="home-bento-top">
                <span className="home-bento-num tabular-nums">03.</span>
                <MonitorSmartphone size={18} />
              </div>
              <h3>Piaskownica HTML, SVG i testy</h3>
              <p>
                Uruchamiaj wygenerowane strony na podglądzie mobilnym i tabletowym oraz
                testuj funkcje JS/TS bezpośrednio w izolowanym panelu z konsolą.
              </p>
            </article>

            <article className="home-bento-card is-wide">
              <div className="home-bento-top">
                <span className="home-bento-num tabular-nums">04.</span>
                <GitPullRequest size={18} />
              </div>
              <h3>Bezpieczny obieg pracy z GitHubem</h3>
              <p>
                Przełączaj konta GitHub, filtruj repozytoria, załączaj pojedyncze pliki
                do promptu i zatwierdzaj proponowane przez AI commity, gałęzie oraz
                Pull Requesty dopiero po obejrzeniu podglądu zmian.
              </p>
            </article>
          </div>
        </section>

        {recentThreads.length > 0 && (
          <section id="ostatnie" className="home-section">
            <div className="home-section-head">
              <h2>Ostatnie rozmowy</h2>
              <p>Wróć jednym kliknięciem do niedawno otwieranych wątków.</p>
            </div>

            <div className="home-recent-grid">
              {recentThreads.map((t) => {
                const dateLabel = new Date(t.updatedAt || Date.now()).toLocaleDateString("pl-PL", {
                  day: "numeric",
                  month: "short",
                });
                const msgLabel =
                  t.messages.length > 0
                    ? `${t.messages.length} wiadomości`
                    : "Zapisane w chmurze";
                return (
                  <button
                    key={t.id}
                    type="button"
                    className="home-recent-card"
                    onClick={() => void handleSelectThread(t.id)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="home-recent-title">{t.title}</span>
                      <ArrowRight size={14} className="shrink-0 text-[var(--text-muted)]" />
                    </div>
                    <div className="home-recent-meta font-mono">
                      <MessageSquare size={12} />
                      <span>{msgLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{dateLabel}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <section id="szybki-start" className="home-section">
          <div className="home-section-head">
            <h2>Wypróbuj od razu na gotowym przykładzie</h2>
            <p>
              {configuredProvidersCount > 0 ? (
                <span className="home-status-inline is-ready">
                  <Check size={14} /> Masz skonfigurowanych dostawców: {configuredProvidersCount}. Kliknij przykład, aby przejść do czatu.
                </span>
              ) : (
                <span className="home-status-inline">
                  <Sparkles size={14} /> Wybierz temat, aby otworzyć czat — przed pierwszym zapytaniem dodasz swój klucz API.
                </span>
              )}
            </p>
          </div>

          <div className="home-starters-grid">
            {HOME_STARTERS.map((item) => (
              <button
                key={item.label}
                type="button"
                className="home-starter-card"
                onClick={() => enterChat({ newChat: true, starterPrompt: item.prompt })}
              >
                <span className="home-starter-label">{item.label}</span>
                <span className="home-starter-prompt">{item.prompt}</span>
                <span className="home-starter-go">
                  Otwórz w czacie <ArrowRight size={13} />
                </span>
              </button>
            ))}
          </div>
        </section>
      </main>

      <footer className="home-footer">
        <div className="home-footer-left">
          <HomeLogoMark />
          <span>Kaskada AI</span>
          <span aria-hidden="true">·</span>
          <span>Workspace BYOK & GitHub</span>
        </div>

        <div className="home-footer-actions">
          <button type="button" className="home-footer-btn" onClick={toggleTheme}>
            {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            <span>{theme === "dark" ? "Jasny motyw" : "Ciemny motyw"}</span>
          </button>
          <button
            type="button"
            className="home-footer-btn"
            onClick={() => openAccountSettings("account")}
          >
            <FlaskConical size={14} />
            <span>Konto i synchronizacja</span>
          </button>
          <button
            type="button"
            className="home-footer-btn is-accent"
            onClick={() => enterChat()}
          >
            <span>Przejdź do czatu</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </footer>
    </div>
  );
}
