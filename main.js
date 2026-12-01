// --- SCENE SETUP ---
const scene = new THREE.Scene();
// Adjust camera FOV slightly to minimize distortion if needed
const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 1000); 
const renderer = new THREE.WebGLRenderer({alpha:true, antialias:true, stencil:true});
const stage = document.getElementById("stage");
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
stage.appendChild(renderer.domElement);

// Lighting is usually not needed for PointsMaterial, but kept for completeness
const ambientLight = new THREE.AmbientLight(0xffffff, 1);
scene.add(ambientLight);

// Adjust camera position to be closer to the center, ready for the scaled model
camera.position.z = 1.8; // Move camera closer
camera.position.y = .18; // Slightly elevated, near-frontal view

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.target.set(0,0,0);
controls.update();
controls.enableDamping = true;
controls.minDistance = 0.5; // Prevent zooming too close after scaling

// --- VARIABLES ---
let facePoints;
let eyeOccluder=null;
let eyeAperture=null;
const EYE_COLOR=0x85c6bd;
const EYE_WHITE_COLOR=0x779b96;
const pupilDepthMasks=new Map();
let expressionCues=[];
let dentalClench=0;
let expressionWarmth=.36;
let expressionPhase=0;
let expressionLastTime=0;
const gaze={x:0,y:0,fromX:0,fromY:0,toX:0,toY:0,start:0,end:0,next:performance.now()+1800};
let tongueMesh = null;
let tongueOccluder = null;
const dentalOccluders = new Map();
const gumOccluders = new Map();
let tongueDepth = null;
let cavityBacking = null;
let phonemeTimeline = [];
let speechSegments = [];
let lastSpeechFrame = 0; // The main head mesh with morph targets
let allMeshes = []; // Store all meshes for rendering
let usePointCloud = false; // Render mode: false = wireframe, true = point cloud
let showNeuralBrain = false;
const brainToggle = document.getElementById("neuralBrainToggle");
let appearanceRevision = 0;
function setBrainVisibility(show) {
    showNeuralBrain = Boolean(show);
    brainToggle.checked = showNeuralBrain;
    allMeshes.forEach(obj => {
        if (obj.userData.isNeuralNet) obj.visible = showNeuralBrain;
    });
}
const appearanceReady = fetch("/v1/appearance", {cache:"no-store"})
    .then(r => {if(!r.ok) throw Error("Appearance settings unavailable"); return r.json();})
    .then(settings => {if(!appearanceRevision) setBrainVisibility(settings.show_neural_brain === true);})
    .catch(e => console.warn(e.message));
let appearanceWrite = Promise.resolve();
brainToggle.addEventListener("change", () => {
    appearanceRevision++;
    setBrainVisibility(brainToggle.checked);
    const show = showNeuralBrain;
    appearanceWrite = appearanceWrite.catch(()=>{}).then(async () => {
        const response = await fetch("/v1/appearance", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({show_neural_brain:show})});
        if(!response.ok) throw Error("Could not save character preference");
    }).catch(e=>console.warn(e.message));
});

let streamingActiveSources = new Set();
let streamingClock = null;
async function ensureAudioContext(){if(!audioContext)audioContext=new AudioContext();if(audioContext.state==="suspended")await audioContext.resume();return audioContext;}
// --- LOAD MODEL ---
const loader = new THREE.GLTFLoader();
const NEURAL_PULSE_SPEED = 0.002; // Speed of neural color cycling
const NEURON_FIRE_CHANCE = 0.006; // Base spawn rate per frame
const NEURON_FIRE_MIN_DURATION = 250; // ms
const NEURON_FIRE_MAX_DURATION = 650; // ms
const FACE_COLOR_SHIFT = 0.035;
const FACE_LIGHTNESS_SHIFT = 0.07;
const FACE_SCALE_INTENSITY = 0.012;
const POINT_SIZE_PULSE = 0.22;
const BLINK_MIN_INTERVAL = 3000;
const BLINK_MAX_INTERVAL = 6700;
const BLINK_CLOSE_DURATION = 90;
const BLINK_OPEN_DURATION = 150;
const BLINK_HOLD_DURATION = 45;
let lastNeuralUpdateTime = performance.now();

const modelUrl = 'AI_Assistant.glb';
const characterStatus = document.getElementById("characterStatus");

