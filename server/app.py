"""Local-only assistant: GGUF/MLX LLM, MLX Whisper and Kokoro."""
import asyncio
import base64
import io
import json
import os
import re
import signal
import subprocess
import sys
import time
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from .phonemes import mlx_timings

import httpx
import numpy as np
import soundfile as sf
import regex as unicode_regex
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

from .runtime import ROOT, DATA, PORT, LLM_PORT, APPLE_MLX, ENGINE_LABEL, CATALOG, snapshot, discover_models, llama_binary, add_directory, download_model, invalidate_models
from . import portable_speech
LLM_URL = f"http://127.0.0.1:{LLM_PORT}"
ORIGINS = {f"http://127.0.0.1:{PORT}", f"http://localhost:{PORT}"}
SPEECH = ThreadPoolExecutor(max_workers=1, thread_name_prefix="mlx-speech")
KOKORO_REPO = "mlx-community/Kokoro-82M-bf16"
WHISPER_REPO = "mlx-community/whisper-large-v3-turbo"
kokoro = None
speech_status = {"tts": "cold", "stt": "cold"}
speech_errors = {}
llm_process = None
active_model = None
llm_lock = asyncio.Lock()
warming = None

def voices():
    if not APPLE_MLX:
        return portable_speech.PRESETS
    path = snapshot(KOKORO_REPO)
    ids = sorted({p.stem for p in (path / "voices").glob("*.safetensors") if p.is_file()}) if path else []
    if not ids:
        ids = portable_speech.PRESETS
    return ids

def load_kokoro():
    global kokoro
    if kokoro is None:
        from mlx_audio.tts.utils import load_model
        from huggingface_hub import snapshot_download
        path = snapshot(KOKORO_REPO)
        if not path or not (path / "kokoro-v1_0.safetensors").is_file() or not (path / "voices/af_heart.safetensors").is_file():
            path = Path(snapshot_download(KOKORO_REPO, allow_patterns=["config.json", "*.safetensors", "voices/*.safetensors"]))
        kokoro = load_model(path, model_type="kokoro")
    return kokoro

# Keep emoji in the transcript, never send emoji clusters to speech synthesis.
EMOJI = unicode_regex.compile(r"\p{Regional_Indicator}{1,2}|[0-9#*]\ufe0f?\u20e3|\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier}|[\U000e0020-\U000e007f])*(?:\u200d\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier}|[\U000e0020-\U000e007f])*)*|[\ufe0e\ufe0f\u200d]|\p{Emoji_Modifier}")
def speech_text(text):
    return unicode_regex.sub(r"\s+", " ", EMOJI.sub(" ", text)).strip()

def new_vad():
    from .vad import SileroVAD
    return SileroVAD()

utterance_vad = None
vad_lock = threading.Lock()
def validate_utterance(audio):
    with vad_lock:
        return _validate_utterance(audio)

def _validate_utterance(audio):
    global utterance_vad
    from .vad import speech_bounds
    if len(audio) < 4000 or not np.isfinite(audio).all() or np.max(np.abs(audio)) < .003:
        return None
    if utterance_vad is None:
        utterance_vad = new_vad()
    bounds = speech_bounds(utterance_vad, audio)
    if bounds is None:
        return None
    return audio[bounds[0]:bounds[1]]

def vad_packet(model, carry, pcm):
    samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
    samples = np.concatenate((carry, samples))
    scores = []
    while len(samples) >= 512:
        scores.append(model.score(samples[:512]))
        samples = samples[512:]
    return samples, max(scores) if scores else None

def generate_tts(text, voice, speed):
    if not APPLE_MLX:
        return portable_speech.generate(speech_text(text), voice, speed)
    model = load_kokoro()
    return generate_timed_mlx(model, speech_text(text), voice, speed)

def generate_timed_mlx(model, text, voice, speed):
    # The pinned MLX Kokoro pipeline exposes duration predictions; its high-level
    # generate wrapper discards them. Keep the same pipeline/audio computation.
    pipeline = model._get_pipeline(voice[0])
    rate = int(model.sample_rate)
    for result in pipeline(text, voice=voice, speed=speed):
        if result.audio is None:
            continue
        audio = result.audio
        count = int(audio.shape[-1])
        if not count:
            continue
        durations = result.pred_dur.tolist() if result.pred_dur is not None else None
        timings = mlx_timings(result.phonemes, durations, model.vocab, count, rate)
        yield SimpleNamespace(audio=audio.reshape(-1), sample_rate=rate, phonemes=timings)

