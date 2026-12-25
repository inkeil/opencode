using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows;
using System.Web.Script.Serialization;
using System.Reflection;
[assembly: AssemblyTitle("OpenCode Prism")]
[assembly: AssemblyProduct("OpenCode Prism")]
[assembly: AssemblyDescription("OpenCode Prism desktop")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Prism {
    const string Name = "OpenCode Prism";

    [STAThread]
    static int Main() {
        bool first;
        Managed.Installer update = null;
        try {
            using (var gate = new Mutex(true, @"Local\OpenCodePrismDesktop", out first)) {
                if (!first) {
                    MessageBox.Show("棱镜正在运行，请切换到已打开的 OpenCode 窗口。", Name);
                    return 0;
                }
                Run(ref update);
            }
            // The update wizard checks the same mutex and requires the host to be stopped.
            if (update != null) update.Start();
            return 0;
        } catch (Exception error) {
            var prefix = update == null ? "客户端启动或运行失败。请确认安装完整，并关闭其他棱镜窗口后重试。" :
                "未能启动安装向导。请重新打开客户端检查更新。";
            MessageBox.Show(prefix + "\n" + error.Message, Name, MessageBoxButton.OK, MessageBoxImage.Error);
            return 1;
        } finally {
            if (update != null) update.Dispose();
        }
    }

    static void Run(ref Managed.Installer update) {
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
        env["NO_PROXY"] = "127.0.0.1,localhost,::1," + env["NO_PROXY"];
        foreach (string name in new[] { "DATA", "STATE", "CONFIG", "CACHE" })
            env["XDG_" + name + "_HOME"] = Path.Combine(home, "login", name.ToLowerInvariant());
        using (var host = Process.Start(start)) {
            host.ErrorDataReceived += (sender, e) => { };
            host.BeginErrorReadLine();
            var json = new JavaScriptSerializer();
            var pipe = new StreamWriter(host.StandardInput.BaseStream, new UTF8Encoding(false)) { AutoFlush = true };
            string line;
            while ((line = host.StandardOutput.ReadLine()) != null) {
                if (line.StartsWith("LOGIN ")) {
                    var greeting = json.Deserialize<LoginPage.Response>(line.Substring(6));
                    var page = new LoginPage(host.StandardOutput, pipe, greeting.origin);
                    if (!page.Show()) {
                        update = page.Update;
                        if (!host.HasExited) pipe.WriteLine("{\"action\":\"quit\"}");
                        break;
                    }
                    continue;
                }
                int pid;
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
            host.WaitForExit();
            if (host.ExitCode != 0) throw new ApplicationException("退出码 " + host.ExitCode);
        }
    }
}
