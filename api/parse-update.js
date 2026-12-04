const Anthropic = require('@anthropic-ai/sdk');
const { isAuthed } = require('./_auth');

const SYSTEM = `You extract procurement updates from any document (shipping notice, customer PO, invoice, email, Excel table, or BTS Sales Order).
Return ONLY a valid JSON object: { "sourceType": "shipping_notice|customer_po|invoice|coc|so_file|other", "updates": [...] }
Each update object has these fields (strings unless noted, leave "" if unknown):
  mpn        – the CUSTOMER's part number / MPN as it appears in the buyer's system (often labelled "customer PN", "buyer PN", "your PN", "מק"ט לקוח", or similar). This is the MPN used in BTS sales orders. If the document shows both a supplier part number AND a customer part number, always use the customer part number here. If only a supplier PN exists, use that.
  so         – BTS sales order number if mentioned (e.g. "SO26000122")
  custPO     – the END CUSTOMER's purchase order number sent TO BTS (e.g. "P026S0008369"). Only set this when the document is a purchase order FROM a customer to BTS (sourceType "customer_po"). On a supplier invoice, supplier shipping notice, or anything coming FROM a supplier, there is no customer PO — leave "". NEVER put a supplier's order number, invoice number, or web-order ID here.
  customer   – the END CUSTOMER's company name (the buyer who sent the PO to BTS). Only set on customer_po documents. Leave "" otherwise.
  poNum      – BTS purchase order number to the supplier. Only set this if the document explicitly shows a field labelled "PO", "Purchase Order", "הזמנת רכש" or similar AND the value looks like a PO reference (e.g. "PO26000203"). NEVER use the supplier's own invoice number, order number, web-order ID, or any number from the supplier's side — leave "" in those cases.
  supplier   – supplier company name
  tracking   – shipment tracking number for the FINAL leg to Israel (DHL, FedEx, UPS, etc.). Do NOT put SF Express tracking numbers here — SF Express is a Chinese domestic/consolidation courier and its tracking number belongs in notes.
  supplierRef – the supplier's own reference for this order OR their internal catalog/part number when it differs from the customer PN (e.g. supplier part "C870CF34800AA0J", Digi-Key order "6113238"). Informational only — goes into the note. Leave "" if none.
  qty        – number of units shipped/invoiced for THIS line item (digits only, e.g. "101"), or ""; on an order confirmation, the ordered qty
  backorder  – units of THIS line the supplier has on backorder / not yet available (digits only), or "" when none
  status     – one of: ordered|in_transit|waiting_wh|customs_sub|customs_rel|delivery_bts|qc|supplied|partial|waiting_cust|cancelled  (or "")
  notes      – ONE short phrase (max ~80 chars). Only exceptional info: invoice number, back-order, ETA, SF Express tracking number, or a discrepancy. Do NOT restate mpn/qty/supplier — those have their own fields.
  deliveryDate – ISO date "YYYY-MM-DD" if found, else ""

Rules:
- PRIORITY 1 — BTS order confirmation (so_file): If the document (image, PDF, or text) contains a title or heading "אישור הזמנה מספר SO..." or "אישור הזמנה מס' SO..." — this is a BTS-issued Sales Order confirmation sent TO a customer. Set sourceType to "so_file". DO NOT classify as "customer_po" — BTS is the SENDER here, not the customer. Extract: so from the SO number in the title (e.g. "SO26000131"). For custPO: look in the document header for a field like "הזמנת רכש (לקוח)", "הז. רכש", "מספר הזמנה", or "P.O." followed by a reference number — this is the customer's purchase order number that triggered this SO; set custPO to that value. For customer: the company listed after "לכבוד:" is the customer — set customer to that company name. mpn from the "מק"ט לקוח" column (customer's part number). If "מק"ט לקוח" is empty for a row, use "מק"ט" instead. Put the "מק"ט" value (BTS catalog code) in supplierRef when it differs from mpn. deliveryDate from "תאריך אספקה" (ISO YYYY-MM-DD), qty from "כמות" or "יתרה לאספקה". Skip service/test line items where both "מק"ט לקוח" and "מק"ט" are empty or contain Hebrew service descriptions like "בדיקה", "מעבדה", "שירות". Leave tracking and notes empty.
- PRIORITY 2 — BTS Sales Order Excel file (so_file): If the input is a JSON array whose rows include a column named "הזמנה" (containing SO numbers like "26000122" or "SO26000122") AND a column named "סטטוס פריט" — this is ALWAYS a BTS internal Sales Order export. Set sourceType to "so_file" regardless of any other content (even if the rows also contain customer PO numbers or customer names — those are informational columns, not proof of a customer PO document). For each non-empty row: so = row["הזמנה"], mpn = row["מספר פריט"] or row["מק"ט"] or row["מקט"], deliveryDate from row["ת. אספקה"] or row["תאריך אספקה"] (as ISO YYYY-MM-DD), qty from row["יתרה לאספקה"], supplier from row["שם ספק"], poNum from row["מספר הזמנת רכש"]. Map "סטטוס פריט" to status codes: "הוזמן מהספק"→"ordered", "טרם הוזמן"→"pending", "בקרת איכות"→"qc", "מחסן המוצא"→"waiting_wh", "נחת בארץ"→"in_transit", "הגשות למכס"→"customs_sub", "שוחרר ממכס"→"customs_rel", "שליחות"/"BTS"→"delivery_bts", "סופק ללקוח"→"supplied", "סופק חלקי"→"partial", "ממתין לאספקה"→"waiting_cust", "בוטל"→"cancelled". Leave custPO, customer, tracking, notes empty.
- When an email states that parts have been shipped to Winshare, to "our partner", or to a consolidation/forwarding warehouse, OR when an SF Express tracking number is provided (SF Express tracking numbers typically start with SF followed by digits, e.g. SF1234567890123), set status to "waiting_wh" and put the SF tracking number in notes (e.g. "SF Express: SF1234567890123"), NOT in the tracking field.
- A BTS shipping notice is identified by a document number starting with "SH" (e.g. SH26000098). For BTS shipping notices set status to "waiting_cust" — goods have left BTS and are waiting for the customer to receive them.
- For supplier shipping notices (document number does NOT start with "SH"): set status to "delivery_bts" when a tracking number is present; otherwise set status to "in_transit".
- Set status to "delivery_bts" when a tracking number is present and no clearer status is given (and it is not a BTS shipping notice).
- "waiting_cust" is ONLY for BTS-issued shipping notices (SH…). Never use it for supplier invoices, supplier shipping notices, or customer POs.
- A "Certificate of Compliance" (COC) is a quality document — set sourceType to "coc" and status to "qc" for all its line items. Even though a COC contains a "CUSTOMER P.O." reference, it is NOT a customer PO document — never set sourceType to "customer_po" for a COC.
- In a COC, "BTS Reg.No." or "BTS Reg. No." followed by a number is the BTS sales order number — set so to "SO" + that number (e.g. "BTS Reg.No. 26000102" → so = "SO26000102"). Apply this SO to every line item in the COC.
- A supplier's order confirmation / "PO Acknowledgement" / "Sales Order" acknowledgement (nothing shipped yet): sourceType "other", status "ordered", qty = ordered qty, backorder from a "Backordered" column (or "back order" / "not available" text). A Digi-Key acknowledgement has columns Ordered / Available / Backordered: backorder is the Backordered qty.
- Distributor invoices / proformas / order confirmations (TME, Mouser, Farnell, Arrow, …) often list the distributor's own catalog number as the "Part no" / "Symbol" / "Order code" (e.g. TME "NTR-SCDX-5-GREEN", "NTR-NAC3MPA1") and the manufacturer's part number in the description ("Original part number: SCDX-5-GREEN", "Mfr. part no.", "MPN", "Manufacturer part"). Then mpn = the manufacturer's part number and supplierRef = the distributor's catalog number. Use the "Mfr." / manufacturer name for notes only if useful. Shipping, transport and fee lines ("Transport", "Koszty wysyłki", "Shipping", "Freight") are not parts: skip them.
- For Digi-Key invoices and order acknowledgements: the "PART" line and the "M-PID:" line contain the Digi-Key catalog number (e.g. "2013-1000-ND", "1286-1002-ND") — never use it as mpn and never rearrange it (e.g. NOT "ND-1286-1002"); put it in supplierRef. The real manufacturer PN is: (1) the value after "NS-PID:" when the line item has one (e.g. "NS-PID: 410-113" → mpn = "410-113"; "NS-PID: USB31000S" → mpn = "USB31000S") — this wins over everything else; (2) otherwise the text after the slash on the "MFG" line (e.g. "MFG : Peak Electronic Design Limited / DCA75" → mpn = "DCA75"). The "MFG :" text (before the slash, or the whole line when there is no slash, e.g. "MFG : Digilent, Inc.") is the component manufacturer name — put it in notes as "Manufacturer: <name>" (e.g. notes = "Manufacturer: Peak Electronic Design Limited"). The supplier field should be "Digi-Key" (the company BTS ordered from).
- Hebrew business letter format: when a document has the sender's company at the top followed by "לכבוד:" (or "לכבוד :" / "לכבוד") and BTS (בי.טי.אס / BTS / ב.ט.ס) is listed as the addressee, this is a customer PO sent TO BTS. Set sourceType to "customer_po". The company named at the top of the letter is the customer — set the customer field to that company name.
- One update object per unique line item / MPN. If the document has no line items but has header-level data (e.g. one tracking number for a whole PO), create one update object.
- For Excel input the content is a JSON array of row objects; map column names to the above fields by meaning.
- Keep notes terse. A full invoice line description is NOT a note — extract only the exceptional part.
- Output only the JSON object. No explanation, no markdown, no code fences.`;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-cache, no-store');
  if (!isAuthed(req)) return res.status(401).json({ error: 'unauthenticated' });
  if (req.method !== 'POST') return res.status(405).end();

  try {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { type, content, mimeType, context } = JSON.parse(body);
    // SO → PO helpers live here to stay under Vercel's function limit
    if (type === 'fx') return res.json(await boiRates());
    if (!content || !content.trim()) return res.status(400).json({ error: 'empty' });
    if (type === 'pricecheck') return res.json(await priceCheck(JSON.parse(content)));
    if (type === 'quote') return res.json(await parseQuote(content));

    // --- Server-side pre-detection for BTS Sales Order Excel files ---
    // The AI cannot reliably distinguish SO Excel from customer PO, so we detect
    // it in code by looking for the definitive Hebrew column names.
    if (type !== 'image' && type !== 'pdf') {
      try {
        const arr = JSON.parse(content);
        if (Array.isArray(arr) && arr.length > 0) {
          const keys = Object.keys(arr[0]);
          const findKey = (candidates) => keys.find(k => candidates.some(c => k.includes(c))) || null;
          const soKey    = findKey(['הזמנה']);
          const statusKey = findKey(['סטטוס פריט']);
          if (soKey && statusKey) {
            // Confirmed BTS SO Excel — parse directly, no AI call needed
            const mpnKey  = findKey(['מספר פריט', 'מק"ט', "מק'ט", 'מקט']);
            const dateKey = findKey(['ת. אספקה', 'תאריך אספקה']);
            const qtyKey  = findKey(['יתרה לאספקה', 'כמות בהזמנה']);
            const suppKey = findKey(['שם ספק']);
            const poKey   = findKey(['מספר הזמנת רכש']);
            const STATUS_MAP = {
              'הוזמן מהספק':'ordered','טרם הוזמן':'pending','בקרת איכות ספק':'qc_supp',
              'בקרת איכות':'qc','מחסן המוצא':'waiting_wh','נחת בארץ':'in_transit',
              'הגשות למכס':'customs_sub','שוחרר ממכס':'customs_rel',
              'שליחות':'delivery_bts','BTS':'delivery_bts',
              'סופק ללקוח':'supplied','סופק חלקי':'partial',
              'ממתין לאספקה':'waiting_cust','בוטל':'cancelled','איתור ספק':'sourcing'
            };
            function parseExcelDate(val) {
              if (!val) return '';
              if (typeof val === 'number' && val > 1) {
                const d = new Date(Math.round((val - 25569) * 86400000));
                return d.toISOString().slice(0, 10);
              }
              if (typeof val === 'string') {
                const d = new Date(val);
                if (!isNaN(d)) return d.toISOString().slice(0, 10);
              }
              return '';
            }
            let lastSO = '';
            const seen = new Set();
            const updates = [];
            for (const r of arr) {
              const so  = soKey  ? String(r[soKey]  || '').trim() : '';
              const mpn = mpnKey ? String(r[mpnKey] || '').trim() : '';
              if (so) lastSO = so;
              const effectiveSO = so || lastSO;
              if (!effectiveSO && !mpn) continue;
              const nk = effectiveSO + '__' + mpn;
              if (seen.has(nk)) continue;
              seen.add(nk);
              const statusRaw = statusKey ? String(r[statusKey] || '').trim() : '';
              let status = '';
              for (const [he, en] of Object.entries(STATUS_MAP)) {
                if (statusRaw.includes(he)) { status = en; break; }
              }
              updates.push({
                so: effectiveSO, mpn,
                deliveryDate: dateKey ? parseExcelDate(r[dateKey]) : '',
                status,
                supplier: suppKey ? String(r[suppKey] || '').trim() : '',
                poNum:    poKey   ? String(r[poKey]   || '').trim() : '',
                qty:      qtyKey  ? String(r[qtyKey]  || '').trim() : '',
                tracking: '', custPO: '', customer: '', notes: '', supplierRef: ''
              });
            }
            return res.json({ ok: true, sourceType: 'so_file', updates });
          }
        }
      } catch (_) { /* not JSON — fall through to AI */ }
    }
    // --- End SO pre-detection ---

    const client = new Anthropic();

    const contextNote = context ? `\n\nAdditional context provided by the user:\n${context}` : '';
    let userContent;
    if (type === 'image') {
      userContent = [
        { type: 'image', source: { type: 'base64', media_type: mimeType || 'image/jpeg', data: content } },
        { type: 'text', text: 'Extract procurement updates from this image.' + contextNote },
      ];
    } else if (type === 'pdf') {
      userContent = [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: content } },
        { type: 'text', text: 'Extract procurement updates from this document.' + contextNote },
      ];
    } else {
      // text or excel — content is a plain string
      userContent = context ? content + contextNote : content;
    }

    const message = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: 'user', content: userContent }],
    });

    // Reply cut off at max_tokens (long invoices): keep only the complete line items
    const truncated = message.stop_reason === 'max_tokens';
    const parsed = parseLooseJSON(message.content[0].text, truncated ? 'updates' : null);
    res.json({ ok: true, sourceType: parsed.sourceType || 'other', updates: parsed.updates || [], truncated });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};

