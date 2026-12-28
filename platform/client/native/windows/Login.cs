using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Threading;

// The browser handles authentication. Only the Windows host persists remembered devices.
public sealed class LoginPage {
    public sealed class Authorization {
        public string url { get; set; }
        public long expires { get; set; }
    }
    public sealed class Response {
        public string origin { get; set; }
        public string error { get; set; }
        public bool running { get; set; }
        public bool expired { get; set; }
        public bool waiting { get; set; }
        public Authorization authorization { get; set; }
        public Session data { get; set; }
    }
    public sealed class Session {
        public string email { get; set; }
        public Space[] spaces { get; set; }
        public Space active { get; set; }
        public Model[] models { get; set; }
        public string model { get; set; }
        public Plan info { get; set; }
    }
    public sealed class Space {
        public int id { get; set; }
        public string name { get; set; }
        public string role { get; set; }
        public string Label { get { return name + " · " + role; } }
    }
    public sealed class Model {
        public string name { get; set; }
        public int price { get; set; }
        public string Label { get { return name + " · " + price + " 点 / 次"; } }
    }
    public sealed class Plan {
        public string plan { get; set; }
        public long balance { get; set; }
        public long used { get; set; }
        public long quota { get; set; }
        public long expires { get; set; }
    }

    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly Window window;
    readonly StreamReader reader;
    readonly StreamWriter pipe;
    readonly TextBox address;
    readonly ComboBox spaces, models;
    readonly DispatcherTimer poll = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(800) };
    readonly DispatcherTimer refresh = new DispatcherTimer { Interval = TimeSpan.FromMinutes(1) };
    Authorization authorization;
    Session session;
    CancellationTokenSource checking, downloading;
    Managed.Release release;
    Uri checkedServer;
    Branding theme;
    public Uri Server { get { return Service(address.Text.Trim()); } }
    internal Managed.Installer Update { get; private set; }
    bool busy, entering, cancelRequested, closeRequested, supportsDeviceLogin;

    T Part<T>(string name) where T : FrameworkElement {
        return (T)window.FindName(name);
    }

    public LoginPage(StreamReader reader, StreamWriter pipe, string origin) {
        this.reader = reader;
        this.pipe = pipe;
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("Login.xaml"))
            window = (Window)XamlReader.Load(resource);
        address = Part<TextBox>("Address");
        spaces = Part<ComboBox>("Spaces");
        models = Part<ComboBox>("Models");
        address.Text = Branding.Locked() ? Branding.Preset.origin : origin ?? "";
        ApplyBrand(Branding.Load(Server));
        var automatic = Server;
        Part<TextBlock>("CurrentVersion").Text = "v" + Build.Version + (Build.Channel == "beta" ? " · 测试版" : " · 稳定版");
        address.TextChanged += delegate {
            if (checking != null) checking.Cancel();
            checkedServer = null;
            automatic = null;
            Part<CheckBox>("RememberDevice").IsChecked = false;
            supportsDeviceLogin = false;
            Part<CheckBox>("RememberDevice").IsEnabled = true;
            Part<CheckBox>("RememberDevice").Content = "记住此设备 30 天（仅限个人电脑）";
            Part<Button>("CheckUpdate").IsEnabled = true;
            ApplyBrand(null);
            UpdateStatus("");
        };
        Part<Button>("CheckUpdate").Click += delegate { automatic = Server; Check(true); };
        refresh.Tick += delegate {
            if (automatic != null && automatic == Server && checking == null && downloading == null && !busy)
                Check(false);
        };
        Part<Button>("InstallUpdate").Click += async delegate { await Download(); };
        Part<Button>("CancelUpdate").Click += delegate { if (downloading != null) downloading.Cancel(); };
        window.ContentRendered += delegate {
            if (address.Text.Length == 0) address.Focus(); else Part<Button>("Login").Focus();
            refresh.Start();
            Check(false);
        };
        window.Closing += (sender, e) => {
            if (downloading != null) {
                e.Cancel = true;
                closeRequested = true;
                downloading.Cancel();
                return;
            }
            if (busy && !entering) {
                e.Cancel = true;
                closeRequested = session == null;
            }
        };
        window.Closed += delegate { refresh.Stop(); poll.Stop(); if (checking != null) checking.Cancel(); };
        poll.Tick += async delegate {
            if (authorization == null || busy) return;
            Countdown();
            await Send(new { action = "poll" }, null);
        };
        Part<Button>("Login").Click += async delegate {
            var server = address.Text.Trim();
            if (Service(server) == null) {
                Feedback("请填写 HTTPS 服务地址或本机 HTTP 地址，不含路径或 /v1。", true);
                address.Focus();
                return;
            }
            address.Text = server;
            automatic = Server;
            if (checkedServer != Service(server)) Check(false);
            var remember = Part<CheckBox>("RememberDevice");
            await Send(new { action = "login", origin = server, remember = remember.IsEnabled && remember.IsChecked == true,
                supportsDeviceLogin = supportsDeviceLogin ? (bool?)true : null }, "正在准备浏览器登录…");
        };
        Part<Button>("Reopen").Click += delegate { OpenBrowser(); };
        Part<Button>("CopyLink").Click += delegate {
            if (authorization == null) return;
            try {
                Clipboard.SetText(authorization.url);
                Feedback("链接已复制。请在本机浏览器中打开，勿转发。");
            } catch (System.Runtime.InteropServices.ExternalException) {
                Feedback("剪贴板暂时不可用，请稍后重试。", true);
            }
        };
        Part<Button>("CancelLogin").Click += async delegate {
            poll.Stop();
            if (busy) {
                cancelRequested = true;
                Part<FrameworkElement>("Body").IsEnabled = false;
                Feedback("正在取消登录…");
                return;
            }
            await Send(new { action = "cancel" }, "正在取消登录…");
        };
        spaces.SelectionChanged += async delegate {
            var item = spaces.SelectedItem as Space;
            if (busy || item == null || session == null) return;
            await Send(new { action = "select", space = item.id, model = "" }, "正在加载工作区…");
        };
        models.SelectionChanged += async delegate {
            var item = models.SelectedItem as Model;
            if (busy || item == null || session == null || session.active == null) return;
            await Send(new { action = "select", space = session.active.id, model = item.name }, "正在切换模型…");
        };
        Part<Button>("Logout").Click += async delegate {
            await Send(new { action = "logout" }, "正在退出…");
        };
        Part<Button>("Enter").Click += async delegate {
            if (session == null || session.active == null || session.model == null) return;
            await Send(new { action = "enter", email = session.email, space = session.active.id, model = session.model,
                display = theme == null ? null : new { theme.brand, theme.config } },
                "正在连接 OpenCode…");
        };
    }

    public void Restore(Response reply) {
        busy = true;
        try {
            Render(reply.data);
            if (!String.IsNullOrEmpty(reply.error)) Feedback(reply.error, true);
        } finally { busy = false; }
    }

    public bool Show() {
        window.ShowDialog();
        return entering;
    }

    internal static Uri Service(string value) {
        Uri uri;
        if (!Uri.TryCreate(value, UriKind.Absolute, out uri) || !uri.IsWellFormedOriginalString() ||
            uri.UserInfo != "" || uri.AbsolutePath != "/" || uri.Query != "" || uri.Fragment != "") return null;
        if (uri.Scheme == Uri.UriSchemeHttps) return uri;
        if (uri.Scheme == Uri.UriSchemeHttp &&
            (uri.Host == "localhost" || uri.Host == "127.0.0.1" ||
             (uri.HostNameType == UriHostNameType.IPv6 && uri.IsLoopback))) return uri;
        return null;
    }

    static bool TrustedLink(Uri origin, string value) {
        Uri uri;
        return origin != null && Uri.TryCreate(value, UriKind.Absolute, out uri) && uri.IsWellFormedOriginalString()
            && uri.Scheme == origin.Scheme && uri.Host == origin.Host && uri.Port == origin.Port
            && uri.UserInfo == "" && uri.AbsolutePath == "/oauth/authorize" && uri.Query.Length > 1 && uri.Fragment == "";
    }

    static string Display(string value, int limit) {
        var text = Regex.Replace(value ?? "", @"[\p{Cc}\p{Cf}]+", " ").Trim();
        if (text.Length <= limit) return text;
        return text.Substring(0, Char.IsHighSurrogate(text[limit - 1]) ? limit - 1 : limit) + "…";
    }

    void ApplyBrand(Branding data) {
        theme = data;
        address.IsReadOnly = Branding.IsHome(Server) &&
            (!Branding.Preset.allowServerChange || (data != null && data.config.allowServerChange == false));
        Part<TextBlock>("ServerHint").Text = address.IsReadOnly ?
            "服务地址由管理员指定。请在浏览器中登录后选择工作区。" : "请确认服务地址可信，授权后在此选择工作区。";
        var brand = data == null ? null : data.brand;
        var name = brand == null ? "" : Display(brand.name, 48);
        var subtitle = brand == null ? "" : Display(brand.subtitle, 90);
        var announcement = data == null ? "" : Display(data.config.announcement, 400);
        window.Title = name.Length == 0 ? "OpenCode Prism" :
            Branding.IsHome(Server) || name == "OpenCode Prism" ? name : name + " · OpenCode Prism";
        Part<TextBlock>("BrandName").Text = name.Length == 0 ? "OpenCode Prism" : name;
        Part<TextBlock>("BrandSubtitle").Text = subtitle;
        Part<TextBlock>("BrandSubtitle").Visibility = subtitle.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
        Part<TextBlock>("Announcement").Text = announcement;
        Part<Border>("Notice").Visibility = announcement.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
        var mark = data == null ? null : data.Logo;
        window.Icon = data == null ? null : data.Icon;
        Part<Image>("BrandLogo").Source = mark;
        Part<Image>("BrandLogo").Visibility = mark == null ? Visibility.Collapsed : Visibility.Visible;
        Part<Border>("DefaultLogo").Visibility = mark == null ? Visibility.Visible : Visibility.Collapsed;
        var accent = brand == null ? "" : brand.accent ?? "";
        var fill = Regex.IsMatch(accent, @"\A#[a-fA-F0-9]{6}\z") ?
            (Color)ColorConverter.ConvertFromString(accent) : Color.FromRgb(32, 33, 36);
        window.Resources["PrimaryFill"] = new SolidColorBrush(fill);
        var luminance = fill.ScR * 0.2126 + fill.ScG * 0.7152 + fill.ScB * 0.0722;
        window.Resources["PrimaryInk"] = luminance > 0.179 ? Brushes.Black : Brushes.White;
    }

    void UpdateStatus(string text, Managed.Release available = null) {
        release = available;
        Part<Button>("InstallUpdate").Visibility = release == null ? Visibility.Collapsed : Visibility.Visible;
        var status = Part<TextBlock>("UpdateStatus");
        status.Text = text;
        status.Visibility = text.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
    }

    // Only contact a saved server on startup, or a complete address explicitly submitted by the user.
    async void Check(bool manual) {
        var origin = Service(address.Text.Trim());
        if (origin == null) {
            if (manual) UpdateStatus("请先填写有效的服务地址。");
            return;
        }
        if (checking != null) checking.Cancel();
        checkedServer = origin;
        var cancel = checking = new CancellationTokenSource();
        Part<Button>("CheckUpdate").IsEnabled = false;
        UpdateStatus(manual ? "正在检查更新…" : "");
        try {
            var data = await Task.Run(() => Managed.Fetch(origin, cancel.Token));
            var appearance = await Task.Run(() => Branding.Refresh(origin, data, cancel.Token));
            if (cancel.IsCancellationRequested) return;
            ApplyBrand(appearance);
            var remember = Part<CheckBox>("RememberDevice");
            supportsDeviceLogin = data.supportsDeviceLogin;
            remember.IsEnabled = supportsDeviceLogin;
            if (!remember.IsEnabled) remember.IsChecked = false;
            remember.Content = remember.IsEnabled ? "记住此设备 30 天（仅限个人电脑）" : "当前服务暂不支持记住设备";
            var item = data.update;
            if (!data.config.checkUpdates) UpdateStatus(manual ? "管理员已关闭更新检查。" : "");
            else if (!Managed.Newer(item)) UpdateStatus(manual ? "当前通道没有新版本。" : "");
            else if (Build.Modulus.Length == 0)
                UpdateStatus("发现 v" + item.version + "。此安装包未配置发布公钥，请向管理员获取安装包。");
            else {
                try {
                    Managed.Verify(origin, item);
                    UpdateStatus("发现新版本 v" + item.version + "  " + Display(item.notes, 200), item);
                } catch (Exception) {
                    UpdateStatus("更新签名或发布信息无效。已阻止下载，请联系管理员。");
                }
            }
        } catch (Exception) {
            if (!cancel.IsCancellationRequested) {
                checkedServer = null;
                UpdateStatus(manual ? "未能获取版本信息。请核对服务地址和网络后重试。" : "");
            }
        } finally {
            if (checking == cancel) {
                checking = null;
                Part<Button>("CheckUpdate").IsEnabled = true;
            }
            cancel.Dispose();
        }
    }

    async Task Download() {
        var origin = Service(address.Text.Trim());
        var item = release;
        if (busy || authorization != null || downloading != null || item == null || origin == null || origin != checkedServer)
            return;
        string prompt = "从 " + origin.Authority + " 下载 " + window.Title + " v" + item.version +
            "（约 " + Math.Ceiling(item.size / 1048576.0) + " MB）？\n\n" +
            (Managed.Installer.Registered ? "校验通过后将自动安装并重启，保留账号配置和历史记录。登录已过期时需重新授权。" :
            "校验通过后将退出客户端并启动安装向导。");
        if (MessageBox.Show(window, prompt, "确认更新", MessageBoxButton.OKCancel,
            MessageBoxImage.Question, MessageBoxResult.Cancel) != MessageBoxResult.OK) return;
        var cancel = downloading = new CancellationTokenSource();
        Part<FrameworkElement>("Body").IsEnabled = false;
        Part<Button>("CheckUpdate").Visibility = Visibility.Collapsed;
        Part<Button>("CancelUpdate").Visibility = Visibility.Visible;
        UpdateStatus("正在连接下载服务…");
        try {
            var progress = new Progress<int>(value => {
                if (downloading == cancel)
                    UpdateStatus(value == 100 ? "正在验证安装包…" : "正在下载更新  " + value + "%");
            });
            var installer = await Task.Run(() => new Managed.Installer(origin, item, cancel.Token, progress));
            if (cancel.IsCancellationRequested) {
                installer.Dispose();
                UpdateStatus("下载已取消。", item);
            } else Update = installer;
        } catch (Exception error) {
            UpdateStatus(cancel.IsCancellationRequested ? "下载已取消。" :
                error is InvalidDataException ? "安装包校验失败，未启动安装。请联系管理员。" :
                "下载失败。请检查网络和可用磁盘空间后重试。", item);
        } finally {
            downloading = null;
            cancel.Dispose();
            Part<FrameworkElement>("Body").IsEnabled = true;
            Part<Button>("CheckUpdate").Visibility = Visibility.Visible;
            Part<Button>("CancelUpdate").Visibility = Visibility.Collapsed;
            if (closeRequested || Update != null) window.Close();
        }
    }

    void OpenBrowser() {
        if (authorization == null) return;
        try {
            using (Process.Start(new ProcessStartInfo(authorization.url) { UseShellExecute = true })) { }
            Feedback("");
        } catch (System.ComponentModel.Win32Exception) {
            Feedback("无法打开默认浏览器。请复制授权链接，在本机浏览器中打开。", true);
        }
    }

    void Countdown() {
        var seconds = Math.Max(0, (authorization.expires - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 999) / 1000);
        Part<TextBlock>("Remaining").Text = String.Format("{0:00}:{1:00}", seconds / 60, seconds % 60);
    }

    void WaitForBrowser(Authorization pending) {
        authorization = pending;
        address.IsEnabled = pending == null;
        Part<FrameworkElement>("ReleasePanel").Visibility = pending == null ? Visibility.Visible : Visibility.Collapsed;
        Part<FrameworkElement>("StartPanel").Visibility = pending == null ? Visibility.Visible : Visibility.Collapsed;
        Part<FrameworkElement>("WaitingPanel").Visibility = pending == null ? Visibility.Collapsed : Visibility.Visible;
        if (pending == null) {
            poll.Stop();
            return;
        }
        Countdown();
        poll.Start();
    }

    void Feedback(string text, bool error = false) {
        var label = Part<TextBlock>("Feedback");
        label.Text = text;
        label.Foreground = error ? Brushes.Firebrick : Brushes.SlateGray;
        label.Visibility = String.IsNullOrEmpty(text) ? Visibility.Collapsed : Visibility.Visible;
    }

    void Render(Session data) {
        session = data;
        Part<FrameworkElement>("LoginPanel").Visibility = data == null ? Visibility.Visible : Visibility.Collapsed;
        Part<FrameworkElement>("WorkspacePanel").Visibility = data == null ? Visibility.Collapsed : Visibility.Visible;
        Part<TextBlock>("Identity").Text = data == null ? "" : data.email;
        spaces.ItemsSource = data == null ? null : data.spaces;
        models.ItemsSource = data == null ? null : data.models;
        if (data == null) return;
        if (data.active != null) spaces.SelectedItem = Array.Find(data.spaces, s => s.id == data.active.id);
        models.SelectedItem = Array.Find(data.models, m => m.name == data.model);
        var info = data.info;
        var ready = info != null && data.model != null;
        Part<Button>("Enter").IsEnabled = ready;
        Part<TextBlock>("Usage").Text = info == null ? "请联系管理员，将你的账号加入工作区。" :
            String.Format("{0}    ·    余额 {1:N0} 点    ·    剩余 {2:N0} 次",
                info.plan ?? "未开通套餐", info.balance, info.quota - info.used);
        if (info != null && !ready) Feedback("暂无可用模型。请检查套餐有效期和工作区授权。", true);
    }

    async Task<Response> Exchange(object command) {
        await pipe.WriteLineAsync(json.Serialize(command));
        string line;
        do { line = await reader.ReadLineAsync(); } while (line != null && DeviceSession.Handle(line, Server));
        if (line == null || !line.StartsWith("RESULT ")) throw new IOException();
        return json.Deserialize<Response>(line.Substring(7));
    }

    async Task Send(object command, string pending) {
        if (busy || downloading != null) return;
        busy = true;
        Part<FrameworkElement>("ReleasePanel").IsEnabled = false;
        var body = Part<FrameworkElement>("Body");
        if (pending != null) {
            body.IsEnabled = false;
            Feedback(pending);
        }
        try {
            var reply = await Exchange(command);
            if (closeRequested) return;
            // Read each pipe response before issuing another command, even when cancel races approval.
            if (cancelRequested) {
                reply = await Exchange(new { action = reply.data == null ? "cancel" : "logout" });
            }
            if (reply.waiting) return;
            if (reply.authorization != null) {
                if (!TrustedLink(Service(address.Text), reply.authorization.url)) {
                    await Exchange(new { action = "cancel" });
                    Feedback("授权地址与服务地址不匹配，请核对服务地址后重试。", true);
                    return;
                }
                WaitForBrowser(reply.authorization);
                OpenBrowser();
                return;
            }
            var authorized = authorization != null && reply.data != null;
            WaitForBrowser(null);
            if (reply.running) {
                entering = true;
                window.Close();
                return;
            }
            if (!String.IsNullOrEmpty(reply.error)) {
                Render(reply.expired ? null : session);
                Feedback(reply.error, true);
                return;
            }
            Feedback("");
            Render(reply.data);
            if (DeviceSession.Failed) Feedback("无法保存设备登录状态。下次启动时可能需要重新授权。", true);
            if (authorized) {
                if (window.WindowState == WindowState.Minimized) window.WindowState = WindowState.Normal;
                window.Activate();
            }
        } catch (Exception) {
            WaitForBrowser(null);
            Feedback("客户端服务连接中断，请关闭窗口并重新启动。", true);
        } finally {
            cancelRequested = false;
            busy = false;
            Part<FrameworkElement>("ReleasePanel").IsEnabled = true;
            body.IsEnabled = true;
            if (closeRequested) window.Close();
        }
    }
}
