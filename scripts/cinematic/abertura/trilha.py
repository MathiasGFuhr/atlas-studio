"""
Trilha original da abertura "Mergulho": 13 s, 120 bpm, sintetizada aqui (sem amostras de terceiros).

  0,0–2,0   batimento no escuro
  2,0–4,0   bumbo, baixo em semicolcheias, filtro abrindo
  4,0–8,0   Fá, Sol, Lá menor, Mi; um golpe por tela do mergulho; rufar
  8,0–8,5   sucção e silêncio
  8,5       explosão em Ré, coro e metais graves
  10,5      a marca trava: assinatura de quatro notas (Lá, Mi, Si, Dó#) sobre Lá maior

Uso: python trilha.py saida.wav
"""
import os
import sys
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../score"))
import compose as c  # noqa: E402

SR, DUR = c.SR, 13.0
N = c.N = int(SR * DUR)
T = c.T = np.arange(N) / SR
c.DUR = DUR
BEAT = 0.5
ZOOMS = [5.5, 6.0, 6.5, 6.75, 7.0, 7.25, 7.5]


def tt(d):
    return np.arange(int(d * SR)) / SR


def kick(vel=1.0, top=165.0):
    t = tt(0.5)
    f = 43 + (top - 43) * np.exp(-t / 0.028) + 60 * np.exp(-t / 0.09)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.16)
    click = c.fft_filter(c.noise(len(t)), 1500, 9000) * np.exp(-t / 0.004) * 0.35
    return np.tanh((body + click) * 1.7) * vel * np.minimum(1, (t[-1] - t) / 0.02)


def snare(vel=1.0, d=0.2):
    t = tt(0.45)
    n = c.fft_filter(c.noise(len(t)), 900, 11000) * np.exp(-t / d * 2.4)
    tone = (np.sin(2 * np.pi * 195 * t) + 0.6 * np.sin(2 * np.pi * 287 * t)) * np.exp(-t / 0.05)
    return (n * 0.65 + tone * 0.55) * vel


def hat(vel=1.0, d=0.03):
    t = tt(0.2)
    return c.fft_filter(c.noise(len(t)), 7500, 17000) * np.exp(-t / d) * vel * 0.4


def crash(d=2.6, vel=1.0):
    t = tt(d)
    n = c.fft_filter(c.noise(len(t)), 2200, 16000)
    return n * np.exp(-t / (d / 4)) * vel * 0.5


def whoosh(d, peak, lo, hi, vel=1.0):
    """Passagem de ar: ruído com banda que sobe até `peak` (0..1) e cai."""
    t = tt(d)
    x = t / d
    k = np.where(x < peak, x / peak, (1 - x) / (1 - peak))
    a, b = c.fft_filter(c.noise(len(t)), lo, lo * 4), c.fft_filter(c.noise(len(t)), hi / 3, hi)
    return (a * (1 - k) + b * k) * np.clip(k, 0, 1) ** 2.4 * vel


def saw_pluck(f, d, bright, vel=1.0):
    t = tt(d)
    out = np.zeros(len(t))
    for k in range(1, 40):
        if f * k > 11000:
            break
        out += np.sin(2 * np.pi * f * k * t + k) / k * np.exp(-(k - 1) / bright) * np.exp(-t * (3 + 0.8 * k))
    return out * np.minimum(1, t / 0.002) * np.minimum(1, (t[-1] - t) / 0.008) * vel


def braam(f, d, vel=1.0):
    """Metal grave de trailer: serras desafinadas que abrem e saturam."""
    t = tt(d)
    out = np.zeros((2, len(t)))
    bright = 3 + 22 * np.exp(-t / 0.9) * np.minimum(1, t / 0.09)
    for mult, g in ((0.5, 0.9), (1, 1.0), (1.5, 0.45), (2, 0.5)):
        for cents, pan in ((-11, -0.7), (-3, -0.2), (4, 0.25), (12, 0.7)):
            ph = 2 * np.pi * f * mult * 2 ** (cents / 1200) * t + cents
            s = sum(np.sin(k * ph) / k * np.exp(-(k - 1) / bright) for k in range(1, 32) if f * mult * k < 8000)
            gl, gr = c.pan_gains(pan)
            out[0] += s * gl * g
            out[1] += s * gr * g
    e = np.minimum(1, t / 0.012) * np.exp(-t / (d / 2.6)) * np.minimum(1, (t[-1] - t) / 0.2)
    return np.tanh(out * 0.32) * e * vel


