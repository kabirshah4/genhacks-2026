"""Fetch a sample of HumTrans (real humming + note labels) without downloading all 14.7 GB.

HumTrans: Liu et al. 2023, huggingface.co/datasets/dadinghh2/HumTrans, CC BY-NC 4.0
(non-commercial: fine for this hackathon project; only fitted numbers are published, never audio).

The audio is one big zip on Hugging Face. Zip files keep an index at the end, so we read that
index with HTTP range requests and pull just the clips we want, using the official split.

    python3 scripts/fetch-humtrans.py [n_train] [n_test]     (default 400 150)

Writes ../data/humtrans/{train,test}/NAME.wav + NAME.csv (onset_sec, midi, duration_sec).
Standard library only.
"""

import io
import json
import random
import struct
import sys
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BASE = "https://huggingface.co/datasets/dadinghh2/HumTrans/resolve/main/"
OUT = Path(__file__).resolve().parents[2] / "data" / "humtrans"


class HttpFile(io.RawIOBase):
    """Seekable read-only file over HTTP range requests (enough for zipfile)."""

    def __init__(self, url):
        self.url = url
        req = urllib.request.Request(url, method="HEAD")
        with urllib.request.urlopen(req) as r:
            self.url = r.url  # follow the redirect to the CDN once
            self.size = int(r.headers["Content-Length"])
        self.pos = 0

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def read(self, n=-1):
        if n is None or n < 0:
            n = self.size - self.pos
        if n == 0 or self.pos >= self.size:
            return b""
        end = min(self.size, self.pos + n) - 1
        req = urllib.request.Request(self.url, headers={"Range": f"bytes={self.pos}-{end}"})
        with urllib.request.urlopen(req) as r:
            data = r.read()
        self.pos += len(data)
        return data

    def readinto(self, b):
        data = self.read(len(b))
        b[: len(data)] = data
        return len(data)


def read_member(url, info):
    """One stored (uncompressed) zip member in a single range request; safe to run in parallel."""
    start = info.header_offset
    end = start + 30 + len(info.filename.encode()) + 1024 + info.compress_size
    req = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}"})
    with urllib.request.urlopen(req) as r:
        raw = r.read()
    name_len, extra_len = struct.unpack("<HH", raw[26:30])
    body = raw[30 + name_len + extra_len : 30 + name_len + extra_len + info.compress_size]
    if info.compress_type == zipfile.ZIP_DEFLATED:
        import zlib
        body = zlib.decompress(body, -15)
    elif info.compress_type != zipfile.ZIP_STORED:
        raise ValueError(f"unsupported compression {info.compress_type}")
    return body


def midi_notes(data):
    """Minimal SMF parser: [(onset_sec, midi, dur_sec)] with tempo changes."""
    assert data[:4] == b"MThd"
    ntracks, division = struct.unpack(">HH", data[10:14])
    pos = 14
    events = []  # (tick, kind, a, b)
    for _ in range(ntracks):
        assert data[pos : pos + 4] == b"MTrk"
        length = struct.unpack(">I", data[pos + 4 : pos + 8])[0]
        p, end, tick, status = pos + 8, pos + 8 + length, 0, 0
        while p < end:
            delta = 0
            while True:
                c = data[p]
                p += 1
                delta = (delta << 7) | (c & 0x7F)
                if c < 0x80:
                    break
            tick += delta
            c = data[p]
            if c == 0xFF:
                kind, p = data[p + 1], p + 2
                ln = 0
                while True:
                    c = data[p]
                    p += 1
                    ln = (ln << 7) | (c & 0x7F)
                    if c < 0x80:
                        break
                if kind == 0x51:
                    events.append((tick, "tempo", int.from_bytes(data[p : p + 3], "big"), 0))
                p += ln
                continue
            if c in (0xF0, 0xF7):
                p += 1
                ln = 0
                while True:
                    c = data[p]
                    p += 1
                    ln = (ln << 7) | (c & 0x7F)
                    if c < 0x80:
                        break
                p += ln
                continue
            if c & 0x80:
                status, p = c, p + 1
            hi = status & 0xF0
            if hi in (0xC0, 0xD0):
                p += 1
                continue
            a, b = data[p], data[p + 1]
            p += 2
            if hi == 0x90 and b > 0:
                events.append((tick, "on", a, b))
            elif hi == 0x80 or (hi == 0x90 and b == 0):
                events.append((tick, "off", a, 0))
        pos = end
    events.sort(key=lambda e: (e[0], e[1] != "tempo", e[1] == "on"))
    tempo, last_tick, sec, open_, notes = 500000, 0, 0.0, {}, []
    for tick, kind, a, _ in events:
        sec += (tick - last_tick) * tempo / 1e6 / division
        last_tick = tick
        if kind == "tempo":
            tempo = a
        elif kind == "on":
            open_[a] = sec
        elif kind == "off" and a in open_:
            on = open_.pop(a)
            notes.append((on, a, sec - on))
    return sorted(notes)


def main():
    n_train = int(sys.argv[1]) if len(sys.argv) > 1 else 400
    n_test = int(sys.argv[2]) if len(sys.argv) > 2 else 150
    keys = json.loads(urllib.request.urlopen(BASE + "train_valid_test_keys.json").read())
    print({k: len(v) for k, v in keys.items()})

    midi_zip = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(BASE + "all_midi.zip").read()))
    midis = {Path(n).stem: n for n in midi_zip.namelist() if n.lower().endswith(".mid")}
    http = HttpFile(BASE + "all_wav.zip")
    url = http.url
    wav_zip = zipfile.ZipFile(io.BufferedReader(http, buffer_size=1 << 20))
    wavs = {Path(n).stem: n for n in wav_zip.namelist() if n.lower().endswith(".wav")}
    print(f"{len(wavs)} wavs, {len(midis)} midis in the archives")

    rng = random.Random(7)
    split_names = {"train": [k for k in keys.get("TRAIN", []) if k in wavs and k in midis],
                   "test": [k for k in keys.get("TEST", []) if k in wavs and k in midis]}
    for split, want in (("train", n_train), ("test", n_test)):
        names = sorted(split_names[split])
        rng.shuffle(names)
        d = OUT / split
        d.mkdir(parents=True, exist_ok=True)
        todo = names[:want]
        for name in todo:
            notes = midi_notes(midi_zip.read(midis[name]))
            (d / f"{name}.csv").write_text("".join(f"{on:.4f},{m},{dur:.4f}\n" for on, m, dur in notes))

        def fetch(name):
            dest = d / f"{name}.wav"
            if not dest.exists():
                tmp = dest.with_suffix(".part")
                tmp.write_bytes(read_member(url, wav_zip.getinfo(wavs[name])))
                tmp.rename(dest)  # never leave a half-written wav behind

        with ThreadPoolExecutor(8) as pool:
            for i, _ in enumerate(pool.map(fetch, todo), 1):
                if i % 50 == 0:
                    print(f"  {split}: {i}/{len(todo)}", flush=True)
        print(f"{split}: {len(todo)} clips in {d}")


if __name__ == "__main__":
    main()
