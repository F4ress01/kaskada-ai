# Kaskada AI

Czat AI na własnych kluczach API: OpenAI, Anthropic, Gemini, Groq, OpenRouter, NVIDIA, Mistral i lokalna Ollama.
Tryb **Auto-fallback** przełącza na kolejny model, gdy bieżący trafi w limit albo jest niedostępny.

## Uruchomienie

```bash
bun install
bun run dev        # http://localhost:3000
```

Produkcyjnie wystarczy statyczny hosting katalogu `dist` po `bun run build`. Serwer `server.ts` (`NODE_ENV=production bun server.ts`, port z `PORT`) jest opcjonalny.

Klucze API dodaje się w aplikacji (Ustawienia konta → klucze).

## Funkcje

- kaskada modeli z własną kolejnością (strzałki w wyborze modelu) i pobieraniem listy modeli z API,
- porównywanie 2–3 modeli, załączniki, grupy rozmów, wyszukiwanie, eksport do Markdown,
- uruchamianie JavaScriptu i Pythona w odizolowanym iframe,
- GitHub: odczyt plików, commit z podglądem różnic na osobnej gałęzi, Pull Requesty,
- synchronizacja przez Firebase (po potwierdzeniu adresu e-mail).

## Publikacja na GitHub Pages

Aplikacja nie wymaga własnego backendu: przeglądarka łączy się wprost z dostawcami (OpenAI, Anthropic, Gemini, Groq, OpenRouter, Mistral) i z lokalną Ollamą. Wystarczy statyczny hosting.

1. **GitHub Pages (`.github/workflows/pages.yml`)**: w **Settings → Pages → Source** wybierz **GitHub Actions**. Workflow sam ustawia `VITE_BASE_PATH` według nazwy repozytorium i buduje stronę po pushu na `main`/`master`.
2. **Firebase Console**: w **Authentication → Settings → Authorized domains** dodaj `twoj-login.github.io`, włącz metody logowania i wdróż `firestore.rules`.
3. **Ollama**: uruchom ją z `OLLAMA_ORIGINS="*"`. Chrome i Firefox pozwalają stronie https łączyć się z `localhost`, Safari nie.
4. **NVIDIA**: jej API blokuje zapytania z przeglądarki (CORS). Aby go używać, uruchom `server.ts` na dowolnym hostingu Node.js i ustaw zmienną Actions `VITE_API_BASE_URL` na jego adres, a na serwerze `CORS_ORIGIN=https://twoj-login.github.io` (domyślnie serwer przyjmuje tylko localhost i `APP_URL`). Proxy jest używane tylko wtedy, gdy bezpośrednie połączenie z dostawcą się nie powiedzie.

## Firebase

Konfiguracja jest w `firebase-applet-config.json`, reguły w `firestore.rules`.
W Authentication włącz metody logowania (Google, GitHub, e-mail) i dodaj domenę aplikacji do autoryzowanych (`twoj-login.github.io`).

## GitHub

Najbezpieczniej wkleić fine-grained token ograniczony do wybranych repozytoriów
(uprawnienia *Contents* i *Pull requests*: read and write). Logowanie OAuth daje zakres `repo`, czyli dostęp do wszystkich repozytoriów.

## Gdzie są dane

- Klucze API i token GitHub są w `localStorage` przeglądarki. Po zalogowaniu klucze API trafiają też do Firestore (bez szyfrowania po stronie aplikacji).
- Klucze są wysyłane z przeglądarki wyłącznie do wybranego dostawcy. Przez serwer proxy przechodzą tylko wtedy, gdy ustawisz `VITE_API_BASE_URL` i bezpośrednie połączenie zawiedzie.
- Zapytania do Anthropic idą z nagłówkiem `anthropic-dangerous-direct-browser-access`, więc klucz widoczny jest w narzędziach przeglądarki — używaj kluczy z ustawionymi limitami wydatków.
- Licznik kosztów miesięcznych to szacunek liczony tylko w tej przeglądarce.

## Testy

```bash
bun run lint        # sprawdzanie typów
bun run test        # testy jednostkowe
bun run test:rules  # reguły Firestore (wymaga Javy 21+)
```
