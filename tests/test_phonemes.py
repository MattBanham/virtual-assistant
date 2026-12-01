import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from server.phonemes import mlx_timings, portable_timings

class PhonemeTests(unittest.TestCase):
    def test_mlx_frame_timing_includes_padding(self):
        p=mlx_timings("θ?ə",[4,2,3,1],{"θ":1,"ə":2},6000,24000)
        self.assertEqual(p,[{"phoneme":"θ","start":.1,"end":.15},{"phoneme":"ə","start":.15,"end":.225}])
    def test_invalid_timing_not_invented(self):
        self.assertEqual(mlx_timings("th",[2,3],{"t":1,"h":2},6000,24000),[])
        self.assertEqual(mlx_timings("th",None,{},6000,24000),[])
    def test_portable_clamps_to_audio(self):
        self.assertEqual(portable_timings([SimpleNamespace(phoneme="l",start=-.1,end=.3),SimpleNamespace(phoneme="θ",start=.3,end=.8)],.5),[{"phoneme":"l","start":0,"end":.3},{"phoneme":"θ","start":.3,"end":.5}])
