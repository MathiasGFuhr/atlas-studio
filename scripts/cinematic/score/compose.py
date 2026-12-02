"""
A Primeira Nota — trilha original provisória e assinatura sonora "Órbita".

Síntese 100% local (numpy). Nenhuma amostra de terceiros: todo som é gerado aqui, então os direitos são do Atlas.

Linha do tempo (24 fps, 24,0 s):
  0,0–3,0   S1 Música         silêncio, respiração, gota, nota Lá grave de piano abafado, brilhos da ondulação
  3,0–6,0   S2 Imaginação     vento, pulso de coração 72 bpm nasce, drone de cordas em Lá
  6,0–9,5   S3 Direção        clunk do refletor; zumbido do filamento (110 Hz = Lá) vira cordas em Fá#m9
  9,5–12,5  S4 Imagem         revelador, cliques de obturador viram percussão; Ré maj9
  12,5–16   S5 Performance    impacto; coro "ah" em Mi; cordas cheias
  16,0–19,5 S6 Cinema         impacto; matraca do projetor vira ritmo; riser; Ré/Fá# → Mi
  19,5–19,75                  seis quadros de silêncio
  19,75–24  S7 Assinatura     "Órbita" Lá–Mi–Si–Dó# + sub 30 Hz + acorde Lá(add9) que floresce e se dissolve

Uso: python -I scripts/cinematic/score/compose.py <pasta_saida>
"""
import sys
import os
import wave
import json
import numpy as np

SR = 48_000
DUR = 24.0
N = int(SR * DUR)
RNG = np.random.default_rng(20261201)
T = np.arange(N) / SR

BPM = 72.0
BEAT = 60.0 / BPM

# Marcos (s)
S2, S3, S4, S5, S6, CUT, SIG = 3.0, 6.0, 9.5, 12.5, 16.0, 19.5, 19.75


def hz(note: str) -> float:
    names = {"C": -9, "C#": -8, "Db": -8, "D": -7, "D#": -6, "Eb": -6, "E": -5, "F": -4, "F#": -3, "Gb": -3,
             "G": -2, "G#": -1, "Ab": -1, "A": 0, "A#": 1, "Bb": 1, "B": 2}
    name, octave = note[:-1], int(note[-1])
    return 440.0 * 2 ** ((names[name] + (octave - 4) * 12) / 12)


def stereo():
    return np.zeros((2, N))


def idx(t):
    return int(round(t * SR))


def pan_gains(p):
    """p em [-1, 1]; lei de potência constante."""
    a = (p + 1) * np.pi / 4
    return np.cos(a), np.sin(a)


def place(bus, sig, t0, pan=0.0, gain=1.0):
    i0 = idx(t0)
    if i0 >= N:
        return
    seg = sig[: N - i0] * gain
    gl, gr = pan_gains(pan)
    bus[0, i0:i0 + len(seg)] += seg * gl
    bus[1, i0:i0 + len(seg)] += seg * gr


def env_adsr(n, a, d, s, r, sustain_level):
    e = np.zeros(n)
    na, nd, nr = int(a * SR), int(d * SR), int(r * SR)
    ns = max(0, n - na - nd - nr)
    p = 0
    e[p:p + na] = np.linspace(0, 1, na, endpoint=False) if na else e[p:p]
    p += na
    e[p:p + nd] = np.linspace(1, sustain_level, nd, endpoint=False) if nd else e[p:p]
    p += nd
    e[p:p + ns] = sustain_level
    p += ns
    e[p:p + nr] = np.linspace(sustain_level, 0, nr) if nr else e[p:p]
    return e