// The same wireframe/point-cloud treatment as the face; no opaque eyeballs.
function setupEyeSurfaces(){
    if(!facePoints)return;
    const seal=buildOralDepthGeometry(facePoints,"eyes");
    eyeOccluder=new THREE.Mesh(seal.geometry,new THREE.MeshBasicMaterial({
        colorWrite:false,depthWrite:true,depthTest:true,side:THREE.DoubleSide,transparent:true,opacity:1
    }));
    eyeOccluder.renderOrder=4;eyeOccluder.frustumCulled=false;scene.add(eyeOccluder);
    eyeOccluder.userData.eyeDepthSeal={sealed:seal.sealed,eyeBoundaries:seal.eyeBoundaries};
    if(seal.aperture){
        // Only pixels inside a visible, morphing eyelid rim may show the eye.
        eyeAperture=new THREE.Mesh(seal.aperture,new THREE.MeshBasicMaterial({
            colorWrite:false,depthWrite:false,depthTest:true,side:THREE.FrontSide,transparent:true,
            stencilWrite:true,stencilRef:1,stencilFunc:THREE.AlwaysStencilFunc,
            stencilFail:THREE.KeepStencilOp,stencilZFail:THREE.KeepStencilOp,stencilZPass:THREE.ReplaceStencilOp
        }));
        // Reject views behind the eye plane, including extreme side views.
        // This prevents isolated slivers of a far eyelid triangle from
        // admitting an iris through unrelated topology at grazing angles.
        const eyePlane=new THREE.Vector3();
        const pos=seal.aperture.attributes.position,idx=seal.aperture.index;
        const vertex=new THREE.Vector3();
        for(let i=0;i<idx.count;i++)eyePlane.add(vertex.fromBufferAttribute(pos,idx.getX(i)));
        eyePlane.multiplyScalar(1/idx.count);
        const planeWorld=new THREE.Vector3(),cameraWorld=new THREE.Vector3(),front=new THREE.Vector3();
        eyeAperture.onBeforeRender=function(r,sc,cam,geo,mat){
            this.localToWorld(planeWorld.copy(eyePlane));
            cam.getWorldPosition(cameraWorld);
            front.set(0,1,0).transformDirection(this.matrixWorld);
            cameraWorld.sub(planeWorld);
            mat.stencilWrite=cameraWorld.dot(front)>Math.max(.001,cameraWorld.length()*.045);
        };
        eyeAperture.renderOrder=5;eyeAperture.frustumCulled=false;scene.add(eyeAperture);
    }
    const restrict=mat=>{
        if(!eyeAperture)return;
        mat.stencilWrite=true;mat.stencilRef=1;mat.stencilFunc=THREE.EqualStencilFunc;
        mat.stencilFail=mat.stencilZFail=mat.stencilZPass=THREE.KeepStencilOp;
        mat.stencilWriteMask=0;
    };
    for(const eye of allMeshes.filter(o=>o.userData.isPupil)){
        restrict(eye.userData.pointsMaterial);restrict(eye.userData.wireframeMaterial);
        eye.geometry.computeBoundingBox();
        const center=eye.geometry.boundingBox.getCenter(new THREE.Vector3());
        const side=eye.name.toLowerCase().includes("left")?"L":"R";
        const geometry=new THREE.SphereGeometry(1,20,12);
        geometry.scale(.0121,.0101,.0082);
        geometry.translate(center.x,center.y-.0117,center.z);
        const pointsMaterial=new THREE.PointsMaterial({color:EYE_WHITE_COLOR,size:.0025,transparent:true,opacity:.48,depthWrite:false});
        const wireframeMaterial=new THREE.MeshBasicMaterial({color:EYE_WHITE_COLOR,wireframe:true,transparent:true,opacity:.42,depthWrite:false});
        restrict(pointsMaterial);restrict(wireframeMaterial);
        const white=usePointCloud?new THREE.Points(geometry,pointsMaterial):new THREE.Mesh(geometry,wireframeMaterial);
        white.name="EyeWhite_"+side;
        white.userData={isEyeWhite:true,side,pointsMaterial,wireframeMaterial};
        white.renderOrder=7;white.frustumCulled=false;
        allMeshes.push(white);scene.add(white);
        // A depth-only iris disc prevents the whites' mesh crossing the pupil.
        const mask=new THREE.Mesh(eye.geometry,new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,depthTest:true,side:THREE.DoubleSide,transparent:true}));
        restrict(mask.material);
        mask.renderOrder=6.5;mask.frustumCulled=false;
        scene.add(mask);pupilDepthMasks.set(side,mask);
    }
    syncEyeSurfaces();
}
function syncEyeSurfaces(){
    if(!facePoints||!eyeOccluder)return;
    const copy=o=>{o.position.copy(facePoints.position);o.quaternion.copy(facePoints.quaternion);o.scale.copy(facePoints.scale);};
    copy(eyeOccluder);
    eyeOccluder.morphTargetDictionary=facePoints.morphTargetDictionary;
    eyeOccluder.morphTargetInfluences=facePoints.morphTargetInfluences;
    if(eyeAperture){
        copy(eyeAperture);
        eyeAperture.morphTargetDictionary=facePoints.morphTargetDictionary;
        eyeAperture.morphTargetInfluences=facePoints.morphTargetInfluences;
    }
    for(const eye of allMeshes.filter(o=>o.userData.isPupil)){
        copy(eye);
        const side=eye.name.toLowerCase().includes("left")?"EyeBlink_L":"EyeBlink_R";
        const idx=facePoints.morphTargetDictionary[side];
        const blink=idx===undefined?0:facePoints.morphTargetInfluences[idx]||0;
        eye.visible=blink<.97;
        const mask=pupilDepthMasks.get(side.endsWith("_L")?"L":"R");
        if(mask){
            copy(mask);mask.visible=eye.visible;
            mask.morphTargetDictionary=eye.morphTargetDictionary;
            mask.morphTargetInfluences=eye.morphTargetInfluences;
        }
    }
    for(const white of allMeshes.filter(o=>o.userData.isEyeWhite)){
        copy(white);
        const i=facePoints.morphTargetDictionary["EyeBlink_"+white.userData.side];
        white.visible=i===undefined||(facePoints.morphTargetInfluences[i]||0)<.97;
    }
}
function updateExpression(time){
    const dt=expressionLastTime?Math.min(.1,(time-expressionLastTime)/1000):1/60;
    expressionLastTime=time;
    const status=document.getElementById("faceState").textContent;
    const attentive=/Listening|Ready to talk/.test(status);
    const speaking=/Speaking|Speech demo/.test(status);
    const target=attentive?.68:speaking?.54:.22;
    expressionWarmth=THREE.MathUtils.lerp(expressionWarmth,target,1-Math.exp(-dt/.65));
    expressionPhase=time*.001;
}
function scheduleExpression(mood,when,duration=1.8){
    if(!mood||!audioContext)return;
    const now=audioContext.currentTime;
    expressionCues=expressionCues.filter(c=>c.end>now-.2);
    expressionCues.push({mood,start:Math.max(now,when),end:Math.max(now,when)+duration});
}
function clearExpressions(){expressionCues=[];}
function expressionTargets(head,closed=0){
    const cue=SpeechMotion.cueAt(expressionCues,audioContext?.currentTime??0);
    return SpeechMotion.expression(head,expressionWarmth,expressionPhase,closed,cue);
}
function updateGaze(time){
    if(time>=gaze.next&&time>=gaze.end){
        gaze.fromX=gaze.x;gaze.fromY=gaze.y;
        const returnCenter=Math.random()<.48;
        gaze.toX=returnCenter?0:(Math.random()-.5)*.24;
        gaze.toY=returnCenter?0:(Math.random()-.5)*.15;
        gaze.start=time;gaze.end=time+110+Math.random()*70;
        gaze.next=gaze.end+2200+Math.random()*4400;
    }
    const t=THREE.MathUtils.smoothstep(time,gaze.start,gaze.end||1);
    gaze.x=THREE.MathUtils.lerp(gaze.fromX,gaze.toX,t);
    gaze.y=THREE.MathUtils.lerp(gaze.fromY,gaze.toY,t);
}
function gazeTargets(){
    return {EyesLeft:Math.max(0,-gaze.x),EyesRight:Math.max(0,gaze.x),EyesUp:Math.max(0,gaze.y),EyesDown:Math.max(0,-gaze.y)};
}
function loadTongue() {
    if (!facePoints) return;
    loader.load("Tongue.glb", gltf => {
        let source;
        gltf.scene.traverse(o => {if(o.isMesh && o.name.toLowerCase().includes("tongue")) source=o;});
        if (!source || !source.morphTargetDictionary) return;
        const color=0x458f8c;
        const pointsMaterial=new THREE.PointsMaterial({color,size:.0035,sizeAttenuation:true,transparent:true,opacity:.85});
        const wireframeMaterial=new THREE.MeshBasicMaterial({color,wireframe:true,transparent:true,opacity:.85});
        tongueMesh=usePointCloud?new THREE.Points(source.geometry,pointsMaterial):new THREE.Mesh(source.geometry,wireframeMaterial);
        tongueMesh.name="Tongue";
        tongueMesh.morphTargetDictionary={...source.morphTargetDictionary};
        tongueMesh.morphTargetInfluences=source.morphTargetInfluences.slice();
        tongueMesh.userData={isTongue:true,pointsMaterial,wireframeMaterial};
        tongueMesh.renderOrder=13;
        tongueMesh.visible=false;
        tongueMesh.frustumCulled=false;
        allMeshes.push(tongueMesh);
        scene.add(tongueMesh);
        tongueDepth=new THREE.Mesh(source.geometry,new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,depthTest:true,side:THREE.DoubleSide,transparent:true,opacity:1}));
        tongueDepth.renderOrder=14;clocklessDepth(tongueDepth);
        ensureMouthOccluder();
        syncTongueTransform();

        window.__tongueRigReady=true;
    },undefined,()=>console.info("No fitted tongue installed"));
}
// Close all non-mouth holes in the depth-only head, without changing
// the visible mesh or its morph buffers. Caps reuse existing boundary vertices.
function buildOralDepthGeometry(face,mode="mouth"){
    const source=face.geometry, pos=source.attributes.position, index=source.index;
    if(!pos||!index)return {geometry:source,sealed:0,mouthBoundaries:0};
    const canonical=new Map(), ids=[], edges=new Map(), adj=new Map();
    const p=new THREE.Vector3();
    for(let i=0;i<pos.count;i++){
        const key=[pos.getX(i),pos.getY(i),pos.getZ(i)].map(x=>Math.round(x/1e-6)).join(",");
        if(!canonical.has(key))canonical.set(key,i);
        ids.push(canonical.get(key));
    }
    const addEdge=(a,b)=>{
        a=ids[a];b=ids[b];if(a===b)return;
        const key=Math.min(a,b)+":"+Math.max(a,b);
        const edge=edges.get(key);
        if(edge)edge.count++;else edges.set(key,{a,b,count:1});
    };
    for(let i=0;i<index.count;i+=3){
        const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
        addEdge(a,b);addEdge(b,c);addEdge(c,a);
    }
    for(const {a,b,count} of edges.values()){
        if(count!==1)continue;
        if(!adj.has(a))adj.set(a,new Set());
        if(!adj.has(b))adj.set(b,new Set());
        adj.get(a).add(b);adj.get(b).add(a);
    }
    const world=new Map(), bounds=new THREE.Box3();
    for(let i=0;i<pos.count;i++){
        p.fromBufferAttribute(pos,i).applyQuaternion(face.quaternion);
        bounds.expandByPoint(p);
        if(adj.has(i))world.set(i,p.clone());
    }
    const size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
    const components=[],seen=new Set();
    for(const id of adj.keys()){
        if(seen.has(id))continue;
        const stack=[id],group=[];seen.add(id);
        while(stack.length){
            const v=stack.pop();group.push(v);
            for(const n of adj.get(v))if(!seen.has(n)){seen.add(n);stack.push(n);}
        }
        const box=new THREE.Box3();group.forEach(v=>box.expandByPoint(world.get(v)));
        const c=box.getCenter(new THREE.Vector3()),s=box.getSize(new THREE.Vector3());
        // The fitted avatar's oral rim is centered below the nose, at the
        // front of the head. Reject uncertain topology rather than sealing it.
        const mouth=Math.abs(c.x-center.x)<size.x*.12&&
            c.y>bounds.min.y+size.y*.26&&c.y<bounds.min.y+size.y*.44&&
            c.z>bounds.max.z-size.z*.19&&s.x>size.x*.15&&s.x<size.x*.40;
        const eye=Math.abs(c.x-center.x)>size.x*.10&&Math.abs(c.x-center.x)<size.x*.27&&
            c.y>bounds.min.y+size.y*.55&&c.y<bounds.min.y+size.y*.68&&
            c.z>bounds.max.z-size.z*.34&&s.x>size.x*.09&&s.x<size.x*.18&&s.y>size.y*.025;
        components.push({group,mouth,eye,box});
    }
    const mouths=components.filter(c=>c.mouth);
    if(mouths.length!==1)return {geometry:source,sealed:0,mouthBoundaries:mouths.length};
    const eyes=components.filter(c=>c.eye);
    if(mode==="eyes"&&eyes.length!==2)return {geometry:source,sealed:0,eyeBoundaries:eyes.length};
    const caps=[],apertureIndices=[];
    let sealed=0;
    for(const {group:rawGroup,mouth,eye,box} of components){
        const open=mode==="eyes"?eye:mouth;
        let group=rawGroup;
        if(mouth&&mode==="eyes"){
            // Two tiny dangling seam edges at the lip corner are not part
            // of the closed aperture. Prune them to recover the real rim.
            const remaining=new Set(group);
            let changed=true;
            while(changed){
                changed=false;
                for(const v of [...remaining]){
                    const neighbors=[...adj.get(v)].filter(n=>remaining.has(n));
                    if(neighbors.length<2){remaining.delete(v);changed=true;}
                }
            }
            group=[...remaining];
            for(const v of group)adj.set(v,new Set([...adj.get(v)].filter(n=>remaining.has(n))));
        }
        if((open&&mode!=="eyes")||group.length<3||group.some(v=>adj.get(v).size!==2))continue;
        // Walk the real boundary in edge order, then project onto its
        // dominant plane for ear-clipped triangulation.
        const loop=[group[0]];let prev=-1,cur=group[0];
        for(let n=1;n<group.length;n++){
            const next=[...adj.get(cur)].find(v=>v!==prev);
            if(next===undefined||next===loop[0])break;
            loop.push(next);prev=cur;cur=next;
        }
        if(loop.length!==group.length||!adj.get(cur).has(loop[0]))continue;
        const normal=new THREE.Vector3();
        for(let j=0;j<loop.length;j++){
            const a=world.get(loop[j]),b=world.get(loop[(j+1)%loop.length]);
            normal.x+=(a.y-b.y)*(a.z+b.z);
            normal.y+=(a.z-b.z)*(a.x+b.x);
            normal.z+=(a.x-b.x)*(a.y+b.y);
        }
        const abs=[Math.abs(normal.x),Math.abs(normal.y),Math.abs(normal.z)];
        const drop=abs.indexOf(Math.max(...abs));
        const poly=loop.map(id=>{const v=world.get(id);return drop===0?new THREE.Vector2(v.y,v.z):drop===1?new THREE.Vector2(v.x,v.z):new THREE.Vector2(v.x,v.y);});
        let triangles=THREE.ShapeUtils.triangulateShape(poly,[]);
        if(triangles.length!==loop.length-2){
            if(!open&&mouth&&mode==="eyes"){
                // The nearly closed rest lips contain collinear rim points.
                // Keep the full topological fan so it opens with the morphs.
                triangles=Array.from({length:loop.length-2},(_,i)=>[0,i+1,i+2]);
            }else continue;
        }
        for(const tri of triangles){
            const indices=tri.map(j=>loop[j]);
            if(open){
                // The aperture faces forward. Its back must never expose the
                // eyes when viewed from behind or through the ears.
                const a=world.get(indices[0]),b=world.get(indices[1]),c=world.get(indices[2]);
                const nz=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
                if(nz<0)[indices[1],indices[2]]=[indices[2],indices[1]];
                apertureIndices.push(...indices);
            }else caps.push(...indices);
        }
        if(!open)sealed++;
    }
    if(!caps.length)return {geometry:source,sealed:0,mouthBoundaries:1};
    // Share immutable position and morph attributes with the face, but give
    // this mask its own index. No visible surface or asset is modified.
    const geometry=new THREE.BufferGeometry();
    for(const [name,attr] of Object.entries(source.attributes))geometry.setAttribute(name,attr);
    geometry.morphAttributes=source.morphAttributes;
    geometry.morphTargetsRelative=source.morphTargetsRelative;
    geometry.setIndex([...index.array,...caps]);
    geometry.boundingBox=source.boundingBox;
    geometry.boundingSphere=source.boundingSphere;
    let aperture=null;
    if(apertureIndices.length){
        aperture=new THREE.BufferGeometry();
        for(const [name,attr] of Object.entries(source.attributes))aperture.setAttribute(name,attr);
        aperture.morphAttributes=source.morphAttributes;
        aperture.morphTargetsRelative=source.morphTargetsRelative;
        aperture.setIndex(apertureIndices);
        aperture.boundingBox=source.boundingBox;aperture.boundingSphere=source.boundingSphere;
    }
    return {geometry,sealed,mouthBoundaries:1,eyeBoundaries:eyes.length,capTriangles:caps.length/3,aperture};
}
function ensureMouthOccluder(){
    if(tongueOccluder||!facePoints)return;
    const mask=buildOralDepthGeometry(facePoints);
    tongueOccluder=new THREE.Mesh(mask.geometry,new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,depthTest:true,side:THREE.DoubleSide,transparent:true,opacity:1}));
    tongueOccluder.userData.oralDepthSeal={sealed:mask.sealed,mouthBoundaries:mask.mouthBoundaries,capTriangles:mask.capTriangles||0};
    console.log("Oral depth seal",tongueOccluder.userData.oralDepthSeal);
    tongueOccluder.frustumCulled=false;
    tongueOccluder.renderOrder=10;
    tongueOccluder.onBeforeRender=r=>{if(eyeAperture)r.clearDepth();};
    tongueOccluder.visible=false;
    scene.add(tongueOccluder);
}
function loadTeeth(){
    if(!facePoints)return;
    loader.load("Teeth.glb",gltf=>{
        gltf.scene.traverse(source=>{
            if(!source.isMesh||!["UpperTeeth","LowerTeeth"].includes(source.name))return;
            const color=0x73a7a2;
            const pointsMaterial=new THREE.PointsMaterial({color,size:.0028,sizeAttenuation:true,transparent:true,opacity:.82});
            const wireframeMaterial=new THREE.MeshBasicMaterial({color,wireframe:true,transparent:true,opacity:.82});
            const obj=usePointCloud?new THREE.Points(source.geometry,pointsMaterial):new THREE.Mesh(source.geometry,wireframeMaterial);
            obj.name=source.name;
            if(source.morphTargetDictionary){
                obj.morphTargetDictionary={...source.morphTargetDictionary};
                obj.morphTargetInfluences=source.morphTargetInfluences.slice();
            }
            obj.userData={isTeeth:true,isLowerTeeth:source.name==="LowerTeeth",pointsMaterial,wireframeMaterial};
            obj.renderOrder=11;
            obj.visible=false;obj.frustumCulled=false;
            allMeshes.push(obj);scene.add(obj);
            const mask=new THREE.Mesh(source.geometry,new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,depthTest:true,side:THREE.DoubleSide,transparent:true,opacity:1}));
            mask.renderOrder=12;mask.visible=false;mask.frustumCulled=false;
            scene.add(mask);dentalOccluders.set(obj.name,mask);
        });
        if(dentalOccluders.size===2){
            ensureMouthOccluder();

            window.__dentalRigReady=true;
        }
        syncTongueTransform();
    },undefined,()=>console.info("No fitted teeth installed"));
}
function clocklessDepth(obj){
    obj.visible=false;obj.frustumCulled=false;scene.add(obj);
}
function loadMouthInterior(){
    if(!facePoints)return;
    loader.load("MouthInterior.glb",gltf=>{
        const names=new Set(["MouthInterior","UpperGum","LowerGum"]);
        gltf.scene.traverse(source=>{
            if(!source.isMesh||!names.has(source.name))return;
            const cavity=source.name==="MouthInterior";
            if(cavity&&source.geometry.morphTargetsRelative&&source.morphTargetDictionary){
                const pos=source.geometry.attributes.position;
                const delta=new Float32Array(pos.count*3);
                for(let i=0;i<pos.count;i++){
                    const front=THREE.MathUtils.smoothstep(pos.getY(i),.024,.079);
                    const floor=THREE.MathUtils.smoothstep(pos.getZ(i),.038,.054);
                    const w=front*floor*Math.max(THREE.MathUtils.smoothstep(Math.abs(pos.getX(i)),.014,.026),THREE.MathUtils.smoothstep(pos.getY(i),.081,.089));
                    delta[i*3+1]=-.001*w;delta[i*3+2]=-.0101*w;
                }
                const idx=source.geometry.morphAttributes.position.length;
                source.geometry.morphAttributes.position.push(new THREE.BufferAttribute(delta,3));
                // Three.js requires all populated morph channels to have matching lengths.
                if(source.geometry.morphAttributes.normal)source.geometry.morphAttributes.normal.push(new THREE.BufferAttribute(new Float32Array(pos.count*3),3));
                source.morphTargetDictionary.DentalClose=idx;source.morphTargetInfluences.push(0);
            }
            const color=cavity?0x397b75:0x559c93;
            const pointsMaterial=new THREE.PointsMaterial({color,size:cavity?.0022:.0026,sizeAttenuation:true,transparent:true,opacity:cavity?.62:.76,depthWrite:false});
            const wireframeMaterial=new THREE.MeshBasicMaterial({color,wireframe:true,transparent:true,opacity:cavity?.57:.76,depthWrite:false,side:THREE.DoubleSide});
            const obj=usePointCloud?new THREE.Points(source.geometry,pointsMaterial):new THREE.Mesh(source.geometry,wireframeMaterial);
            obj.name=source.name;
            if(source.morphTargetDictionary){
                obj.morphTargetDictionary={...source.morphTargetDictionary};
                obj.morphTargetInfluences=source.morphTargetInfluences.slice();
            }
            obj.userData={isMouthInterior:true,isCavity:cavity,pointsMaterial,wireframeMaterial};
            obj.renderOrder=cavity?16:12.1;
            obj.visible=false;obj.frustumCulled=false;
            allMeshes.push(obj);scene.add(obj);
            if(cavity){
                // A subdued back surface gives the oral cavity depth. Face,
                // dental, gum and tongue depth passes already protect the foreground.
                cavityBacking=new THREE.Mesh(source.geometry,new THREE.MeshBasicMaterial({color:0x0e2424,transparent:true,opacity:.94,depthTest:true,depthWrite:true,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1}));
                cavityBacking.renderOrder=15;clocklessDepth(cavityBacking);
            }else{
                const mask=new THREE.Mesh(source.geometry,new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,depthTest:true,side:THREE.DoubleSide,transparent:true,opacity:1}));
                mask.renderOrder=12.5;clocklessDepth(mask);gumOccluders.set(obj.name,mask);
            }
        });
        const count=allMeshes.filter(o=>o.userData.isMouthInterior).length;
        if(count===3&&cavityBacking){
            ensureMouthOccluder();

            window.__mouthInteriorReady=true;
        }
        syncTongueTransform();
    },undefined,()=>console.info("No fitted mouth interior installed"));
}
function syncTongueTransform(){
    if(!facePoints)return;
    const jawIndex=facePoints.morphTargetDictionary?.JawOpen;
    const jaw=jawIndex===undefined?0:(facePoints.morphTargetInfluences[jawIndex]||0);
    const dental=allMeshes.filter(obj=>obj.userData.isTeeth);
    const interior=allMeshes.filter(obj=>obj.userData.isMouthInterior);
    const clench=THREE.MathUtils.clamp(dentalClench,0,1);
    const mouthOpen=jaw>.055||clench>.08||!!tongueMesh?.visible;
    const copyTransform=obj=>{
        obj.position.copy(facePoints.position);
        obj.quaternion.copy(facePoints.quaternion);
        obj.scale.copy(facePoints.scale);
    };
    const closeLower=obj=>{
        // Local GLTF +Y points forward, +Z down; use the fitted arch
        // translation, scaled/rotated with the actual head.
        const delta=new THREE.Vector3(0,-.001,-.0101).multiply(obj.scale).applyQuaternion(obj.quaternion).multiplyScalar(clench);
        obj.position.add(delta);
    };
    if(tongueMesh)copyTransform(tongueMesh);
    function syncDepth(mask,obj,visible){
        if(!mask||!obj)return;
        copyTransform(mask);
        if(obj.morphTargetDictionary){
            mask.morphTargetDictionary=obj.morphTargetDictionary;
            mask.morphTargetInfluences=obj.morphTargetInfluences;
        }
        mask.visible=visible;
    }
    syncDepth(tongueDepth,tongueMesh,!!tongueMesh?.visible&&interior.length>0);
    for(const obj of dental){
        copyTransform(obj);
        // Match the Blender jaw-follow key; the top arch is fixed.
        if(obj.userData.isLowerTeeth&&obj.morphTargetDictionary?.JawOpen!==undefined)
            obj.morphTargetInfluences[obj.morphTargetDictionary.JawOpen]=THREE.MathUtils.clamp(jaw,0,.5);
        if(obj.userData.isLowerTeeth)closeLower(obj);
        obj.visible=jaw>.055||clench>.08;
        const mask=dentalOccluders.get(obj.name);
        if(mask){
            copyTransform(mask);
            if(obj.userData.isLowerTeeth)closeLower(mask);
            if(obj.morphTargetDictionary){
                mask.morphTargetDictionary=obj.morphTargetDictionary;
                mask.morphTargetInfluences=obj.morphTargetInfluences;
            }
            mask.visible=obj.visible&&(!!tongueMesh?.visible||interior.length>0);
        }
    }
    for(const obj of interior){
        copyTransform(obj);
        if(obj.morphTargetDictionary){
            for(const [name,index] of Object.entries(obj.morphTargetDictionary)){
                if(name==="DentalClose"){obj.morphTargetInfluences[index]=clench;continue;}
                const facialIndex=facePoints.morphTargetDictionary?.[name];
                const weight=facialIndex===undefined?0:(facePoints.morphTargetInfluences[facialIndex]||0);
                obj.morphTargetInfluences[index]=THREE.MathUtils.clamp(weight,0,name==="JawOpen"?.5:1);
            }
        }
        if(obj.name==="LowerGum")closeLower(obj);
        obj.visible=mouthOpen;
        const mask=obj.userData.isCavity?cavityBacking:gumOccluders.get(obj.name);
        syncDepth(mask,obj,obj.visible);
        if(mask&&obj.name==="LowerGum")closeLower(mask);
    }
    if(tongueOccluder){
        copyTransform(tongueOccluder);
        tongueOccluder.morphTargetDictionary=facePoints.morphTargetDictionary;
        tongueOccluder.morphTargetInfluences=facePoints.morphTargetInfluences;
        tongueOccluder.visible=!!tongueMesh?.visible||dental.some(o=>o.visible)||interior.some(o=>o.visible);
    }
}
loader.load(modelUrl, function (gltf) {
    console.log("✅ Model Loaded Successfully!");
    const model = gltf.scene;
    
    // ------------------------------------------------------------------
    // 💥 FIX 1: GLOBAL MODEL SCALING 💥
    // Scaling the entire scene down drastically (e.g., to 1/100th)
    // This allows us to use a visible dot size without overlapping.
    const scaleFactor = 5; // Adjust this value (e.g., 0.005 to 0.05) to fine-tune final size
    model.scale.set(scaleFactor, scaleFactor, scaleFactor);
    // ------------------------------------------------------------------

    let foundMorphs = false;
    const meshNames = []; // Track all mesh names for debugging

    model.traverse((child) => {
        if (child.isMesh) {
            meshNames.push(child.name);
            console.log("--------------------------------");
            console.log("🔍 Found Mesh:", child.name);
            console.log("   Vertex count:", child.geometry.attributes.position.count);
            console.log("   Has morph targets:", child.morphTargetDictionary ? "YES" : "NO");

            // --- YOUR DOT GENERATION LOGIC ---
            const geometry = child.geometry.clone();

            // Determine color based on mesh name
            const meshName = child.name.toLowerCase();
            const isPupil = meshName.includes('pupil');
            const isNeuralNet = /neural[_ -]?net|neural[_ -]?brain|^brain(?:[_ -]|$)/i.test(meshName);
            const isHead = meshName.includes('head');
            // The original smile shapes pull the corners backward into the
            // upper teeth. Keep their lift and spread but limit that depth
            // movement on the renderer's cloned geometry only.
            if(isHead&&child.morphTargetDictionary&&geometry.morphTargetsRelative){
                for(const name of ["MouthSmile_L","MouthSmile_R","MouthFrown_L","MouthFrown_R"]){
                    const index=child.morphTargetDictionary[name],attr=geometry.morphAttributes.position?.[index];
                    if(!attr)continue;
                    for(let i=0;i<attr.count;i++)attr.setY(i,attr.getY(i)*.25);
                    attr.needsUpdate=true;
                }
            }

            let pointColor, pointSize;

            if (isPupil) {
                // Eyes are a quiet, legible accent in both display modes.
                pointColor = EYE_COLOR;
                pointSize = 0.004;
            } else if (isNeuralNet) {
                // Green for neural net
                pointColor = 0x0BD96B;
                pointSize = 0.01;
                console.log("🟢 Rendering as GREEN (neural net)");
            } else {
                // Blue for everything else (face, etc.)
                pointColor = 0x005F5F;
                pointSize = 0.005;
                console.log("🔵 Rendering as BLUE (face)");
            }

            // ------------------------------------------------------------------
            // 💥 MATERIALS FOR BOTH MODES 💥
            const pointsMaterial = new THREE.PointsMaterial({
                color: pointColor,
                size: pointSize,
                sizeAttenuation: true,
            });

            const wireframeMaterial = new THREE.MeshBasicMaterial({
                color: pointColor,
                wireframe: true,
                transparent: true,
                opacity: 0.8
            });
            // ------------------------------------------------------------------

            // Start with Mesh (wireframe) by default
            const points=usePointCloud?new THREE.Points(geometry,pointsMaterial):new THREE.Mesh(geometry,wireframeMaterial);
            if(isPupil){
                points.renderOrder=6;points.frustumCulled=false;
                pointsMaterial.transparent=true;pointsMaterial.opacity=.9;
                wireframeMaterial.opacity=.9;
            }
            points.name = child.name;
            points.visible = !isNeuralNet || showNeuralBrain;

            // Position, rotation, and scale
            points.position.copy(child.position);
            points.rotation.copy(child.rotation);
            points.scale.copy(child.scale);

            // Apply different scaling based on object type
            if (isNeuralNet) {
                // Neural net needs to be much smaller to fit inside head
                points.scale.multiplyScalar(0.078); // Scale down to 0.1% of original size
                console.log("🧠 Scaled neural net down by 0.001");
                points.position.z -= 0.15;
                points.position.y -= 0.05;
            } else {
                // Head and pupils use the global scaleFactor
                points.scale.multiplyScalar(scaleFactor);
            }
            points.userData.baseScale = {
                x: points.scale.x,
                y: points.scale.y,
                z: points.scale.z
            };

            // Store wireframe material for toggling
            points.userData.pointsMaterial = pointsMaterial;
            points.userData.wireframeMaterial = wireframeMaterial;
            points.userData.basePointSize = pointSize;

            // Copy morph targets if they exist
            if (child.morphTargetDictionary && Object.keys(child.morphTargetDictionary).length > 0) {
                console.log("🎉 HAS MORPH TARGETS:", Object.keys(child.morphTargetDictionary));
                foundMorphs = true;

                points.morphTargetDictionary = child.morphTargetDictionary;
                points.morphTargetInfluences = child.morphTargetInfluences.slice();

                // Store the head mesh specifically for morph target animation
                if (meshName.includes('head')) {
                    facePoints = points;
                    console.log("✅ Stored as MAIN FACE MESH for animation");
                    if (!facePoints.userData) {
                        facePoints.userData = {};
                    }
                    facePoints.userData.currentMorphValues = new Array(points.morphTargetInfluences.length).fill(0);
                }
            }

            // Store all meshes
            allMeshes.push(points);
            points.userData.isNeuralNet = isNeuralNet;
            points.userData.isPupil = isPupil;
            points.userData.isHead = isHead;
            points.userData.dynamicPhase = Math.random() * Math.PI * 2;
            const baseColor = new THREE.Color(pointColor);
            const baseHSL = {};
            baseColor.getHSL(baseHSL);
            points.userData.baseColor = baseColor;
            points.userData.baseHSL = { h: baseHSL.h, s: baseHSL.s, l: baseHSL.l };
            if (isNeuralNet) {
                points.userData.neuronPhase = Math.random() * Math.PI * 2;
                points.userData.baseHue = 0.3 + Math.random() * 0.2;
                points.userData.hueRange = 0.15 + Math.random() * 0.25;
                points.userData.neuronFire = null;
            }
            scene.add(points);
        }
    });

    if (!foundMorphs) {
        console.error("❌ CONCLUSION: This GLB file contains no Morph Targets. It cannot be animated with this script.");
    }

    console.log("\n📋 ALL MESHES IN MODEL:", meshNames);
    console.log("\n💡 Loaded", allMeshes.length, "meshes total");
    console.log("💡 Main face mesh:", facePoints ? "FOUND" : "NOT FOUND");

    // Log the scene hierarchy to debug positioning
    console.log("\n🔍 SCENE HIERARCHY:");
    model.traverse((child) => {
        if (child.isMesh) {
            console.log(`  ${child.name}: position(${child.position.x.toFixed(2)}, ${child.position.y.toFixed(2)}, ${child.position.z.toFixed(2)}), scale(${child.scale.x.toFixed(2)}, ${child.scale.y.toFixed(2)}, ${child.scale.z.toFixed(2)})`);
        }
    });

    characterStatus.hidden = true;
    setupEyeSurfaces();
    loadTongue();
    loadTeeth();
    loadMouthInterior();
}, function (progress) {
    if (progress.total > 0) {
        characterStatus.textContent = "Loading character… " + Math.min(100, Math.round(progress.loaded / progress.total * 100)) + "%";
    }
}, function (error) {
    console.warn("Character asset unavailable", error);
    characterStatus.textContent = "No character loaded. Voice and text remain available.";
    characterStatus.hidden = false;
});


