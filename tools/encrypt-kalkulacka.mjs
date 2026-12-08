// Zašifruje business kalkulačku (admin-src/kalkulacka.html) do admin/kalkulacka.enc.json.
// Stejný klíč jako administrace (Supabase → admin_secrets → bundle_key). Použití:
//   ADMIN_BUNDLE_KEY='…base64…' node tools/encrypt-kalkulacka.mjs
// Složka admin-src/ se na GitHub nenahrává (.gitignore).
import { readFileSync, writeFileSync } from "node:fs";
import { webcrypto as crypto } from "node:crypto";

const raw = Buffer.from(process.env.ADMIN_BUNDLE_KEY || "", "base64");
if (raw.length !== 32) { console.error("Nastav ADMIN_BUNDLE_KEY (32 bajtů v base64)."); process.exit(1); }
const html = readFileSync(new URL("../admin-src/kalkulacka.html", import.meta.url), "utf8");
const iv = crypto.getRandomValues(new Uint8Array(12));
const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt"]);
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(html)));
const b64 = u => Buffer.from(u).toString("base64");
writeFileSync(new URL("../admin/kalkulacka.enc.json", import.meta.url), JSON.stringify({ v: 2, iv: b64(iv), ct: b64(ct) }));
console.log("Hotovo: admin/kalkulacka.enc.json");
