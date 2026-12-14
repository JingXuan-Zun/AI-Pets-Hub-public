// AI Pets Hub system helper (2026-12-08, user): a small Windows service running as SYSTEM for
// things a normal program cannot do. First job: unlock the locked screen with the password the
// user saved in Settings. The password never passes through the chat or the model: the app hands
// it to this service once, the service keeps it encrypted (DPAPI under SYSTEM, a SYSTEM-only file)
// and types it on the lock screen when asked.
//
// Modes:
//   --service   run by the Service Control Manager; serves the pipe below.
//   --type H    started by the service on the lock-screen desktop; reads the password from the
//               inherited pipe handle H and types it, then Enter.
//   --console   the pipe server without the service wrapper (testing).
//
// Pipe \\.\pipe\ai-pets-hub-system-helper, one JSON line in, one JSON line out. Only SYSTEM and the
// Windows account that installed it may connect (owner.sid next to the exe). Requests:
//   {"op":"status"}                       -> {"ok":true,"version":1,"locked":bool,"hasPassword":bool}
//   {"op":"set-password","password":"…"}  -> {"ok":true}
//   {"op":"clear-password"}               -> {"ok":true}
//   {"op":"unlock"}                       -> {"ok":bool,"reason":"unlocked|not-locked|no-password|still-locked|failed"}

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace AIPetsHub
{
    public static class Helper
    {
        public const int Version = 1;
        public const string PipeName = "ai-pets-hub-system-helper";
        public const string ServiceName = "AIPetsHubSystemHelper";
        static readonly byte[] Entropy = Encoding.UTF8.GetBytes("ai-pets-hub-unlock-v1");
        static string Dir { get { return Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName); } }
        static string SecretFile { get { return Path.Combine(Dir, "unlock.bin"); } }
        static string OwnerFile { get { return Path.Combine(Dir, "owner.sid"); } }
        static readonly object UnlockGate = new object();

        public static int Main(string[] args)
        {
            string mode = args.Length > 0 ? args[0] : "";
            if (mode == "--service") { ServiceBase.Run(new HelperService()); return 0; }
            if (mode == "--type" && args.Length > 1) return TypePassword(args[1]);
            if (mode == "--console") { Serve(new ManualResetEvent(false)); return 0; }
            Console.WriteLine("AI Pets Hub system helper. Installed and run as a Windows service by the app.");
            return 1;
        }

        // ---------- pipe server ----------

        public static void Serve(ManualResetEvent stop)
        {
            // A new listening instance is opened as soon as one connects, so a client never finds the
            // pipe missing while another request is being handled.
            while (!stop.WaitOne(0))
            {
                NamedPipeServerStream pipe = null;
                try
                {
                    pipe = CreatePipe();
                    var connected = pipe.BeginWaitForConnection(null, null);
                    if (WaitHandle.WaitAny(new[] { connected.AsyncWaitHandle, stop }) == 1) { pipe.Dispose(); return; }
                    pipe.EndWaitForConnection(connected);
                    var client = pipe;
                    pipe = null;
                    ThreadPool.QueueUserWorkItem(_ => { try { HandleClient(client); } catch (Exception error) { Log("client error: " + error.Message); } finally { client.Dispose(); } });
                }
                catch (Exception error) { if (pipe != null) pipe.Dispose(); Log("pipe error: " + error.Message); Thread.Sleep(500); }
            }
        }

        static NamedPipeServerStream CreatePipe()
        {
            var security = new PipeSecurity();
            security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
            // The creator (SYSTEM as a service) needs full control to open further instances.
            security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
            string owner = File.Exists(OwnerFile) ? File.ReadAllText(OwnerFile).Trim() : "";
            if (owner.StartsWith("S-1-")) security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(owner), PipeAccessRights.ReadWrite, AccessControlType.Allow));
            return new NamedPipeServerStream(PipeName, PipeDirection.InOut, 8, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 4096, 4096, security);
        }

        static void HandleClient(NamedPipeServerStream pipe)
        {
            var reader = new StreamReader(pipe, new UTF8Encoding(false));
            var writer = new StreamWriter(pipe, new UTF8Encoding(false)) { AutoFlush = true };
            string line = reader.ReadLine();
            if (line == null) return;
            var json = new JavaScriptSerializer();
            Dictionary<string, object> request;
            try { request = json.Deserialize<Dictionary<string, object>>(line); }
            catch { writer.WriteLine("{\"ok\":false,\"reason\":\"bad-request\"}"); return; }
            object reply = Handle(request);
            writer.WriteLine(json.Serialize(reply));
            try { pipe.WaitForPipeDrain(); } catch { }
        }

        static object Handle(Dictionary<string, object> request)
        {
            string op = request.ContainsKey("op") ? Convert.ToString(request["op"]) : "";
            switch (op)
            {
                case "status":
                    return new Dictionary<string, object> { { "ok", true }, { "version", Version }, { "locked", IsLocked() }, { "hasPassword", File.Exists(SecretFile) } };
                case "set-password":
                    {
                        string password = request.ContainsKey("password") ? Convert.ToString(request["password"]) : "";
                        if (string.IsNullOrEmpty(password) || password.Length > 256) return Fail("bad-password");
                        SavePassword(password);
                        Log("password saved");
                        return new Dictionary<string, object> { { "ok", true } };
                    }
                case "clear-password":
                    if (File.Exists(SecretFile)) File.Delete(SecretFile);
                    Log("password cleared");
                    return new Dictionary<string, object> { { "ok", true } };
                case "unlock":
                    lock (UnlockGate) return Unlock();
                default:
                    return Fail("unknown-op");
            }
        }

        static Dictionary<string, object> Fail(string reason) { return new Dictionary<string, object> { { "ok", false }, { "reason", reason } }; }

        // ---------- password (DPAPI under SYSTEM: only SYSTEM can read it back) ----------

        static void SavePassword(string password)
        {
            byte[] sealedBytes = ProtectedData.Protect(Encoding.UTF8.GetBytes(password), Entropy, DataProtectionScope.CurrentUser);
            File.WriteAllBytes(SecretFile, sealedBytes);
            // As the service (SYSTEM): only SYSTEM may touch the file. (--console testing runs as the user.)
            if (!WindowsIdentity.GetCurrent().IsSystem) return;
            var security = new FileSecurity();
            security.SetAccessRuleProtection(true, false);
            security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), FileSystemRights.FullControl, AccessControlType.Allow));
            File.SetAccessControl(SecretFile, security);
        }

        static string ReadPassword()
        {
            if (!File.Exists(SecretFile)) return null;
            return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(SecretFile), Entropy, DataProtectionScope.CurrentUser));
        }

        // ---------- lock state ----------

        /** The lock / sign-in screen is up in the console session (LogonUI runs only then). */
        public static bool IsLocked()
        {
            uint session = WTSGetActiveConsoleSessionId();
            if (session == 0xFFFFFFFF) return false;
            return Process.GetProcessesByName("LogonUI").Any(process => { try { return process.SessionId == session; } catch { return false; } });
        }

        // ---------- unlock ----------

        static Dictionary<string, object> Unlock()
        {
            if (!IsLocked()) return Fail("not-locked");
            string password;
            try { password = ReadPassword(); } catch (Exception error) { Log("read password failed: " + error.Message); return Fail("failed"); }
            if (string.IsNullOrEmpty(password)) return Fail("no-password");
            try
            {
                int code = RunTyperOnLockScreen(password);
                if (code != 0) { Log("typer exit " + code); return Fail("failed"); }
            }
            catch (Exception error) { Log("unlock failed: " + error.Message); return Fail("failed"); }
            finally { password = null; }
            for (int waited = 0; waited < 10000; waited += 500)
            {
                Thread.Sleep(500);
                if (!IsLocked()) { Log("unlocked"); return new Dictionary<string, object> { { "ok", true }, { "reason", "unlocked" } }; }
            }
            Log("still locked after typing");
            return Fail("still-locked");
        }

        /** Starts this exe as SYSTEM in the console session on the Winlogon desktop and pipes it the password. */
        static int RunTyperOnLockScreen(string password)
        {
            uint session = WTSGetActiveConsoleSessionId();
            IntPtr ownToken = IntPtr.Zero, token = IntPtr.Zero;
            var info = new PROCESS_INFORMATION();
            using (var channel = new AnonymousPipeServerStream(PipeDirection.Out, HandleInheritability.Inheritable))
            {
                try
                {
                    if (!OpenProcessToken(Process.GetCurrentProcess().Handle, TOKEN_ALL_ACCESS, out ownToken)) throw new Exception("OpenProcessToken " + Marshal.GetLastWin32Error());
                    if (!DuplicateTokenEx(ownToken, MAXIMUM_ALLOWED, IntPtr.Zero, 2, 1, out token)) throw new Exception("DuplicateTokenEx " + Marshal.GetLastWin32Error());
                    if (!SetTokenInformation(token, 12, ref session, 4)) throw new Exception("SetTokenInformation " + Marshal.GetLastWin32Error());
                    var startup = new STARTUPINFO();
                    startup.cb = Marshal.SizeOf(typeof(STARTUPINFO));
                    startup.lpDesktop = "winsta0\\winlogon";
                    string exe = Process.GetCurrentProcess().MainModule.FileName;
                    string command = "\"" + exe + "\" --type " + channel.GetClientHandleAsString();
                    if (!CreateProcessAsUser(token, exe, command, IntPtr.Zero, IntPtr.Zero, true, CREATE_NO_WINDOW, IntPtr.Zero, Dir, ref startup, out info)) throw new Exception("CreateProcessAsUser " + Marshal.GetLastWin32Error());
                    channel.DisposeLocalCopyOfClientHandle();
                    byte[] bytes = Encoding.UTF8.GetBytes(password + "\n");
                    channel.Write(bytes, 0, bytes.Length);
                    channel.Flush();
                    Array.Clear(bytes, 0, bytes.Length);
                    if (WaitForSingleObject(info.hProcess, 20000) != 0) { TerminateProcess(info.hProcess, 2); return 2; }
                    uint exit;
                    GetExitCodeProcess(info.hProcess, out exit);
                    return (int)exit;
                }
                finally
                {
                    if (info.hProcess != IntPtr.Zero) CloseHandle(info.hProcess);
                    if (info.hThread != IntPtr.Zero) CloseHandle(info.hThread);
                    if (token != IntPtr.Zero) CloseHandle(token);
                    if (ownToken != IntPtr.Zero) CloseHandle(ownToken);
                }
            }
        }

        // ---------- typer (runs on the lock-screen desktop) ----------

        static int TypePassword(string handle)
        {
            string password;
            using (var channel = new AnonymousPipeClientStream(PipeDirection.In, handle))
            using (var reader = new StreamReader(channel, new UTF8Encoding(false))) password = reader.ReadLine();
            if (string.IsNullOrEmpty(password)) return 3;
            IntPtr desktop = OpenInputDesktop(0, false, GENERIC_ALL);
            if (desktop != IntPtr.Zero) SetThreadDesktop(desktop);
            // Ctrl lifts the lock-screen curtain without typing anything; then the password box has focus.
            Key(VK_CONTROL); Thread.Sleep(1500);
            Key(VK_CONTROL); Thread.Sleep(800);
            foreach (char c in password) { Char(c); Thread.Sleep(15); }
            password = null;
            Thread.Sleep(200);
            Key(VK_RETURN);
            Thread.Sleep(300);
            if (desktop != IntPtr.Zero) CloseDesktop(desktop);
            return 0;
        }

        static void Key(ushort vk)
        {
            var inputs = new[] { KeyInput(vk, '\0', 0), KeyInput(vk, '\0', KEYEVENTF_KEYUP) };
            SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        static void Char(char c)
        {
            var inputs = new[] { KeyInput(0, c, KEYEVENTF_UNICODE), KeyInput(0, c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP) };
            SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        static INPUT KeyInput(ushort vk, char scan, uint flags)
        {
            var input = new INPUT { type = 1 };
            input.U.ki = new KEYBDINPUT { wVk = vk, wScan = scan, dwFlags = flags };
            return input;
        }

        public static void Log(string text)
        {
            try
            {
                string file = Path.Combine(Dir, "helper.log");
                if (File.Exists(file) && new FileInfo(file).Length > 256 * 1024) File.Delete(file);
                File.AppendAllText(file, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + text + Environment.NewLine);
            }
            catch { }
        }

        // ---------- Win32 ----------

        const uint TOKEN_ALL_ACCESS = 0xF01FF, MAXIMUM_ALLOWED = 0x02000000, CREATE_NO_WINDOW = 0x08000000, GENERIC_ALL = 0x10000000;
        const uint KEYEVENTF_KEYUP = 0x0002, KEYEVENTF_UNICODE = 0x0004;
        const ushort VK_CONTROL = 0x11, VK_RETURN = 0x0D;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct STARTUPINFO
        {
            public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
            public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
            public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
        }
        [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
        [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public char wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
        [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion U; }

        [DllImport("kernel32.dll")] static extern uint WTSGetActiveConsoleSessionId();
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr token, uint access, IntPtr attributes, int level, int type, out IntPtr newToken);
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int infoClass, ref uint info, int length);
        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool CreateProcessAsUser(IntPtr token, string application, string commandLine, IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment, string directory, ref STARTUPINFO startup, out PROCESS_INFORMATION info);
        [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
        [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
        [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, uint code);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
        [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr desktop);
        [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
        [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
    }

    public class HelperService : ServiceBase
    {
        readonly ManualResetEvent stop = new ManualResetEvent(false);
        Thread worker;
        public HelperService() { ServiceName = Helper.ServiceName; CanStop = true; }
        protected override void OnStart(string[] args)
        {
            Helper.Log("service started");
            worker = new Thread(() => Helper.Serve(stop)) { IsBackground = true };
            worker.Start();
        }
        protected override void OnStop()
        {
            stop.Set();
            if (worker != null) worker.Join(3000);
            Helper.Log("service stopped");
        }
    }
}