// --- RENDER MODE TOGGLE ---
document.getElementById('renderModeToggle').addEventListener('change', (event) => {
    usePointCloud = event.target.checked;

    allMeshes.forEach(obj => {
        if (obj.userData.pointsMaterial && obj.userData.wireframeMaterial) {
            if (usePointCloud) {
                // Convert Mesh to Points (dot cloud)
                const newPoints = new THREE.Points(obj.geometry, obj.userData.pointsMaterial);
                newPoints.position.copy(obj.position);
                newPoints.rotation.copy(obj.rotation);
                newPoints.scale.copy(obj.scale);
                newPoints.morphTargetDictionary = obj.morphTargetDictionary;
                newPoints.morphTargetInfluences = obj.morphTargetInfluences;
                newPoints.userData = obj.userData;
                newPoints.name = obj.name;
                newPoints.visible = obj.visible;
                newPoints.renderOrder=obj.renderOrder;
                newPoints.frustumCulled=obj.frustumCulled;
                if(tongueMesh===obj)tongueMesh=newPoints;

                scene.remove(obj);
                scene.add(newPoints);

                // Update references
                const index = allMeshes.indexOf(obj);
                if (index > -1) {
                    allMeshes[index] = newPoints;
                }
                if (facePoints === obj) {
                    facePoints = newPoints;
                }

                console.log("Switched to Point Cloud mode");
            } else {
                // Convert Points to Mesh with wireframe
                const newMesh = new THREE.Mesh(obj.geometry, obj.userData.wireframeMaterial);
                newMesh.position.copy(obj.position);
                newMesh.rotation.copy(obj.rotation);
                newMesh.scale.copy(obj.scale);
                newMesh.morphTargetDictionary = obj.morphTargetDictionary;
                newMesh.morphTargetInfluences = obj.morphTargetInfluences;
                newMesh.userData = obj.userData;
                newMesh.name = obj.name;
                newMesh.visible = obj.visible;
                newMesh.renderOrder=obj.renderOrder;
                newMesh.frustumCulled=obj.frustumCulled;
                if(tongueMesh===obj)tongueMesh=newMesh;

                scene.remove(obj);
                scene.add(newMesh);

                // Update references
                const index = allMeshes.indexOf(obj);
                if (index > -1) {
                    allMeshes[index] = newMesh;
                }
                if (facePoints === obj) {
                    facePoints = newMesh;
                }

                console.log("Switched to Wireframe mode");
            }
        }
    });
});


