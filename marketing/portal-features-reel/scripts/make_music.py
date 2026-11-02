"""Compose the reel's background music bed (original, procedurally synthesised, numpy only).

    python scripts/make_music.py    -> public/music/bed.wav (+ bed.mp3 via ffmpeg)

Soft, upbeat lo-fi pop at 104 BPM in C major: Cmaj7 - Am7 - Fmaj7 - G, warm pad with kick
side-chain pumping, electric-piano stabs, a marimba-like 16th-note arpeggio, round bass,
and light drums. Structure follows the reel: 2-bar intro, groove, a 2-bar breather around
the middle, a build, and a final Cmaj7 that rings out under the outro (ends at 112.8 s).
Deterministic (fixed RNG seed), so re-running gives the same file.
"""
import os
import subprocess
import wave

import numpy as np

SR = 44100
BPM = 104
BEAT = 60 / BPM
BAR = 4 * BEAT
S16 = BEAT / 4
LENGTH = 112.8  # seconds, matches the video
N = int(LENGTH * SR)
rng = np.random.default_rng(7)

CHORDS = [  # (bass midi, voicing midi)
    (36, [60, 64, 67, 71]),  # Cmaj7
    (45, [57, 60, 64, 67]),  # Am7
    (41, [57, 60, 64, 65]),  # Fmaj7
    (43, [55, 59, 62, 67]),  # G
]
N_BARS = int(np.ceil(LENGTH / BAR))
FINAL_BAR = 48  # Cmaj7 that rings out (starts ~110.8 s)


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def stereo():
    return np.zeros((2, N))


def add(buf, start_s, sig, pan=0.0):
    i = int(start_s * SR)
    if i >= N:
        return
    sig = sig[: N - i]
    l, r = np.sqrt((1 - pan) / 2), np.sqrt((1 + pan) / 2)
    buf[0, i : i + len(sig)] += sig * l
    buf[1, i : i + len(sig)] += sig * r


def tt(dur):
    return np.arange(int(dur * SR)) / SR


def filt(buf, lo=None, hi=None, order=2):
    """Gentle FFT filter: high-pass above `lo`, low-pass below `hi` (Hz)."""
    out = np.empty_like(buf)
    f = np.fft.rfftfreq(buf.shape[1], 1 / SR)
    g = np.ones_like(f)
    if hi:
        g *= 1 / np.sqrt(1 + (f / hi) ** (2 * order))
    if lo:
        g *= 1 / np.sqrt(1 + (lo / np.maximum(f, 1e-3)) ** (2 * order))
    for c in range(buf.shape[0]):
        out[c] = np.fft.irfft(np.fft.rfft(buf[c]) * g, n=buf.shape[1])
    return out


def section(bar):
    if bar < 2:
        return "intro"
    if bar in (24, 25):
        return "breath"
    if bar in (46, 47):
        return "build"
    if bar >= FINAL_BAR:
        return "end"
    return "full" if bar < 26 else "full2"


pad, keys, arp, bass, kick, clap, hats, fx = (stereo() for _ in range(8))
kick_times = []

