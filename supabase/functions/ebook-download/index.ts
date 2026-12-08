// PLENNY – stažení e-booku z e-mailu nebo z Knihovny: ebook-download?t=<token>&f=pdf|epub
// Při prvním stažení vyrobí kopii s vodoznakem (bucket ebooks-wm), pak už vrací jen ji.
// Odpověď: přesměrování na podepsaný odkaz platný 5 minut.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { watermarkEpub, watermarkPdf } from "../_shared/ebooks.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const UUID = /^[0-9a-f-]{36}$/i;
const page = (msg: string, status: number) =>
  new Response(`<!DOCTYPE html><html lang="cs"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PLENNY</title><body style="font-family:Arial,sans-serif;max-width:480px;margin:15vh auto;padding:0 20px"><h1>PLENNY</h1><p>${msg}</p><p>Napiš nám na ahoj@plenny.cz a pošleme ti nový odkaz.</p></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } });

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const t = u.searchParams.get("t") ?? "", f = u.searchParams.get("f") === "epub" ? "epub" : "pdf";
  if (!UUID.test(t)) return page("Odkaz ke stažení není platný.", 400);

  const { data: l } = await db.from("ebook_licenses")
    .select("id,email,order_id,revoked,downloads,wm_pdf_path,wm_epub_path,ebooks(slug,pdf_path,epub_path)")
    .eq("token", t).single();
  if (!l || l.revoked) return page("Tenhle odkaz už neplatí.", 404);
  const book = l.ebooks as unknown as { slug: string; pdf_path: string | null; epub_path: string | null };
  const master = f === "pdf" ? book.pdf_path : book.epub_path;
  if (!master) return page("Tenhle formát zatím nemáme.", 404);

  let wm = f === "pdf" ? l.wm_pdf_path : l.wm_epub_path;
  try {
    if (!wm) {
      const { data: blob, error } = await db.storage.from("ebooks").download(master);
      if (error || !blob) throw error ?? new Error("master missing");
      const src = new Uint8Array(await blob.arrayBuffer());
      const orderNo = (l.order_id ?? l.id).slice(0, 8).toUpperCase();
      const out = f === "pdf" ? await watermarkPdf(src, l.email, orderNo) : await watermarkEpub(src, l.email, orderNo);
      wm = `${l.id}/${book.slug}.${f}`;
      const { error: upErr } = await db.storage.from("ebooks-wm").upload(wm, out, {
        upsert: true, contentType: f === "pdf" ? "application/pdf" : "application/epub+zip",
      });
      if (upErr) throw upErr;
      await db.from("ebook_licenses").update(f === "pdf" ? { wm_pdf_path: wm } : { wm_epub_path: wm }).eq("id", l.id);
    }
    const name = `${book.slug}.${f}`;
    const { data: s, error: sErr } = await db.storage.from("ebooks-wm").createSignedUrl(wm, 300, { download: name });
    if (sErr || !s) throw sErr;
    await db.from("ebook_licenses").update({ downloads: (l.downloads ?? 0) + 1, last_download_at: new Date().toISOString() }).eq("id", l.id);
    return Response.redirect(s.signedUrl, 302);
  } catch (e) {
    console.error(e);
    return page("Stažení se nepovedlo. Zkus to prosím za chvíli znovu.", 500);
  }
});
