import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { normalizeNigerPhone, validateOrderInput } from "../src/validate.js";
import { parsePacks, computeTotal, splitLines, formatFcfa } from "../src/pricing.js";
import { createApp, sheetSafe, originAllowed } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createShopifyClient } from "../src/shopify.js";
import { createSheetsClient } from "../src/sheets.js";

const ORIGIN = "https://akt0wm-tf.myshopify.com";
const VARIANT = "gid://shopify/ProductVariant/111";

test("téléphone Niger", () => {
  assert.equal(normalizeNigerPhone("90 12 34 56").e164, "+22790123456");
  assert.equal(normalizeNigerPhone("+227 96-12-34-56").e164, "+22796123456");
  assert.equal(normalizeNigerPhone("0022788123456").e164, "+22788123456");
  assert.equal(normalizeNigerPhone("22774123456").e164, "+22774123456");
  assert.equal(normalizeNigerPhone("20 73 12 34").e164, "+22720731234");
  assert.equal(normalizeNigerPhone("1234567"), null);
  assert.equal(normalizeNigerPhone("50123456"), null);
  assert.equal(normalizeNigerPhone("+33612345678"), null);
  assert.equal(normalizeNigerPhone("abc"), null);
});

test("validation des champs", () => {
  const ok = validateOrderInput({ name: "Awa Issa", phone: "90123456", address: "Plateau, près de la pharmacie", variantId: "111", quantity: 2 });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.variantId, VARIANT);
  const bad = validateOrderInput({ name: "A", phone: "12", address: "", variantId: "x", quantity: 0, website: "spam" });
  assert.equal(bad.ok, false);
  for (const k of ["name", "phone", "address", "variantId", "quantity", "_bot"]) assert.ok(bad.errors[k], k);
  assert.equal(validateOrderInput({ name: "Awa", phone: "90123456", address: "Plateau", variantId: "1", quantity: 11 }).errors.quantity !== undefined, true);
});

test("prix : packs et lignes", () => {
  const packs = parsePacks('[{"qty":2,"price":27000,"label":"Duo"},{"qty":1,"price":15000},{"qty":2,"price":1},{"qty":0,"price":5}]');
  assert.deepEqual(packs.map((p) => p.qty), [1, 2]);
  assert.equal(computeTotal({ unitPrice: "15000.00", quantity: 2, packs }).total, 27000);
  assert.equal(computeTotal({ unitPrice: "15000.00", quantity: 3, packs }).total, 45000);
  assert.equal(computeTotal({ unitPrice: "15000", quantity: 1, packs: [], deliveryFee: 1000 }).total, 16000);
  assert.deepEqual(splitLines(27000, 2), [{ qty: 2, unit: 13500 }]);
  assert.deepEqual(splitLines(38000, 3), [{ qty: 2, unit: 12666 }, { qty: 1, unit: 12668 }]);
  for (const [s, q] of [[38000, 3], [10001, 7], [5, 1]]) assert.equal(splitLines(s, q).reduce((a, l) => a + l.qty * l.unit, 0), s);
  assert.equal(formatFcfa(27000), "27 000 FCFA");
  assert.equal(parsePacks("pas du json").length, 0);
});

test("sécurité des cellules et origines", () => {
  assert.equal(sheetSafe("=HYPERLINK()"), "'=HYPERLINK()");
  assert.equal(sheetSafe("+227 90"), "'+227 90");
  const cfg = loadConfig({ ALLOWED_ORIGINS: ORIGIN, ALLOW_SHOPIFY_PREVIEW: "true" });
  assert.equal(originAllowed(cfg, ORIGIN), true);
  assert.equal(originAllowed(cfg, "https://abc123.shopifypreview.com"), true);
  assert.equal(originAllowed(cfg, "https://evil.com"), false);
  assert.equal(originAllowed(cfg, "https://x.shopifypreview.com.evil.com"), false);
  assert.equal(originAllowed({ ...cfg, allowShopifyPreview: false }, "https://abc.shopifypreview.com"), false);
});