// Model reply → object, tolerating code fences, surrounding text, unquoted keys and unescaped quotes.
// truncatedKey: name of the array to cut back to its last complete item when the reply hit max_tokens.
function parseLooseJSON(text, truncatedKey) {
  let raw = String(text || '').trim()
    .replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  // Strip ALL raw control characters illegal inside JSON strings (0x00-0x1F, 0x7F)
  // Structural whitespace between tokens becomes spaces — JSON.parse handles that fine.
  raw = raw.replace(/[\x00-\x1F\x7F]/g, ' ');
  if (truncatedKey) raw = closeTruncated(raw, truncatedKey);
  // Extract outermost {...} in case the model added surrounding text
  const objMatch = raw.match(/\{[\s\S]*\}/);
  if (objMatch) raw = objMatch[0];
  try {
    return JSON.parse(raw);
  } catch (_) {
    // Repair unquoted property names (e.g. {key: val} → {"key": val})
    let repaired = raw.replace(/([{,]\s*)([A-Za-z_$][A-Za-z0-9_$]*)\s*:/g, '$1"$2":');
    try {
      return JSON.parse(repaired);
    } catch (__) {
      // Repair unescaped double-quotes inside string values (e.g. בע"מ in Hebrew company names).
      // Walk char-by-char: when inside a string, a '"' not followed by :,}] is unescaped.
      let fixed = '', inStr = false, esc = false;
      for (let i = 0; i < repaired.length; i++) {
        const c = repaired[i];
        if (esc) { fixed += c; esc = false; continue; }
        if (c === '\\') { fixed += c; esc = true; continue; }
        if (c === '"') {
          if (!inStr) { inStr = true; fixed += c; continue; }
          let j = i + 1;
          while (j < repaired.length && (repaired[j] === ' ' || repaired[j] === '\t')) j++;
          const nx = repaired[j] || '';
          if (nx === ':' || nx === ',' || nx === '}' || nx === ']' || nx === '') {
            inStr = false; fixed += c;
          } else {
            fixed += '\\"';
          }
          continue;
        }
        fixed += c;
      }
      return JSON.parse(fixed);
    }
  }
}

// ── SO → PO: Bank of Israel exchange rates (ILS per unit) ───────────
async function boiRates() {
  const r = await fetch('https://boi.org.il/PublicApi/GetExchangeRates');
  if (!r.ok) throw new Error('BOI ' + r.status);
  const d = await r.json();
  const rates = { ILS: 1 };
  (d.exchangeRates || []).forEach(x => {
    if (['USD', 'EUR', 'GBP'].includes(x.key) && x.currentExchangeRate) rates[x.key] = x.currentExchangeRate / (x.unit || 1);
  });
  return { ok: true, rates, date: (d.exchangeRates || [])[0]?.lastUpdate || '' };
}

// ── SO → PO: quote Excel the client could not map → offers ──────────
async function parseQuote(content) {
  const client = new Anthropic();
  const message = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 16000,
    system: `You read supplier quotation spreadsheets for electronic components (one supplier per file, or a comparison of several suppliers per part).
The input is a JSON object of sheet name → array of rows (each row an array of cell values).
Return ONLY a JSON object: { "offers": [ { "mpn", "mfg", "supplier", "unitPrice", "currency", "qty", "moq", "mult", "leadDays" } ] }
- One offer per part per supplier price. unitPrice is the unit price as a number (not an extended/total price, not a target or customer price).
- currency: 3-letter code (USD, EUR, GBP, ILS) or "". A number written as "5 USD" is in that currency (taken from the cell's format). A converted or total column (e.g. "NIS 1$ = 3.21") is not a supplier price and does not set a supplier's currency.
- qty: the quantity the supplier quoted (number, 0 if unknown). moq: minimum order qty (0 if none). mult: order multiple / SPQ (0 if none).
- leadDays: lead time in days as a number (weeks × 7). 0 only when the supplier says the part is in stock. "No stock" / "out of stock" / stock 0 is NOT 0: use its weeks if given, else null. A blank or 0 lead time is null.
- supplier: the supplier name from the sheet name, a column, or a header cell above its columns.
Output only the JSON object. No explanation, no markdown, no code fences.`,
    messages: [{ role: 'user', content }],
  });
  const truncated = message.stop_reason === 'max_tokens';
  const parsed = parseLooseJSON(message.content[0].text, truncated ? 'offers' : null);
  return { ok: true, offers: parsed.offers || [], truncated };
}

