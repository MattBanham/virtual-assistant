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

## Complete oral cavity preview
Local MouthInterior.glb adds a continuous open-front oral chamber, rear wall, upper and lower gum ridges. The upper gum is fixed, the lower gum shares JawOpen with the dental arch, and the chamber follows nine existing facial morphs (jaw, rounded vowels, lip funnel/pucker, bilateral stretch, velar/nasal palate movement). A subdued rear backing and depth masks keep the interior behind the face, teeth and tongue. The 610-frame Kokoro review found no face/interior, tongue/interior or tongue/gum surface intersections. Intended tooth-root and gum/cavity overlap provides attachment; the cavity has an intentional open lip rim. Live visual review is still required.

## Oral occlusion seal
The original avatar has seven non-mouth boundary loops (neck, both ears, nostrils and eyes). A depth-only indexed copy closes these using the existing morphing vertices, leaving the actual mouth rim open. The visible face mesh, its materials, and the original GLB are unchanged. The depth-only mask is applied after drawing the visible face and before drawing oral geometry, so it does not hide the optional neural brain or pupils.

## Eye and expression preview
The original pupil discs retain wireframe and point-cloud rendering with a steady soft teal accent, no opaque eyeballs and no eye colour cycling. Eyelid depth masking, coordinated small gaze changes and complete blinks remain. A bounded expression overlay uses the original bilateral MouthSmile and CheekSquint targets independently of the phoneme timeline. Corner motion is reduced during contact sounds, rounded vowels, wide stretches and large jaw openings; jaw, lip closure, tongue, teeth and cavity controls are unchanged.

## Emoji expression and mesh sclera preview
Subtle muted teal wireframe/point-cloud sclera sit behind the original iris mesh. An iris depth pass keeps the whites from crossing the iris, and the existing eyelid mask clips both. No opaque eye surfaces are visible. Emoji expression cues are extracted from the assistant's streamed text and scheduled on the audio clock; emoji remain in the chat but are not read aloud. Smile, happiness, excitement, surprise, thoughtfulness and sadness have bounded corner, cheek and brow profiles, with ramp-in/out. Joyful expressions can blend a small coordinated mouth-opening pose in speech pauses, while speech-contact constraints preserve the original lip, jaw and tongue values. Only the depth component of the cloned smile/frown morphs is reduced to 25% to prevent the corners retracting into the upper teeth. The source GLB and original mouth assets are unchanged. The automated speech-motion and desktop smoke tests cover these expression cues.

## Eye aperture occlusion
The eye depth mask seals the six non-eye openings, including the mouth. A stencil aperture follows each actual eyelid rim and limits both pupil and sclera rendering to those visible openings. The oral pass resets only depth before drawing its independently sealed head mask, preserving the already-rendered eyes. Default camera elevation is 0.18 at a distance of 1.8, about 5.7 degrees above level.

## Terminal emoji expressions
Ordinary smile, excitement, surprise, thoughtful and sad cues keep a closed resting mouth. Beaming emojis and :D use a separate shallow-jaw, lifted-upper-lip grin instead of the EE speech pose, with a retracted tongue and dental/gum/cavity jaw tracking. The tongue mesh is hidden during the held grin, but normal phoneme-driven tongue articulation is preserved during speech. Geometry review: 3,786 samples, zero detected unwanted surface intersections; GPU test confirms visible teeth in the grin.

## Wink cue
The 😉 emoji uses its own single left-eye close, hold and reopen envelope on the speech audio clock. Automatic bilateral blinking is suppressed during the 600 ms wink window. Both pupil and sclera visibility and pupil depth masks follow their respective eyelid. A modest asymmetric closed-mouth smile accompanies the wink; speech phoneme shapes remain unchanged.

## Clenched grin
😁 now has a distinct beam cue, separate from 😄 and :D. During pauses it closes the jaw, raises the lower dental arch and attached gum by a fitted 10.1 mm and retracts them 1 mm; the cavity rim follows the closure. The incisor vertical gap is approximately 0.2 mm, without intersecting tooth surfaces. The tongue stays retracted and hidden. No closure offset is applied to active phonemes. Blender clearance review: 671 samples, no unwanted surface intersections.

Production UI exposes only the character appearance controls. Manual jaw, local-audio playback and character demo controls are removed; the automated rig validation and local Blender review files remain available for development.