// ---------- tests HTTP avec Shopify et Sheets simulés ----------
function fakes({ dupFromShopify = null, sheetFails = false, packs = null, status = "ACTIVE" } = {}) {
  const calls = { orders: [], rows: [] };
  let n = 1000;
  const shopify = {
    getVariant: async (id) => id === VARIANT ? {
      id: VARIANT, title: "Default Title", price: "15000.00", availableForSale: true,
      product: { id: "gid://shopify/Product/9", title: "Green Mask Stick", status, packs: packs ? { value: packs } : null },
    } : null,
    findRecentDuplicate: async () => dupFromShopify,
    createCodOrder: async (args) => { calls.orders.push(args); n += 1; return { id: `gid://shopify/Order/${n}`, name: `#${n}`, legacyResourceId: String(n) }; },
  };
  const sheets = { enabled: true, appendRow: async (row) => { if (sheetFails) throw new Error("boom"); calls.rows.push(row); return { ok: true }; } };
  return { shopify, sheets, calls };
}

async function withServer(env, f, run) {
  const cfg = loadConfig({ SHOPIFY_STORE_DOMAIN: "x.myshopify.com", SHOPIFY_ADMIN_TOKEN: "t", ALLOWED_ORIGINS: ORIGIN, WHATSAPP_NUMBER: "22790000000", ...env });
  const silent = { warn() {}, error() {}, log() {} };
  const app = createApp({ cfg, shopify: f.shopify, sheets: f.sheets, fetchImpl: async () => ({ ok: true }), log: silent });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try { await run(base); } finally { srv.close(); }
}

const post = (base, body, origin = ORIGIN) => fetch(`${base}/api/cod-order`, {
  method: "POST", headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body),
});
const good = (extra = {}) => ({ name: "Awa Issa", phone: "90 12 34 56", address: "Koira Kano, derrière la mosquée", variantId: "111", quantity: 2, ...extra });

test("commande réussie : prix serveur, Sheets, WhatsApp", async () => {
  const f = fakes({ packs: '[{"qty":2,"price":27000,"label":"Duo"}]' });
  await withServer({}, f, async (base) => {
    const r = await post(base, good({ price: 1, total: 1, eventId: "evt_12345678" }));
    assert.equal(r.status, 201);
    assert.equal(r.headers.get("access-control-allow-origin"), ORIGIN);
    const j = await r.json();
    assert.equal(j.ok, true);
    assert.equal(j.total, 27000); // le prix envoyé par le navigateur est ignoré
    assert.equal(j.orderName, "#1001");
    assert.equal(j.eventId, "evt_12345678");
    assert.deepEqual(j.contentIds, ["111"]);
    assert.match(j.whatsappUrl, /^https:\/\/wa\.me\/22790000000\?text=/);
    assert.match(decodeURIComponent(j.whatsappUrl), /27 000 FCFA/);
    assert.equal(j.sheet, "ok");
    assert.equal(f.calls.orders[0].pricing.total, 27000);
    assert.equal(f.calls.orders[0].tag, "COD-MHD");
    const row = f.calls.rows[0];
    assert.equal(row[1], "#1001");
    assert.equal(row[3], "'+227 90 12 34 56");
    assert.equal(row[7], 27000);
    assert.equal(row[8], "À confirmer");
  });
});

test("champs invalides -> 422", async () => {
  const f = fakes();
  await withServer({}, f, async (base) => {
    const r = await post(base, good({ phone: "123" }));
    assert.equal(r.status, 422);
    assert.ok((await r.json()).errors.phone);
    assert.equal(f.calls.orders.length, 0);
  });
});

test("origine non autorisée -> 403, aucune commande", async () => {
  const f = fakes();
  await withServer({}, f, async (base) => {
    assert.equal((await post(base, good(), "https://evil.com")).status, 403);
    assert.equal((await post(base, good(), null)).status, 403);
    assert.equal(f.calls.orders.length, 0);
  });
});

