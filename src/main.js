// ── State & Utils ──────────────────────────────────────────────
import { state } from './state.js';
import { toast, showQR, closeQR, expandNotes } from './utils.js';

// ── Auth ───────────────────────────────────────────────────────
import { setInitCallback, checkAuth, doLogin, doLogout } from './auth.js';

// ── Persistence ────────────────────────────────────────────────
import {
  setRefreshCallback, syncOverrides, loadOverridesFromBlob, runOneTimeFixes,
  saveField, saveStatus, saveNote, cleanupNotes, exportNotes
} from './persistence.js';

// ── Parse ──────────────────────────────────────────────────────
import { buildGroups } from './parse/so.js';
import { linkPOtoSO } from './parse/po.js';

// ── Upload ────────────────────────────────────────────────────
import {
  setUploadCallbacks, trigUp, trigUpPO,
  handleDrop, handleFile, handleFilePO, handleTopbarUpload
} from './upload.js';

// ── Wizard ────────────────────────────────────────────────────
import {
  setWizardCallback, trigWiz, handleWizDrop, showWizard, resetWizCard, launchDashboard
} from './wizard.js';

// ── Nav ───────────────────────────────────────────────────────
import { setNavCallbacks, setMainView, setEmpTab, openSOInEmp, toggleFullscreen } from './nav.js';

// ── Views: Boss ───────────────────────────────────────────────
import {
  renderBoss, renderChart, renderDueThisWeek, renderCustRisk, renderSuppList, renderCoverage
} from './views/boss.js';

// ── Views: Employee ───────────────────────────────────────────
import {
  renderToday, ackInbox, snoozeInbox, fuCopy, fuContacted, fuLineContacted, fuSnooze, fuPromise, fuDigest,
  fillSelects, fillSel, applyFilters,
  renderSOList, renderSOCard, setSOStatus, resetSOStatus, hdrClk, togSO, expandAll, buildLT, buildLR
} from './views/employee.js';

// ── Views: Supplier ───────────────────────────────────────────
import { renderSupplierKPIs, renderSuppliers, buildPOTable } from './views/supplier.js';
import { sopoLinkFile, loadLinksFromServer } from './sopolink.js';
import { loadSeenFromServer } from './receipts.js';

// ── Views: SSP ────────────────────────────────────────────────
import { renderSSP, toggleSSP, togCG, togSODetail, sspShowAll } from './views/ssp.js';

// ── Views: MOD ────────────────────────────────────────────────
import { renderMOD, togMODSO } from './views/mod.js';

// RFQ module disabled (v154)
// // ── Views: RFQ ────────────────────────────────────────────────
// import {
//   renderRFQ, renderRFQList, setRFQFilter,
//   addRFQRow, removeRFQRow, openRFQModal, closeRFQModal, submitRFQModal
// } from './views/rfq.js';

// ── Views: SO → PO ────────────────────────────────────────────
import {
  openSOPO, closeSOPO, sopoRate, sopoQuoteFiles, sopoAIParse, sopoClearQuotes, sopoOnline, sopoShowOnline,
  sopoToggle, sopoToggleAll, sopoPick, sopoOverride, sopoManual, sopoCopy, sopoInclude, openSOPOBatch, sopoFilter, sopoRFQ
} from './views/sopo.js';

// RFQ module disabled (v154)
// // ── RFQ Engine ────────────────────────────────────────────────
// import {
//   startRFQTimer, stopRFQTimer, setRFQStatus, saveRFQNote, deleteRFQ, loadRFQFromServer
// } from './rfq/engine.js';

// ── Import ────────────────────────────────────────────────────
import {
  openImportModal, closeImportModal, importSelectTab, handleImportFile,
  submitImportParse, openImportPreview, closeImportPreview,
  importChkChange, importToggleAll, applyImportChanges, applyPendingCustPOs, importEditMpn, importSetMpn, undoLastImport,
  injectTempOrders, injectSOImports, updateImportBadge
} from './import/engine.js';

// RFQ module disabled (v154)
// // ── Import: Email ─────────────────────────────────────────────
// import {
//   openEmailPasteModal, closeEmailPasteModal, submitEmailParse
// } from './import/email.js';

// ── Export: ICS ───────────────────────────────────────────────
import {
  dlSOICS, closeICSModal, icsUpdateCustomFields,
  _icsPresetOnDay, _icsPreset7Before, _icsTaskToday, submitICSDownload
} from './export/ics.js';

// ── Notifications ─────────────────────────────────────────────
import {
  initNotifications, openNotifyModal, closeNotifyModal, notifyPreset, notifyCustom, cancelReminder, downloadReminderICS
} from './notify.js';

// ── Data status ───────────────────────────────────────────────
import { refreshDataStatus, showVersion } from './dataStatus.js';

// ── Global search ─────────────────────────────────────────────
import { initGlobalSearch, clearGlobalSearch } from './search.js';

// ── API / GDrive ──────────────────────────────────────────────
import {
  setApiCallbacks, openSettings, closeSettings,
  markInputChanged, saveAndFetch, clearSettings, fetchNow
} from './api.js';

// ─────────────────────────────────────────────────────────────
// Render-all: called after data is loaded or refreshed
// ─────────────────────────────────────────────────────────────
function renderAll() {
  fillSelects();
  applyFilters();
  renderToday();
  renderBoss();
  renderSSP();
  // renderRFQ(); // RFQ module disabled (v154)
  renderMOD();
  renderSupplierKPIs();
  renderSuppliers();
  updateImportBadge();
}

