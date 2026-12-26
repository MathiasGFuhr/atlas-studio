// OpenGL 3.3 mínimo: só as funções que o palco usa, sem biblioteca externa.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

namespace AtlasPalco
{
    static class Gl
    {
        const string DLL = "opengl32.dll";
        [DllImport(DLL)] static extern IntPtr wglCreateContext(IntPtr dc);
        [DllImport(DLL)] static extern bool wglMakeCurrent(IntPtr dc, IntPtr rc);
        [DllImport(DLL)] static extern bool wglDeleteContext(IntPtr rc);
        [DllImport(DLL, CharSet = CharSet.Ansi)] static extern IntPtr wglGetProcAddress(string nome);
        [DllImport(DLL)] public static extern void glEnable(uint k);
        [DllImport(DLL)] public static extern void glDisable(uint k);
        [DllImport(DLL)] public static extern void glBlendFunc(uint s, uint d);
        [DllImport(DLL)] public static extern void glClearColor(float r, float g, float b, float a);
        [DllImport(DLL)] public static extern void glClear(uint m);
        [DllImport(DLL)] public static extern void glViewport(int x, int y, int w, int h);
        [DllImport(DLL)] public static extern void glDrawArrays(uint m, int f, int n);
        [DllImport(DLL)] public static extern void glDepthMask(byte v);
        [DllImport(DLL)] public static extern void glGenTextures(int n, out uint t);
        [DllImport(DLL)] public static extern void glDeleteTextures(int n, ref uint t);
        [DllImport(DLL)] public static extern void glBindTexture(uint k, uint t);
        [DllImport(DLL)] public static extern void glTexParameteri(uint k, uint p, int v);
        [DllImport(DLL)] public static extern void glTexImage2D(uint k, int l, int i, int w, int h, int b, uint f, uint t, IntPtr d);
        [DllImport(DLL)] public static extern void glReadPixels(int x, int y, int w, int h, uint f, uint t, IntPtr d);
        [DllImport(DLL)] public static extern uint glGetError();
        [DllImport(DLL)] public static extern IntPtr glGetString(uint n);

        public delegate void DU(uint a);
        public delegate uint RU();
        public delegate uint RUU(uint a);
        public delegate void DUU(uint a, uint b);
        public delegate void DNO(int n, out uint o);
        public delegate void DNR(int n, ref uint o);
        public delegate void DSrc(uint s, int n, string[] t, int[] l);
        public delegate void DIv(uint s, uint p, out int v);
        public delegate void DLog(uint s, int n, out int l, StringBuilder b);
        public delegate int DLoc(uint p, string n);
        public delegate void D1i(int l, int a);
        public delegate void D2i(int l, int a, int b);
        public delegate void D1f(int l, float a);
        public delegate void D2f(int l, float a, float b);
        public delegate void D3f(int l, float a, float b, float c);
        public delegate void D4f(int l, float a, float b, float c, float d);
        public delegate void DFv(int l, int n, float[] v);
        public delegate void DMat(int l, int n, byte t, float[] v);
        public delegate void DData(uint k, IntPtr n, float[] d, uint u);
        public delegate void DPtr(uint i, int s, uint t, byte n, int st, IntPtr o);
        public delegate void DInst(uint m, int f, int n, int c);
        public delegate void DFbt(uint k, uint a, uint t, uint tex, int l);
        public delegate void DRbs(uint k, uint f, int w, int h);
        public delegate void DFbr(uint k, uint a, uint r, uint b);
        public delegate void DBlendCor(float r, float g, float b, float a);
        delegate IntPtr DCtx(IntPtr dc, IntPtr s, int[] a);
        delegate bool DSwap(int n);

        public static RUU CreateShader; public static RU CreateProgram; public static DSrc ShaderSource;
        public static DU CompileShader, LinkProgram, UseProgram, ActiveTexture, BindVertexArray, EnableVertexAttribArray, DeleteProgram;
        public static DUU AttachShader, BindBuffer, BindFramebuffer, BindRenderbuffer;
        public static DIv GetShaderiv, GetProgramiv; public static DLog GetShaderInfoLog, GetProgramInfoLog;
        public static DLoc GetUniformLocation; public static D1i Uniform1i; public static D2i Uniform2i;
        public static D1f Uniform1f; public static D2f Uniform2f; public static D3f Uniform3f; public static D4f Uniform4f;
        public static DFv Uniform1fv; public static DMat UniformMatrix4fv;
        public static DNO GenBuffers, GenVertexArrays, GenFramebuffers, GenRenderbuffers;
        public static DNR DeleteBuffers, DeleteFramebuffers, DeleteRenderbuffers;
        public static DData BufferData; public static DPtr VertexAttribPointer; public static DInst DrawArraysInstanced;
        public static DFbt FramebufferTexture2D; public static DRbs RenderbufferStorage; public static DFbr FramebufferRenderbuffer;
        public static RUU CheckFramebufferStatus; public static DBlendCor BlendColor;