def put2(bus, sig, t0, gain=1.0):
    i = c.idx(t0)
    seg = sig[:, : N - i]
    bus[:, i:i + seg.shape[1]] += seg * gain


def compose():
    drums, music, fx = c.stereo(), c.stereo(), c.stereo()
    big = c.stereo()  # explosão e marca: salão grande

    # --- 0–2 s: a faísca
    n = c.idx(2.2)
    t = T[:n]
    drone = sum(np.sin(2 * np.pi * f * t + i) * a for i, (f, a) in enumerate(((55, 1.0), (110.4, 0.35), (164.6, 0.16), (220.9, 0.10))))
    music[:, :n] += drone * c.smoothstep(t / 1.6) * np.minimum(1, (t[-1] - t) / 0.15) * 0.20
    c.place(fx, c.fm_bell(1760, 1.6, 0.5, 2.7, 1.4), 0.1, 0.1, 0.25)
    for i, at in enumerate((0.5, 1.0, 1.5)):
        c.place(drums, c.heartbeat(1.0), at, 0, 0.85 + 0.15 * i)
        c.place(big, c.sub_boom(1.2, 70, 36), at, 0, 0.18 + 0.08 * i)
        for j, note in enumerate(("A4", "E5", "A5", "B5", "E6")):
            c.place(fx, c.fm_bell(c.hz(note), 1.0, 0.5, 3.1, 1.6), at + 0.03 + j * 0.045, (-1) ** j * 0.2 * j, 0.10 + 0.04 * i)
    c.place(fx, whoosh(1.5, 0.93, 220, 9000), 0.6, 0, 0.6)

    # --- 2–8 s: o mergulho
    for k in range(12):
        at = 2 + k * BEAT
        c.place(drums, kick(1.0, 165 + 4 * k), at, 0, 1.0)
        if at >= 4 and k % 2 == 1:
            c.place(drums, snare(1.0), at, 0, 0.62)
    for k in range(48):
        at = 2 + k * BEAT / 4
        if at >= 7.5:
            break
        v = 0.55 if k % 4 == 2 else 0.22
        c.place(drums, hat(v, 0.05 if k % 4 == 2 else 0.018), at, 0.25 * (-1) ** k, 0.4 + 0.5 * c.smoothstep((at - 2) / 3))
    roots = lambda at: "A1" if at < 4 else "F1" if at < 5 else "G1" if at < 6 else "A1" if at < 7 else "E1"
    arps = {"A1": "A3 C4 E4 A4 C5 E5 A4 E4", "F1": "F3 A3 C4 F4 A4 C5 F4 C4", "G1": "G3 B3 D4 G4 B4 D5 G4 D4", "E1": "E3 G#3 B3 E4 G#4 B4 E5 B4"}
    for k in range(48):
        at = 2 + k * BEAT / 4
        r = roots(at)
        open_ = c.smoothstep((at - 2) / 5.5)
        accent = 1.0 if k % 4 != 0 else 0.55
        c.place(music, saw_pluck(c.hz(r), 0.13, 4 + 16 * open_), at, 0, 0.34 * accent)
        c.place(music, saw_pluck(c.hz(r) * 2, 0.12, 3 + 18 * open_), at, 0, 0.20 * accent)
        if at >= 3:
            note = c.hz(arps[r].split()[k % 8]) * (2 if at >= 6 else 1)
            for d, g in ((0, 1.0), (0.1875, 0.4), (0.375, 0.18)):
                c.place(music, saw_pluck(note, 0.22, 3 + 10 * open_), at + d, 0.6 * (-1) ** (k + int(d * 10)), 0.15 * g * (0.4 + 0.6 * open_))
    for t0, t1, notes in ((4, 5, "F2 C3 F3 A3 C4 G4"), (5, 6, "G2 D3 G3 B3 D4 A4"), (6, 7, "A2 E3 A3 C4 E4 B4"), (7, 8, "E2 B2 E3 G#3 B3 D4 E5")):
        s = c.strings(notes.split(), t0, t1 + 0.02, 9 + (t0 - 4) * 4, 14 + (t0 - 4) * 6, 0.012, 0.03, 1.0, 0.9)
        put2(music, s, t0, 1.05)
    # bomba: tudo abaixa no bumbo e volta
    pump = np.ones(N)
    m = (T >= 2) & (T < 8)
    pump[m] = 1 - 0.78 * np.exp(-((T[m] - 2) % BEAT) / 0.10)
    music *= pump

    c.place(fx, crash(2.4), 4.0, 0, 0.7)
    c.place(big, c.sub_boom(2.0, 80, 32), 4.0, 0, 0.5)
    c.place(fx, whoosh(1.1, 0.9, 300, 11000), 2.95, -0.4, 0.55)
    for at, p in ((2.55, -0.8), (2.9, 0.8), (3.3, -0.7), (3.65, 0.7), (4.2, -0.9), (4.4, 0.9), (4.65, -0.8), (4.9, 0.8), (5.1, -0.6)):
        c.place(fx, whoosh(0.34, 0.5, 400, 6500), at - 0.17, p, 0.42)
    for i, z in enumerate(ZOOMS):
        d = 0.30 if i else 0.5
        c.place(fx, whoosh(d, 0.94, 350, 12000), z - d * 0.94, 0.3 * (-1) ** i, 0.75)
        c.place(fx, c.shutter(1.0), z, 0.2 * (-1) ** i, 0.35)
        c.place(big, c.sub_boom(0.6, 95, 42), z, 0, 0.22 + 0.04 * i)
        if i >= 3:
            c.place(drums, snare(1.0, 0.14), z, 0, 0.5 + 0.05 * i)
    # subida: ruído e tom que sobem até o corte
    n0, n1 = c.idx(5.5), c.idx(8)
    x = np.linspace(0, 1, n1 - n0)
    f = 220 * 2 ** (x * 2.6)
    ph = 2 * np.pi * np.cumsum(f) / SR
    rise = (np.sin(ph) + 0.5 * np.sin(2.01 * ph) + 0.35 * np.sin(3.02 * ph)) * x ** 2.2 * 0.13
    air = c.fft_filter(c.noise(n1 - n0), 2500, 14000) * x ** 2.6 * 0.20
    fx[:, n0:n1] += np.stack([rise + air, rise - air * 0.6])
    for k in range(16):
        c.place(drums, snare(1.0, 0.09), 7.5 + k * 0.03125, 0.15 * (-1) ** k, 0.16 + 0.030 * k)

    # --- 8–8,5 s: sucção
    suck = crash(1.6, 1.0)[: int(0.42 * SR)][::-1]
    c.place(fx, suck * np.linspace(0, 1, len(suck)) ** 1.5, 8.0, 0, 1.2)
    t = tt(0.42)
    fall = np.sin(2 * np.pi * np.cumsum(70 + 620 * np.exp(-t / 0.11)) / SR) * np.exp(-t / 0.2)
    c.place(fx, fall, 8.0, 0, 0.30)

    # --- 8,5 s: explosão
    c.place(big, c.sub_boom(3.4, 92, 27), 8.5, 0, 1.15)
    c.place(drums, kick(1.0, 260), 8.5, 0, 1.2)
    t = tt(2.4)
    for p in (-0.8, 0.8):
        c.place(big, c.fft_filter(c.noise(len(t)), 45, 1400) * np.exp(-t / 0.35), 8.5, p, 0.55)
    c.place(big, crash(3.4), 8.5, -0.5, 0.75)
    c.place(big, crash(3.0), 8.503, 0.5, 0.75)
    put2(big, braam(c.hz("D2"), 2.3), 8.5, 0.62)
    put2(big, c.choir("D3 A3 D4 F#4 A4 E5".split(), 8.5, 10.75, 0.10, 0.5, 1.0, 4), 8.5, 1.9)
    put2(big, c.strings("D3 A3 E4 F#4 A4 D5".split(), 8.5, 10.65, 16, 26, 0.04, 0.25, 1.0, 1.0), 8.5, 0.75)
    R = np.random.default_rng(8)
    scale = [c.hz(x) for x in ("A5", "B5", "D6", "E6", "F#6", "A6", "B6", "D7")]
    for k in range(120):  # partículas: espalham e voltam a se juntar
        u = R.uniform()
        at = 8.55 + 1.9 * u
        dens = 0.35 + 0.65 * abs(u - 0.45) * 1.6
        c.place(fx, c.fm_bell(scale[R.integers(8)], 0.5, 0.5, 2.0, 0.8), at, R.uniform(-1, 1) * (1 - u * 0.8), 0.06 * dens)
    c.place(fx, whoosh(1.1, 0.95, 400, 13000), 10.5 - 1.045, 0, 0.75)
    for k in range(6):
        c.place(drums, kick(1.0, 120), 9.5 + k * (1 / 6), 0, 0.10 + 0.07 * k)

    # --- 10,5 s: a marca trava
    c.place(big, c.sub_boom(3.2, 74, 27.5), 10.5, 0, 1.0)
    c.place(drums, kick(1.0, 220), 10.5, 0, 1.0)
    c.place(big, crash(3.4), 10.5, 0, 0.55)
    for f, g in ((440, 0.4), (1187, 0.25), (1871, 0.2), (2963, 0.12)):  # metal
        t = tt(2.2)
        c.place(big, np.sin(2 * np.pi * f * t) * np.exp(-t / 0.5), 10.5, 0.3 * np.sign(f - 1500), g * 0.22)
    put2(big, braam(c.hz("A1"), 2.4), 10.5, 0.36)
    for i, note in enumerate(("A4", "E5", "B5", "C#6")):
        at, p = 10.5 + i * 0.25, (-0.4, -0.1, 0.15, 0.35)[i]
        c.place(big, c.felt_piano(c.hz(note) / 2, 3.4, 1.0, 9.0), at, p, 1.5)
        c.place(big, c.fm_bell(c.hz(note), 3.2, 0.8, 1.4, 2.0), at, p, 0.42)
    put2(big, c.strings("A2 E3 A3 C#4 E4 B4".split(), 10.5, 14.0, 14, 5, 0.03, 2.4, 1.0, 1.0), 10.5, 0.75)
    put2(big, c.choir("A3 E4 A4 C#5".split(), 10.5, 13.8, 0.25, 2.3, 1.0, 4), 10.5, 1.3)
    return drums, music, fx, big


