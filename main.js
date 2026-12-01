// --- SCENE SETUP ---
const scene = new THREE.Scene();
// Adjust camera FOV slightly to minimize distortion if needed
const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 1000); 
const renderer = new THREE.WebGLRenderer({alpha:true, antialias:true});
const stage = document.getElementById("stage");
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
stage.appendChild(renderer.domElement);

// Lighting is usually not needed for PointsMaterial, but kept for completeness
const ambientLight = new THREE.AmbientLight(0xffffff, 1);
scene.add(ambientLight);

// Adjust camera position to be closer to the center, ready for the scaled model
camera.position.z = 1.8; // Move camera closer
camera.position.y = 0;   // Center camera vertically on the face

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 0.5; // Prevent zooming too close after scaling

// --- VARIABLES ---
let facePoints; // The main head mesh with morph targets
let allMeshes = []; // Store all meshes for rendering
const visemeSlider = document.getElementById('visemeSlider');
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
let streamingAbortController = null;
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
const BLINK_MIN_INTERVAL = 2200;
const BLINK_MAX_INTERVAL = 5200;
const BLINK_CLOSE_DURATION = 90;
const BLINK_OPEN_DURATION = 150;
const BLINK_HOLD_DURATION = 60;
let lastNeuralUpdateTime = performance.now();

const modelUrl = 'AI_Assistant.glb';
const characterStatus = document.getElementById("characterStatus");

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

            let pointColor, pointSize;

            if (isPupil) {
                // Red for pupils
                pointColor = 0xff0000;
                pointSize = 0.01;
                console.log("🔴 Rendering as RED (pupil)");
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
            const points = usePointCloud ? new THREE.Points(geometry, pointsMaterial) : new THREE.Mesh(geometry, wireframeMaterial);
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
let audioBuffer;
let audioSource;
let analyser;
let isPlaying = false;
let lipSyncData = [];
let animationStartTime = 0;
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

// Audio file upload handler
document.getElementById('audioFile').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    document.getElementById('status').textContent = 'Loading audio...';

    try {
        // Initialize audio context
        if (!audioContext) {
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }

        // Load audio file
        const arrayBuffer = await file.arrayBuffer();
        audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

        // Analyze audio for lip sync
        generateLipSyncFromBuffer(audioBuffer, 0, true);

        document.getElementById('status').textContent = `Loaded: ${file.name} (${audioBuffer.duration.toFixed(1)}s)`;
        document.getElementById('playBtn').disabled = false;
        document.getElementById('stopBtn').disabled = false;
    } catch (error) {
        console.error('Error loading audio:', error);
        document.getElementById('status').textContent = 'Error loading audio';
    }
});

