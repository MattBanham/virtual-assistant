const {contextBridge,ipcRenderer}=require("electron");
contextBridge.exposeInMainWorld("desktopSetup",{onStatus:(fn)=>ipcRenderer.on("setup-status",(_e,data)=>fn(data)),retry:()=>ipcRenderer.send("retry-setup")});