        static IntPtr contexto;

        static T F<T>(string nome) where T : class
        {
            IntPtr p = wglGetProcAddress(nome);
            long v = p.ToInt64();
            if (v >= -1 && v <= 3) throw new InvalidOperationException("OpenGL sem " + nome);
            return Marshal.GetDelegateForFunctionPointer(p, typeof(T)) as T;
        }

        public static void Iniciar(IntPtr dc)
        {
            IntPtr velho = wglCreateContext(dc);
            if (velho == IntPtr.Zero || !wglMakeCurrent(dc, velho)) throw new InvalidOperationException("sem contexto OpenGL");
            DCtx criar = F<DCtx>("wglCreateContextAttribsARB");
            contexto = criar(dc, IntPtr.Zero, new int[] { 0x2091, 3, 0x2092, 3, 0x9126, 1, 0 });
            if (contexto == IntPtr.Zero) throw new InvalidOperationException("OpenGL 3.3 indisponível");
            wglMakeCurrent(dc, contexto);
            wglDeleteContext(velho);
            CreateShader = F<RUU>("glCreateShader"); CreateProgram = F<RU>("glCreateProgram"); ShaderSource = F<DSrc>("glShaderSource");
            CompileShader = F<DU>("glCompileShader"); LinkProgram = F<DU>("glLinkProgram"); UseProgram = F<DU>("glUseProgram"); DeleteProgram = F<DU>("glDeleteProgram");
            ActiveTexture = F<DU>("glActiveTexture"); BindVertexArray = F<DU>("glBindVertexArray"); EnableVertexAttribArray = F<DU>("glEnableVertexAttribArray");
            AttachShader = F<DUU>("glAttachShader"); BindBuffer = F<DUU>("glBindBuffer"); BindFramebuffer = F<DUU>("glBindFramebuffer"); BindRenderbuffer = F<DUU>("glBindRenderbuffer");
            GetShaderiv = F<DIv>("glGetShaderiv"); GetProgramiv = F<DIv>("glGetProgramiv"); GetShaderInfoLog = F<DLog>("glGetShaderInfoLog"); GetProgramInfoLog = F<DLog>("glGetProgramInfoLog");
            GetUniformLocation = F<DLoc>("glGetUniformLocation"); Uniform1i = F<D1i>("glUniform1i"); Uniform2i = F<D2i>("glUniform2i");
            Uniform1f = F<D1f>("glUniform1f"); Uniform2f = F<D2f>("glUniform2f"); Uniform3f = F<D3f>("glUniform3f"); Uniform4f = F<D4f>("glUniform4f");
            Uniform1fv = F<DFv>("glUniform1fv"); UniformMatrix4fv = F<DMat>("glUniformMatrix4fv");
            GenBuffers = F<DNO>("glGenBuffers"); GenVertexArrays = F<DNO>("glGenVertexArrays"); GenFramebuffers = F<DNO>("glGenFramebuffers"); GenRenderbuffers = F<DNO>("glGenRenderbuffers");
            DeleteBuffers = F<DNR>("glDeleteBuffers"); DeleteFramebuffers = F<DNR>("glDeleteFramebuffers"); DeleteRenderbuffers = F<DNR>("glDeleteRenderbuffers");
            BufferData = F<DData>("glBufferData"); VertexAttribPointer = F<DPtr>("glVertexAttribPointer"); DrawArraysInstanced = F<DInst>("glDrawArraysInstanced");
            FramebufferTexture2D = F<DFbt>("glFramebufferTexture2D"); RenderbufferStorage = F<DRbs>("glRenderbufferStorage"); FramebufferRenderbuffer = F<DFbr>("glFramebufferRenderbuffer");
            CheckFramebufferStatus = F<RUU>("glCheckFramebufferStatus"); BlendColor = F<DBlendCor>("glBlendColor");
            try { F<DSwap>("wglSwapIntervalEXT")(1); } catch (InvalidOperationException) { }
            string gpu = Marshal.PtrToStringAnsi(glGetString(0x1F01)) ?? "";
            Registro.Anotar("gpu " + gpu);
            // Desenho por software não segura a cena: melhor o assistente comum.
            if (gpu.IndexOf("GDI Generic", StringComparison.OrdinalIgnoreCase) >= 0 || gpu.IndexOf("llvmpipe", StringComparison.OrdinalIgnoreCase) >= 0) throw new InvalidOperationException("sem aceleração: " + gpu);
        }
    }

