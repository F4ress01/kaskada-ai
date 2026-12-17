# Specyfikacja Bezpieczeństwa Firestore — Kaskada AI

## 1. Niezmienniki danych (Data Invariants)
1. **Izolacja właściciela i weryfikacja e-maila**: Każdy dokument należy wyłącznie do jednego użytkownika (`ownerId == request.auth.uid == userId`), a wszystkie operacje zapisu i odczytu wymagają `request.auth != null && request.auth.token.email_verified == true`.
2. **Master Gate dla podkolekcji**: Każda operacja w podkolekcjach `/secrets`, `/groups`, `/presets`, `/extras`, `/threads` i `/threads/{threadId}/messages` weryfikuje istnienie nadrzędnego dokumentu `/users/{userId}` (oraz `/threads/{threadId}` dla wiadomości) i zgodność `ownerId`.
3. **Izolacja kluczy API**: Klucze API dostawców przechowywane są w wydzielonej podkolekcji `/users/{userId}/secrets/{secretId}` bez możliwości odczytu przez innych użytkowników ani zbiorczego listowania między kontami.
4. **Brak binarnych blobów i ścisłe limity pól**: Wszystkie pola tekstowe mają twarde limity `.size()`, tablice (`attachments`, `comparisons`) mają maksymalny rozmiar (`<= 6`, `<= 4`) oraz walidację typu pierwszego elementu.
5. **Integralność czasowa i niezmienność**: Pola `ownerId`, `threadId` oraz `createdAt` są niezmienne po utworzeniu, a `createdAt` i `updatedAt` muszą być równe `request.time`.

## 2. "Dirty Dozen" — 12 złośliwych payloadów testowych
1. **Shadow Field Injection (UserProfile)**: `create` na `/users/u1` z dodatkowym polem `{ isAdmin: true }`. -> `PERMISSION_DENIED` (`hasOnly` odrzuca).
2. **Identity Spoofing (UserApiKeys)**: `create` na `/users/u1/secrets/apiKeys` jako `u2` lub z `ownerId: "u2"`. -> `PERMISSION_DENIED`.
3. **Unverified Email Bypass**: `create` lub `update` na `/users/u1/threads/t1` z `email_verified: false`. -> `PERMISSION_DENIED`.
4. **Orphaned Message Write**: `create` na `/users/u1/threads/missing/messages/m1` gdy wątek nadrzędny nie istnieje. -> `PERMISSION_DENIED` (`exists`/`get` na wątku nadrzędnym).
5. **Immutable Owner Tampering**: `update` na `/users/u1/threads/t1` zmieniający `ownerId` na `"u2"`. -> `PERMISSION_DENIED`.
6. **Immutable CreatedAt Tampering**: `update` na `/users/u1/groups/g1` zmieniający `createdAt`. -> `PERMISSION_DENIED`.
7. **Forged Timestamp**: `create` na `/users/u1/presets/p1` z `createdAt` z klienta zamiast `request.time`. -> `PERMISSION_DENIED`.
8. **ID Poisoning (Denial of Wallet)**: `create` na `/users/u1/threads/<150-znakowe-id-ze-spacjami>` z nieprawidłowym ID. -> `PERMISSION_DENIED` (`isValidId`).
9. **Oversized API Key Payload**: `update` na `/users/u1/secrets/apiKeys` z `openai` dłuższym niż 1024 znaków. -> `PERMISSION_DENIED`.
10. **Array Element Type Poisoning**: `create` na `/users/u1/threads/t1/messages/m1` z `attachments: ["invalid-string"]`. -> `PERMISSION_DENIED`.
11. **Array Bounds Overflow**: `create` na `/users/u1/threads/t1/messages/m1` z 7 załącznikami (`attachments.size() == 7`). -> `PERMISSION_DENIED`.
12. **Cross-User PII / Secret Read**: `get` lub `list` na `/users/u1/secrets/apiKeys` lub `/users/u1` wykonany przez `u2`. -> `PERMISSION_DENIED`.


## /users/{uid}/extras/workspace
Jeden dokument z zaszyfrowanym (AES-GCM po stronie klienta) pakietem projektów, pamięci i dziennika kosztów. Tylko zweryfikowany właściciel, id dokumentu wyłącznie `workspace`, brak list, limit pola `payload` 700 000 znaków, aktualizacja tylko pól `payload`, `clientUpdatedAt`, `updatedAt`.
