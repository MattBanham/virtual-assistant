const {app,BrowserWindow,ipcMain,session,shell,systemPreferences,screen}=require("electron");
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
    child.on("exit",code=>{child=null;clearLifecycle();ready=false;if(!quitting){started=false;if(mini)void setMini(false);win?.loadFile(path.join(__dirname,"setup.html")).then(()=>status("Local server stopped","Exit code "+code));}});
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
      if(process.env.VA_DESKTOP_TEST_AVATAR==="1"){
        const eyeResult=await win.webContents.executeJavaScript(`(()=>{try{
          const eyes=()=>allMeshes.filter(o=>o.userData.isPupil);
          const whites=()=>allMeshes.filter(o=>o.userData.isEyeWhite);
          if(eyes().length!==2||whites().length!==2||!eyeOccluder||!eyeAperture||pupilDepthMasks.size!==2)throw Error("Eyes missing");
          const seal=eyeOccluder.userData.eyeDepthSeal;
          if(seal.sealed!==6||seal.eyeBoundaries!==2)throw Error("Eye seal incomplete: "+JSON.stringify(seal));
          if(Math.abs(camera.position.y-.18)>.02)throw Error("Default camera elevation incorrect");
          const savedPlaying=isPlaying;isPlaying=true;
          currentEyeBlink.left=currentEyeBlink.right=0;applyEyeBlinkOverride();syncPupilsToHead();syncEyeSurfaces();
          if(!eyes().every(o=>o.visible&&o.material.wireframe&&o.material.color.getHex()===EYE_COLOR))throw Error("Wireframe eye design failed");
          if(!whites().every(o=>o.visible&&o.material.wireframe&&o.material.color.getHex()===EYE_WHITE_COLOR&&o.material.opacity<.5))throw Error("Subtle mesh eye whites missing");
          // Inspect the actual fitted whites against the posed head depth mask.
          const probe=new THREE.Scene();probe.background=new THREE.Color(0);
          const depth=eyeOccluder.clone();depth.material=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,side:THREE.DoubleSide});depth.renderOrder=0;depth.material.transparent=true;probe.add(depth);
          const aperture=eyeAperture.clone();aperture.material=eyeAperture.material.clone();aperture.onBeforeRender=eyeAperture.onBeforeRender;aperture.renderOrder=1;probe.add(aperture);
          for(const o of [...eyes(),...whites()]){
            const m=new THREE.Mesh(o.geometry,new THREE.MeshBasicMaterial({color:o.userData.isEyeWhite?0x00ff00:0x0000ff,side:THREE.DoubleSide,transparent:true,stencilWrite:true,stencilRef:1,stencilFunc:THREE.EqualStencilFunc,stencilWriteMask:0}));
            m.position.copy(o.position);m.quaternion.copy(o.quaternion);m.scale.copy(o.scale);m.renderOrder=2;m.frustumCulled=false;
            if(o.morphTargetInfluences){m.morphTargetDictionary=o.morphTargetDictionary;m.morphTargetInfluences=o.morphTargetInfluences.slice();}
            probe.add(m);
          }
          const target=new THREE.WebGLRenderTarget(256,256,{stencilBuffer:true}),pixels=new Uint8Array(256*256*4);
          const view=new THREE.PerspectiveCamera(42,1,.01,20);view.position.set(0,.15,1.8);view.lookAt(0,.15,0);view.updateMatrixWorld();
          const prior=renderer.getRenderTarget();
          function inspect(x,y,z,aimY=0){
            view.position.set(x,y,z);view.lookAt(0,aimY,0);view.updateMatrixWorld();
            renderer.setRenderTarget(target);renderer.clear();renderer.render(probe,view);renderer.readRenderTargetPixels(target,0,0,256,256,pixels);
            let iris=0,white=0;
            for(let i=0;i<pixels.length;i+=4){if(pixels[i+1]>80&&pixels[i+2]<20)white++;if(pixels[i+2]>80&&pixels[i+1]<20)iris++;}
            return {iris,white};
          }
          let views;
          try{
            views={front:inspect(0,.18,1.8),above:inspect(0,1.8,.15),neck:inspect(0,-2,-.4),leftEar:inspect(-2,0,-.25),rightEar:inspect(2,0,-.25),rear:inspect(0,0,-2)};
          }finally{renderer.setRenderTarget(prior);target.dispose();probe.traverse(o=>o.material?.dispose());}
          const {iris:irisPixels,white:whitePixels}=views.front;
          if(whitePixels<8||irisPixels<8)throw Error("Eye whites fit failed: "+JSON.stringify(views));
          for(const name of ["above","neck","leftEar","rightEar","rear"])if(views[name].iris||views[name].white)throw Error("Eye depth leak: "+JSON.stringify(views));
          updateFaceDynamics(1000);updateFaceDynamics(3100);
          if(!eyes().every(o=>o.material.opacity===.9&&o.material.color.getHex()===EYE_COLOR))throw Error("Eye colour/brightness changed");
          currentEyeBlink.left=currentEyeBlink.right=1;applyEyeBlinkOverride();syncPupilsToHead();syncEyeSurfaces();
          if([...eyes(),...whites()].some(o=>o.visible))throw Error("Closed eyes still visible");
          currentEyeBlink.left=currentEyeBlink.right=0;applyEyeBlinkOverride();syncPupilsToHead();syncEyeSurfaces();
          document.getElementById("renderModeToggle").click();syncEyeSurfaces();
          if(!eyes().every(o=>o.isPoints&&o.material.color.getHex()===EYE_COLOR)||!whites().every(o=>o.isPoints))throw Error("Point cloud eyes failed");
          document.getElementById("renderModeToggle").click();syncEyeSurfaces();
          isPlaying=savedPlaying;
          return {eyes:eyes().length,whites:whites().length,irisPixels,whitePixels,seal,views,stableColour:true,blink:true,wireframe:true,pointCloud:true};
        }catch(e){return {failure:e.message,stack:e.stack}}})()`);
        if(eyeResult.failure)throw Error(JSON.stringify(eyeResult));
        console.log("EYE_SMOKE_PASS",JSON.stringify(eyeResult));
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
      if(process.env.VA_DESKTOP_TEST_INTERIOR==="1"){
        const result=await win.webContents.executeJavaScript(`(async()=>{
          const deadline=Date.now()+20000;
          while(!window.__mouthInteriorReady&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
          if(!window.__mouthInteriorReady||!tongueMesh||!facePoints)throw Error("Mouth interior missing");
          const savedPlaying=isPlaying;isPlaying=true;
          const interior=()=>allMeshes.filter(o=>o.userData.isMouthInterior);
          const cavity=()=>interior().find(o=>o.userData.isCavity);
          const lower=()=>interior().find(o=>o.name==="LowerGum");
          applyArticulation("AA",.4);syncTongueTransform();
          if(interior().length!==3||!interior().every(o=>o.visible)||!cavityBacking.visible)throw Error("Interior opening failed");
          const value=(o,name)=>o.morphTargetInfluences[o.morphTargetDictionary[name]];
          if(Math.abs(value(cavity(),"JawOpen")-.42)>.01||Math.abs(value(lower(),"JawOpen")-.42)>.01)throw Error("Cavity jaw tracking failed");
          if(!tongueDepth.visible||!Array.from(gumOccluders.values()).every(o=>o.visible))throw Error("Interior depth masks failed");
          applyArticulation("OO",.4);syncTongueTransform();
          if(value(cavity(),"LipsPucker")<.20||value(cavity(),"OU")<.5)throw Error("Rounded vowel cavity movement failed");
          document.getElementById("renderModeToggle").click();syncTongueTransform();
          if(!interior().every(o=>o.isPoints)||value(cavity(),"LipsPucker")<.20)throw Error("Interior point cloud failed");
          document.getElementById("renderModeToggle").click();
          applyArticulation("K",.4);syncTongueTransform();
          if(value(cavity(),"kk")<.7)throw Error("Palate movement failed");
          applyArticulation("REST",.4);syncTongueTransform();
          if(interior().some(o=>o.visible)||cavityBacking.visible||tongueDepth.visible)throw Error("Interior rest visibility failed");
          isPlaying=savedPlaying;resetTongue();
          return {parts:interior().length,cavityMorphs:Object.keys(cavity().morphTargetDictionary).length};
        })()`);
        console.log("MOUTH_INTERIOR_SMOKE_PASS",JSON.stringify(result));
      }
      if(process.env.VA_DESKTOP_TEST_INTERIOR==="1"){
        const result=await win.webContents.executeJavaScript(`(async()=>{
          const savedPlaying=isPlaying;isPlaying=true;
          applyArticulation("AA",.4);syncTongueTransform();
          const seal=tongueOccluder.userData.oralDepthSeal;
          if(seal.sealed!==7||seal.mouthBoundaries!==1||seal.capTriangles<=0)throw Error("Non-mouth seal incomplete: "+JSON.stringify(seal));
          if(tongueOccluder.geometry.index.count!==facePoints.geometry.index.count+seal.capTriangles*3)throw Error("Visible head geometry was altered");
          // GPU depth readback in an isolated scene, using the live posed
          // head mask and oral surfaces. Red pixels indicate exposed internals.
          const probe=new THREE.Scene();
          probe.background=new THREE.Color(0);
          const depth=tongueOccluder.clone();
          depth.material=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,side:THREE.DoubleSide});
          depth.renderOrder=10;depth.visible=true;depth.material.transparent=true;depth.onBeforeRender=tongueOccluder.onBeforeRender;probe.add(depth);
          syncEyeSurfaces();
          const eyeDepth=eyeOccluder.clone();eyeDepth.material=eyeOccluder.material.clone();probe.add(eyeDepth);
          const aperture=eyeAperture.clone();aperture.material=eyeAperture.material.clone();aperture.onBeforeRender=eyeAperture.onBeforeRender;probe.add(aperture);
          const eyeMaterial=new THREE.MeshBasicMaterial({color:0x00ff00,side:THREE.DoubleSide,transparent:true,stencilWrite:true,stencilRef:1,stencilFunc:THREE.EqualStencilFunc,stencilWriteMask:0});
          for(const o of allMeshes.filter(o=>o.userData.isPupil||o.userData.isEyeWhite)){
            const m=new THREE.Mesh(o.geometry,eyeMaterial);m.position.copy(o.position);m.quaternion.copy(o.quaternion);m.scale.copy(o.scale);
            if(o.morphTargetInfluences){m.morphTargetDictionary=o.morphTargetDictionary;m.morphTargetInfluences=o.morphTargetInfluences.slice();}
            m.renderOrder=6;m.frustumCulled=false;probe.add(m);
          }
          const material=new THREE.MeshBasicMaterial({color:0xff0000,side:THREE.DoubleSide,transparent:true});
          for(const o of allMeshes.filter(o=>o.userData.isTeeth||o.userData.isTongue||o.userData.isMouthInterior)){
            const m=new THREE.Mesh(o.geometry,material);
            m.position.copy(o.position);m.quaternion.copy(o.quaternion);m.scale.copy(o.scale);
            if(o.morphTargetInfluences){m.morphTargetDictionary=o.morphTargetDictionary;m.morphTargetInfluences=o.morphTargetInfluences.slice();}
            m.renderOrder=11;m.frustumCulled=false;probe.add(m);
          }
          const target=new THREE.WebGLRenderTarget(256,256,{stencilBuffer:true});
          const pixels=new Uint8Array(256*256*4);
          const view=new THREE.PerspectiveCamera(60,1,.01,20);
          const prior=renderer.getRenderTarget();
          function exposed(x,y,z){
            view.position.set(x,y,z);view.lookAt(0,-.16,0);view.updateMatrixWorld();
            renderer.setRenderTarget(target);renderer.clear();renderer.render(probe,view);
            renderer.readRenderTargetPixels(target,0,0,256,256,pixels);
            let count=0,eyeCount=0;for(let i=0;i<pixels.length;i+=4){if(pixels[i]>80&&pixels[i+1]<20&&pixels[i+2]<20)count++;if(pixels[i+1]>80&&pixels[i]<20&&pixels[i+2]<20)eyeCount++;}
            return {oral:count,eyes:eyeCount};
          }
          let views;
          try{
            views={front:exposed(0,0,1.8),neck:exposed(0,-2,-.4),leftEar:exposed(-2,0,-.25),rightEar:exposed(2,0,-.25),rear:exposed(0,0,-2)};
          }finally{
            renderer.setRenderTarget(prior);target.dispose();material.dispose();depth.material.dispose();eyeMaterial.dispose();eyeDepth.material.dispose();aperture.material.dispose();
          }
          if(views.front.oral<20||views.front.eyes<8||["neck","leftEar","rightEar","rear"].some(k=>views[k].oral||views[k].eyes))throw Error("Oral depth leak: "+JSON.stringify(views));
          applyArticulation("REST",.4);syncTongueTransform();isPlaying=savedPlaying;resetTongue();
          return {seal,views};
        })()`);
        console.log("ORAL_OCCLUSION_SMOKE_PASS",JSON.stringify(result));
      }
      if(process.env.VA_DESKTOP_TEST_TEETH==="1"){
        const result=await win.webContents.executeJavaScript(`(()=>{
          try{
            const savedPlaying=isPlaying,savedCues=expressionCues;isPlaying=false;
            const now=audioContext?.currentTime??0;
            const rest={head:ARTICULATION.REST[0],tongue:{},visible:false,resting:true};
            const teeth=()=>allMeshes.filter(o=>o.userData.isTeeth);
            const jaw=()=>facePoints.morphTargetInfluences[facePoints.morphTargetDictionary.JawOpen];
            function pose(mood){
                expressionCues=[{mood,start:now-.4,end:now+1}];
                applySpeechMotion(rest,.1,true);syncTongueTransform();
            }
            for(const mood of ["smile","excited","surprised","thoughtful","sad"]){
                pose(mood);
                if(jaw()>.021||tongueMesh.visible||teeth().some(o=>o.visible))throw Error("Open-mouth resting "+mood);
            }
            pose("happy");
            if(jaw()<.065||jaw()>.11||tongueMesh.visible||!teeth().every(o=>o.visible))throw Error("Grin rig failed");
            const probe=new THREE.Scene();probe.background=new THREE.Color(0);
            const depth=tongueOccluder.clone();depth.material=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,side:THREE.DoubleSide});depth.renderOrder=0;probe.add(depth);
            const material=new THREE.MeshBasicMaterial({color:0xffffff,side:THREE.DoubleSide});
            for(const o of teeth()){
              const m=new THREE.Mesh(o.geometry,material);m.position.copy(o.position);m.quaternion.copy(o.quaternion);m.scale.copy(o.scale);
              if(o.morphTargetInfluences){m.morphTargetDictionary=o.morphTargetDictionary;m.morphTargetInfluences=o.morphTargetInfluences.slice();}
              m.renderOrder=1;m.frustumCulled=false;probe.add(m);
            }
            const target=new THREE.WebGLRenderTarget(512,512),pixels=new Uint8Array(512*512*4);
            const view=new THREE.PerspectiveCamera(42,1,.01,20);view.position.set(0,.18,1.8);view.lookAt(0,0,0);view.updateMatrixWorld();
            const prior=renderer.getRenderTarget();let toothPixels=0;
            try{renderer.setRenderTarget(target);renderer.clear();renderer.render(probe,view);renderer.readRenderTargetPixels(target,0,0,512,512,pixels);
              for(let i=0;i<pixels.length;i+=4)if(pixels[i]>80&&pixels[i+1]>80&&pixels[i+2]>80)toothPixels++;
            }finally{renderer.setRenderTarget(prior);target.dispose();material.dispose();depth.material.dispose();}
            if(toothPixels<20)throw Error("Grin teeth not exposed: "+toothPixels);
            const result={toothPixels,jaw:jaw(),tongueHidden:true,otherMoodsClosed:true};
            pose("beam");
            if(jaw()>.001||dentalClench<.999||tongueMesh.visible||!teeth().every(o=>o.visible))throw Error("Clenched grin failed");
            const lower=teeth().find(o=>o.userData.isLowerTeeth),upper=teeth().find(o=>!o.userData.isLowerTeeth);
            const offset=lower.position.clone().sub(upper.position).applyQuaternion(facePoints.quaternion.clone().invert()).divide(facePoints.scale);
            if(Math.abs(offset.z+.0101)>.00001||Math.abs(offset.y+.001)>.00001)throw Error("Lower teeth closure offset failed");
            const gum=allMeshes.find(o=>o.name==="LowerGum"),cavity=allMeshes.find(o=>o.userData.isCavity);
            if(gum.position.distanceTo(lower.position)>.00001||cavity.morphTargetInfluences[cavity.morphTargetDictionary.DentalClose]<.999)throw Error("Gum/cavity tracking failed");
            // Use the real posed arch meshes with the oral mask to verify
            // that both rows remain visible in the new closed-jaw smile.
            const grinScene=new THREE.Scene();grinScene.background=new THREE.Color(0);
            const grinMask=tongueOccluder.clone();grinMask.material=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,side:THREE.DoubleSide});grinMask.renderOrder=0;grinScene.add(grinMask);
            for(const o of teeth()){
              const m=new THREE.Mesh(o.geometry,new THREE.MeshBasicMaterial({color:o.userData.isLowerTeeth?0x00ff00:0xff0000,side:THREE.DoubleSide}));
              m.position.copy(o.position);m.quaternion.copy(o.quaternion);m.scale.copy(o.scale);
              if(o.morphTargetInfluences){m.morphTargetDictionary=o.morphTargetDictionary;m.morphTargetInfluences=o.morphTargetInfluences.slice();}
              m.renderOrder=1;m.frustumCulled=false;grinScene.add(m);
            }
            const grinTarget=new THREE.WebGLRenderTarget(512,512),grinPixels=new Uint8Array(512*512*4);
            let topPixels=0,bottomPixels=0;
            try{renderer.setRenderTarget(grinTarget);renderer.clear();renderer.render(grinScene,view);renderer.readRenderTargetPixels(grinTarget,0,0,512,512,grinPixels);
              for(let i=0;i<grinPixels.length;i+=4){if(grinPixels[i]>80&&grinPixels[i+1]<20)topPixels++;if(grinPixels[i+1]>80&&grinPixels[i]<20)bottomPixels++;}
            }finally{renderer.setRenderTarget(prior);grinTarget.dispose();grinScene.traverse(o=>o.material?.dispose());}
            if(topPixels<10||bottomPixels<10)throw Error("Clenched grin rows not visible: "+JSON.stringify({topPixels,bottomPixels}));
            result.clenched={topPixels,bottomPixels,lowerArchLift:Math.abs(offset.z)};
            expressionCues=[];applyArticulation("AA",.4);syncTongueTransform();
            if(dentalClench!==0||lower.position.distanceTo(upper.position)>.00001)throw Error("Clench leaked into speech");

            expressionCues=savedCues;isPlaying=savedPlaying;applyArticulation("REST",.4);syncTongueTransform();
            return result;
          }catch(e){return {failure:e.message};}
        })()`);
        if(result.failure)throw Error(result.failure);
        console.log("TERMINAL_SMILE_SMOKE_PASS",JSON.stringify(result));
      }
      if(process.env.VA_DESKTOP_TEST_AVATAR==="1"){
        const result=await win.webContents.executeJavaScript(`(()=>{
          try{
            const savedCues=expressionCues,savedPlaying=isPlaying;
            const now=audioContext?.currentTime??0;
            const eyes=()=>allMeshes.filter(o=>o.userData.isPupil||o.userData.isEyeWhite);
            const eyeSide=o=>o.userData.isEyeWhite?o.userData.side:o.name.toLowerCase().includes("left")?"L":"R";
            isPlaying=true;
            // Simulate a simultaneous automatic blink; the wink must win.
            currentEyeBlink.left=currentEyeBlink.right=1;
            expressionCues=[{mood:"wink",start:now-.28,end:now+1.07}];
            applyEyeBlinkOverride();syncPupilsToHead();syncEyeSurfaces();
            const weights=getEyeBlinkTargets();
            if(weights.EyeBlink_L!==1||weights.EyeBlink_R!==0)throw Error("Wink blink arbitration failed");
            if(eyes().length!==4||eyes().some(o=>o.visible!==(eyeSide(o)==="R")))throw Error("Wink iris/sclera visibility failed");
            if(pupilDepthMasks.get("L").visible||!pupilDepthMasks.get("R").visible)throw Error("Wink depth mask failed");
            updateBlink(performance.now());
            if(currentEyeBlink.left!==0||currentEyeBlink.right!==0||isBlinking)throw Error("Automatic blink interfered with wink");
            expressionCues=[{mood:"wink",start:now-.8,end:now+.55}];
            applyEyeBlinkOverride();syncPupilsToHead();syncEyeSurfaces();
            if(!eyes().every(o=>o.visible))throw Error("Wink did not reopen both eyes");
            expressionCues=savedCues;isPlaying=savedPlaying;
            return {leftClosed:true,rightOpen:true,reopened:true,blinkSuppressed:true};
          }catch(e){return {failure:e.message};}
        })()`);
        if(result.failure)throw Error(result.failure);
        console.log("WINK_SMOKE_PASS",JSON.stringify(result));
      }
      // Exercise the actual preload IPC, CSS and same-renderer round trip on every CI platform.
      const initialBounds=win.getBounds();
      const beforeUrl=win.webContents.getURL();
      const miniature=await win.webContents.executeJavaScript(`(async()=>{
        window.__miniSessionTest={marker:"same renderer"};
        for(const id of ["tongueDemo","expressionDemo","visemeSlider","audioFile","playBtn","stopBtn","tongueStatus","teethStatus","interiorStatus"])if(document.getElementById(id))throw Error("Developer controls still exposed: "+id);
        if(!document.getElementById("neuralBrainToggle")||!document.getElementById("renderModeToggle"))throw Error("Appearance controls missing");
        if(document.getElementById("bargeIn").parentElement.textContent.includes("experimental"))throw Error("Outdated interruption label");
        const before=document.getElementById("chatMessages");
        const state=await desktopView.setMini(true);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        if(!state?.mini||!document.body.classList.contains("mini-view"))throw Error("Mini layout not active");
        if(getComputedStyle(document.querySelector(".sidebar")).display!=="none")throw Error("Sidebar visible in mini");
        if(getComputedStyle(document.getElementById("miniControls")).display==="none")throw Error("Mini controls missing");
        const barge=document.getElementById("bargeIn"), miniBarge=document.getElementById("miniBargeIn");
        if(getComputedStyle(miniBarge).display==="none"||miniBarge.getAttribute("aria-pressed")!=="true"||!barge.checked)throw Error("Mini voice interruption default failed");
        miniBarge.click();
        if(barge.checked||miniBarge.getAttribute("aria-pressed")!=="false")throw Error("Mini voice interruption did not disable shared setting");
        const left=miniBarge.getBoundingClientRect(), right=document.getElementById("faceState").getBoundingClientRect();
        if(left.right>right.left||left.width<=0||left.height<=0)throw Error("Mini interruption overlaps status");
        if(document.getElementById("miniControls").children.length!==3)throw Error("Quick controls changed");
        if(document.getElementById("miniMic").getAttribute("aria-pressed")!=="false")throw Error("Interruption unexpectedly enabled microphone");
        const muted=await desktopView.setMuted(true);
        if(!muted?.muted)throw Error("Mute not applied");
        return {same:before===document.getElementById("chatMessages"),width:innerWidth,height:innerHeight};
      })()`);
      if(!miniature.same||!win.isAlwaysOnTop()||!win.webContents.isAudioMuted()||win.getBounds().width>330)throw Error("Mini native state failed");
      const restored=await win.webContents.executeJavaScript(`(async()=>{
        await desktopView.setMuted(false);const state=await desktopView.setMini(false);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const barge=document.getElementById("bargeIn"),miniBarge=document.getElementById("miniBargeIn");
        if(barge.checked||miniBarge.getAttribute("aria-pressed")!=="false"||getComputedStyle(miniBarge).display!=="none")throw Error("Voice interruption lost on expand");
        barge.click();
        if(!barge.checked||miniBarge.getAttribute("aria-pressed")!=="true")throw Error("Full view interruption did not synchronize");
        return !state.mini&&!document.body.classList.contains("mini-view")&&window.__miniSessionTest?.marker==="same renderer"&&getComputedStyle(document.querySelector(".sidebar")).display!=="none";
      })()`);
      const afterBounds=win.getBounds();
      if(!restored||win.isAlwaysOnTop()||win.webContents.isAudioMuted()||beforeUrl!==win.webContents.getURL()||Math.abs(afterBounds.width-initialBounds.width)>4||Math.abs(afterBounds.height-initialBounds.height)>4)throw Error("Mini restore failed");
      console.log("MINI_VIEW_SMOKE_PASS",JSON.stringify(miniature));
      console.log("DESKTOP_SMOKE_PASS "+origin);
      if(process.env.VA_DESKTOP_SMOKE_RESULT)fs.writeFileSync(process.env.VA_DESKTOP_SMOKE_RESULT,JSON.stringify({port,llmPort}));
      app.quit();
    }
  }catch(e){started=false;status("Setup failed — retry below",e.message);if(child)requestBackendStop();else clearLifecycle();if(smoke){process.exitCode=1;app.quit();}}
}
function isLocal(url){try{return !!origin&&new URL(url).origin===origin}catch{return false}}
// One window and one renderer: switching modes never reloads the conversation.
let mini=false, modeChanging=false, restoreWindow=null;
function viewState(){
  return {mini,muted:!!win&&!win.isDestroyed()&&win.webContents.isAudioMuted()};
}
function sendViewState(){
  if(win&&!win.isDestroyed())win.webContents.send("desktop-view:state",viewState());
}
function cornerBounds(display){
  const a=display.workArea, margin=14;
  const width=Math.min(320,a.width), height=Math.min(390,a.height);
  return {x:a.x+Math.max(0,a.width-width-margin),y:a.y+Math.min(margin,Math.max(0,a.height-height)),width,height};
}
function waitWindowEvent(name,action){
  return new Promise(resolve=>{
    let timer;
    const done=()=>{clearTimeout(timer);win?.removeListener(name,done);resolve();};
    win.once(name,done);timer=setTimeout(done,1800);action();
  });
}
async function setMini(value){
  if(!win||win.isDestroyed()||modeChanging||mini===value)return viewState();
  modeChanging=true;
  try{
    if(value){
      const display=screen.getDisplayMatching(win.getBounds());
      restoreWindow={bounds:win.getNormalBounds(),maximized:win.isMaximized(),fullscreen:win.isFullScreen(),alwaysOnTop:win.isAlwaysOnTop()};
      if(restoreWindow.fullscreen)await waitWindowEvent("leave-full-screen",()=>win.setFullScreen(false));
      if(win.isMaximized())win.unmaximize();
      if(win.isMinimized())win.restore();
      mini=true;
      win.setMinimumSize(240,280);
      win.setAlwaysOnTop(true,"floating");
      win.setBounds(cornerBounds(display));
      win.setResizable(false);
    }else{
      mini=false;
      win.setResizable(true);
      win.setAlwaysOnTop(restoreWindow?.alwaysOnTop||false);
      win.setMinimumSize(780,600);
      if(restoreWindow){
        win.setBounds(restoreWindow.bounds);
        if(restoreWindow.maximized)win.maximize();
        if(restoreWindow.fullscreen)win.setFullScreen(true);
      }
      restoreWindow=null;
    }
    sendViewState();
    return viewState();
  }finally{modeChanging=false;}
}
function trustedViewRequest(e){
  return win&&!win.isDestroyed()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame&&isLocal(e.senderFrame.url);
}
ipcMain.handle("desktop-view:get",e=>trustedViewRequest(e)?viewState():null);
ipcMain.handle("desktop-view:mini",async(e,value)=>trustedViewRequest(e)&&typeof value==="boolean"?await setMini(value):null);
ipcMain.handle("desktop-view:mute",(e,value)=>{
  if(!trustedViewRequest(e)||typeof value!=="boolean")return null;
  win.webContents.setAudioMuted(value);sendViewState();return viewState();
});
function keepMiniVisible(){
  if(!mini||!win||win.isDestroyed())return;
  const bounds=win.getBounds(), display=screen.getDisplayMatching(bounds),a=display.workArea;
  if(bounds.x<a.x||bounds.y<a.y||bounds.x+bounds.width>a.x+a.width||bounds.y+bounds.height>a.y+a.height){
    win.setResizable(true);win.setBounds(cornerBounds(display));win.setResizable(false);
  }
}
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
  screen.on("display-removed",keepMiniVisible);
  screen.on("display-metrics-changed",keepMiniVisible);
  win.on("closed",()=>{screen.removeListener("display-removed",keepMiniVisible);screen.removeListener("display-metrics-changed",keepMiniVisible);});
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