def next_audio(generator):
    try:
        result = next(generator)
    except StopIteration:
        return None
    data = np.asarray(result.audio, dtype=np.float32).reshape(-1)
    rate = int(result.sample_rate)
    buf = io.BytesIO()
    sf.write(buf, data, rate, format="WAV", subtype="PCM_16")
    return {"type": "chunk", "audio_base64": base64.b64encode(buf.getvalue()).decode(), "sample_rate": rate, "duration_seconds": len(data)/rate, "phonemes": getattr(result,"phonemes",[])}

def transcribe(audio):
    if not APPLE_MLX:
        return portable_speech.transcribe(audio)
    import mlx_whisper
    result = mlx_whisper.transcribe(audio, path_or_hf_repo=str(snapshot(WHISPER_REPO) or WHISPER_REPO), language="en", condition_on_previous_text=False, temperature=0.0, verbose=False)
    return result["text"].strip()

async def speech_call(fn, *args):
    return await asyncio.get_running_loop().run_in_executor(SPEECH, fn, *args)

async def warm_speech():
    for kind in ("tts", "stt"):
        speech_status[kind] = "warming"
        try:
            if kind == "tts":
                def warm():
                    for _ in generate_tts("Hello.", "af_heart", 1.0):
                        pass
                await speech_call(warm)
            else:
                await speech_call(transcribe, np.zeros(16000, dtype=np.float32))
            speech_status[kind] = "ready"
            speech_errors.pop(kind, None)
        except Exception as e:
            speech_status[kind] = "error"
            speech_errors[kind] = str(e)
            print(f"{kind} warmup: {e}", flush=True)

async def stop_llm():
    global llm_process, active_model
    if llm_process is not None and llm_process.poll() is None:
        llm_process.terminate()
        try:
            await asyncio.to_thread(llm_process.wait, 8)
        except subprocess.TimeoutExpired:
            llm_process.kill()
            await asyncio.to_thread(llm_process.wait)
    llm_process = None
    active_model = None

async def ensure_llm(model_id):
    global llm_process, active_model
    if active_model == model_id and llm_process and llm_process.poll() is None:
        return
    model = next((m for m in await asyncio.to_thread(discover_models) if m["id"] == model_id), None)
    if not model:
        raise HTTPException(404, "Model not found locally")
    await stop_llm()
    # Refuse to reuse/kill an unrelated listener.
    async with httpx.AsyncClient(timeout=1, trust_env=False) as client:
        try:
            await client.get(LLM_URL + "/health")
        except httpx.ConnectError:
            pass
        except httpx.HTTPError:
            raise HTTPException(503, "LLM port is occupied or unresponsive")
        else:
            raise HTTPException(503, "LLM port already occupied")
    if model["engine"] == "MLX":
        args = [sys.executable, "-m", "mlx_lm.server", "--model", model["path"], "--host", "127.0.0.1", "--port", str(LLM_PORT)]
    else:
        binary = llama_binary()
        if not binary:
            raise HTTPException(503, "llama-server not found. Run setup.py or set VA_LLAMA_SERVER.")
        args = [binary, "-m", model["path"], "--host", "127.0.0.1", "--port", str(LLM_PORT), "-c", os.getenv("VA_CONTEXT_SIZE","4096"), "-np", "1", "-ngl", os.getenv("VA_GPU_LAYERS","99"), "--jinja"]
    with (DATA / "logs/llm-local.log").open("w") as log:
        llm_process = subprocess.Popen(args, stdout=log, stderr=subprocess.STDOUT, cwd=ROOT)
    try:
        async with httpx.AsyncClient(timeout=2, trust_env=False) as client:
            for _ in range(180):
                if llm_process.poll() is not None:
                    raise RuntimeError("Model process exited; see logs/llm-local.log")
                try:
                    check = await client.get(LLM_URL + "/v1/models")
                    if check.is_success:
                        active_model = model_id
                        return
                except httpx.HTTPError:
                    pass
                await asyncio.sleep(.5)
        raise RuntimeError("Model load timed out")
    except BaseException:
        await stop_llm()
        raise

