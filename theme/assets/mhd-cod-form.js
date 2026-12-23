/* Formulaire COD MHD – aucune clé secrète ici : le navigateur envoie seulement la variante, la quantité et les coordonnées.
   Le serveur recalcule le prix et crée la commande Shopify. */
(() => {
  if (window.__mhdCodLoaded) return;
  window.__mhdCodLoaded = true;

  const DUP_MINUTES = 10;
  const fcfa = (n) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f")} FCFA`;
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);
  const cookie = (n) => (document.cookie.match(new RegExp(`(?:^|; )${n}=([^;]*)`)) || [])[1] || "";

  // Même règle que le serveur : 8 chiffres, mobiles 7x/8x/9x ou fixe 20, préfixe +227 / 00227 facultatif.
  function normalizePhone(raw) {
    let d = String(raw || "").replace(/[\s.\-()/]/g, "");
    if (d.startsWith("+")) d = d.slice(1);
    if (d.startsWith("00")) d = d.slice(2);
    if (!/^\d+$/.test(d)) return null;
    if (d.length === 11 && d.startsWith("227")) d = d.slice(3);
    if (d.length !== 8 || !/^(7\d|8\d|9\d|20)\d{6}$/.test(d)) return null;
    return `+227${d}`;
  }

  function initMetaPixel(id) {
    if (!id || typeof window.fbq === "function") return;
    /* eslint-disable */
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
    /* eslint-enable */
    window.fbq("init", id);
    window.fbq("track", "PageView");
  }

  function firePurchase(res) {
    if (!res || !res.eventId) return;
    const fired = store.get("mhd_cod_fired") || [];
    if (fired.includes(res.eventId)) return; // jamais deux fois le même achat
    if (typeof window.fbq === "function") {
      window.fbq("track", "Purchase", { value: res.total, currency: "XOF", content_ids: res.contentIds, content_type: "product", num_items: res.quantity }, { eventID: res.eventId });
    }
    store.set("mhd_cod_fired", [...fired.slice(-30), res.eventId]);
  }

  function setup(root) {
    if (root.dataset.ready) return;
    root.dataset.ready = "1";
    const api = root.dataset.api;
    const max = Math.max(1, Number(root.dataset.max) || 3);
    const variants = JSON.parse(root.querySelector("[data-mhd-cod-variants]")?.textContent || "[]");
    let packs = [];
    try { packs = JSON.parse(root.querySelector("[data-mhd-cod-packs]")?.textContent || "[]") || []; } catch {}
    if (!Array.isArray(packs)) packs = [];

    const form = root.querySelector("[data-mhd-cod-form]");
    const list = root.querySelector("[data-mhd-cod-packs-list]");
    const totalEl = root.querySelector("[data-mhd-cod-total]");
    const submit = root.querySelector("[data-mhd-cod-submit]");
    const alertEl = root.querySelector("[data-mhd-cod-alert]");
    const done = root.querySelector("[data-mhd-cod-done]");
    const shell = root.querySelector("[data-mhd-cod-shell]");
    const variantInput = form.elements.variantId;
    let sending = false;
    let attempt = null; // { sig, key } : même clé si le client renvoie exactement la même commande

    initMetaPixel(root.dataset.pixel);

    const variant = () => variants.find((v) => String(v.id) === String(variantInput.value)) || variants[0];
    const priceFor = (q) => {
      const p = packs.find((x) => Number(x.qty) === q && Number(x.price) > 0);
      return p ? { total: Math.round(Number(p.price)), label: p.label || "" } : { total: variant().price * q, label: "" };
    };

    function renderPacks() {
      const checked = Number(form.elements.quantity?.value) || 1;
      list.querySelectorAll(".mhd-cod__pack").forEach((n) => n.remove());
      for (let q = 1; q <= max; q++) {
        const p = priceFor(q);
        const saving = variant().price * q - p.total;
        const label = document.createElement("label");
        label.className = "mhd-cod__pack";
        label.innerHTML = `<input type="radio" name="quantity" value="${q}"><span class="mhd-cod__pack-name"></span><span class="mhd-cod__pack-price"></span>`;
        label.querySelector("input").checked = q === checked;
        const name = label.querySelector(".mhd-cod__pack-name");
        name.textContent = p.label || (q === 1 ? "1 article" : `${q} articles`);
        if (saving > 0) { const s = document.createElement("span"); s.className = "mhd-cod__pack-save"; s.textContent = `-${fcfa(saving)}`; name.append(s); }
        label.querySelector(".mhd-cod__pack-price").textContent = fcfa(p.total);
        list.append(label);
      }
      updateTotal();
    }
    function updateTotal() {
      const q = Number(form.elements.quantity?.value) || 1;
      totalEl.textContent = fcfa(priceFor(q).total);
      const v = variant();
      submit.disabled = !v || !v.available;
      if (v && !v.available) showAlert("Cette option est en rupture de stock.");
    }

    // Changement de variante dans le sélecteur du thème Horizon.
    document.addEventListener("variant:update", (e) => {
      const id = e.detail?.resource?.id;
      if (!id || !variants.some((v) => String(v.id) === String(id))) return;
      variantInput.value = id;
      hideAlert();
      renderPacks();
    });
    form.addEventListener("change", (e) => { if (e.target.name === "quantity") updateTotal(); });

    function showAlert(msg, waUrl) {
      alertEl.textContent = msg;
      if (waUrl) {
        const a = document.createElement("a");
        a.href = waUrl; a.target = "_blank"; a.rel = "noopener"; a.textContent = " Écrire sur WhatsApp";
        alertEl.append(a);
      }
      alertEl.hidden = false;
    }
    function hideAlert() { alertEl.hidden = true; alertEl.textContent = ""; }
    function fieldError(name, msg) {
      const err = (shell || root).querySelector(`[data-err="${name}"]`);
      if (!err) return;
      err.textContent = msg || "";
      err.closest(".mhd-cod__field")?.classList.toggle("is-invalid", Boolean(msg));
    }

    function validate() {
      const data = {
        name: form.elements.name.value.trim().replace(/\s+/g, " "),
        phone: form.elements.phone.value,
        address: form.elements.address.value.trim().replace(/\s+/g, " "),
        variantId: String(variantInput.value),
        quantity: Number(form.elements.quantity?.value) || 1,
        website: form.elements.website.value,
      };
      const errs = {};
      if (data.name.length < 3 || !/\p{L}/u.test(data.name)) errs.name = "Indiquez votre nom complet.";
      const phone = normalizePhone(data.phone);
      if (!phone) errs.phone = "Numéro invalide : 8 chiffres, ex. 90 12 34 56.";
      if (data.address.length < 3) errs.address = "Indiquez votre quartier et un repère.";
      ["name", "phone", "address"].forEach((k) => fieldError(k, errs[k]));
      return { ok: !Object.keys(errs).length, data: { ...data, phone: phone || data.phone }, errs };
    }

    function showDone(res) {
      form.hidden = true;
      done.hidden = false;
      done.querySelector("[data-done-name]").textContent = res.orderName || "";
      done.querySelector("[data-done-product]").textContent = res.product || root.dataset.productTitle;
      done.querySelector("[data-done-qty]").textContent = res.quantity;
      done.querySelector("[data-done-total]").textContent = res.totalFormatted || fcfa(res.total);
      const wa = done.querySelector("[data-done-wa]");
      if (res.whatsappUrl) { wa.href = res.whatsappUrl; wa.hidden = false; }
      done.focus();
      done.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (sending) return; // anti double clic
      hideAlert();
      const { ok, data, errs } = validate();
      if (!ok) { form.elements[Object.keys(errs)[0]]?.focus(); return; }
      if (!api) { showAlert("Le formulaire n'est pas encore relié au serveur de commande."); return; }

      // Anti-doublon local : même téléphone + même produit il y a moins de 10 minutes.
      const dupKey = `mhd_cod_${data.phone}_${data.variantId}`;
      const prev = store.get(dupKey);
      if (prev && Date.now() - prev.at < DUP_MINUTES * 60000) {
        showAlert(`Vous avez déjà commandé ce produit il y a quelques minutes (commande ${prev.orderName}). Nous allons vous appeler.`, prev.whatsappUrl);
        return;
      }

      const sig = JSON.stringify([data.name, data.phone, data.address, data.variantId, data.quantity]);
      if (!attempt || attempt.sig !== sig) attempt = { sig, key: uid() };

      sending = true;
      submit.disabled = true;
      submit.setAttribute("aria-busy", "true");
      try {
        const r = await fetch(api, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...data, idempotencyKey: attempt.key, eventId: `mhd_${attempt.key}`, fbp: cookie("_fbp"), fbc: cookie("_fbc"), pageUrl: location.href.split("?")[0] }),
        });
        const res = await r.json().catch(() => ({}));
        if (r.ok && res.ok) {
          store.set(dupKey, { at: Date.now(), orderName: res.orderName, whatsappUrl: res.whatsappUrl });
          firePurchase(res); // uniquement après une vraie commande créée
          showDone(res);
          return;
        }
        if (res.errors) Object.entries(res.errors).forEach(([k, m]) => fieldError(k, m));
        showAlert(res.message || "La commande n'a pas pu être envoyée. Réessayez.", res.whatsappUrl);
      } catch {
        showAlert("Connexion impossible. Vérifiez votre internet puis réessayez.");
      } finally {
        sending = false;
        submit.removeAttribute("aria-busy");
        submit.disabled = !variant()?.available;
      }
    });

    // Mode fenêtre
    if (root.dataset.mode === "modal" && shell) {
      shell.setAttribute("data-modal", "");
      document.body.append(shell); // évite les problèmes de position dans la colonne collante
      const open = () => { shell.hidden = false; document.documentElement.style.overflow = "hidden"; form.elements.name.focus(); };
      const close = () => { shell.hidden = true; document.documentElement.style.overflow = ""; };
      root.querySelector("[data-mhd-cod-open]")?.addEventListener("click", open);
      shell.querySelector("[data-mhd-cod-close]")?.addEventListener("click", close);
      shell.addEventListener("click", (e) => { if (e.target === shell) close(); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !shell.hidden) close(); });
    }

    renderPacks();
  }

  const run = () => document.querySelectorAll("[data-mhd-cod]").forEach(setup);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run();
  document.addEventListener("shopify:section:load", run);
  document.addEventListener("shopify:block:select", run);
})();
