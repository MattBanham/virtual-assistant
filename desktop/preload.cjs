const {contextBridge,ipcRenderer}=require("electron");
contextBridge.exposeInMainWorld("desktopSetup",{onStatus:(fn)=>ipcRenderer.on("setup-status",(_e,data)=>fn(data)),retry:()=>ipcRenderer.send("retry-setup")});

contextBridge.exposeInMainWorld("desktopView",{
  get:()=>ipcRenderer.invoke("desktop-view:get"),
  setMini:value=>ipcRenderer.invoke("desktop-view:mini",value),
  setMuted:value=>ipcRenderer.invoke("desktop-view:mute",value),
  onState:fn=>ipcRenderer.on("desktop-view:state",(_e,state)=>fn(state))
});
