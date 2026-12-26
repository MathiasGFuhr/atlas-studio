// Mistura as camadas da trilha, toca pelo waveOut e entrega o espectro que move as colunas.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

namespace AtlasPalco
{
    sealed class Som : IDisposable
    {
        const int SR = 48000, QUADRO = 1024, FILA = 6;
        [StructLayout(LayoutKind.Sequential)] struct Formato { public short tag, canais; public int taxa, bytes; public short bloco, bits, extra; }
        [StructLayout(LayoutKind.Sequential)] struct Cabeca { public IntPtr dados; public int tam, grav; public IntPtr usuario; public int estado, voltas; public IntPtr prox, res; }
        [DllImport("winmm.dll")] static extern int waveOutOpen(out IntPtr h, int id, ref Formato f, IntPtr cb, IntPtr i, int fl);
        [DllImport("winmm.dll")] static extern int waveOutPrepareHeader(IntPtr h, IntPtr c, int n);
        [DllImport("winmm.dll")] static extern int waveOutWrite(IntPtr h, IntPtr c, int n);
        [DllImport("winmm.dll")] static extern int waveOutUnprepareHeader(IntPtr h, IntPtr c, int n);
        [DllImport("winmm.dll")] static extern int waveOutReset(IntPtr h);
        [DllImport("winmm.dll")] static extern int waveOutClose(IntPtr h);

        static readonly string[] CAMADAS = { "pulso", "baixo", "bateria", "refrao" };
        readonly short[][] camadas = new short[4][];
        readonly short[] final;
        readonly Stopwatch relogio;
        readonly float[] ganho = new float[4];
        readonly float[][] espectros = new float[FILA + 1][];
        readonly double[] quando = new double[FILA + 1];
        readonly Thread fio;
        volatile bool vivo = true, mudo;
        float volume = 1;
        long pos; long finalEm = -1; int proximo;
        double finalVisual = double.MaxValue;
        bool pedido;
        readonly object tranca = new object();

        /// <summary>Alvo de cada camada, de 0 a 1.</summary>
        public readonly float[] Alvos = new float[4];
        public bool Mudo { get { return mudo; } set { mudo = value; } }
        /// <summary>Instante (no relógio da cena) em que o final começa a ser ouvido.</summary>
        public double FinalEm { get { lock (tranca) return finalVisual; } }

        public Som(Stopwatch r, bool curto, bool semSom)
        {
            relogio = r; mudo = semSom;
            for (int i = 0; i < 4; i++) camadas[i] = Recursos.Onda(CAMADAS[i]);
            final = Recursos.Onda(curto ? "final-curto" : "final");
            for (int i = 0; i < espectros.Length; i++) espectros[i] = new float[8];
            fio = new Thread(Rodar) { IsBackground = true, Priority = ThreadPriority.Highest, Name = "som" };
            fio.Start();
        }

        /// <summary>Pede o final; ele entra na próxima batida.</summary>
        public void PedirFinal() { lock (tranca) pedido = true; }

        /// <summary>Espectro do que está saindo agora da caixa de som.</summary>
        public void Espectro(double agora, float[] saida)
        {
            lock (tranca)
            {
                int melhor = 0; double d = double.MaxValue;
                for (int i = 0; i < quando.Length; i++) { double x = Math.Abs(quando[i] - agora); if (x < d) { d = x; melhor = i; } }
                Array.Copy(espectros[melhor], saida, 8);
            }
        }

        void Rodar()
        {
            int tamCab = Marshal.SizeOf(typeof(Cabeca)), bytes = QUADRO * 4;
            IntPtr h = IntPtr.Zero;
            var f = new Formato { tag = 1, canais = 2, taxa = SR, bytes = SR * 4, bloco = 4, bits = 16 };
            bool toca = waveOutOpen(out h, -1, ref f, IntPtr.Zero, IntPtr.Zero, 0) == 0;
            Registro.Anotar(toca ? "som ligado" : "sem dispositivo de som");
            var cab = new IntPtr[FILA]; var buf = new IntPtr[FILA]; var pcm = new short[QUADRO * 2];
            if (toca)
                for (int i = 0; i < FILA; i++)
                {
                    buf[i] = Marshal.AllocHGlobal(bytes); cab[i] = Marshal.AllocHGlobal(tamCab);
                    Marshal.StructureToPtr(new Cabeca { dados = buf[i], tam = bytes }, cab[i], false);
                    waveOutPrepareHeader(h, cab[i], tamCab);
                }
            int vez = 0; long mudoAte = 0; double inicio = relogio.Elapsed.TotalSeconds; bool primeiro = true;
            int offEstado = (int)Marshal.OffsetOf(typeof(Cabeca), "estado");
            while (vivo)
            {
                bool livre;
                if (toca) livre = primeiro || (Marshal.ReadInt32(cab[vez], offEstado) & 1) != 0;
                else livre = relogio.Elapsed.TotalSeconds - inicio > (double)mudoAte / SR - 0.1;
                if (!livre) { Thread.Sleep(3); continue; }
                double atraso = toca ? (primeiro ? vez : FILA - 1) * (double)QUADRO / SR + 0.02 : 0.1;
                Misturar(pcm, relogio.Elapsed.TotalSeconds + atraso);
                if (toca)
                {
                    Marshal.Copy(pcm, 0, buf[vez], pcm.Length);
                    if (waveOutWrite(h, cab[vez], tamCab) != 0) { toca = false; inicio = relogio.Elapsed.TotalSeconds; mudoAte = 0; Registro.Anotar("som perdido no meio"); }
                }
                mudoAte += QUADRO;
                vez++; if (vez == FILA) { vez = 0; primeiro = false; }
            }
            if (h != IntPtr.Zero)
            {
                waveOutReset(h);
                for (int i = 0; i < FILA; i++) if (cab[i] != IntPtr.Zero) { waveOutUnprepareHeader(h, cab[i], tamCab); Marshal.FreeHGlobal(cab[i]); Marshal.FreeHGlobal(buf[i]); }
                waveOutClose(h);
            }
        }

