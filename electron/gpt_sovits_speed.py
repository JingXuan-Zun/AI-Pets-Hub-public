"""Three waits taken out of every sentence, none of which touches the sound (measured 2026-12-23:
the same text and seed give the same waveform, about 2.3 s -> under 1 s per sentence)."""
MAX_KEPT_VOICES = 32


def run_settings():
    """The library lets CUDA try out every convolution algorithm for each new input length. Every
    sentence has another length, so each one paid 0.7-1.4 s for trials it never used again. Its
    acceleration module turns this on when it is first imported, hence before each run."""
    import torch
    torch.backends.cudnn.benchmark = False


def remember_voice_prints(compute):
    """The voice print of each reference clip was computed again for every sentence (5 clips: 0.15 s)."""
    kept = []  # (clip, voice print); the clip itself is kept, so its identity cannot be reused

    def cached(clip):
        for known, voice_print in kept:
            if known is clip:
                return voice_print
        voice_print = compute(clip)
        kept.append((clip, voice_print))
        del kept[:-MAX_KEPT_VOICES]
        return voice_print

    return cached


def quicken(tts, lock):
    """Returns the memory clean-up the library ran before handing over each sentence (0.18 s). The
    caller runs it once a sentence is delivered; it does nothing while another one is being made."""
    if getattr(tts, "sv_model", None) is not None:
        tts.sv_model.compute_embedding3 = remember_voice_prints(tts.sv_model.compute_embedding3)
    clean_up = tts.empty_cache
    tts.empty_cache = lambda: None

    def tidy():
        if lock.acquire(blocking=False):
            try:
                clean_up()
            finally:
                lock.release()

    return tidy
