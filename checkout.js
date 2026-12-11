// Crea una sessione di pagamento Stripe Checkout. Prezzi e totali sono ricalcolati qui, mai fidandosi del browser.
// Richiede la variabile d'ambiente STRIPE_SECRET_KEY (impostata in Netlify, non nel codice).

const CATALOGO = {
  genziana: { nome: "Genziana Aurora", f: [["20 cl", 9], ["50 cl", 15], ["100 cl", 20]] },
  lepino:   { nome: "Amaro Lepino", f: [["20 cl", 9], ["50 cl", 18], ["100 cl", 23]] },
  marrone:  { nome: "Amaro al Marrone Segnino", f: [["Bottiglia", 23]] },
  carciofo: { nome: "Amaro al Carciofo di Sezze", f: [["20 cl", 9], ["50 cl", 18]] },
  ratafia:  { nome: "Ratafia Tradizionale", f: [["20 cl", 9], ["50 cl", 18]] },
  alloro:   { nome: "Liquore all'Alloro", f: [["20 cl", 9], ["50 cl", 18]] },
  oliva:    { nome: "Liquore alle Olive Itrana", f: [["20 cl", 9], ["50 cl", 18]] }
};
const COUPON = { codice: "AURORA20", percento: 20, scadenza: "2026-12-31T23:59:59" };
const SPEDIZIONE = { costo: 7, gratisSopra: 100 };

const json = (code, obj) => ({ statusCode: code, headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) });

async function stripe(path, params) {
  const res = await fetch("https://api.stripe.com/v1/" + path, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.STRIPE_SECRET_KEY,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams(params).toString()
  });
  const data = await res.json();
  if (!res.ok) throw new Error((data.error && data.error.message) || "Errore Stripe");
  return data;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Metodo non consentito" });
  if (!process.env.STRIPE_SECRET_KEY) return json(500, { error: "Pagamento non configurato" });

  let d;
  try { d = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Richiesta non valida" }); }

  const params = {};
  let subtotale = 0, n = 0;
  for (const it of d.items || []) {
    const [id, i] = String(it.k).split("|");
    const prod = CATALOGO[id], fmt = prod && prod.f[+i], q = Math.floor(+it.q);
    if (!fmt || !(q > 0) || q > 99) return json(400, { error: "Carrello non valido" });
    params[`line_items[${n}][quantity]`] = q;
    params[`line_items[${n}][price_data][currency]`] = "eur";
    params[`line_items[${n}][price_data][unit_amount]`] = fmt[1] * 100;
    params[`line_items[${n}][price_data][product_data][name]`] = `${prod.nome} ${fmt[0]}`;
    subtotale += fmt[1] * q;
    n++;
  }
  if (!n) return json(400, { error: "Carrello vuoto" });

  let netto = subtotale;
  try {
    const scontoValido = String(d.coupon || "").toUpperCase() === COUPON.codice && new Date() <= new Date(COUPON.scadenza);
    if (scontoValido) {
      const c = await stripe("coupons", { percent_off: COUPON.percento, duration: "once", name: COUPON.codice });
      params["discounts[0][coupon]"] = c.id;
      netto = Math.round(subtotale * (100 - COUPON.percento)) / 100;
    }

    const spedizione = netto >= SPEDIZIONE.gratisSopra ? 0 : SPEDIZIONE.costo;
    params["shipping_options[0][shipping_rate_data][type]"] = "fixed_amount";
    params["shipping_options[0][shipping_rate_data][display_name]"] = spedizione ? "Spedizione" : "Spedizione gratuita";
    params["shipping_options[0][shipping_rate_data][fixed_amount][amount]"] = spedizione * 100;
    params["shipping_options[0][shipping_rate_data][fixed_amount][currency]"] = "eur";

    const origin = event.headers.origin || `https://${event.headers.host}`;
    params.mode = "payment";
    params.locale = "it";
    params.success_url = origin + "/?pagamento=ok";
    params.cancel_url = origin + "/?pagamento=annullato";
    if (d.email) params.customer_email = String(d.email).slice(0, 200);
    params["metadata[nome]"] = String(d.nome || "").slice(0, 200);
    params["metadata[codice_fiscale]"] = String(d.codice_fiscale || "").slice(0, 16);

    const s = await stripe("checkout/sessions", params);
    return json(200, { url: s.url });
  } catch (e) {
    return json(502, { error: e.message });
  }
};
