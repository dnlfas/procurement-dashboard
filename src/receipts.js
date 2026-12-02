// Received POs, detected from the open-PO report: a PO, a line, or part of a line's open quantity that the previous
// report listed and the new one no longer does was received. The SO lines it covered move to "בבקרת איכות" with a note,
// and the suppliers view shows the received lines greyed for RECEIVED_DAYS.
// Baseline: a snapshot of the last report seen (open qty per PO|MPN, and which SO lines each covered), kept on the
// server so every device compares against the same one.
import { state, NK, STATUS_RANK } from './state.js';
import { toast, p2 } from './utils.js';

const KEY = 'oo_poseen';
export const RECEIVED_DAYS = 14;
const GUARD = 0.3; // ask before marking more than 30% of the previous lines as received at once
const CLOSED = ['supplied', 'cancelled', 'cancelled_bts'];

let snap = null;        // { fp, ts, lines: { 'PO|MPN': {...} }, received: [...] }
let loaded = false;     // the server copy has been read (never save over it before that)
let inMemory = false;   // snap was taken from the report on screen just before an upload replaced it
let lastSaved = '';

const up = v => String(v ?? '').trim().toUpperCase();
const keyOf = (po, mpn) => up(po) + '|' + up(mpn);
const dm = t => { const d = new Date(t); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1); };
const prune = list => (list || []).filter(r => Date.now() - r.at < RECEIVED_DAYS * 86400000);

