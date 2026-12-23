// Ajout d'une ligne dans Google Sheets avec un compte de service (JWT RS256, sans dépendance externe).
import crypto from "node:crypto";

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function parseServiceAccount(raw) {
  if (!raw) return null;
  let txt = raw.trim();
  if (!txt.startsWith("{")) txt = Buffer.from(txt, "base64").toString("utf8"); // accepte le JSON encodé en base64
  const sa = JSON.parse(txt);
  if (!sa.client_email || !sa.private_key) throw new Error("Compte de service Google incomplet");
  return { email: sa.client_email, key: sa.private_key.replace(/\\n/g, "\n") };
}

// Méthode simple : un script Google Apps Script publié en "application web" reçoit la ligne.
function createWebhookClient(cfg, fetchImpl) {
  return {
    enabled: true,
    async appendRow(values) {
      const res = await fetchImpl(cfg.sheetsWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ token: cfg.sheetsWebhookToken, values }),
        redirect: "follow",
      });
      const txt = await res.text().catch(() => "");
      if (!res.ok || !/"ok"\s*:\s*true/.test(txt)) throw new Error(`Script Google Sheets en échec (${res.status}) ${txt.slice(0, 120)}`);
      return { ok: true };
    },
  };
}

export function createSheetsClient(cfg, fetchImpl = globalThis.fetch) {
  if (cfg.sheetsWebhookUrl) return createWebhookClient(cfg, fetchImpl);
  const sa = cfg.googleServiceAccount ? parseServiceAccount(cfg.googleServiceAccount) : null;
  const enabled = Boolean(sa && cfg.sheetId);
  let cached = null;

  async function accessToken() {
    if (cached && cached.exp > Date.now()) return cached.token;
    const now = Math.floor(Date.now() / 1000);
    const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = b64url(JSON.stringify({
      iss: sa.email, scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
    }));
    const sig = b64url(crypto.createSign("RSA-SHA256").update(`${header}.${claims}`).sign(sa.key));
    const res = await fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${header}.${claims}.${sig}` }),
    });
    if (!res.ok) throw new Error(`Jeton Google refusé (${res.status})`);
    const j = await res.json();
    cached = { token: j.access_token, exp: Date.now() + ((j.expires_in || 3600) - 120) * 1000 };
    return cached.token;
  }

  async function appendRow(values) {
    if (!enabled) return { skipped: true };
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cfg.sheetId)}/values/${encodeURIComponent(cfg.sheetRange)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await accessToken()}` },
      body: JSON.stringify({ values: [values] }),
    });
    if (!res.ok) throw new Error(`Google Sheets a refusé l'ajout (${res.status})`);
    return { ok: true };
  }

  return { enabled, appendRow };
}
