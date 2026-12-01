# Tongue rig design

The current local GLB contains Head, Right_Pupil, Left_Pupil and Neural_Net nodes. The head mesh has 62 facial targets (including JawOpen, TH, dd, nn, kk, rr, ss, CH). No independent tongue or teeth node was identified. Do not assume any arbitrary GLB has these targets.

## Geometry review (Blender)

Preserve the original asset. Import a copy, inspect the mouth interior and lip loops in neutral, JawOpen, TH, dd, nn, kk, rr, ss and CH. Verify mouth cavity depth and whether teeth are actually represented before sculpting. Build a separate tongue mesh with matching head-space scale/rotation, anchored at the floor of the mouth and constrained by the lower jaw. Add a palate/teeth only if the existing geometry requires it. Check front, side and open-mouth views. Use a modest number of vertices, smooth shape transitions and no visible clipping against lip or jaw surfaces. Export as an independently identifiable Tongue node with morph targets; do not redistribute the original local GLB until its rights are verified.

## Speech poses

Use actual Kokoro phoneme duration predictions, not the audio brightness classifier, to drive tongue-specific poses. These are predicted durations, not measured forced-alignment labels.

| Sounds | Tongue pose |
|---|---|
| neutral, p/b/m, f/v | retracted / neutral |
| θ, ð (think, this) | tip lightly between the teeth |
| t/d/n/l | tip up toward alveolar ridge; distinguish lateral L from stop contact |
| s/z | narrow front groove, tip behind lower or upper teeth |
| ʃ/ʒ, tʃ/dʒ | raised blade, slightly retracted |
| k/g/ŋ | dorsal lift, tip stays low |
| ɹ | bunched/retracted or retroflex, no protrusion |
| vowels | tongue body high/low and front/back as appropriate |

At least six independent shape targets: TipUp, TipForward, BladeUp, DorsumUp, BodyFront and BodyBack; add JawFollow or a jaw bone as required by the fitted mesh. Blend adjacent poses over roughly 20–50 ms (tune on actual audio). Keep closed-mouth and silence poses constrained. Coordinate tongue movement with existing facial visemes; never drive protrusion from acoustic amplitude alone.

## Timing interface

Each TTS NDJSON audio chunk now includes optional phonemes: [{phoneme,start,end}], in seconds relative to that chunk. MLX reads the model's actual duration predictions, including padding. Kokoro ONNX uses create_timed when the selected export exposes durations; otherwise the list is empty. Frontend records phoneme metadata with its existing audio-clock lip-sync frames. For exact tongue animation use the unquantized interval boundaries at the scheduled AudioContext offset, with interpolation/coarticulation. Unknown or absent phonemes must keep the tongue neutral. Uploaded audio retains acoustic lip-sync; no fabricated phoneme labels.

Next review: fit the tongue to the actual head, exercise each isolated pose and these phrases at different speeds: 'think this through', 'little red light', 'ten tall trees', 'singing kings', 'six shiny shoes'. Inspect front/side at normal speed and slow motion. Preserve both wireframe and point-cloud rendering and ensure the original head remains unchanged.

## Local preview
The fitted tongue is exported separately as Tongue.glb in the application data directory. Original head bytes are unchanged. When the rig and phoneme timings are available, the preview drives paired head/tongue pose targets from the audio clock. Without timings or the fitted rig, the original acoustic lip-sync is retained. The tongue is hidden during closed-mouth/rest poses and depth-tested against the posed head. Live visual review is still required.

## Dental preview
Local Teeth.glb contains 12 upper and 12 lower rounded crowns fitted to the same head. Upper arch fixed; lower JawOpen shape key follows the facial jaw morph. Depth-only head and dental passes occlude internal geometry in wireframe and point-cloud modes. All 432 Blender review frames were checked for face/teeth/tongue surface intersections; none were found. Asset and live appearance still require visual review.

## Coarticulation preview
25 calibrated articulation poses separate OH, OO, UH and AW. SpeechMotion uses actual Kokoro phoneme intervals, distinct lip/jaw/tongue anticipation and release windows, audio RMS to moderate vowel jaw opening, explicit bilabial closure, and a constrained tongue protrusion/retraction. The same JavaScript sampler generated the 60 fps Blender review against a 9.9-second Kokoro recording. All 610 sampled frames have zero detected surface intersections after the revised constraints. This is one review clip, not a guarantee for every possible utterance. Pitch-conditioned and larger head/expression motion are deferred until visual approval.
