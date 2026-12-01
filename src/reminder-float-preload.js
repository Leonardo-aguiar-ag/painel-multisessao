const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('reminderFloater', {
  getData: () => ipcRenderer.invoke('reminders:floating:get'),
  action: (action, id = '') => ipcRenderer.invoke('reminders:floating:action', action, id),
  onData: (callback) => subscribe('reminders:floating:data', callback)
});
