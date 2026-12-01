"""Platform configuration and local model catalog. No model weights ship with this project."""
from __future__ import annotations
import hashlib
import importlib.util
import json
import os
import platform
import re
import shutil
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOME = Path.home()
SYSTEM = platform.system()
APPLE_MLX = SYSTEM == "Darwin" and platform.machine().lower() in ("arm64", "aarch64") and os.getenv("VA_SPEECH_BACKEND", "mlx") != "portable"
def data_root():
    if os.getenv("VA_DATA_DIR"):
        return Path(os.environ["VA_DATA_DIR"]).expanduser()
    if SYSTEM == "Windows":
        return Path(os.getenv("LOCALAPPDATA", str(HOME / "AppData/Local"))) / "VirtualAssistant"
    if SYSTEM == "Darwin":
        return HOME / "Library/Application Support/VirtualAssistant"
    return Path(os.getenv("XDG_DATA_HOME", str(HOME / ".local/share"))) / "virtual-assistant"

DATA = data_root()
MODEL_DIR = DATA / "models"
PORT = int(os.getenv("VA_PORT", "5173"))
LLM_PORT = int(os.getenv("VA_LLM_PORT", "8091"))
ENGINE_LABEL = "MLX" if APPLE_MLX else "ONNX / CTranslate2"

# Exact model files tested on Apple Silicon. Weights are downloaded separately.
CATALOG = [
    {"key":"qwen3-4b","name":"Qwen3 4B Instruct","repo":"lmstudio-community/Qwen3-4B-Instruct-2507-GGUF","file":"Qwen3-4B-Instruct-2507-Q4_K_M.gguf","gib":2.33,"description":"Lightweight, quick everyday conversation","default":True},
    {"key":"distilled-4b","name":"Qwen3.5 4B · Empero Distilled Heretic","repo":"mradermacher/Qwen3.5-4B-EmperoAI-Qwen3.8-Distill-Heretic-Abliterated-i1-GGUF","file":"Qwen3.5-4B-EmperoAI-Qwen3.8-Distill-Heretic-Abliterated.i1-Q6_K.gguf","gib":3.23,"description":"Community distillation and reduced refusals; 19.79 tokens/s in one Mac test"},
    {"key":"huihui-4b","name":"Huihui Qwen3.5 4B · Abliterated","repo":"mradermacher/Huihui-Qwen3.5-4B-abliterated-GGUF","file":"Huihui-Qwen3.5-4B-abliterated.Q8_0.gguf","gib":4.17,"description":"Higher precision, modified refusals; 16.87 tokens/s in one Mac test"},
    {"key":"huihui-9b","name":"Huihui Qwen3.5 9B · Abliterated","repo":"mradermacher/Huihui-Qwen3.5-9B-abliterated-GGUF","file":"Huihui-Qwen3.5-9B-abliterated.Q8_0.gguf","gib":8.87,"description":"Larger option; 9.81 tokens/s in one Mac test"},
]
def cache_root():
    from huggingface_hub.constants import HF_HUB_CACHE
    return Path(HF_HUB_CACHE).expanduser()

def snapshot(repo):
    folder = cache_root() / ("models--" + repo.replace("/", "--")) / "snapshots"
    try:
        matches = sorted(folder.glob("*"), key=lambda p:p.stat().st_mtime, reverse=True)
        return next((p for p in matches if (p / "config.json").is_file()), None)
    except OSError:
        return None

def extra_dirs():
    paths = [Path(x).expanduser() for x in os.getenv("VA_MODEL_DIRS","").split(os.pathsep) if x]
    config = DATA / "model-directories.json"
    try:
        paths += [Path(x).expanduser() for x in json.loads(config.read_text()) if isinstance(x,str)]
    except (OSError, ValueError, TypeError):
        pass
    return paths

def add_directory(path):
    p = Path(path).expanduser().resolve(strict=True)
    if not p.is_dir() or p == Path(p.anchor):
        raise ValueError("Choose a model directory, not a filesystem root.")
    config = DATA / "model-directories.json"
    DATA.mkdir(parents=True, exist_ok=True)
    paths = list(dict.fromkeys([str(x) for x in extra_dirs()] + [str(p)]))
    tmp = config.with_suffix(".tmp")
    tmp.write_text(json.dumps(paths, indent=2))
    tmp.replace(config)
    invalidate_models()
    return str(p)

def valid_gguf(p):
    try:
        if p.stat().st_size < 100 * 1024**2:
            return False
        with p.open("rb") as f:
            return f.read(4) == b"GGUF"
    except OSError:
        return False

_scan_lock = threading.RLock()
_scan_cache = None
_scan_time = 0.0

def invalidate_models():
    global _scan_cache
    with _scan_lock:
        _scan_cache = None

def discover_models():
    global _scan_cache, _scan_time
    with _scan_lock:
        now = time.monotonic()
        if _scan_cache is None or now - _scan_time > 8:
            _scan_cache = _discover_models()
            _scan_time = now
        return [dict(m) for m in _scan_cache]

