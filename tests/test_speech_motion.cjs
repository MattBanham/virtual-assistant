const assert=require("node:assert/strict");
const m=require("../speech-motion.js");
const seq=m.compile([{phoneme:"s",start:.2,end:.3},{phoneme:"k",start:.3,end:.4},{phoneme:"u",start:.4,end:.62},{phoneme:"l",start:.62,end:.73},{phoneme:"m",start:.85,end:1.03},{phoneme:"i",start:1.03,end:1.2}]);
assert(m.sample(seq,.37,.1).head.LipsPucker>0,"rounding anticipation");
assert(m.sample(seq,.94,.1).head.JawOpen<.05,"bilabial closure");
assert(m.sample(seq,.94,.1).head.LipsLowerClose>.65);
assert(m.poses.OH[0].JawOpen>m.poses.OO[0].JawOpen);
assert(m.poses.OH[0].LipsPucker<m.poses.OO[0].LipsPucker);
assert(m.sample(seq,0,0).visible===false);
assert(m.sample(seq,2,0).visible===false);
for(let t=0;t<1.5;t+=.005){
 const f=m.sample(seq,t,.09);
 for(const v of [...Object.values(f.head),...Object.values(f.tongue)])assert(Number.isFinite(v)&&v>=0&&v<=1);
 assert(f.head.JawOpen<=.46);
}
console.log("Speech motion tests passed");

const neutral=m.expression(m.poses.REST[0],.7,1,0);
assert(neutral.MouthSmile_L>.05&&neutral.MouthSmile_R>.05);
for(const [name,[head]] of Object.entries(m.poses)){
 const out=m.expression(head,1,2,name==="P"||name==="M"?1:0);
 for(const [key,value] of Object.entries(head))if(!["MouthSmile_L","MouthSmile_R","CheekSquint_L","CheekSquint_R"].includes(key))assert.equal(out[key],value,key+" changed");
 assert(out.MouthSmile_L<=.12&&out.MouthSmile_R<=.12);
 if(name==="P"||name==="M")assert(out.MouthSmile_L<.01);
 if(name==="OO"||name==="TH")assert(out.MouthSmile_L<.05);
}
console.log("Expression overlay tests passed");

for(const [input,expected] of [["Nice 🙂","smile"],["Just kidding 😉","wink"],["Go! 🚀","excited"],["⭐","excited"],["😄","happy"],["😁","beam"],["🤔","thoughtful"],["😢","sad"],["plain words",null],["\ufe0f",null]])assert.equal(m.moodFor(input),expected);
const cues=[{mood:"excited",start:1,end:3}];
assert.equal(m.cueAt(cues,.9),null);assert.equal(m.cueAt(cues,1.5).amount,1);assert.equal(m.cueAt(cues,3),null);
const smile=m.expression(m.poses.REST[0],.5,0,0,{mood:"smile",amount:1});
assert(smile.MouthSmile_L>.20);
const joyful=m.expressionPose({head:m.poses.REST[0],tongue:{},visible:false},.5,0,{mood:"happy",amount:1});
assert(joyful.head.JawOpen>.065&&joyful.tongue.JawFollow>0&&!joyful.visible);
assert(joyful.tongue.BodyBack>.45&&!joyful.tongue.TipForward);
assert.equal(m.moodFor("Great! :D"),"happy");
assert.equal(m.moodFor("Thank you ❤️"),"smile");
for(const mood of Object.keys(m.emotions)){
 for(let amount=0;amount<=1;amount+=.05){
  const p=m.expressionPose({head:m.poses.REST[0],tongue:{},visible:false,resting:true},.68,0,{mood,amount});
  assert(!p.visible,"Rest expression must not display the tongue");
  assert(p.head.JawOpen<.11,"Rest jaw must not hold a vowel");
  if(mood!=="happy")assert(p.head.JawOpen<=.02+1e-9);
 }
}
const beam=m.expressionPose({head:m.poses.REST[0],tongue:{},visible:false,resting:true},.68,0,{mood:"happy",amount:1});
assert(beam.head.LipsUpperOpen>.25&&beam.head.MouthSmile_L>.20);
assert(beam.head.JawOpen>.065&&!beam.visible);
const clenched=m.expressionPose({head:m.poses.REST[0],tongue:{},visible:false,resting:true},.68,0,{mood:"beam",amount:1});
assert.equal(clenched.clench,1);assert.equal(clenched.head.JawOpen,0);
assert(clenched.head.LipsUpperOpen>.3&&!clenched.visible);
const speak=m.expressionPose(m.sample(seq,.45,.09),.68,0,{mood:"beam",amount:1});
assert.equal(speak.clench,0);
console.log("Closed-mouth and toothy terminal expression tests passed");
for(const mood of Object.keys(m.emotions)){
 const p=m.expressionPose({head:m.poses.P[0],tongue:m.poses.P[1],visible:false,closed:1},.5,0,{mood,amount:1});
 assert.equal(p.head.JawOpen,m.poses.P[0].JawOpen);
 assert.equal(p.head.pp,m.poses.P[0].pp);
 assert.equal(p.visible,false);
}
console.log("Emoji and coordinated expression tests passed");

