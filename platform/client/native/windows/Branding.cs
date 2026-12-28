using System.Collections.Generic;
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

// Public appearance only. Never cache a release, credential, or arbitrary response fields.
sealed class Branding {
    public Managed.Brand brand { get; set; }
    public Managed.Configuration config { get; set; }
    public string origin { get; set; }
    public string logo { get; set; }
    public string icon { get; set; }
    public bool allowServerChange { get; set; }
    internal BitmapImage Logo { get; private set; }
    internal BitmapImage Icon { get; private set; }
    internal string IconSource { get { return String.IsNullOrEmpty(icon) ? logo : icon; } }

    const string Prefix = "data:image/png;base64,";
    static readonly string DirectoryName = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenCode Prism", "User Data", "Display");
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 400000, RecursionLimit = 8 };
    public static readonly Branding Preset = LoadPreset();

    static Branding LoadPreset() {
        if (String.IsNullOrEmpty(Build.Preset)) return null;
        var data = Json.Deserialize<Branding>(Encoding.UTF8.GetString(Convert.FromBase64String(Build.Preset)));
        if (data.brand.id != Build.BrandId || LoginPage.Service(data.origin) == null) throw new InvalidDataException();
        data.Validate();
        return data;
    }

    public static bool IsHome(Uri server) {
        return Preset != null && server != null && server == new Uri(Preset.origin);
    }

    public static bool Locked() {
        return Preset != null && (!Preset.allowServerChange || Load(new Uri(Preset.origin)).config.allowServerChange == false);
    }

    static string Hash(string value) {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-", "").ToLowerInvariant();
    }

    static string CachePath(Uri server) {
        return Path.Combine(DirectoryName, Hash(Build.BrandId + "\n" + server.AbsoluteUri) + ".json");
    }

    public static Branding Load(Uri server) {
        if (server == null) return null;
        var path = CachePath(server);
        try {
            var file = new FileInfo(path);
            if (file.Exists && file.Length <= 400000) {
                var data = Json.Deserialize<Branding>(File.ReadAllText(path));
                if (IsHome(server) && data.brand.id != Build.BrandId) throw new InvalidDataException();
                if (data.origin != server.AbsoluteUri) throw new InvalidDataException();
                data.Validate();
                return data;
            }
        } catch (Exception) { } // Corrupt/old cache: go straight to the embedded preset.
        return IsHome(server) ? Preset : null;
    }

    static byte[] Png(string value) {
        if (value.Length > 175000 || !value.StartsWith(Prefix, StringComparison.Ordinal)) throw new InvalidDataException();
        return Convert.FromBase64String(value.Substring(Prefix.Length));
    }

    static bool Invalid(string value, int max) {
        return value != null && (value.Length > max || Regex.IsMatch(value, @"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]"));
    }

    void Validate() {
        if (brand == null || config == null || String.IsNullOrWhiteSpace(brand.name) || Invalid(brand.name, 36) ||
            Invalid(brand.subtitle, 90) || Invalid(brand.vendor, 128) || Invalid(brand.copyright, 256) ||
            !Regex.IsMatch(brand.accent ?? "", @"\A#[0-9a-fA-F]{6}\z") ||
            !(brand.id == "default" || Regex.IsMatch(brand.id ?? "", @"\A[0-9a-f-]{36}\z")) ||
            Invalid(config.announcement, 300) || config.showQuickStart == null ||
            config.showTemplates == null || config.colorIcons == null) throw new InvalidDataException();
        if (!String.IsNullOrEmpty(logo)) Logo = Managed.Decode(Png(logo));
        Icon = String.IsNullOrEmpty(icon) ? Logo : Managed.Decode(Png(icon));
    }

    static string Image(Uri server, string url, string prior, CancellationToken stop) {
        if (String.IsNullOrEmpty(url)) return "";
        if (!Regex.IsMatch(url, @"\A/api/client/logo/[0-9a-f]{64}\z")) throw new InvalidDataException();
        if (!String.IsNullOrEmpty(prior) && url.EndsWith(Hash(prior.Substring(Prefix.Length)), StringComparison.Ordinal))
            return prior;
        var encoded = Convert.ToBase64String(Managed.ImageBytes(server, url, stop));
        if (!url.EndsWith(Hash(encoded), StringComparison.Ordinal)) throw new InvalidDataException();
        return Prefix + encoded;
    }

    public static Branding Refresh(Uri server, Managed.Bootstrap fresh, CancellationToken stop) {
        if (fresh.brand == null || fresh.config == null || (IsHome(server) && fresh.brand.id != Build.BrandId))
            throw new InvalidDataException();
        var last = Load(server);
        var next = new Branding { origin = server.AbsoluteUri, config = fresh.config, brand = fresh.brand };
        next.logo = Image(server, next.brand.logoUrl, last == null ? null : last.logo, stop);
        next.icon = next.brand.iconUrl == next.brand.logoUrl ? next.logo :
            Image(server, next.brand.iconUrl, last == null ? null : last.icon, stop);
        next.Validate();
        stop.ThrowIfCancellationRequested();
        try {
            var body = Json.Serialize(next);
            if (last == null || body != Json.Serialize(last)) {
                Directory.CreateDirectory(DirectoryName);
                AtomicWrite(CachePath(server), Encoding.UTF8.GetBytes(body));
            }
        } catch (Exception) { } // A read-only profile must still be usable.
        if (IsHome(server)) WindowsBrand.Apply(next, false, false);
        return next;
    }

    static void AtomicWrite(string path, byte[] bytes) {
        var tmp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try {
            File.WriteAllBytes(tmp, bytes);
            if (File.Exists(path)) File.Replace(tmp, path, null); else File.Move(tmp, path);
        } finally {
            if (File.Exists(tmp)) File.Delete(tmp);
        }
    }

    public string IconFilePath() {
        if (String.IsNullOrEmpty(IconSource)) return null;
        var path = Path.Combine(DirectoryName, Hash(IconSource) + ".ico");
        if (!File.Exists(path)) {
            Directory.CreateDirectory(DirectoryName);
            AtomicWrite(path, IconFile.FromPng(Png(IconSource)));
        }
        return path;
    }
}