// ── SO → PO: online market price — Digi-Key / Mouser APIs, then Claude web search / fetch ──
const PRICE_MODEL = 'claude-sonnet-5-5';
const PRICE_DOMAINS = ['octopart.com', 'findchips.com', 'digikey.com', 'mouser.com', 'tti.com', 'arrow.com', 'avnet.com', 'newark.com', 'farnell.com', 'rs-online.com', 'tme.eu', 'verical.com'];
const PRICE_SYSTEM = `You check current market prices for electronic components on distributor and aggregator websites.
For each part you are given (MPN, optional manufacturer, quantity):
1. Fetch (web_fetch) the Octopart and/or FindChips page for the exact MPN. It lists every authorised distributor (Digi-Key, Mouser, TTI, Arrow, Avnet, Newark/Farnell, RS, TME, Verical, …) with stock, MOQ and price breaks. Report each authorised distributor with stock from that page as its own offer.
2. Then fetch the Digi-Key and/or Mouser product page for the exact MPN to confirm their price-break table and minimum order quantity.
Only report a price you read on a page you fetched yourself in this conversation, and report that page's exact URL. Never estimate or recall a price.
Price at the requested quantity: use the largest price break ≤ the requested quantity. If the requested quantity is below the smallest break or the distributor's minimum, use the smallest break's price and report that minimum as moq.
Return ONLY a JSON object: { "parts": [ { "mpn", "offers": [ { "source", "distributor", "url", "unitPrice", "currency", "priceBreakQty", "moq", "mult", "stock" } ] } ] }
- source: the site the page is on (octopart, findchips, digikey, mouser, …). distributor: who sells at that price (e.g. Digi-Key, Mouser, TTI, Arrow).
- unitPrice: number. currency: 3-letter code. priceBreakQty: the break used. moq: the distributor's minimum order quantity (1 when there is none). mult: order multiple (0 if none). stock: number in stock (0 if unknown).
- A part with no price found gets "offers": [].
Output only the JSON object. No explanation, no markdown, no code fences.`;

