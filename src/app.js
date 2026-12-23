// API Express : POST /api/cod-order
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { validateOrderInput } from "./validate.js";
import { parsePacks, computeTotal, formatFcfa } from "./pricing.js";
import { sendCapiPurchase } from "./meta.js";

class TtlMap {
  constructor(ms) { this.ms = ms; this.m = new Map(); }
  get(k) { const e = this.m.get(k); if (!e) return undefined; if (e.exp < Date.now()) { this.m.delete(k); return undefined; } return e.v; }
  set(k, v) { this.m.set(k, { v, exp: Date.now() + this.ms }); if (this.m.size > 5000) this.m.delete(this.m.keys().next().value); }
}

const legacyId = (gid) => String(gid).split("/").pop();

// Empêche qu'une cellule soit lue comme une formule (=, +, -, @).
export const sheetSafe = (v) => { const s = String(v ?? ""); return /^[=+\-@]/.test(s) ? `'${s}` : s; };

export function niameyDate(d = new Date()) {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Niamey", dateStyle: "short", timeStyle: "short" }).format(d);
}

export function buildWhatsappUrl(number, o) {
  if (!number) return null;
  const lines = [
    "Bonjour MHD COLLECTION 👋",
    `Je confirme ma commande ${o.orderName} :`,
    `• Produit : ${o.product}`,
    `• Quantité : ${o.quantity}`,
    `• Total : ${formatFcfa(o.total)} (paiement à la livraison)`,
    `• Nom : ${o.name}`,
    `• Téléphone : ${o.phone}`,
    `• Quartier / repère : ${o.address}`,
  ];
  return `https://wa.me/${number}?text=${encodeURIComponent(lines.join("\n"))}`;
}

export function originAllowed(cfg, origin) {
  if (!origin) return false;
  if (cfg.allowedOrigins.includes(origin)) return true;
  return cfg.allowShopifyPreview && /^https:\/\/[a-z0-9-]+\.shopifypreview\.com$/.test(origin);
}