@asynccontextmanager
async def lifespan(app):
    global warming
    DATA.joinpath("logs").mkdir(parents=True, exist_ok=True)
    warming = None if os.getenv("VA_SKIP_WARMUP")=="1" else asyncio.create_task(warm_speech())
    yield
    if warming is not None: warming.cancel()
    await stop_llm()
    SPEECH.shutdown(wait=False, cancel_futures=True)

app = FastAPI(lifespan=lifespan)

@app.middleware("http")
async def local_only(request, call_next):
    if request.headers.get("host", "").split(":")[0] not in ("127.0.0.1", "localhost"):
        from fastapi.responses import JSONResponse
        return JSONResponse({"detail": "Local host only"}, status_code=403)
    origin = request.headers.get("origin")
    if origin and origin not in ORIGINS or request.method in ("POST","PUT","DELETE","PATCH") and request.headers.get("sec-fetch-site") == "cross-site":
        from fastapi.responses import JSONResponse
        return JSONResponse({"detail": "Cross-origin request denied"}, status_code=403)
    return await call_next(request)

class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    voice_id: str = "af_heart"
    speed: float = Field(default=1.0, ge=.7, le=1.5)

class ChatRequest(BaseModel):
    model: str
    messages: list[dict]
    reasoning: bool = False

class AppearanceSettings(BaseModel):
    show_neural_brain: bool = False

appearance_lock = threading.Lock()
def read_appearance():
    with appearance_lock:
        try:
            return AppearanceSettings.model_validate_json((DATA / "appearance.json").read_text())
        except (OSError, ValueError):
            return AppearanceSettings()

def write_appearance(settings):
    with appearance_lock:
        DATA.mkdir(parents=True, exist_ok=True)
        target = DATA / "appearance.json"
        tmp = target.with_suffix(".tmp")
        tmp.write_text(settings.model_dump_json())
        tmp.replace(target)
        return settings

@app.get("/v1/appearance")
async def appearance():
    return await asyncio.to_thread(read_appearance)

@app.post("/v1/appearance")
async def save_appearance(settings: AppearanceSettings):
    return await asyncio.to_thread(write_appearance, settings)

@app.get("/healthz")
async def health():
    return {"status": "ok", "speech": speech_status, "errors": speech_errors, "active_model": active_model, "speech_backend":ENGINE_LABEL}

@app.get("/v1/models")
async def list_models(refresh: bool = False):
    if refresh: await asyncio.to_thread(invalidate_models)
    return {"models": [{k: v for k, v in m.items() if k != "path"} for m in await asyncio.to_thread(discover_models)], "active": active_model}

@app.get("/v1/voices")
async def list_voices():
    return {"voices": voices()}

class DirectoryRequest(BaseModel):
    path: str = Field(min_length=1, max_length=2048)

class DownloadRequest(BaseModel):
    key: str

downloads = {}
download_task = None

@app.get("/v1/catalog")
async def catalog():
    installed = {m["recommended"] for m in await asyncio.to_thread(discover_models) if m.get("recommended")}
    return {"catalog": [{**x, "installed":x["key"] in installed, "download":downloads.get(x["key"])} for x in CATALOG]}

@app.post("/v1/model-directory")
async def model_directory(req: DirectoryRequest):
    try:
        await asyncio.to_thread(add_directory, req.path)
        return {"ok":True}
    except (OSError, ValueError) as e:
        raise HTTPException(400, str(e))

@app.post("/v1/download")
async def download(req: DownloadRequest):
    global download_task
    if req.key not in {x["key"] for x in CATALOG}:
        raise HTTPException(404,"Unknown model")
    if download_task and not download_task.done():
        raise HTTPException(409,"A model download is already running")
    downloads[req.key] = {"state":"downloading"}
    async def run():
        try:
            model = await asyncio.to_thread(download_model, req.key)
            downloads[req.key] = {"state":"ready","model":model}
        except Exception as e:
            downloads[req.key] = {"state":"error","message":str(e)}
    download_task = asyncio.create_task(run())
    return downloads[req.key]

@app.post("/v1/load")
async def load_model(req: ChatRequest):
    async with llm_lock:
        try:
            await ensure_llm(req.model)
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(503, str(e))
    return {"active": active_model}

