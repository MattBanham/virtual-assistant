"""Predicted phoneme timing from Kokoro, aligned to each synthesized audio chunk."""
import math

def mlx_timings(phonemes, durations, vocab, sample_count, sample_rate):
    if durations is None or not sample_count or not sample_rate:
        return []
    symbols=[c for c in phonemes if c in vocab]
    frames=[int(x) for x in durations]
    if len(frames)!=len(symbols)+2 or min(frames)<0 or not sum(frames):
        return []
    seconds_per_frame=sample_count/sample_rate/sum(frames)
    cursor=frames[0]
    result=[]
    for symbol,length in zip(symbols,frames[1:-1]):
        start=cursor*seconds_per_frame
        cursor+=length
        end=cursor*seconds_per_frame
        if end>start:
            result.append({"phoneme":symbol,"start":round(start,6),"end":round(end,6)})
    return result

def portable_timings(timings,duration):
    result=[]
    for t in timings or []:
        start=float(t.start)
        end=float(t.end)
        if not math.isfinite(start) or not math.isfinite(end):
            continue
        start=max(0,min(start,duration))
        end=max(start,min(end,duration))
        if end>start:
            result.append({"phoneme":str(t.phoneme),"start":round(start,6),"end":round(end,6)})
    return result
