from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from build import next_sequence


class DailyVersionTests(unittest.TestCase):
    def test_new_day_and_same_day(self):
        day = date(2026, 12, 31)
        with TemporaryDirectory() as d:
            out = Path(d)
            counter = out/'.build_count'
            self.assertEqual(next_sequence(day, counter, out), 1)
            counter.write_text('20261231\n9\n', 'ascii')
            self.assertEqual(next_sequence(day, counter, out), 10)
            self.assertEqual(next_sequence(date(2027, 1, 1), counter, out), 1)

    def test_recovers_last_published_build(self):
        with TemporaryDirectory() as d:
            out = Path(d)
            counter = out/'.build_count'
            for name in ['SHA256SUMS-20261231.7.txt','SHA256SUMS-v20261231.11.txt','SHA256SUMS-v20261230.53.txt']:
                (out/name).touch()
            self.assertEqual(next_sequence(date(2026, 12, 31), counter, out), 12)

    def test_clean_checkout_uses_committed_version(self):
        with TemporaryDirectory() as d:
            out = Path(d)
            marker = out/'BUILD_VERSION'
            marker.write_text('v20261231.11\n','ascii')
            self.assertEqual(next_sequence(date(2026,12,31),out/'.build_count',out,marker),12)
            self.assertEqual(next_sequence(date(2027,1,1),out/'.build_count',out,marker),1)
