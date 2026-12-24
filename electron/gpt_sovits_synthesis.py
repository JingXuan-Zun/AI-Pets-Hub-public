"""Group complete sentences for stable GPT-SoVITS inference, preserving paragraphs."""
import io
import re
import select
import socket
import time
import wave


def split_synthesis_text(text, target_chars=120):
    """A soft size target: never split commas or truncate an oversized sentence."""
    chunks = []
    for paragraph in text.splitlines():
        paragraph = paragraph.strip()
        if not paragraph:
            continue
        # Keep terminal punctuation and closing quotes with the preceding sentence.
        sentences = re.findall(r'.+?(?:[。！？!?]+[”’"\u300d\u300f]*|$)', paragraph)
        chunk = ""
        for sentence in sentences:
            if chunk and len(chunk) + len(sentence) > target_chars:
                chunks.append(chunk.strip())
                chunk = ""
            chunk += sentence
        if chunk.strip():
            chunks.append(chunk.strip())
    return merge_short_chunks(chunks)


# GPT-SoVITS often swallows a very short line spoken on its own ("一认一个准。" came back as a
# blip three times and the line was dropped). A short paragraph rides along with its neighbour.
MIN_CHUNK_CHARS = 8


def _spoken_length(text):
    return len(re.findall(r"[\w一-鿿]", text))


def merge_short_chunks(chunks):
    merged = []
    for chunk in chunks:
        if merged and (_spoken_length(chunk) < MIN_CHUNK_CHARS or _spoken_length(merged[-1]) < MIN_CHUNK_CHARS):
            previous = merged[-1]
            joiner = "" if re.search(r"[。！？!?，,；;：:…~～”’\"」』）)]$", previous) else "，"
            merged[-1] = previous + joiner + chunk
        else:
            merged.append(chunk)
    return merged


def judge_audio(sample_count, sample_rate, text):
    """Classify output length against the text: 'ok', 'empty', 'short' or 'long'."""
    if sample_count <= 0 or sample_rate <= 0:
        return "empty"
    duration = sample_count / sample_rate
    cjk = len(re.findall(r"[一-鿿]", text))
    latin = len(re.findall(r"[A-Za-z0-9]", text))
    # Measured 12-22 over 78 lines: complete lines take 0.19 s or more per character, a swallowed
    # one ("我在听呢。" came back as a grunt) 0.085.
    expected_min = 0.14 * cjk + 0.03 * latin
    expected_max = 0.6 * cjk + 0.25 * latin + 2.0
    # A grunt of 0.34 s is what a swallowed "我在。" or "别怕。" comes back as; said, they take 0.9 s.
    if duration < max(0.6 if cjk >= 2 else 0.25, expected_min):
        return "short"
    if duration > expected_max:
        return "long"
    return "ok"


def client_left(connection):
    """The one who asked has hung up (an interrupted reply): its sentence is not wanted any more."""
    if connection is None:
        return False
    try:
        readable, _, _ = select.select([connection], [], [], 0)
        return bool(readable) and connection.recv(1, socket.MSG_PEEK) == b""
    except (OSError, ValueError):
        return True


def stays_wanted(unwanted, still_running, wait_seconds=0.5):
    """True when the running sentence's client keeps listening (its hang-up may come a moment late)."""
    deadline = time.monotonic() + wait_seconds
    while not unwanted():
        if not still_running() or time.monotonic() > deadline:
            return True
        time.sleep(0.02)
    return False


def retry_text(text, attempt):
    """A swallowed short line stays swallowed whatever the seed ("我在听呢。" 0 of 12, 12-22); a drawn-out
    ending brings it back. Longer lines are only tried with another seed."""
    if attempt == 0 or _spoken_length(text) > MIN_CHUNK_CHARS:
        return text
    return re.sub(r"[。！？!?…~～\s]*$", "", text) + ("～。" if attempt == 1 else "～～！")


def encode_wav(sample_rate, audio):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(sample_rate)
        handle.writeframes(audio.astype("int16").tobytes())
    return buffer.getvalue()
