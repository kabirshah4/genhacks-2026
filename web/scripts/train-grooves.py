"""Learn drum grooves from the Groove MIDI Dataset (Magenta, CC BY 4.0).

    python3 scripts/train-grooves.py /path/to/groove > src/engine/grooves.json

Dataset: https://magenta.tensorflow.org/datasets/groove (13.6 h of real drummers).
For each style group we learn, from every 4/4 "beat" bar:
  * the most common real kick/snare/hat patterns on a 16th-note grid,
  * per-hit velocity (dynamics) and microtiming (how far ahead/behind the grid
    the drummer actually played) — the "human feel".
No audio and no commercial songs are used; only these MIDI performances.
"""

import csv
import json
import struct
import sys
from collections import defaultdict

# Roland TD-11 mapping used by GMD → our three voices
KICK = {36}
SNARE = {38, 40, 37}  # 37 = side stick (comes out as a quiet ghost note)
HAT = {42, 22, 44, 46, 26, 51, 59}  # closed/pedal/open hats + ride
VOICES = (("kick", KICK), ("snare", SNARE), ("hat", HAT))

GROUPS = {
    "lofi": ["hiphop", "soul"],
    "boombap": ["hiphop", "funk"],
}
MAX_PATTERNS = 24


def read_midi(path):
    """Minimal SMF reader → (ticks_per_beat, [(tick, note, velocity)])."""
    data = open(path, "rb").read()
    assert data[:4] == b"MThd"
    _, _, ntrk, division = struct.unpack(">IHHH", data[4:14])
    pos = 14
    notes = []
    for _ in range(ntrk):
        assert data[pos : pos + 4] == b"MTrk"
        (length,) = struct.unpack(">I", data[pos + 4 : pos + 8])
        p, end = pos + 8, pos + 8 + length
        tick, status = 0, 0
        while p < end:
            delta = 0
            while True:
                b = data[p]
                p += 1
                delta = (delta << 7) | (b & 0x7F)
                if not b & 0x80:
                    break
            tick += delta
            b = data[p]
            if b & 0x80:
                status = b
                p += 1
            if status == 0xFF:  # meta
                p += 1
                ln = 0
                while True:
                    c = data[p]
                    p += 1
                    ln = (ln << 7) | (c & 0x7F)
                    if not c & 0x80:
                        break
                p += ln
            elif status in (0xF0, 0xF7):  # sysex
                ln = 0
                while True:
                    c = data[p]
                    p += 1
                    ln = (ln << 7) | (c & 0x7F)
                    if not c & 0x80:
                        break
                p += ln
            else:
                kind = status & 0xF0
                if kind in (0xC0, 0xD0):
                    p += 1
                else:
                    d1, d2 = data[p], data[p + 1]
                    p += 2
                    if kind == 0x90 and d2 > 0:
                        notes.append((tick, d1, d2))
        pos = end
    return division, sorted(notes)


def bars_of(path):
    tpb, notes = read_midi(path)
    tps = tpb / 4  # ticks per 16th
    bars = defaultdict(lambda: {v: {} for v, _ in VOICES})
    for tick, note, vel in notes:
        voice = next((v for v, s in VOICES if note in s), None)
        if not voice:
            continue
        q = round(tick / tps)
        offset = tick / tps - q  # -0.5..0.5 of a 16th
        bar, step = divmod(q, 16)
        cur = bars[bar][voice].get(step)
        if cur is None or vel > cur[0]:
            bars[bar][voice][step] = (vel, offset)
    keys = sorted(bars)
    # drop the first and last bar (count-ins / endings) and near-empty bars
    return [bars[k] for k in keys[1:-1] if sum(len(bars[k][v]) for v, _ in VOICES) >= 4]


def main(root):
    rows = list(csv.DictReader(open(f"{root}/info.csv")))
    out = {"source": "Groove MIDI Dataset (Google Magenta), CC BY 4.0 — https://magenta.tensorflow.org/datasets/groove", "groups": {}}
    for group, styles in GROUPS.items():
        stats = defaultdict(lambda: {"count": 0, "vel": defaultdict(list), "off": defaultdict(list)})
        nbars = 0
        for r in rows:
            if r["beat_type"] != "beat" or r["time_signature"] != "4-4" or r["style"].split("/")[0] not in styles:
                continue
            for bar in bars_of(f"{root}/{r['midi_filename']}"):
                nbars += 1
                # pattern identity ignores ghost notes so near-identical bars group together
                key = tuple(tuple(sorted(s for s, (vel, _) in bar[v].items() if vel >= 40)) for v, _ in VOICES)
                st = stats[key]
                st["count"] += 1
                for v, _ in VOICES:
                    for s, (vel, off) in bar[v].items():
                        st["vel"][(v, s)].append(vel)
                        st["off"][(v, s)].append(off)

        def usable(key):
            kick, snare, hat = key
            return (
                1 <= len(kick) <= 6
                and 4 in snare
                and 12 in snare  # classic backbeat
                and 4 <= len(hat) <= 16
                and 0 in kick
            )

        ranked = sorted((k for k in stats if usable(k)), key=lambda k: -stats[k]["count"])[:MAX_PATTERNS]
        patterns = []
        for key in ranked:
            st = stats[key]
            hits = []
            for vi, (v, _) in enumerate(VOICES):
                for s in key[vi]:
                    vels = st["vel"][(v, s)]
                    offs = st["off"][(v, s)]
                    hits.append([v, s, round(sum(vels) / len(vels) / 127, 2), round(sum(offs) / len(offs), 3)])
                # common ghost snares: present in at least half of this pattern's bars
                if v == "snare":
                    for (vv, s), vels in st["vel"].items():
                        if vv == "snare" and s not in key[vi] and len(vels) >= st["count"] / 2:
                            offs = st["off"][(vv, s)]
                            hits.append([v, s, round(min(0.35, sum(vels) / len(vels) / 127), 2), round(sum(offs) / len(offs), 3)])
            patterns.append({"count": st["count"], "hits": hits})
        out["groups"][group] = {"styles": styles, "barsLearnedFrom": nbars, "patterns": patterns}
        print(f"{group}: {nbars} bars → {len(patterns)} patterns (top count {patterns[0]['count'] if patterns else 0})", file=sys.stderr)
    json.dump(out, sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main(sys.argv[1])
