"""
Trilha do instalador "Palco", com os instrumentos do "Mergulho" (120 bpm, tudo sintetizado aqui).

Quatro camadas de 8 s em loop perfeito (a cauda dá a volta) e dois finais de corte seco:
  pulso, baixo, bateria, refrao    entram uma a uma conforme a instalação avança
  final        sucção em 0 s, explosão em 0,5 s, a marca trava em 2,5 s
  final-curto  sucção em 0 s, a marca trava em 0,5 s (atualização)

Uso: python scripts/installer/palco/trilha.py [camada]   (sem argumento: todas)
"""
import os
import sys
import wave
import numpy as np

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(AQUI, "../../cinematic/abertura"))
import trilha as m  # noqa: E402

c, SR = m.c, m.c.SR
BEAT, LOOP = 0.5, 8.0
ACORDES = [("A1", "A2 E3 A3 C4 E4 B4"), ("F1", "F2 C3 F3 A3 C4 G4"), ("C2", "G2 E3 G3 C4 E4 G4"), ("G1", "G2 D3 G3 B3 D4 A4")]
ARPEJOS = ["A3 C4 E4 A4 C5 E5 A4 E4", "F3 A3 C4 F4 A4 C5 F4 C4", "G3 C4 E4 G4 C5 E5 G4 E4", "G3 B3 D4 G4 B4 D5 G4 D4"]


class Pista:
    """Pista estéreo. Em loop, o que passa do fim volta ao começo."""

    def __init__(self, dur, loop):
        self.n, self.loop = int(dur * SR), loop
        self.b = np.zeros((2, self.n))

    def por(self, sinal, t, pan=0.0, ganho=1.0):
        s = np.atleast_2d(sinal) * ganho
        if s.shape[0] == 1:
            gl, gr = c.pan_gains(pan)
            s = np.stack([s[0] * gl, s[0] * gr])
        i = int(round(t * SR))
        if self.loop:
            np.add.at(self.b, (slice(None), (i + np.arange(s.shape[1])) % self.n), s)
        else:
            s = s[:, : max(0, self.n - i)]
            self.b[:, i:i + s.shape[1]] += s

    def sala(self, segundos, amortece, molhado, semente):
        ir = c.make_ir(segundos, 0.01, amortece, semente)
        ir /= np.sqrt((ir ** 2).sum(axis=1).mean())
        k = ir.shape[1]
        tam = self.n if self.loop else self.n + k
        if self.loop and k > self.n:
            ir = ir[:, : self.n]
        self.b = self.b + np.fft.irfft(np.fft.rfft(self.b, tam) * np.fft.rfft(ir, tam), tam)[:, : self.n] * molhado


def bombeio(n, fundo=0.75):
    t = np.arange(n) / SR
    return 1 - fundo * np.exp(-(t % BEAT) / 0.10)


def pulso():
    p = Pista(LOOP, True)
    t = np.arange(p.n) / SR
    for i, (f, a) in enumerate(((55, 1.0), (110.375, 0.35), (164.75, 0.18), (220.875, 0.10))):  # múltiplos de 1/8 Hz fecham o loop
        p.b += np.sin(2 * np.pi * f * t + i) * a * 0.12 * (0.8 + 0.2 * np.cos(2 * np.pi * t / LOOP))
    for k in range(8):
        p.por(c.heartbeat(1.0), k * 1.0, 0, 0.75)
        p.por(c.sub_boom(1.0, 66, 36), k * 1.0, 0, 0.12)
    R = np.random.default_rng(4)
    for k, nota in enumerate(("A4", "E5", "B5", "A5", "E5", "C5", "G5", "D5", "B4", "A5", "E6", "B5")):
        p.por(c.fm_bell(c.hz(nota), 2.0, 0.5, 3.1, 1.2), k * LOOP / 12, R.uniform(-0.8, 0.8), 0.11)
    p.sala(2.6, 5500, 0.22, 7)
    return p.b


