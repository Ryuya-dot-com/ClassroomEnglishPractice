"""Read every Sentences/*.csv and prepare the static site and sentence audio."""

import argparse
import csv
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from dialogues import attach_dialogues, synthesize

ROOT = Path(__file__).resolve().parents[1]
VOICE = "Samantha"
UK_VOICE = "Daniel"
RATE = 175


def spoken_text(english):
    """Read slash/bracket alternatives as separate, complete expressions."""
    results = []
    # A slash inside brackets belongs to the phrase, not to the top-level list.
    for alternative in re.split(r"/(?![^\[]*\])", english):
        variants = [alternative]
        while any(re.search(r"\[[^\[\]]+\]", text) for text in variants):
            expanded = []
            for text in variants:
                match = re.search(r"\[([^\[\]]+)\]", text)
                if match:
                    expanded.extend(text[:match.start()] + option + text[match.end():]
                                    for option in match.group(1).split("/"))
                else:
                    expanded.append(text)
            variants = expanded
        for text in variants:
            text = " ".join(text.replace("(", "").replace(")", "").split())
            if text and text not in results:
                results.append(text)
    return " ".join(text if text[-1] in ".!?" else text + "." for text in results)


def audio_path(item_id, voice, rate, speech):
    digest = hashlib.sha256(f"{voice}\n{rate}\n{speech}".encode()).hexdigest()[:12]
    return f"audio/{item_id}-{digest}.mp3"


def catalog(source=ROOT / "Sentences", voice=VOICE, rate=RATE):
    sections, seen = {}, set()
    files = sorted(source.glob("*.csv"))
    if not files:
        raise ValueError(f"No CSV files found in {source}")
    required = {"id", "section", "section_title", "japanese", "english"}
    for path in files:
        with path.open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.DictReader(stream)
            if not required.issubset(reader.fieldnames or []):
                raise ValueError(f"{path.name}: required columns: {sorted(required)}")
            for line, raw in enumerate(reader, 2):
                if not any(raw.values()):
                    continue
                if None in raw or any(raw.get(key) is None for key in required):
                    raise ValueError(f"{path.name}:{line}: invalid CSV column count")
                row = {key: (value or "").strip() for key, value in raw.items()}
                if any(not row[key] for key in required):
                    raise ValueError(f"{path.name}:{line}: required value is empty")
                item_id = row["id"]
                if not re.fullmatch(r"[A-Za-z0-9_-]+", item_id) or item_id in seen:
                    raise ValueError(f"{path.name}:{line}: invalid or duplicate id: {item_id}")
                seen.add(item_id)
                key = row["section"]
                section = sections.setdefault(key, {
                    "id": key, "title": row["section_title"], "sentences": []
                })
                if section["title"] != row["section_title"]:
                    raise ValueError(f"{path.name}:{line}: conflicting section title: {key}")
                speech = row.get("spoken") or spoken_text(row["english"])
                section["sentences"].append({
                    "id": item_id, "japanese": row["japanese"],
                    "english": row["english"], "note": row.get("note", ""),
                    "spoken": speech,
                    "audio": audio_path(item_id, voice, rate, speech),
                    "audioUK": audio_path(item_id, UK_VOICE, rate, speech),
                    **({"legacyJapanese": row["legacy_japanese"]} if row.get("legacy_japanese") else {}),
                })
    if not seen:
        raise ValueError("The CSV files contain no sentences")
    # Numeric section IDs sort as numbers; other IDs sort lexically.
    order = lambda key: (0, int(key), key) if key.isdigit() else (1, 0, key)
    return {"voice": voice, "voiceUK": UK_VOICE, "rate": rate,
            "sections": [sections[key] for key in sorted(sections, key=order)]}


def missing_audio(data, output):
    for section in data["sections"]:
        for item in section["sentences"]:
            for suffix in ("", "UK"):
                path = output / item["audio" + suffix]
                if not path.is_file() or path.stat().st_size <= 1024:
                    yield item, path, data["voice" + suffix]


def generate(data, output):
    missing = list(missing_audio(data, output))
    if missing and (not shutil.which("say") or not shutil.which("ffmpeg")):
        raise SystemExit("Audio generation requires macOS 'say' and ffmpeg. Existing audio can be checked on any OS.")
    for item, path, voice in missing:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".part")
        try:
            with tempfile.TemporaryDirectory() as directory:
                speech = str(Path(directory) / "speech.aiff")
                subprocess.run(["say", "-v", voice, "-r", str(data["rate"]),
                                "-o", speech], input=item["spoken"], text=True,
                               check=True, timeout=60)
                subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
                                "-y", "-i", speech, "-ac", "1", "-ar", "24000",
                                "-codec:a", "libmp3lame", "-b:a", "64k", "-f", "mp3",
                                str(temporary)], check=True, timeout=60)
            if temporary.stat().st_size <= 1024:
                raise ValueError(f"Empty generated audio: {item['id']}")
            temporary.replace(path)
            print(f"Generated {item['id']} ({voice})", flush=True)
        finally:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate existing data/audio without network")
    parser.add_argument("--voice", default=VOICE)
    parser.add_argument("--jobs", type=int, default=1, help="Parallel dialogue voice workers")
    parser.add_argument("--rate", type=int, default=RATE, help="Words per minute")
    args = parser.parse_args()
    data = catalog(voice=args.voice, rate=args.rate)
    output = ROOT
    jobs = attach_dialogues(data, output)
    missing = [j for j in jobs if not j[0].is_file() or j[0].stat().st_size <= 1024]
    path = output / "data.json"
    rendered = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if args.check:
        if missing:
            raise SystemExit(f"Missing or empty audio: {missing[0][0]}")
        if not path.is_file() or path.read_text(encoding="utf-8") != rendered:
            raise SystemExit("data.json is out of date. Run: python scripts/build.py")
        for _, audio, _ in missing_audio(data, output):
            raise SystemExit(f"Missing or empty audio: {audio}")
    else:
        generate(data, output)
        synthesize(missing, args.jobs)
        temporary = path.with_suffix(".part")
        temporary.write_text(rendered, encoding="utf-8")
        temporary.replace(path)
    count = sum(len(section["sentences"]) for section in data["sections"])
    print(f"OK: {len(data['sections'])} sections, {count} entries and {count * 2 + len(jobs)} audio files")


if __name__ == "__main__":
    main()
