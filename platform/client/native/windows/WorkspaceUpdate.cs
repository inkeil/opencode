using System;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

// The workspace runs in a separate process. Its update UI has its own dispatcher so
// network I/O and user decisions never block the launcher's account/desktop pipe.
sealed class WorkspaceUpdate : IDisposable {
    readonly Process app;
    readonly Uri server;
    readonly bool canUpdate;
    readonly Thread thread;
    readonly CancellationTokenSource stop = new CancellationTokenSource();
    readonly object gate = new object();
    volatile Dispatcher dispatcher;
    Managed.Installer approved;

    // Everything below belongs to the update dispatcher, including the verified file handle.
    Managed.Installer ready;
    Managed.Release release;
    Forms.NotifyIcon tray;
    Forms.MenuItem version, update, quit;
    Drawing.Icon trayIcon;
    string iconSource, product;
    IntPtr lastWindow;
    Window window;
    TextBlock heading, description;
    ProgressBar progress;
    Button later, action;
    bool busy, confirming;

    public WorkspaceUpdate(int pid, string exe, Uri server) {
        if (server == null || LoginPage.Service(server.AbsoluteUri) == null) return;
        this.server = server;
        canUpdate = Branding.IsHome(server) && !String.IsNullOrEmpty(Build.Modulus);
        app = Process.GetProcessById(pid);
        if (!String.Equals(app.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase)) {
            app.Dispose();
            throw new InvalidOperationException();
        }
        thread = new Thread(Run) { IsBackground = true, Name = "Workspace updates" };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
    }

    void Run() {
        try {
            dispatcher = Dispatcher.CurrentDispatcher;
            if (stop.IsCancellationRequested) return;
            CreateWindow();
            using (var menu = CreateMenu())
            using (tray = new Forms.NotifyIcon { ContextMenu = menu }) {
                Apply(Branding.Load(server));
                tray.MouseClick += (sender, e) => { if (e.Button == Forms.MouseButtons.Left) Open(); };
                tray.Visible = true;
                var timer = new DispatcherTimer { Interval = TimeSpan.FromMinutes(5) };
                timer.Tick += delegate { Check(false, false); };
                if (canUpdate) {
                    timer.Start();
                    dispatcher.BeginInvoke(new Action(() => Check(false, false)));
                }
                Dispatcher.Run();
                timer.Stop();
            }
        } catch (Exception) {
            // A missing shell or UI session must not close the user's workspace.
        } finally {
            if (trayIcon != null) trayIcon.Dispose();
            Discard();
            lock (gate) {
                if (approved != null) approved.Dispose();
                approved = null;
            }
            app.Dispose();
        }
    }

    Forms.ContextMenu CreateMenu() {
        version = new Forms.MenuItem { Enabled = false };
        update = new Forms.MenuItem(canUpdate ? "检查更新" : "此服务器未启用更新", delegate { CheckNow(); }) { Enabled = canUpdate };
        quit = new Forms.MenuItem("退出客户端", delegate { ExitWorkspace(); });
        return new Forms.ContextMenu(new[] {
            version, new Forms.MenuItem("-"),
            new Forms.MenuItem("打开工作区", delegate { Open(); }) { DefaultItem = true },
            new Forms.MenuItem("管理登录设备…", delegate { Devices(); }),
            new Forms.MenuItem("-"), update, new Forms.MenuItem("-"), quit
        });
    }

    void Notice(string text) {
        tray.ShowBalloonTip(5000, product, text, Forms.ToolTipIcon.Info);
    }

    void Open() {
        try {
            if (WorkspaceWindows.Show(app, lastWindow)) return;
        } catch (Exception) { }
        Notice("工作区尚未就绪，请稍后重试。");
    }

    void Devices() {
        try {
            // Browser session only. Never append desktop credentials or account data.
            using (Process.Start(new ProcessStartInfo(new Uri(server, "/#/settings").AbsoluteUri) { UseShellExecute = true })) { }
        } catch (Exception) {
            Notice("无法打开浏览器，请在控制台的个人设置中管理登录设备。");
        }
    }

    void ExitWorkspace() {
        if (confirming) return;
        try {
            if (WorkspaceWindows.Close(app, lastWindow)) return;
        } catch (Exception) { }
        Notice("请返回工作区处理未保存的内容后退出。");
    }

