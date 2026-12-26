"""Check the app's shared scale, palette and static label references without a browser."""
from html.parser import HTMLParser
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
CSS = (ROOT / "style.css").read_text(encoding="utf-8")


def luminance(value):
    if len(value) == 3:
        value = "".join(char * 2 for char in value)
    srgb = [channel / 255 for channel in bytes.fromhex(value)]
    linear = [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in srgb]
    return sum(x * weight for x, weight in zip(linear, (.2126, .7152, .0722)))


class Markup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = []
        self.references = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key == 'id':
                self.ids.append(value)
            if key in ('for', 'aria-labelledby', 'aria-describedby', 'aria-controls'):
                self.references.extend(value.split())


class DesignTests(unittest.TestCase):
    def test_label_references(self):
        markup = Markup()
        markup.feed((ROOT / "index.html").read_text(encoding="utf-8"))
        self.assertEqual(len(markup.ids), len(set(markup.ids)))
        self.assertFalse(set(markup.references) - set(markup.ids))

    def test_single_spacing_scale(self):
        scale = re.findall(r'--s(\d+):\s*([\d.]+px);', CSS)
        self.assertEqual(scale, [(str(n), f'{4*n}px') for n in (1, 2, 3, 4, 6, 8, 12)])
        rules = re.findall(r'(?:^|[;{])\s*((?:(?:row-|column-)?gap|margin|padding)[\w-]*):\s*([^;{}]+)', CSS, re.M)
        self.assertTrue(rules)
        for name, value in rules:
            self.assertNotRegex(value, r'\d(?:px|r?em|v[hw]|%)', name)
            for token in re.findall(r'var\(--([\w-]+)\)', value):
                self.assertIn(token, {'edge', 'inset', 'section', 'gutter'} | {'s'+n for n, _ in scale})

    def test_contrast(self):
        for selector in (':root', 'body.dark-mode'):
            block = CSS.split(selector + ' {', 1)[1].split('}')[0]
            colors = {k: luminance(v) for k, v in re.findall(r'--([\w-]+): #([\da-f]+);', block)}
            def check(a, b, required):
                lo, hi = sorted((colors[a], colors[b]))
                self.assertGreaterEqual((hi + .05) / (lo + .05), required, (selector, a, b))
            for bg in ('surface', 'canvas', 'tint'):
                for fg in ('ink', 'muted', 'accent', 'danger'):
                    check(fg, bg, 4.5)
                for fg in ('control', 'focus'):
                    check(fg, bg, 3)
            check('accent', 'line', 3)
            check('on-accent', 'accent', 4.5)
            check('on-accent', 'pressed', 4.5)
            check('danger', 'warning', 4.5)
