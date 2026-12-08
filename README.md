# PLENNY

**O těhotenství v pánském stylu.** Web pro muže o těhotenství, porodu a prvních týdnech s miminkem – praktické rady, Cage (anonymní zpovědi), dotazník „Zjisti svůj tátovský styl“ a Klub.

## Struktura

Statický web bez build kroku, běží na GitHub Pages.

| Soubor | Obsah |
|---|---|
| `index.html` | Celý web PLENNY (jednostránková aplikace – HTML, CSS i JS v jednom souboru) |
| `assets/img/` | Favicon a ikona pro iOS |
| `favicon.ico` | Favicon pro starší prohlížeče |
| `admin/` | Administrace (používá `assets/css/style.css`) |
| `supabase/` | Backend – databáze a funkce |

Předchozí vícestránkový web (Kuvalo / Pivo & Pleny) je v historii gitu, poslední verze je commit `fd80db0`.

## Co je potřeba napojit (TODO)

- Newsletter a registrace – napojit na Supabase / e-mailový nástroj.
- Cage – odesílání příspěvků do moderace.
- Platby Klubu (Stripe) – až po založení firmy.
- Doména a e-maily `@plenny.cz`.

## Lokální náhled

```bash
python3 -m http.server 8000
# otevři http://localhost:8000
```

## Administrace

`/admin/` – přihlašovací stránka a zašifrovaná administrace (finanční model, tarify, náklady).
Čitelný zdroj je v `admin-src/` (na GitHub se nenahrává). Po úpravě zašifruj znovu:

```bash
ADMIN_BUNDLE_KEY='…base64…' node tools/encrypt-admin.mjs
```

### Business kalkulačka

V administraci vpravo dole je tlačítko **Business kalkulačka** (nebo `/admin/#kalkulacka`).
Je to samostatný zašifrovaný soubor `admin/kalkulacka.enc.json`, data ukládá do Supabase
(tabulka `scenarios`, řádek `pipeline`). Čitelný zdroj je `admin-src/kalkulacka.html`.
Po úpravě zašifruj stejným klíčem:

```bash
ADMIN_BUNDLE_KEY='…base64…' node tools/encrypt-kalkulacka.mjs
```

Pozor: jde o šifrování obsahu ve statickém webu, ne o serverové přihlášení. Pro skutečná data členů bude potřeba backend.

## Backend (Supabase)

Projekt `pivo-a-pleny` (EU). Web volá jen veřejné databázové funkce s klíčem `anon` z `assets/js/config.js`; tabulky jsou zavřené pravidly RLS a vidí je jen zakladatelé (tabulka `admins`).

| Co | Kde |
| --- | --- |
| Schéma, RLS, funkce | `supabase/migrations/` (spustit v SQL Editoru, je opakovatelné) |
| Newsletter | `subscribe_newsletter()` → tabulka `newsletter` |
| Registrace do Klubu | `register_member()` → `members` |
| Honest Cage | `submit_confession()`, `cage_wall()`, `cage_react()` → `confessions` |
| Platby | Edge Functions `create-checkout` a `stripe-webhook` → `orders`, stav v `members` |
| Administrace | `admin/` – přihlášení přes Supabase Auth, aplikace se odemkne klíčem z `admin_secrets` |

### E-booky (doručení po zaplacení)

Migrace `20261208000000_ebooks.sql`, funkce `ebook-download` a `_shared/ebooks.ts`.

1. Po zaplacení (`stripe-webhook`) se založí licence (e-mail + e-book) a odejde e-mail s odkazy na PDF a EPUB a s fakturou ze Stripe.
2. Odkaz `functions/v1/ebook-download?t=<token>&f=pdf|epub` platí napořád. Při prvním stažení vyrobí kopii s vodoznakem
   (e-mail kupujícího a číslo objednávky – dole na každé stránce PDF, na konci kapitol EPUB a v metadatech) a uloží ji do bucketu `ebooks-wm`.
3. Knihovna v Můj PLENNY Klub volá `my_library()` – licence se párují podle e-mailu účtu, takže nákup bez účtu se objeví sám po přihlášení.
4. V pokladně je povinné zaškrtávátko „Chci e-book hned po zaplacení“ (souhlas s okamžitým dodáním a ztrátou práva na odstoupení do 14 dnů); `create-checkout` bez něj objednávku nezaloží a čas souhlasu ukládá do `orders.consent_digital_at`.

Nastavení: nahrát originály do privátního bucketu `ebooks` (cesty podle tabulky `ebooks`), v Secrets doplnit `RESEND_API_KEY`, `MAIL_FROM` a `SITE_URL`,
nasadit `supabase functions deploy ebook-download stripe-webhook create-checkout`. Doladit s účetní: DPH u e-knih a náležitosti faktury (případně napojit Fakturoid místo faktury ze Stripe).

Platby se na webu zapnou přepínačem `payments: true` v `assets/js/config.js`, až budou v Supabase (Edge Functions → Secrets) nastavené `STRIPE_SECRET_KEY` a `STRIPE_WEBHOOK_SECRET`.
