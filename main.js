const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs   = require('fs');

// ── Storage ──────────────────────────────────────────────────────────────────

let DATA_FILE;
let db; // in-memory copy

const DEFAULTS = {
  myInfo: {}, clients: [], bankAccounts: [], invoices: [],
  rates: { USD: 108.5, EUR: 117.0, GBP: 138.5, RSD: 1.0 },
};

function load() {
  const data = fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : {};
  return { ...structuredClone(DEFAULTS), ...data };
}

function persist() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), 'utf8');
}

// ── Window ───────────────────────────────────────────────────────────────────

let mainWin;

function createWindow() {
  mainWin = new BrowserWindow({
    width: 1380, height: 900, minWidth: 1100, minHeight: 700,
    backgroundColor: '#111218',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWin.loadFile(path.join(__dirname, 'src', 'index.html'));
  if (process.argv.includes('--dev')) mainWin.webContents.openDevTools();
}

app.whenReady().then(() => {
  DATA_FILE = path.join(app.getPath('userData'), 'fakture-data.json');
  db = load();
  createWindow();
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

// ── IPC ──────────────────────────────────────────────────────────────────────

ipcMain.handle('data:get', () => db);

ipcMain.handle('data:save-invoice', (_, inv) => {
  const i = db.invoices.findIndex(x => x.id === inv.id);
  if (i >= 0) db.invoices[i] = inv; else db.invoices.unshift(inv);
  persist(); return { ok: true };
});

ipcMain.handle('data:delete-invoice', (_, id) => {
  db.invoices = db.invoices.filter(x => x.id !== id);
  persist(); return { ok: true };
});

ipcMain.handle('data:update-status', (_, { id, status }) => {
  const inv = db.invoices.find(x => x.id === id);
  if (inv) inv.status = status;
  persist(); return { ok: true };
});

ipcMain.handle('data:save-client', (_, c) => {
  const i = db.clients.findIndex(x => x.id === c.id);
  if (i >= 0) db.clients[i] = c; else db.clients.push(c);
  persist(); return { ok: true };
});

ipcMain.handle('data:delete-client', (_, id) => {
  db.clients = db.clients.filter(x => x.id !== id);
  persist(); return { ok: true };
});

ipcMain.handle('data:save-bank', (_, b) => {
  const i = db.bankAccounts.findIndex(x => x.id === b.id);
  if (i >= 0) db.bankAccounts[i] = b; else db.bankAccounts.push(b);
  persist(); return { ok: true };
});

ipcMain.handle('data:delete-bank', (_, id) => {
  db.bankAccounts = db.bankAccounts.filter(x => x.id !== id);
  persist(); return { ok: true };
});

ipcMain.handle('data:update-my-info', (_, info) => {
  db.myInfo = info; persist(); return { ok: true };
});

ipcMain.handle('data:update-rates', (_, rates) => {
  db.rates = rates; persist(); return { ok: true };
});

ipcMain.handle('pdf:print', async (event, invoice) => {
  const pw = new BrowserWindow({ show: false, width: 860, height: 1200,
    webPreferences: { contextIsolation: true } });
  try {
    const html = buildPDF(invoice, db.myInfo);
    await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await new Promise(r => setTimeout(r, 600));
    pw.webContents.print({ silent: false, printBackground: true }, () => pw.destroy());
    return { ok: true };
  } catch (e) { pw.destroy(); return { ok: false, error: e.message }; }
});

ipcMain.handle('pdf:export', async (event, invoice) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const pw = new BrowserWindow({ show: false, width: 860, height: 1200,
    webPreferences: { contextIsolation: true } });
  try {
    const html = buildPDF(invoice, db.myInfo);
    await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await new Promise(r => setTimeout(r, 600));
    const num = `${invoice.prefix}${invoice.number}-${invoice.year}`;
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: `Invoice-${num}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) { pw.destroy(); return { ok: false, canceled: true }; }
    const buf = await pw.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
    fs.writeFileSync(filePath, buf);
    pw.destroy();
    shell.openPath(filePath);
    return { ok: true, filePath };
  } catch (e) { pw.destroy(); return { ok: false, error: e.message }; }
});

// ── PDF Template ─────────────────────────────────────────────────────────────

const translator = require('./src/i18n');
const invoiceHTML = require('./src/invoice');
function buildPDF(inv, my) {
  const lang = inv.language === 'sr' ? 'sr' : 'en';
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="UTF-8">
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#000;background:#fff;padding:32px 38px}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px}
.inv-title h2,.inv-title h3{font-size:17px;font-weight:bold;line-height:1.35}
.dates{display:flex;gap:28px}
.dc{font-size:10px}.dc .lbl{color:#555;line-height:1.3}.dc .val{margin-top:3px}
.tp{font-size:10px;margin-left:26px}.tp .lbl{color:#555}
.div{border:none;border-top:1.5px solid #000;margin:16px 0}
.parties{display:flex;justify-content:space-between;margin:16px 0}
.party{width:47%}
.p-lbl{font-size:9px;color:#555;margin-bottom:5px}
.p-name{font-weight:bold;font-size:12px;line-height:1.4;margin-bottom:7px}
.p-info{font-size:10px;line-height:1.85}
table{width:100%;border-collapse:collapse}
thead tr{border-top:1.5px solid #000;border-bottom:1.5px solid #000}
th{font-size:9px;font-weight:bold;text-transform:uppercase;padding:7px 5px;text-align:left}
th.r{text-align:right}
.td{padding:9px 5px;vertical-align:top}
.r{text-align:right}.b{font-weight:bold}
.desc-row{font-size:9px;color:#444;padding:2px 5px 10px;border-bottom:1px solid #000}
.totals{margin-top:5px}
.trow{display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid #ccc}
.trow.final{border-bottom:1.5px solid #000;border-top:1.5px solid #000;margin-top:3px}
.tl,.tv{font-weight:bold;font-size:11px}
.cmt{margin-top:20px;font-size:10px;line-height:1.8}
.cmt-title{font-weight:bold;font-size:11px;text-transform:uppercase;margin-bottom:4px}
.tax{margin-top:14px;font-size:10px;line-height:1.8}
.tax-title{font-weight:bold;font-size:10px;text-transform:uppercase;margin-bottom:3px}
@page{size:A4;margin:0}
</style></head><body>

${invoiceHTML(inv, my, lang, translator(lang))}
</body></html>`;
}
