const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getData:             ()           => ipcRenderer.invoke('data:get'),
  saveInvoice:         (inv)        => ipcRenderer.invoke('data:save-invoice', inv),
  deleteInvoice:       (id)         => ipcRenderer.invoke('data:delete-invoice', id),
  updateStatus:        (id, status) => ipcRenderer.invoke('data:update-status', { id, status }),
  saveClient:          (client)     => ipcRenderer.invoke('data:save-client', client),
  deleteClient:        (id)         => ipcRenderer.invoke('data:delete-client', id),
  saveBank:            (bank)       => ipcRenderer.invoke('data:save-bank', bank),
  deleteBank:          (id)         => ipcRenderer.invoke('data:delete-bank', id),
  updateMyInfo:        (info)       => ipcRenderer.invoke('data:update-my-info', info),
  exportPDF:           (invoice)    => ipcRenderer.invoke('pdf:export', invoice),
  printInvoice:        (invoice)    => ipcRenderer.invoke('pdf:print', invoice),
  updateRates:         (rates)      => ipcRenderer.invoke('data:update-rates', rates),
});
