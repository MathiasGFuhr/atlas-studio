// Roteiro, textos e botões do palco.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace AtlasPalco
{
    enum Ato { Abertura, Convite, Instalando, Final, Erro }

    sealed class Botao { public string Nome, Texto; public RectangleF Lugar; public bool Cheio, Icone; public Action Clique; public float Alfa = 1; }

    sealed class Janela : Form
    {
        [DllImport("gdi32.dll")] static extern bool SwapBuffers(IntPtr dc);
        [DllImport("gdi32.dll")] static extern int ChoosePixelFormat(IntPtr dc, ref Pfd p);
        [DllImport("gdi32.dll")] static extern bool SetPixelFormat(IntPtr dc, int f, ref Pfd p);
        [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
        [StructLayout(LayoutKind.Sequential)]
        struct Pfd { public short tam, ver; public int flags; public byte tipo, cor, r, rs, g, gs, b, bs, a, @as, acc, ar, ag, ab, aa, prof, est, aux, camada, res; public int m1, m2, m3; }

        static readonly Color MARFIM = Color.FromArgb(255, 250, 247), SUAVE = Color.FromArgb(189, 178, 173), VERMELHAO = Color.FromArgb(255, 90, 54), TINTA = Color.FromArgb(28, 5, 0), ROSA = Color.FromArgb(255, 124, 156);

        readonly Opcoes op; readonly Stopwatch relogio = Stopwatch.StartNew(); readonly Instalacao inst;
        Cena cena; Som som; IntPtr dc; Textura marca; Bitmap marcaBmp;
        readonly Dictionary<string, Textura> textos = new Dictionary<string, Textura>(); readonly List<string> ordem = new List<string>();
        List<Botao> botoes = new List<Botao>(); string foco = "", sobre = ""; bool teclado;
        Ato ato; double noAto, agora; int saida = -1; bool cheia, encerrando, abriu, perguntou, finalPedido; int marco; double fimDe = -1, abriuEm, mostrado, confere, falso;
        readonly Quadro q = new Quadro(); readonly float[] banda = new float[8]; string aviso = "";
        bool Existe { get { return op.Anterior != ""; } }

        public Janela(Opcoes o)
        {
            op = o; inst = new Instalacao(o);
            Text = "Instalar o Atlas Studio"; BackColor = Color.FromArgb(5, 4, 4); StartPosition = FormStartPosition.Manual; KeyPreview = true; MinimumSize = new Size(960, 540);
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.Opaque | ControlStyles.UserPaint, true);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (ArgumentException) { }
            if (op.Captura != "") { FormBorderStyle = FormBorderStyle.None; Bounds = new Rectangle(0, 0, 1920, 1080); ShowInTaskbar = false; } else TelaCheia(!op.Janela);
        }

        protected override CreateParams CreateParams { get { CreateParams p = base.CreateParams; p.ClassStyle |= 0x20; return p; } }
        protected override void OnPaint(PaintEventArgs e) { }
        protected override void OnPaintBackground(PaintEventArgs e) { }

        void TelaCheia(bool v)
        {
            cheia = v; Rectangle m = Screen.FromPoint(Cursor.Position).Bounds;
            if (v) { FormBorderStyle = FormBorderStyle.None; Bounds = m; }
            else { FormBorderStyle = FormBorderStyle.Sizable; int l = Math.Min(1280, m.Width - 80), a = l * 9 / 16; ClientSize = new Size(l, a); Location = new Point(m.X + (m.Width - Width) / 2, m.Y + (m.Height - Height) / 2); }
        }

        public int Rodar()
        {
            CreateControl(); dc = GetDC(Handle);
            var p = new Pfd { tam = 40, ver = 1, flags = 0x25, cor = 32, prof = 0 };
            int f = ChoosePixelFormat(dc, ref p); if (f == 0 || !SetPixelFormat(dc, f, ref p)) throw new InvalidOperationException("sem formato de pixel");
            Gl.Iniciar(dc);
            marcaBmp = Recursos.Imagem("marca.png"); marca = new Textura(marcaBmp); cena = new Cena(marcaBmp);
            if (Screen.FromPoint(Cursor.Position).Bounds.Height > 1200) cena.Escala = 1080f / Screen.FromPoint(Cursor.Position).Bounds.Height;
            if (op.Captura != "") return Capturar();
            som = new Som(relogio, op.Atualizar, op.Mudo);
            Show(); Activate(); if (cheia) { TopMost = true; TopMost = false; } // vem para a frente sem ficar preso por cima do resto
            double ini = relogio.Elapsed.TotalSeconds; noAto = ini;
            if (op.Atualizar) { mostrado = 0; Comecar(); }
            double antes = ini; double soma = 0; int n = 0;
            while (saida < 0)
            {
                Application.DoEvents(); if (saida >= 0) break;
                if (WindowState == FormWindowState.Minimized) { System.Threading.Thread.Sleep(60); agora = relogio.Elapsed.TotalSeconds; antes = agora; Passo(0.06); continue; }
                agora = relogio.Elapsed.TotalSeconds; double dt = Math.Min(0.1, agora - antes); if (agora - antes > 0.5) Registro.Anotar("pausa de " + (agora - antes).ToString("0.0") + " s"); antes = agora;
                Passo(dt); Pintar(); SwapBuffers(dc);
                soma += dt; if (++n == 45) { double media = soma / n; soma = 0; n = 0; if (media > 0.024 && cena.Escala > 0.45f) { cena.Escala *= 0.82f; Registro.Anotar("quadro de " + (media * 1000).ToString("0") + " ms, escala " + cena.Escala.ToString("0.00")); } }
            }
            Hide(); som.Dispose(); return saida;
        }

        void Mudar(Ato a) { ato = a; noAto = agora; foco = ""; }
        static float S(double x, double a, double b) { x = Math.Max(0, Math.Min(1, (x - a) / (b - a))); return (float)(x * x * (3 - 2 * x)); }

        void Comecar()
        {
            aviso = ""; op.Pasta = Instalacao.PastaDoAtlas(op.Pasta, op.Subpasta);
            if (op.Simular <= 0)
            {
                if (!Instalacao.AceitaGravar(op.Pasta)) { aviso = "O Windows não deixa gravar nesta pasta. Escolha outra."; if (ato != Ato.Instalando && !op.Atualizar) return; Mudar(Ato.Erro); return; }
                long falta = inst.FaltaEspaco(op.Pasta);
                if (falta > 0) { Registro.Anotar("faltam " + falta + " bytes"); aviso = "Faltam " + (falta / 1073741824.0).ToString("0.0") + " GB livres para instalar. Libere espaço ou escolha outra pasta."; if (ato != Ato.Instalando && !op.Atualizar) return; Mudar(Ato.Erro); return; }
                try { inst.Comecar(); } catch (Exception e) { Registro.Anotar("início: " + e); aviso = "O Windows não deixou o instalador começar."; Mudar(Ato.Erro); return; }
            }
            mostrado = 0; falso = 0; marco = 0; perguntou = false; Mudar(Ato.Instalando);
        }

        void Passo(double dt)
        {
            double t = agora - noAto;
            if (ato == Ato.Abertura && t > (op.Calmo ? 0.6 : 2.6)) Mudar(Ato.Convite);
            if (op.Desistir && ato == Ato.Convite) Desistir();
            if (op.Sozinho && ato == Ato.Convite && t > 1.5) { op.Sozinho = false; Comecar(); }
            if (op.Cair && ato == Ato.Instalando && mostrado > 0.3) { Registro.Anotar("queda de teste"); Environment.Exit(99); }
            if (ato == Ato.Instalando)
            {
                double real; bool pronto;
                if (op.Simular > 0) { falso += dt / op.Simular; real = Math.Min(1, falso); pronto = falso >= 1; }
                else
                {
                    inst.Medir(); real = inst.Progresso; pronto = inst.Estado == Andamento.Pronto;
                    if (inst.Estado == Andamento.Falhou) { aviso = ""; Mudar(Ato.Erro); if (op.Comum) saida = 11; return; }
                    if (agora > confere) { confere = agora + 0.6; if (!perguntou && inst.Perguntou()) { perguntou = true; if (cheia) TelaCheia(false); WindowState = FormWindowState.Minimized; } }
                }
                if ((int)(real * 10) > marco) { marco = (int)(real * 10); Registro.Anotar(marco * 10 + "% · " + (op.Simular > 0 ? "simulado" : inst.Fase)); }
                // O número mostrado persegue o real e nunca passa dele.
                mostrado = Math.Min(real, mostrado + Math.Max(0.02, (real - mostrado) * 3.2) * dt);
                if (pronto && mostrado > 0.999 && !finalPedido) { finalPedido = true; Registro.Anotar("final pedido"); if (som != null) som.PedirFinal(); }
                if (finalPedido && som != null && agora >= som.FinalEm) { fimDe = som.FinalEm; Registro.Anotar("final no ar"); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal; Mudar(Ato.Final); }
            }
            if (ato == Ato.Final)
            {
                double tr = agora - fimDe - 0.5 - (op.Atualizar ? 0 : 2);
                if (!abriu && tr > (op.Atualizar ? 0.7 : 1.3)) { abriu = true; abriuEm = agora; Registro.Anotar("abrindo o Atlas"); inst.AbrirAtlas(); }
                if (abriu && !encerrando && tr > (op.Atualizar ? 1.9 : 3.4) && (inst.AtlasNaTela() || agora - abriuEm > 25)) { encerrando = true; abriuEm = agora; Registro.Anotar("saindo de cena"); }
                if (encerrando && agora - abriuEm > 0.55) saida = 0;
            }
            if (som != null)
            {
                bool vai = ato == Ato.Instalando; float pr = (float)mostrado;
                som.Alvos[0] = ato == Ato.Erro ? 0.35f : 1; som.Alvos[1] = vai ? S(pr, op.Atualizar ? 0 : 0.03, 0.10) : 0; som.Alvos[2] = vai ? S(pr, 0.22, 0.27) : 0; som.Alvos[3] = vai ? S(pr, 0.50, 0.56) : 0;
                som.Espectro(agora, banda);
            }
            string titulo = ato == Ato.Instalando ? (int)Math.Floor(mostrado * 100) + "% · " + (op.Atualizar || Existe ? "Atualizando o Atlas Studio" : "Instalando o Atlas Studio") : ato == Ato.Final ? "Atlas Studio pronto" : "Instalar o Atlas Studio";
            if (Text != titulo) Text = titulo;
        }

        void Montar()
        {
            double t = agora - noAto; float vida = encerrando ? 1 - S(agora - abriuEm, 0, 0.5) : 1;
            q.T = (float)agora; q.Calmo = op.Calmo; q.Curto = op.Atualizar; q.Campo = true; q.Tau = -1; q.Tremor = 0; q.Succao = 0; q.Faisca = 0; q.Batida = 0; q.Frente = 0; q.Progresso = 0;
            for (int i = 0; i < 8; i++) q.Bandas[i] = op.Calmo ? 0.35f : banda[i];
            if (ato == Ato.Abertura) { q.Luz = S(t, 0, 0.7); q.Install = 0; if (!op.Calmo) { q.Faisca = S(t, 0.05, 0.4) * (0.25f + (float)Pulso(t)) * (1 - S(t, 1.9, 2.6)); for (int i = 0; i < 4; i++) q.Ondas[i] = (float)(noAto + 0.5 * (i + 1)) + 10; } }
            else if (ato == Ato.Convite) { q.Luz = 1; q.Install = 0; }
            else if (ato == Ato.Instalando)
            {
                q.Luz = op.Atualizar ? S(t, 0, 0.6) : 1; q.Install = S(t, 0, 1.8); q.Progresso = (float)mostrado; q.Frente = S(t, 0.2, 0.9) * (1 - S(mostrado, 0.985, 1)); q.Batida = op.Calmo ? 0 : banda[0] * S(mostrado, 0.22, 0.3);
                if (!op.Calmo) { q.Ondas[0] = (float)noAto + 10; q.Faisca = 0.9f * (float)Math.Exp(-t * 3.5); }
            }
            else if (ato == Ato.Erro) { q.Luz = 0.45f; q.Install = 1; }
            else
            {
                double s = agora - fimDe; q.Progresso = 1; q.Install = 1; q.Luz = vida;
                if (s < 0.5) { double k = Math.Min(1, s / 0.42); q.Succao = op.Calmo ? 0 : (float)(k * k * (3 - 2 * k)); q.Luz = op.Calmo ? 1 - S(s, 0, 0.5) : 1 - 0.99f * S(s, 0.36, 0.42); q.Faisca = op.Calmo ? 0 : S(s, 0.1, 0.4) * 0.5f; }
                else { q.Tau = (float)(s - 0.5); if (!op.Calmo) q.Tremor = 0.075f * (float)Math.Exp(-q.Tau * 3.2) + (!q.Curto && q.Tau > 2 ? 0.03f * (float)Math.Exp(-(q.Tau - 2) * 6) : 0); }
            }
        }
        static double Pulso(double t) { double a = 0; for (int i = 1; i <= 4; i++) if (t >= i * 0.5) a += Math.Exp(-(t - i * 0.5) * 5); return a; }

        // ---------- textos ----------
        float U { get { return Math.Min(ClientSize.Width / 1920f, ClientSize.Height / 1080f); } }

        Textura Letra(string s, string fonte, float px)
        {
            px = Math.Max(11, px); string k = fonte + "|" + (int)(px * 4) + "|" + s; Textura t;
            if (textos.TryGetValue(k, out t)) return t;
            using (var f = new Font(Recursos.Fonte(fonte), px, FontStyle.Regular, GraphicsUnit.Pixel))
            {
                SizeF z; using (var m = new Bitmap(1, 1)) using (Graphics g = Graphics.FromImage(m)) z = g.MeasureString(s, f, 100000, StringFormat.GenericTypographic);
                using (var b = new Bitmap((int)Math.Ceiling(z.Width) + 8, (int)Math.Ceiling(z.Height) + 4, PixelFormat.Format32bppPArgb))
                {
                    using (Graphics g = Graphics.FromImage(b)) { g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; g.DrawString(s, f, Brushes.White, 4, 2, StringFormat.GenericTypographic); }
                    t = new Textura(b);
                }
            }
            textos[k] = t; ordem.Add(k);
            if (ordem.Count > 160) { textos[ordem[0]].Dispose(); textos.Remove(ordem[0]); ordem.RemoveAt(0); }
            return t;
        }

        /// <summary>Escreve com âncora horizontal (0 esquerda, 0,5 centro, 1 direita) e devolve a largura.</summary>
        float Escrever(string s, string fonte, float px, float x, float y, float anc, Color c, float alfa, float de = 0, float ate = 0, float suave = 0)
        {
            Textura t = Letra(s, fonte, px); cena.Folha(t, (float)Math.Round(x - (t.W - 8) * anc - 4), (float)Math.Round(y), t.W, t.H, c, alfa, de, ate, suave); return t.W - 8;
        }

        Textura Forma(string k, int l, int a, Action<Graphics> pinta)
        {
            k = "forma|" + k + l + "x" + a; Textura t; if (textos.TryGetValue(k, out t)) return t;
            using (var b = new Bitmap(l, a, PixelFormat.Format32bppPArgb)) { using (Graphics g = Graphics.FromImage(b)) { g.SmoothingMode = SmoothingMode.AntiAlias; pinta(g); } t = new Textura(b); }
            textos[k] = t; return t;
        }
        static GraphicsPath Cantos(RectangleF r, float c) { var p = new GraphicsPath(); c = Math.Min(c, r.Height / 2) * 2; p.AddArc(r.X, r.Y, c, c, 180, 90); p.AddArc(r.Right - c, r.Y, c, c, 270, 90); p.AddArc(r.Right - c, r.Bottom - c, c, c, 0, 90); p.AddArc(r.X, r.Bottom - c, c, c, 90, 90); p.CloseFigure(); return p; }

        /// <summary>Penumbra atrás dos textos: garante leitura mesmo com as colunas no máximo.</summary>
        void Sombra(float cx, float cy, float l, float a, float alfa)
        {
            Textura t = Forma("sombra", 256, 256, g => { using (var p = new GraphicsPath()) { p.AddEllipse(0, 0, 256, 256); using (var br = new PathGradientBrush(p) { CenterColor = Color.White, SurroundColors = new[] { Color.Transparent }, FocusScales = new PointF(0.45f, 0.45f) }) g.FillPath(br, p); } });
            cena.Folha(t, cx - l / 2, cy - a / 2, l, a, Color.FromArgb(5, 4, 4), alfa);
        }

        void Desenhar(Botao b)
        {
            RectangleF r = b.Lugar; bool quente = sobre == b.Nome, sel = teclado && foco == b.Nome; float u = U; int l = (int)r.Width, a = (int)r.Height;
            if (b.Cheio)
            {
                Textura brilho = Forma("brilho", l * 2, a * 4, g => { using (var p = new GraphicsPath()) { p.AddEllipse(0, 0, l * 2, a * 4); using (var br = new PathGradientBrush(p) { CenterColor = Color.FromArgb(120, 255, 255, 255), SurroundColors = new[] { Color.Transparent } }) g.FillPath(br, p); } });
                cena.Folha(brilho, r.X - l / 2f, r.Y - a * 1.5f, l * 2, a * 4, VERMELHAO, b.Alfa * (quente ? 0.9f : 0.45f + 0.35f * Math.Min(1, banda[0])));
                Textura fundo = Forma("cheio", l, a, g => { using (GraphicsPath p = Cantos(new RectangleF(0.5f, 0.5f, l - 1, a - 1), 999)) g.FillPath(Brushes.White, p); });
                cena.Folha(fundo, r.X, r.Y, l, a, quente ? Color.FromArgb(255, 115, 82) : VERMELHAO, b.Alfa);
                Textura t = Letra(b.Texto, "titulo", 30 * u); cena.Folha(t, r.X + (l - t.W) / 2f, r.Y + (a - t.H) / 2f, t.W, t.H, TINTA, b.Alfa);
            }
            else if (b.Icone)
            {
                Textura t = Forma(b.Nome + b.Texto, l, a, g => Icone(g, b.Texto, l)); cena.Folha(t, r.X, r.Y, l, a, quente ? MARFIM : SUAVE, b.Alfa);
            }
            else
            {
                Textura t = Letra(b.Texto, "texto", 19 * u); cena.Folha(t, r.X + (l - t.W) / 2f, r.Y + (a - t.H) / 2f, t.W, t.H, quente ? MARFIM : SUAVE, b.Alfa);
                Textura li = Forma("linha", 4, 1, g => g.Clear(Color.White)); cena.Folha(li, r.X + (l - t.W) / 2f + 4, r.Y + (a + t.H) / 2f - 1, t.W - 8, 1, quente ? MARFIM : SUAVE, b.Alfa * 0.55f);
            }
            if (sel) { int m = (int)(7 * u) + 3; Textura an = Forma("foco" + b.Cheio, l + m * 2, a + m * 2, g => { using (GraphicsPath p = Cantos(new RectangleF(1.5f, 1.5f, l + m * 2 - 3, a + m * 2 - 3), b.Cheio ? 999 : 10)) using (var c = new Pen(Color.White, 2.5f)) g.DrawPath(c, p); }); cena.Folha(an, r.X - m, r.Y - m, l + m * 2, a + m * 2, MARFIM, b.Alfa); }
        }

        static void Icone(Graphics g, string qual, float l)
        {
            using (var p = new Pen(Color.White, Math.Max(1.6f, l * 0.055f)) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
            {
                float c = l / 2, k = l * 0.17f;
                if (qual.StartsWith("som"))
                {
                    g.DrawPolygon(p, new[] { new PointF(c - k * 1.5f, c - k * .5f), new PointF(c - k * .8f, c - k * .5f), new PointF(c, c - k * 1.15f), new PointF(c, c + k * 1.15f), new PointF(c - k * .8f, c + k * .5f), new PointF(c - k * 1.5f, c + k * .5f) });
                    if (qual == "som") { g.DrawArc(p, c - k * .4f, c - k * .7f, k * 1.4f, k * 1.4f, -50, 100); g.DrawArc(p, c - k * .9f, c - k * 1.35f, k * 2.7f, k * 2.7f, -50, 100); }
                    else { g.DrawLine(p, c + k * .6f, c - k * .5f, c + k * 1.6f, c + k * .5f); g.DrawLine(p, c + k * 1.6f, c - k * .5f, c + k * .6f, c + k * .5f); }
                }
                else if (qual == "fechar") { g.DrawLine(p, c - k, c - k, c + k, c + k); g.DrawLine(p, c + k, c - k, c - k, c + k); }
                else if (qual == "minimizar") g.DrawLine(p, c - k, c + k * .6f, c + k, c + k * .6f);
                else
                {
                    float s = qual == "reduzir" ? -1 : 1, o = qual == "reduzir" ? k * .35f : k * 1.15f, d = k * .75f * s;
                    foreach (int x in new[] { -1, 1 }) foreach (int y in new[] { -1, 1 }) { g.DrawLine(p, c + x * o, c + y * o, c + x * (o - d), c + y * o); g.DrawLine(p, c + x * o, c + y * o, c + x * o, c + y * (o - d)); }
                }
            }
        }

        void Pintar()
        {
            Montar(); cena.Tamanho(ClientSize.Width, ClientSize.Height); cena.Desenhar(q);
            float u = U, W = ClientSize.Width, H = ClientSize.Height, m = W / 2; double t = agora - noAto; var bs = new List<Botao>();
            if (ato == Ato.Abertura || ato == Ato.Convite)
            {
                double s = ato == Ato.Abertura ? t : t + (op.Calmo ? 0.6 : 2.6); float am = op.Calmo ? S(s, 0, 0.6) : S(s, 0.9, 2.2), a = 330 * u, l = a * cena.RazaoMarca, z = op.Calmo ? 1 : 1.05f - 0.05f * S(s, 0.9, 2.8);
                cena.Folha(marca, m - l * z / 2, 118 * u + (a - a * z) / 2, l * z, a * z, Color.White, am);
                float ab = ato == Ato.Convite ? S(t, 0, 0.5) : 0, y = H - 330 * u;
                if (ab > 0)
                {
                    float lb = 330 * u, hb = 84 * u; bs.Add(new Botao { Nome = "instalar", Texto = Existe ? "Atualizar" : "Instalar", Cheio = true, Lugar = new RectangleF((int)(m - lb / 2), (int)y, (int)lb, (int)hb), Clique = Comecar, Alfa = ab });
                    string sub = Existe ? "Da versão " + op.Anterior + " para a " + op.Versao + ". Seus projetos continuam no lugar." : "Versão " + op.Versao + " · Em " + Encurtar(op.Pasta, 62);
                    Sombra(m, y + hb + 52 * u, 1500 * u, 330 * u, ab * 0.86f);
                    if (aviso != "") Escrever(aviso, "texto", 20 * u, m, y + hb + 28 * u, 0.5f, ROSA, ab); else Escrever(sub, "texto", 20 * u, m, y + hb + 28 * u, 0.5f, MARFIM, ab);
                    if (!Existe || aviso != "") { float lp = Letra("Mudar a pasta", "texto", 19 * u).W + 16 * u; bs.Add(new Botao { Nome = "pasta", Texto = "Mudar a pasta", Lugar = new RectangleF((int)(m - lp / 2), (int)(y + hb + 62 * u), (int)lp, (int)(36 * u)), Clique = Escolher, Alfa = ab }); }
                }
            }
            else if (ato == Ato.Instalando)
            {
                float a = S(t, 0.25, 0.9); string pct = ((int)Math.Floor(mostrado * 100)).ToString(), fase = op.Simular > 0 ? "Montando o estúdio" : inst.Fase;
                if (t < 0.45 && !op.Atualizar) { float am = 1 - S(t, 0, 0.45), al = 330 * u; cena.Folha(marca, m - al * cena.RazaoMarca / 2, 118 * u - 30 * u * (1 - am), al * cena.RazaoMarca, al, Color.White, am); }
                Sombra(m, op.Atualizar ? H * 0.30f : 230 * u, (op.Atualizar ? 1900 : 1300) * u, op.Atualizar ? H * 0.86f : 560 * u, a * (op.Atualizar ? 0.82f : 0.6f));
                if (op.Atualizar)
                {
                    float pv = 104 * u, y = 118 * u, lv = Letra(op.Versao, "titulo", pv).W - 8, seta = 56 * u, la = op.Anterior == "" ? 0 : Letra(op.Anterior, "titulo", pv).W - 8;
                    float x = m - (la + (la > 0 ? seta * 2.2f : 0) + lv) / 2;
                    if (la > 0) { Escrever(op.Anterior, "titulo", pv, x, y, 0, SUAVE, a * 0.45f); Seta(x + la + seta * 0.6f, y + pv * 0.80f, seta, a); x += la + seta * 2.2f; }
                    Textura nova = Letra(op.Versao, "titulo", pv); float re = S(t, 0.7, 1.3); cena.Folha(nova, x - 4, y + (1 - re) * (op.Calmo ? 0 : 26 * u), nova.W, nova.H, MARFIM, re);
                    Escrever(fase + " · " + pct + "%", "texto", 23 * u, m, y + pv * 1.32f, 0.5f, MARFIM, a);
                    Creditos(m, y + pv * 1.32f + 66 * u, H * 0.56f, t, u);
                }
                else
                {
                    float pp = 190 * u, y = 96 * u, lp = Letra(pct, "titulo", pp).W - 8, ls = Letra("%", "titulo", pp * 0.42f).W - 8, x = m - (lp + ls + 8 * u) / 2;
                    Escrever(pct, "titulo", pp, x, y, 0, MARFIM, a); Escrever("%", "titulo", pp * 0.42f, x + lp + 8 * u, y + pp * 0.19f, 0, VERMELHAO, a);
                    Escrever(fase, "texto", 26 * u, m, y + pp * 1.2f, 0.5f, MARFIM, a);
                }
            }
            else if (ato == Ato.Final) PintarFinal(u, W, H, m);
            else
            {
                Escrever("A instalação não terminou", "titulo", 58 * u, m, H * 0.26f, 0.5f, MARFIM, 1);
                Escrever(aviso != "" ? aviso : "Seus projetos não foram alterados. Tente de novo ou siga pelo instalador comum.", "texto", 24 * u, m, H * 0.26f + 92 * u, 0.5f, SUAVE, 1);
                float lb = 380 * u, hb = 84 * u, y = H * 0.26f + 170 * u; bs.Add(new Botao { Nome = "denovo", Texto = "Tentar de novo", Cheio = true, Lugar = new RectangleF((int)(m - lb / 2), (int)y, (int)lb, (int)hb), Clique = Comecar });
                float lc = Letra("Usar o instalador comum", "texto", 19 * u).W + 16 * u; bs.Add(new Botao { Nome = "comum", Texto = "Usar o instalador comum", Lugar = new RectangleF((int)(m - lc / 2), (int)(y + hb + 34 * u), (int)lc, (int)(36 * u)), Clique = delegate { saida = 11; } });
            }
            if (!encerrando)
            {
                float d = Math.Max(34, 52 * u), xi = W - d - 26 * u, yi = 24 * u; Action<string, string, Action> ic = (n, tx, c) => { bs.Add(new Botao { Nome = n, Texto = tx, Icone = true, Lugar = new RectangleF((int)xi, (int)yi, (int)d, (int)d), Clique = c, Alfa = 0.9f }); xi -= d + 6 * u; };
                bool pode = ato == Ato.Convite || ato == Ato.Abertura || ato == Ato.Erro;
                if (pode) ic("fechar", "fechar", Desistir); else if (ato == Ato.Instalando) ic("minimizar", "minimizar", delegate { WindowState = FormWindowState.Minimized; });
                ic("tela", cheia ? "reduzir" : "ampliar", delegate { TelaCheia(!cheia); });
                ic("som", som == null || !som.Mudo ? "som" : "som-mudo", delegate { if (som != null) som.Mudo = !som.Mudo; });
            }
            botoes = bs; foreach (Botao b in bs) Desenhar(b);
        }

        void Seta(float x, float y, float l, float a)
        {
            int n = (int)l + 4; Textura t = Forma("seta", n, n, g => { using (var p = new Pen(Color.White, l * 0.10f) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round }) { float c = n / 2f, e = l * 0.42f; g.DrawLine(p, c - e, c, c + e, c); g.DrawLines(p, new[] { new PointF(c + e * .3f, c - e * .7f), new PointF(c + e, c), new PointF(c + e * .3f, c + e * .7f) }); } });
            cena.Folha(t, x, y - n / 2f, n, n, VERMELHAO, a);
        }

        List<string> linhas; float larguraLinhas;
        void Creditos(float x, float topo, float base_, double t, float u)
        {
            if (Recursos.Novidades.Count == 0) return;
            float px = 27 * u, larg = Math.Min(ClientSize.Width * 0.62f, 980 * u), passo = px * 1.5f;
            if (linhas == null || larguraLinhas != larg)
            {
                linhas = new List<string>(); larguraLinhas = larg;
                using (var f = new Font(Recursos.Fonte("texto"), Math.Max(11, px), FontStyle.Regular, GraphicsUnit.Pixel)) using (var b = new Bitmap(1, 1)) using (Graphics g = Graphics.FromImage(b))
                    foreach (string n in Recursos.Novidades)
                    {
                        string l = "";
                        foreach (string p in n.Split(' ')) { string c = l == "" ? p : l + " " + p; if (l != "" && g.MeasureString(c, f, 100000, StringFormat.GenericTypographic).Width > larg) { linhas.Add(l); l = p; } else l = c; }
                        linhas.Add(l); linhas.Add("");
                    }
            }
            float alt = base_ - topo, total = linhas.Count * passo; bool cabe = total - passo <= alt; float y;
            if (cabe || op.Calmo) y = topo + (cabe ? (alt - total + passo) / 2 : 0); else y = topo + alt * 0.72f - (float)(Math.Max(0, t - 1.0) * 34 * u % (total + alt));
            foreach (string l in linhas) { if (l != "" && y > topo - passo && y < base_) Escrever(l, "texto", px, x, y, 0.5f, MARFIM, S(t, 0.9, 1.7), topo, base_, cabe ? 1 : 46 * u); y += passo; }
        }

        void PintarFinal(float u, float W, float H, float m)
        {
            double tau = agora - fimDe - 0.5, tr = tau - (op.Atualizar ? 0 : 2); float vida = encerrando ? 1 - S(agora - abriuEm, 0, 0.5) : 1;
            if (tau < 0) return;
            RectangleF L = cena.LugarDaMarca(); float am = op.Calmo ? S(tau, 0, 0.8) : S(tr, op.Atualizar ? 0 : -0.06, 0.12), z = op.Calmo ? 1 : 1 + 0.07f * (float)Math.Exp(-Math.Max(0, tr) * 9) * (op.Atualizar ? 2 : 0.25f);
            float l = L.Width * W * z, a = L.Height * H * z, cx = (L.X + L.Width / 2) * W, cy = (L.Y + L.Height / 2) * H;
            cena.Folha(marca, cx - l / 2, cy - a / 2, l, a, Color.White, am * vida);
            float y = (L.Y + L.Height) * H + 54 * u;
            if (op.Atualizar) Escrever("Versão " + op.Versao + " no ar", "titulo", 34 * u, m, y, 0.5f, MARFIM, S(tr, 0.35, 0.9) * vida);
            else Escrever("Toda música merece um filme.", "frase", 54 * u, m, y, 0.5f, MARFIM, S(tr, 0.7, 1.6) * vida);
            if (abriu && !encerrando && agora - abriuEm > 3.5) Escrever("Abrindo o Atlas", "texto", 21 * u, m, H - 90 * u, 0.5f, SUAVE, S(agora - abriuEm, 3.5, 4.2));
        }

        static string Encurtar(string s, int n) { return s.Length <= n ? s : s.Substring(0, 3) + "…" + s.Substring(s.Length - n + 4); }

        // ---------- entrada ----------
        void Escolher()
        {
            using (var d = new FolderBrowserDialog { Description = "Escolha onde instalar o Atlas Studio", SelectedPath = Directory.Exists(op.Pasta) ? op.Pasta : Path.GetDirectoryName(op.Pasta) })
                if (d.ShowDialog(this) == DialogResult.OK) { op.Pasta = Instalacao.PastaDoAtlas(d.SelectedPath, op.Subpasta); aviso = ""; }
        }
        void Desistir() { if (ato == Ato.Erro) saida = 2; else if (ato != Ato.Instalando && ato != Ato.Final) saida = 2; }
        Botao Em(Point p) { foreach (Botao b in botoes) if (b.Lugar.Contains(p) && b.Alfa > 0.3f) return b; return null; }
        protected override void OnMouseMove(MouseEventArgs e) { Botao b = Em(e.Location); sobre = b == null ? "" : b.Nome; Cursor = b == null ? Cursors.Default : Cursors.Hand; teclado = false; }
        protected override void OnMouseLeave(EventArgs e) { sobre = ""; }
        protected override void OnMouseUp(MouseEventArgs e) { Botao b = Em(e.Location); if (e.Button == MouseButtons.Left && b != null) b.Clique(); }
        protected override bool ProcessCmdKey(ref Message msg, Keys k)
        {
            if (k == Keys.Tab || k == (Keys.Tab | Keys.Shift))
            {
                if (botoes.Count > 0) { int i = botoes.FindIndex(b => b.Nome == foco), n = botoes.Count; foco = botoes[k == Keys.Tab ? (i + 1) % n : (i <= 0 ? n - 1 : i - 1)].Nome; teclado = true; }
                return true;
            }
            if (k == Keys.Enter || k == Keys.Space) { Registro.Anotar("tecla " + k); Botao b = botoes.Find(x => x.Nome == foco) ?? botoes.Find(x => x.Cheio); if (b != null && b.Alfa > 0.3f) b.Clique(); return true; }
            if (k == Keys.Escape) { if (ato == Ato.Instalando && cheia) TelaCheia(false); else Desistir(); return true; }
            if (k == Keys.F11) { TelaCheia(!cheia); return true; }
            if (k == Keys.M) { if (som != null) som.Mudo = !som.Mudo; return true; }
            return base.ProcessCmdKey(ref msg, k);
        }
        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (saida >= 0) return;
            e.Cancel = true; if (ato == Ato.Instalando) WindowState = FormWindowState.Minimized; else Desistir();
        }

        // ---------- captura para conferência (não usada no instalador) ----------
        int Capturar()
        {
            Show(); Directory.CreateDirectory(op.Captura); var r = new Random(3);
            Action<string, Ato, double, double> foto = (nome, a, t, p) =>
            {
                ato = a; agora = 20 + t; noAto = 20; mostrado = p; fimDe = 20; encerrando = false; abriu = false;
                for (int k = 0; k < 14; k++)
                {
                    agora = 20 + Math.Max(0, t - (13 - k) / 60.0);
                    for (int i = 0; i < 8; i++) banda[i] = (float)(0.55 + 0.4 * Math.Sin(i * 1.7 + p * 20));
                    Pintar();
                }
                Gl.BindFramebuffer(0x8D40, 0); int w = ClientSize.Width, h = ClientSize.Height;
                using (var b = new Bitmap(w, h, PixelFormat.Format24bppRgb))
                {
                    BitmapData d = b.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format24bppRgb); Gl.glReadPixels(0, 0, w, h, 0x80E0, 0x1401, d.Scan0); b.UnlockBits(d);
                    b.RotateFlip(RotateFlipType.RotateNoneFlipY); b.Save(Path.Combine(op.Captura, nome + ".jpg"), ImageFormat.Jpeg);
                }
            };
            if (!op.Atualizar) { foto("1-abertura", Ato.Abertura, 1.1, 0); foto("2-convite", Ato.Convite, 2, 0); }
            foto("3-instalando-15", Ato.Instalando, 3, 0.15); foto("4-instalando-68", Ato.Instalando, 9, 0.68);
            foto("5-succao", Ato.Final, 0.3, 1); foto("6-explosao", Ato.Final, 0.5 + 0.45, 1); foto("7-formando", Ato.Final, 0.5 + 1.55, 1); foto("8-final", Ato.Final, 0.5 + 4.2, 1); foto("9-erro", Ato.Erro, 2, 0.4);
            uint erro = Gl.glGetError(); Registro.Anotar("captura feita, erro GL " + erro); return erro == 0 ? 0 : 12;
        }
    }
}