// The display name is never an install ID. A .lnk that was edited, repointed, or deleted by
// the user is no longer ours, even if its filename happens to equal the new brand.
static class WindowsBrand {
    const string Registration = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenCodePrism";
    const string DefaultName = "OpenCode Prism";
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern int GetPrivateProfileString(string section, string key, string fallback, StringBuilder value, int size, string path);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern void SHChangeNotify(int change, int flags, string item, IntPtr unused);

    static string Filename(string name) {
        var safe = Regex.Replace(name, @"[\\/:*?""<>|\p{Cc}\p{Cf}%]", "_").Trim().TrimEnd('.', ' ');
        if (safe.Length == 0 || Regex.IsMatch(safe, @"^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(\.|$)", RegexOptions.IgnoreCase))
            return DefaultName;
        return safe;
    }

    static string Digest(string file) {
        using (var sha = SHA256.Create())
        using (var stream = File.OpenRead(file))
            return BitConverter.ToString(sha.ComputeHash(stream));
    }

    static bool Owns(dynamic link, string target, string stored, string actual) {
        if (!String.Equals((string)link.TargetPath, target, StringComparison.OrdinalIgnoreCase) ||
            !String.IsNullOrEmpty(link.Arguments)) return false;
        if (!String.IsNullOrEmpty(stored)) return stored == actual;
        // Legacy 2.6.8 links created by NSIS, prior to storing their digest.
        var icon = (string)link.IconLocation;
        return (icon == "" || icon == ",0" || icon == ", 0") && String.IsNullOrEmpty(link.Description) &&
            String.IsNullOrEmpty(link.Hotkey) && (String.IsNullOrEmpty(link.WorkingDirectory) ||
            String.Equals(link.WorkingDirectory, Path.GetDirectoryName(target), StringComparison.OrdinalIgnoreCase));
    }

    static void Shortcut(RegistryKey key, string slot, string folder, string target, string desired, string icon,
        bool install, bool remove) {
        if (String.IsNullOrEmpty(folder) || !Directory.Exists(folder)) return;
        var saved = key.GetValue(slot + "Link") as string;
        if (saved == null && !install && !remove) return;
        var name = saved ?? DefaultName;
        if (Filename(name) != name) return;
        var old = Path.Combine(folder, name + ".lnk");
        var next = Path.Combine(folder, desired + ".lnk");
        bool existed = File.Exists(old);
        if (!existed && (saved != null || !install)) return;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        if (existed) {
            if ((File.GetAttributes(old) & FileAttributes.ReparsePoint) != 0 ||
                !Owns(shell.CreateShortcut(old), target, key.GetValue(slot + "Digest") as string, Digest(old))) return;
            if (remove) {
                File.Delete(old);
                SHChangeNotify(4, 5, old, IntPtr.Zero);
                return;
            }
            if (saved == desired && (key.GetValue(slot + "Icon") as string) == icon) return;
        }
        if (remove) return;
        var same = String.Equals(old, next, StringComparison.OrdinalIgnoreCase);
        if (File.Exists(next) && (!same || !existed)) return;
        var temp = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".lnk");
        try {
            dynamic link = shell.CreateShortcut(temp);
            link.TargetPath = target;
            link.WorkingDirectory = Path.GetDirectoryName(target);
            link.IconLocation = icon + ",0";
            link.Save();
            if (same && existed) File.Replace(temp, next, null); else File.Move(temp, next);
            key.SetValue(slot + "Link", desired);
            key.SetValue(slot + "Digest", Digest(next));
            key.SetValue(slot + "Icon", icon);
            SHChangeNotify(same && existed ? 0x2000 : 2, 5, next, IntPtr.Zero);
            if (!same && existed) {
                File.Delete(old);
                SHChangeNotify(4, 5, old, IntPtr.Zero);
            }
        } finally {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }

