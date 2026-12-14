# Kaskada AI

Czat AI na własnych kluczach API: OpenAI, Anthropic, Gemini, Groq, OpenRouter, NVIDIA, Mistral i lokalna Ollama.
Tryb **Auto-fallback** przełącza na kolejny model, gdy bieżący trafi w limit albo jest niedostępny.

## Uruchomienie

```bash
bun install
bun run dev        # http://localhost:3000
```

Produkcyjnie: `bun run build`, a potem `NODE_ENV=production bun server.ts`. Port ustawia zmienna `PORT`.

Klucze API dodaje się w aplikacji (Ustawienia konta → klucze).

## Funkcje

- kaskada modeli z własną kolejnością (strzałki w wyborze modelu) i pobieraniem listy modeli z API,
- porównywanie 2–3 modeli, załączniki, grupy rozmów, wyszukiwanie, eksport do Markdown,
- uruchamianie JavaScriptu i Pythona w odizolowanym iframe,
- GitHub: odczyt plików, commit z podglądem różnic na osobnej gałęzi, Pull Requesty,
- synchronizacja przez Firebase (po potwierdzeniu adresu e-mail).

## Publikacja na GitHub Pages

Sam GitHub Pages serwuje tylko statyczny frontend, a aplikacja potrzebuje backendu `server.ts` do strumieniowania zapytań AI (`/api/chat/stream`, `/api/models/fetch`). Dlatego wdrożenie składa się z trzech kroków:

1. **Zewnętrzny backend (`server.ts`)**:
   - Wdróż repozytorium na hostingu Node.js (np. Render, Railway, Fly.io lub Cloud Run) komendą startową `NODE_ENV=production node server.ts` (lub `bun server.ts`).
   - Opcjonalnie ustaw zmienną środowiskową `CORS_ORIGIN` (np. `https://twoj-login.github.io`); domyślnie serwer akceptuje `https://*.github.io`, `localhost` oraz `APP_URL`.
2. **GitHub Pages (`.github/workflows/pages.yml`)**:
   - W repozytorium wejdź w **Settings → Pages → Source** i wybierz **GitHub Actions**.
   - W **Settings → Secrets and variables → Actions → Variables** dodaj zmienną `VITE_API_BASE_URL` z adresem URL zewnętrznego backendu (bez ukośnika na końcu, np. `https://twoje-api.onrender.com`).
   - Po zmianie nazwy repozytorium workflow sam ustawi właściwy `VITE_BASE_PATH` na podstawie nowej nazwy repozytorium i przebuduje stronę po pushu na `main`/`master` (lub ręcznie przez *Run workflow*).
3. **Firebase Console**:
   - W **Authentication → Settings → Authorized domains** dodaj domenę `twoj-login.github.io`.
   - Upewnij się, że używane metody logowania (Google, GitHub, e-mail) są włączone oraz że wdrożono reguły `firestore.rules`.

## Firebase

Konfiguracja jest w `firebase-applet-config.json`, reguły w `firestore.rules`.
W Authentication włącz metody logowania (Google, GitHub, e-mail) i dodaj domenę aplikacji do autoryzowanych (`twoj-login.github.io`).

## GitHub

Najbezpieczniej wkleić fine-grained token ograniczony do wybranych repozytoriów
(uprawnienia *Contents* i *Pull requests*: read and write). Logowanie OAuth daje zakres `repo`, czyli dostęp do wszystkich repozytoriów.

## Gdzie są dane

- Klucze API i token GitHub są w `localStorage` przeglądarki. Po zalogowaniu klucze API trafiają też do Firestore (bez szyfrowania po stronie aplikacji).
- Klucze przechodzą przez serwer aplikacji do dostawcy w nagłówku żądania.
- Licznik kosztów miesięcznych to szacunek liczony tylko w tej przeglądarce.

## Testy

```bash
bun run lint        # sprawdzanie typów
bun run test        # testy jednostkowe
bun run test:rules  # reguły Firestore (wymaga Javy 21+)
```
