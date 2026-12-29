"""Optional offline reader for signed V2.4 WebSocket lab recaps only.

Run with the path to a local faster-whisper model. Each input line contains
one base64-encoded 16 kHz mono PCM16 assistant clip, with no text hints.
"""

import base64
import json
import sys

import numpy as np
from faster_whisper import WhisperModel


def main():
    model = WhisperModel(sys.argv[1], device="cpu", compute_type="int8",
                         cpu_threads=4, local_files_only=True)
    for line in sys.stdin:
        pcm = base64.b64decode(line.strip(), validate=True)
        if not 32000 <= len(pcm) <= 640000 or len(pcm) % 2:
            raise ValueError("invalid recap clip")
        audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
        segments, _ = model.transcribe(audio, language="en", beam_size=4,
                                       condition_on_previous_text=False)
        print(json.dumps(" ".join(s.text for s in segments).strip()), flush=True)


if __name__ == "__main__":
    main()