// --- LIP SYNC SYSTEM ---
let audioContext;
let analyser;
let isPlaying = false;
let lipSyncData = [];
let currentEyeBlink = { left: 0, right: 0 };
let isBlinking = false;
let blinkPhase = 0;
let blinkLeftScale = 1;
let blinkRightScale = 1;
let nextBlinkTime = performance.now() + 2000;
let lastBlinkUpdateTime = performance.now();

const BASE_SILENCE_TARGETS = {
    'sil': 0.2,
    'JawOpen': 0.02,
    'LipsLowerClose': 0.25,
    'LipsUpperClose': 0.25,
    'MouthSmile_L': 0.04,
    'MouthSmile_R': 0.04
};

const VISEME_MAP = {
    'sil': { description: 'Silence / idle', blend: 0.25, targets: BASE_SILENCE_TARGETS },
    'AA': {
        description: 'Open vowels (aah)',
        blend: 0.38,
        targets: {
            'AA': 0.85,
            'JawOpen': 0.62,
            'LipsUpperOpen': 0.26,
            'LipsLowerOpen': 0.28,
            'MouthSmile_L': 0.1,
            'MouthSmile_R': 0.1
        }
    },
    'EE': {
        description: 'Ee/Ih vowels',
        blend: 0.33,
        targets: {
            'EE': 0.75,
            'IH': 0.45,
            'JawOpen': 0.26,
            'LipsStretch_L': 0.48,
            'LipsStretch_R': 0.48
        }
    },
    'IH': {
        description: 'Short i / eh',
        blend: 0.33,
        targets: {
            'IH': 0.65,
            'JawOpen': 0.24,
            'LipsStretch_L': 0.28,
            'LipsStretch_R': 0.28
        }
    },
    'OH': {
        description: 'Open O',
        blend: 0.4,
        targets: {
            'OH': 0.85,
            'JawOpen': 0.4,
            'LipsPucker': 0.45,
            'LipsFunnel': 0.4
        }
    },
    'OU': {
        description: 'Rounded U',
        blend: 0.4,
        targets: {
            'OU': 0.8,
            'JawOpen': 0.34,
            'LipsPucker': 0.65,
            'LipsFunnel': 0.5
        }
    },
    'PP': {
        description: 'P / B / M plosives',
        blend: 0.45,
        targets: {
            'pp': 0.95,
            'JawOpen': 0.05,
            'LipsUpperClose': 0.7,
            'LipsLowerClose': 0.7,
            'ChinLowerRaise': 0.15
        }
    },
    'FF': {
        description: 'F / V fricatives',
        blend: 0.42,
        targets: {
            'ff': 0.85,
            'JawOpen': 0.15,
            'LipsUpperUp': 0.3,
            'LipsLowerOpen': 0.25
        }
    },
    'TH': {
        description: 'TH sounds',
        blend: 0.45,
        targets: {
            'TH': 0.85,
            'JawOpen': 0.28,
            'ChinLowerRaise': 0.2,
            'LipsLowerOpen': 0.25
        }
    },
    'SS': {
        description: 'S / Z / SH',
        blend: 0.4,
        targets: {
            'ss': 0.85,
            'JawOpen': 0.2,
            'LipsStretch_L': 0.35,
            'LipsStretch_R': 0.35,
            'CheekSquint_L': 0.1,
            'CheekSquint_R': 0.1
        }
    },
    'NN': {
        description: 'N / R / closed consonants',
        blend: 0.35,
        targets: {
            'nn': 0.7,
            'rr': 0.3,
            'JawOpen': 0.1,
            'LipsLowerClose': 0.45,
            'LipsUpperClose': 0.45
        }
    }
};

