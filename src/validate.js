// Validation des champs du formulaire COD (Niamey, Niger).

// Niger : indicatif +227, numéros à 8 chiffres.
// Mobiles : 7x, 8x, 9x (Airtel, Moov, Zamani, Niger Telecoms) ; fixes : 20.
export function normalizeNigerPhone(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  let d = String(raw).replace(/[\s.\-()/]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  if (d.startsWith("00")) d = d.slice(2);
  if (!/^\d+$/.test(d)) return null;
  if (d.length === 11 && d.startsWith("227")) d = d.slice(3);
  if (d.length !== 8) return null;
  if (!/^(7[0-9]|8[0-9]|9[0-9]|20)\d{6}$/.test(d)) return null;
  return { e164: `+227${d}`, local: d, display: `+227 ${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, 6)} ${d.slice(6, 8)}` };
}

function cleanText(v, max) {
  if (typeof v !== "string") return "";
  // retire les caractères de contrôle et réduit les espaces
  return v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function parseVariantId(v) {
  const s = String(v ?? "");
  const m = s.match(/^(?:gid:\/\/shopify\/ProductVariant\/)?(\d{1,20})$/);
  return m ? `gid://shopify/ProductVariant/${m[1]}` : null;
}

export function validateOrderInput(body, { maxQuantity = 10 } = {}) {
  const errors = {};
  const b = body && typeof body === "object" ? body : {};

  // pot de miel anti-robot : un humain ne remplit jamais ce champ caché
  if (b.website) errors._bot = "Requête refusée.";

  const name = cleanText(b.name, 80);
  if (name.length < 3 || !/\p{L}/u.test(name)) errors.name = "Indiquez votre nom complet.";

  const phone = normalizeNigerPhone(b.phone);
  if (!phone) errors.phone = "Numéro invalide : 8 chiffres, ex. 90 12 34 56.";

  const address = cleanText(b.address, 160);
  if (address.length < 3) errors.address = "Indiquez votre quartier et un repère.";

  const variantId = parseVariantId(b.variantId);
  if (!variantId) errors.variantId = "Produit invalide.";

  const quantity = Number(b.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxQuantity)
    errors.quantity = `Quantité entre 1 et ${maxQuantity}.`;

  const idempotencyKey = cleanText(b.idempotencyKey, 64);
  if (idempotencyKey && !/^[A-Za-z0-9_-]{8,64}$/.test(idempotencyKey)) errors.idempotencyKey = "Clé invalide.";

  const eventId = cleanText(b.eventId, 64);
  if (eventId && !/^[A-Za-z0-9_.-]{8,64}$/.test(eventId)) errors.eventId = "eventId invalide.";

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    value: {
      name, phone, address, variantId, quantity, idempotencyKey, eventId,
      fbp: cleanText(b.fbp, 120), fbc: cleanText(b.fbc, 200), pageUrl: cleanText(b.pageUrl, 300),
    },
  };
}