export function createApp({ cfg, shopify, sheets, fetchImpl = globalThis.fetch, log = console }) {
  const app = express();
  app.set("trust proxy", /^\d+$/.test(cfg.trustProxy) ? Number(cfg.trustProxy) : cfg.trustProxy);
  app.disable("x-powered-by");

  const recent = new TtlMap(cfg.duplicateWindowMin * 60000); // téléphone + variante -> commande
  const idem = new TtlMap(30 * 60000); // clé d'idempotence -> réponse (anti double clic / renvoi réseau)

  const corsMw = cors({
    origin: (origin, cb) => cb(null, originAllowed(cfg, origin)),
    methods: ["POST", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
    maxAge: 600,
  });

  app.get("/api/health", async (req, res) => {
    const out = { ok: true, sheets: sheets.enabled };
    if (req.query.check === "shopify") {
      // Diagnostic sans secret : dit seulement si Shopify répond et pourquoi pas.
      try {
        const d = await shopify.gql("{ shop { name currencyCode } currentAppInstallation { accessScopes { handle } } }");
        out.shopify = { ok: true, shop: d.shop?.name, currency: d.shop?.currencyCode, scopes: (d.currentAppInstallation?.accessScopes || []).map((x) => x.handle) };
        if (req.query.variant) {
          try { const v = await shopify.getVariant(`gid://shopify/ProductVariant/${String(req.query.variant).replace(/\D/g, "")}`); out.variant = v ? { ok: true, price: v.price, status: v.product.status } : { ok: false, reason: "introuvable" }; }
          catch (e) { out.variant = { ok: false, reason: e.message, details: e.details ? JSON.stringify(e.details).slice(0, 300) : undefined }; }
        }
      } catch (e) {
        out.shopify = { ok: false, reason: e.message, details: e.details ? JSON.stringify(e.details).slice(0, 300) : undefined };
      }
    }
    res.json(out);
  });

  const limiter = rateLimit({
    windowMs: cfg.rateLimitWindowMin * 60000,
    limit: cfg.rateLimitMax,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { ok: false, code: "RATE_LIMIT", message: "Trop de tentatives. Réessayez dans quelques minutes ou contactez-nous sur WhatsApp." },
  });

  app.options("/api/cod-order", corsMw);
  app.post("/api/cod-order", corsMw, (req, res, next) => {
    // Refuse les appels qui ne viennent pas de la boutique (le navigateur envoie toujours Origin en POST cross-site).
    if (!originAllowed(cfg, req.get("origin"))) return res.status(403).json({ ok: false, code: "FORBIDDEN_ORIGIN", message: "Origine non autorisée." });
    next();
  }, limiter, express.json({ limit: "8kb" }), async (req, res) => {
    const v = validateOrderInput(req.body, { maxQuantity: cfg.maxQuantity });
    if (!v.ok) return res.status(422).json({ ok: false, code: "INVALID", errors: v.errors, message: "Vérifiez les champs en rouge." });
    const input = v.value;

    if (input.idempotencyKey) {
      const prev = idem.get(input.idempotencyKey);
      if (prev) return res.status(prev.status).json(prev.body);
    }
    const remember = (status, body) => { if (input.idempotencyKey) idem.set(input.idempotencyKey, { status, body }); return res.status(status).json(body); };

    try {
      const variant = await shopify.getVariant(input.variantId);
      if (!variant || (variant.product.status !== "ACTIVE" && !cfg.testMode))
        return res.status(404).json({ ok: false, code: "NOT_FOUND", message: "Ce produit n'est plus disponible." });
      if (!variant.availableForSale && !cfg.testMode)
        return res.status(409).json({ ok: false, code: "SOLD_OUT", message: "Ce produit est en rupture de stock." });

      const pricing = computeTotal({
        unitPrice: variant.price, quantity: input.quantity,
        packs: parsePacks(variant.product.packs?.value), deliveryFee: cfg.deliveryFee,
      });
      const productLabel = variant.title && variant.title !== "Default Title" ? `${variant.product.title} – ${variant.title}` : variant.product.title;

      // Anti-doublon : même téléphone + même variante dans la fenêtre (mémoire puis Shopify, utile en serverless).
      const dupKey = `${input.phone.e164}|${variant.id}`;
      let dup = recent.get(dupKey);
      if (!dup) {
        try {
          const o = await shopify.findRecentDuplicate({ phoneE164: input.phone.e164, variantId: variant.id, minutes: cfg.duplicateWindowMin, tag: cfg.orderTag });
          if (o) dup = { orderName: o.name, total: Math.round(Number(o.totalPriceSet.shopMoney.amount)) };
        } catch (e) { log.warn("Vérification des doublons Shopify impossible :", e.message); }
      }
      if (dup && dup.orderName === "(en cours)") {
        return res.status(409).json({ ok: false, code: "IN_PROGRESS", message: "Votre commande est déjà en cours d'envoi, patientez quelques secondes." });
      }
      if (dup) {
        return remember(409, {
          ok: false, code: "DUPLICATE", orderName: dup.orderName,
          message: `Vous avez déjà commandé ce produit il y a quelques minutes (commande ${dup.orderName}). Nous allons vous appeler pour confirmer.`,
          whatsappUrl: buildWhatsappUrl(cfg.whatsappNumber, { orderName: dup.orderName, product: productLabel, quantity: input.quantity, total: dup.total ?? pricing.total, name: input.name, phone: input.phone.display, address: input.address }),
        });
      }
      recent.set(dupKey, { orderName: "(en cours)", total: pricing.total }); // bloque un 2e envoi simultané

      let order;
      try {
        order = await shopify.createCodOrder({ input, variant, pricing, tag: cfg.orderTag, city: cfg.deliveryCity, test: cfg.testMode });
      } catch (e) {
        recent.m.delete(dupKey);
        throw e;
      }
      recent.set(dupKey, { orderName: order.name, total: pricing.total });

      const summary = { orderName: order.name, product: productLabel, quantity: input.quantity, total: pricing.total, name: input.name, phone: input.phone.display, address: input.address };

      let sheet = "skipped";
      try {
        const r = await sheets.appendRow([
          niameyDate(), order.name, sheetSafe(input.name), sheetSafe(input.phone.display), sheetSafe(input.address),
          sheetSafe(productLabel), input.quantity, pricing.total, "À confirmer",
        ]);
        sheet = r.skipped ? "skipped" : "ok";
      } catch (e) { sheet = "error"; log.error("Google Sheets :", e.message); }

      const contentIds = [legacyId(variant.id)];
      sendCapiPurchase(cfg, {
        eventId: input.eventId, value: pricing.total, contentIds, phoneE164: input.phone.e164,
        ip: req.ip, userAgent: req.get("user-agent"), fbp: input.fbp, fbc: input.fbc, url: input.pageUrl,
      }, fetchImpl).catch((e) => log.warn("Meta CAPI :", e.message));

      return remember(201, {
        ok: true,
        orderId: order.id,
        orderNumber: order.legacyResourceId,
        orderName: order.name,
        total: pricing.total,
        totalFormatted: formatFcfa(pricing.total),
        currency: "XOF",
        quantity: input.quantity,
        product: productLabel,
        contentIds,
        eventId: input.eventId || null,
        whatsappUrl: buildWhatsappUrl(cfg.whatsappNumber, summary),
        sheet,
      });
    } catch (e) {
      log.error("Commande COD :", e.message, e.details ? JSON.stringify(e.details) : "");
      return res.status(502).json({ ok: false, code: "SERVER", reason: e.message, details: e.details ? JSON.stringify(e.details).slice(0, 400) : undefined, message: "La commande n'a pas pu être enregistrée. Réessayez ou écrivez-nous sur WhatsApp." });
    }
  });

  app.use((err, _req, res, _next) => {
    if (err?.type === "entity.parse.failed" || err?.type === "entity.too.large")
      return res.status(400).json({ ok: false, code: "BAD_REQUEST", message: "Requête invalide." });
    return res.status(500).json({ ok: false, code: "SERVER", message: "Erreur serveur." });
  });

  return app;
}