def baixo():
    p = Pista(LOOP, True)
    for k in range(64):
        f = c.hz(ACORDES[k // 16][0])
        acento = 1.0 if k % 4 else 0.55
        p.por(m.saw_pluck(f, 0.13, 13), k * BEAT / 4, 0, 0.36 * acento)
        p.por(m.saw_pluck(f * 2, 0.12, 12), k * BEAT / 4, 0, 0.20 * acento)
    return p.b * bombeio(p.n)


def bateria():
    p = Pista(LOOP, True)
    for k in range(16):
        p.por(m.kick(1.0, 175), k * BEAT, 0, 1.0)
        if k % 2:
            p.por(m.snare(1.0), k * BEAT, 0, 0.6)
    for k in range(64):
        aberto = k % 4 == 2
        p.por(m.hat(0.55 if aberto else 0.24, 0.05 if aberto else 0.018), k * BEAT / 4, 0.25 * (-1) ** k, 0.9)
    for k in range(8):
        p.por(m.snare(1.0, 0.09), 7.5 + k * 0.0625, 0.15 * (-1) ** k, 0.16 + 0.05 * k)
    p.por(m.crash(2.4), 0, 0, 0.5)
    p.sala(0.9, 7000, 0.10, 11)
    return p.b


def refrao():
    p = Pista(LOOP, True)
    for i, (_, notas) in enumerate(ACORDES):
        p.por(c.strings(notas.split(), 0, 2.04, 18, 26, 0.012, 0.04, 1.0, 0.9), i * 2.0, 0, 1.0)
        p.por(c.choir(notas.split()[2:], 0, 2.3, 0.08, 0.35, 1.0, 3), i * 2.0, 0, 1.0)
    for k in range(64):
        f = c.hz(ARPEJOS[k // 16].split()[k % 8]) * 2
        for eco, g in ((0, 1.0), (0.1875, 0.4), (0.375, 0.18)):
            p.por(m.saw_pluck(f, 0.22, 11), k * BEAT / 4 + eco, 0.6 * (-1) ** (k + int(eco * 10)), 0.15 * g)
    p.b *= bombeio(p.n, 0.6)
    p.sala(2.2, 6000, 0.16, 5)
    return p.b


def succao(p):
    s = m.crash(1.6)[: int(0.42 * SR)][::-1]
    p.por(s * np.linspace(0, 1, len(s)) ** 1.5, 0, 0, 1.1)
    t = m.tt(0.42)
    p.por(np.sin(2 * np.pi * np.cumsum(70 + 620 * np.exp(-t / 0.11)) / SR) * np.exp(-t / 0.2), 0, 0, 0.3)


def trava(p, at, dur):
    p.por(c.sub_boom(3.2, 74, 27.5), at, 0, 1.0)
    p.por(m.kick(1.0, 220), at, 0, 1.0)
    p.por(m.crash(3.4), at, 0, 0.55)
    p.por(m.braam(c.hz("A1"), 2.4), at, 0, 0.36)
    for i, nota in enumerate(("A4", "E5", "B5", "C#6")):
        pan = (-0.4, -0.1, 0.15, 0.35)[i]
        p.por(c.felt_piano(c.hz(nota) / 2, 3.4, 1.0, 9.0), at + i * 0.25, pan, 1.5)
        p.por(c.fm_bell(c.hz(nota), 3.2, 0.8, 1.4, 2.0), at + i * 0.25, pan, 0.42)
    p.por(c.strings("A2 E3 A3 C#4 E4 B4".split(), 0, dur, 14, 5, 0.03, 2.2, 1.0, 1.0), at, 0, 0.75)
    p.por(c.choir("A3 E4 A4 C#5".split(), 0, dur, 0.2, 2.0, 1.0, 4), at, 0, 1.3)


def silencio(p):
    """Nada atravessa os 70 ms antes do impacto."""
    a, b, d = int(0.40 * SR), int(0.43 * SR), int(0.5 * SR)
    p.b[:, a:b] *= np.linspace(1, 0, b - a)
    p.b[:, b:d] = 0


def final():
    p = Pista(7.0, False)
    p.por(c.sub_boom(3.4, 92, 27), 0.5, 0, 1.15)
    p.por(m.kick(1.0, 260), 0.5, 0, 1.2)
    t = m.tt(2.4)
    for lado in (-0.8, 0.8):
        p.por(c.fft_filter(c.noise(len(t)), 45, 1400) * np.exp(-t / 0.35), 0.5, lado, 0.55)
        p.por(m.crash(3.2), 0.5, lado * 0.6, 0.75)
    p.por(m.braam(c.hz("D2"), 2.3), 0.5, 0, 0.62)
    p.por(c.choir("D3 A3 D4 F#4 A4 E5".split(), 0, 2.25, 0.10, 0.5, 1.0, 4), 0.5, 0, 1.9)
    p.por(c.strings("D3 A3 E4 F#4 A4 D5".split(), 0, 2.15, 16, 26, 0.04, 0.25, 1.0, 1.0), 0.5, 0, 0.75)
    R = np.random.default_rng(8)
    escala = [c.hz(x) for x in ("A5", "B5", "D6", "E6", "F#6", "A6", "B6", "D7")]
    for _ in range(110):
        u = R.uniform()
        p.por(c.fm_bell(escala[R.integers(8)], 0.5, 0.5, 2.0, 0.8), 0.55 + 1.9 * u, R.uniform(-1, 1) * (1 - u * 0.8), 0.05)
    p.por(m.whoosh(1.1, 0.95, 400, 13000), 2.5 - 1.045, 0, 0.75)
    trava(p, 2.5, 4.4)
    p.sala(3.4, 6000, 0.24, 3)
    s = Pista(7.0, False)
    succao(s)
    p.b += s.b
    silencio(p)
    return p.b


def final_curto():
    p = Pista(4.0, False)
    trava(p, 0.5, 3.4)
    p.sala(2.6, 6000, 0.22, 3)
    s = Pista(4.0, False)
    succao(s)
    p.b += s.b
    silencio(p)
    return p.b


# nível de cada som depois da equalização (pico alvo)
SONS = {"pulso": (pulso, 0.42), "baixo": (baixo, 0.40), "bateria": (bateria, 0.52), "refrao": (refrao, 0.42), "final": (final, 0.92), "final-curto": (final_curto, 0.88)}


def grava(nome):
    fn, pico = SONS[nome]
    x = fn()
    n = x.shape[1]
    f = np.fft.rfftfreq(n, 1 / SR)
    db = np.interp(np.log10(f + 1), np.log10([1, 22, 45, 70, 160, 450, 3000, 9000, 22000]), [-60, -20, -6, -3.5, -1, 3.5, 4.5, 3, 2])
    x = np.fft.irfft(np.fft.rfft(x) * 10 ** (db / 20), n)
    x = np.tanh(x / np.percentile(np.abs(x), 99.7) * 1.1)
    x *= pico / np.abs(x).max()
    if nome.startswith("final"):
        x *= c.smoothstep((n - np.arange(n)) / SR / 1.0)
    pcm = (np.clip(x.T, -1, 1) * 32767).astype("<i2")
    with wave.open(os.path.join(AQUI, "recursos", nome + ".wav"), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    emenda = np.abs(x[:, 0] - x[:, -1]).max()
    print(f"{nome}: {n / SR:.1f}s rms {20 * np.log10(np.sqrt((x ** 2).mean())):.1f} dB pico {np.abs(x).max():.2f} emenda {emenda:.3f}")


if __name__ == "__main__":
    for nome in sys.argv[1:] or SONS:
        grava(nome)