def _discover_models():
    models = {}
    seen = set()
    roots = [MODEL_DIR, HOME / "models", HOME / ".lmstudio/models", *extra_dirs(), *cache_root().glob("models--*/snapshots/*")]
    # Hugging Face uses filename symlinks into blobs; retain the human-readable path.
    for root in dict.fromkeys(roots):
        try:
            for p in sorted(root.rglob("*.gguf")):
                low = p.name.lower()
                if any(x in low for x in ("mmproj","lora","adapter","projector","embedding","rerank","whisper","kokoro")) or not valid_gguf(p):
                    continue
                split = re.search(r"-(\d{5})-of-(\d{5})\.gguf$", p.name)
                group = [p]
                if split:
                    if split.group(1) != "00001":
                        continue
                    count = int(split.group(2))
                    if count > 128: continue
                    group = [p.with_name(p.name[:split.start()] + f"-{i:05d}-of-{count:05d}.gguf") for i in range(1,count+1)]
                    if not all(valid_gguf(x) for x in group): continue
                resolved = str(p.resolve())
                if resolved in seen: continue
                seen.add(resolved)
                key = p.stem
                if key in models:
                    key += "-" + hashlib.sha256(str(p).encode()).hexdigest()[:8]
                rec = next((x for x in CATALOG if x["file"] == p.name),None)
                models[key] = dict(id=key,label=rec["name"] if rec else p.stem, path=str(p), engine="llama.cpp", gib=round(sum(x.stat().st_size for x in group)/2**30,2),recommended=rec["key"] if rec else None)
        except (OSError, RuntimeError):
            continue
    if APPLE_MLX:
        roots = [MODEL_DIR, *extra_dirs()]
        snapshots = []
        for folder in cache_root().glob("models--*"):
            snapshots += [(folder.name.removeprefix("models--").replace("--","/"),p) for p in (folder/"snapshots").glob("*")]
        for root in roots:
            snapshots += [(p.parent.name,p.parent) for p in root.rglob("config.json")]
        for name,p in snapshots:
            try:
                cfg=json.loads((p/"config.json").read_text())
                model_type=cfg.get("model_type")
                if not isinstance(model_type,str) or not re.fullmatch(r"[a-zA-Z0-9_\-]+",model_type): continue
                if any(x in name.lower() for x in ("tts","whisper","kokoro","embedding","rerank","vision","diffusion","chatterbox","voxcpm","sentence-transformers")): continue
                architectures=cfg.get("architectures",[])
                if architectures and not any("ForCausalLM" in x or "ForConditionalGeneration" in x or "LMHeadModel" in x for x in architectures if isinstance(x,str)): continue
                # Only advertise a model family that has a text-generation implementation in MLX-LM.
                spec=importlib.util.find_spec("mlx_lm")
                if not spec or not spec.origin: continue
                module=model_type.replace("-","_")
                if not (Path(spec.origin).parent/"models"/(module+".py")).is_file(): continue
                if not any((p/x).is_file() for x in ("tokenizer.json","tokenizer.model","vocab.json")): continue
                weights=list(p.glob("*.safetensors"))
                if not weights or not all(x.is_file() for x in weights): continue
                idx=p/"model.safetensors.index.json"
                if idx.is_file() and not all((p/f).is_file() for f in set(json.loads(idx.read_text())["weight_map"].values())): continue
                key=name
                if key not in models:
                    models[key]=dict(id=key,label=name,path=str(p),engine="MLX",gib=round(sum(x.stat().st_size for x in weights)/2**30,2),recommended=None)
            except (OSError,ValueError,KeyError,TypeError):
                continue
    return sorted(models.values(),key=lambda m:(m["gib"],m["id"]))

def llama_binary():
    explicit = os.getenv("VA_LLAMA_SERVER")
    if explicit:
        return str(Path(explicit).expanduser())
    name = "llama-server.exe" if SYSTEM == "Windows" else "llama-server"
    try:
        selected=Path((DATA/"runtime"/"selected.txt").read_text().strip())
        if selected.is_file(): return str(selected)
    except OSError:
        pass
    for p in [*sorted((DATA/"runtime").rglob(name)), Path("/opt/homebrew/bin/llama-server") if SYSTEM=="Darwin" else None, Path("/usr/local/bin/llama-server") if SYSTEM!="Windows" else None]:
        if p and p.is_file(): return str(p)
    return shutil.which(name)

def download_model(key):
    from huggingface_hub import hf_hub_download
    item=next((x for x in CATALOG if x["key"]==key),None)
    if not item: raise ValueError("Unknown recommended model")
    found=next((m for m in discover_models() if m.get("recommended")==key),None)
    if found: return found["id"]
    dest=MODEL_DIR/key
    dest.mkdir(parents=True,exist_ok=True)
    if shutil.disk_usage(dest).free < (item["gib"]+.5)*2**30:
        raise RuntimeError("Not enough free disk space for this model.")
    path=Path(hf_hub_download(repo_id=item["repo"],filename=item["file"],local_dir=dest))
    if not valid_gguf(path): raise RuntimeError("Downloaded file is not a valid GGUF.")
    invalidate_models()
    return next(m["id"] for m in discover_models() if Path(m["path"])==path)
