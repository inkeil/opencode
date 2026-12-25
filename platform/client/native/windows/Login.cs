using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Threading;

// The browser signs in to Prism. Session credentials stay in the local host process.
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
    Authorization authorization;
    Session session;
    bool busy, entering, cancelRequested, closeRequested;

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
        address.Text = origin ?? "";
        window.ContentRendered += delegate {
            if (address.Text.Length == 0) address.Focus(); else Part<Button>("Login").Focus();
        };
        window.Closing += (sender, e) => {
            if (busy && !entering) {
                e.Cancel = true;
                closeRequested = session == null;
            }
        };
        window.Closed += delegate { poll.Stop(); };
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
            await Send(new { action = "login", origin = server }, "正在准备浏览器登录…");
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
            await Send(new { action = "enter", email = session.email, space = session.active.id, model = session.model },
                "正在连接 OpenCode…");
        };
    }

    public bool Show() {
        window.ShowDialog();
        return entering;
    }

    static Uri Service(string value) {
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
        var line = await reader.ReadLineAsync();
        if (line == null || !line.StartsWith("RESULT ")) throw new IOException();
        return json.Deserialize<Response>(line.Substring(7));
    }

    async Task Send(object command, string pending) {
        if (busy) return;
        busy = true;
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
            body.IsEnabled = true;
            if (closeRequested) window.Close();
        }
    }
}