const VISEME_BLEND_DEFAULT = 0.35;
const ENERGY_SILENCE_THRESHOLD = 0.008;
const ENERGY_FULL_OPEN = 0.22;
const ZERO_CROSS_LOW = 0.04;
const ZERO_CROSS_MID = 0.11;
const BRIGHTNESS_FRICATIVE = 0.18;
const BRIGHTNESS_SIBILANT = 0.27;
const PLOSIVE_THRESHOLD = 0.16;
const JAW_OPEN_MAX = 0.5;

// Analyze audio and generate lip sync data
function generateLipSyncFromBuffer(buffer, offsetSeconds = 0, reset = false, phonemes = []) {
    if (!buffer) return;
    if (reset) {
        lipSyncData = [];
        phonemeTimeline = [];
        speechSegments = [];
    }
    if(Array.isArray(phonemes)) for(const p of phonemes){
        if(typeof p.phoneme==="string"&&Number.isFinite(p.start)&&Number.isFinite(p.end)&&p.start>=0&&p.end>p.start&&p.end<=buffer.duration+.001)
            phonemeTimeline.push({start:offsetSeconds+p.start,end:offsetSeconds+p.end,symbol:p.phoneme});
    }

    speechSegments = SpeechMotion.compile(phonemeTimeline);
    const sampleRate = buffer.sampleRate;
    const channelData = buffer.getChannelData(0);
    const frameSize = Math.floor(sampleRate * 0.05); // 50ms frames
    const hopSize = Math.floor(sampleRate * 0.02); // 20ms hop

    let previousViseme = 'sil';
    let previousIntensity = 0;
    let phonemeIndex = 0;

    for (let i = 0; i < channelData.length - frameSize; i += hopSize) {
        const frame = channelData.slice(i, i + frameSize);
        const features = extractFrameFeatures(frame);
        let { viseme, intensity } = classifyVisemeFromFeatures(features, previousViseme);

        // Prevent jitter between similar low-energy visemes
        if (viseme !== previousViseme && intensity < previousIntensity * 0.55) {
            viseme = previousViseme;
            intensity = previousIntensity * 0.85;
        }

        const time = offsetSeconds + i / sampleRate;
        const relativeTime = i / sampleRate;
        while (phonemeIndex < phonemes.length && phonemes[phonemeIndex].end <= relativeTime) phonemeIndex++;
        const aligned = phonemes[phonemeIndex];
        const phoneme = aligned && aligned.start <= relativeTime && relativeTime < aligned.end ? aligned.phoneme : null;
        lipSyncData.push({ time, viseme, intensity, phoneme, energy:features.energy });
        previousViseme = viseme;
        previousIntensity = intensity;
    }
}