test("preflight CORS", async () => {
  await withServer({}, fakes(), async (base) => {
    const r = await fetch(`${base}/api/cod-order`, { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" } });
    assert.equal(r.headers.get("access-control-allow-origin"), ORIGIN);
    const r2 = await fetch(`${base}/api/cod-order`, { method: "OPTIONS", headers: { Origin: "https://evil.com", "Access-Control-Request-Method": "POST" } });
    assert.equal(r2.headers.get("access-control-allow-origin"), null);
  });
});

test("doublon même téléphone + produit -> 409", async () => {
  const f = fakes();
  await withServer({}, f, async (base) => {
    assert.equal((await post(base, good())).status, 201);
    const r = await post(base, good({ phone: "+22790123456" }));
    assert.equal(r.status, 409);
    const j = await r.json();
    assert.equal(j.code, "DUPLICATE");
    assert.equal(j.orderName, "#1001");
    assert.equal(f.calls.orders.length, 1);
    assert.equal((await post(base, good({ phone: "91123456" }))).status, 201); // autre client : accepté
  });
});

test("doublon trouvé dans Shopify (serveur redémarré) -> 409", async () => {
  const f = fakes({ dupFromShopify: { name: "#0999", totalPriceSet: { shopMoney: { amount: "30000.0" } } } });
  await withServer({}, f, async (base) => {
    const r = await post(base, good());
    assert.equal(r.status, 409);
    assert.equal((await r.json()).orderName, "#0999");
    assert.equal(f.calls.orders.length, 0);
  });
});

test("double clic : même clé d'idempotence -> même réponse, une seule commande", async () => {
  const f = fakes();
  await withServer({}, f, async (base) => {
    const body = good({ idempotencyKey: "k_abcdef123456" });
    const [a, b] = await Promise.all([post(base, body), post(base, body)]);
    const statuses = [a.status, b.status].sort();
    assert.equal(f.calls.orders.length, 1);
    assert.ok(statuses.includes(201));
    const c = await post(base, body);
    assert.equal(c.status, 201);
    assert.equal((await c.json()).orderName, "#1001");
  });
});

test("Google Sheets en panne : la commande reste créée", async () => {
  const f = fakes({ sheetFails: true });
  await withServer({}, f, async (base) => {
    const r = await post(base, good());
    assert.equal(r.status, 201);
    assert.equal((await r.json()).sheet, "error");
  });
});

test("produit brouillon refusé hors mode test", async () => {
  await withServer({}, fakes({ status: "DRAFT" }), async (base) => assert.equal((await post(base, good())).status, 404));
  await withServer({ COD_TEST_MODE: "true" }, fakes({ status: "DRAFT" }), async (base) => assert.equal((await post(base, good())).status, 201));
});

test("limitation par IP", async () => {
  const f = fakes();
  await withServer({ RATE_LIMIT_MAX: "3" }, f, async (base) => {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await post(base, good({ phone: `9${i}123456` }))).status);
    assert.deepEqual(codes, [201, 201, 201, 429, 429]);
  });
});

test("JSON invalide -> 400", async () => {
  await withServer({}, fakes(), async (base) => {
    const r = await fetch(`${base}/api/cod-order`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: "{oops" });
    assert.equal(r.status, 400);
  });
});