def smoothstep(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def fft_filter(x, lo=None, hi=None, soft=0.15):
    """Filtro passa-faixa suave no domínio da frequência (sem fase), para segmentos."""
    n = len(x)
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(n, 1 / SR)
    m = np.ones_like(f)
    if lo:
        m *= smoothstep((f - lo * (1 - soft)) / (lo * soft * 2 + 1e-9))
    if hi:
        m *= 1 - smoothstep((f - hi * (1 - soft)) / (hi * soft * 2 + 1e-9))
    return np.fft.irfft(X * m, n)


def noise(n):
    return RNG.standard_normal(n)


def pink(n):
    X = np.fft.rfft(noise(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    f[0] = 1
    y = np.fft.irfft(X / np.sqrt(f), n)
    return y / (np.abs(y).max() + 1e-9)


# ---------------------------------------------------------------- instrumentos

def felt_piano(f, dur=6.0, vel=1.0, felt=6.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    B = 0.00035
    for detune in (-0.9, 0.9):  # dois "fios" levemente desafinados → batimento vivo
        ff = f * 2 ** (detune / 1200)
        for k in range(1, 18):
            fk = ff * k * np.sqrt(1 + B * k * k)
            if fk > 9000:
                break
            amp = (1 / k ** 1.25) * np.exp(-(k - 1) / felt) * vel
            tau = 5.5 / (1 + 0.35 * k)
            out += amp * np.sin(2 * np.pi * fk * t + RNG.uniform(0, 6.28)) * np.exp(-t / tau)
    att = np.minimum(1, t / 0.004)
    hammer = fft_filter(noise(n), 80, 900) * np.exp(-t / 0.012) * 0.25 * vel
    out = out * att + hammer
    return out / 8


def fm_bell(f, dur=3.2, vel=1.0, ratio=1.4, index=2.4):
    n = int(dur * SR)
    t = np.arange(n) / SR
    idx_env = index * np.exp(-t / 0.9)
    mod = np.sin(2 * np.pi * f * ratio * t) * idx_env
    car = np.sin(2 * np.pi * f * t + mod)
    shimmer = 0.35 * np.sin(2 * np.pi * f * 2.0 * 1.0007 * t) * np.exp(-t / 0.7)
    e = np.minimum(1, t / 0.003) * np.exp(-t / 1.25)
    return (car + shimmer) * e * vel * 0.5


def strings(notes, t0, t1, bright_from=4.0, bright_to=14.0, fade_in=1.2, fade_out=1.0, gain=1.0, width=0.6):
    """Ensemble de cordas: dentes-de-serra aditivos com brilho variável, 3 vozes desafinadas por nota."""
    n = idx(t1) - idx(t0)
    t = np.arange(n) / SR
    bright = np.linspace(bright_from, bright_to, n)
    out = np.zeros((2, n))
    for ni, note in enumerate(notes):
        f0 = hz(note) if isinstance(note, str) else note
        for v, (cents, pan) in enumerate(((-7, -width), (0, 0.0), (7, width))):
            vib = 1 + 0.0025 * np.sin(2 * np.pi * (4.6 + 0.3 * v) * t + RNG.uniform(0, 6.28)) * smoothstep(t / 2)
            f = f0 * 2 ** (cents / 1200) * vib
            ph = 2 * np.pi * np.cumsum(f) / SR + RNG.uniform(0, 6.28)
            sig = np.zeros(n)
            for k in range(1, 48):
                if f0 * k > 9500:
                    break
                sig += (1 / k) * np.exp(-(k - 1) / bright) * np.sin(k * ph)
            gl, gr = pan_gains(pan * (0.6 + 0.4 * ((ni % 2) * 2 - 1)))
            out[0] += sig * gl
            out[1] += sig * gr
    e = smoothstep(t / fade_in) * smoothstep((t[-1] - t) / fade_out)
    out *= e * gain / (len(notes) * 6)
    return out


FORMANTS_AH = [(850, 110, 0.0), (1220, 120, -6.0), (2810, 170, -16.0), (3800, 250, -24.0)]


def formant_gain(freqs):
    g = np.full_like(freqs, 1e-3, dtype=float)
    for fc, bw, db in FORMANTS_AH:
        g += 10 ** (db / 20) * np.exp(-0.5 * ((freqs - fc) / bw) ** 2)
    return g


def choir(notes, t0, t1, fade_in=0.8, fade_out=0.9, gain=1.0, voices=4):
    """Coro sem palavras ("ah"): fonte glotal aditiva moldada por formantes, ensemble com vibrato independente."""
    n = idx(t1) - idx(t0)
    t = np.arange(n) / SR
    out = np.zeros((2, n))
    for note in notes:
        f0 = hz(note)
        for v in range(voices):
            cents = RNG.uniform(-9, 9)
            rate = RNG.uniform(5.0, 6.0)
            depth = 0.006 * smoothstep(t / 1.2)
            f = f0 * 2 ** (cents / 1200) * (1 + depth * np.sin(2 * np.pi * rate * t + RNG.uniform(0, 6.28)))
            ph = 2 * np.pi * np.cumsum(f) / SR
            sig = np.zeros(n)
            for k in range(1, 40):
                fk = f0 * k
                if fk > 6000:
                    break
                sig += (1 / k ** 1.1) * formant_gain(np.array([fk]))[0] * np.sin(k * ph)
            breath = fft_filter(noise(n), 900, 5000) * 0.02
            pan = RNG.uniform(-0.7, 0.7)
            gl, gr = pan_gains(pan)
            out[0] += (sig + breath) * gl
            out[1] += (sig + breath) * gr
    e = smoothstep(t / fade_in) * smoothstep((t[-1] - t) / fade_out)
    return out * e * gain / (len(notes) * voices)


def sub_boom(dur=2.8, f_start=52, f_end=27, vel=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f_end + (f_start - f_end) * np.exp(-t / 0.35)
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t / (dur / 3.2))
    click = fft_filter(noise(n), 40, 260) * np.exp(-t / 0.05) * 0.6
    e = np.minimum(1, t / 0.006)
    return (body + click) * e * vel


def heartbeat(vel=1.0):
    n = int(0.6 * SR)
    t = np.arange(n) / SR

    def thump(delay, amp, f0):
        tt = np.clip(t - delay, 0, None)
        f = 34 + (f0 - 34) * np.exp(-tt / 0.05)
        ph = 2 * np.pi * np.cumsum(f) / SR
        return np.sin(ph) * np.exp(-tt / 0.11) * (t >= delay) * amp * np.minimum(1, tt / 0.003)

    return (thump(0, 1.0, 72) + thump(0.19, 0.62, 64)) * vel


def shutter(vel=1.0):
    n = int(0.09 * SR)
    t = np.arange(n) / SR
    click = fft_filter(noise(n), 2500, 12000) * np.exp(-t / 0.004)
    ring = np.sin(2 * np.pi * 3150 * t) * np.exp(-t / 0.018) * 0.25
    curtain = fft_filter(noise(n), 600, 4000) * np.exp(-((t - 0.035) / 0.008) ** 2) * 0.6
    return (click + ring + curtain) * vel * 0.5


def projector_click(vel=1.0):
    n = int(0.06 * SR)
    t = np.arange(n) / SR
    tick = fft_filter(noise(n), 1200, 7000) * np.exp(-t / 0.006)
    body = np.sin(2 * np.pi * 420 * t) * np.exp(-t / 0.02) * 0.4
    return (tick + body) * vel * 0.45


# ---------------------------------------------------------------- reverb

def make_ir(seconds, predelay=0.02, damp_hz=5500, seed=1):
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    t = np.arange(n) / SR
    ir = np.zeros((2, n + int(predelay * SR)))
    for c in range(2):
        x = rng.standard_normal(n) * np.exp(-t * 6.9 / seconds)
        X = np.fft.rfft(x)
        f = np.fft.rfftfreq(n, 1 / SR)
        X *= 1 / (1 + (f / damp_hz) ** 2)
        ir[c, int(predelay * SR):] = np.fft.irfft(X, n)
    return ir / np.abs(ir).max()


def convolve(bus, ir):
    out = np.zeros_like(bus)
    L = N + ir.shape[1]
    size = 1 << int(np.ceil(np.log2(L)))
    for c in range(2):
        y = np.fft.irfft(np.fft.rfft(bus[c], size) * np.fft.rfft(ir[c], size), size)[:N]
        out[c] = y
    return out


# ---------------------------------------------------------------- composição

def compose():
    music = stereo()   # cordas, piano, coro, assinatura (vai para o hall)
    perc = stereo()    # pulso, impactos, obturadores, projetor
    sfx = stereo()     # gota, respiração, vento, revelador, refletor
    sig_bus = stereo()

    # S1 — silêncio de sala, respiração, gota, primeira nota
    room = pink(N) * 0.0035
    room[idx(CUT):] *= 0
    sfx[0] += room
    sfx[1] += np.roll(room, 911)

    n = int(1.1 * SR)
    tt = np.arange(n) / SR
    breath = fft_filter(noise(n), 350, 2600) * np.sin(np.pi * np.clip(tt / 1.1, 0, 1)) ** 2 * 0.06
    place(sfx, breath, 0.35, pan=0.0)

    n = int(0.5 * SR)
    tt = np.arange(n) / SR
    f = 900 + 1500 * np.exp(-tt / 0.02)
    plink = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt / 0.09) * 0.22
    thoom = np.sin(2 * np.pi * 78 * tt) * np.exp(-tt / 0.18) * 0.35
    place(sfx, plink + thoom, 1.10)

    place(music, felt_piano(hz("A2"), dur=9.0, vel=1.0, felt=5.0), 1.12, pan=-0.05, gain=1.6)
    place(music, felt_piano(hz("A1"), dur=9.0, vel=0.6, felt=4.0), 1.12, pan=0.05, gain=1.2)

    # brilhos da ondulação: grãos de sino em Lá maior pentatônico, espalhados no estéreo
    glints = ["E5", "A5", "B5", "C#6", "E6", "F#6", "A6"]
    for i in range(16):
        t0 = 1.25 + i * 0.16 + RNG.uniform(-0.03, 0.03)
        place(music, fm_bell(hz(RNG.choice(glints)), dur=2.2, vel=0.07 * (1 - i / 18), ratio=2.0, index=0.8), t0,
              pan=RNG.uniform(-0.85, 0.85))

    # S2 — vento sobre as dunas, drone e pulso
    a, b = idx(S2 - 0.5), idx(S3 + 0.6)
    w = pink(b - a)
    wl = fft_filter(w, 80, 900)
    lfo = 0.6 + 0.4 * np.sin(2 * np.pi * 0.31 * np.arange(b - a) / SR)
    env = smoothstep(np.arange(b - a) / SR / 1.5) * smoothstep((np.arange(b - a)[::-1]) / SR / 1.5)
    sfx[0, a:b] += wl * lfo * env * 0.05
    sfx[1, a:b] += np.roll(wl, 2400) * lfo[::-1] * env * 0.05

    music[:, idx(S2):idx(S3 + 0.8)] += strings(["A1", "E2", "A2", "B2"], S2, S3 + 0.8, 2.0, 5.0, 2.2, 1.4, 1.0)

    beat_t = S2 + 0.4
    k = 0
    while beat_t < CUT - 0.05:
        prog = (beat_t - S2) / (CUT - S2)
        vel = 0.18 + 0.75 * prog ** 1.3
        place(perc, heartbeat(vel), beat_t, pan=0.0, gain=0.9)
        beat_t += BEAT
        k += 1

    # S3 — refletor: clunk, filamento em 110 Hz que vira cordas Fá#m9
    n = int(0.6 * SR)
    tt = np.arange(n) / SR
    clunk = (np.sin(2 * np.pi * 62 * tt) * np.exp(-tt / 0.07) + fft_filter(noise(n), 900, 6000) * np.exp(-tt / 0.01) * 0.5)
    place(sfx, clunk * 0.5, S3 + 0.25, pan=-0.35)
    a, b = idx(S3 + 0.3), idx(S4 + 0.6)
    tt = np.arange(b - a) / SR
    hum = sum((1 / h) * np.sin(2 * np.pi * 110 * h * tt) for h in (1, 2, 3, 4, 5))
    hum *= smoothstep(tt / 0.3) * smoothstep((tt[-1] - tt) / 1.2) * 0.03
    sfx[0, a:b] += hum
    sfx[1, a:b] += hum
    music[:, idx(S3):idx(S4 + 0.8)] += strings(["F#2", "C#3", "E3", "A3", "G#4"], S3, S4 + 0.8, 3.0, 7.0, 1.6, 1.2, 1.35)

    # S4 — revelador e obturadores; Ré maj9
    a, b = idx(S4 - 0.2), idx(S5 + 0.3)
    tt = np.arange(b - a) / SR
    slosh = fft_filter(noise(b - a), 200, 1800) * (0.5 + 0.5 * np.sin(2 * np.pi * 0.7 * tt)) ** 2
    slosh *= smoothstep(tt / 0.6) * smoothstep((tt[-1] - tt) / 0.6) * 0.025
    sfx[0, a:b] += slosh
    sfx[1, a:b] += np.roll(slosh, 1500)
    music[:, idx(S4):idx(S5 + 0.8)] += strings(["D2", "A2", "E3", "F#3", "C#4"], S4, S5 + 0.8, 5.0, 9.0, 1.4, 1.0, 1.8)
    t = S4 + 0.1
    i = 0
    while t < S6 - 0.05:
        accent = 1.0 if i % 4 == 0 else 0.6 if i % 2 == 0 else 0.4
        place(perc, shutter(accent), t, pan=(-0.55 if i % 2 else 0.55), gain=0.55)
        if t > S5 and i % 2 == 1:
            place(perc, shutter(0.3), t + BEAT / 4, pan=0.2, gain=0.4)
        t += BEAT / 2
        i += 1

    # S5 — impacto e coro
    place(perc, sub_boom(3.2, 58, 30, 1.0), S5 - 0.02, gain=0.9)
    place(music, felt_piano(hz("E1"), dur=6, vel=0.9, felt=3.0), S5, gain=1.4)
    music[:, idx(S5):idx(S6 + 0.6)] += strings(["E2", "B2", "E3", "G#3", "B3", "F#4"], S5, S6 + 0.6, 8.0, 14.0, 0.25, 0.8, 3.4)
    music[:, idx(S5 + 0.15):idx(S6 + 0.9)] += choir(["E4", "B4", "G#4"], S5 + 0.15, S6 + 0.9, 1.4, 1.0, 3.6)
    music[:, idx(S5 + 0.15):idx(S6 + 0.9)] += choir(["E3", "B3"], S5 + 0.15, S6 + 0.9, 1.8, 1.0, 2.2)

    # S6 — impacto, projetor, riser, Ré/Fá# → Mi
    place(perc, sub_boom(2.4, 50, 32, 0.8), S6 - 0.02, gain=0.8)
    music[:, idx(S6):idx(S6 + 1.9)] += strings(["F#1", "D2", "A2", "D3", "F#3", "A3", "E4"], S6, S6 + 1.9, 10, 16, 0.2, 0.5, 4.0)
    music[:, idx(S6 + 1.6):idx(CUT)] += strings(["E1", "E2", "B2", "E3", "G#3", "B3", "F#4"], S6 + 1.6, CUT, 12, 22, 0.4, 0.02, 5.2)
    music[:, idx(S6 + 0.2):idx(S6 + 2.0)] += choir(["F#4", "A4", "D5"], S6 + 0.2, S6 + 2.0, 0.4, 0.5, 3.6)
    music[:, idx(S6 + 1.8):idx(CUT)] += choir(["E4", "G#4", "B4", "E5"], S6 + 1.8, CUT, 0.4, 0.02, 4.6)
    t = S6 + 0.05
    i = 0
    while t < CUT - 0.02:
        prog = (t - S6) / (CUT - S6)
        place(perc, projector_click(0.4 + 0.6 * prog), t, pan=RNG.uniform(-0.3, 0.3), gain=0.6)
        t += BEAT / 4 * (1 - 0.25 * prog)
        i += 1
    a, b = idx(S6), idx(CUT)
    tt = np.arange(b - a) / SR
    prog = tt / tt[-1]
    riser = np.zeros(b - a)
    for j in range(36):
        f0 = RNG.uniform(180, 420)
        f = f0 * (1 + 9 * prog ** 2.2)
        riser += np.sin(2 * np.pi * np.cumsum(f) / SR + RNG.uniform(0, 6.28))
    riser = riser / 36 * prog ** 2.2 * 0.9
    hiss = fft_filter(noise(b - a), 3000, 14000) * prog ** 3 * 0.16
    gate = np.ones(b - a)
    gate[-int(0.012 * SR):] = np.linspace(1, 0, int(0.012 * SR))
    perc[0, a:b] += (riser + hiss) * gate
    perc[1, a:b] += (np.roll(riser, 700) + np.roll(hiss, 300)) * gate

    # Seis quadros de silêncio
    for bus in (music, perc, sfx):
        e = np.ones(N)
        c0 = idx(CUT)
        e[c0 - int(0.012 * SR):c0] = np.linspace(1, 0, int(0.012 * SR))
        e[c0:idx(SIG)] = 0
        # o que tocava antes do corte não volta depois dele
        e[idx(SIG):] = 0
        bus *= e

    # S7 — assinatura "Órbita"
    signature = render_signature()
    sig_bus[:, idx(SIG):] += signature[:, : N - idx(SIG)]

    return music, perc, sfx, sig_bus


def render_signature(length=4.25):
    """Assinatura sonora autônoma (também exportada sozinha)."""
    n = int(length * SR)
    bus = np.zeros((2, n))

    def put(sig, t0, pan=0.0, gain=1.0):
        i0 = int(t0 * SR)
        seg = sig[: n - i0] * gain
        gl, gr = pan_gains(pan)
        bus[0, i0:i0 + len(seg)] += seg * gl
        bus[1, i0:i0 + len(seg)] += seg * gr

    put(sub_boom(3.0, 50, 30, 1.0), 0.0, gain=0.55)
    notes = ["A3", "E4", "B4", "C#5"]
    step = 7 / 24  # 7 quadros entre as notas
    for i, note in enumerate(notes):
        t0 = i * step
        pan = [-0.35, -0.1, 0.12, 0.3][i]
        last = i == len(notes) - 1
        put(felt_piano(hz(note), dur=n / SR - t0, vel=0.9 if not last else 1.05, felt=7.0), t0, pan, 1.3)
        put(fm_bell(hz(note), dur=3.6, vel=0.55 if not last else 0.75, ratio=1.4, index=2.2), t0, pan, 0.55)
        put(fm_bell(hz(note) * 2, dur=2.4, vel=0.18, ratio=3.5, index=1.2), t0 + 0.005, -pan, 0.4)
    # acorde Lá(add9) que floresce sob a última nota
    t0 = 3 * step
    seg = n - int(t0 * SR)
    tt = np.arange(seg) / SR
    chord = np.zeros((2, seg))
    for note, pan in (("A1", 0), ("E2", -0.3), ("A2", 0.3), ("B3", -0.5), ("C#4", 0.5), ("E4", 0)):
        f0 = hz(note)
        for cents in (-6, 6):
            ph = 2 * np.pi * f0 * 2 ** (cents / 1200) * tt
            s = sum((1 / k) * np.exp(-(k - 1) / 6) * np.sin(k * ph) for k in range(1, 20) if f0 * k < 8000)
            gl, gr = pan_gains(pan)
            chord[0] += s * gl
            chord[1] += s * gr
    chord *= smoothstep(tt / 0.6) * np.exp(-np.clip(tt - 0.8, 0, None) / 1.3) * 0.022
    bus[:, int(t0 * SR):] += chord
    return bus


# ---------------------------------------------------------------- saída

def write_wav(path, data, bits=24):
    data = np.clip(data, -1, 1)
    if bits == 24:
        ints = (data.T * (2 ** 23 - 1)).astype(np.int32)
        b = ints.astype("<i4").tobytes()
        raw = bytearray()
        arr = np.frombuffer(b, dtype=np.uint8).reshape(-1, 4)[:, :3]
        raw = arr.tobytes()
        width = 3
    else:
        raw = (data.T * 32767).astype("<i2").tobytes()
        width = 2
    with wave.open(path, "wb") as w:
        w.setnchannels(data.shape[0])
        w.setsampwidth(width)
        w.setframerate(SR)
        w.writeframes(raw)


def main(out_dir):
    os.makedirs(out_dir, exist_ok=True)
    music, perc, sfx, sig_bus = compose()

    hall = make_ir(3.4, 0.03, 5200, seed=7)
    room = make_ir(1.1, 0.012, 7000, seed=11)
    sig_hall = make_ir(4.2, 0.025, 6000, seed=3)

    music_mix = music + convolve(music, hall) * 0.32
    perc_mix = perc + convolve(perc, room) * 0.18 + convolve(perc, hall) * 0.08
    sfx_mix = sfx + convolve(sfx, room) * 0.25
    sig_mix = sig_bus + convolve(sig_bus, sig_hall) * 0.45

    # Corte seco: nem a cauda do reverb atravessa os seis quadros de silêncio.
    gate = np.ones(N)
    c0 = idx(CUT)
    gate[c0 - int(0.012 * SR):c0] = np.linspace(1, 0, int(0.012 * SR))
    gate[c0:] = 0
    music_mix *= gate
    perc_mix *= gate
    sfx_mix *= gate

    stems = {
        "stem_musica": music_mix * 1.0,
        "stem_percussao": perc_mix * 3.6,
        "stem_efeitos": sfx_mix * 2.4,
        "stem_assinatura": sig_mix * 0.9,
    }
    mix = sum(stems.values())
    peak = np.abs(mix).max()
    scale = 0.5 / peak
    mix = np.tanh(mix * scale * 1.6) / 1.6 / 0.5 * 0.5
    write_wav(os.path.join(out_dir, "a-primeira-nota_mix_pre-master.wav"), mix)
    for name, s in stems.items():
        write_wav(os.path.join(out_dir, f"{name}.wav"), s * scale)

    sig = render_signature(4.6)
    sig = sig + convolve_short(sig, sig_hall) * 0.45
    sig = sig / np.abs(sig).max() * 0.7
    write_wav(os.path.join(out_dir, "assinatura-orbita_pre-master.wav"), sig)

    cues = {
        "fps": 24, "duration_s": DUR, "bpm": BPM, "key": "Lá maior",
        "markers_s": {"S1": 0, "gota": 1.10, "S2": S2, "S3": S3, "S4": S4, "S5_impacto": S5,
                      "S6_impacto": S6, "corte_silencio": CUT, "assinatura": SIG, "fim": DUR},
        "assinatura_notas": ["A3", "E4", "B4", "C#5"], "assinatura_intervalo_quadros": 7,
        "harmonia": {"S2": "Asus2", "S3": "F#m9", "S4": "Dmaj9", "S5": "E(add9)", "S6": "D/F# → E", "S7": "A(add9)"},
    }
    with open(os.path.join(out_dir, "cue-sheet.json"), "w", encoding="utf-8") as fh:
        json.dump(cues, fh, ensure_ascii=False, indent=2)
    print("ok", out_dir)


def convolve_short(x, ir):
    n = x.shape[1]
    size = 1 << int(np.ceil(np.log2(n + ir.shape[1])))
    out = np.zeros_like(x)
    for c in range(2):
        out[c] = np.fft.irfft(np.fft.rfft(x[c], size) * np.fft.rfft(ir[c], size), size)[:n]
    return out


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "out")
