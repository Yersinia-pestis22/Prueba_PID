const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('plc', {
  sendCommand(command) {
    return ipcRenderer.invoke('plc:set-command', command);
  },
  requestAnalogValue() {
    return ipcRenderer.invoke('plc:request-analog-value');
  },
  onAnalogValue(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('plc:analog-value', listener);
    return () => ipcRenderer.removeListener('plc:analog-value', listener);
  },
  onStatus(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('plc:status', listener);
    return () => ipcRenderer.removeListener('plc:status', listener);
  },
});
