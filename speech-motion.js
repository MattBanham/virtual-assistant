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
const api={poses:P,compile,sample};
if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.SpeechMotion=api;
})(typeof globalThis!=="undefined"?globalThis:this);
