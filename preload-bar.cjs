// The desktop control bar gets these two things and nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bar', {
  onState: cb => ipcRenderer.on('bar:state', (_e, s) => cb(s)),
  control: (action, id) => ipcRenderer.invoke('desktop:control', action, id),
  say: text => ipcRenderer.invoke('desktop:say', text),
  typing: on => ipcRenderer.invoke('desktop:typing', on),
  size: (w, h) => ipcRenderer.invoke('desktop:size', w, h),
});
