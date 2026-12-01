/* Local phoneme-driven coarticulation. Shared by browser and Blender review sampler. */
(function(root){
"use strict";
const P={
 REST:[{sil:.2,JawOpen:.02,LipsLowerClose:.25,LipsUpperClose:.25},{}],
 AA:[{AA:.76,JawOpen:.42,LipsUpperOpen:.18,LipsLowerOpen:.22},{JawFollow:.42,BodyLow:.48}],
 AE:[{AA:.48,EE:.30,JawOpen:.34,LipsStretch_L:.19,LipsStretch_R:.19},{BodyFront:.32,BodyLow:.26,JawFollow:.34}],
 AH:[{AA:.35,IH:.18,JawOpen:.24,LipsLowerOpen:.12},{BodyLow:.18,JawFollow:.24}],
 EH:[{EE:.46,AA:.23,JawOpen:.27,LipsStretch_L:.25,LipsStretch_R:.25},{BodyFront:.50,BladeUp:.24,JawFollow:.27}],
 IH:[{IH:.64,EE:.15,JawOpen:.18,LipsStretch_L:.22,LipsStretch_R:.22},{BodyFront:.48,BladeUp:.28,JawFollow:.18}],
 EE:[{EE:.72,IH:.22,JawOpen:.23,LipsStretch_L:.36,LipsStretch_R:.36},{BladeUp:.35,BodyFront:.66,JawFollow:.23}],
 OH:[{OH:.68,JawOpen:.29,LipsPucker:.12,LipsFunnel:.14,LipsLowerOpen:.12},{DorsumUp:.28,BodyBack:.45,JawFollow:.29}],
 AW:[{OH:.42,AA:.26,JawOpen:.35,LipsPucker:.08,LipsFunnel:.09},{BodyBack:.38,BodyLow:.2,JawFollow:.35}],
 OO:[{OU:.54,JawOpen:.17,LipsPucker:.22,LipsFunnel:.16},{DorsumUp:.45,BodyBack:.55,JawFollow:.17}],
 UH:[{OU:.30,IH:.22,JawOpen:.22,LipsPucker:.10,LipsFunnel:.08},{DorsumUp:.28,BodyBack:.36,JawFollow:.22}],
 W:[{OU:.35,JawOpen:.12,LipsPucker:.25,LipsFunnel:.12},{DorsumUp:.32,BodyBack:.42,JawFollow:.12}],
 TH:[{TH:.85,JawOpen:.28,LipsLowerOpen:.25,ChinLowerRaise:.2},{TipForward:.94,JawFollow:.12}],
 L:[{dd:.58,nn:.15,JawOpen:.22},{TipUp:.68,BodyFront:.26,Lateral:.64,JawFollow:.16}],
 TD:[{dd:.78,nn:.16,JawOpen:.16},{TipUp:.70,BladeUp:.38,JawFollow:.12}],
 N:[{nn:.70,dd:.24,JawOpen:.14},{TipUp:.65,BladeUp:.36,JawFollow:.12}],
 S:[{ss:.78,JawOpen:.17},{BladeUp:.50,Groove:.72,BodyFront:.22,JawFollow:.17}],
 SH:[{CH:.72,JawOpen:.20,LipsPucker:.13},{BladeUp:.72,BodyBack:.22,Groove:.34,JawFollow:.20}],
 CH:[{CH:.82,JawOpen:.22,LipsPucker:.09},{BladeUp:.77,BodyBack:.20,Groove:.25,JawFollow:.22}],
 K:[{kk:.76,JawOpen:.23},{DorsumUp:.76,BodyBack:.25,JawFollow:.23}],
 NG:[{kk:.42,nn:.26,JawOpen:.18},{DorsumUp:.82,BodyBack:.28,JawFollow:.18}],
 R:[{rr:.76,JawOpen:.20},{DorsumUp:.48,BodyBack:.68,JawFollow:.20}],
 Y:[{IH:.37,EE:.36,JawOpen:.17,LipsStretch_L:.16,LipsStretch_R:.16},{BladeUp:.38,BodyFront:.56,JawFollow:.17}],
 P:[{pp:.95,JawOpen:.035,LipsUpperClose:.74,LipsLowerClose:.74},{JawFollow:.035}],
 M:[{pp:.92,JawOpen:.025,LipsUpperClose:.72,LipsLowerClose:.72},{JawFollow:.025}],
 FF:[{ff:.82,JawOpen:.13,LipsUpperUp:.20,LipsLowerOpen:.16},{}],
 H:[{AA:.16,JawOpen:.18,LipsLowerOpen:.10},{JawFollow:.18}]
};
const symbols={
 "ɑ":"AA","a":"AA","ɐ":"AH","æ":"AE","ʌ":"AH","ə":"AH","ᵊ":"AH","ɜ":"AH","ɒ":"AW","ɔ":"AW",
 "ɛ":"EH","e":"EH","ɪ":"IH","i":"EE","ɨ":"IH","ɯ":"UH","o":"OH","u":"OO","ʊ":"UH","w":"W",
 "θ":"TH","ð":"TH","l":"L","ɫ":"L","t":"TD","d":"TD","ɾ":"TD","T":"TD","n":"N",
 "s":"S","z":"S","ʃ":"SH","ʒ":"SH","ʧ":"CH","ʤ":"CH","ʦ":"CH","ʣ":"CH",
 "k":"K","g":"K","ɡ":"K","ŋ":"NG","ɹ":"R","r":"R","ɻ":"R","ɚ":"R","ɝ":"R","j":"Y",
 "p":"P","b":"P","m":"M","f":"FF","v":"FF","h":"H","ɦ":"H","ʔ":"REST",
 "A":"AE","E":"EH","I":"IH","O":"OH","U":"OO","Q":"AW","Y":"AH","W":"W"
};
const vowel=new Set(["AA","AE","AH","EH","IH","EE","OH","AW","OO","UH"]);
const closure=new Set(["P","M"]);
const silent=new Set(["REST","P","M","FF"]);
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)};
function compile(items){
 const out=[];
 for(const p of items){
  if(!Number.isFinite(p.start)||!Number.isFinite(p.end)||p.end<=p.start)continue;
  const symbol=p.symbol??p.phoneme;
  const pose=symbols[symbol];
  if(pose){out.push({start:p.start,end:p.end,pose,symbol});continue;}
  if(["ː","ˑ","̃","ʰ"].includes(symbol)&&out.length&&p.start-out.at(-1).end<.003){out.at(-1).end=p.end;}
  // Stress marks and punctuation remain gaps, rather than invented sounds.
 }
 return out.sort((a,b)=>a.start-b.start);
}
function blendMap(dest,src,w){for(const [k,v] of Object.entries(src))dest[k]=(dest[k]||0)+v*w;}
function mixMap(a,b,t){const out={};blendMap(out,a,1-t);blendMap(out,b,t);return out;}
function weights(segments,t,lead,release,group){
 let lo=0,hi=segments.length;
 while(lo<hi){let mid=(lo+hi)>>1;if(segments[mid].end<t-release)lo=mid+1;else hi=mid;}
 const hits=[];let total=0;
 for(let i=lo;i<segments.length;i++){
  const p=segments[i];if(p.start>t+lead)break;
  const l=group==="tongue"&&p.pose==="TH"?Math.min(lead,.018):lead;
  const r=group==="tongue"&&p.pose==="TH"?Math.min(release,.020):release;
  let w=t<p.start?smooth(1-(p.start-t)/l):t>p.end?smooth(1-(t-p.end)/r):1;
  if(w>0){hits.push([p,w]);total+=w;}
 }
 let rest=Math.max(0,1-total);
 const norm=total+rest||1;
 return {hits:hits.map(([p,w])=>[p,w/norm]),rest:rest/norm};
}
function sample(segments,t,energy=.09){
 const lip=weights(segments,t,.070,.045,"lip"),jaw=weights(segments,t,.047,.052,"jaw"),tongue=weights(segments,t,.027,.028,"tongue");
 let head={},tong={},jawOpen=0,closed=0,vis=0,voiced=0;
 blendMap(head,P.REST[0],lip.rest);blendMap(tong,P.REST[1],tongue.rest);
 for(const [p,w] of lip.hits){blendMap(head,P[p.pose][0],w);if(closure.has(p.pose))closed+=w;if(vowel.has(p.pose))voiced+=w;}
 jawOpen=(P.REST[0].JawOpen||0)*jaw.rest;
 for(const [p,w] of jaw.hits)jawOpen+=(P[p.pose][0].JawOpen||0)*w;
 for(const [p,w] of tongue.hits){blendMap(tong,P[p.pose][1],w);if(!silent.has(p.pose))vis+=w;}
 // Preserve bilabial closure across most of the consonant, even with nearby vowels.
 const contact=lip.hits.find(([p])=>closure.has(p.pose)&&t>=p.start&&t<=p.end);
 if(contact){const p=contact[0];const ramp=Math.min(.014,(p.end-p.start)*.24);closed=Math.max(closed,smooth(Math.min((t-p.start)/ramp,(p.end-t)/ramp)));}
 const emphasis=clamp(Math.sqrt(Math.max(0,energy)/.095),.72,1.07);
 head.JawOpen=clamp(jawOpen*(1-voiced*(1-emphasis)),.015,.46);
 // Keep forward protrusion limited to dental phonemes. Preserve full contact at TH.
 if(closed>.02){
  const hold=smooth(clamp((closed-.20)/.60));
  head=mixMap(head,P.P[0],hold);
  tong=mixMap(tong,P.P[1],hold);
  vis*=1-hold;
 }
 // Lower teeth use this same jaw weight; tongue jaw-follow can never outrun it.
 tong.JawFollow=Math.min(tong.JawFollow||0,head.JawOpen*.72);
 // During closures and mixed consonant transitions keep the tongue behind
 // the lower incisors; protrusion needs a matching dental opening.
 const dental=clamp((head.TH||0)/.85);
 tong.TipForward=Math.min(tong.TipForward||0,.86*dental*dental);
 const retraction=(1-dental)*clamp((.25-head.JawOpen)/.25)*.45;
 tong.BodyBack=Math.max(tong.BodyBack||0,retraction);
 tong.BodyFront=(tong.BodyFront||0)*(1-retraction*.65);
 tong.BodyLow=(tong.BodyLow||0)*(1-retraction);
 if(vis<.12) {tong.BodyBack=Math.max(tong.BodyBack,.55);tong.JawFollow=0;}

 // Gentle secondary muscular activity; never override the mouth-contact shapes.
 const effort=clamp((energy-.075)*3,0,.18)*voiced*(1-closed);
 head.CheekSquint_L=effort*.25;head.CheekSquint_R=effort*.22;
 return {head,tongue:tong,visible:vis>.075&&head.JawOpen>.065,closed,voiced};
}
// A bounded, non-destructive expression overlay. Keep contact consonants,
 // rounded vowels and very open jaw shapes on the approved speech rig.