// Analyze audio and generate lip sync data
function generateLipSyncFromBuffer(buffer, offsetSeconds = 0, reset = false, phonemes = []) {
    if (!buffer) return;
    if (reset) {
        lipSyncData = [];
    }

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
        lipSyncData.push({ time, viseme, intensity, phoneme });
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
    return {
        'EyeBlink_L': currentEyeBlink.left,
        'EyeBlink_R': currentEyeBlink.right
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

    assign('EyeBlink_L', currentEyeBlink.left);
    assign('EyeBlink_R', currentEyeBlink.right);
}

function scheduleNextBlink(time) {
    nextBlinkTime = time + BLINK_MIN_INTERVAL + Math.random() * (BLINK_MAX_INTERVAL - BLINK_MIN_INTERVAL);
}

function updateBlink(time) {
    if (!facePoints) return;
    const delta = time - lastBlinkUpdateTime;
    lastBlinkUpdateTime = time;

    if (!isBlinking && time >= nextBlinkTime) {
        isBlinking = true;
        blinkPhase = 0;
        blinkLeftScale = 0.85 + Math.random() * 0.25;
        blinkRightScale = 0.85 + Math.random() * 0.25;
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

async function startLipSyncPlayback() {
    if (!audioBuffer || isPlaying) return;
    await ensureAudioContext();

    audioSource = audioContext.createBufferSource();
    audioSource.buffer = audioBuffer;
    audioSource.connect(audioContext.destination);

    audioSource.start(0);
    animationStartTime = Date.now();
    isPlaying = true;

    document.getElementById('status').textContent = 'Playing...';
    document.getElementById('playBtn').disabled = true;

    audioSource.onended = () => {
        stopLipSync();
    };
}

document.getElementById('playBtn').addEventListener('click', startLipSyncPlayback);

// Stop audio
document.getElementById('stopBtn').addEventListener('click', stopLipSync);

function stopLipSync() {
    streamingClock = null;
    if (audioSource) {
        audioSource.stop();
        audioSource = null;
    }
    streamingActiveSources.forEach((node) => {
        try {
            node.stop();
        } catch {
            /* noop */
        }
    });
    streamingActiveSources.clear();
    if (streamingAbortController) {
        streamingAbortController.abort();
        streamingAbortController = null;
    }
    isPlaying = false;
    animationStartTime = 0;

    // Reset all morph targets
    if (facePoints && facePoints.morphTargetInfluences) {
        for (let i = 0; i < facePoints.morphTargetInfluences.length; i++) {
            facePoints.morphTargetInfluences[i] = 0;
        }
        if (facePoints.userData && facePoints.userData.currentMorphValues) {
            facePoints.userData.currentMorphValues.fill(0);
        }
    }

    document.getElementById('status').textContent = 'Stopped';
    document.getElementById('playBtn').disabled = false;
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
        if (!data || data.isNeuralNet || !data.baseHSL) return;

        const phase = data.dynamicPhase || 0;
        const colorPulse = Math.sin(pulseTime + phase);
        const baseHSL = data.baseHSL;

        const materials = [];
        if (obj.material) materials.push(obj.material);
        if (data.pointsMaterial) materials.push(data.pointsMaterial);
        if (data.wireframeMaterial) materials.push(data.wireframeMaterial);

        if (data.isPupil) {
            const intensity = 0.45 + 0.55 * Math.sin(pulseTime * 1.6 + phase * 1.3);
            const glowColor = new THREE.Color().setHSL(
                (baseHSL.h + 0.05 * intensity + 1) % 1,
                THREE.MathUtils.clamp(baseHSL.s + 0.25 * intensity, 0, 1),
                THREE.MathUtils.clamp(0.2 + 0.4 * intensity, 0, 1)
            );

            materials.forEach(material => {
                if (!material || !material.color) return;
                material.color.copy(glowColor);
                if (material.opacity !== undefined) {
                    material.opacity = 0.55 + 0.35 * intensity;
                }
                material.needsUpdate = true;
            });
            return;
        }

        const dynamicColor = new THREE.Color().setHSL(
            (baseHSL.h + FACE_COLOR_SHIFT * colorPulse + 1) % 1,
            THREE.MathUtils.clamp(baseHSL.s + 0.05 * colorPulse, 0, 1),
            THREE.MathUtils.clamp(baseHSL.l + FACE_LIGHTNESS_SHIFT * colorPulse, 0, 1)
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

// --- ANIMATION LOOP ---
function animate() {
    requestAnimationFrame(animate);
    controls.update();

    const frameTime = performance.now();
    updateBlink(frameTime);

    if (isPlaying && lipSyncData.length > 0) {
        // Calculate current playback time
        const currentTime = streamingClock !== null && audioContext ? audioContext.currentTime - streamingClock : (Date.now() - animationStartTime) / 1000;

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

        // Apply the viseme
        if (closestFrame && minDiff < 0.1) { // Within 100ms tolerance
            applyViseme(closestFrame.viseme, closestFrame.intensity);
        } else { applyViseme("sil", 0); }
    } else if (!isPlaying) {
        // Manual control when not playing audio
        const visemeValue = parseFloat(visemeSlider.value) / 100;

        if (facePoints && facePoints.morphTargetDictionary) {
            // Apply to JawOpen or MouthOpen for manual control
            const targetName = 'JawOpen';
            const targetIndex = facePoints.morphTargetDictionary[targetName];

            if (targetIndex !== undefined) {
                const clamped = Math.min(visemeValue, JAW_OPEN_MAX);
                facePoints.morphTargetInfluences[targetIndex] = clamped;
                if (facePoints.userData && facePoints.userData.currentMorphValues) {
                    facePoints.userData.currentMorphValues[targetIndex] = clamped;
                }
                syncPupilsToHead();
            }
        }
    }

    updateNeuralNetColors(frameTime);
    updateFaceDynamics(frameTime);

    // Three.js should handle morph targets automatically with proper material settings
    // Modern Three.js derives morph support from geometry attributes.

    renderer.render(scene, camera);
}

animate();

const resizeStage = () => { const w=stage.clientWidth,h=stage.clientHeight; camera.aspect=w/h; camera.updateProjectionMatrix(); renderer.setSize(w,h); };
new ResizeObserver(resizeStage).observe(stage); resizeStage();