    sealed class Programa3D
    {
        readonly uint id; readonly Dictionary<string, int> locais = new Dictionary<string, int>(); int unidade;
        public Programa3D(string vs, string fs)
        {
            id = Gl.CreateProgram();
            Anexar(0x8B31, vs); Anexar(0x8B30, fs);
            Gl.LinkProgram(id);
            int ok; Gl.GetProgramiv(id, 0x8B82, out ok);
            if (ok == 0) { var b = new StringBuilder(4096); int l; Gl.GetProgramInfoLog(id, 4096, out l, b); throw new InvalidOperationException(vs + "/" + fs + ": " + b); }
        }
        void Anexar(uint tipo, string nome)
        {
            uint s = Gl.CreateShader(tipo);
            Gl.ShaderSource(s, 1, new[] { Recursos.Sombra(nome) }, null);
            Gl.CompileShader(s);
            int ok; Gl.GetShaderiv(s, 0x8B81, out ok);
            if (ok == 0) { var b = new StringBuilder(4096); int l; Gl.GetShaderInfoLog(s, 4096, out l, b); throw new InvalidOperationException(nome + ": " + b); }
            Gl.AttachShader(id, s);
        }
        int L(string n) { int v; if (!locais.TryGetValue(n, out v)) locais[n] = v = Gl.GetUniformLocation(id, n); return v; }
        public Programa3D Usar() { Gl.UseProgram(id); unidade = 0; return this; }
        public Programa3D F(string n, float a) { Gl.Uniform1f(L(n), a); return this; }
        public Programa3D F(string n, float a, float b) { Gl.Uniform2f(L(n), a, b); return this; }
        public Programa3D F(string n, float a, float b, float c) { Gl.Uniform3f(L(n), a, b, c); return this; }
        public Programa3D F(string n, float a, float b, float c, float d) { Gl.Uniform4f(L(n), a, b, c, d); return this; }
        public Programa3D I(string n, int a, int b) { Gl.Uniform2i(L(n), a, b); return this; }
        public Programa3D V(string n, float[] v) { Gl.Uniform1fv(L(n), v.Length, v); return this; }
        public Programa3D M(string n, float[] m) { Gl.UniformMatrix4fv(L(n), 1, 0, m); return this; }
        public Programa3D T(string n, uint tex)
        {
            Gl.ActiveTexture((uint)(0x84C0 + unidade)); Gl.glBindTexture(0x0DE1, tex); Gl.Uniform1i(L(n), unidade++); Gl.ActiveTexture(0x84C0); return this;
        }
    }

    sealed class Alvo : IDisposable
    {
        public uint Tex, Fb; uint rb; public readonly int W, H;
        public Alvo(int w, int h, bool fundo)
        {
            W = Math.Max(2, w); H = Math.Max(2, h);
            Gl.glGenTextures(1, out Tex); Gl.glBindTexture(0x0DE1, Tex);
            Gl.glTexImage2D(0x0DE1, 0, 0x881A, W, H, 0, 0x1908, 0x1406, IntPtr.Zero);
            Textura.Suave();
            Gl.GenFramebuffers(1, out Fb); Gl.BindFramebuffer(0x8D40, Fb);
            Gl.FramebufferTexture2D(0x8D40, 0x8CE0, 0x0DE1, Tex, 0);
            if (fundo)
            {
                Gl.GenRenderbuffers(1, out rb); Gl.BindRenderbuffer(0x8D41, rb);
                Gl.RenderbufferStorage(0x8D41, 0x81A6, W, H); Gl.FramebufferRenderbuffer(0x8D40, 0x8D00, 0x8D41, rb);
            }
            if (Gl.CheckFramebufferStatus(0x8D40) != 0x8CD5) throw new InvalidOperationException("GPU sem alvo em ponto flutuante");
            Gl.glClearColor(0, 0, 0, 1); Gl.glClear(0x4000);
        }
        public void Dispose()
        {
            Gl.DeleteFramebuffers(1, ref Fb); Gl.glDeleteTextures(1, ref Tex); if (rb != 0) Gl.DeleteRenderbuffers(1, ref rb);
        }
    }

    sealed class Textura : IDisposable
    {
        public uint Id; public readonly int W, H;
        public static void Suave()
        {
            Gl.glTexParameteri(0x0DE1, 0x2801, 0x2601); Gl.glTexParameteri(0x0DE1, 0x2800, 0x2601);
            Gl.glTexParameteri(0x0DE1, 0x2802, 0x812F); Gl.glTexParameteri(0x0DE1, 0x2803, 0x812F);
        }
        public Textura(Bitmap b)
        {
            W = b.Width; H = b.Height;
            Gl.glGenTextures(1, out Id); Gl.glBindTexture(0x0DE1, Id);
            BitmapData d = b.LockBits(new Rectangle(0, 0, W, H), ImageLockMode.ReadOnly, PixelFormat.Format32bppPArgb);
            Gl.glTexImage2D(0x0DE1, 0, 0x8058, W, H, 0, 0x80E1, 0x1401, d.Scan0);
            b.UnlockBits(d); Suave();
        }
        public void Dispose() { Gl.glDeleteTextures(1, ref Id); }
    }
}
