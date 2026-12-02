export const TODAY = new Date(new Date().setHours(0, 0, 0, 0));
export const NK = 'openorders_v5_notes';
export const SETTINGS_KEY = 'oo_gdrive_settings';
export const RFQ_KEY = 'oo_rfq';

// Status dropdown color class per line status
export const STATUS_CLS = { 'none':'s-non','pending':'s-pnd','sourcing':'s-pnd','ordered':'s-ord','waiting_wh':'s-ord','in_transit':'s-ord','customs_sub':'s-pnd','customs_rel':'s-ord','delivery_bts':'s-dlv','qc_supp':'s-qc','qc':'s-rcv','supplied':'s-grn','partial':'s-pnd','waiting_cust':'s-pnd','cancelled':'s-can','cancelled_bts':'s-can' };
// Lines on their way to BTS / in receiving inspection get their own text color across views
export const rowStCls = st => ({ delivery_bts: 'st-dlv', qc: 'st-rcv' })[st] || '';

export const state = {
  allRows: [], soGroups: [], filteredGroups: [], soReg: {},
  poRows: [], poLoaded: false, poData: [],
  notes: {}, statusOvr: {}, fieldOvr: {}, pullOrders: {},
  rfqData: [], pendingCustPOs: {},
  mpnAlias: {}, // detected part number (upper case) → the part number it stands for in the SO lines
  tracker: { since: 0, lines: {}, inbox: {} }, followups: { lines: {}, digest: false }, ovrLoaded: false,
  sspOpen: true, sspAllOpen: false,
  xlsxReady: false, xlsxQ: [],
  odSettings: {}, _syncTimer: null, _rfqTimer: null,
  isTV: window.innerWidth >= 1920,
  _importFile: null, _importExcelRows: [], _importChanges: [], _importTab: 'text', _importSourceType: null,
  _icsGroup: null, _rfqFilter: 'all', _tt: null, _notifyPO: null,
  wizSOFile: null, wizPOFile: null,
};

// Load persisted state from localStorage
try { state.statusOvr = JSON.parse(localStorage.getItem('oo_status') || '{}'); } catch(e) {}
try { state.fieldOvr = JSON.parse(localStorage.getItem('oo_fields') || '{}'); } catch(e) {}
try { state.notes = JSON.parse(localStorage.getItem(NK) || '{}'); } catch(e) {}
try { state.pullOrders = JSON.parse(localStorage.getItem('oo_pull') || '{}'); } catch(e) {}
try { state.odSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch(e) {}
try { state.rfqData = JSON.parse(localStorage.getItem(RFQ_KEY) || '[]'); } catch(e) {}
try { state.pendingCustPOs = JSON.parse(localStorage.getItem('oo_pending_cpo') || '{}'); } catch(e) {}
try { const t = JSON.parse(localStorage.getItem('oo_tracker') || 'null'); if (t) state.tracker = t; } catch(e) {}
try { state.mpnAlias = JSON.parse(localStorage.getItem('oo_mpn_alias') || '{}'); } catch(e) {}
try { const f = JSON.parse(localStorage.getItem('oo_followups') || 'null'); if (f) state.followups = f; } catch(e) {}

// Init default pull orders
['4441445613','4441489719','4441512541','4441439631'].forEach(p => {
  if (!state.pullOrders[p]) state.pullOrders[p] = true;
});
try { localStorage.setItem('oo_pull', JSON.stringify(state.pullOrders)); } catch(e) {}

// ── Part numbers with no PO (yellow border in the order list) ────
// 'none': no PO number on the line and nothing in the open-PO report covers it.
// 'unwritten': the open-PO report covers it, but its PO number is not on the line.
// Lines that no longer need buying (supplied, cancelled, received) and shipping-fee lines are not marked.
const PO_MARK_SKIP = ['supplied', 'cancelled', 'cancelled_bts', 'qc', 'delivery_bts', 'waiting_cust'];
export function poMark(r) {
  if (PO_MARK_SKIP.includes(state.statusOvr[r.nk] || r.status)) return '';
  if (/^0+$/.test(String(r.mpn || '').trim()) || /דמי משלוח|משלוח|shipping|freight/i.test(r.desc || '')) return '';
  const ovr = state.fieldOvr[r.nk + '__po'];
  if (String((ovr !== undefined ? ovr : r.poNum) || '').trim()) return '';
  return r.alloc && r.alloc.length ? 'unwritten' : 'none';
}
export function poMarkAttrs(r) {
  const m = poMark(r);
  if (m === 'none') return { cls: ' no-po', title: 'אין הזמנת רכש: אין מספר PO בשורה ואין כיסוי בדוח הרכש' };
  if (m === 'unwritten') return { cls: ' no-po-unw', title: 'מספר ה-PO לא רשום בשורה — מכוסה בדוח הרכש: ' + r.alloc.map(a => a.po.poNum + ' (' + a.qty + ')').join(', ') };
  return { cls: '', title: '' };
}

// How far along a line is; documents and PO receipts never move a line backwards
export const STATUS_RANK = ['none', 'pending', 'sourcing', 'ordered', 'waiting_wh', 'in_transit', 'customs_sub', 'customs_rel', 'delivery_bts', 'qc', 'partial', 'waiting_cust', 'supplied'];
export const isBackwards = (row, st) => {
  const cur = STATUS_RANK.indexOf(row ? (state.statusOvr[row.nk] ?? row.status) : '');
  return STATUS_RANK.indexOf(st) >= 0 && cur > STATUS_RANK.indexOf(st);
};
