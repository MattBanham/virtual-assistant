import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from server import runtime

class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        runtime.invalidate_models()
        self.addCleanup(runtime.invalidate_models)
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.models=self.root/"app/models"
        self.models.mkdir(parents=True)
        self.patches=[
            patch.object(runtime,"HOME",self.root/"home"),
            patch.object(runtime,"DATA",self.root/"app"),
            patch.object(runtime,"MODEL_DIR",self.models),
            patch.object(runtime,"cache_root",return_value=self.root/"hf"),
            patch.object(runtime,"APPLE_MLX",False),
            patch.object(runtime,"extra_dirs",return_value=[]),
        ]
        for p in self.patches:p.start();self.addCleanup(p.stop)
    def gguf(self,name,magic=b"GGUF"):
        p=self.models/name
        p.parent.mkdir(parents=True,exist_ok=True)
        with p.open("wb") as f:
            f.write(magic);f.truncate(101*1024**2)
        runtime.invalidate_models()
        return p
    def test_generic_gguf_and_exclusions(self):
        self.gguf("generic-4b.gguf")
        self.gguf("mmproj.gguf")
        self.gguf("invalid.gguf",b"NOPE")
        self.assertEqual([m["id"] for m in runtime.discover_models()],["generic-4b"])
    def test_complete_shards(self):
        self.gguf("model-00001-of-00002.gguf")
        self.assertEqual(runtime.discover_models(),[])
        self.gguf("model-00002-of-00002.gguf")
        models=runtime.discover_models()
        self.assertEqual(len(models),1)
        self.assertGreater(models[0]["gib"],.15)
    def test_catalog_match(self):
        m=runtime.CATALOG[0]
        self.gguf(m["file"])
        self.assertEqual(runtime.discover_models()[0]["recommended"],m["key"])
    def test_duplicate_names(self):
        self.gguf("a/duplicate.gguf");self.gguf("b/duplicate.gguf")
        self.assertEqual(len({m["id"] for m in runtime.discover_models()}),2)

if __name__=="__main__":unittest.main()