        readonly float[] re = new float[QUADRO], im = new float[QUADRO];

        void Misturar(short[] s, double ouvido)
        {
            lock (tranca)
                if (pedido && finalEm < 0)
                {
                    long batida = SR / 2; long alvo = ((pos + batida - 1) / batida) * batida;
                    if (alvo < pos + QUADRO) { finalEm = alvo; finalVisual = ouvido + (alvo - pos) / (double)SR; }
                }
            for (int i = 0; i < QUADRO; i++)
            {
                long p = pos + i; float l = 0, r = 0; bool acabou = finalEm >= 0 && p >= finalEm;
                if (!acabou)
                    for (int c = 0; c < 4; c++)
                    {
                        ganho[c] += (Alvos[c] - ganho[c]) * 0.00004f;
                        if (ganho[c] < 0.001f) continue;
                        short[] o = camadas[c]; int k = (int)(p % (o.Length / 2)) * 2;
                        l += o[k] * ganho[c]; r += o[k + 1] * ganho[c];
                    }
                else { long k = (p - finalEm) * 2; if (k + 1 < final.Length) { l = final[k]; r = final[k + 1]; } }
                re[i] = (l + r) / 65536f * (0.5f - 0.5f * (float)Math.Cos(2 * Math.PI * i / QUADRO)); im[i] = 0;
                volume += ((mudo ? 0 : 0.85f) - volume) * 0.0008f;
                s[i * 2] = Limite(l * volume); s[i * 2 + 1] = Limite(r * volume);
            }
            pos += QUADRO;
            Fft(re, im);
            int[] cortes = { 1, 3, 5, 9, 17, 34, 70, 150, 330 };
            lock (tranca)
            {
                float[] e = espectros[proximo], ant = espectros[(proximo + espectros.Length - 1) % espectros.Length];
                for (int b = 0; b < 8; b++)
                {
                    float m = 0;
                    for (int k = cortes[b]; k < cortes[b + 1]; k++) m = Math.Max(m, re[k] * re[k] + im[k] * im[k]);
                    float v = (float)Math.Min(1.15, Math.Pow(Math.Sqrt(m) / QUADRO * (14 + b * 16), 0.62));
                    e[b] = Math.Max(v, ant[b] * 0.86f);
                }
                quando[proximo] = ouvido; proximo = (proximo + 1) % espectros.Length;
            }
        }

        static short Limite(float v) { v /= 32768f; v = v / (1 + Math.Max(0, Math.Abs(v) - 0.7f) * 0.8f); return (short)(Math.Max(-1f, Math.Min(1f, v)) * 32767); }

        static void Fft(float[] a, float[] b)
        {
            int n = a.Length;
            for (int i = 1, j = 0; i < n; i++)
            {
                int bit = n >> 1; for (; (j & bit) != 0; bit >>= 1) j ^= bit; j ^= bit;
                if (i < j) { float t = a[i]; a[i] = a[j]; a[j] = t; t = b[i]; b[i] = b[j]; b[j] = t; }
            }
            for (int len = 2; len <= n; len <<= 1)
            {
                double ang = -2 * Math.PI / len;
                for (int k = 0; k < len / 2; k++)
                {
                    float wr = (float)Math.Cos(ang * k), wi = (float)Math.Sin(ang * k);
                    for (int i = k; i < n; i += len)
                    {
                        int j = i + len / 2; float xr = a[j] * wr - b[j] * wi, xi = a[j] * wi + b[j] * wr;
                        a[j] = a[i] - xr; b[j] = b[i] - xi; a[i] += xr; b[i] += xi;
                    }
                }
            }
        }

        public void Dispose() { vivo = false; fio.Join(800); }
    }
}