    // The workspace display poll has already validated the PNGs. Share that result
    // rather than making a second request with potentially different timing.
    internal void Refresh(Branding theme, IntPtr handle) {
        var ui = dispatcher;
        if (ui == null || stop.IsCancellationRequested) return;
        ui.BeginInvoke(new Action(() => {
            if (stop.IsCancellationRequested) return;
            if (handle != IntPtr.Zero) lastWindow = handle;
            if (theme != null) Apply(theme);
        }));
    }

    void Apply(Branding theme) {
        product = theme == null ? "OpenCode Prism" : theme.brand.name;
        window.Title = product + " · 软件更新";
        version.Text = product.Replace("&", "&&") + "   v" + Build.Version;
        Tooltip(heading.Text);
        var accent = (Color)ColorConverter.ConvertFromString(theme == null ? "#335CFF" : theme.brand.accent);
        action.Foreground = accent.ScR * .2126 + accent.ScG * .7152 + accent.ScB * .0722 > .179 ? Brushes.Black : Brushes.White;
        progress.Foreground = action.Background = action.BorderBrush = new SolidColorBrush(accent);
        var source = theme == null ? null : theme.IconSource;
        if (trayIcon != null && iconSource == source) return;
        using (var icon = WorkspaceBrand.IconFor(theme)) {
            var next = new Drawing.Icon(icon, Drawing.SystemIcons.Application.Size);
            var old = trayIcon;
            tray.Icon = trayIcon = next;
            if (old != null) old.Dispose();
            window.Icon = theme != null && theme.Icon != null ? (ImageSource)theme.Icon :
                Imaging.CreateBitmapSourceFromHIcon(icon.Handle, Int32Rect.Empty, System.Windows.Media.Imaging.BitmapSizeOptions.FromEmptyOptions());
        }
        iconSource = source;
    }

    void Tooltip(string status) {
        var text = product + " v" + Build.Version;
        if (!String.IsNullOrEmpty(status) && text.Length + status.Length <= 60) text += "\n" + status;
        tray.Text = text;
    }

    public void CheckNow() {
        var ui = dispatcher;
        if (!canUpdate || ui == null || stop.IsCancellationRequested) return;
        ui.BeginInvoke(new Action(() => {
            if (!busy && ready == null) Check(true, false);
            else Show(true);
        }));
    }

    void CreateWindow() {
        var body = new StackPanel { Margin = new Thickness(24, 20, 24, 22) };
        heading = new TextBlock { FontSize = 19, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap };
        description = new TextBlock { Margin = new Thickness(0, 10, 0, 0), TextWrapping = TextWrapping.Wrap, LineHeight = 21 };
        progress = new ProgressBar { Height = 5, Maximum = 100, Margin = new Thickness(0, 14, 0, 0) };
        body.Children.Add(heading);
        body.Children.Add(new ScrollViewer { Content = description, MaxHeight = 220, VerticalScrollBarVisibility = ScrollBarVisibility.Auto });
        body.Children.Add(progress);
        var buttons = new StackPanel {
            Margin = new Thickness(0, 22, 0, 0), Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right
        };
        later = new Button { MinWidth = 84, Height = 32, IsCancel = true };
        action = new Button { MinWidth = 100, Height = 32, Margin = new Thickness(10, 0, 0, 0) };
        buttons.Children.Add(later);
        buttons.Children.Add(action);
        body.Children.Add(buttons);
        window = new Window {
            Content = body, Background = Brushes.White,
            FontFamily = new FontFamily("Microsoft YaHei UI"), FontSize = 13, Width = 430,
            SizeToContent = SizeToContent.Height, ResizeMode = ResizeMode.NoResize,
            WindowStartupLocation = WindowStartupLocation.CenterScreen
        };
        later.Click += delegate { window.Close(); };
        action.Click += delegate { Check(true, ready != null); };
        window.Closing += (sender, e) => {
            if (stop.IsCancellationRequested) return;
            e.Cancel = true;
            confirming = false;
            window.Hide();
        };
    }

    void Show(bool activate) {
        if (!window.IsVisible) {
            window.ShowActivated = activate;
            window.Show();
        }
        if (activate) window.Activate();
    }

