using System;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;

// Only this window reads the password. Commands travel over inherited, anonymous pipes.
public sealed class LoginPage {
    public sealed class Response {
        public string origin { get; set; }
        public string error { get; set; }
        public bool running { get; set; }
        public bool expired { get; set; }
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
    readonly TextBox address, email;
    readonly PasswordBox password;
    readonly ComboBox spaces, models;
    Session session;
    bool busy, entering;

    T Part<T>(string name) where T : FrameworkElement {
        return (T)window.FindName(name);
    }

    public LoginPage(StreamReader reader, StreamWriter pipe, string origin) {
        this.reader = reader;
        this.pipe = pipe;
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("Login.xaml"))
            window = (Window)XamlReader.Load(resource);
        address = Part<TextBox>("Address");
        email = Part<TextBox>("Email");
        password = Part<PasswordBox>("Password");
        spaces = Part<ComboBox>("Spaces");
        models = Part<ComboBox>("Models");
        address.Text = origin ?? "";
        window.ContentRendered += delegate {
            if (address.Text.Length == 0) address.Focus(); else email.Focus();
        };
        window.Closing += (sender, e) => e.Cancel = busy && !entering;
        Part<Button>("Login").Click += async delegate {
            var server = address.Text.Trim();
            if (server.Length == 0 || server.ToLowerInvariant() == "demo" ||
                email.Text.Trim().Length == 0 || password.SecurePassword.Length == 0) {
                Feedback("请填写服务地址、邮箱和密码。也可以直接使用一键体验。", true);
                return;
            }
            var command = new { action = "login", origin = server, email = email.Text.Trim(), password = password.Password };
            password.Clear();
            await Send(command, "正在登录…");
            if (session == null) password.Focus();
        };
        Part<Button>("Demo").Click += async delegate {
            password.Clear();
            await Send(new { action = "login", origin = "demo" }, "正在准备本机演示工作区…");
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
        Part<Button>("Login").IsDefault = data == null;
        Part<Button>("Enter").IsDefault = data != null;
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

    async Task Send(object command, string pending) {
        if (busy) return;
        busy = true;
        var body = Part<FrameworkElement>("Body");
        body.IsEnabled = false;
        Feedback(pending);
        try {
            await pipe.WriteLineAsync(json.Serialize(command));
            var line = await reader.ReadLineAsync();
            if (line == null || !line.StartsWith("RESULT ")) throw new IOException();
            var reply = json.Deserialize<Response>(line.Substring(7));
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
        } catch (Exception) {
            Feedback("客户端服务连接中断，请关闭窗口并重新启动。", true);
        } finally {
            busy = false;
            body.IsEnabled = true;
        }
    }
}
