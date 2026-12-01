// Conversation controller; audio and morph playback use the preserved character renderer.
const $ = id => document.getElementById(id);
const systemPrompt = {role:"system",content:"You are a helpful local conversational assistant. Speak naturally, keep responses concise and avoid markdown, lists and spoken formatting unless requested. When appropriate, use an occasional emoji (such as 🙂, 😄, 🚀, ✨ or 🤔) to convey emotion; emoji are silent facial expression cues, not spoken words. Do not force emojis into every response."};
let history = [systemPrompt], models = [], turn = null, mic = null, loading = false;
let micProcessor, micSource, micMute, preRoll=[], captured=[], voiced=0, silent=0, utteranceStart=0, speechDuration=0;
let vadSocket=null, vadReady=false, vadPending=[], lastVad=0, micStarting=false;
function metric(id,ms){$(id).textContent=Number.isFinite(ms)?(ms<1000?Math.round(ms)+" ms":(ms/1000).toFixed(2)+" s"):"—";}
function state(title,hint){$("stageTitle").textContent=title;$("faceState").textContent=title;$("stageHint").textContent=hint;$("wave").classList.toggle("active",/Listening|Speaking/.test(title));$("chatStatus").textContent=hint;}
function rest(){state(mic?"Listening":"Ready to talk",mic?"Speak naturally; pause to send.":"Start the microphone or type a message.");}
function message(role,text){$("chatMessages").querySelector(".empty")?.remove();const el=document.createElement("div");el.className="message "+role;const label=document.createElement("b");label.textContent=role==="user"?"YOU":"ASSISTANT";const body=document.createElement("span");body.textContent=text;el.append(label,body);$("chatMessages").append(el);$("chatMessages").scrollTop=$("chatMessages").scrollHeight;return body;}
async function api(url,opts){const r=await fetch(url,opts);if(!r.ok){let detail=await r.text();try{detail=JSON.parse(detail).detail||detail}catch{}throw new Error(detail||r.statusText);}return r;}
const jsonPost=(body,signal)=>({method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal});
async function refreshHealth(){try{const h=await (await api("/healthz")).json();$("connectionDot").className="ready";$("connectionStatus").textContent="Local server online";$("engineStatus").textContent="Whisper: "+h.speech.stt+" · Kokoro: "+h.speech.tts+" · "+(h.speech_backend||"Local")+ (Object.keys(h.errors).length?" · "+Object.values(h.errors).join("; "):"");if(h.active_model && !loading) $("modelInfo").textContent=h.active_model===selected()?"Loaded: "+h.active_model:"Selected model not loaded · active: "+h.active_model;}catch(e){$("connectionDot").className="error";$("connectionStatus").textContent="Server unavailable";}}
async function init(){try{const [m,v]=await Promise.all([api("/v1/models?refresh=true").then(r=>r.json()),api("/v1/voices").then(r=>r.json())]);models=m.models;$("modelSelect").replaceChildren();for(const model of models){const o=new Option(model.label+" · "+model.gib+" GiB",model.id);$("modelSelect").add(o);}const preferred=localStorage.getItem("assistant-model");if(models.some(m=>m.id===preferred))$("modelSelect").value=preferred;else if(m.active)$("modelSelect").value=m.active;else {const recommended=models.find(x=>x.recommended==="qwen3-4b");if(recommended)$("modelSelect").value=recommended.id;}
$("voiceSelect").replaceChildren();for(const id of v.voices.filter(x=>/^[ab]/.test(x))){const regions={a:"US",b:"UK",j:"Japanese",z:"Chinese",e:"Spanish",f:"French",h:"Hindi",i:"Italian",p:"Portuguese"};const name=id.slice(3).replace(/^./,c=>c.toUpperCase());$("voiceSelect").add(new Option(name+" · "+(regions[id[0]]||id[0])+" "+(id[1]==="f"?"female":"male"),id));}$("voiceSelect").value=v.voices.filter(x=>/^[ab]/.test(x)).includes(localStorage.getItem("assistant-voice"))?localStorage.getItem("assistant-voice"):"af_heart";if(!models.length){state("Choose a model","Download a recommended model or add an existing model folder.");$("modelManager").open=true;}else if(!m.active&&!turn&&!loading) $("loadBtn").click();}catch(e){state("Offline",e.message);}refreshHealth();} 
let catalogBusy=false;
async function refreshCatalog(){
    if(catalogBusy)return;
    catalogBusy=true;
    try{
        const data=await (await api("/v1/catalog")).json();
        const container=$("recommendedModels");
        container.replaceChildren();
        let pending=false,changed=false;
        for(const m of data.catalog){
            const card=document.createElement("div");card.className="catalog-item";
            const title=document.createElement("strong");title.textContent=m.name+" · "+m.gib+" GiB";
            const desc=document.createElement("p");desc.textContent=m.description;
            const button=document.createElement("button");button.type="button";
            const status=m.download?.state;
            if(m.installed){button.textContent="Installed";button.disabled=true;}
            else if(status==="downloading"){button.textContent="Downloading…";button.disabled=true;pending=true;}
            else{button.textContent=status==="error"?"Retry download":"Download model";
                button.onclick=async()=>{button.disabled=true;try{await api("/v1/download",jsonPost({key:m.key}));$("modelManagerStatus").textContent="Downloading model weights. You can keep using the app.";await refreshCatalog();}catch(e){$("modelManagerStatus").textContent=e.message;button.disabled=false;}};
            }
            if(status==="error")desc.textContent+=" · "+m.download.message;
            if(status==="ready"&&!models.some(x=>x.id===m.download.model))changed=true;
            const link=document.createElement("a");link.href="https://huggingface.co/"+m.repo;link.target="_blank";link.rel="noopener noreferrer";link.textContent="  Model card";link.style.color="var(--muted)";
            card.append(title,desc,button,link);container.append(card);
        }
        if(changed){$("modelManagerStatus").textContent="Model ready.";await init();}
        if(pending)setTimeout(refreshCatalog,2000);
    }catch(e){$("modelManagerStatus").textContent=e.message;}
    finally{catalogBusy=false;}
}
$("modelManager").addEventListener("toggle",()=>{if($("modelManager").open)refreshCatalog();});
$("refreshModels").onclick=async()=>{await init();await refreshCatalog();};
$("addDir").onclick=async()=>{try{await api("/v1/model-directory",jsonPost({path:$("customDir").value.trim()}));$("customDir").value="";$("modelManagerStatus").textContent="Model folder added.";await init();await refreshCatalog();}catch(e){$("modelManagerStatus").textContent=e.message;}};
function selected(){return $("modelSelect").value}
$("modelSelect").onchange=()=>{localStorage.setItem("assistant-model",selected());$("modelInfo").textContent="Selected · load to warm up";};
$("voiceSelect").onchange=()=>localStorage.setItem("assistant-voice",$("voiceSelect").value);
$("speed").oninput=()=>$("speedValue").textContent=Number($("speed").value).toFixed(1)+"×";
$("loadBtn").onclick=async()=>{if(turn||loading)return;loading=true;$("loadBtn").disabled=true;state("Loading model","Preparing the selected model in unified memory.");try{await api("/v1/load",jsonPost({model:selected(),messages:[]}));rest();await refreshHealth()}catch(e){state("Model error",e.message)}finally{loading=false;$("loadBtn").disabled=false;}};
function interrupt(){clearExpressions();if(turn){turn.controller.abort();turn=null;}for(const s of streamingActiveSources){try{s.stop()}catch{}}streamingActiveSources.clear();streamingClock=null;isPlaying=false;lipSyncData=[];phonemeTimeline=[];speechSegments=[];resetTongue();applyViseme("sil",0);rest();}
$("interruptBtn").onclick=interrupt;$("clearBtn").onclick=()=>{interrupt();history=[systemPrompt];$("chatMessages").replaceChildren();};
$("chatForm").onsubmit=e=>{e.preventDefault();let text=$("chatInput").value.trim();if(text){$("chatInput").value="";send(text);}};$("chatInput").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();$("chatForm").requestSubmit();}};
async function* lines(response){const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="";try{while(true){let {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let i;while((i=buffer.indexOf("\n"))>=0){yield buffer.slice(0,i).trim();buffer=buffer.slice(i+1);}}if(buffer.trim())yield buffer.trim();}finally{reader.releaseLock();}}
const emojiPattern = /\p{Regional_Indicator}{1,2}|[0-9#*]\ufe0f?\u20e3|\p{Extended_Pictographic}(?:[\ufe0e\ufe0f]|\p{Emoji_Modifier}|[\u{e0020}-\u{e007f}])*(?:\u200d\p{Extended_Pictographic}(?:[\ufe0e\ufe0f]|\p{Emoji_Modifier}|[\u{e0020}-\u{e007f}])*)*|[\ufe0e\ufe0f\u200d]|\p{Emoji_Modifier}/gu;
function speakable(text){return text.replace(/(?:^|\s)[:;=]-?D(?=$|\s|[.!?,])/gi," ").replace(emojiPattern," ").replace(/[*#_`]+/g,"").replace(/https?:\/\/\S+/g,"link").replace(/\s+/g," ").trim();}
function extract(t,force=false){
 let s=t.buffer;
 while(s.length){
  const ascii=s.match(/^\s*[:;=]-?D(?=$|\s|[.!?,])/i);
  if(ascii){t.queue.push({text:"",mood:"happy"});s=s.slice(ascii[0].length).trimStart();continue;}
  const marker=s.match(/^\s*(?:\p{Extended_Pictographic}(?:[\ufe0e\ufe0f]|\p{Emoji_Modifier})*(?:\u200d\p{Extended_Pictographic}(?:[\ufe0e\ufe0f]|\p{Emoji_Modifier})*)*\s*)+/u);
  if(marker){
   const mood=SpeechMotion.moodFor(marker[0]);
   if(mood)t.queue.push({text:"",mood});
   s=s.slice(marker[0].length).trimStart();
   continue;
  }
  let m=s.match(/^.{12,}?[.!?;](?:\s|$)/s),end=m?m[0].length:0;
  if(!end&&s.length>145){end=s.lastIndexOf(" ",145);if(end<45)end=145;}
  if(!end&&force)end=s.length;
  if(!end)break;
  const raw=s.slice(0,end),text=speakable(raw),mood=SpeechMotion.moodFor(raw);
  s=s.slice(end).trimStart();
  if(/[\p{L}\p{N}]/u.test(text)||mood)t.queue.push({text,mood});
 }
 t.buffer=s;if(t.queue.length&&!t.worker)t.worker=drain(t);
}
async function drain(t){await Promise.resolve();try{while(t.queue.length&&turn===t){let item=t.queue.shift();
const {text,mood}=typeof item==="string"?{text:speakable(item),mood:SpeechMotion.moodFor(item)}:item;
if(!text||!/[\p{L}\p{N}]/u.test(text)){
 if(mood)scheduleExpression(mood,Math.max(audioContext.currentTime,(t.scheduled||0)-.10),SpeechMotion.emotions[mood].duration);
 continue;
}
let start=performance.now(),cueScheduled=false;const response=await api("/v1/tts",jsonPost({text,voice_id:t.voice,speed:t.speed},t.controller.signal));for await(const line of lines(response)){if(turn!==t)return;if(!line)continue;let p=JSON.parse(line);if(p.type==="error")throw Error(p.error);if(p.type!=="chunk")continue;const raw=Uint8Array.from(atob(p.audio_base64),c=>c.charCodeAt(0));let audio=await audioContext.decodeAudioData(raw.buffer);if(turn!==t)return;const now=audioContext.currentTime,when=Math.max(now+.035,t.scheduled||0);if(streamingClock===null){streamingClock=when;lipSyncData=[];phonemeTimeline=[];speechSegments=[];resetTongue();isPlaying=true;}if(mood&&!cueScheduled){scheduleExpression(mood,when,SpeechMotion.emotions[mood].duration);cueScheduled=true;}generateLipSyncFromBuffer(audio,when-streamingClock,false,Array.isArray(p.phonemes)?p.phonemes:[]);const src=audioContext.createBufferSource();src.buffer=audio;src.connect(audioContext.destination);streamingActiveSources.add(src);src.onended=()=>{streamingActiveSources.delete(src);if(turn===t&&t.finished&&!streamingActiveSources.size)finish(t);};src.start(when);t.scheduled=when+audio.duration;if(!t.heard){t.heard=true;metric("latencyTTS",performance.now()-start);metric("latencyTotal",performance.now()-t.start+(when-now)*1000);state("Speaking","Audio is generated locally as the answer arrives.");}}}}catch(e){if(turn===t){t.speechError=e.message;$("chatStatus").textContent="Speech error: "+e.message;}}finally{t.worker=null;}}
function finish(t){if(turn!==t)return;turn=null;streamingClock=null;isPlaying=false;lipSyncData=[];phonemeTimeline=[];speechSegments=[];resetTongue();applyViseme("sil",0);if(t.speechError)state("Speech error",t.speechError);else rest();}
async function send(text,start=performance.now()){if(loading||!text.trim()||!models.length)return;interrupt();await ensureAudioContext();const t={controller:new AbortController(),start,queue:[],buffer:"",worker:null,heard:false,finished:false,voice:$("voiceSelect").value,speed:Number($("speed").value),scheduled:0};turn=t;metric("latencyLLM",NaN);metric("latencyTTS",NaN);metric("latencyTotal",NaN);message("user",text);const body=message("assistant","");history.push({role:"user",content:text});state("Thinking","Generating a response with "+selected());let answer="";const llmStart=performance.now();try{const response=await api("/v1/chat/completions",jsonPost({model:selected(),messages:[systemPrompt,...history.slice(1).slice(-16)],reasoning:$("reasoning").checked},t.controller.signal));let first=true;for await(const line of lines(response)){if(turn!==t)return;if(!line.startsWith("data:"))continue;const payload=line.slice(5).trim();if(payload==="[DONE]")break;const p=JSON.parse(payload);if(p.error)throw Error(typeof p.error==="string"?p.error:JSON.stringify(p.error));const delta=p.choices?.[0]?.delta?.content;if(delta){if(first){metric("latencyLLM",performance.now()-llmStart);first=false;}answer+=delta;body.textContent=answer;$("chatMessages").scrollTop=$("chatMessages").scrollHeight;t.buffer+=delta;extract(t);}}if(turn!==t)return;extract(t,true);if(answer)history.push({role:"assistant",content:answer});while(t.worker&&turn===t)await t.worker;t.finished=true;if(!streamingActiveSources.size)finish(t);}catch(e){if(turn===t){interrupt();state("Response error",e.message);body.textContent=answer||e.message;}}}
function wav(samples,rate){const ratio=rate/16000,n=Math.floor(samples.length/ratio),a=new ArrayBuffer(44+n*2),v=new DataView(a);const str=(i,s)=>{for(let j=0;j<s.length;j++)v.setUint8(i+j,s.charCodeAt(j));};str(0,"RIFF");v.setUint32(4,36+n*2,true);str(8,"WAVE");str(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,"data");v.setUint32(40,n*2,true);for(let i=0;i<n;i++){let a0=Math.floor(i*ratio),b=Math.max(a0+1,Math.floor((i+1)*ratio)),sum=0;for(let j=a0;j<b;j++)sum+=samples[j]||0;let x=Math.max(-1,Math.min(1,sum/(b-a0)));v.setInt16(44+2*i,x*32767,true);}return a;}
let transcribing=false, micEpoch=0;
async function submitSpeech(chunks,rate,epoch){if(transcribing)return;transcribing=true;const start=performance.now();let total=chunks.reduce((n,a)=>n+a.length,0),audio=new Float32Array(total),offset=0;for(const a of chunks){audio.set(a,offset);offset+=a.length;}state("Transcribing","Whisper is converting your speech to text.");try{const p=await (await api("/v1/stt",{method:"POST",headers:{"Content-Type":"audio/wav"},body:wav(audio,rate)})).json();if(epoch!==micEpoch||!mic)return;metric("latencySTT",p.latency_ms);let text=p.text.trim();if(p.speech_detected!==false && text&&!/^\s*[\[(].*[\])]\s*$/.test(text))send(text,start);else rest();}catch(e){if(epoch===micEpoch)state("Microphone error",e.message);}finally{transcribing=false;}}
function resetCapture(){preRoll=[];captured=[];voiced=0;silent=0;speechDuration=0;lastVad=0;}
function handleVad(frame,probability){
    if(!mic||transcribing||loading){resetCapture();return;}
    const {d,rate,ms}=frame;
    if(probability!==null)lastVad=probability;
    const talking=!!turn;
    if(talking&&!$("bargeIn").checked){resetCapture();return;}
    // Require continuous neural speech evidence to open an utterance.
    const loud=lastVad >= (talking ? .82 : (captured.length ? .40 : .68));
    if(!captured.length){
        preRoll.push(d);
        while(preRoll.length*ms>420)preRoll.shift();
        voiced=loud?voiced+ms:0;
        if(voiced >= (talking?320:160)){
            if(talking)interrupt();
            captured=preRoll.slice();preRoll=[];silent=0;speechDuration=voiced;
            utteranceStart=performance.now();
            state("Listening","Listening to your speech…");
        }
        return;
    }
    captured.push(d);
    if(loud){silent=0;speechDuration+=ms;}else{silent+=ms;}
    if(silent>=560||performance.now()-utteranceStart>22000){
        const out=captured, duration=speechDuration;
        resetCapture();
        if(duration>=240)submitSpeech(out,rate,micEpoch);else rest();
    }
}
function onMic(e){
    if(!mic||!vadReady||!vadSocket||vadSocket.readyState!==WebSocket.OPEN)return;
    const d=new Float32Array(e.inputBuffer.getChannelData(0)),rate=e.inputBuffer.sampleRate,ms=d.length/rate*1000;
    if(vadPending.length>40){stopMic("Speech detector fell behind. Restart the microphone.");return;}
    vadPending.push({d,rate,ms});
    vadSocket.send(wav(d,rate).slice(44));
}
function stopMic(error){
    micEpoch++;
    const socket=vadSocket;vadSocket=null;vadReady=false;vadPending=[];
    if(socket){socket.onclose=null;socket.onerror=null;socket.close();}
    mic?.getTracks().forEach(t=>t.stop());
    micProcessor?.disconnect();micSource?.disconnect();micMute?.disconnect();
    mic=null;resetCapture();$("micBtn").textContent="Start conversation";
    if(error)state("Microphone unavailable",error);else rest();
}
$("micBtn").onclick=async()=>{
    if(micStarting)return;
    if(mic){stopMic();return;}
    micStarting=true;$("micBtn").disabled=true;
    try{
        await ensureAudioContext();
        mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:false,channelCount:1}});
        micEpoch++;
        const socket=new WebSocket((location.protocol==="https:"?"wss:":"ws:")+"//"+location.host+"/v1/vad");
        vadSocket=socket;vadReady=false;vadPending=[];
        state("Preparing microphone","Starting local neural speech detection…");
        socket.onmessage=e=>{
            if(vadSocket!==socket)return;
            const p=JSON.parse(e.data);
            if(p.error){stopMic(p.error);return;}
            if(p.ready){vadReady=true;rest();return;}
            const frame=vadPending.shift();if(frame)handleVad(frame,p.probability);
        };
        socket.onclose=()=>{if(vadSocket===socket)stopMic("Local speech detector disconnected.");};
        socket.onerror=()=>{if(vadSocket===socket)stopMic("Could not connect to speech detector.");};
        micSource=audioContext.createMediaStreamSource(mic);
        micProcessor=audioContext.createScriptProcessor(2048,1,1);
        micMute=audioContext.createGain();micMute.gain.value=0;
        micSource.connect(micProcessor);micProcessor.connect(micMute);micMute.connect(audioContext.destination);
        micProcessor.onaudioprocess=onMic;
        $("micBtn").textContent="Stop microphone";
    }catch(e){stopMic(e.message);}
    finally{micStarting=false;$("micBtn").disabled=false;}
};
window.addEventListener("pagehide",()=>{mic?.getTracks().forEach(t=>t.stop());vadSocket?.close();turn?.controller.abort();});
init();setInterval(refreshHealth,2500);
