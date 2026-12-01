# Contributing

Test with a fresh Python 3.12 environment and an existing small GGUF or the recommended Qwen3 4B. Report platform, CPU/GPU, memory, quantization, inference backend, and observed first token / first audio / speech endpoint latency. Do not attach private prompts, raw microphone recordings or model weights.

Before marking a platform supported: run setup on a clean machine, verify model downloads and imports, load a model, test streamed text/audio, actual microphone speech and silence, model switching, shutdown, restart, and character loading and the empty-stage state. Test offline after setup. Test Windows CPU and Vulkan, Linux CPU and Vulkan, macOS MLX and portable backends. Do not claim untested configurations work.

Original detailed GLB redistribution rights and third-party notices must be verified before publication. No user configuration, model weights, legacy source or generated environments belong in Git.

Desktop build CI creates DMG, NSIS and AppImage packages and checks packaged-window startup, backend HTTP readiness, and listener shutdown. It skips model-weight downloads and actual audio hardware testing; interactive validation is still needed.