    internal static bool Apply(Branding theme, bool install, bool remove) {
        try {
            if (!install && !remove && (theme == null || theme.brand.id != Build.BrandId ||
                !Branding.IsHome(new Uri(theme.origin)))) return false;
            var root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            using (var key = Registry.CurrentUser.OpenSubKey(Registration, true)) {
                if (key == null || !String.Equals(key.GetValue("InstallLocation") as string, root, StringComparison.OrdinalIgnoreCase))
                    return false;
                var id = new StringBuilder(80);
                GetPrivateProfileString("Install", "Product", "", id, id.Capacity, Path.Combine(root, ".prism-install.ini"));
                if (id.ToString() != "{D8343118-294F-40EF-B6AD-335959A143F0}") return false;
                var target = Path.Combine(root, "Prism.exe");
                var name = theme == null ? DefaultName : theme.brand.name;
                var icon = target;
                if (!remove) {
                    if (!install) icon = theme.IconFilePath() ?? target;
                    if (!install && (key.GetValue("DisplayName") as string) == name &&
                        (key.GetValue("DisplayIcon") as string) == icon + ",0" &&
                        (key.GetValue("Publisher") as string) == (theme.brand.vendor ?? "")) return true;
                    key.SetValue("DisplayName", name);
                    key.SetValue("DisplayIcon", icon + ",0");
                    key.SetValue("Publisher", theme == null ? "" : theme.brand.vendor ?? "");
                }
                foreach (var slot in new[] { "Desktop", "Start" }) {
                    var folder = Environment.GetFolderPath(slot == "Desktop" ?
                        Environment.SpecialFolder.DesktopDirectory : Environment.SpecialFolder.Programs);
                    try { Shortcut(key, slot, folder, target, Filename(name), icon, install, remove); }
                    catch (Exception) { } // Shell links can be disabled or redirected independently.
                }
            }
            return true;
        } catch (Exception) {
            return false; // Portable copies, managed profiles and read-only installs keep their original shell metadata.
        }
    }
}

// Limit all window operations to top-level windows of the already verified child.
// Remember the last one we saw so "close to tray" can still be reversed.
static class WorkspaceWindows {
    delegate bool Visit(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit callback, IntPtr data);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, int kind);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetLastActivePopup(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam);

    public static bool Owned(IntPtr hwnd, int pid) {
        int owner;
        return hwnd != IntPtr.Zero && GetWindowThreadProcessId(hwnd, out owner) != 0 &&
            owner == pid && GetWindow(hwnd, 4 /* GW_OWNER */) == IntPtr.Zero;
    }

    public static List<IntPtr> Visible(Process app) {
        var windows = new List<IntPtr>();
        if (app.HasExited) return windows;
        int pid = app.Id;
        EnumWindows((hwnd, unused) => {
            if (IsWindowVisible(hwnd) && Owned(hwnd, pid)) windows.Add(hwnd);
            return true;
        }, IntPtr.Zero);
        return windows;
    }

    public static bool Show(Process app, IntPtr last) {
        var windows = Visible(app);
        var hwnd = windows.Count == 0 ? last : windows[0];
        if (app.HasExited || !Owned(hwnd, app.Id)) return false;
        if (IsIconic(hwnd)) ShowWindowAsync(hwnd, 9 /* SW_RESTORE */);
        else if (!IsWindowVisible(hwnd)) ShowWindowAsync(hwnd, 5 /* SW_SHOW */);
        var popup = GetLastActivePopup(hwnd);
        int owner;
        SetForegroundWindow(IsWindowVisible(popup) && GetWindowThreadProcessId(popup, out owner) != 0 &&
            owner == app.Id ? popup : hwnd);
        return true;
    }

    public static bool Close(Process app, IntPtr last) {
        var windows = Visible(app);
        if (windows.Count == 0 && Owned(last, app.Id)) windows.Add(last);
        if (windows.Count == 0 || app.HasExited || windows.Exists(hwnd => !IsWindowEnabled(hwnd))) return false;
        // Request a normal close on each window. No termination or synthetic key presses.
        foreach (var hwnd in windows)
            if (!Owned(hwnd, app.Id) || !PostMessage(hwnd, 0x0010 /* WM_CLOSE */, IntPtr.Zero, IntPtr.Zero)) return false;
        return true;
    }
}

