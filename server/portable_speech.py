"""Portable Kokoro/Whisper implementation. Apple Silicon keeps the existing MLX path."""
from pathlib import Path
from types import SimpleNamespace
import os
import urllib.request
from .runtime import DATA
from .phonemes import portable_timings

BASE="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/"
PRESETS=["af_heart","af_bella","af_nicole","af_sarah","af_sky","af_alloy","af_aoede","af_jessica","af_kore","af_nova","af_river","am_adam","am_echo","am_eric","am_fenrir","am_liam","am_michael","am_onyx","am_puck","am_santa","bf_alice","bf_emma","bf_isabella","bf_lily","bm_daniel","bm_fable","bm_george","bm_lewis"]
kokoro=None
whisper=None
def fetch_file(name):
    root=DATA/"speech"/"kokoro"
    root.mkdir(parents=True,exist_ok=True)
    p=root/name
    if not p.is_file():
        tmp=p.with_suffix(p.suffix+".part")
        try:
            with urllib.request.urlopen(BASE+name,timeout=60) as response, tmp.open("wb") as out:
                import shutil
                shutil.copyfileobj(response,out,1024*1024)
            tmp.replace(p)
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    return p
def load_kokoro():
    global kokoro
    if kokoro is None:
        from kokoro_onnx import Kokoro
        # CPU is a reliable baseline; GPU ONNX providers can be configured by advanced users.
        kokoro=Kokoro(str(fetch_file("kokoro-v1.0.onnx")),str(fetch_file("voices-v1.0.bin")))
    return kokoro
def generate(text,voice,speed):
    model=load_kokoro()
    samples,rate,timings=model.create_timed(text,voice=voice,speed=speed,lang="en-gb" if voice.startswith("b") else "en-us")
    yield SimpleNamespace(audio=samples,sample_rate=rate,phonemes=portable_timings(timings,len(samples)/rate))
def transcribe(audio):
    global whisper
    from faster_whisper import WhisperModel
    device=os.getenv("VA_WHISPER_DEVICE","cpu")
    if device not in ("cpu","cuda"): raise ValueError("VA_WHISPER_DEVICE must be cpu or cuda")
    if whisper is None:
        try:
            whisper=WhisperModel("turbo",device=device,compute_type="float16" if device=="cuda" else "int8")
        except Exception:
            if device!="cuda":raise
            whisper=WhisperModel("turbo",device="cpu",compute_type="int8")
    segments,_=whisper.transcribe(audio,language="en",beam_size=1,condition_on_previous_text=False)
    try:
        return " ".join(s.text.strip() for s in segments).strip()
    except Exception:
        if device!="cuda":raise
        whisper=WhisperModel("turbo",device="cpu",compute_type="int8")
        segments,_=whisper.transcribe(audio,language="en",beam_size=1,condition_on_previous_text=False)
        return " ".join(s.text.strip() for s in segments).strip()
