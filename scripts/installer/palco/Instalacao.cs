// Roda o instalador NSIS de verdade, em silêncio, e mede quanto ele já gravou.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

namespace AtlasPalco
{
    enum Andamento { Parado, Rodando, Pronto, Falhou }

    sealed class Instalacao
    {
        [StructLayout(LayoutKind.Sequential)] struct Io { public ulong opL, opG, opO, lidos, gravados, outros; }
        [DllImport("kernel32.dll")] static extern bool GetProcessIoCounters(IntPtr h, out Io c);
        delegate bool PorJanela(IntPtr h, IntPtr p);
        [DllImport("user32.dll")] static extern bool EnumWindows(PorJanela f, IntPtr p);
        [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);

        readonly Opcoes op; Process filho; double maximo; long gravados;
        public Andamento Estado { get; private set; }
        /// <summary>De 0 a 1, em bytes gravados. Só chega a 1 quando o instalador termina com sucesso.</summary>
        public double Progresso { get { return Estado == Andamento.Pronto ? 1 : maximo; } }
        public int Codigo { get; private set; }

        public Instalacao(Opcoes o) { op = o; }

        // O instalador grava o pacote, extrai, copia para a pasta final e guarda uma cópia de si para as próximas atualizações.
        long Pacote { get { try { return new FileInfo(op.Instalador).Length; } catch (IOException) { return 200000000; } } }
        double Esperado { get { return 2.0 * Pacote + 2.0 * Recursos.TamanhoInstalado; } }

        public string Fase
        {
            get
            {
                if (Estado == Andamento.Pronto) return "Tudo pronto";
                if (gravados < 2000000) return File.Exists(Path.Combine(op.Ipc, "fechando")) ? (op.Atualizar ? "Trocando a versão anterior" : "Preparando a sua pasta") : "Preparando";
                double p = Pacote, u = Recursos.TamanhoInstalado;
                if (gravados < p * 0.98) return "Abrindo o pacote";
                if (gravados < p + u * 0.98) return "Montando o estúdio";
                if (gravados < p + 2 * u * 0.98) return "Colocando tudo no lugar";
                return "Criando os atalhos";
            }
        }

        /// <summary>Espaço que falta, em bytes, ou 0. A extração usa a pasta temporária e depois a pasta final.</summary>
        public long FaltaEspaco(string pasta)
        {
            try
            {
                long u = Recursos.TamanhoInstalado, folga = 200L << 20;
                string rt = Path.GetPathRoot(Path.GetTempPath()), rp = Path.GetPathRoot(Path.GetFullPath(pasta));
                long lt = new DriveInfo(rt).AvailableFreeSpace, lp = new DriveInfo(rp).AvailableFreeSpace;
                if (string.Equals(rt, rp, StringComparison.OrdinalIgnoreCase)) return Math.Max(0, 2 * u + 2 * Pacote + folga - lt);
                return Math.Max(Math.Max(0, u + 2 * Pacote + folga - lt), u + folga - lp);
            }
            catch (Exception e) { Registro.Anotar("espaço: " + e.Message); return 0; }
        }

        /// <summary>Confere se dá para gravar na pasta, sem deixar rastro.</summary>
        public static bool AceitaGravar(string pasta)
        {
            try
            {
                bool existia = Directory.Exists(pasta); Directory.CreateDirectory(pasta);
                string f = Path.Combine(pasta, "atlas-" + Guid.NewGuid().ToString("N") + ".tmp"); File.WriteAllText(f, ""); File.Delete(f);
                if (!existia) Directory.Delete(pasta);
                return true;
            }
            catch (Exception e) { Registro.Anotar("gravar em " + pasta + ": " + e.Message); return false; }
        }

        /// <summary>A desinstalação apaga a pasta inteira, então a pasta final precisa ser só do Atlas.</summary>
        public static string PastaDoAtlas(string pasta, string sub)
        {
            pasta = Path.GetFullPath(pasta).TrimEnd('\\');
            return pasta.IndexOf(sub, StringComparison.OrdinalIgnoreCase) >= 0 ? pasta : Path.Combine(pasta + "\\", sub);
        }

