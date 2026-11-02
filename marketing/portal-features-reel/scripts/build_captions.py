"""Turn faster-whisper word timings of the voiceover into caption chunks.

Usage: python scripts/build_captions.py  (reads src/words.raw.json, writes src/captions.json)
words.raw.json is [[start, end, word], ...] from faster-whisper (small.en, word_timestamps=True).
"""
import json, re

words = json.load(open("src/words.raw.json"))
FIX = {"Evalulabs": "EvaluLabs", "1100": "1,100", "SDE": "“SDE”", "copy": "copy", "rubric": "rubric-based", "ace": "Ace"}
out = []
skip_next = False
for i, (s, e, w) in enumerate(words):
    if skip_next:
        skip_next = False
        continue
    bare = w.rstrip(".,:")
    # Section numbers ("1.", "2.") are shown as the scene title, not in captions.
    if re.fullmatch(r"\d+\.", w) and i > 0:
        continue
    if w == "13" and i == 0:
        w = "13"
    if bare in FIX:
        w = FIX[bare] + w[len(bare):]
    if bare == "rubric" and i + 1 < len(words) and words[i + 1][2] == "based":
        skip_next = True
    if bare == "copy" and i + 1 < len(words) and words[i + 1][2] == "ready":
        w, skip_next = "copy-ready", True
        e = words[i + 1][1]
    if w == "this." and out and out[-1]["w"] == "Match":
        w = "this"
    if w.startswith(".com") and out:
        out[-1]["w"] += ".com"
        out[-1]["e"] = e
        continue
    if bare == "front" and i + 1 < len(words) and words[i + 1][2].startswith("end"):
        w, skip_next = "“front end”", True
        e = words[i + 1][1]
    out.append({"s": s, "e": e, "w": w})

chunks, cur = [], []
for t in out:
    cur.append(t)
    end = t["w"][-1] in ".!?" or t["w"].endswith(".com")
    comma = t["w"][-1] in ",:" and len(cur) >= 3
    if end or comma or len(cur) >= 5:
        chunks.append(cur)
        cur = []
if cur:
    chunks.append(cur)
# Fold a lone trailing word ("portal.") into the chunk before it.
merged = []
for c in chunks:
    if len(c) == 1 and merged and len(merged[-1]) <= 5 and c[0]["s"] - merged[-1][-1]["e"] < 0.4:
        merged[-1] += c
    else:
        merged.append(c)
chunks = merged
json.dump([{"start": c[0]["s"], "end": c[-1]["e"], "words": c} for c in chunks], open("src/captions.json", "w"), indent=0)
print(len(chunks), "chunks")
for c in chunks[:6] + chunks[-6:]:
    print(c[0]["s"], " ".join(t["w"] for t in c))