export async function loadSeenFromServer() {
  try { snap = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
  try {
    const res = await fetch('/api/overrides?doc=poseen');
    if (res.ok) {
      const d = await res.json();
      // the newer of the two copies wins; received entries from both are kept
      if (d && d.fp && (!snap || d.ts >= snap.ts)) snap = { ...d, received: mergeReceived(d.received, snap && snap.received) };
      else if (snap && d && d.received) snap.received = mergeReceived(snap.received, d.received);
    }
    loaded = true;
  } catch (e) { return; }
  // data loaded before this finished (wizard / cached files): run the comparison now
  if (state.poLoaded && state.allRows.length) {
    const { linkPOtoSO } = await import('./parse/po.js');
    linkPOtoSO();
  }
}
function mergeReceived(a, b) {
  const seen = new Set(), out = [];
  [...(a || []), ...(b || [])].forEach(r => { const k = keyOf(r.po, r.mpn) + '|' + r.at; if (!seen.has(k)) { seen.add(k); out.push(r); } });
  return prune(out);
}

// Open qty per PO|MPN in the loaded report (a PO listing the same part twice is one entry)
function current() {
  const cur = {};
  state.poRows.forEach(p => {
    const k = keyOf(p.poNum, p.mpn);
    if (!cur[k]) cur[k] = { po: p.poNum, mpn: p.mpn, supplier: p.supplier, desc: p.desc, qtyR: 0, dd: p.dd ? p.dd.toISOString() : null, unitPrice: p.unitPrice || 0, currency: p.currency || '', alloc: [] };
    cur[k].qtyR += p.qtyR || 0;
  });
  return cur;
}
function fingerprint(cur) {
  const keys = Object.keys(cur).sort();
  let h = 0;
  for (const k of keys) { const s = k + ':' + cur[k].qtyR; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; }
  return keys.length + '/' + keys.reduce((t, k) => t + cur[k].qtyR, 0) + '/' + h;
}

// Start of linkPOtoSO, before allocation: compare the loaded report with the snapshot
export function detectReceipts() {
  if ((!loaded && !inMemory) || !snap || !snap.fp || !state.poRows.length) return;
  const cur = current();
  if (fingerprint(cur) === snap.fp) return;
  const found = [];
  for (const [k, old] of Object.entries(snap.lines || {})) {
    const now = cur[k] ? cur[k].qtyR : 0;
    if (old.qtyR > now) found.push({ ...old, qty: old.qtyR - now, full: !cur[k] || now <= 0 });
  }
  // a new report replaces the baseline whatever happens next
  snap.fp = null;
  if (!found.length) return;
  const nOld = Object.keys(snap.lines || {}).length;
  if (nOld && found.length / nOld > GUARD &&
      !confirm(`דוח הרכש החדש חסר ${found.length} מתוך ${nOld} שורות PO מהדוח הקודם.\nלסמן את כולן כהתקבלו ולעדכן את שורות ה-SO שלהן לבבקרת איכות?\n\n(ביטול — רק מעדכן את דוח הבסיס, בלי לסמן)`)) return;

  const at = Date.now();
  let nSO = 0;
  for (const r of found) {
    let left = r.qty;
    for (const [nk, q] of r.alloc || []) {
      if (left <= 0) break;
      const got = Math.min(q, left);
      left -= got;
      const row = state.allRows.find(x => x.nk === nk);
      if (!row) continue;
      const st = state.statusOvr[nk] ?? row.status;
      if (CLOSED.includes(st)) continue;
      const note = got >= q
        ? `התקבל ${got} יח׳ ב-${r.po} · ${dm(at)} (לא מופיע עוד בדוח הרכש)`
        : `התקבלו ${got} מתוך ${q} יח׳ ב-${r.po} · ${dm(at)}`;
      const lines = (state.notes[nk] || '').split('\n').filter(Boolean);
      if (!lines.includes(note)) { lines.push(note); state.notes[nk] = lines.join('\n'); }
      if (got >= q && STATUS_RANK.indexOf(st) < STATUS_RANK.indexOf('qc')) {
        state.statusOvr[nk] = 'qc'; row.status = 'qc'; row.cov = 'green'; nSO++;
      }
    }
    delete r.alloc;
    snap.received = (snap.received || []).concat({ ...r, at });
  }
  snap.received = prune(snap.received);
  try { localStorage.setItem('oo_status', JSON.stringify(state.statusOvr)); localStorage.setItem(NK, JSON.stringify(state.notes)); } catch (e) {}
  import('./persistence.js').then(m => m.syncOverrides());
  setTimeout(() => toast(`📦 זוהו ${found.length} שורות PO שהתקבלו` + (nSO ? ` · ${nSO} שורות SO עודכנו לבבקרת איכות` : '')), 0);
}

// End of linkPOtoSO, after allocation: the loaded report and the SO lines each line covers become the new baseline
function buildSnapshot() {
  const cur = current();
  state.allRows.forEach(r => (r.alloc || []).forEach(a => {
    const k = keyOf(a.po.poNum, a.po.mpn);
    if (cur[k]) cur[k].alloc.push([r.nk, a.qty]);
  }));
  return { fp: fingerprint(cur), ts: Date.now(), lines: cur, received: prune(snap && snap.received) };
}
export function saveSnapshot() {
  if ((!loaded && !inMemory) || !state.poRows.length) return;
  const next = buildSnapshot();
  const body = JSON.stringify({ ...next, ts: 0 });
  if (body === lastSaved) { snap = next; return; }
  lastSaved = body;
  snap = next;
  const json = JSON.stringify(next);
  try { localStorage.setItem(KEY, json); } catch (e) {}
  // never overwrite the shared copy before it has been read
  if (loaded) fetch('/api/overrides?doc=poseen', { method: 'POST', body: json, headers: { 'Content-Type': 'application/json' } }).catch(() => {});
}

// Called just before a new PO report replaces the one on screen: the report on screen becomes what the new one is
// compared with, so detection works without a saved baseline (fresh deploy, another device, server not read yet).
export function rememberLoadedReport() {
  if (!state.poLoaded || !state.poRows.length || !state.allRows.length) return;
  const onScreen = buildSnapshot();
  if (!snap || snap.fp !== onScreen.fp) snap = { ...onScreen, received: prune(snap && snap.received) };
  inMemory = true;
}

// Received entries from the last RECEIVED_DAYS, for the suppliers view
export function recentReceipts() { return prune(snap && snap.received); }
