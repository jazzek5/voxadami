# VOX Adami

Mobilna aplikacja **PWA** (Progressive Web App) wyświetlająca każdego dnia jedno wspólne hasło z bazy cytatów Adama — bez powtórek w całym cyklu 152 dni.

## Najważniejsze funkcje
- **Deterministyczna talia bez powtórek** — wszyscy koledzy widzą codziennie dokładnie to samo hasło, a żaden cytat nie powtórzy się przed wyczerpaniem całej puli.
- **Rytuał dziennego odkrywania** — dotknij pieczęci `VOX •`, aby odkryć hasło dnia (animacja, połysk 3D karty, haptyka i cząsteczki).
- **Generator karty graficznej PNG (1080×1350)** — jednym kliknięciem tworzysz gotowy obrazek do wysłania na WhatsAppa/Signal.
- **Kategorie z akcentami kolorystycznymi** — *Neurologia*, *Humor*, *Filozofia*, *Oddział*, *Relacje*.
- **Pełne PWA i tryb offline** — możliwość dodania aplikacji na ekran główny telefonu (iOS/Android).
- **Prywatność** — `noindex, nofollow` + `robots.txt` (dostęp dla osób z bezpośrednim linkiem).
- **Konta (Nick + 4-cyfrowy PIN)** — każdy użytkownik loguje się raz na urządzeniu i widzi wyłącznie własne dane (motyw, archiwum, ulubione, seria dni).
- **Propozycje nowych cytatów** — każdy kolega może wysłać nowy cytat z poziomu Profilu (zapis do Arkusza Google / JSON).

---

## 1. Wdrożenie na GitHub Pages (3 minuty)
1. Utwórz nowe repozytorium na GitHubie (np. `vox-adami`).
2. Wgraj wszystkie pliki projektu (`index.html`, `styles.css`, `quotes.js`, `card-generator.js`, `app.js`, `manifest.webmanifest`, `sw.js`, `robots.txt`, folder `icons/`, opcjonalnie `gas/Code.gs`).
3. Wejdź w **Settings → Pages**:
   - **Source**: *Deploy from a branch*
   - **Branch**: `main` / `/ (root)`
   - Kliknij **Save**.
4. Po ok. 1 minucie aplikacja będzie dostępna pod adresem `https://<twoj-nick>.github.io/<nazwa-repo>/`.

---

## 2. Konfiguracja chmury (Google Apps Script — 0 zł)
Dzięki temu dane użytkowników (motyw, ulubione, archiwum, seria) zapisują się na Twoim Dysku Google, a propozycje cytatów wpadają do osobnego arkusza:

1. Utwórz nowy **Arkusz Google** (np. `VOX Adami Backend`).
2. W menu wybierz **Rozszerzenia → Apps Script**.
3. Wklej zawartość pliku [gas/Code.gs](./gas/Code.gs) i zapisz (`Ctrl+S`).
4. Kliknij **Wdróż → Nowe wdrożenie**:
   - Typ: **Aplikacja internetowa**
   - Wykonaj jako: **Ja**
   - Kto ma dostęp: **Każdy**
   - Zatwierdź uprawnienia Google.
5. Skopiuj wygenerowany adres URL (kończy się na `/exec`).
6. Wklej go w pliku `app.js` w polu `CONFIG.apiUrl`:
   ```js
   const CONFIG = {
     epochDateUTC: Date.UTC(2026, 0, 1),
     deckSeedBase: 20260417,
     apiUrl: 'https://script.google.com/macros/s/TWOJ_ID/exec'
   };
   ```
7. Zrób `git push` — gotowe!

> **Uwaga:** Dopóki `CONFIG.apiUrl` jest puste, aplikacja działa w pełni lokalnie (w `localStorage`), a propozycje cytatów automatycznie zapisują się i pobierają jako plik `.json`.

---

## 3. Weryfikacja propozycji i dodawanie nowych cytatów
1. Otwórz swój Arkusz Google → zakładka **`Proposals`**.
   - Możesz też użyć menu **VOX Adami → Eksportuj oczekujące propozycje (JSON)**.
2. Kolumna `quotes_js_line` zawiera gotową linię w formacie `["Treść", "Kategoria"],`.
3. Otwórz plik `quotes.js` i dopisz ją na końcu tablicy `window.VOX_RAW_QUOTES`.
4. Zrób `git push` (przy zmianie zasobów warto podbić `CACHE_NAME` w `sw.js`, np. na `vox-adami-v2`, aby telefony odświeżyły bazę).