function extractFrameFeatures(frame) {
    let sumSquares = 0;
    let zeroCrossings = 0;
    let diffSum = 0;
    let prev = frame[0] || 0;

    for (let i = 0; i < frame.length; i++) {
        const sample = frame[i];
        sumSquares += sample * sample;

        if ((prev >= 0 && sample < 0) || (prev < 0 && sample >= 0)) {
            zeroCrossings++;
        }
        if (i > 0) {
            diffSum += Math.abs(sample - prev);
        }
        prev = sample;
    }

    const rms = Math.sqrt(sumSquares / frame.length);
    const zcr = zeroCrossings / frame.length;
    const brightness = Math.min(diffSum / frame.length * 12, 1); // approximate spectral brightness

    return { energy: rms, zcr, brightness };
}

function classifyVisemeFromFeatures(features, previousViseme) {
    const { energy, zcr, brightness } = features;
    if (energy < ENERGY_SILENCE_THRESHOLD) {
        return { viseme: 'sil', intensity: 0 };
    }

    const openness = clamp((energy - ENERGY_SILENCE_THRESHOLD) / (ENERGY_FULL_OPEN - ENERGY_SILENCE_THRESHOLD), 0, 1);
    let viseme = 'sil';

    if (zcr < ZERO_CROSS_LOW) {
        viseme = brightness < 0.12 ? 'OH' : 'AA';
    } else if (zcr < ZERO_CROSS_MID) {
        viseme = brightness < 0.17 ? 'EE' : 'IH';
    } else {
        if (energy > PLOSIVE_THRESHOLD && brightness < BRIGHTNESS_FRICATIVE * 0.8) {
            viseme = 'PP';
        } else if (brightness > BRIGHTNESS_SIBILANT) {
            viseme = 'SS';
        } else if (brightness > BRIGHTNESS_FRICATIVE) {
            viseme = 'FF';
        } else if (energy > 0.11) {
            viseme = 'TH';
        } else {
            viseme = 'NN';
        }
    }

    // Encourage smooth transitions for repeated consonants
    if (viseme === 'PP' && previousViseme === 'PP') {
        viseme = 'NN';
    }

    const consonantDamp = (viseme === 'PP' || viseme === 'FF' || viseme === 'SS' || viseme === 'TH' || viseme === 'NN') ? 0.8 : 1;
    const intensity = clamp(openness * consonantDamp + (viseme === 'PP' ? 0.15 : 0), 0, 1);
    return { viseme, intensity };
}

