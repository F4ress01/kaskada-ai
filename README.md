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

## Firebase

Konfiguracja jest w `firebase-applet-config.json`, reguły w `firestore.rules`.
W Authentication włącz metody logowania (Google, GitHub, e-mail) i dodaj domenę aplikacji do autoryzowanych.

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
