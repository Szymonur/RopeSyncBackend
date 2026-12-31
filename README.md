# RopeSync – backend (REST API)

Serwer aplikacji RopeSync: uwierzytelnianie, katalog dróg wspinaczkowych, dziennik przejść z danymi z urządzenia pomiarowego, statystyki i funkcje społecznościowe (obserwowanie, feed, reakcje). Część systemu „System do monitorowania i analizy aktywności wspinaczkowych” (praca inżynierska, Politechnika Poznańska).

## Funkcje API

| obszar | trasy | opis |
|---|---|---|
| uwierzytelnianie | `/auth/*` | rejestracja, logowanie, odświeżanie sesji z rotacją refresh tokenów, wylogowanie, reset hasła e-mailem |
| użytkownicy | `/users/*` | własny profil, profil innej osoby, wyszukiwanie, obserwowanie, feed obserwowanych, statystyki |
| katalog | `/regions`, `/sectors`, `/rocks`, `/routes` | rejony, sektory, skały, drogi i sztuczne ścianki; dodawanie dróg przez użytkowników |
| przejścia | `/ascents/*` | zapis przejścia z przebiegiem z urządzenia (`timeline_data` v2) i podsumowaniem pomiaru, reakcje, usuwanie |
| synchronizacja | `/sync/catalog`, `/ascents/changes` | różnicowa synchronizacja katalogu i przejść z aplikacją offline-first |
| słowniki | `/dictionaries/*` | style przejścia, wyceny (francuska ↔ Kurtyka ↔ YDS) |
| powiadomienia | `/notifications` | reakcje na przejścia użytkownika |

Pełna dokumentacja tras (Swagger): `http://localhost:8443/api-docs` po uruchomieniu serwera (w produkcji wyłączona, `API_DOCS=1` ją włącza).

## Technologie

| obszar | biblioteka |
|---|---|
| środowisko | Node.js, TypeScript (tsx) |
| serwer | Express 5 |
| baza danych | PostgreSQL 16 (Docker), sterownik `pg` z zapytaniami parametryzowanymi, migracje SQL w `db/migrations` |
| uwierzytelnianie | JSON Web Tokens (access 15 min, refresh 30 dni z rotacją), argon2id |
| poczta | Nodemailer (SMTP) |
| bezpieczeństwo | helmet, CORS, express-rate-limit, walidacja danych wejściowych – szczegóły w sekcji *Bezpieczeństwo* |
| dokumentacja | Swagger (swagger-jsdoc, swagger-ui-express) |
| testy | Vitest, supertest, PGlite (PostgreSQL w pamięci) |

## Struktura

```
index.ts            start serwera: kontrola konfiguracji, migracje, nasłuch
app.ts              aplikacja Express: nagłówki, CORS, limity żądań, trasy, obsługa błędów
routes/             trasy API (z opisem Swagger w komentarzach)
services/           uwierzytelnianie (tokeny, hasła), poczta
utils/              walidacja timeline v2 i pomiaru, ID dróg, kolejność wycen, limity żądań, bezpieczeństwo
db/                 schemat, migracje, seed (Sokoliki), skrypt dodawania ścianek
config/             konfiguracja Swaggera
docs/               format timeline_data v2
test/               testy API (test/api) i jednostkowe (test/unit)
```

## Uruchomienie

### Wymagania

- Node.js 20+,
- Docker (PostgreSQL z `docker-compose.yml`) – albo własny PostgreSQL 16 na porcie z `DB_PORT`.

### Instalacja

1. Repozytorium i zależności:
   ```bash
   git clone https://github.com/Szymonur/RopeSyncBackend.git
   cd RopeSyncBackend
   npm install
   ```

2. Plik `.env` w katalogu projektu (przykład – sekrety i hasła wygeneruj własne, np. `openssl rand -hex 32`):
   ```bash
    NODE_ENV=development 

    JWT_REFRESH_SECRET=fb117903b83cb29810f87c5db3feeb925f4b405cee3eabe436f5db8f2daea74c
    JWT_ACCESS_SECRET=e1f15203147eb2f9b46f0da5fc3247f5097a459efe604460ca7ab8c1effcbb9d
    PORT=8443
    FRONTEND_URL=http://localhost:8081/
    JWT_ACCESS_EXPIRATION_TIME="15m"
    JWT_REFRESH_EXPIRATION_TIME="30d"


    DB_USER=urban
    DB_HOST=localhost
    DB_NAME=ropesync
    DB_PASSWORD=zWJQ3n354jlM6XzfaqeQqFnb8WE91jSDYVio8Axvaj6L4xtn
    DB_PORT=5432


    SMTP_HOST=smtp.resend.com
    SMTP_PORT=465
    SMTP_USER=resend
    SMTP_PASS=
    # Cała wartość w apostrofach - inaczej docker compose nie przeczyta pliku .env
    EMAIL_FROM='"RopeSync" <no-reply@szymonurban.com>'

    # Hasło konta deweloperskiego "developer" zakładanego przez db:seed (min. 8 znaków)
    DEV_ACCOUNT_PASSWORD=

    # Opcjonalnie: dozwolone źródła wersji webowej (CORS), np. https://ropesync.pl,http://localhost:8081
    CORS_ORIGINS=
    # Za reverse proxy (nginx, Caddy): liczba zaufanych proxy, zwykle 1
    TRUST_PROXY=
    # W produkcji dokumentacja API jest wyłączona; API_DOCS=1 ją włącza
    API_DOCS=
   ```

