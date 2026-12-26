// O que a placa de vídeo desenha: campo de colunas, faísca, explosão de partículas, brasa e pós-processamento.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace AtlasPalco
{
    /// <summary>Estado de um quadro. A cena não guarda tempo próprio.</summary>
    sealed class Quadro
    {
        public float T, Luz = 1, Progresso, Frente, Succao, Install, Tremor, Batida; public float[] Bandas = new float[8]; public float[] Ondas = { 1e9f, 1e9f, 1e9f, 1e9f };
        public float Faisca; public bool Campo = true, Calmo, Curto;
        /// <summary>Segundos desde a explosão; negativo antes dela.</summary>
        public float Tau = -1;
    }

    sealed class Cena : IDisposable
    {
        const int NX = 74, NZ = 92;
        const uint LIGA = 0x0BE2, FUNDO = 0x0B71;
        readonly Programa3D campo, po, faisca, parte, copia, desce, sobe, ana, raio, fim, brasa, folha;
        readonly uint vazio, caixa, partVao, partBuf;
        readonly Random acaso = new Random(7);
        readonly List<float[]> pontos = new List<float[]>();
        Alvo cena, acum, anaA, anaB, raioA; Alvo[] pir, pirS;
        int w, h, tw, th, np; bool limpo = true;
        public float Escala = 1; public readonly float RazaoMarca;

        public Cena(Bitmap marca)
        {
            campo = new Programa3D("CAMPO_VS", "FIELD_FS"); po = new Programa3D("DUST_VS", "DUST_FS"); faisca = new Programa3D("QUAD_VS", "SPARK_FS");
            parte = new Programa3D("PART_VS", "PART_FS"); copia = new Programa3D("QUAD_VS", "JUNTA_FS"); desce = new Programa3D("QUAD_VS", "DOWN_FS");
            sobe = new Programa3D("QUAD_VS", "UP_FS"); ana = new Programa3D("QUAD_VS", "ANA_FS"); raio = new Programa3D("QUAD_VS", "RAY_FS");
            fim = new Programa3D("QUAD_VS", "POST_FS"); brasa = new Programa3D("QUAD_VS", "BRASA_FS"); folha = new Programa3D("FOLHA_VS", "FOLHA_FS");
            Gl.glEnable(0x8642);
            Gl.GenVertexArrays(1, out vazio); Gl.GenVertexArrays(1, out caixa); Gl.BindVertexArray(caixa);
            uint b; Gl.GenBuffers(1, out b); Gl.BindBuffer(0x8892, b); Enviar(Cubo()); Atributo(0, 3, 24, 0); Atributo(1, 3, 24, 12);
            RazaoMarca = marca.Width / (float)marca.Height; LerMarca(marca);
            Gl.GenVertexArrays(1, out partVao); Gl.BindVertexArray(partVao); Gl.GenBuffers(1, out partBuf); Gl.BindBuffer(0x8892, partBuf);
            Atributo(0, 2, 24, 0); Atributo(1, 4, 24, 8);
        }

        static void Enviar(float[] d) { Gl.BufferData(0x8892, new IntPtr(d.Length * 4), d, 0x88E4); }
        static void Atributo(uint i, int n, int passo, int de) { Gl.EnableVertexAttribArray(i); Gl.VertexAttribPointer(i, n, 0x1406, 0, passo, new IntPtr(de)); }

        static float[] Cubo()
        {
            int[][] faces = { new[] { 0, 1, 0, 1, 0, 0, 0, 0, 1 }, new[] { 1, 0, 0, 0, 1, 0, 0, 0, 1 }, new[] { -1, 0, 0, 0, 1, 0, 0, 0, 1 }, new[] { 0, 0, 1, 1, 0, 0, 0, 1, 0 }, new[] { 0, 0, -1, 1, 0, 0, 0, 1, 0 } };
            int[] q = { -1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1 }; var o = new List<float>();
            foreach (int[] f in faces)
                for (int k = 0; k < 12; k += 2)
                {
                    for (int i = 0; i < 3; i++) o.Add((f[i] + f[3 + i] * q[k] + f[6 + i] * q[k + 1]) / 2f + (i == 1 ? 0.5f : 0));
                    o.Add(f[0]); o.Add(f[1]); o.Add(f[2]);
                }
            return o.ToArray();
        }

        void LerMarca(Bitmap m)
        {
            var r = new Random(99); BitmapData d = m.LockBits(new Rectangle(0, 0, m.Width, m.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            var px = new byte[d.Stride * m.Height]; Marshal.Copy(d.Scan0, px, 0, px.Length); m.UnlockBits(d);
            for (int y = 0; y < m.Height; y++)
                for (int x = 0; x < m.Width; x++)
                {
                    int k = y * d.Stride + x * 4; float a = px[k + 3] / 255f;
                    if (a < 0.12f || r.NextDouble() > 0.72) continue;
                    pontos.Add(new[] { (x + 0.5f) / m.Width, (y + 0.5f) / m.Height, (float)Math.Pow(px[k + 2] / 255.0, 2.2), (float)Math.Pow(px[k + 1] / 255.0, 2.2), (float)Math.Pow(px[k] / 255.0, 2.2), a });
                }
        }

        /// <summary>Retângulo da marca no quadro final, em frações da tela (x, y, largura, altura).</summary>
        public RectangleF LugarDaMarca() { float a = 0.42f, l = a * RazaoMarca * h / w; if (l > 0.8f) { a *= 0.8f / l; l = 0.8f; } return new RectangleF(0.5f - l / 2, 0.42f - a / 2, l, a); }

        public void Tamanho(int largura, int altura)
        {
            int nw = Math.Max(320, (int)(largura * Escala)), nh = Math.Max(180, (int)(altura * Escala));
            if (w == largura && h == altura && tw == nw && th == nh) return;
            w = largura; h = altura; tw = nw; th = nh; Soltar();
            cena = new Alvo(tw, th, true); acum = new Alvo(tw, th, false); pir = new Alvo[7]; pirS = new Alvo[6];
            for (int i = 0; i < 7; i++) { pir[i] = new Alvo(tw >> (i + 1), th >> (i + 1), false); if (i < 6) pirS[i] = new Alvo(tw >> (i + 1), th >> (i + 1), false); }
            anaA = new Alvo(tw >> 2, th >> 2, false); anaB = new Alvo(tw >> 2, th >> 2, false); raioA = new Alvo(tw >> 1, th >> 1, false); limpo = true;
            RectangleF L = LugarDaMarca(); float asp = w / (float)h; var v = new float[pontos.Count * 6]; int o = 0;
            foreach (float[] p in pontos)
            {
                v[o++] = ((L.X + p[0] * L.Width) * 2 - 1) * asp; v[o++] = 1 - (L.Y + p[1] * L.Height) * 2; v[o++] = p[2]; v[o++] = p[3]; v[o++] = p[4]; v[o++] = p[5];
            }
            np = pontos.Count; Gl.BindBuffer(0x8892, partBuf); Enviar(v);
        }

        void Soltar()
        {
            if (cena == null) return;
            foreach (Alvo a in new[] { cena, acum, anaA, anaB, raioA }) a.Dispose();
            foreach (Alvo a in pir) a.Dispose(); foreach (Alvo a in pirS) a.Dispose(); cena = null;
        }

        void Tela(Alvo d, Programa3D p)
        {
            Gl.BindFramebuffer(0x8D40, d == null ? 0 : d.Fb); Gl.glViewport(0, 0, d == null ? w : d.W, d == null ? h : d.H);
            Gl.BindVertexArray(vazio); Gl.glDrawArrays(4, 0, 3);
        }
        static void Somar() { Gl.glEnable(LIGA); Gl.glBlendFunc(1, 1); }
        static float S(float x, float a, float b) { x = Math.Max(0, Math.Min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); }
        static float Mix(float a, float b, float k) { return a + (b - a) * k; }
        static float E(double x) { return (float)Math.Exp(x); }

        static float[] Camera(float ex, float ey, float ez, float ax, float ay, float az, float giro, float fov, float asp, float jx, float jy, float perto)
        {
            double[] f = Norma(ax - ex, ay - ey, az - ez), r = Norma(-f[2], 0, f[0]);
            double[] u = { r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0] };
            double c = Math.Cos(giro), s = Math.Sin(giro); var r2 = new double[3]; var u2 = new double[3];
            for (int i = 0; i < 3; i++) { r2[i] = r[i] * c + u[i] * s; u2[i] = u[i] * c - r[i] * s; }
            Func<double[], double> P = d => -(d[0] * ex + d[1] * ey + d[2] * ez);
            float[] v = { (float)r2[0], (float)u2[0], (float)-f[0], 0, (float)r2[1], (float)u2[1], (float)-f[1], 0, (float)r2[2], (float)u2[2], (float)-f[2], 0, (float)P(r2), (float)P(u2), (float)-P(f), 1 };
            float t = 1 / (float)Math.Tan(fov / 2), n = perto, l = 200;
            float[] p = { t / asp, 0, 0, 0, 0, t, 0, 0, jx, jy, (l + n) / (n - l), -1, 0, 0, 2 * l * n / (n - l), 0 };
            var o = new float[16];
            for (int k = 0; k < 4; k++) for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) o[k * 4 + i] += p[j * 4 + i] * v[k * 4 + j];
            return o;
        }
        static double[] Norma(double x, double y, double z) { double l = Math.Sqrt(x * x + y * y + z * z); return new[] { x / l, y / l, z / l }; }
        static float[] Projetar(float[] m, float x, float y, float z)
        {
            float a = m[0] * x + m[4] * y + m[8] * z + m[12], b = m[1] * x + m[5] * y + m[9] * z + m[13], c = m[3] * x + m[7] * y + m[11] * z + m[15]; return new[] { a / c, b / c, c };
        }

        public void Desenhar(Quadro q)
        {
            float asp = tw / (float)th, jx = (float)(acaso.NextDouble() - 0.5) * 2 / tw, jy = (float)(acaso.NextDouble() - 0.5) * 2 / th;
            RectangleF L = LugarDaMarca(); float cy = 1 - (L.Y + L.Height * 0.33f) * 2, trava = q.Curto ? 0 : 2f; bool drop = q.Tau >= 0;
            float sx = (float)(Math.Sin(q.T * 61) * 0.6 + Math.Sin(q.T * 97 + 1) * 0.4) * q.Tremor, sy = (float)(Math.Sin(q.T * 73 + 2) * 0.7 + Math.Sin(q.T * 113) * 0.3) * q.Tremor;
            Gl.BindFramebuffer(0x8D40, cena.Fb); Gl.glViewport(0, 0, tw, th); Gl.glDepthMask(1); Gl.glEnable(FUNDO); Gl.glDisable(LIGA);
            Gl.glClearColor(0, 0, 0, 1); Gl.glClear(0x4100);
            float nx = 0, ny = cy;
            if (q.Campo && !drop)
            {
                float vai = q.Calmo ? 0 : (float)Math.Sin(q.T * 0.17) * 0.55f, i = q.Install;
                float ex = vai + sx, ey = Mix(1.45f, 2.35f, i) + sy, ez = Mix(6.6f, 7.9f, i) - q.Progresso * 0.9f * i, fov = 0.8f * (1 + 0.012f * q.Batida);
                float[] vp = Camera(ex, ey, ez, vai * 0.35f, Mix(1.75f, 2.15f, i), -4, vai * 0.02f, fov, asp, jx, jy, 0.05f);
                Gl.BindVertexArray(caixa);
                foreach (float m in new[] { -1f, 1f })
                {
                    campo.Usar().M("uVP", vp).F("uEye", ex, ey, ez).F("uT", q.T + 10).F("uMirror", m).F("uGloss", acaso.Next(997)).F("uProg", q.Progresso).F("uFrente", q.Frente)
                        .F("uSuga", q.Succao).F("uCalmo", 1).V("uOnda[0]", q.Ondas).V("uB[0]", q.Bandas).I("uN", NX, NZ).F("uFade", q.Luz);
                    Gl.DrawArraysInstanced(4, 0, 30, NX * NZ);
                }
                Gl.glDepthMask(0); Somar(); Gl.BindVertexArray(vazio);
                po.Usar().M("uVP", vp).F("uEye", ex, ey, ez).F("uT", q.T).F("uPx", th / (float)Math.Tan(fov / 2)).F("uAmt", q.Luz * 0.9f); Gl.glDrawArrays(0, 0, 1800);
                Gl.glDisable(FUNDO);
                float[] c = Projetar(vp, 0, 0.35f, 0); float s = q.Succao; nx = Mix(c[0], 0, s); ny = Mix(c[1], cy, s);
                if (q.Faisca > 0.001f)
                {
                    faisca.Usar().F("uSpark", nx, ny, 0.02f + 0.10f * q.Faisca).F("uRes", tw, th).F("uAmp", Math.Min(1.6f, q.Faisca * 1.3f)).F("uLine", 0.08f + 0.8f * q.Faisca).F("uRing", 0).F("uRingA", 0);
                    Gl.glDrawArrays(4, 0, 3);
                }
            }
            Gl.glDepthMask(1); Gl.glDisable(FUNDO); Gl.BindVertexArray(vazio);
            if (drop)
            {
                float tau = q.Tau; Somar();
                if (!q.Curto && !q.Calmo && tau < trava + 0.45f)
                {
                    float k = S(tau, 0.1f, 1.9f), orb = (1 - k) * 0.75f, tn = (float)Math.Tan(0.35), D = 1 / tn, dist = D * Mix(0.62f, 1, S(tau, 0, 1.9f)), y = Mix(cy, 0, k);
                    float ex = (float)Math.Sin(orb) * dist + sx, ey = y + (1 - k) * 0.5f + sy, ez = (float)Math.Cos(orb) * dist;
                    float[] vp = Camera(ex, ey, ez, sx, y + sy, 0, (1 - k) * -0.22f, 0.7f, asp, jx, jy, 0.02f); float[] c = Projetar(vp, 0, cy, 0); nx = c[0]; ny = c[1];
                    Gl.BindVertexArray(partVao);
                    parte.Usar().M("uVP", vp).F("uTau", tau).F("uPx", th / tn).F("uPush", 1).F("uCen", 0, cy).F("uFade", 1 - S(tau, trava, trava + 0.4f)); Gl.glDrawArrays(0, 0, np);
                    Gl.BindVertexArray(vazio);
                }
                if (!q.Calmo && tau < 2.6f)
                {
                    faisca.Usar().F("uSpark", nx, ny, 0.12f + 0.55f * E(-tau * 6)).F("uRes", tw, th).F("uAmp", 1.7f * E(-tau * 3.4)).F("uLine", 0.3f + 2.4f * E(-tau * 1.6)).F("uRing", 3.4f * (1 - E(-tau * 1.9))).F("uRingA", E(-tau * 2.3) * 1.5f);
                    Gl.glDrawArrays(4, 0, 3);
                }
                brasa.Usar().F("uK", S(tau, trava - 0.1f, trava + 1.6f) * q.Luz).F("uT", q.T); Gl.glDrawArrays(4, 0, 3);
            }
            // Mistura com o quadro anterior: suaviza as bordas e dá um rastro curto de movimento.
            float peso = limpo || (drop && q.Tau < 0.05f) ? 1 : 0.5f; limpo = false;
            Gl.glEnable(LIGA); Gl.BlendColor(peso, peso, peso, peso); Gl.glBlendFunc(0x8003, 0x8004);
            copia.Usar().T("uA", cena.Tex); Tela(acum, copia); Gl.glDisable(LIGA);

            Alvo de = acum;
            for (int i = 0; i < 7; i++) { desce.Usar().T("uA", de.Tex).F("uPxl", 1f / de.W, 1f / de.H).F("uFirst", i == 0 ? 1 : 0); Tela(pir[i], desce); de = pir[i]; }
            Alvo up = pir[6];
            for (int i = 5; i >= 0; i--) { sobe.Usar().T("uA", up.Tex).T("uB", pir[i].Tex).F("uPxl", 1f / up.W, 1f / up.H).F("uK", 0.92f); Tela(pirS[i], sobe); up = pirS[i]; }
            ana.Usar().T("uA", pir[1].Tex).F("uPx", 1.6f / anaA.W).F("uFirst", 1); Tela(anaA, ana);
            ana.Usar().T("uA", anaA.Tex).F("uPx", 5.5f / anaA.W).F("uFirst", 0); Tela(anaB, ana);
            ana.Usar().T("uA", anaB.Tex).F("uPx", 13f / anaA.W).F("uFirst", 0); Tela(anaA, ana);
            Func<float, float, float> golpe = (em, d) => q.Tau >= em && !q.Calmo ? E(-(q.Tau - em) * d) : 0;
            float raioK = drop ? 0.55f * E(-q.Tau * 1.2) + 1.2f * golpe(trava, 3) : 0.12f + 0.4f * q.Succao;
            raio.Usar().T("uA", pir[0].Tex).F("uC", 0.5f + nx * 0.5f, 0.5f + ny * 0.5f).F("uLen", drop ? 0.8f : 0.5f).F("uSeed", (float)acaso.NextDouble()); Tela(raioA, raio);
            float clarao = 1.5f * golpe(0, 12) + (q.Curto ? 0 : 1.05f * golpe(trava, 13));
            fim.Usar().T("uA", acum.Tex).T("uBloom", up.Tex).T("uAna", anaA.Tex).T("uRay", raioA.Tex).T("uCard", 0)
                .F("uCA", q.Calmo ? 0 : 0.004f + 0.05f * golpe(0, 3) + 0.03f * q.Succao).F("uGrain", 0.018f).F("uSeed", (float)acaso.NextDouble()).F("uBloomK", 0.16f).F("uAnaK", drop ? 0.5f : 0.3f)
                .F("uRayK", raioK).F("uCardK", 0).F("uLayer", 1).F("uFlashC", 0.5f, cy * 0.5f + 0.5f).F("uFlash", clarao).F("uIn", 1).F("uVig", drop && q.Tau > trava ? 0.35f : 1);
            Tela(null, fim);
        }

        /// <summary>Desenha uma textura (texto, marca, botão) em pixels da janela.</summary>
        public void Folha(Textura t, float x, float y, float l, float a, Color cor, float alfa, float corteDe = 0, float corteAte = 0, float corteSuave = 0)
        {
            if (alfa <= 0.003f) return;
            Gl.glEnable(LIGA); Gl.glBlendFunc(1, 0x0303); Gl.BindVertexArray(vazio);
            folha.Usar().T("uTex", t.Id).F("uRect", x, y, l, a).F("uRes", w, h).F("uCor", cor.R / 255f, cor.G / 255f, cor.B / 255f, Math.Min(1, alfa))
                .F("uCorte", h - corteAte, h - corteDe, corteAte > 0 ? 1 : 0, Math.Max(1, corteSuave));
            Gl.glDrawArrays(5, 0, 4); Gl.glDisable(LIGA);
        }

        public void Dispose() { Soltar(); }
    }
}
