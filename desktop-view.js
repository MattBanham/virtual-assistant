// Compact view controls mirror the existing live conversation, never create a second session.
(function(){
  const bridge=window.desktopView;
  const toggle=document.getElementById("miniToggle");
  if(!bridge)return;
  const fullSound=document.getElementById("fullSoundToggle");
  let mini=false,muted=false,busy=false;
  const micButton=document.getElementById("miniMic");
  const muteButton=document.getElementById("miniMute");
  const interruptButton=document.getElementById("miniInterrupt");
  const mainMic=document.getElementById("micBtn");
  const mainInterrupt=document.getElementById("interruptBtn");
  const barge=document.getElementById("bargeIn");
  const miniBarge=document.getElementById("miniBargeIn");
  function syncBarge(){
    const enabled=barge.checked;
    miniBarge.setAttribute("aria-pressed",String(enabled));
    miniBarge.title=(enabled?"Voice interruption on":"Voice interruption off")+" · Speak to interrupt while the microphone is active";
  }
  miniBarge.onclick=()=>{barge.checked=!barge.checked;barge.dispatchEvent(new Event("change",{bubbles:true}));};
  barge.addEventListener("change",syncBarge);
  syncBarge();
  function syncMic(){
    const active=mainMic.textContent==="Stop microphone";
    micButton.setAttribute("aria-pressed",String(active));
    micButton.title=active?"Stop microphone":"Start microphone";
    micButton.querySelector("span").textContent=active?"Mic on":"Mic off";
    micButton.disabled=mainMic.disabled;
  }
  function applyState(state){
    if(!state)return;
    mini=!!state.mini;muted=!!state.muted;
    document.body.classList.toggle("mini-view",mini);
    toggle.querySelector("span").textContent=mini?"Expand":"Mini view";
    toggle.title=mini?"Return to full view":"Switch to mini view";
    toggle.setAttribute("aria-label",toggle.title);
    toggle.setAttribute("aria-pressed",String(mini));
    muteButton.setAttribute("aria-pressed",String(muted));
    muteButton.title=muted?"Unmute assistant audio":"Mute assistant audio";
    muteButton.querySelector("span").textContent=muted?"Muted":"Sound on";
    fullSound.textContent=muted?"Muted":"Sound on";fullSound.title=muteButton.title;fullSound.setAttribute("aria-pressed",String(muted));
    syncMic();syncBarge();
  }
  bridge.onState(applyState);
  bridge.get().then(state=>{if(state){applyState(state);toggle.hidden=false;fullSound.hidden=false;}}).catch(console.warn);
  toggle.onclick=async()=>{
    if(busy)return;
    busy=true;toggle.disabled=true;
    try{applyState(await bridge.setMini(!mini));}catch(e){console.warn(e);}
    finally{busy=false;toggle.disabled=false;}
  };
  fullSound.onclick= muteButton.onclick=async()=>{try{applyState(await bridge.setMuted(!muted));}catch(e){console.warn(e);}};
  micButton.onclick=()=>mainMic.click();
  interruptButton.onclick=()=>mainInterrupt.click();
  new MutationObserver(syncMic).observe(mainMic,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["disabled"]});
  syncMic();
})();