3. Baza danych w Dockerze (nasłuchuje tylko na `127.0.0.1`; jeśli port 5432 zajmuje lokalny PostgreSQL, wyłącz go albo zmień port w `docker-compose.yml` i `DB_PORT`):
   ```bash
   docker compose up -d
   ```

4. Schemat, migracje i dane przykładowe:
   ```bash
   npm run db:init      # schemat bazowy + wszystkie migracje (UWAGA: kasuje dane)
   npm run db:seed      # drogi z Sokolików, konta testowe (hasło Password1!), konto developer
   npm run db:add-gym -- "Karma Dębiec" "Polska" 52.38 16.92   # opcjonalnie: sztuczna ścianka
   ```

5. Serwer deweloperski (przy starcie wykonuje brakujące migracje):
   ```bash
   npm run dev
   curl http://localhost:8443/health    # {"status":"ok"}
   ```

## Model danych

Najważniejsze tabele (schemat: `db/schema.postgres.sql`, zmiany: `db/migrations`):

| tabela | zawartość |
|---|---|
| `Uzytkownicy` | konta (argon2id + sól), flaga `czy_deweloper` |
| `Obserwacje`, `Reakcje` | kto kogo obserwuje, reakcje na przejścia (powiadomienia) |
| `Rejony` → `Sektory` → `Skaly` → `Drogi` | katalog; rejon z flagą `czy_sztuczny` to ścianka; szczegóły dróg w `Drogi_sportowe_szczegoly`, `Trady_szczegoly`, `Bouldery_szczegoly` |
| `Skale_linowe`, `Skale_boulderowe`, `Style_przejscia` | słowniki wycen i stylów |
| `Przejscia` | przejście użytkownika: droga, data, styl, notatka, `timeline_data` (Heightline v2) |
| `Pomiary_wyciagow` | podsumowanie sesji pomiarowej z urządzenia (1 sesja = 1 przejście) |
| `Tokeny_odswiezania` | skróty refresh tokenów, rodziny tokenów (rotacja), znacznik zużycia |
| `Tokeny_resetu` | jednorazowe tokeny resetu hasła (15 min) |
| `Katalog_usuniete`, `Usuniete_przejscia`, `Instancja_bazy` | nagrobki usuniętych wierszy i identyfikator bazy dla synchronizacji różnicowej |

## Szczegóły

### Konto deweloperskie i ścianki

* `npm run db:seed` zakłada konto `developer` z flagą `czy_deweloper` i hasłem z `DEV_ACCOUNT_PASSWORD` (bez tej zmiennej konto jest pomijane). Logowanie zwraca `isDeveloper`, a aplikacja pokazuje wtedy narzędzia urządzenia (dane na żywo, nagrywanie, eksport).
* Sztuczne ścianki dodaje tylko administrator: `npm run db:add-gym -- "Karma Dębiec" "Polska" 52.38 16.92`. Ścianka to rejon z flagą `czy_sztuczny` z jednym sektorem i jedną „skałą”; użytkownicy dodają na niej drogi typu Sport przez `POST /routes`.

### Wyceny

Słownik `Skale_linowe` ma klucz w skali francuskiej (np. `6a+`) i przeliczenia na skalę Kurtyki, YDS i brytyjską przymiotnikową (migracja `005_grade_conversion.sql`, przeliczenia przybliżone wg tabeli porównawczej skal z artykułu „Grade (climbing)”). Drogi z Sokolików mają wyceny Kurtyki; funkcja `kurtyka_na_francuska()` w bazie zamienia je na klucz, także wyceny łamane (np. `VI.1+/2` → `6b+/6c`). API zwraca jako `wycena` etykietę Kurtyki.

### Synchronizacja z aplikacją mobilną