// Digi-Key and Mouser are asked through their own APIs first (exact price breaks, stock, MOQ);
// only parts neither of them finds go to the Claude web search below.
async function priceCheck(parts) {
  const api = await Promise.all(parts.map(async p => {
    const [dk, ms] = await Promise.all([digikeyOffer(p).catch(() => null), mouserOffer(p).catch(() => null)]);
    return { mpn: p.mpn, offers: [dk, ms].filter(Boolean) };
  }));
  const rest = parts.filter((p, i) => !api[i].offers.length);
  const web = rest.length ? (await webPriceCheck(rest)).parts : [];
  const out = api.map(a => a.offers.length ? a : (web.find(w => squash(w.mpn) === squash(a.mpn)) || a));
  return { ok: true, parts: out, checkedAt: new Date().toISOString() };
}

// Price at the requested qty: the largest break ≤ qty; below the smallest break, the smallest break (it becomes the MOQ)
function apiOffer(distributor, source, url, breaks, qty, currency, stock, moq, mult) {
  breaks = breaks.filter(b => b.qty > 0 && b.price > 0).sort((a, b) => a.qty - b.qty);
  if (!breaks.length) return null;
  const brk = breaks.filter(b => b.qty <= qty).pop() || breaks[0];
  return {
    source, distributor, url: url || '', unitPrice: brk.price, currency: currency || 'USD', priceBreakQty: brk.qty,
    moq: Math.max(moq || 1, brk.qty > qty ? brk.qty : 1), mult: mult > 1 ? mult : 0, stock: stock || 0, verified: true,
  };
}