@app.post("/v1/chat/completions")
async def chat(req: ChatRequest):
    async def stream():
        try:
            async with llm_lock:
                await ensure_llm(req.model)
                model = next(m for m in await asyncio.to_thread(discover_models) if m["id"] == req.model)
                payload = {"model": model["path"], "messages": req.messages, "stream": True, "temperature": .7, "max_tokens": 512}
                if model["engine"] == "llama.cpp":
                    payload["chat_template_kwargs"] = {"enable_thinking": req.reasoning}
                else:
                    payload["chat_template_kwargs"] = {"enable_thinking": req.reasoning}
                async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=5), trust_env=False) as client:
                    async with client.stream("POST", LLM_URL + "/v1/chat/completions", json=payload) as resp:
                        if not resp.is_success:
                            raise RuntimeError((await resp.aread()).decode()[:500])
                        async for line in resp.aiter_lines():
                            if line.startswith("data:"):
                                yield line + "\n\n"
        except Exception as e:
            yield "data: " + json.dumps({"error": str(e)}) + "\n\n"
    return StreamingResponse(stream(), media_type="text/event-stream")

@app.post("/v1/tts")
async def tts(req: TTSRequest):
    if not any(c.isalnum() for c in speech_text(req.text)):
        return StreamingResponse(iter(['{"type":"done"}\n']), media_type="application/x-ndjson")
    if req.voice_id not in voices():
        raise HTTPException(400, "Unknown preset voice")
    async def stream():
        start = time.perf_counter()
        generator = None
        try:
            generator = await speech_call(generate_tts, req.text, req.voice_id, req.speed)
            while True:
                chunk = await speech_call(next_audio, generator)
                if chunk is None:
                    break
                chunk["latency_ms"] = (time.perf_counter()-start)*1000
                speech_status["tts"] = "ready"
                yield json.dumps(chunk) + "\n"
            yield '{"type":"done"}\n'
        except Exception as e:
            yield json.dumps({"type": "error", "error": str(e)}) + "\n"
        finally:
            if generator is not None:
                await speech_call(generator.close)
    return StreamingResponse(stream(), media_type="application/x-ndjson")

@app.websocket("/v1/vad")
async def live_vad(ws: WebSocket):
    if ws.headers.get("host", "").split(":")[0] not in ("127.0.0.1", "localhost") or ws.headers.get("origin") not in ORIGINS:
        await ws.close(code=1008)
        return
    await ws.accept()
    try:
        model = await asyncio.to_thread(new_vad)
        carry = np.zeros(0, dtype=np.float32)
        await ws.send_json({"ready": True})
        while True:
            pcm = await ws.receive_bytes()
            if not pcm or len(pcm) > 16384 or len(pcm) % 2:
                await ws.close(code=1003)
                return
            carry, score = await asyncio.to_thread(vad_packet, model, carry, pcm)
            await ws.send_json({"probability": score})
    except WebSocketDisconnect:
        pass
    except Exception as e:
        try:
            await ws.send_json({"error": str(e)})
            await ws.close(code=1011)
        except Exception:
            pass

@app.post("/v1/stt")
async def stt(request: Request):
    data = await request.body()
    if not 44 < len(data) <= 4_000_000:
        raise HTTPException(400, "Invalid or oversized audio")
    try:
        audio, rate = sf.read(io.BytesIO(data), dtype="float32")
        if rate != 16000 or audio.ndim != 1:
            raise ValueError("Expected mono 16 kHz WAV")
        start = time.perf_counter()
        validated = await asyncio.to_thread(validate_utterance, audio)
        if validated is None:
            return {"text": "", "latency_ms": (time.perf_counter()-start)*1000, "speech_detected": False}
        text = await speech_call(transcribe, validated)
        speech_status["stt"] = "ready"
        return {"text": text, "latency_ms": (time.perf_counter()-start)*1000, "speech_detected": True}
    except Exception as e:
        raise HTTPException(500, str(e))

@app.get("/")
async def index():
    return FileResponse(ROOT / "index.html")

@app.get("/{asset:path}")
async def static(asset: str):
    # Explicit allowlist: no source, logs, model cache or configuration exposure.
    if asset not in {"main.js", "speech-motion.js", "desktop-view.js", "conversation.js", "style.css", "AI_Assistant.glb", "Tongue.glb", "Teeth.glb", "MouthInterior.glb", "vendor/three.min.js"}:
        raise HTTPException(404)
    target = ROOT / asset
    if asset in {"AI_Assistant.glb","Tongue.glb","Teeth.glb","MouthInterior.glb"} and not target.is_file(): target = DATA / asset
    if not target.is_file():
        raise HTTPException(404)
    return FileResponse(target)