* Przejścia: `GET /ascents/changes?since=<kursor>` – zmienione przejścia (z `timeline_data` i `pomiar`) i ID usuniętych; bez `since` – komplet przejść użytkownika.
* Katalog dróg: `GET /sync/catalog?since=<kursor>` – tylko zmienione wiersze i klucze usuniętych (nagrobki w `Katalog_usuniete`, utrzymywane triggerami); bez `since` – pełny katalog.
* Obie odpowiedzi zawierają `instanceId` – identyfikator bazy, nowy po `db:init`. Aplikacja po jego zmianie porzuca kursory i pobiera wszystko od nowa.
* Drogi dodane w telefonie mają ID wyliczone z nazw skały i drogi (SHA-256, `utils/routeId.ts`), więc ponowne wysłanie jest idempotentne.
* Format danych z urządzenia: [docs/timeline-format.md](docs/timeline-format.md).

### Migracje

Zmiany schematu są w `db/migrations/NNN_nazwa.sql`. Serwer przy starcie (oraz `npm run db:migrate`) wykonuje brakujące pliki, każdy raz, w osobnej transakcji, z wpisem w `schema_migrations`. Wykonanej migracji nie edytuje się – dodaje się nowy plik z wyższym numerem.

## Bezpieczeństwo

| zagrożenie | ochrona | gdzie |
|---|---|---|
| zgadywanie haseł | limit nieudanych logowań na konto (10 / 15 min, niezależnie od adresu IP) i na adres IP (100 żądań `/auth` / 15 min); argon2id z solą; ten sam komunikat i ten sam czas odpowiedzi dla złego hasła i nieistniejącego konta | `utils/rateLimits.ts`, `services/authService.ts` |
| przejęcie sesji, podrobione tokeny | access token 15 min, refresh token 30 dni zapisany w bazie jako skrót SHA-256, **rotowany przy każdym odświeżeniu** (ponowne użycie zużytego tokenu po 30 s tolerancji unieważnia całą sesję danego logowania; wylogowanie i reset hasła też ją unieważniają), osobne sekrety dla obu tokenów (sprawdzane przy starcie), algorytm przypięty do HS256 (odrzuca `alg: none`), unikalny identyfikator każdego refresh tokenu | `routes/Auth.ts`, `utils/authenticateJWT.ts`, `utils/security.ts` |
| SQL injection | wyłącznie zapytania z parametrami (`pg`), znaki specjalne LIKE w wyszukiwaniu escapowane, fraza obcinana do 100 znaków, wyniki ograniczone | `routes/*`, `utils/security.ts` |
| dostęp do cudzych danych | zmiany i usuwanie tylko przez właściciela (ID użytkownika z tokenu, nie z żądania); e-mail nie jest zwracany w danych innych użytkowników | `routes/*` |
| nieprawidłowe dane | walidacja każdego zapisu (timeline v2, pomiar, droga, przejście), limit rozmiaru treści (10 KB, przejścia 1 MB), walidacja identyfikatorów w ścieżkach, błędy bez szczegółów technicznych | `routes/*`, `app.ts` |
| spam i proste DoS | limit całego API na adres IP (1000 / 15 min), rejestracje (20 / h na IP), prośby o reset hasła (5 / h na e-mail) | `utils/rateLimits.ts` |
| kradzież sesji z przeglądarki (XSS) | wersja webowa (nagłówek `X-Client: web`) dostaje refresh token wyłącznie w ciasteczku `HttpOnly` (`Secure` w produkcji, `SameSite=Strict`, `Path=/auth`), niedostępnym dla skryptów strony; access token trzyma tylko w pamięci karty; aplikacja mobilna – w magazynie systemowym | `utils/refreshCookie.ts`, `routes/Auth.ts` |
| CSRF (podszycie się pod użytkownika z obcej strony) | `SameSite=Strict`, własny nagłówek `X-Client` (z obcej strony wymaga zgody CORS), odświeżanie i wylogowanie z ciasteczkiem tylko z nagłówkiem `Origin` z `CORS_ORIGINS` | `utils/refreshCookie.ts` |
| ataki przez przeglądarkę | nagłówki helmet (HSTS, nosniff, bez X-Powered-By), CORS tylko dla adresów z `CORS_ORIGINS` (z `credentials` dla ciasteczka sesji) | `app.ts` |
| rozpoznanie API | dokumentacja Swagger wyłączona w produkcji | `app.ts` |
| baza danych z internetu | PostgreSQL w Dockerze nasłuchuje tylko na `127.0.0.1` | `docker-compose.yml` |

