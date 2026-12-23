// Calcul du total côté serveur. Le navigateur n'envoie que la variante et la quantité :
// le prix vient toujours de Shopify (prix de la variante + packs facultatifs du metafield mhd.cod_packs).

// Format du metafield produit mhd.cod_packs (type JSON), par exemple :
// [{"qty":1,"price":15000},{"qty":2,"price":27000,"label":"Pack duo"},{"qty":3,"price":38000}]
export function parsePacks(raw) {
  if (!raw) return [];
  let data = raw;
  if (typeof raw === "string") {
    try { data = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(data)) return [];
  const seen = new Set();
  return data
    .map((p) => ({ qty: Number(p?.qty), price: Number(p?.price), label: typeof p?.label === "string" ? p.label.slice(0, 40) : "" }))
    .filter((p) => Number.isInteger(p.qty) && p.qty >= 1 && p.qty <= 50 && Number.isFinite(p.price) && p.price > 0)
    .filter((p) => (seen.has(p.qty) ? false : (seen.add(p.qty), true)))
    .sort((a, b) => a.qty - b.qty);
}

// FCFA : pas de centimes, on arrondit à l'entier.
export function computeTotal({ unitPrice, quantity, packs = [], deliveryFee = 0 }) {
  const unit = Math.round(Number(unitPrice));
  if (!Number.isFinite(unit) || unit <= 0) throw new Error("Prix de la variante invalide");
  const pack = packs.find((p) => p.qty === quantity);
  const subtotal = pack ? Math.round(pack.price) : unit * quantity;
  const fee = Math.max(0, Math.round(deliveryFee));
  return { unit, subtotal, deliveryFee: fee, total: subtotal + fee, packLabel: pack?.label || "", isPack: Boolean(pack) };
}

// Répartit un sous-total sur des lignes à prix unitaire entier (Shopify XOF n'a pas de décimales).
export function splitLines(subtotal, quantity) {
  const base = Math.floor(subtotal / quantity);
  const rest = subtotal - base * quantity;
  const lines = [];
  if (quantity - 1 > 0 && rest > 0) lines.push({ qty: quantity - 1, unit: base }, { qty: 1, unit: base + rest });
  else if (rest > 0) lines.push({ qty: 1, unit: base + rest });
  else lines.push({ qty: quantity, unit: base });
  return lines;
}

export function formatFcfa(n) {
  return `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} FCFA`;
}
