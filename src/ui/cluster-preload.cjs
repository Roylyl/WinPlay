const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('instrument',{
  send:message=>ipcRenderer.send('cluster-input',message),
  listen:listener=>ipcRenderer.on('cluster',(_event,message)=>listener(message))
});