Każdy próg można zmienić zmienną środowiskową (`RATE_LIMIT_API`, `RATE_LIMIT_AUTH`, `RATE_LIMIT_LOGIN_ACCOUNT`, `RATE_LIMIT_RESET_EMAIL`, `RATE_LIMIT_REGISTER`). Liczniki są w pamięci procesu – przy kilku instancjach serwera trzeba wspólnego magazynu (np. Redis). Testy: `test/api/security.test.ts`, `test/api/rateLimit.test.ts`, `test/api/production.test.ts`, `test/unit/security.test.ts`.

### Przed wdrożeniem na serwer

1. `NODE_ENV=production` – serwer nie wstanie ze słabymi (krótszymi niż 32 znaki) albo jednakowymi sekretami JWT.
2. Nowe sekrety: `openssl rand -hex 32` (osobno dla access i refresh), nowe hasło bazy i konta deweloperskiego – nie te z przykładu powyżej.
3. HTTPS przez reverse proxy (nginx / Caddy z certyfikatem Let's Encrypt), serwer API tylko na `127.0.0.1`, `TRUST_PROXY=1`.
4. `CORS_ORIGINS` z adresem wersji webowej. Wersja webowa i API muszą być w tej samej domenie (np. `ropesync.pl` i `api.ropesync.pl`) – ciasteczko sesji ma `SameSite=Strict` i przeglądarka nie wyśle go między różnymi domenami.
5. Kopie zapasowe bazy (`pg_dump`) i aktualizacje zależności (`npm audit`).

## Testy

```bash
npm test          # wszystkie testy (vitest)
npm run check     # sprawdzenie typów (tsc) + testy
npm run test:watch
```

Nie wymagają Dockera ani pliku `.env`. Każde uruchomienie startuje PostgreSQL w pamięci ([PGlite](https://pglite.dev)) wystawiony na porcie TCP, zakłada schemat (`db/schema.postgres.sql`), wykonuje migracje, seed (`db/seedData.ts`) i dodaje testową ściankę (`db/addGym.ts`) – dokładnie tak jak przy przygotowaniu bazy deweloperskiej. Backend łączy się z nią zwykłym sterownikiem `pg`, a testy odpytują API przez HTTP (supertest) bez otwierania portu (aplikacja w `app.ts`, serwer w `index.ts`).

| plik | zakres |
|---|---|
| `test/api/health.test.ts` | połączenie z bazą, 404, wymaganie tokenu |
| `test/api/auth.test.ts` | logowanie (zwykłe i deweloperskie konto), rejestracja i walidacja, odświeżanie, wylogowanie, niezależne sesje dwóch urządzeń, reset hasła (mail przechwycony) |
| `test/api/catalog.test.ts` | pełna i różnicowa synchronizacja katalogu, nagrobki usuniętych wierszy, zgodność ze starszą aplikacją, słowniki wycen i stylów |
| `test/api/routes.test.ts` | dodawanie dróg: deterministyczne ID, idempotencja, ścianki (tylko Sport), walidacja |
| `test/api/ascents.test.ts` | przejścia z timeline v2 i pomiarem, przejścia ręczne, reguła stylu (odpadnięcie/blok), odrzucenie starego formatu, idempotencja, jedna sesja = jedno przejście, odtworzenie po reinstalacji i usuwanie |
| `test/api/security.test.ts` | podrobione, wygasłe i źle podane tokeny, próby SQL injection i wzorców LIKE, za duże żądania, nieprawidłowe parametry, nagłówki bezpieczeństwa |
| `test/api/rateLimit.test.ts` | blokada konta po nieudanych logowaniach, limity resetu hasła i rejestracji |
| `test/api/users.test.ts` | profil innej osoby: dane publiczne bez e-maila, liczniki i stan obserwowania, statystyki z serwera, 404 |
| `test/api/rotation.test.ts` | rotacja refresh tokenów: nowa para przy każdym odświeżeniu, wykrycie wycieku (ponowne użycie), tolerancja na ponowienie, wylogowanie starszym tokenem |
| `test/api/webCookie.test.ts` | wersja webowa: refresh token tylko w ciasteczku HttpOnly (atrybuty, brak tokenu w treści), rotacja przez ciasteczko, odrzucenie obcego `Origin` (CSRF), wylogowanie usuwa ciasteczko, CORS z credentials, aplikacja mobilna bez zmian |
| `test/api/production.test.ts` | tryb produkcyjny: ukryta dokumentacja, CORS tylko z listy |
| `test/unit/*.test.ts` | walidacja timeline v2 i pomiaru, ID drogi (wspólny wektor z aplikacją), kolejność wycen, kontrola konfiguracji |

`TEST_VERBOSE=1 npm test` pokazuje wyjście seeda.
