import csv
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build import ROOT, catalog, spoken_text, missing_audio
from dialogues import attach_dialogues


class CatalogTests(unittest.TestCase):
    def test_teacher_dialogues(self):
        data = catalog()
        sections = data["sections"]
        original = {c["id"]: c.copy() for s in sections for c in s["sentences"]}
        jobs = attach_dialogues(data, ROOT)
        self.assertEqual(len(sections), 27)
        self.assertEqual(len(original), 241)
        self.assertEqual(sum(len(s["scene"]["turns"]) for s in sections), 110)
        self.assertEqual(len({path for path, _, _ in jobs}), len(jobs))
        for s in sections:
            scene = s["scene"]
            guide = scene["guide"]
            self.assertTrue(all(guide[k].strip() for k in ("label", "goal", "task", "example", "meaning")))
            self.assertRegex(guide["goal"], r"^(3・4|5・6)年生")
            self.assertRegex(guide["example"], r"[.!?]$")
            self.assertTrue(3 <= len(scene["turns"]) <= 7)
            self.assertNotEqual(scene["audio"], scene["audioUK"])
            self.assertTrue({t["id"] for t in scene["turns"]} & {c["id"] for c in s["sentences"]})
            for c in s["sentences"]:
                self.assertTrue(original[c["id"]].items() <= c.items())
                self.assertNotEqual(c["reply"], c["alternative"])
                self.assertNotRegex(c["reply"], r"[\[\]/]")
                if "20" <= s["id"] <= "24":
                    self.assertNotEqual(c["reply"], c["english"])
                    self.assertRegex(c["reply"], r"[.!?]$")
                for field in ("promptAudio", "replyAudio", "altAudio"):
                    self.assertNotEqual(c[field], c[field + "UK"])

    def test_published_catalog(self):
        data = catalog()
        cards = {c["id"]: c for s in data["sections"] for c in s["sentences"]}
        self.assertIn("at 9 o'clock", cards["C061"]["spoken"])
        self.assertEqual(cards["C131"]["spoken"], "finger puppet.")
        self.assertIn("screen", cards["C229"]["spoken"])
        self.assertEqual(cards["C008"]["legacyJapanese"], "立ちなさい。")
        for c in cards.values():
            self.assertTrue(c["note"], c["id"])
            self.assertNotEqual(c["audio"], c["audioUK"])
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(len(list(missing_audio(data, Path(folder)))), 2 * len(cards))

    def test_spoken_alternatives(self):
        self.assertEqual(spoken_text("Take out your [textbook/worksheet]."),
                         "Take out your textbook. Take out your worksheet.")
        self.assertEqual(spoken_text("[Try/Say] it again. / Once more. / One more time."),
                         "Try it again. Say it again. Once more. One more time.")
        self.assertEqual(spoken_text("[Grade six/Grade six, class two] will be in\nthe second period."),
                         "Grade six will be in the second period. Grade six, class two will be in the second period.")
        self.assertEqual(spoken_text("PC/personal computer"), "PC. personal computer.")
        self.assertEqual(spoken_text("Listen (to the CD)."), "Listen to the CD.")

    def test_csv_updates_and_invalid_input(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            fields = ["id", "section", "section_title", "japanese", "english", "note"]

            def write(name, rows):
                with (folder / name).open("w", encoding="utf-8-sig", newline="") as stream:
                    writer = csv.writer(stream)
                    writer.writerow(fields)
                    writer.writerows(rows)

            row = ["S001", "01", "朝", "おはよう。", 'Good morning, "Sam".', ""]
            write("one.csv", [row])
            first = catalog(folder)
            item = first["sections"][0]["sentences"][0]
            self.assertEqual(item["english"], row[4])
            write("two.csv", [["S078", "05", "昼", "こんにちは。", "Hello.", ""]])
            self.assertEqual(len(catalog(folder)["sections"]), 2)
            row[4] = "Morning!"
            write("one.csv", [row])
            self.assertNotEqual(catalog(folder)["sections"][0]["sentences"][0]["audio"], item["audio"])
            write("two.csv", [row])
            with self.assertRaisesRegex(ValueError, "duplicate"):
                catalog(folder)
            (folder / "two.csv").unlink()
            row[0] = "../outside"
            write("one.csv", [row])
            with self.assertRaisesRegex(ValueError, "invalid"):
                catalog(folder)
            row[0], row[4] = "S001", ""
            write("one.csv", [row])
            with self.assertRaisesRegex(ValueError, "empty"):
                catalog(folder)


if __name__ == "__main__":
    unittest.main()
