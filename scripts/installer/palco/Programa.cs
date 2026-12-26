// Palco do instalador do Atlas Studio. Contrato com build/installer.nsh:
//   sai com 0 quando instalou, 2 quando a pessoa desistiu; qualquer outro código devolve a vez ao assistente comum.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Instalador do Atlas Studio")]
[assembly: AssemblyProduct("Atlas Studio")]

namespace AtlasPalco
{
    sealed class Opcoes
    {
        public string Instalador = "", Versao = "", Pasta = "", Subpasta = "Atlas Studio", Exe = "Atlas Studio.exe", Anterior = "", Ipc = "", Captura = "";
        public bool Atualizar, NaoAbrir, Calmo, Mudo, Janela, Sozinho, Cair, Comum, Desistir; public double Simular;

        public static Opcoes Ler(string[] a)
        {
            var o = new Opcoes(); var v = new Dictionary<string, string>();
            for (int i = 0; i < a.Length; i++)
                if (a[i].StartsWith("--"))
                {
                    bool tem = i + 1 < a.Length && !a[i + 1].StartsWith("--");
                    v[a[i].Substring(2)] = tem ? a[++i] : "";
                }
            Func<string, string, string> t = (k, d) => v.ContainsKey(k) && v[k] != "" ? v[k] : d;
            o.Instalador = t("instalador", ""); o.Versao = t("versao", "0.0.0"); o.Pasta = t("pasta", ""); o.Subpasta = t("subpasta", o.Subpasta);
            o.Exe = t("exe", o.Exe); o.Anterior = t("anterior", ""); o.Ipc = t("ipc", Path.GetTempPath()); o.Captura = t("captura", "");
            o.Atualizar = v.ContainsKey("atualizar");
            double s; if (double.TryParse(t("simular", ""), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out s)) o.Simular = s;
            // Só para testar o instalador inteiro: ATLAS_PALCO_TESTE="mudo janela nao-abrir sozinho cair comum desistir".
            foreach (string x in (Environment.GetEnvironmentVariable("ATLAS_PALCO_TESTE") ?? "").Split(' ')) if (x != "") v[x] = "";
            o.Janela = v.ContainsKey("janela"); o.NaoAbrir = v.ContainsKey("nao-abrir"); o.Sozinho = v.ContainsKey("sozinho"); o.Cair = v.ContainsKey("cair"); o.Comum = v.ContainsKey("comum"); o.Desistir = v.ContainsKey("desistir");
            bool anima = true; SystemParametersInfo(0x1042, 0, ref anima, 0);
            o.Calmo = !anima || v.ContainsKey("calmo"); o.Mudo = v.ContainsKey("mudo") || o.Captura != "";
            if (o.Pasta == "") o.Pasta = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", o.Subpasta);
            return o;
        }
        [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool SystemParametersInfo(int a, int b, ref bool c, int d);
    }

    static class Registro
    {
        static string arquivo;
        public static void Abrir(string pasta) { arquivo = Path.Combine(pasta, "palco.log"); }
        public static void Anotar(string t)
        {
            if (arquivo == null) return;
            try { lock (typeof(Registro)) File.AppendAllText(arquivo, DateTime.Now.ToString("HH:mm:ss.fff ") + t + "\r\n", Encoding.UTF8); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }

    static class Recursos
    {
        static Dictionary<string, string> sombras;
        public static long TamanhoInstalado = 1; public static List<string> Novidades = new List<string>();

        static Stream Abrir(string n)
        {
            Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(n);
            if (s == null) throw new InvalidOperationException("recurso ausente: " + n);
            return s;
        }
        static byte[] Bytes(string n) { using (Stream s = Abrir(n)) { var b = new byte[s.Length]; int i = 0, k; while (i < b.Length && (k = s.Read(b, i, b.Length - i)) > 0) i += k; return b; } }
        public static Bitmap Imagem(string n) { using (Stream s = Abrir(n)) using (var b = new Bitmap(s)) return new Bitmap(b); }

        public static void Carregar()
        {
            sombras = new Dictionary<string, string>();
            foreach (string p in Encoding.UTF8.GetString(Bytes("sombras.txt")).Split(new[] { "\n=== " }, StringSplitOptions.RemoveEmptyEntries))
            {
                int k = p.IndexOf('\n'); sombras[p.Substring(0, k).Replace("=== ", "").Trim()] = p.Substring(k + 1);
            }
            foreach (string l in Encoding.UTF8.GetString(Bytes("dados.txt")).Replace("\r", "").Split('\n'))
            {
                if (l.StartsWith("tamanho=")) TamanhoInstalado = Math.Max(1, long.Parse(l.Substring(8)));
                if (l.StartsWith("novidade=")) Novidades.Add(l.Substring(9));
            }
        }
        public static string Sombra(string n) { return sombras[n]; }

        public static short[] Onda(string n)
        {
            byte[] b = Bytes(n + ".wav"); int i = 12;
            while (Encoding.ASCII.GetString(b, i, 4) != "data") i += 8 + BitConverter.ToInt32(b, i + 4);
            var s = new short[BitConverter.ToInt32(b, i + 4) / 2]; Buffer.BlockCopy(b, i + 8, s, 0, s.Length * 2); return s;
        }

        // Uma coleção por arquivo: o GDI+ não garante a ordem nem o nome dentro de uma coleção só.
        static readonly List<System.Drawing.Text.PrivateFontCollection> colecoes = new List<System.Drawing.Text.PrivateFontCollection>();
        static readonly Dictionary<string, FontFamily> familias = new Dictionary<string, FontFamily>();
        public static FontFamily Fonte(string n)
        {
            FontFamily f;
            if (familias.TryGetValue(n, out f)) return f;
            byte[] b = Bytes(n + ".ttf"); IntPtr p = Marshal.AllocCoTaskMem(b.Length); Marshal.Copy(b, 0, p, b.Length); // o GDI+ usa esta memória até o fim
            var c = new System.Drawing.Text.PrivateFontCollection(); c.AddMemoryFont(p, b.Length); colecoes.Add(c);
            return familias[n] = c.Families[0];
        }
    }

    static class Programa
    {
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
        [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint f);

        [STAThread]
        static int Main(string[] args)
        {
            Opcoes o = Opcoes.Ler(args);
            Registro.Abrir(o.Ipc);
            bool novo;
            using (var unico = new Mutex(true, "Local\\AtlasPalco-" + o.Subpasta, out novo))
            {
                if (!novo && o.Captura == "") return 2;
                try
                {
                    SetProcessDPIAware(); SetThreadExecutionState(0x80000003);
                    Application.EnableVisualStyles();
                    Recursos.Carregar();
                    using (var j = new Janela(o)) return j.Rodar();
                }
                catch (Exception e) { Registro.Anotar("falha: " + e); return 10; }
            }
        }
    }
}