// The native workspace can open additional taskbar windows. Keep each pair of
// HICONs alive until all windows have accepted their replacement or closed.
sealed class WorkspaceBrand : IDisposable {
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr kind, IntPtr icon,
        uint flags, uint timeout, out IntPtr result);

    readonly CancellationTokenSource stop = new CancellationTokenSource();
    readonly Uri server;
    readonly Process process;
    readonly WorkspaceUpdate monitor;
    readonly object guard = new object();
    readonly List<IntPtr> known = new List<IntPtr>();
    readonly List<Icon> retired = new List<Icon>();
    readonly Timer timer;
    Icon small, large;
    string current;

    public WorkspaceBrand(int pid, string exe, Uri server, WorkspaceUpdate monitor = null) {
        this.server = server;
        this.monitor = monitor;
        process = Process.GetProcessById(pid);
        if (!String.Equals(process.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase)) {
            process.Dispose();
            throw new InvalidOperationException();
        }
        timer = new Timer(Poll, null, 1000, 5000);
        Refresh(null);
    }

    internal static Icon IconFor(Branding theme) {
        if (theme != null && !String.IsNullOrEmpty(theme.IconSource)) {
            try { return new Icon(theme.IconFilePath()); }
            catch (Exception) { } // Read-only profile or corrupt cache.
        }
        return Icon.ExtractAssociatedIcon(typeof(Prism).Assembly.Location) ?? (Icon)SystemIcons.Application.Clone();
    }

    public void Refresh(Managed.Bootstrap data) {
        Task.Run(() => {
            lock (guard) {
                if (stop.IsCancellationRequested) return;
                try {
                    var theme = data == null ? Branding.Load(server) : Branding.Refresh(server, data, stop.Token);
                    var source = theme == null ? null : theme.IconSource;
                    if (small == null || current != source) {
                        using (var file = IconFor(theme)) {
                            var nextSmall = new Icon(file, SystemInformationSize(true));
                            var nextLarge = new Icon(file, SystemInformationSize(false));
                            if (small != null) {
                                retired.Add(small);
                                retired.Add(large);
                            }
                            small = nextSmall;
                            large = nextLarge;
                            current = source;
                        }
                    }
                    Apply(theme);
                } catch (Exception) { } // Appearance failures never interrupt a desktop session.
            }
        });
    }

    static Size SystemInformationSize(bool small) {
        return small ? System.Windows.Forms.SystemInformation.SmallIconSize : System.Windows.Forms.SystemInformation.IconSize;
    }

    void Poll(object state) {
        if (!Monitor.TryEnter(guard)) return;
        try {
            if (!stop.IsCancellationRequested && small != null) Apply(null);
        } catch (Exception) { }
        finally { Monitor.Exit(guard); }
    }

    void Apply(Branding theme) {
        var windows = WorkspaceWindows.Visible(process);
        known.RemoveAll(hwnd => !WorkspaceWindows.Owned(hwnd, process.Id));
        foreach (var hwnd in windows) if (!known.Contains(hwnd)) known.Add(hwnd);
        if (monitor != null) monitor.Refresh(theme, windows.Count == 0 ? IntPtr.Zero : windows[0]);
        bool replaced = true;
        foreach (var hwnd in known) {
            if (stop.IsCancellationRequested || process.HasExited) return;
            if (!Set(hwnd, 0, small) || !Set(hwnd, 1, large)) replaced = false;
        }
        if (replaced) ReleaseRetired();
    }

    static bool Set(IntPtr hwnd, int kind, Icon icon) {
        IntPtr result;
        const uint flags = 2 | 32; // SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT
        if (SendMessageTimeout(hwnd, 0x007F /* WM_GETICON */, (IntPtr)kind, IntPtr.Zero, flags, 200, out result) == IntPtr.Zero)
            return false;
        return result == icon.Handle ||
            SendMessageTimeout(hwnd, 0x0080 /* WM_SETICON */, (IntPtr)kind, icon.Handle, flags, 200, out result) != IntPtr.Zero;
    }

    void ReleaseRetired() {
        foreach (var icon in retired) icon.Dispose();
        retired.Clear();
    }

    public void Dispose() {
        timer.Dispose();
        stop.Cancel();
        lock (guard) {
            ReleaseRetired();
            if (small != null) small.Dispose();
            if (large != null) large.Dispose();
            process.Dispose();
            stop.Dispose();
        }
    }
}
