"""Silero's packaged ONNX model, using NumPy throughout (no torch bridge)."""
from importlib.metadata import distribution
import numpy as np

FRAME=512
RATE=16000
CONTEXT=64

class SileroVAD:
    def __init__(self):
        import onnxruntime as ort
        path=distribution("silero-vad").locate_file("silero_vad/data/silero_vad.onnx")
        opts=ort.SessionOptions()
        opts.inter_op_num_threads=1
        opts.intra_op_num_threads=1
        self.session=ort.InferenceSession(str(path),sess_options=opts,providers=["CPUExecutionProvider"])
        self.reset()
    def reset(self):
        self.state=np.zeros((2,1,128),dtype=np.float32)
        self.context=np.zeros((1,CONTEXT),dtype=np.float32)
    def score(self,frame):
        frame=np.asarray(frame,dtype=np.float32).reshape(1,FRAME)
        x=np.concatenate((self.context,frame),axis=1)
        out,self.state=self.session.run(None,{"input":x,"state":self.state,"sr":np.array(RATE,dtype=np.int64)})
        self.context=x[:,-CONTEXT:].copy()
        return float(out.item())

def speech_bounds(model,audio):
    """Return padded first/last speech bounds using the existing VAD thresholds."""
    model.reset()
    audio=np.asarray(audio,dtype=np.float32).reshape(-1)
    minimum=RATE*220/1000
    silence=RATE*180/1000
    pad=int(RATE*180/1000)
    start=None
    temp_end=None
    spans=[]
    for offset in range(0,len(audio),FRAME):
        frame=audio[offset:offset+FRAME]
        if len(frame)<FRAME:frame=np.pad(frame,(0,FRAME-len(frame)))
        score=model.score(frame)
        if score>=.58:
            temp_end=None
            if start is None:start=offset
        elif score<.43 and start is not None:
            if temp_end is None:temp_end=offset
            if offset-temp_end>=silence:
                if temp_end-start>minimum:spans.append((start,temp_end))
                start=temp_end=None
    if start is not None and len(audio)-start>minimum:
        spans.append((start,len(audio)))
    if not spans:return None
    return max(0,spans[0][0]-pad),min(len(audio),spans[-1][1]+pad)