for bar in range(N_BARS):
    t0 = bar * BAR
    sec = section(bar)
    root, voicing = CHORDS[0] if sec == "end" else CHORDS[bar % 4]

    # --- pad: soft additive voices, slow attack, overlapping bars ---
    dur = (LENGTH - t0) if sec == "end" else BAR + 0.35
    t = tt(dur)
    env = np.minimum(1, t / 0.28) * np.minimum(1, (dur - t) / 0.35)
    if sec == "end":
        env = np.minimum(1, t / 0.05) * np.exp(-t / 1.6)
    for k, m in enumerate(voicing):
        for det, pan in ((-4, -0.6), (4, 0.6)):
            f = hz(m) * 2 ** (det / 1200)
            s = np.sin(2 * np.pi * f * t + k) + 0.25 * np.sin(4 * np.pi * f * t) + 0.08 * np.sin(6 * np.pi * f * t)
            add(pad, t0, 0.055 * env * s, pan)

    if sec == "end":
        # final hit: kick + soft crash + low root
        kick_times.append(t0)
        n = rng.standard_normal(int(2.0 * SR))
        add(fx, t0, 0.18 * n * np.exp(-tt(2.0) / 0.7))
        tb = tt(LENGTH - t0)
        add(bass, t0, 0.32 * np.sin(2 * np.pi * hz(root) * tb) * np.exp(-tb / 1.2))
        break

    # --- marimba arpeggio: 16ths over the voicing an octave up ---
    order = [0, 1, 2, 3, 2, 1, 2, 3]
    for step in range(16):
        m = voicing[order[step % 8]] + 12
        t = tt(0.32)
        f = hz(m)
        s = np.sin(2 * np.pi * f * t) * np.exp(-t / 0.11) + 0.3 * np.sin(2 * np.pi * 4 * f * t) * np.exp(-t / 0.02)
        vel = 0.75 + 0.25 * (step % 4 == 0)
        level = 0.05 if sec == "intro" else 0.06
        add(arp, t0 + step * S16, level * vel * s, -0.45 if step % 2 else 0.45)

    if sec == "intro":
        continue

    # --- e-piano stabs: syncopated 16ths ---
    for step in (2, 6, 7, 10, 14):
        t = tt(0.45)
        for m in voicing[1:]:
            f = hz(m)
            s = (np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t / 0.06)) * np.exp(-t / 0.22)
            add(keys, t0 + step * S16, 0.05 * s, 0.15)

    if sec == "breath":
        continue

    # --- bass: root pattern in 16ths (start, length) ---
    for step, ln in ((0, 5), (6, 3), (10, 3), (14, 2)):
        m = root + (12 if step == 14 else 0)
        dur = ln * S16
        t = tt(dur)
        f = hz(m)
        env = np.minimum(1, t / 0.006) * np.minimum(1, (dur - t) / 0.03) * (0.8 + 0.2 * np.exp(-t / 0.08))
        s = np.tanh(1.6 * (np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t)))
        add(bass, t0 + step * S16, 0.30 * env * s)

    # --- drums ---
    kick_steps = [0, 8, 11] if bar % 4 == 3 else [0, 8]
    if sec == "build":
        kick_steps = [0, 4, 8, 12]
    for step in kick_steps:
        kt = t0 + step * S16
        kick_times.append(kt)
        t = tt(0.4)
        ph = 2 * np.pi * np.cumsum(48 + 70 * np.exp(-t / 0.035)) / SR
        add(kick, kt, 0.85 * np.sin(ph) * np.exp(-t / 0.16))
    for step in (4, 12):
        t = tt(0.25)
        n = rng.standard_normal(len(t))
        add(clap, t0 + step * S16, 0.22 * n * np.exp(-t / 0.07))
    for step in range(16):
        if step % 2 == 0 and sec != "full2":
            continue
        t = tt(0.06)
        n = rng.standard_normal(len(t))
        loud = 0.10 if step % 4 == 2 else 0.045
        add(hats, t0 + step * S16, loud * n * np.exp(-t / 0.018), 0.35)

    # build: snare roll + rising noise into the final chord
    if sec == "build":
        local = (bar - 46) * 16
        for step in range(16):
            k = local + step
            if bar == 47 or step % 2 == 0:
                t = tt(0.12)
                add(clap, t0 + step * S16, (0.06 + 0.16 * k / 32) * rng.standard_normal(len(t)) * np.exp(-t / 0.04))
        t = tt(BAR)
        add(fx, t0, (0.02 + 0.07 * (local + t / S16) / 32) * rng.standard_normal(len(t)))

# side-chain pump on pad + keys from every kick
gain = np.ones(N)
for k in kick_times:
    i = int(k * SR)
    t = tt(0.4)[: N - i]
    gain[i : i + len(t)] = np.minimum(gain[i : i + len(t)], 1 - 0.45 * np.exp(-t / 0.11))

mix = (
    filt(pad, lo=120, hi=2400) * gain
    + filt(keys, lo=200, hi=3500) * gain
    + filt(arp, lo=300, hi=6000)
    + filt(bass, hi=900)
    + kick
    + filt(clap, lo=900, hi=5000)
    + filt(hats, lo=6500)
    + filt(fx, lo=2500, hi=11000)
)
# fade in the first 0.4 s, short fade at the very end
mix[:, : int(0.4 * SR)] *= np.linspace(0, 1, int(0.4 * SR))
mix[:, -int(0.5 * SR) :] *= np.linspace(1, 0, int(0.5 * SR))
mix = np.tanh(mix * 1.2)
mix *= 0.89 / np.max(np.abs(mix))

os.makedirs("public/music", exist_ok=True)
pcm = (mix.T * 32767).astype(np.int16)
with wave.open("public/music/bed.wav", "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
subprocess.run(
    ["ffmpeg", "-v", "error", "-y", "-i", "public/music/bed.wav", "-b:a", "192k", "public/music/bed.mp3"],
    check=True,
)
os.remove("public/music/bed.wav")
print("wrote public/music/bed.mp3", f"{LENGTH}s", f"{N_BARS} bars @ {BPM} BPM")
