# Virtual Assistant

**Talk to a local AI. No subscription, no API key, no cloud inference.**

A real-time voice assistant with an animated 3D character, local LLMs, Kokoro speech, Whisper transcription, and neural voice activity detection. Built to run on ordinary laptops, with Apple Silicon acceleration and portable CPU/GPU backends.

> Early preview. The MLX path has been exercised on an Apple Silicon MacBook Air. Windows and Linux adapters are implemented but must be validated on those systems before a stable release. Inference speed depends on hardware and model.

## See it in action

**Full desktop view** — local model selection, live response timings and phoneme-driven facial animation.

![Virtual Assistant full desktop view generating and speaking a local response](docs/images/virtual-assistant-full.gif)

**Floating mini view** — keep the assistant beside your work without losing the conversation.

<img src="docs/images/virtual-assistant-mini.gif" alt="Virtual Assistant floating mini view thinking and speaking" width="300">

Both silent loops are direct captures of the running app on an M4 MacBook Air with Qwen3 4B Instruct and Kokoro. The character shown uses locally fitted assets; the original detailed head is not bundled with the open-source code.

## Desktop preview

Download the installer for your platform from a release when available: macOS DMG (Apple Silicon or Intel), Windows x64 NSIS installer, or Linux x64 AppImage. Launch Virtual Assistant from your applications menu. First launch automatically provisions a Python 3.12 environment using bundled uv, installs the appropriate inference libraries and finds or installs llama.cpp. This requires internet access and several gigabytes of disk space. Download one recommended model in the application; existing weights are reused. After installation and model downloads inference is local. Closing the app stops its own backend and language model. No browser tab or terminal is required.

macOS development builds are unsigned/not notarized; Windows preview builds are unsigned. Linux AppImage may require FUSE or extraction mode. Windows and Linux packages are preview builds pending interactive microphone/GPU testing. The app uses an embedded Chromium window (Electron) and loopback-only child processes on automatically selected ports.

For a custom head place `AI_Assistant.glb` in the application data directory described below.

## Run from source

