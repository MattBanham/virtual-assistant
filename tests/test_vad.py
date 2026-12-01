import importlib.util
import unittest
from importlib.metadata import PackageNotFoundError, distribution

def available():
    try:
        distribution("silero-vad")
        return all(importlib.util.find_spec(x) is not None for x in ("numpy","onnxruntime"))
    except PackageNotFoundError:
        return False

@unittest.skipUnless(available(),"speech dependencies not installed")
class VadTests(unittest.TestCase):
    def test_real_onnx_scores(self):
        import numpy as np
        from server.vad import SileroVAD,speech_bounds
        model=SileroVAD()
        frame=np.zeros(512,dtype=np.float32)
        score=model.score(frame)
        self.assertTrue(0<=score<=1)
        model.reset()
        self.assertAlmostEqual(score,model.score(frame),places=5)
        self.assertIsNone(speech_bounds(model,np.zeros(16000,dtype=np.float32)))
    def test_endpoint_padding(self):
        import numpy as np
        from server.vad import speech_bounds
        class Scores:
            def reset(self):self.scores=iter([.01]*5+[.9]*12+[.01]*10)
            def score(self,frame):return next(self.scores)
        result=speech_bounds(Scores(),np.zeros(27*512,dtype=np.float32))
        self.assertEqual(result,(0,17*512+2880))