// ─────────────────────────────────────────────────────────────
// Callback registrations
// ─────────────────────────────────────────────────────────────
setRefreshCallback(renderAll);

setInitCallback(initApp);

setUploadCallbacks(
  // onSO: after SO file parsed
  function onSOLoaded() {
    fillSelects();
    applyFilters();
    renderToday();
    renderBoss();
    renderSSP();
    // renderRFQ(); // RFQ module disabled (v154)
    renderMOD();
    updateImportBadge();
    refreshDataStatus();
  },
  // onPO: after PO file parsed
  function onPOLoaded() {
    renderSupplierKPIs();
    renderSuppliers();
    refreshDataStatus();
  }
);

setWizardCallback(function onWizardDone() {
  renderAll();
});

setNavCallbacks(null, null); // RFQ module disabled (v154): was setNavCallbacks(renderRFQ, stopRFQTimer)

setApiCallbacks(function onDataLoaded(type) {
  if (type === 'so') {
    fillSelects();
    applyFilters();
    renderToday();
    renderBoss();
    renderSSP();
    // renderRFQ(); // RFQ module disabled (v154)
    renderMOD();
    updateImportBadge();
    refreshDataStatus();
  } else if (type === 'po') {
    renderSupplierKPIs();
    renderSuppliers();
    refreshDataStatus();
  }
});

// ─────────────────────────────────────────────────────────────
// initApp — called after auth succeeds
// ─────────────────────────────────────────────────────────────
async function initApp() {
  showVersion();
  await Promise.all([loadOverridesFromBlob(), /* loadRFQFromServer(), RFQ module disabled (v154) */ loadLinksFromServer(), loadSeenFromServer()]);
  // only after the server copy is merged in, so the fix applies to it too
  if (state.ovrLoaded && runOneTimeFixes() && state.allRows.length && state.poLoaded) linkPOtoSO();
  updateImportBadge();
  refreshDataStatus();
  // If data already loaded (via wizard), render
  if (state.allRows && state.allRows.length) {
    renderAll();
  }
  // If GDrive settings exist, auto-fetch
  if (state.odSettings && state.odSettings.soUrl) {
    fetchNow();
  }
}

// ─────────────────────────────────────────────────────────────
// Expose ALL onclick-referenced functions on window
// ─────────────────────────────────────────────────────────────
Object.assign(window, {
  sopoLinkFile,
  // state (needed for onclick attribute access)
  state,

  // utils
  toast, showQR, closeQR, expandNotes,

  // auth
  doLogin, doLogout,

  // persistence
  syncOverrides, saveField, saveStatus, saveNote, cleanupNotes, exportNotes,

  // upload
  trigUp, trigUpPO, handleDrop, handleFile, handleFilePO, handleTopbarUpload,

  // wizard
  trigWiz, handleWizDrop, showWizard, resetWizCard, launchDashboard,

  // nav
  setMainView, setEmpTab, openSOInEmp, toggleFullscreen,

  // views — boss
  renderBoss, renderChart, renderDueThisWeek, renderCustRisk, renderSuppList, renderCoverage,

  // views — employee
  renderToday, ackInbox, snoozeInbox, fuCopy, fuContacted, fuLineContacted, fuSnooze, fuPromise, fuDigest,
  fillSelects, applyFilters, renderSOList, renderSOCard,
  setSOStatus, resetSOStatus, hdrClk, togSO, expandAll, buildLT, buildLR,

  // views — mod
  renderMOD, togMODSO,

  // views — supplier
  renderSupplierKPIs, renderSuppliers, buildPOTable,

  // views — SSP
  renderSSP, toggleSSP, togCG, togSODetail, sspShowAll,

// RFQ module disabled (v154)
//   // views — RFQ
//   renderRFQ, renderRFQList, setRFQFilter,
//   addRFQRow, removeRFQRow, openRFQModal, closeRFQModal, submitRFQModal,

  // views — SO → PO
  openSOPO, closeSOPO, sopoRate, sopoQuoteFiles, sopoAIParse, sopoClearQuotes, sopoOnline, sopoShowOnline,
  sopoToggle, sopoToggleAll, sopoPick, sopoOverride, sopoManual, sopoCopy, sopoInclude, openSOPOBatch, sopoFilter, sopoRFQ,

// RFQ module disabled (v154)
//   // rfq engine
//   startRFQTimer, stopRFQTimer, setRFQStatus, saveRFQNote, deleteRFQ,

  // import
  openImportModal, closeImportModal, importSelectTab, handleImportFile,
  submitImportParse, openImportPreview, closeImportPreview,
  importChkChange, importToggleAll, applyImportChanges, applyPendingCustPOs, importEditMpn, importSetMpn, undoLastImport,
  injectTempOrders, injectSOImports, updateImportBadge,

// RFQ module disabled (v154)
//   // import email
//   openEmailPasteModal, closeEmailPasteModal, submitEmailParse,

  // export ICS
  dlSOICS, closeICSModal, icsUpdateCustomFields,
  _icsPresetOnDay, _icsPreset7Before, _icsTaskToday, submitICSDownload,

  // notifications
  openNotifyModal, closeNotifyModal, notifyPreset, notifyCustom, cancelReminder, downloadReminderICS,

  // api / settings
  openSettings, closeSettings, markInputChanged, saveAndFetch, clearSettings, fetchNow,

  // global search
  clearGlobalSearch,
});

// ─────────────────────────────────────────────────────────────
// Boot
// ─────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  checkAuth(); // calls initApp() via _initCallback after auth passes
  initNotifications();
  initGlobalSearch();
});
