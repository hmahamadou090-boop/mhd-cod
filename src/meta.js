// Facultatif : envoi du même événement Purchase via l'API Conversions de Meta.
// Le même eventID que le Pixel navigateur permet à Meta de dédoublonner.
import crypto from "node:crypto";

const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");

export async function sendCapiPurchase(cfg, { eventId, value, contentIds, phoneE164, ip, userAgent, fbp, fbc, url }, fetchImpl = globalThis.fetch) {
  if (!cfg.metaPixelId || !cfg.metaCapiToken || !eventId) return { skipped: true };
  const payload = {
    data: [{
      event_name: "Purchase",
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      action_source: "website",
      event_source_url: url || undefined,
      user_data: {
        ph: [sha(phoneE164.replace(/\D/g, ""))],
        country: [sha("ne")],
        client_ip_address: ip || undefined,
        client_user_agent: userAgent || undefined,
        fbp: fbp || undefined,
        fbc: fbc || undefined,
      },
      custom_data: { currency: "XOF", value, content_ids: contentIds, content_type: "product" },
    }],
    ...(cfg.metaTestEventCode ? { test_event_code: cfg.metaTestEventCode } : {}),
  };
  const res = await fetchImpl(`https://graph.facebook.com/v21.0/${cfg.metaPixelId}/events?access_token=${encodeURIComponent(cfg.metaCapiToken)}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  return { ok: res.ok };
}