let dkToken = null; // { token, exp } — reused while the function instance stays warm
async function digikeyOffer(p) {
  const id = process.env.DIGIKEY_CLIENT_ID, secret = process.env.DIGIKEY_CLIENT_SECRET;
  if (!id || !secret) return null;
  if (!dkToken || Date.now() > dkToken.exp) {
    const r = await fetch('https://api.digikey.com/v1/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
    });
    if (!r.ok) throw new Error('Digi-Key auth ' + r.status);
    const j = await r.json();
    dkToken = { token: j.access_token, exp: Date.now() + ((j.expires_in || 600) - 60) * 1000 };
  }
  const r = await fetch('https://api.digikey.com/products/v4/search/keyword', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + dkToken.token, 'X-DIGIKEY-Client-Id': id, 'Content-Type': 'application/json',
      'X-DIGIKEY-Locale-Site': 'US', 'X-DIGIKEY-Locale-Language': 'en', 'X-DIGIKEY-Locale-Currency': 'USD',
    },
    body: JSON.stringify({ Keywords: p.mpn, Limit: 25, Filters: { MarketplaceFilter: 'ExcludeMarketplace' } }),
  });
  if (!r.ok) throw new Error('Digi-Key ' + r.status);
  const j = await r.json();
  // exact MPN only, matching manufacturer preferred
  const hits = (j.Products || []).filter(x => squash(x.ManufacturerProductNumber) === squash(p.mpn));
  const mfg = String(p.mfg || '').toUpperCase();
  const prod = (mfg && hits.find(x => String((x.Manufacturer || {}).Name || '').toUpperCase().includes(mfg))) || hits[0];
  if (!prod) return null;
  // one variation per packaging (cut tape, tape & reel, …): the cheapest at this qty
  let best = null;
  for (const v of prod.ProductVariations || []) {
    const o = apiOffer('Digi-Key', 'digikey', prod.ProductUrl,
      (v.StandardPricing || []).map(b => ({ qty: +b.BreakQuantity, price: +b.UnitPrice })), p.qty, 'USD',
      +v.QuantityAvailableforPackageType || 0, +v.MinimumOrderQuantity || 0, 0);
    if (o && (!best || o.unitPrice * Math.max(o.moq, p.qty) < best.unitPrice * Math.max(best.moq, p.qty))) best = o;
  }
  if (best && !best.stock) best.stock = +prod.QuantityAvailable || 0;
  return best;
}

