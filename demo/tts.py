# Renders narration lines to WAV files with Kokoro. Usage: tts.py script.json outdir [voice] [speed]
# script.json is a list of {"id": "...", "text": "..."}; writes outdir/<id>.wav and prints durations.
import json
import sys
from pathlib import Path

import soundfile as sf
from kokoro_onnx import EspeakConfig, Kokoro

here = Path(__file__).parent
script = json.loads(Path(sys.argv[1]).read_text())
out = Path(sys.argv[2])
voice = sys.argv[3] if len(sys.argv) > 3 else "af_heart"
speed = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
out.mkdir(parents=True, exist_ok=True)

# The bundled espeak-ng points at a build-machine path, so use the system one.
espeak = EspeakConfig(lib_path="/usr/lib/libespeak-ng.so", data_path="/usr/share/espeak-ng-data")
kokoro = Kokoro(str(here / "kokoro-v1.0.onnx"), str(here / "voices-v1.0.bin"), espeak_config=espeak)
durations = {}
for line in script:
    samples, rate = kokoro.create(line["text"], voice=voice, speed=speed, lang="en-us")
    sf.write(out / f"{line['id']}.wav", samples, rate)
    durations[line["id"]] = round(len(samples) / rate, 3)
    print(line["id"], durations[line["id"]], flush=True)
(out / "durations.json").write_text(json.dumps(durations, indent=1))
