// PLENNY – doručení e-booků: licence, e-mail s odkazy, vodoznak.
// Tajné hodnoty (Edge Functions → Secrets): RESEND_API_KEY, MAIL_FROM (např. "PLENNY <ahoj@plenny.cz>"), SITE_URL.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";
import { PDFDocument, StandardFonts, rgb, degrees } from "npm:pdf-lib@1.17.1";
import JSZip from "npm:jszip@3.10.1";

const SITE = (Deno.env.get("SITE_URL") ?? "https://plenny.cz").replace(/\/$/, "");
const FN = `${Deno.env.get("SUPABASE_URL")}/functions/v1/ebook-download`;
export const isEbook = (id: string) => /^kniha-/.test(id);
export const dlUrl = (token: string, f: "pdf" | "epub") => `${FN}?t=${token}&f=${f}`;

/** Po zaplacení: založí licence a pošle e-mail. Volá se z stripe-webhook, je bezpečné ji volat opakovaně. */
export async function deliverEbooks(db: SupabaseClient, orderId: string, invoiceUrl?: string | null) {
  const { data: o } = await db.from("orders").select("id,email,items,status,delivered_at").eq("id", orderId).single();
  if (!o || o.status !== "paid" || !o.email) return;
  const slugs: string[] = (o.items ?? []).filter(isEbook);
  if (!slugs.length) return;
  if (invoiceUrl) await db.from("orders").update({ invoice_url: invoiceUrl }).eq("id", o.id);
  if (o.delivered_at) return; // e-mail už odešel (Stripe posílá události i vícekrát)

  const email = String(o.email).toLowerCase();
  await db.from("ebook_licenses").upsert(slugs.map((ebook) => ({ email, ebook, order_id: o.id })), { onConflict: "email,ebook", ignoreDuplicates: true });
  const { data: lic } = await db.from("ebook_licenses").select("token,ebook,ebooks(title,pdf_path,epub_path)").eq("email", email).in("ebook", slugs);
  if (!lic?.length) return;
  await sendMail(email, "Tvůj e-book od PLENNY je tady", mailHtml(lic as any[], invoiceUrl));
  await db.from("orders").update({ delivered_at: new Date().toISOString() }).eq("id", o.id);
}

async function sendMail(to: string, subject: string, html: string) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) { console.warn("RESEND_API_KEY chybí – e-mail neodeslán", to); return; }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("MAIL_FROM") ?? "PLENNY <ahoj@plenny.cz>", to, subject, html }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
function mailHtml(lic: { token: string; ebooks: { title: string; pdf_path: string | null; epub_path: string | null } }[], invoiceUrl?: string | null) {
  const btn = (href: string, label: string) =>
    `<a href="${href}" style="display:inline-block;background:#FFC400;color:#0B0F14;font-weight:700;text-decoration:none;padding:10px 18px;border-radius:99px;border:2px solid #0B0F14;margin:4px 6px 4px 0">${label}</a>`;
  const books = lic.map((l) => `
    <tr><td style="padding:16px 0;border-top:1px solid #E5E7EB">
      <b style="font-size:17px">${esc(l.ebooks.title)}</b><br>
      ${l.ebooks.pdf_path ? btn(dlUrl(l.token, "pdf"), "Stáhnout PDF") : ""}${l.ebooks.epub_path ? btn(dlUrl(l.token, "epub"), "Stáhnout EPUB") : ""}
    </td></tr>`).join("");
  return `<!DOCTYPE html><html lang="cs"><body style="margin:0;background:#F3F4F6;font-family:Arial,Helvetica,sans-serif;color:#0B0F14">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
  <table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:20px;border:2px solid #0B0F14" cellpadding="0" cellspacing="0">
   <tr><td style="padding:28px 28px 8px"><b style="font-size:22px;letter-spacing:.04em">PLENNY</b></td></tr>
   <tr><td style="padding:8px 28px">
    <h1 style="font-size:26px;margin:8px 0 12px">Díky, e-book je tvůj.</h1>
    <p style="font-size:16px;line-height:1.5;margin:0 0 8px">Stáhni si ho tady. PDF se hodí do počítače a k tisku, EPUB do čtečky a mobilu (Kindle ho přijme taky).</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${books}</table>
    <p style="font-size:14px;line-height:1.5;color:#4B5563;margin:16px 0 0">Odkazy platí napořád. Soubory jsou označené tvým e-mailem, tak je prosím nesdílej dál.</p>
    ${invoiceUrl ? `<p style="font-size:14px;margin:12px 0 0"><a href="${invoiceUrl}" style="color:#0B0F14">Faktura k objednávce</a></p>` : ""}
    <p style="font-size:14px;line-height:1.5;color:#4B5563;margin:16px 0 0">E-book máš i v <a href="${SITE}/#zona" style="color:#0B0F14">Knihovně v Můj PLENNY Klub</a>. Nemáš účet? Přihlas se stejným e-mailem a e-book tam najdeš.</p>
   </td></tr>
   <tr><td style="padding:24px 28px 28px;font-size:13px;color:#6B7280">PLENNY · O těhotenství v pánském stylu · <a href="${SITE}" style="color:#6B7280">plenny.cz</a></td></tr>
  </table></td></tr></table></body></html>`;
}

/** Vodoznak do PDF: drobný řádek dole na každé stránce + metadata. Jen ASCII (standardní font). */
export async function watermarkPdf(src: Uint8Array, email: string, orderNo: string) {
  const pdf = await PDFDocument.load(src, { updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const text = `Licence pro ${email} - objednavka ${orderNo} - plenny.cz`;
  for (const page of pdf.getPages()) {
    const { width } = page.getSize();
    const size = 7, w = font.widthOfTextAtSize(text, size);
    page.drawText(text, { x: (width - w) / 2, y: 14, size, font, color: rgb(0.55, 0.55, 0.55) });
  }
  const first = pdf.getPages()[0];
  if (first) first.drawText(`Licence: ${email}`, { x: 10, y: 60, size: 6, font, color: rgb(0.8, 0.8, 0.8), rotate: degrees(90) });
  pdf.setSubject(`Licence pro ${email}, objednavka ${orderNo}`);
  pdf.setKeywords([`licence:${email}`, `order:${orderNo}`]);
  return await pdf.save();
}

/** Vodoznak do EPUB: dc:rights v OPF + řádek na konci každé kapitoly. */
export async function watermarkEpub(src: Uint8Array, email: string, orderNo: string) {
  const zip = await JSZip.loadAsync(src);
  const note = `Licence pro ${esc(email)} · objednávka ${esc(orderNo)} · plenny.cz`;
  for (const name of Object.keys(zip.files)) {
    const f = zip.files[name];
    if (f.dir) continue;
    if (/\.opf$/i.test(name)) {
      let x = await f.async("string");
      if (!x.includes("<dc:rights>")) x = x.replace(/<\/metadata>/i, `<dc:rights>${note}</dc:rights></metadata>`);
      zip.file(name, x);
    } else if (/\.x?html?$/i.test(name) && !/nav\.x?html$/i.test(name)) {
      const x = await f.async("string");
      zip.file(name, x.replace(/<\/body>/i, `<p style="font-size:0.6em;color:#999;text-align:center;margin-top:2em">${note}</p></body>`));
    }
  }
  // mimetype musí zůstat první a nekomprimovaný
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  return await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", mimeType: "application/epub+zip" });
}
