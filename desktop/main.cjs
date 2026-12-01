const {app,BrowserWindow,ipcMain,session,shell,systemPreferences}=require("electron");
const {spawn}=require("node:child_process");
const fs=require("node:fs");
const path=require("node:path");
const net=require("node:net");
const os=require("node:os");
const http=require("node:http");
const {setTimeout:delay}=require("node:timers/promises");

if(process.env.VA_DESKTOP_SMOKE==="1"&&process.env.VA_DESKTOP_SMOKE_PROFILE)app.setPath("userData",process.env.VA_DESKTOP_SMOKE_PROFILE);
let win, child, setupChild, origin, lifecycleDir, shutdownFile, quitting=false, ready=false, started=false;
const source=app.isPackaged?path.join(process.resourcesPath,"backend"):path.resolve(__dirname,"..");
const data=path.join(app.getPath("userData"),"local-runtime");
const venv=path.join(data,"venv");
const smoke=process.env.VA_DESKTOP_SMOKE==="1";
const python=(smoke&&process.env.VA_DESKTOP_TEST_PYTHON)||path.join(venv,process.platform==="win32"?"Scripts/python.exe":"bin/python");
const bundledUv=path.join(app.isPackaged?path.join(process.resourcesPath,"runtime"):path.join(source,"desktop-runtime"),process.platform==="win32"?"uv.exe":"uv");
const uv=fs.existsSync(bundledUv)?bundledUv:process.env.VA_UV||"uv";
let logs=[];
function status(text,detail=""){
  logs.push(String(detail||text).slice(-3000));
  if(smoke)console.log(text,detail);logs=logs.slice(-18);
  if(win&&!win.isDestroyed())win.webContents.send("setup-status",{text,detail:logs.join("\n")});
}
function environment(){
  return {...process.env,VA_VENV_DIR:venv,VA_UV:uv,UV_PYTHON_INSTALL_DIR:path.join(data,"python")};
}
function command(exe,args,env){
  return new Promise((resolve,reject)=>{
    const proc=spawn(exe,args,{cwd:source,env,windowsHide:true,detached:process.platform!=="win32",stdio:["ignore","pipe","pipe"]});
    setupChild=proc;
    proc.stdout.on("data",b=>status("Preparing local AI runtime…",b.toString()));
    proc.stderr.on("data",b=>status("Preparing local AI runtime…",b.toString()));
    proc.on("error",reject);
    proc.on("exit",(code)=>{setupChild=null;code===0?resolve():reject(Error("Runtime setup exited with code "+code));});
  });
}
function probe(port){
  return new Promise((resolve,reject)=>{
    const req=http.get({host:"127.0.0.1",port,path:"/healthz",agent:false,timeout:2000},res=>{
      let body="";
      res.setEncoding("utf8");
      res.on("data",chunk=>{body+=chunk;});
      res.on("end",()=>{try{if(res.statusCode!==200||JSON.parse(body).status!=="ok")throw Error("HTTP "+res.statusCode);resolve();}catch(e){reject(e);}});
      res.on("error",reject);
    });
    req.on("timeout",()=>req.destroy(Error("Loopback probe timed out")));
    req.on("error",reject);
  });
}
function freePort(){
  return new Promise((resolve,reject)=>{
    const s=net.createServer();s.once("error",reject);
    s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p));});
  });
}
function requestBackendStop(){
  if(shutdownFile)try{fs.writeFileSync(shutdownFile,"stop");}catch(e){console.error("Shutdown signal failed",e.message);}
}
function clearLifecycle(){
  if(lifecycleDir)try{fs.rmSync(lifecycleDir,{recursive:true,force:true});}catch{}
  lifecycleDir=shutdownFile=null;
}
async function prepare(){
  if(started||quitting||child)return;
  started=true;
  try{
    fs.mkdirSync(data,{recursive:true});
    const env=environment();
    const stamp=path.join(data,"setup-version");
    if(!(smoke&&process.env.VA_DESKTOP_TEST_PYTHON)&&(!fs.existsSync(python)||!fs.existsSync(stamp)||fs.readFileSync(stamp,"utf8")!==app.getVersion())){
      status("Installing local runtime","First launch installs Python and inference libraries. Model downloads are separate.");
      await command(uv,["run","--no-project","--python","3.12","--", "python",path.join(source,"setup.py"),"--no-launch"],env);
      fs.writeFileSync(stamp,app.getVersion());
    }
    if(quitting)return;
    const port=await freePort();let llmPort=await freePort();while(llmPort===port)llmPort=await freePort();
    origin="http://127.0.0.1:"+port;
    env.VA_PORT=String(port);env.VA_LLM_PORT=String(llmPort);
    lifecycleDir=fs.mkdtempSync(path.join(os.tmpdir(),"virtual-assistant-"));
    shutdownFile=path.join(lifecycleDir,"stop");
    env.VA_SHUTDOWN_FILE=shutdownFile;
    env.VA_PARENT_PID=String(process.pid);
    env.PYTHONUNBUFFERED="1";
    status("Starting local assistant…");
    child=spawn(python,["-u","-m","server.desktop"],{cwd:source,env,windowsHide:true,detached:process.platform!=="win32",stdio:["ignore","pipe","pipe"]});
    child.stdout.on("data",b=>status("Starting local assistant…",b.toString()));
    child.stderr.on("data",b=>status("Starting local assistant…",b.toString()));
    child.on("error",e=>{status("Backend failed",e.message);});
    child.on("exit",code=>{child=null;clearLifecycle();ready=false;if(!quitting){started=false;win?.loadFile(path.join(__dirname,"setup.html")).then(()=>status("Local server stopped","Exit code "+code));}});
    let lastError="No health response";
    const deadline=Date.now()+60000;
    while(Date.now()<deadline&&!quitting){
      if(!child)throw Error("Backend stopped");
      try{await probe(port);ready=true;break;}catch(e){lastError=e.message;}
      await delay(250);
    }
    if(!ready){if(quitting)return;throw Error("Local backend did not become ready: "+lastError);}
    if(!quitting){await session.defaultSession.setProxy({mode:"direct"});await win.loadURL(origin);}
    if(smoke&&!quitting){
      const valid=await win.webContents.executeJavaScript("Boolean(document.getElementById('modelSelect') && document.getElementById('micBtn') && document.getElementById('modelManager'))");
      if(!valid)throw Error("Desktop UI elements missing");
      const revision=await win.webContents.executeJavaScript("typeof THREE !== 'undefined' ? THREE.REVISION : null");
      if(revision!=="187")throw Error("Three.js bundle missing or unexpected revision: "+revision);
      if(process.env.VA_DESKTOP_TEST_AVATAR==="1"){
        const result=await win.webContents.executeJavaScript(`(async()=>{
          const deadline=Date.now()+20000;
          while(Date.now()<deadline && !allMeshes.some(m=>m.userData.isNeuralNet)) await new Promise(r=>setTimeout(r,100));
          await appearanceReady;
          const brain=()=>allMeshes.filter(m=>m.userData.isNeuralNet);
          if(!brain().length||!facePoints) throw Error("Real character not loaded");
          const check=(v)=>brain().every(m=>m.visible===v);
          const checkbox=document.getElementById("neuralBrainToggle");
          const mode=document.getElementById("renderModeToggle");
          if(checkbox.checked||!check(false))throw Error("Brain not hidden by default");
          mode.click();if(!check(false))throw Error("Brain appeared in point cloud");
          checkbox.click();await appearanceWrite;if(!check(true))throw Error("Brain toggle did not show asset");
          const saved=await fetch("/v1/appearance").then(r=>r.json());
          if(!saved.show_neural_brain)throw Error("Brain preference not persisted");
          mode.click();if(!check(true))throw Error("Brain visibility lost on render mode change");
          checkbox.click();await appearanceWrite;if(!check(false))throw Error("Brain toggle did not hide asset");
          return {brainMeshes:brain().length,faceMorphs:Object.keys(facePoints.morphTargetDictionary).length};
        })()`);
        console.log("REAL_AVATAR_SMOKE_PASS",JSON.stringify(result));
      }
      if(process.env.VA_DESKTOP_TEST_TONGUE==="1"){
        const result=await win.webContents.executeJavaScript(`(async()=>{
          const deadline=Date.now()+20000;
          while(!window.__tongueRigReady&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
          if(!tongueMesh||!facePoints)throw Error("Tongue or head failed to load");
          const savedPlaying=isPlaying;
          isPlaying=true;
          applyArticulation("TH",.25);
          syncTongueTransform();
          const forward=tongueMesh.morphTargetDictionary.TipForward;
          if(tongueMesh.morphTargetInfluences[forward]<.8||!tongueMesh.visible||!tongueOccluder.visible)throw Error("TH pose failed");
          if(facePoints.morphTargetInfluences[facePoints.morphTargetDictionary.TH]<.7)throw Error("Face TH not synchronized");
          document.getElementById("renderModeToggle").click();
          syncTongueTransform();
          if(!tongueMesh.isPoints||tongueMesh.morphTargetInfluences[forward]<.8)throw Error("Point cloud tongue pose lost");
          document.getElementById("renderModeToggle").click();
          applyArticulation("REST",.25);syncTongueTransform();
          if(tongueMesh.visible||tongueOccluder.visible)throw Error("Rest failed");
          isPlaying=savedPlaying;resetTongue();
          return {tongueMorphs:Object.keys(tongueMesh.morphTargetDictionary).length,faceMorphs:Object.keys(facePoints.morphTargetDictionary).length};
        })()`);
        console.log("TONGUE_SMOKE_PASS",JSON.stringify(result));
      }
      if(process.env.VA_DESKTOP_TEST_TEETH==="1"){
        const result=await win.webContents.executeJavaScript(`(async()=>{
          const deadline=Date.now()+20000;
          while(!window.__dentalRigReady&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
          if(!window.__dentalRigReady||!tongueMesh||!facePoints)throw Error("Dental rig missing");
          const savedPlaying=isPlaying;isPlaying=true;
          const dental=()=>allMeshes.filter(o=>o.userData.isTeeth);
          applyArticulation("AA",.4);syncTongueTransform();
          let lower=dental().find(o=>o.userData.isLowerTeeth);
          const jaw=lower.morphTargetDictionary.JawOpen;
          if(dental().length!==2||!dental().every(o=>o.visible)||lower.morphTargetInfluences[jaw]<.41)throw Error("Dental jaw tracking failed");
          document.getElementById("renderModeToggle").click();syncTongueTransform();
          lower=dental().find(o=>o.userData.isLowerTeeth);
          if(!lower.isPoints||lower.morphTargetInfluences[jaw]<.41)throw Error("Dental point cloud lost jaw pose");
          document.getElementById("renderModeToggle").click();
          applyArticulation("TH",.4);syncTongueTransform();
          if(!dental().every(o=>o.visible)||!tongueMesh.visible)throw Error("Dental TH pose failed");
          applyArticulation("REST",.4);syncTongueTransform();
          if(dental().some(o=>o.visible)||tongueMesh.visible||tongueOccluder.visible)throw Error("Rest visibility failed");
          isPlaying=savedPlaying;resetTongue();
          return {arches:dental().length,lowerJawMorph:true};
        })()`);
        console.log("DENTAL_SMOKE_PASS",JSON.stringify(result));
      }
      console.log("DESKTOP_SMOKE_PASS "+origin);
      if(process.env.VA_DESKTOP_SMOKE_RESULT)fs.writeFileSync(process.env.VA_DESKTOP_SMOKE_RESULT,JSON.stringify({port,llmPort}));
      app.quit();
    }
  }catch(e){started=false;status("Setup failed — retry below",e.message);if(child)requestBackendStop();else clearLifecycle();if(smoke){process.exitCode=1;app.quit();}}
}
function isLocal(url){try{return !!origin&&new URL(url).origin===origin}catch{return false}}
function createWindow(){
  win=new BrowserWindow({width:1280,height:850,minWidth:780,minHeight:600,backgroundColor:"#090d12",title:"Virtual Assistant",icon:path.join(__dirname,"../assets/icon.png"),webPreferences:{preload:path.join(__dirname,"preload.cjs"),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.webContents.setWindowOpenHandler(({url})=>{if(url.startsWith("https://"))shell.openExternal(url);return {action:"deny"};});
  win.webContents.on("will-navigate",(e,url)=>{if(!isLocal(url)){e.preventDefault();if(url.startsWith("https://"))shell.openExternal(url);}});
  session.defaultSession.setPermissionCheckHandler((_wc,permission,requestingOrigin)=>permission==="media"&&isLocal(requestingOrigin));
  session.defaultSession.setPermissionRequestHandler((wc,permission,callback,details)=>{
    const requesting=details.requestingUrl||wc.getURL();
    if(permission!=="media"||!isLocal(requesting)||details.mediaTypes?.includes("video"))return callback(false);
    if(process.platform==="darwin"&&systemPreferences.getMediaAccessStatus("microphone")!=="granted")
      systemPreferences.askForMediaAccess("microphone").then(callback,()=>callback(false));
    else callback(true);
  });
  win.loadFile(path.join(__dirname,"setup.html")).then(()=>prepare());
}
ipcMain.on("retry-setup",e=>{if(e.sender===win?.webContents&&e.sender.getURL().startsWith("file:"))prepare();});
app.on("before-quit",e=>{
  if(quitting)return;
  if(!child&&!setupChild)return;
  e.preventDefault();quitting=true;
  if(setupChild){
    if(process.platform==="win32")spawn("taskkill",["/PID",String(setupChild.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"});
    else try{process.kill(-setupChild.pid,"SIGTERM")}catch{}
  }
  if(child){
    const proc=child;
    requestBackendStop(); // Parent handle and stop file replace the Windows stdin reader.
    const timer=setTimeout(()=>{
      if(proc.exitCode===null){
        if(process.platform==="win32")spawn("taskkill",["/PID",String(proc.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"});
        else try{process.kill(-proc.pid,"SIGKILL")}catch{}
      }
      app.quit();
    },12000);
    proc.once("exit",()=>{clearTimeout(timer);app.quit();});
  }else app.quit();
});
app.on("window-all-closed",()=>app.quit());
if(!app.requestSingleInstanceLock())app.quit();
else{app.on("second-instance",()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});app.whenReady().then(createWindow);}
