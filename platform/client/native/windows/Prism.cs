using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows;
using System.Web.Script.Serialization;
using System.Reflection;
[assembly: AssemblyVersion("1.0.0.0")]

static class Prism {
    const string Name = "OpenCode Prism";
    static string DisplayName { get { return FileVersionInfo.GetVersionInfo(typeof(Prism).Assembly.Location).ProductName ?? Name; } }

    [STAThread]
    static int Main(string[] args) {
        if (args.Length == 1 && (args[0] == "--install-links" || args[0] == "--uninstall-links")) {
            bool install = args[0] == "--install-links";
            return WindowsBrand.Apply(Branding.Preset, install, !install) ? 0 : 1;
        }
        bool first;
        Managed.Installer update = null;
        try {
            using (var gate = new Mutex(true, @"Local\OpenCodePrismDesktop", out first)) {
                if (!first) {
                    MessageBox.Show("客户端正在运行，请切换到已打开的窗口。", DisplayName);
                    return 0;
                }
                bool resume = args.Length == 1 && args[0] == "--resume-update";
                if (!resume) UpdateSession.Clear();
                Run(ref update, resume);
            }
            // The update wizard checks the same mutex and requires the host to be stopped.
            if (update != null) update.Start();
            return 0;
        } catch (Exception error) {
            if (update != null) UpdateSession.Clear();
            var prefix = update == null ? "客户端启动或运行失败。请确认安装完整，并关闭其他客户端窗口后重试。" :
                "未能启动更新。请重新打开客户端检查更新。";
            MessageBox.Show(prefix + "\n" + error.Message, DisplayName, MessageBoxButton.OK, MessageBoxImage.Error);
            return 1;
        } finally {
            if (update != null) update.Dispose();
        }
    }

    static void Finish(StreamReader reader, StreamWriter pipe, Managed.Installer update, Uri server) {
        if (update == null || !Managed.Installer.Registered) {
            pipe.WriteLine("{\"action\":\"quit\"}");
            return;
        }
        pipe.WriteLine("{\"action\":\"updateExit\"}");
        const string prefix = "UPDATE_SESSION ";
        string line;
        do { line = reader.ReadLine(); } while (line != null && DeviceSession.Handle(line, server));
        if (line == null || line == prefix + "null") return;
        bool saved = line.StartsWith(prefix, StringComparison.Ordinal) &&
            UpdateSession.Save(line.Substring(prefix.Length), server, update.Version);
        pipe.WriteLine(saved ? "{\"action\":\"handoffSaved\"}" : "{\"action\":\"quit\"}");
    }

