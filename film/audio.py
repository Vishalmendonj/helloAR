"""Synthesizes the soundtrack for "Mile 40" (numpy only), timed from src/timeline.json.

usage: python3 audio.py out.wav
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np

SR = 48000
ROOT = Path(__file__).parent
TL = json.loads((ROOT / "src/timeline.json").read_text())
DUR = TL["duration"]
N = int(SR * DUR)
t = np.arange(N) / SR
rng = np.random.default_rng(1974)


def band(x, lo, hi, tilt=0.0):
    """FFT band-pass with soft edges; tilt < 0 darkens toward high frequencies."""
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    g = 1 / (1 + (lo / np.maximum(f, 1)) ** 4) / (1 + (f / hi) ** 4)
    if tilt:
        g *= (np.maximum(f, 20) / 1000.0) ** tilt
    return np.fft.irfft(X * g, len(x))


def smooth_env(points):
    """Piecewise-linear envelope from (time, value) pairs, smoothed."""
    ts, vs = zip(*points)
    e = np.interp(t, ts, vs)
    k = int(SR * 0.05)
    return np.convolve(e, np.ones(k) / k, mode="same")


def norm(x):
    return x / (np.max(np.abs(x)) + 1e-9)


L = np.zeros(N)
Rt = np.zeros(N)

# --- wind through pines: two decorrelated noise beds with slow gusts -------------
gust = 0.55 + 0.25 * np.sin(2 * np.pi * 0.07 * t + 1) + 0.2 * np.sin(2 * np.pi * 0.19 * t)
for ch, seed in ((L, 1), (Rt, 2)):
    n = np.random.default_rng(seed).standard_normal(N)
    hiss = norm(band(n, 300, 2400, tilt=-0.6)) * 0.10
    body = norm(band(np.random.default_rng(seed + 10).standard_normal(N), 60, 400)) * 0.08
    ch += (hiss * gust + body * (0.6 + 0.4 * gust))
wind_env = smooth_env([(0, 0), (1.6, 1), (11, 0.85), (16, 1.0), (21, 0.7), (26, 0.75), (28.15, 0.6), (28.25, 0.0), (30, 0)])
L *= wind_env
Rt *= wind_env

# --- crickets: sparse, cold-night chirps, mostly left and far -------------------
for k in range(int(DUR * 1.1)):
    start = rng.uniform(0.5, 27.5)
    pan = rng.uniform(0.15, 0.6)
    f0 = rng.uniform(4100, 4600)
    pulses = rng.integers(2, 4)
    amp = rng.uniform(0.006, 0.014)
    for p in range(pulses):
        s0 = int((start + p * 0.045) * SR)
        ln = int(0.022 * SR)
        if s0 + ln >= N:
            continue
        tt = np.arange(ln) / SR
        chirp = np.sin(2 * np.pi * f0 * tt) * np.sin(np.pi * tt / tt[-1]) ** 2 * amp
        L[s0:s0 + ln] += chirp * (1 - pan)
        Rt[s0:s0 + ln] += chirp * pan

# --- a distant owl, once, early -------------------------------------------------
def owl(at, pan, amp=0.035):
    for off, dur, f in ((0, 0.28, 390), (0.42, 0.18, 410), (0.7, 0.55, 395)):
        s0 = int((at + off) * SR)
        ln = int(dur * SR)
        tt = np.arange(ln) / SR
        env = np.abs(np.sin(np.pi * tt / tt[-1])) ** 1.5
        v = np.sin(2 * np.pi * (f * tt + 3 * np.sin(2 * np.pi * 6 * tt) / (2 * np.pi * 6)))
        v = (v + 0.25 * np.sin(2 * 2 * np.pi * f * tt)) * env * amp
        v = band(np.pad(v, (0, 4096)), 200, 1400)[:ln]
        L[s0:s0 + ln] += v * (1 - pan)
        Rt[s0:s0 + ln] += v * pan

owl(8.2, 0.75)

# --- drone: low, slowly building unease -----------------------------------------
drone = (np.sin(2 * np.pi * 43.65 * t) + 0.6 * np.sin(2 * np.pi * 65.4 * t + 0.3)
         + 0.35 * np.sin(2 * np.pi * 87.6 * t) * (0.5 + 0.5 * np.sin(2 * np.pi * 0.11 * t))
         + 0.18 * np.sin(2 * np.pi * 130.9 * t + np.sin(2 * np.pi * 0.3 * t)))
# a thin, high, dissonant shimmer that creeps in toward the reveal
shimmer = (np.sin(2 * np.pi * 1244.5 * t) + np.sin(2 * np.pi * 1318.5 * t)) * 0.5
shimmer = band(shimmer + 0.3 * band(rng.standard_normal(N), 1100, 1500), 800, 3000)
drone_env = smooth_env([(0, 0), (3, 0.25), (12, 0.35), (17, 0.5), (21.6, 0.75), (21.8, 1.0), (26, 0.8), (28.2, 0.9), (30, 0.4)])
shim_env = smooth_env([(0, 0), (14, 0), (18, 0.25), (21.7, 0.6), (22.2, 0.1), (26, 0.3), (28.2, 0.5), (28.5, 0.0), (30, 0)])
L += drone * drone_env * 0.09 + norm(shimmer) * shim_env * 0.022
Rt += drone * drone_env * 0.09 + norm(shimmer) * shim_env * 0.026

# --- low hits: the reveal and the final card ------------------------------------
def hit(at, amp):
    s0 = int(at * SR)
    ln = min(int(4.5 * SR), N - s0)
    tt = np.arange(ln) / SR
    f = 52 * np.exp(-tt * 0.8) + 30
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-tt * 1.1)
    thump = band(np.pad(rng.standard_normal(ln), (0, 0)), 30, 180) * np.exp(-tt * 9) * 3
    v = (body + thump) * amp
    L[s0:s0 + ln] += v
    Rt[s0:s0 + ln] += v

cap5 = TL["captions"][4]["start"]
hit(cap5 - 0.05, 0.17)
hit(TL["card"]["start"] - 0.35, 0.22)

# --- typewriter: one strike per revealed character ------------------------------
def strike(at, amp=0.10, bell=False):
    s0 = int(at * SR)
    ln = int(0.06 * SR)
    if s0 + ln >= N:
        return
    tt = np.arange(ln) / SR
    click = band(np.pad(rng.standard_normal(ln), (0, 2048)), 1500, 7000)[:ln] * np.exp(-tt * 220)
    thunk = np.sin(2 * np.pi * rng.uniform(170, 210) * tt) * np.exp(-tt * 70) * 0.5
    v = norm(click + thunk) * amp * rng.uniform(0.75, 1.0)
    pan = rng.uniform(0.42, 0.58)
    L[s0:s0 + ln] += v * (1 - pan) * 2
    Rt[s0:s0 + ln] += v * pan * 2

for c in TL["captions"]:
    tt0 = c["start"]
    for line in c["lines"]:
        for i, ch in enumerate(line["text"]):
            if ch != " ":
                strike(tt0 + (i + 1) / c["cps"])
        tt0 += len(line["text"]) / c["cps"] + 0.35
card = TL["card"]
for i, ch in enumerate(card["text"]):
    if ch != " ":
        strike(card["start"] + (i + 1) / card["cps"], amp=0.12)

# --- master: gentle fade in/out, soft limiter -----------------------------------
master = smooth_env([(0, 0), (1.2, 1), (29.2, 1), (30, 0)])
out = np.stack([L, Rt], 1) * master[:, None]
out = np.tanh(out * 1.6) / np.tanh(1.6)
out *= 0.89 / np.max(np.abs(out))
pcm = (out * 32767).astype(np.int16)
with wave.open(sys.argv[1] if len(sys.argv) > 1 else "soundtrack.wav", "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print("wrote", len(pcm) / SR, "s")