const winkCue=[{mood:"wink",start:2,end:3.35}];
assert.equal(m.winkAt(winkCue,1.99),null);
assert.equal(m.winkAt(winkCue,2.16).right,0);
assert(m.winkAt(winkCue,2.16).left>0&&m.winkAt(winkCue,2.16).left<1);
assert.equal(m.winkAt(winkCue,2.28).left,1);
assert(m.winkAt(winkCue,2.45).left>0&&m.winkAt(winkCue,2.45).left<1);
assert.equal(m.winkAt(winkCue,2.7),null);
const wink=m.expressionPose({head:m.poses.REST[0],tongue:{},visible:false,resting:true},.6,0,{mood:"wink",amount:1});
assert(wink.head.MouthSmile_L>wink.head.MouthSmile_R&&wink.head.JawOpen<=.02&&!wink.visible);
console.log("Single-eye wink envelope and asymmetric smile tests passed");

// Exercise the actual streamed-text extraction and emoji-only queue, without
// generating speech or loading an LLM. Trailing markers may arrive separately.
(async()=>{
 const fs=require("node:fs"),vm=require("node:vm"),source=fs.readFileSync(require("node:path").join(__dirname,"../conversation.js"),"utf8");
 const section=source.slice(source.indexOf("const emojiPattern"),source.indexOf("function finish(t)"));
 const scheduled=[];
 const context={SpeechMotion:m,turn:null,audioContext:{currentTime:1},performance:{now:()=>0},scheduleExpression:(...args)=>scheduled.push(args),api:()=>{throw Error("Emoji-only cue unexpectedly requested TTS")},$:()=>({})};
 vm.createContext(context);vm.runInContext(section,context);
 const textTurn={buffer:"This is great news. ",queue:[],worker:true};
 context.extract(textTurn);
 textTurn.buffer+="🚀";
 context.extract(textTurn,true);
 assert.equal(textTurn.queue[0].text,"This is great news.");
 assert.equal(textTurn.queue[1].text,"");
 assert.equal(textTurn.queue[1].mood,"excited");
 const winkTurn={buffer:"Just kidding about that. 😉",queue:[],worker:true};
 context.extract(winkTurn,true);assert.equal(winkTurn.queue.at(-1).mood,"wink");
 const inline={buffer:"This is wonderful 🙂 news.",queue:[],worker:true};
 context.extract(inline,true);
 assert.equal(inline.queue[0].mood,"smile");
 assert(!inline.queue[0].text.includes("🙂"));
 const grin={buffer:"Great news today! :D",queue:[],worker:true};
 context.extract(grin,true);
 assert.equal(grin.queue[0].text,"Great news today!");
 assert.equal(grin.queue[1].mood,"happy");
 const t={queue:[{text:"",mood:"excited"}],worker:null,scheduled:2};
 context.turn=t;t.worker=context.drain(t);await t.worker;
 assert.equal(t.worker,null);assert.equal(scheduled.length,1);assert.equal(scheduled[0][0],"excited");
 assert(scheduled[0][1]>=1.89);
 console.log("Streamed emoji extraction and silent queue tests passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
