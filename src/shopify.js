// Accès à l'API Admin GraphQL de Shopify (côté serveur uniquement).
import { splitLines } from "./pricing.js";

export class ShopifyError extends Error {
  constructor(message, details) { super(message); this.details = details; }
}

export function createShopifyClient(cfg, fetchImpl = globalThis.fetch) {
  let cached = cfg.adminToken ? { token: cfg.adminToken, exp: Infinity } : null;

  // Jeton : soit un jeton Admin fixe, soit l'échange "client credentials" d'une app du Dev Dashboard.
  async function token() {
    if (cached && cached.exp > Date.now()) return cached.token;
    const res = await fetchImpl(`https://${cfg.shopDomain}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: cfg.clientId, client_secret: cfg.clientSecret }),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      const err = (t.match(/"error(?:_description)?"\s*:\s*"([^"]{0,200})"/) || [])[1] || "";
      throw new ShopifyError(`Échec d'obtention du jeton Shopify (${res.status}) ${err}`.trim());
    }
    const j = await res.json();
    cached = { token: j.access_token, exp: Date.now() + Math.max(60, (j.expires_in || 3600) - 120) * 1000 };
    return cached.token;
  }

  async function gql(query, variables) {
    const res = await fetchImpl(`https://${cfg.shopDomain}/admin/api/${cfg.apiVersion}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await token() },
      body: JSON.stringify({ query, variables }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.errors) throw new ShopifyError(`Erreur API Shopify (${res.status})`, j.errors || j);
    return j.data;
  }

  async function getVariant(variantId) {
    const d = await gql(
      `query($id: ID!) { productVariant(id: $id) { id title price availableForSale sku
        product { id title handle status packs: metafield(namespace: "mhd", key: "cod_packs") { value } } } }`,
      { id: variantId },
    );
    return d.productVariant;
  }

  async function findRecentDuplicate({ phoneE164, variantId, minutes, tag }) {
    const since = new Date(Date.now() - minutes * 60000).toISOString();
    const d = await gql(
      `query($q: String!) { orders(first: 25, query: $q, sortKey: CREATED_AT, reverse: true) {
        nodes { id name createdAt totalPriceSet { shopMoney { amount } } customAttributes { key value } } } }`,
      { q: `tag:'${tag}' created_at:>='${since}'` },
    );
    return (d.orders?.nodes || []).find((o) => {
      const a = Object.fromEntries((o.customAttributes || []).map((x) => [x.key, x.value]));
      return a["Téléphone"] === phoneE164 && a["Variante ID"] === variantId;
    }) || null;
  }

  async function createCodOrder({ input, variant, pricing, tag, city, test }) {
    const [firstName, ...rest] = input.name.split(" ");
    const lastName = rest.join(" ") || "-";
    const address = { firstName, lastName, address1: input.address, city, countryCode: "NE", phone: input.phone.e164 };
    const money = (amount) => ({ shopMoney: { amount: String(amount), currencyCode: "XOF" } });
    const lineItems = splitLines(pricing.subtotal, input.quantity).map((l) => ({
      variantId: variant.id, quantity: l.qty, priceSet: money(l.unit), requiresShipping: true,
    }));
    const note = [
      "Commande COD (paiement à la livraison)",
      `Téléphone : ${input.phone.display}`,
      `Quartier / repère : ${input.address}`,
      pricing.isPack ? `Pack : ${input.quantity} (${pricing.packLabel || "prix pack"})` : `Quantité : ${input.quantity}`,
    ].join("\n");
    const order = {
      currency: "XOF",
      financialStatus: "PENDING",
      lineItems,
      shippingAddress: address,
      billingAddress: address,
      phone: input.phone.e164,
      note,
      tags: [tag, "A-confirmer"],
      sourceName: "mhd-cod-form",
      customAttributes: [
        { key: "Téléphone", value: input.phone.e164 },
        { key: "Quartier / repère", value: input.address },
        { key: "Variante ID", value: variant.id },
        ...(input.eventId ? [{ key: "Meta eventID", value: input.eventId }] : []),
      ],
      shippingLines: [{ title: `Livraison ${city}`, code: "COD", priceSet: money(pricing.deliveryFee) }],
      ...(test ? { test: true } : {}),
    };
    const d = await gql(
      `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
        orderCreate(order: $order, options: $options) {
          order { id name legacyResourceId displayFinancialStatus totalPriceSet { shopMoney { amount currencyCode } } tags }
          userErrors { field message } } }`,
      { order, options: { inventoryBehaviour: "DECREMENT_IGNORING_POLICY", sendReceipt: false, sendFulfillmentReceipt: false } },
    );
    const r = d.orderCreate;
    if (r.userErrors?.length) throw new ShopifyError("Shopify a refusé la commande", r.userErrors);
    return r.order;
  }

  return { gql, getVariant, findRecentDuplicate, createCodOrder };
}
