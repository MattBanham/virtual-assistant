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