function clamp(value, min = 0, max = 1) {
    return Math.min(Math.max(value, min), max);
}

function easeInOutQuad(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function getEyeBlinkTargets() {
    const wink=SpeechMotion.winkAt(expressionCues,audioContext?.currentTime??0);
    return {
        'EyeBlink_L': wink?.left??currentEyeBlink.left,
        'EyeBlink_R': wink?.right??currentEyeBlink.right,
        ...gazeTargets()
    };
}

function applyEyeBlinkOverride() {
    if (!facePoints || !facePoints.morphTargetDictionary) return;
    const morphDict = facePoints.morphTargetDictionary;
    const influences = facePoints.morphTargetInfluences;

    const assign = (name, value) => {
        const idx = morphDict[name];
        if (idx === undefined) return;
        const clamped = clamp(value, 0, 1);
        influences[idx] = clamped;
        if (facePoints.userData && facePoints.userData.currentMorphValues) {
            facePoints.userData.currentMorphValues[idx] = clamped;
        }
    };

    for(const [name,value] of Object.entries(getEyeBlinkTargets()))assign(name,value);
}

function scheduleNextBlink(time) {
    nextBlinkTime = time + BLINK_MIN_INTERVAL + Math.random() * (BLINK_MAX_INTERVAL - BLINK_MIN_INTERVAL);
}

function updateBlink(time) {
    if (!facePoints) return;
    const delta = time - lastBlinkUpdateTime;
    lastBlinkUpdateTime = time;

    if(SpeechMotion.winkAt(expressionCues,audioContext?.currentTime??0)){
        isBlinking=false;blinkPhase=0;
        currentEyeBlink.left=currentEyeBlink.right=0;
        scheduleNextBlink(time);
        if(!isPlaying){applyEyeBlinkOverride();syncPupilsToHead();}
        return;
    }

    if (!isBlinking && time >= nextBlinkTime) {
        isBlinking = true;
        blinkPhase = 0;
        blinkLeftScale = 1;
        blinkRightScale = 1;
    }

    if (isBlinking) {
        blinkPhase += delta;
        let value = 0;

        if (blinkPhase < BLINK_CLOSE_DURATION) {
            value = easeInOutQuad(clamp(blinkPhase / BLINK_CLOSE_DURATION));
        } else if (blinkPhase < BLINK_CLOSE_DURATION + BLINK_HOLD_DURATION) {
            value = 1;
        } else if (blinkPhase < BLINK_CLOSE_DURATION + BLINK_HOLD_DURATION + BLINK_OPEN_DURATION) {
            const openProgress = (blinkPhase - BLINK_CLOSE_DURATION - BLINK_HOLD_DURATION) / BLINK_OPEN_DURATION;
            value = 1 - easeInOutQuad(clamp(openProgress));
        } else {
            value = 0;
            isBlinking = false;
            scheduleNextBlink(time);
        }

        currentEyeBlink.left = clamp(value * blinkLeftScale);
        currentEyeBlink.right = clamp(value * blinkRightScale);
    } else {
        currentEyeBlink.left = Math.max(0, currentEyeBlink.left - delta * 0.0025);
        currentEyeBlink.right = Math.max(0, currentEyeBlink.right - delta * 0.0025);
    }

    if (!isPlaying) {
        applyEyeBlinkOverride();
        syncPupilsToHead();
    }
}

// Apply viseme to morph targets
function applyViseme(visemeName, intensity = 1.0) {
    if (!facePoints || !facePoints.morphTargetDictionary) {
        console.warn("No facePoints or morphTargetDictionary available");
        return;
    }

    const viseme = VISEME_MAP[visemeName] || VISEME_MAP['sil'];
    const blendSpeed = viseme.blend ?? VISEME_BLEND_DEFAULT;
    const morphDict = facePoints.morphTargetDictionary;
    const influences = facePoints.morphTargetInfluences;

    if (!facePoints.userData.currentMorphValues || facePoints.userData.currentMorphValues.length !== influences.length) {
        facePoints.userData.currentMorphValues = new Array(influences.length).fill(0);
    }

    const desiredInfluences = new Array(influences.length).fill(0);
    const assignTargets = (targets, scale = 1) => {
        if (!targets) return;
        Object.entries(targets).forEach(([targetName, value]) => {
            const idx = morphDict[targetName];
            if (idx === undefined) return;
            let scaled = value * scale;
            if (targetName === 'JawOpen') {
                scaled = Math.min(scaled, JAW_OPEN_MAX);
            }
            if (Math.abs(scaled) > Math.abs(desiredInfluences[idx])) {
                desiredInfluences[idx] = scaled;
            }
        });
    };

    assignTargets(BASE_SILENCE_TARGETS, 1);
    assignTargets(viseme.targets, intensity);
    assignTargets(getEyeBlinkTargets(), 1);
    const head={};
    for(const [name,idx] of Object.entries(morphDict))head[name]=desiredInfluences[idx]||0;
    const expression=expressionTargets(head,0);
    for(const name of ["MouthSmile_L","MouthSmile_R","CheekSquint_L","CheekSquint_R","BrowsU_L","BrowsU_R","BrowsU_C","BrowsD_L","BrowsD_R","MouthFrown_L","MouthFrown_R"]){
        const idx=morphDict[name];if(idx!==undefined)desiredInfluences[idx]=expression[name]||0;
    }

    for (let i = 0; i < influences.length; i++) {
        const current = facePoints.userData.currentMorphValues[i];
        const targetValue = desiredInfluences[i] || 0;
        const blended = THREE.MathUtils.lerp(current, targetValue, blendSpeed);
        facePoints.userData.currentMorphValues[i] = blended;
        influences[i] = blended;
    }

    // CRITICAL: Sync eye morph targets to pupils so they move with the head
    syncPupilsToHead();
}

// Sync pupil positions with head's eye morph targets
function syncPupilsToHead() {
    if (!facePoints) return;

    allMeshes.forEach(mesh => {
        const meshName = mesh.name ? mesh.name.toLowerCase() : '';
        if (!meshName.includes('pupil')) return;
        if (!mesh.morphTargetDictionary || !mesh.morphTargetInfluences) return;

        // Copy eye-related morph targets from head to pupils
        const eyeMorphs = ['EyesUp', 'EyesDown', 'EyesLeft', 'EyesRight', 'EyeBlink_L', 'EyeBlink_R'];

        eyeMorphs.forEach(morphName => {
            const headIdx = facePoints.morphTargetDictionary[morphName];
            const pupilIdx = mesh.morphTargetDictionary[morphName];

            if (headIdx !== undefined && pupilIdx !== undefined) {
                mesh.morphTargetInfluences[pupilIdx] = facePoints.morphTargetInfluences[headIdx];
            }
        });
    });
}

function updateNeuralNetColors(time) {
    if (!lastNeuralUpdateTime) {
        lastNeuralUpdateTime = time;
    }
    const delta = time - lastNeuralUpdateTime;
    lastNeuralUpdateTime = time;
    const pulseTime = time * NEURAL_PULSE_SPEED;
    const spawnChance = NEURON_FIRE_CHANCE * (delta / 16.67); // normalize to ~60fps

    allMeshes.forEach(obj => {
        if (!obj.visible || !obj.userData || !obj.userData.isNeuralNet || !obj.material || !obj.material.color) return;

        const phase = obj.userData.neuronPhase || 0;
        const pulse = (Math.sin(pulseTime + phase) + 1) * 0.5; // 0-1
        const baseHue = obj.userData.baseHue || 0.34;
        const hueRange = obj.userData.hueRange || 0.2;
        const hue = (baseHue + hueRange * (pulse - 0.5) + 1) % 1;
        const saturation = 0.65 + 0.3 * Math.sin(pulseTime * 0.6 + phase * 0.5);
        const lightness = 0.28 + 0.4 * pulse;
        const baseColor = new THREE.Color().setHSL(hue, THREE.MathUtils.clamp(saturation, 0.4, 0.95), lightness);

        if (!obj.userData.neuronFire && Math.random() < spawnChance) {
            const fireHue = 0.01 + Math.random() * 0.14; // warm accents
            obj.userData.neuronFire = {
                start: time,
                duration: NEURON_FIRE_MIN_DURATION + Math.random() * (NEURON_FIRE_MAX_DURATION - NEURON_FIRE_MIN_DURATION),
                color: new THREE.Color().setHSL(fireHue, 0.85, 0.6)
            };
        }

        const finalColor = baseColor.clone();
        const fireState = obj.userData.neuronFire;

        if (fireState) {
            const progress = (time - fireState.start) / fireState.duration;
            if (progress >= 1) {
                obj.userData.neuronFire = null;
            } else {
                const intensity = Math.sin(Math.PI * progress); // quick flash
                finalColor.lerp(fireState.color, intensity);
            }
        }

        const materials = [obj.material];
        if (obj.userData.pointsMaterial) materials.push(obj.userData.pointsMaterial);
        if (obj.userData.wireframeMaterial) materials.push(obj.userData.wireframeMaterial);

        materials.forEach(material => {
            if (!material || !material.color) return;
            material.color.copy(finalColor);
            material.needsUpdate = true;
        });
    });
}

function updateFaceDynamics(time) {
    const pulseTime = time * 0.001;

    allMeshes.forEach(obj => {
        const data = obj.userData;
        if (!data || data.isNeuralNet || data.isTongue || data.isTeeth || data.isMouthInterior || !data.baseHSL) return;

        const phase = data.dynamicPhase || 0;
        const colorPulse = Math.sin(pulseTime + phase);
        const baseHSL = data.baseHSL;

        const materials = [];
        if (obj.material) materials.push(obj.material);
        if (data.pointsMaterial) materials.push(data.pointsMaterial);
        if (data.wireframeMaterial) materials.push(data.wireframeMaterial);

        if (data.isPupil) return; // Stable iris colour and opacity.

        const dynamicColor = new THREE.Color().setHSL(
            (baseHSL.h + FACE_COLOR_SHIFT * colorPulse + 1) % 1,
            THREE.MathUtils.clamp(baseHSL.s + 0.05 * colorPulse, 0, 1),
            THREE.MathUtils.clamp(baseHSL.l * (1 + .22 * colorPulse), baseHSL.l * .72, 1)
        );

        materials.forEach(material => {
            if (!material || !material.color) return;
            material.color.copy(dynamicColor);
            if (data.isHead && material.opacity !== undefined) {
                const glow = 0.7 + 0.1 * ((Math.sin(pulseTime * 1.4 + phase) + 1) * 0.5);
                material.opacity = glow;
            }
            material.needsUpdate = true;
        });

        if (data.isHead && data.baseScale) {
            const breathFactor = 1 + FACE_SCALE_INTENSITY * Math.sin(pulseTime * 0.85 + phase);
            obj.scale.set(
                data.baseScale.x * breathFactor,
                data.baseScale.y * breathFactor,
                data.baseScale.z * breathFactor
            );
        }

        if (data.pointsMaterial && data.basePointSize) {
            const sizePulse = 1 + POINT_SIZE_PULSE * Math.sin(pulseTime * 1.3 + phase);
            data.pointsMaterial.size = data.basePointSize * sizePulse;
        }
    });
}

// The paired poses below are the fitted Blender review poses. Both meshes
// use the same interpolation so the tongue stays within the posed mouth.
const ARTICULATION=SpeechMotion.poses;
let activeArticulation=false;
function applySpeechMotion(target,dt,exact=false){
    if(!facePoints||!tongueMesh)return;
    const alpha=exact?1:1-Math.exp(-Math.max(0,dt)/.009);
    const eyes=getEyeBlinkTargets();
    target=SpeechMotion.expressionPose(target,expressionWarmth,expressionPhase,SpeechMotion.cueAt(expressionCues,audioContext?.currentTime??0));
    const head=target.head;
    dentalClench=target.clench||0;
    for(const [name,i] of Object.entries(facePoints.morphTargetDictionary)){
        const value=eyes[name]??head[name]??0;
        const blended=THREE.MathUtils.lerp(facePoints.morphTargetInfluences[i]||0,value,alpha);
        facePoints.morphTargetInfluences[i]=blended;
        if(facePoints.userData.currentMorphValues)facePoints.userData.currentMorphValues[i]=blended;
    }
    for(const [name,i] of Object.entries(tongueMesh.morphTargetDictionary)){
        tongueMesh.morphTargetInfluences[i]=THREE.MathUtils.lerp(tongueMesh.morphTargetInfluences[i]||0,target.tongue[name]||0,alpha);
    }
    tongueMesh.visible=target.visible;
    activeArticulation=true;
    syncPupilsToHead();
}
function applyArticulation(pose,dt){
    const [head,tongue]=ARTICULATION[pose]||ARTICULATION.REST;
    applySpeechMotion({head,tongue,visible:!["REST","P","M","FF"].includes(pose)},dt,true);
}
function resetTongue(){
    if(tongueMesh){
        tongueMesh.visible=false;
        tongueMesh.morphTargetInfluences.fill(0);
    }
    if(tongueOccluder)tongueOccluder.visible=false;
    dentalClench=0;
    activeArticulation=false;
}
// --- ANIMATION LOOP ---
function animate() {
    requestAnimationFrame(animate);
    controls.update();

    const frameTime = performance.now();
    const speechDelta=lastSpeechFrame?Math.min(.1,(frameTime-lastSpeechFrame)/1000):1/60;
    lastSpeechFrame=frameTime;
    updateExpression(frameTime);
    updateGaze(frameTime);
    updateBlink(frameTime);

    if (isPlaying && lipSyncData.length > 0) {
        // Calculate current playback time
        const currentTime = streamingClock !== null && audioContext ? audioContext.currentTime - streamingClock : 0;

        // Find the closest lip sync keyframe
        let closestFrame = lipSyncData[0];
        let minDiff = Math.abs(currentTime - closestFrame.time);

        for (let i = 1; i < lipSyncData.length; i++) {
            const diff = Math.abs(currentTime - lipSyncData[i].time);
            if (diff < minDiff) {
                minDiff = diff;
                closestFrame = lipSyncData[i];
            } else {
                break; // Since data is sorted by time
            }
        }

        // Use paired, timed phoneme poses when the fitted rig is installed.
        if(tongueMesh&&speechSegments.length&&streamingClock!==null){
            applySpeechMotion(SpeechMotion.sample(speechSegments,currentTime,closestFrame&&minDiff<.065?closestFrame.energy:0),speechDelta,true);
        } else {
            resetTongue();
            if (closestFrame && minDiff < 0.1) {
                applyViseme(closestFrame.viseme, closestFrame.intensity);
            } else { applyViseme("sil", 0); }
        }
    } else if (!isPlaying) {
        if(activeArticulation)resetTongue();
        const jaw=0;
        if(facePoints&&tongueMesh){
            const rest=ARTICULATION.REST[0];
            applySpeechMotion({head:{...rest,JawOpen:jaw},tongue:{},visible:false,resting:true},speechDelta);
            activeArticulation=false;
        } else if(facePoints&&facePoints.morphTargetDictionary){
            const idx=facePoints.morphTargetDictionary.JawOpen;
            if(idx!==undefined){
                facePoints.morphTargetInfluences[idx]=jaw;
                if(facePoints.userData.currentMorphValues)facePoints.userData.currentMorphValues[idx]=jaw;
                syncPupilsToHead();
            }
        }
    }

    updateNeuralNetColors(frameTime);
    updateFaceDynamics(frameTime);
    syncTongueTransform();
    syncEyeSurfaces();

    // Three.js should handle morph targets automatically with proper material settings
    // Modern Three.js derives morph support from geometry attributes.

    renderer.render(scene, camera);
}

animate();

const resizeStage = () => {
    const miniature=document.body.classList.contains("mini-view");
    const w=Math.max(1,stage.clientWidth),h=Math.max(1,stage.clientHeight-(miniature?78:0));
    camera.fov=miniature?56:70;
    camera.aspect=w/h; camera.updateProjectionMatrix(); renderer.setSize(w,h);
};
new ResizeObserver(resizeStage).observe(stage); resizeStage();
