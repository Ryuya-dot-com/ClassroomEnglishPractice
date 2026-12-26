"""Dialogue cards and classroom role plays. Checking the catalogue needs only stdlib."""
import csv
import hashlib
import json
from multiprocessing import get_context
import os
from pathlib import Path
import shutil
import subprocess

VOICES = {"": ("af_heart", "am_michael"), "UK": ("bf_emma", "bm_george")}
RATE = 0.95
COLUMNS = "id role situation prompt translation replyJa reply variant alternative".split()


def spoken(text):
    for label, sound in {"ALT": "A L T", "USB": "U S B", "DVD": "D V D",
                         "VCR": "V C R", "CD": "C D", "P.E.": "P E"}.items():
        text = text.replace(label, sound)
    return text.replace("“", "").replace("”", "")


def recordings(obj, key, fields):
    for field, speaker, code in fields:
        for suffix, pair in VOICES.items():
            voice = pair[speaker]
            text = spoken(obj[field])
            digest = hashlib.sha256(f"kokoro-v1.0\n{voice}\n{RATE}\n{text}".encode()).hexdigest()[:12]
            path = f"audio/dialogues/{key}-{code}-{digest}.mp3"
            obj[code + "Audio" + suffix] = path
            yield path, voice, obj[field]


def card_audio(card):
    return recordings(card, card["id"], [("prompt", 1, "prompt"), ("reply", 0, "reply"), ("alternative", 0, "alt")])


def attach_dialogues(data, root):
    """Keep the original card identities, texts and audio available in both single-card modes."""
    sections = {s["id"]: s for s in data["sections"]}
    cards = {c["id"]: c for s in sections.values() for c in s["sentences"]}
    seen = set()
    jobs = []
    with (root / "Dialogues.csv").open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if reader.fieldnames != COLUMNS:
            raise ValueError("Unexpected dialogue columns")
        for row in reader:
            key = row["id"]
            if key not in cards or key in seen or None in row or not all(v and v.strip() for v in row.values()):
                raise ValueError(f"Invalid or duplicate dialogue: {key}")
            seen.add(key)
            jobs.extend(card_audio(row))
            cards[key].update(row)
    if seen != cards.keys():
        raise ValueError(f"Missing dialogues: {cards.keys() - seen}")
    scenes = json.loads((root / "Conversations.json").read_text(encoding="utf-8"))
    if scenes.keys() != sections.keys():
        raise ValueError("Provide one conversation for every category")
    for key, scene in scenes.items():
        ids = [turn["id"] for turn in scene["turns"]]
        if len(ids) < 3 or len(set(ids)) != len(ids) or set(ids) - seen:
            raise ValueError(f"Invalid turn sequence in {key}")
        for turn in scene["turns"]:
            if set(turn) == {"id"}:
                continue
            if set(turn) != {"id", "prompt", "translation"} or not all(turn.values()):
                raise ValueError(f"Invalid linking prompt in {key}")
            jobs.extend(recordings(turn, "D" + key + "-" + turn["id"], [("prompt", 1, "prompt")]))
        if not all(scene.get(k) for k in ("title", "closing", "translation")):
            raise ValueError(f"Missing conversation title or ending in {key}")
        jobs.extend(recordings(scene, "D" + key, [("closing", 1, "end")]))
        for suffix in VOICES:
            scene["audio" + suffix] = scene.pop("endAudio" + suffix)
        sections[key]["scene"] = scene
    return [(root / name, voice, text) for name, voice, text in jobs]


def synthesize(jobs, workers):
    if not jobs:
        return
    if not shutil.which("ffmpeg"):
        raise SystemExit("Generating audio requires ffmpeg.")
    jobs[0][0].parent.mkdir(exist_ok=True, parents=True)
    with get_context("spawn").Pool(min(max(1, workers), len(jobs))) as pool:
        for n, _ in enumerate(pool.imap_unordered(generate, jobs, 4), 1):
            if n % 100 == 0:
                print(f"Generated {n}/{len(jobs)}", flush=True)


def load_synth():
    global synth
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    ort.disable_telemetry_events()
    base = Path(os.getenv("KOKORO_DIR", Path.home() / ".local/share/kokoro-onnx"))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    session = ort.InferenceSession(str(base / "kokoro-v1.0.onnx"), options,
                                   providers=["CPUExecutionProvider"])
    synth = Kokoro.from_session(session, str(base / "voices-v1.0.bin"))


synth = None


def generate(job):
    if synth is None:
        load_synth()
    path, voice, text = job
    language = "en-us" if voice.startswith("a") else "en-gb"
    samples, rate = synth.create(spoken(text), voice=voice, lang=language, speed=RATE)
    if not len(samples) or not (0.01 < abs(samples).max() < 10):
        raise ValueError(f"Invalid audio: {path.name}")
    samples *= 0.84 / abs(samples).max()
    temporary = path.with_suffix(".part")
    try:
        subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-f", "f32le",
                        "-ar", str(rate), "-ac", "1", "-i", "pipe:0", "-codec:a", "libmp3lame",
                        "-b:a", "64k", "-f", "mp3", str(temporary)],
                       input=samples.astype("<f4").tobytes(), check=True, timeout=60)
        if temporary.stat().st_size <= 1024:
            raise ValueError(f"Empty recording: {path.name}")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