const EMOTIONS={
 smile:{smile:.29,cheek:.07,brow:.09,duration:1.75},
 wink:{smile:.24,cheek:.055,brow:.045,duration:1.35},
 happy:{smile:.39,cheek:.13,brow:.13,duration:2.0},
 beam:{smile:.39,cheek:.14,brow:.13,duration:2.0},
 excited:{smile:.36,cheek:.10,brow:.28,duration:2.15},
 surprised:{smile:.08,cheek:.01,brow:.35,duration:1.65},
 thoughtful:{smile:.04,cheek:.01,brow:.11,duration:1.7},
 sad:{smile:0,cheek:0,brow:.15,frown:.16,duration:1.8}
};
function moodFor(text){
 if(/(?:^|\s)[:;=]-?D(?=$|\s|[.!?,])/i.test(text))return "happy";
 const groups=[
 ["wink","😉"],
 ["beam","😁"],
 ["excited","🚀✨🌟⭐💫🎉🎊🔥🏆⚡🤩🥳🙌"],
 ["happy","😄😃😀😂🤣😆"],
 ["smile","🙂😊☺😌👍😍🥰❤️❤💖💙💚"],
 ["surprised","😮😲😯😳🤯"],
 ["thoughtful","🤔🧐💭"],
 ["sad","😢😞😔😟😥😕"]
 ];
 for(const [mood,chars] of groups)if([...chars].some(c=>c!==String.fromCodePoint(0xfe0f)&&text.includes(c)))return mood;
 return null;
}
function cueAt(cues,t){
 let result=null;
 for(const c of cues){
  if(t<c.start||t>=c.end)continue;
  const a=smooth((t-c.start)/.19)*smooth((c.end-t)/.35);
  if(a>0&&(!result||c.start>=result.start))result={mood:c.mood,amount:a,start:c.start};
 }
 return result;
}
// A single deliberate left-eye wink per cue, independent of the smile
// envelope. Never let an automatic blink close the other eye during it.
function winkAt(cues,t){
 let latest=null;
 for(const c of cues){
  if(c.mood!=="wink"||t<c.start||t>=c.end)continue;
  if(!latest||c.start>=latest.start)latest=c;
 }
 if(!latest)return null;
 const age=t-latest.start;
 if(age>=.60)return null;
 const value=age<.10?0:age<.22?smooth((age-.10)/.12):age<.36?1:1-smooth((age-.36)/.18);
 return {left:clamp(value),right:0};
}
function expression(head,warmth=0,phase=0,closed=0,cue=null){
 const out={...head},emotion=cue?EMOTIONS[cue.mood]:null,amount=emotion?clamp(cue.amount):0;
 const round=clamp(Math.max(head.OH||0,head.OU||0,(head.LipsPucker||0)*2,(head.LipsFunnel||0)*2));
 const contact=clamp(Math.max(closed,head.pp||0,head.ff||0,head.TH||0,head.ss||0));
 const open=clamp((head.JawOpen||0)/.46);
 const width=clamp(Math.max(head.LipsStretch_L||0,head.LipsStretch_R||0));
 const gate=(1-round*.98)*(1-contact*.98)*(1-open*.78)*(1-width*.75);
 const ordinary=clamp(warmth)*(.09+.04*(.5+.5*Math.sin(phase*.63)));
 const smile=(ordinary*(1-amount)+(emotion?.smile||0)*amount)*gate;
 const bias=.009*Math.sin(phase*.41+1.3)*gate*clamp(warmth)+(cue?.mood==="wink"?.035*amount*gate:0);
 // Facial corner/cheek changes only; never overwrite the phoneme jaw,
 // tongue, lip closure, or rounded-vowel weights. Lower teeth and gums
 // therefore follow the same approved JawOpen value.
 out.MouthSmile_L=clamp((head.MouthSmile_L||0)+smile+bias,0,emotion?.40:.12);
 out.MouthSmile_R=clamp((head.MouthSmile_R||0)+smile-bias,0,emotion?.40:.12);
 out.CheekSquint_L=clamp((head.CheekSquint_L||0)+smile*.22+(emotion?.cheek||0)*amount*gate*.5,0,.14);
 out.CheekSquint_R=clamp((head.CheekSquint_R||0)+smile*.22+(emotion?.cheek||0)*amount*gate*.5,0,.14);
 if(amount){
  const brow=emotion.brow*amount;
  out.BrowsU_L=Math.max(head.BrowsU_L||0,brow*(cue.mood==="thoughtful"?.45:.85));
  out.BrowsU_R=Math.max(head.BrowsU_R||0,brow);
  out.BrowsU_C=Math.max(head.BrowsU_C||0,brow*.6);
  if(emotion.frown){
   out.MouthFrown_L=(emotion.frown*amount)*gate;
   out.MouthFrown_R=(emotion.frown*amount)*gate;
  }
 }
 return out;
}
// An expression is not a held speech vowel. A distinct teeth-showing
// grin uses a relaxed tongue instead of the lifted EE articulation.
const TOOTHY={
 head:{sil:.08,JawOpen:.105,LipsUpperOpen:.30,LipsLowerOpen:.14,LipsStretch_L:.13,LipsStretch_R:.13},
 tongue:{BodyBack:.74,BodyLow:.28,JawFollow:.06}
};
const CLENCHED={
 head:{JawOpen:0,LipsUpperOpen:.40,LipsLowerOpen:.26,LipsStretch_L:.16,LipsStretch_R:.16},
 tongue:{BodyBack:.8,BodyLow:.3}
};
function expressionPose(target,warmth,phase,cue){
 let head=target.head,tongue=target.tongue,visible=target.visible,clench=0;
 const emotion=cue?.mood,amount=cue?clamp(cue.amount):0;
 const idle=target.resting===true;
 const relaxed=idle?1:(1-clamp((head.JawOpen||0)/.065))*
  (1-clamp(Math.max(target.closed||0,head.pp||0,head.ff||0,head.TH||0,head.ss||0)))*
  (1-clamp(target.voiced||0))*(visible?0:1);
 if(amount&&relaxed>.01&&emotion==="beam"){
  clench=amount*relaxed;
  head=mixMap(head,CLENCHED.head,clench);
  tongue=mixMap(tongue,CLENCHED.tongue,clench);
  if(idle||clench>.1)visible=false;
 }else if(amount&&relaxed>.01&&emotion==="happy"){
  const reveal=amount*relaxed;
  head=mixMap(head,TOOTHY.head,reveal);
  tongue=mixMap(tongue,TOOTHY.tongue,reveal);
  if(idle||reveal>.1)visible=false;
 }else if(idle){
  // End-of-turn cues change expression, not mouth opening.
  if(amount)head=mixMap(head,P.REST[0],amount);
  tongue={BodyBack:.74};visible=false;
 }
 return {...target,head:expression(head,warmth,phase,target.closed||0,cue),tongue,visible,clench};
}
const api={poses:P,compile,sample,expression,expressionPose,moodFor,cueAt,winkAt,emotions:EMOTIONS};

if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.SpeechMotion=api;
})(typeof globalThis!=="undefined"?globalThis:this);