        public void Comecar()
        {
            maximo = 0; gravados = 0;
            foreach (string f in new[] { "filho", "fechando", "pronto" }) File.Delete(Path.Combine(op.Ipc, f));
            // /D precisa ser o último e não aceita aspas: regra do NSIS.
            string args = "/S /currentuser " + (op.Atualizar ? "--updated " : "") + "--palco=\"" + op.Ipc + "\" /D=" + op.Pasta;
            Registro.Anotar("instalando: " + args);
            filho = Process.Start(new ProcessStartInfo(op.Instalador, args) { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
            File.WriteAllText(Path.Combine(op.Ipc, "filho"), filho.Id.ToString());
            Estado = Andamento.Rodando;
        }

        public void Medir()
        {
            if (Estado != Andamento.Rodando) return;
            Io c;
            if (!filho.HasExited && GetProcessIoCounters(filho.Handle, out c)) gravados = (long)c.gravados;
            maximo = Math.Max(maximo, Math.Min(0.99, gravados / Esperado));
            if (!filho.HasExited) return;
            Codigo = filho.ExitCode;
            // Em silêncio o NSIS devolve 0 até quando não conseguiu copiar: só o executável no lugar confirma.
            bool ok = Codigo == 0 && File.Exists(Path.Combine(op.Ipc, "pronto")) && File.Exists(Path.Combine(op.Pasta, op.Exe));
            Registro.Anotar("instalador saiu com " + Codigo + ", gravou " + gravados + " de " + (long)Esperado + (ok ? ", pronto" : ", sem confirmação"));
            Estado = ok ? Andamento.Pronto : Andamento.Falhou;
        }

        /// <summary>Se o instalador abriu uma pergunta, traz a janela dele para a frente.</summary>
        public bool Perguntou()
        {
            if (Estado != Andamento.Rodando) return false;
            int alvo = filho.Id; IntPtr achada = IntPtr.Zero;
            EnumWindows(delegate(IntPtr h, IntPtr p) { int pid; GetWindowThreadProcessId(h, out pid); if (pid == alvo && IsWindowVisible(h)) { achada = h; return false; } return true; }, IntPtr.Zero);
            if (achada == IntPtr.Zero) return false;
            SetForegroundWindow(achada);
            return true;
        }

        volatile Process app; volatile bool chamado;
        /// <summary>Em outro fio: na primeira abertura o antivírus pode segurar a chamada por vários segundos.</summary>
        public void AbrirAtlas() { System.Threading.ThreadPool.QueueUserWorkItem(delegate { Abrir(); chamado = true; }); }

        void Abrir()
        {
            string exe = Path.Combine(op.Pasta, op.Exe);
            if (op.NaoAbrir) { Registro.Anotar("não abriu (teste): " + exe + " existe=" + File.Exists(exe)); return; }
            try
            {
                bool admin = new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);
                // Pelo Explorer o Atlas abre como o usuário comum, mesmo com o instalador elevado.
                if (admin) Process.Start("explorer.exe", "\"" + exe + "\"");
                else app = Process.Start(new ProcessStartInfo(exe, op.Atualizar ? "--updated" : "") { UseShellExecute = false, WorkingDirectory = op.Pasta });
                Registro.Anotar("abriu " + exe);
            }
            catch (Exception e) { Registro.Anotar("abrir: " + e.Message); }
        }

        public bool AtlasNaTela()
        {
            if (!chamado) return false;
            if (op.NaoAbrir) return true;
            try
            {
                if (app != null) { app.Refresh(); return app.HasExited || app.MainWindowHandle != IntPtr.Zero; }
                foreach (Process p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(op.Exe))) if (p.MainWindowHandle != IntPtr.Zero) return true;
            }
            catch (InvalidOperationException) { }
            return false;
        }
    }
}