def main(out):
    drums, music, fx, big = compose()
    room, hall, huge = c.make_ir(0.9, 0.008, 7000, 11), c.make_ir(2.2, 0.02, 6000, 7), c.make_ir(4.0, 0.03, 6000, 3)
    wet = lambda b, ir, g: b + c.convolve(b, ir) * g
    norm = lambda ir: ir / np.sqrt((ir ** 2).sum(axis=1).mean())
    room, hall, huge = norm(room), norm(hall), norm(huge)
    front = wet(drums, room, 0.10) * 0.95 + wet(music, hall, 0.16) * 0.9 + wet(fx, hall, 0.30) * 0.8
    tail = wet(big, huge, 0.30) * 0.85
    # o silêncio é de verdade: nada atravessa os últimos 70 ms antes da explosão
    gate = np.ones(N)
    a, b = c.idx(8.40), c.idx(8.43)
    gate[a:b] = np.linspace(1, 0, b - a)
    gate[b:c.idx(8.5)] = 0
    mix = (front + tail) * gate
    mix = mix - np.stack([c.fft_filter(ch, None, 22) for ch in mix])
    # equilíbrio: menos subgrave (soma demais em fone e caixinha), mais presença, e a explosão maior que a subida
    f = np.fft.rfftfreq(N, 1 / SR)
    db = np.interp(np.log10(f + 1), np.log10([1, 45, 70, 160, 450, 3000, 9000, 22000]), [-6, -6, -3.5, -1, 4.5, 5.5, 3.5, 2])
    mix = np.stack([np.fft.irfft(np.fft.rfft(ch) * 10 ** (db / 20), N) for ch in mix])
    mix *= 10 ** (np.interp(T, [0, 1.9, 2.0, 5.5, 7.9, 8.45, 8.5, 10, 13], [-5, -4, -3, -3, -1.5, -1.5, 1.5, 1, 1]) / 20)
    mix = mix / np.percentile(np.abs(mix), 99.7)
    mix = np.tanh(mix * 1.15) * 0.82
    mix *= c.smoothstep(T / 0.05) * c.smoothstep((DUR - T) / 1.2)
    c.write_wav(out, mix)
    for s in range(int(DUR)):
        seg = mix[:, s * SR:(s + 1) * SR]
        print(f"{s:2d}s rms {20 * np.log10(np.sqrt((seg ** 2).mean()) + 1e-9):6.1f} dB  pico {np.abs(seg).max():.2f}")


if __name__ == "__main__":
    main(sys.argv[1])