async function mouserOffer(p) {
  const key = process.env.MOUSER_API_KEY;
  if (!key) return null;
  const r = await fetch('https://api.mouser.com/api/v1/search/partnumber?apiKey=' + encodeURIComponent(key), {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ SearchByPartRequest: { mouserPartNumber: p.mpn, partSearchOptions: 'Exact' } }),
  });
  if (!r.ok) throw new Error('Mouser ' + r.status);
  const j = await r.json();
  if ((j.Errors || []).length) throw new Error('Mouser ' + j.Errors[0].Message);
  const hits = ((j.SearchResults || {}).Parts || []).filter(x => squash(x.ManufacturerPartNumber) === squash(p.mpn));
  const part = hits.find(x => (x.PriceBreaks || []).length) || hits[0];
  if (!part) return null;
  const num = s => +String(s || '').replace(/[^0-9.]/g, '') || 0;
  const pb = part.PriceBreaks || [];
  return apiOffer('Mouser', 'mouser', part.ProductDetailUrl,
    pb.map(b => ({ qty: +b.Quantity, price: num(b.Price) })), p.qty, (pb[0] || {}).Currency || 'USD',
    num(String(part.AvailabilityInStock || '').replace(/,/g, '')), num(part.Min), num(part.Mult));
}

async function webPriceCheck(parts) {
  const client = new Anthropic();
  const list = parts.map(p => `- MPN ${p.mpn}${p.mfg ? ' (' + p.mfg + ')' : ''}, qty ${p.qty}`).join('\n');
  const messages = [{ role: 'user', content: 'Check current prices for:\n' + list }];
  const fetched = new Map(); // url → page text, only for pages fetched in this run
  let message;
  // Server tools can pause a long turn; resume a few times
  for (let i = 0; i < 4; i++) {
    message = await client.beta.messages.create({
      model: PRICE_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      system: PRICE_SYSTEM,
      tools: [
        { type: 'web_search_20260209', name: 'web_search', max_uses: 3 * parts.length, allowed_domains: PRICE_DOMAINS },
        // Basic fetch variant on purpose: the raw page comes back in web_fetch_tool_result, which the verification below reads
        { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 4 * parts.length, allowed_domains: PRICE_DOMAINS, max_content_tokens: 30000 },
      ],
      messages,
    });
    for (const b of message.content) {
      if (b.type !== 'web_fetch_tool_result' || !b.content || b.content.type !== 'web_fetch_result') continue;
      const src = b.content.content && b.content.content.source;
      fetched.set(normUrl(b.content.url), String((src && src.data) || ''));
    }
    if (message.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: message.content });
  }
  if (message.stop_reason === 'refusal') throw new Error('price check declined');
  const text = message.content.filter(b => b.type === 'text').map(b => b.text).join('');
  const parsed = parseLooseJSON(text);
  // An offer is verified only if its page was fetched in this run and shows the MPN and the price
  const out = (parsed.parts || []).map(p => ({
    mpn: p.mpn,
    offers: (p.offers || []).map(o => {
      const page = fetched.get(normUrl(o.url));
      return { ...o, verified: !!page && pageHasMpn(page, p.mpn) && pageHasPrice(page, o.unitPrice) };
    }),
  }));
  return { ok: true, parts: out, checkedAt: new Date().toISOString() };
}

const normUrl = u => String(u || '').trim().replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
const squash = s => String(s || '').toUpperCase().replace(/[\s\-_/.]/g, '');
const pageHasMpn = (page, mpn) => !!mpn && squash(page).includes(squash(mpn));
function pageHasPrice(page, price) {
  const p = Number(price);
  if (!(p > 0)) return false;
  const nums = (page.replace(/,/g, '').match(/\d+\.\d+|\d+/g) || []).map(Number);
  return nums.some(n => Math.abs(n - p) <= p * 0.005);
}

// Cut a truncated reply after the last complete object in the given array and close it.
function closeTruncated(raw, key) {
  const start = raw.indexOf('[', raw.indexOf('"' + key + '"'));
  if (start < 0) return raw;
  let depth = 0, inStr = false, esc = false, lastEnd = -1;
  for (let i = start + 1; i < raw.length; i++) {
    const c = raw[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) lastEnd = i;
  }
  return lastEnd < 0 ? raw.slice(0, start + 1) + ']}' : raw.slice(0, lastEnd + 1) + ']}';
}