Install [Python 3.12](https://www.python.org/downloads/) and download or clone this repository. In its folder run:

**macOS / Linux**
```sh
python3.12 setup.py
```

**Windows (PowerShell)**
```powershell
py -3.12 setup.py
```

This creates a local Python environment, reuses a compatible installed llama-server or downloads an official checksum-verified llama.cpp build, then opens the assistant in your browser. On Windows/Linux the default runtime is CPU; use `--acceleration vulkan` if you have a compatible GPU and Vulkan drivers, or supply your own CUDA/ROCm/Vulkan llama-server with `VA_LLAMA_SERVER`. The Linux prebuilt runtime targets Ubuntu-compatible distributions. If a binary is incompatible, use an official build for your OS. Install OS audio libraries if required by your distribution. This is the browser-based developer fallback, not the normal desktop installation path.

On first run the speech models download into local caches. Open **Get or import a model** in Configuration, choose a recommended model, and let it download. If you already have models, they appear automatically. Press **Load**, then **Start conversation** and grant microphone access. The microphone waits for detected speech and silence, then sends the utterance to local Whisper. You can type instead.

Subsequent launches:
```sh
python3.12 setup.py --launch-only
```
On Windows use `py -3.12` instead. Close the terminal or press Ctrl+C to stop.

## Recommended local models

These exact GGUF variants were loaded and exercised with short conversational prompts on the following development machine:

**Test hardware:** MacBook Air (Apple M4, 10-core CPU, 10-core GPU, 32 GB unified memory).

The figures below are observed local generation rates and first-token latencies, not end-to-end voice response times or an independent accuracy benchmark. Performance will vary with hardware, context length, quantization and available memory.

| Model | Quant | Weights (GiB) | Short-prompt generation | First token |
|---|---|---:|---:|---:|
| [Qwen3 4B Instruct 2507](https://huggingface.co/lmstudio-community/Qwen3-4B-Instruct-2507-GGUF) | Q4_K_M | 2.33 | Fast baseline | — |
| [Empero Qwen3.8-distilled Qwen3.5 4B Heretic](https://huggingface.co/mradermacher/Qwen3.5-4B-EmperoAI-Qwen3.8-Distill-Heretic-Abliterated-i1-GGUF) | i1-Q6_K | 3.23 | 19.79 tokens/s | 306 ms |
| [Huihui Qwen3.5 4B](https://huggingface.co/mradermacher/Huihui-Qwen3.5-4B-abliterated-GGUF) | Q8_0 | 4.17 | 16.87 tokens/s | 385 ms |
| [Huihui Qwen3.5 9B](https://huggingface.co/mradermacher/Huihui-Qwen3.5-9B-abliterated-GGUF) | Q8_0 | 8.87 | 9.81 tokens/s | 446 ms |

Start with the ordinary Qwen3 4B on limited hardware. The community distilled and abliterated variants are optional; their refusal behavior is modified, and their accuracy, reliability and safety may differ from the base model. Downloading weights is subject to each model's own license. Only one LLM is loaded at a time; weight size is not the same as total RAM requirement.

## Model discovery

Existing GGUF models in `~/models`, `~/.lmstudio/models`, the configured Hugging Face cache, and the app data model directory appear in the selector. Add other directories in **Get or import a model**, or set `VA_MODEL_DIRS` (OS path separator). GGUF detection is architecture-agnostic; compatibility still depends on llama.cpp and the chat template. Split GGUF sets require every shard. Apple Silicon also discovers complete compatible-looking MLX snapshots with tokenizers; not every architecture is tested. Model weights are never committed to this repo.

App data: macOS `~/Library/Application Support/VirtualAssistant`; Windows `%LOCALAPPDATA%/VirtualAssistant`; Linux `$XDG_DATA_HOME/virtual-assistant` (default `~/.local/share/virtual-assistant`). Set `VA_DATA_DIR` to override. Hugging Face honors its normal cache configuration.

## Inference engines

| Layer | Apple Silicon | Windows/Linux/Intel Mac |
|---|---|---|
| Language model | llama.cpp Metal or MLX-LM | llama.cpp CPU or supported GPU build |
| Speech recognition | MLX Whisper Large v3 Turbo | Faster Whisper Turbo (CTranslate2) |
| Speech synthesis | MLX Kokoro 82M | Kokoro ONNX |
| Voice activity | Silero ONNX | Silero ONNX |
| Character | Three.js, local assets | Same |

Set `VA_WHISPER_DEVICE=cuda` to opt into CUDA faster-whisper where supported; CPU fallback is available. Set `VA_GPU_LAYERS=0` for CPU-only llama.cpp or adjust the layer count. `VA_CONTEXT_SIZE` defaults to 4096. `VA_SPEECH_BACKEND=portable` selects the portable speech backend on a Mac for development. English US/UK speech presets are exposed currently.

The stage stays clear while the detailed character loads. If no character is installed, voice and text remain usable without a 3D substitute. Supply a compatible GLB named `AI_Assistant.glb` in the application data directory (or at the repository root for source development). The original detailed GLB is not included pending redistribution-rights verification.

## Privacy

Local inference only; no telemetry, no accounts, no remote audio or prompt processing. Initial setup and optional model downloads access package repositories, GitHub and Hugging Face. The application and LLM server bind to loopback; do not expose them to a network. Voice interruption during playback is enabled by default and can be turned off. Speech endpointing and transcription are local, not a cloud streaming API.

## Development

Build the desktop app with Python 3.12 and Node.js 26 LTS:

```sh
npm ci
npm run build:renderer
python3.12 scripts/bundle_uv.py
npm run dist
```

The platform-specific installer appears in `dist/`. Run `npm start` for the desktop development shell. GitHub Actions builds installer artifacts on macOS, Windows and Linux and runs source and backend smoke tests. This does not establish real-world microphone or GPU performance.


`python -m unittest discover -s tests` runs model discovery tests in the installed environment. The two front-end files can be checked with Node's `--check`. See CONTRIBUTING.md for platform validation. The project contains no model weights, historical proprietary implementation or local logs.

## License

Licensed under [Apache 2.0](LICENSE). See [NOTICE](NOTICE) for attribution and [third-party notices](THIRD_PARTY_NOTICES.md) for bundled components.

## Credits

Built by Matthew Banham. More projects: [matt-os.com](https://matt-os.com), [Arc by Orqara](https://orqara.com), [VoiceScript](https://voicescript.com). Follow development on [X](https://x.com/mabanham).

Thanks to the maintainers of [llama.cpp](https://github.com/ggml-org/llama.cpp), [MLX](https://github.com/ml-explore/mlx), [mlx-audio](https://github.com/Blaizzy/mlx-audio), [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx), [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [Whisper](https://github.com/openai/whisper), [Silero VAD](https://github.com/snakers4/silero-vad), [Three.js](https://github.com/mrdoob/three.js), and the model authors and quantizers linked above.

The optional neural brain is hidden by default; toggle **Show neural brain** under Character appearance. The setting is stored in the local application data directory, so it persists across desktop restarts and port changes.

See [character rig notes](docs/character-rig.md) for the tongue morphs and phoneme timing interface.

The local character preview supports independently timed jaw, lip and tongue coarticulation with audio-energy modulation and an optional fitted dental rig. See the character rig notes for the local asset requirements.

### Mini view
Use **Mini view** in the desktop toolbar to shrink the same conversation into a floating top-right window. Mic, sound and Stop controls remain available; **Expand** restores the previous window. Sound mute affects playback, not the microphone. Mic off stops audio capture. Drag the native title bar to reposition the mini window. Closing it quits the assistant as usual.

The mini-view **Interrupt** switch shares the full-view voice interruption setting. It is on by default; it permits speaking over the assistant when the microphone is already on. The Stop button remains the immediate manual interrupt. The switch never enables the microphone itself.

The character supports silent emoji-driven expressions (🙂, 😄, 🚀, ✨, 🤔 and related cues). Speech articulation is preserved, and joyful expressions can reveal the teeth during pauses.