// ---------- clients réels avec réseau simulé ----------
test("client Shopify : jeton client_credentials + orderCreate bien formé", async () => {
  const reqs = [];
  const fetchImpl = async (url, opts) => {
    reqs.push({ url, opts });
    if (url.endsWith("/admin/oauth/access_token")) return { ok: true, text: async () => "", json: async () => ({ access_token: "tok", expires_in: 86399 }) };
    const body = JSON.parse(opts.body);
    if (body.query.includes("orderCreate")) return { ok: true, json: async () => ({ data: { orderCreate: { order: { id: "gid://shopify/Order/5", name: "#1005", legacyResourceId: "5" }, userErrors: [] } } }) };
    return { ok: true, json: async () => ({ data: {} }) };
  };
  const cfg = loadConfig({ SHOPIFY_STORE_DOMAIN: "akt0wm-tf.myshopify.com", SHOPIFY_CLIENT_ID: "id", SHOPIFY_CLIENT_SECRET: "sec" });
  const c = createShopifyClient(cfg, fetchImpl);
  const input = validateOrderInput(good({ quantity: 3, eventId: "evt_12345678" })).value;
  const o = await c.createCodOrder({ input, variant: { id: VARIANT }, pricing: computeTotal({ unitPrice: 15000, quantity: 3, packs: [{ qty: 3, price: 38000 }] }), tag: "COD-MHD", city: "Niamey" });
  assert.equal(o.name, "#1005");
  assert.equal(reqs[0].url, "https://akt0wm-tf.myshopify.com/admin/oauth/access_token");
  const call = reqs[1];
  assert.equal(call.opts.headers["X-Shopify-Access-Token"], "tok");
  const vars = JSON.parse(call.opts.body).variables;
  assert.equal(vars.order.financialStatus, "PENDING");
  assert.deepEqual(vars.order.tags, ["COD-MHD", "A-confirmer"]);
  assert.equal(vars.order.shippingAddress.countryCode, "NE");
  assert.equal(vars.order.phone, "+22790123456");
  assert.match(vars.order.note, /Quartier \/ repère : Koira Kano/);
  assert.equal(vars.order.lineItems.reduce((a, l) => a + l.quantity * Number(l.priceSet.shopMoney.amount), 0), 38000);
  assert.equal(vars.options.sendReceipt, false);
  await c.createCodOrder({ input, variant: { id: VARIANT }, pricing: computeTotal({ unitPrice: 15000, quantity: 3 }), tag: "COD-MHD", city: "Niamey" });
  assert.equal(reqs.filter((r) => r.url.endsWith("access_token")).length, 1); // jeton mis en cache
});

test("client Google Sheets : JWT signé et ajout de ligne", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = JSON.stringify({ client_email: "cod@projet.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  const reqs = [];
  const fetchImpl = async (url, opts) => {
    reqs.push({ url, opts });
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { ok: true, json: async () => ({ access_token: "gtok", expires_in: 3600 }) };
    return { ok: true, json: async () => ({}) };
  };
  const cfg = loadConfig({ GOOGLE_SHEET_ID: "SHEET123", GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(sa).toString("base64") });
  const s = createSheetsClient(cfg, fetchImpl);
  assert.equal(s.enabled, true);
  await s.appendRow(["a", "b"]);
  const jwt = new URLSearchParams(reqs[0].opts.body).get("assertion");
  const [h, p, sig] = jwt.split(".");
  assert.ok(crypto.createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(sig, "base64url")));
  assert.equal(JSON.parse(Buffer.from(p, "base64url")).scope, "https://www.googleapis.com/auth/spreadsheets");
  assert.match(reqs[1].url, /spreadsheets\/SHEET123\/values\/Commandes!A%3AI:append/);
  assert.equal(reqs[1].opts.headers.Authorization, "Bearer gtok");
  assert.deepEqual(JSON.parse(reqs[1].opts.body).values, [["a", "b"]]);
  assert.equal(createSheetsClient(loadConfig({}), fetchImpl).enabled, false);
});

test("client Google Sheets : script web (Apps Script)", async () => {
  const reqs = [];
  const fetchImpl = async (url, opts) => { reqs.push({ url, opts }); return { ok: true, text: async () => '{"ok":true}' }; };
  const s = createSheetsClient(loadConfig({ GOOGLE_SHEETS_WEBHOOK_URL: "https://script.google.com/macros/s/X/exec", GOOGLE_SHEETS_WEBHOOK_TOKEN: "tok123" }), fetchImpl);
  assert.equal(s.enabled, true);
  await s.appendRow(["a", 2]);
  assert.equal(reqs[0].url, "https://script.google.com/macros/s/X/exec");
  assert.deepEqual(JSON.parse(reqs[0].opts.body), { token: "tok123", values: ["a", 2] });
  const bad = createSheetsClient(loadConfig({ GOOGLE_SHEETS_WEBHOOK_URL: "https://x" }), async () => ({ ok: true, text: async () => '{"ok":false}' }));
  await assert.rejects(() => bad.appendRow(["a"]));
});