    static void Run(ref Managed.Installer update, bool resume) {
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Name, "User Data");
        var work = Path.Combine(home, "Workspace");
        Directory.CreateDirectory(work);
        var native = Path.Combine(root, @"desktop\opencode-desktop.exe");
        var start = new ProcessStartInfo {
            FileName = Path.Combine(root, @"runtime\bun.exe"),
            Arguments = "--no-env-file \"" + Path.Combine(root, @"platform\client\native\main.ts") + "\"",
            UseShellExecute = false,
            WorkingDirectory = work,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            StandardOutputEncoding = new UTF8Encoding(false),
            RedirectStandardError = true,
            CreateNoWindow = true
        };
        var env = start.EnvironmentVariables;
        foreach (var k in new System.Collections.ArrayList(env.Keys)) {
            var name = (string)k;
            if (name.StartsWith("OPENCODE_", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("UPSTREAM_", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("PRISM_", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("RUNE_", StringComparison.OrdinalIgnoreCase))
                env.Remove(name);
        }
        env.Remove("ADMIN_PASSWORD");
        env.Remove("BUN_OPTIONS");
        env.Remove("NODE_OPTIONS");
        env["PRISM_CLI"] = Path.Combine(root, @"desktop\opencode-cli.exe");
        env["PRISM_DESKTOP"] = native;
        env["PRISM_HOME"] = home;
        env["PRISM_UPDATE_BRIDGE"] = "1";
        env["PRISM_DEVICE_BRIDGE"] = "1";
        if (Branding.Preset != null) {
            env["PRISM_DEFAULT_ORIGIN"] = Branding.Preset.origin;
            env["PRISM_BRAND_ID"] = Build.BrandId;
            if (!Branding.Preset.allowServerChange) env["PRISM_FIXED_ORIGIN"] = "1";
        }
        env["NO_PROXY"] = "127.0.0.1,localhost,::1," + env["NO_PROXY"];
        foreach (string name in new[] { "DATA", "STATE", "CONFIG", "CACHE" })
            env["XDG_" + name + "_HOME"] = Path.Combine(home, "login", name.ToLowerInvariant());
        using (var host = Process.Start(start)) {
            host.ErrorDataReceived += (sender, e) => { };
            host.BeginErrorReadLine();
            var json = new JavaScriptSerializer();
            var pipe = new StreamWriter(host.StandardInput.BaseStream, new UTF8Encoding(false)) { AutoFlush = true };
            WorkspaceBrand workspace = null;
            WorkspaceUpdate monitor = null;
            Uri server = null;
            bool initial = true;
            string line;
            while ((line = host.StandardOutput.ReadLine()) != null) {
                if (DeviceSession.Handle(line, server)) continue;
                if (line.StartsWith("DISPLAY ")) {
                    try {
                        if (workspace != null) workspace.Refresh(json.Deserialize<Managed.Bootstrap>(line.Substring(8)));
                    } catch (Exception) { }
                    continue;
                }
                int pid;
                if (line.StartsWith("WINDOW ") && Int32.TryParse(line.Substring(7), out pid)) {
                    if (monitor != null) monitor.Dispose();
                    monitor = null;
                    try {
                        if (server != null && Managed.Installer.Registered) monitor = new WorkspaceUpdate(pid, native, server);
                    } catch (Exception) { }
                    if (workspace != null) workspace.Dispose();
                    workspace = null;
                    try {
                        if (server != null) workspace = new WorkspaceBrand(pid, native, server, monitor);
                    } catch (Exception) { }
                    continue;
                }
                if (line == "WORKSPACE_EXIT") {
                    if (monitor != null) update = monitor.Take();
                    Finish(host.StandardOutput, pipe, update, server);
                    break;
                }
                if (line.StartsWith("LOGIN ")) {
                    if (monitor != null) monitor.Dispose();
                    monitor = null;
                    if (workspace != null) workspace.Dispose();
                    workspace = null;
                    var greeting = json.Deserialize<LoginPage.Response>(line.Substring(6));
                    LoginPage.Response restored = null;
                    if (initial) {
                        initial = false;
                        var request = resume ? UpdateSession.Consume(greeting.origin) : null;
                        if (request == null) request = DeviceSession.Resume(greeting.origin);
                        if (request != null) {
                            server = LoginPage.Service(greeting.origin);
                            pipe.WriteLine(request);
                            string result;
                            do { result = host.StandardOutput.ReadLine(); }
                            while (result != null && DeviceSession.Handle(result, server));
                            if (result == null || !result.StartsWith("RESULT ")) throw new InvalidDataException();
                            restored = json.Deserialize<LoginPage.Response>(result.Substring(7));
                            if (restored.running) continue;
                        }
                    }
                    var page = new LoginPage(host.StandardOutput, pipe, greeting.origin);
                    if (restored != null) page.Restore(restored);
                    if (!page.Show()) {
                        update = page.Update;
                        if (!host.HasExited) Finish(host.StandardOutput, pipe, update, page.Server);
                        break;
                    }
                    server = page.Server;
                    continue;
                }
                if (!line.StartsWith("CLOSE ") || !Int32.TryParse(line.Substring(6), out pid)) continue;
                try {
                    using (var app = Process.GetProcessById(pid)) {
                        if (!String.Equals(app.MainModule.FileName, native, StringComparison.OrdinalIgnoreCase)) continue;
                        app.CloseMainWindow();
                    }
                } catch (ArgumentException) { } // Window already closed.
                catch (InvalidOperationException) { }
                catch (System.ComponentModel.Win32Exception) { }
            }
            if (monitor != null) monitor.Dispose();
            if (workspace != null) workspace.Dispose();
            host.WaitForExit();
            if (host.ExitCode != 0) throw new ApplicationException("退出码 " + host.ExitCode);
        }
    }
}