    void Status(string title, string text, string button = null, bool downloading = false) {
        heading.Text = title;
        description.Text = text;
        action.Content = button;
        action.Visibility = button == null ? Visibility.Collapsed : Visibility.Visible;
        later.Content = button == "重启更新" ? "稍后" : downloading ? "后台下载" : "关闭";
        progress.Visibility = downloading ? Visibility.Visible : Visibility.Collapsed;
        Tooltip(title);
        update.Text = button == "重启更新" ? "重启更新至 v" + release.version + "…" :
            button == null ? title : button == "重试" ? "重试更新…" : "检查更新";
    }

    void Ready(string message) {
        var notes = release.notes ?? "";
        if (notes.Length > 300) notes = notes.Substring(0, 300) + "…";
        Status("v" + release.version + " 已下载并验证", (notes.Length == 0 ? "" : notes + "\n\n") +
            message + " 请先保存工作。选择稍后可从托盘右键菜单重新打开。", "重启更新");
    }

    void Discard() {
        if (ready != null) ready.Dispose();
        ready = null;
        release = null;
    }

    async void Check(bool manual, bool restart) {
        if (!canUpdate || busy || stop.IsCancellationRequested) return;
        busy = true;
        confirming = restart;
        quit.Enabled = !restart;
        try {
            if (manual || ready == null) Status(restart ? "正在确认发布状态…" : "正在检查更新…", "当前版本 v" + Build.Version);
            if (manual) Show(true);
            var data = await Task.Run(() => Managed.Fetch(server, stop.Token));
            if (stop.IsCancellationRequested) return;
            var item = data.update;
            if (!data.config.checkUpdates || data.brand == null || data.brand.id != Build.BrandId || !Managed.Newer(item)) {
                Discard();
                Status(data.config.checkUpdates ? "当前没有可用更新" : "管理员已暂停更新", "当前版本 v" + Build.Version, "重新检查");
                return;
            }
            Managed.Verify(server, item);
            if (ready != null && release.version == item.version && release.sha256 == item.sha256) {
                Ready("重启后将安装更新并重新打开客户端。");
                if (restart && confirming) await RequestClose();
                return;
            }

            // A replacement must be downloaded, verified and confirmed separately.
            Discard();
            var title = "正在下载 v" + item.version;
            Status(title, "下载完成后会提示你重启更新，可继续工作。", null, true);
            progress.Value = 0;
            var report = new Progress<int>(value => {
                if (stop.IsCancellationRequested || !busy || ready != null) return;
                progress.Value = value;
                heading.Text = value == 100 ? "正在验证安装包…" : title + "  " + value + "%";
                update.Text = heading.Text;
                Tooltip(heading.Text);
            });
            ready = await Task.Run(() => new Managed.Installer(server, item, stop.Token, report));
            if (stop.IsCancellationRequested) return;
            release = item;
            Ready("重启后将安装更新并重新打开客户端。");
            Show(false);
        } catch (Exception) {
            if (stop.IsCancellationRequested) return;
            Discard();
            Status("更新未完成", "请检查网络和磁盘空间。若问题持续，请联系管理员检查发布签名。当前版本仍可正常使用。", "重试");
        } finally {
            busy = false;
            confirming = false;
            quit.Enabled = true;
            if (stop.IsCancellationRequested) dispatcher.BeginInvokeShutdown(DispatcherPriority.Normal);
        }
    }

    async Task RequestClose() {
        lock (gate) {
            app.Refresh();
            if (app.HasExited || !app.CloseMainWindow()) {
                Ready("无法关闭工作区，请返回工作区确认后重试。");
                return;
            }
            approved = ready;
            ready = null;
        }
        window.Hide();
        Status("等待工作区退出…", "请在工作区处理尚未保存的内容。");
        await Task.Delay(15000, stop.Token);
        lock (gate) {
            if (approved == null || app.HasExited) return;
            // A cancelled close must not turn a later ordinary exit into an install.
            ready = approved;
            approved = null;
        }
        Ready("工作区仍在运行，已暂停重启。");
        Show(false);
    }

    // Called only after the host reports a normal workspace exit.
    public Managed.Installer Take() {
        lock (gate) {
            var result = approved;
            approved = null;
            return result;
        }
    }

    public void Dispose() {
        stop.Cancel();
        var ui = dispatcher;
        if (ui != null) ui.BeginInvoke(new Action(() => {
            if (window != null) window.Close();
            if (!busy) ui.BeginInvokeShutdown(DispatcherPriority.Normal);
        }));
        if (thread == null || thread.Join(2000)) stop.Dispose();
    }
}
