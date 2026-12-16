import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from calibrate import read_export, replay_spawns


class ExportTests(unittest.TestCase):
    def test_original_bytes_and_completion_are_required(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)/"seat.jsonl"
            body = b'{"seat":0,"step":1}\n'
            header = b'{"type":"metadata","game_id":"tank","job_id":"demo"}\n'
            end = {"type":"export_complete", "complete":True, "rows":1,
                   "raw_bytes":len(body), "sha256":hashlib.sha256(body).hexdigest()}
            data = header + body + b'{"type":"outcome"}\n' + json.dumps(end).encode()
            path.write_bytes(data)
            self.assertEqual(read_export(path)[1],[body])
            path.write_bytes(data.replace(b'"step":1',b'"step":2'))
            with self.assertRaises(ValueError):
                read_export(path)
            path.write_bytes(header+body)
            with self.assertRaises(ValueError):
                read_export(path)

    def test_duplicate_video_frames_do_not_duplicate_pickups(self):
        frame = {"source_tick":50,"state":{"pickups":[{"id":4,"x":10.5,"y":7.5,"kind":"star"}]}}
        data = {"complete":True,"descriptor":{"job_id":"demo","game_id":"tank"},
                "streams":{"public_frames":[frame,frame]}}
        with TemporaryDirectory() as folder:
            path = Path(folder)/"public.json"
            path.write_text(json.dumps(data))
            self.assertEqual(replay_spawns(path,"demo"),{50:[dict(kind="star",x=10,y=7)]})
            with self.assertRaises(ValueError):
                replay_spawns(path,"other")
