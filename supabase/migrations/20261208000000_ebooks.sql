-- E-booky: licence pro každého kupujícího, knihovna v Můj PLENNY Klub, odkazy ke stažení z e-mailu.
-- Spustit v SQL Editoru (opakovatelné).
--
-- Jak to funguje:
-- 1) Stripe zaplacení → funkce stripe-webhook založí licenci (email + e-book) a pošle e-mail s odkazy a fakturou.
-- 2) Odkaz vede na funkci ebook-download?t=<token>&f=pdf|epub. Při prvním stažení vyrobí kopii
--    s vodoznakem (e-mail kupujícího + číslo objednávky), uloží ji do bucketu ebooks-wm a dál vrací jen ji.
-- 3) Knihovna v Můj PLENNY Klub volá my_library(): vrací licence podle e-mailu přihlášeného účtu,
--    takže nákup bez účtu se objeví sám, jakmile se člověk se stejným e-mailem přihlásí.

-- ── Katalog e-booků ─────────────────────────────────────────
create table if not exists public.ebooks (
  slug       text primary key,                 -- stejné id jako v košíku na webu (kniha-1, kniha-2)
  title      text not null,
  pdf_path   text,                             -- cesta v bucketu ebooks, např. tata-od-nuly-1/kniha.pdf
  epub_path  text,
  price      integer not null,                 -- v haléřích
  price_member integer,                        -- členská cena v haléřích
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.ebooks (slug, title, pdf_path, epub_path, price, price_member) values
  ('kniha-1', 'Táta od nuly: Rodičovství v pánském stylu', 'kniha-1/tata-od-nuly-rodicovstvi.pdf', 'kniha-1/tata-od-nuly-rodicovstvi.epub', 49000, 34900),
  ('kniha-2', 'Táta od nuly: První rok otcovství',         'kniha-2/tata-od-nuly-prvni-rok.pdf',    'kniha-2/tata-od-nuly-prvni-rok.epub',    49000, 34900)
on conflict (slug) do nothing;

-- ── Objednávky: souhlas s okamžitým dodáním a faktura ───────
alter table public.orders add column if not exists items text[] not null default '{}';
alter table public.orders add column if not exists consent_digital_at timestamptz;   -- zaškrtávátko v pokladně
alter table public.orders add column if not exists invoice_url text;
alter table public.orders add column if not exists delivered_at timestamptz;          -- e-mail s e-booky odeslán

-- ── Licence (= položka v knihovně) ──────────────────────────
create table if not exists public.ebook_licenses (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  email            citext not null,
  ebook            text not null references public.ebooks on update cascade,
  order_id         uuid references public.orders on delete set null,
  token            uuid not null unique default gen_random_uuid(),   -- tajný odkaz z e-mailu
  wm_pdf_path      text,                                             -- kopie s vodoznakem (bucket ebooks-wm)
  wm_epub_path     text,
  downloads        integer not null default 0,
  last_download_at timestamptz,
  revoked          boolean not null default false,                   -- např. po vrácení peněz
  unique (email, ebook)
);
create index if not exists ebook_licenses_email on public.ebook_licenses (email);

-- ── RLS: zavřené, zakladatelé vidí vše ──────────────────────
do $$
declare t text;
begin
  foreach t in array array['ebooks', 'ebook_licenses'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "admins all" on public.%I', t);
    execute format('create policy "admins all" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- ── Knihovna přihlášeného (podle e-mailu účtu) ──────────────
create or replace function public.my_library()
returns table (ebook text, title text, token uuid, bought_at timestamptz, has_pdf boolean, has_epub boolean)
language sql stable security definer set search_path = public as $$
  select l.ebook, e.title, l.token, l.created_at, e.pdf_path is not null, e.epub_path is not null
  from ebook_licenses l join ebooks e on e.slug = l.ebook
  where l.email = lower(auth.jwt() ->> 'email') and not l.revoked
  order by l.created_at desc;
$$;
revoke all on function public.my_library() from public, anon;
grant execute on function public.my_library() to authenticated;

-- ── Úložiště: originály a kopie s vodoznakem, obojí privátní ─
-- Bez pravidel pro anon/authenticated → číst a zapisovat smí jen funkce se service role.
insert into storage.buckets (id, name, public) values ('ebooks', 'ebooks', false) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('ebooks-wm', 'ebooks-wm', false) on conflict (id) do nothing;
