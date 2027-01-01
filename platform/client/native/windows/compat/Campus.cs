using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Obj = System.Collections.Generic.Dictionary<string, object>;

// An optional fixed-campus build for hosts without the Rust launcher template.
// Only the public preset is embedded. Bun owns authorization via private pipes.
partial class Campus : Form {
    static string GatewayOrigin;
    static string BrandID;
    static string ClientVersion;
    static Obj preset;
    static void LoadPreset() {
        var stream=typeof(Campus).Assembly.GetManifestResourceStream("campus.json");
        using (var reader=new StreamReader(stream,Encoding.UTF8))
            preset=new JavaScriptSerializer().Deserialize<Obj>(reader.ReadToEnd());
        var brand=Map(preset,"brand");
        GatewayOrigin=Field(preset,"origin");
        BrandID=Field(brand,"id");
        ClientVersion=Field(preset,"version");
        Uri parsed;
        Guid id;
        if (!Uri.TryCreate(GatewayOrigin,UriKind.Absolute,out parsed) ||
            parsed.Scheme!="https" || parsed.UserInfo.Length>0 ||
            parsed.GetLeftPart(UriPartial.Authority)!=GatewayOrigin ||
            !Guid.TryParseExact(BrandID,"D",out id) || Field(brand,"name")!="数智黄淮" ||
            Field(brand,"filePrefix")!="SmartHuanghuai" || Field(preset,"platform")!="windows-x64")
            throw new InvalidDataException();
    }
    readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    readonly string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SmartHuanghuai", "User Data");
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly Timer timer = new Timer { Interval = 720 };
    readonly NotifyIcon tray = new NotifyIcon();
    readonly List<int> ids = new List<int>();
    readonly Queue<string> outputs = new Queue<string>();
    readonly Obj display;
    Process bridge, workspace;
    StreamWriter send;
    string phase = "starting", action = "", url = "";
    Obj account;
    bool quitting, alive, closing;
    int time, marked;
    readonly Bitmap logo;
    readonly Icon symbol;
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int action);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    static string Field(Obj obj, string k) { return obj != null && obj.ContainsKey(k) ? Convert.ToString(obj[k]) : ""; }
    static Obj Map(Obj obj, string k) { return obj != null && obj.ContainsKey(k) ? obj[k] as Obj : null; }
    static void Configure(ProcessStartInfo start, string root, string home) {
        var env = start.EnvironmentVariables;
        foreach (string key in env.Keys.Cast<string>().ToArray()) {
            var k = key.ToUpperInvariant();
            if (k.StartsWith("UPSTREAM_") || k.StartsWith("PLATFORM_") || k=="ADMIN_PASSWORD" || k.StartsWith("OPENCODE_") || k.StartsWith("PRISM_") || k.StartsWith("BUN_") || k.StartsWith("RUNE_") || k.StartsWith("NODE_") || k.StartsWith("XDG_") || k=="SSL_CERT_FILE" || k=="SSL_CERT_DIR") env.Remove(key);
        }
        env["PRISM_DEFAULT_ORIGIN"] = GatewayOrigin;
        env["PRISM_FIXED_ORIGIN"] = "1";
        env["PRISM_BRAND_ID"] = BrandID;
        env["PRISM_HOME"] = home;
        env["PRISM_PROJECT_CONFIG_NAME"] = "SmartHuanghuai";
        env["PRISM_DESKTOP"] = Path.Combine(root, @"desktop\SmartHuanghuai-desktop.exe");
        env["PRISM_CLI"] = Path.Combine(root, @"desktop\SmartHuanghuai-cli.exe");
        env["NO_PROXY"] = "127.0.0.1,localhost,::1," + new Uri(GatewayOrigin).Host + "," + env["NO_PROXY"];
        env["OPENCODE_DISABLE_AUTOUPDATE"] = "1";
        foreach (string name in new[]{"CONFIG","DATA","CACHE","STATE"}) env["XDG_"+name+"_HOME"]=Path.Combine(home,"login",name.ToLowerInvariant());
    }
    static ProcessStartInfo BridgeInfo(string root, string home) {
        string path = Path.Combine(root, @"platform\client\native\main.ts");
        string runtime = Path.Combine(root, @"runtime\bun.exe");
        var info = new ProcessStartInfo(runtime,"--no-env-file \""+path+"\"") {
            WorkingDirectory = Directory.CreateDirectory(Path.Combine(home,"Workspace")).FullName,
            CreateNoWindow = true, UseShellExecute = false, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        Configure(info, root, home);
        return info;
    }
    public Campus() {
        symbol = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        display=preset;
        using (var ms=new MemoryStream(Convert.FromBase64String(Field(display,"logo").Split(',')[1]))) using (var img=Image.FromStream(ms)) logo=new Bitmap(img);
        LayoutCampus(logo);
        Icon=symbol;
        AcceptButton=primary;
        primary.Enabled=false;
        primary.Click += delegate { Primary(); };
        secondary.Click += delegate { if (action=="") Command(phase=="waiting"?"cancel":"logout"); };
        spaces.SelectionChangeCommitted += delegate {
            int n=spaces.SelectedIndex;
            if (n>=0 && n<ids.Count && action=="") Command("select",new{action="select",space=ids[n],model=""});
        };
        tray.Icon=symbol;
        tray.Text="数智黄淮 · "+ClientVersion;
        var menu=new ContextMenuStrip();
        menu.Items.Add("打开数智黄淮",null,delegate{ Reveal(); });
        menu.Items.Add("个人模型使用说明",null,delegate {
            MessageBox.Show("进入工作区后，打开「设置 → 个人模型 → 添加个人模型」，填写服务地址、模型 ID 和自己的 API 密钥。个人模型由本机直连服务商，费用以服务商账单为准。","数智黄淮",MessageBoxButtons.OK,MessageBoxIcon.Information);
        });
        menu.Items.Add("退出",null,delegate { if (workspace!=null && !workspace.HasExited) { Reveal(); workspace.CloseMainWindow(); } else Close(); });
        tray.ContextMenuStrip=menu;
        tray.MouseClick+=delegate(object s, MouseEventArgs e){if(e.Button==MouseButtons.Left)Reveal();};
        Shown+=delegate { tray.Visible=true; Launch(); timer.Start(); };
        timer.Tick+=delegate{ TickBridge(); };
        FormClosing+=delegate(object sender,FormClosingEventArgs e) {
            if (closing || e.CloseReason!=CloseReason.UserClosing) return;
            if (phase=="workspace" || action=="enter") {e.Cancel=true;Hide();return;}
            if (bridge!=null&&!bridge.HasExited) {
                quitting=true; e.Cancel=true; primary.Enabled=secondary.Enabled=false;
                try { send.WriteLine("{\"action\":\"quit\"}"); send.Close(); } catch {}
                Hide();time=0;
            }
        };
        FormClosed+=delegate {
            timer.Stop();tray.Visible=false;tray.Dispose();
            if (send!=null) try { send.Dispose(); } catch {}
            if (bridge!=null) bridge.Dispose();
            if (workspace!=null) workspace.Dispose();
        };
    }

    void Launch() {
        phase="starting";
        bridge=new Process();
        bridge.StartInfo=BridgeInfo(root,home);
        bridge.ErrorDataReceived+=delegate {};
        bridge.OutputDataReceived+=delegate(object sender, DataReceivedEventArgs e) {
            lock(outputs) { if (e.Data!=null && !e.Data.StartsWith("DISPLAY ")) outputs.Enqueue(e.Data); }
        };
        bridge.Start();alive=true;
        send=new StreamWriter(bridge.StandardInput.BaseStream,new UTF8Encoding(false)){AutoFlush=true};
        bridge.BeginErrorReadLine();bridge.BeginOutputReadLine();
    }
    void Reveal() {
        if (workspace!=null && !workspace.HasExited) {
            workspace.Refresh();
            IntPtr window=workspace.MainWindowHandle;
            if (window!=IntPtr.Zero) {
                ShowWindowAsync(window,IsIconic(window)?9:5);SetForegroundWindow(window);return;
            }
        }
        Show();WindowState=FormWindowState.Normal;Activate();
    }
    void OpenLogin() {
        Uri uri;
        if (!Uri.TryCreate(url,UriKind.Absolute,out uri) || uri.GetLeftPart(UriPartial.Authority)!=GatewayOrigin || uri.AbsolutePath!="/oauth/authorize") throw new InvalidDataException();
        try {Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true}); }
        catch {note.Text="无法打开默认浏览器，请设置后重试。";}
    }
    void Primary() {
        if(action!="")return;
        if(phase=="waiting") { OpenLogin(); return; }
        if(phase=="signed") {
            if(Map(account,"active")==null){Command("status");return;}
            note.Text="正在准备工作区，请稍候…";
            Command("enter",new {action="enter",email=Field(account,"email"),space=Map(account,"active")["id"],model=Field(account,"model"),display=display});
        } else if(phase=="login") Command("login",new {action="login",origin=GatewayOrigin,remember=false,display=display});
    }
    void Command(string command,object value=null) {
        if(action!="" || quitting || phase=="workspace")return;
        action=command;
        bool poll=action=="poll";
        spaces.Enabled=primary.Enabled=secondary.Enabled=poll;
        try{send.WriteLine(json.Serialize(value??new {action=command}));}
        catch {Fail();}
    }
    void Idle() {
        phase="login";url="";action="";account=null;
        note.Text="请连接校园网或 iNode VPN。\r\n在本机浏览器中完成登录和授权。";
        secondary.Visible=spaces.Visible=identity.Visible=false;
        primary.Text="在浏览器中登录";primary.Enabled=true;
    }
    void ShowWorkspace(Obj data) {
        account=data;
        phase="signed";
        primary.Text="进入工作区";secondary.Text="切换账号";
        primary.Enabled=secondary.Enabled=spaces.Enabled=true;
        secondary.Visible=identity.Visible=spaces.Visible=true;
        var name=Field(data,"email");
        identity.Text=name.EndsWith("@campus.invalid")?"校园认证账号":name;
        spaces.Items.Clear();ids.Clear();
        var active=Map(data,"active");
        foreach(Obj s in (System.Collections.IEnumerable)data["spaces"]) {
            ids.Add(Convert.ToInt32(s["id"]));
            spaces.Items.Add(Field(s,"name"));
            if(Field(active,"id")==Field(s,"id")) spaces.SelectedIndex=ids.Count-1;
        }
        if(active==null) {note.Text="尚未加入工作区。请联系管理员，随后刷新。";primary.Text="刷新工作区";}
        else note.Text="进入后可在「设置 → 个人模型」中添加自己的模型。";
    }
    void Line(string line) {
        if (line.StartsWith("LOGIN ")) {
            workspace=null;Idle();Reveal();return;
        }
        if (line.StartsWith("WINDOW ")) {
            workspace=Process.GetProcessById(int.Parse(line.Substring(7)));marked=0;
            phase="workspace";
            Hide();return;
        }
        if(!line.StartsWith("RESULT "))return;
        var result=json.Deserialize<Obj>(line.Substring(7));
        string previous=action;action="";
        primary.Enabled=spaces.Enabled=secondary.Enabled=true;
        if(result.ContainsKey("error")) {
            if(phase!="signed" || Field(result,"expired")=="True")Idle();
            else ShowWorkspace(account);
            note.Text=Field(result,"error");return;
        }
        if(result.ContainsKey("authorization")) {
            url=Field(Map(result,"authorization"),"url");phase="waiting";
            primary.Text="重新打开浏览器";secondary.Text="取消";
            secondary.Visible=true;
            note.Text="请在浏览器中核对站点并允许桌面授权。完成后会自动返回。";
            OpenLogin();return;
        }
        if(Field(result,"waiting")=="True")return;
        if(Field(result,"running")=="True") {phase="workspace";primary.Enabled=secondary.Enabled=spaces.Enabled=false;return;}
        if(result.ContainsKey("data") && Map(result,"data")!=null) {ShowWorkspace(Map(result,"data"));return;}
        if(previous=="cancel" || previous=="logout")Idle();
    }
    void TickBridge() {
        try {
            if(quitting) {
                if(bridge.HasExited || ++time>35) {closing=true;Close();}
                return;
            }
            if(!alive)return;
            while(true){
                string line;
                lock(outputs){ if(outputs.Count==0)break;line=outputs.Dequeue();}
                Line(line);
            }
            if(bridge.HasExited) {
                if(phase=="workspace" && bridge.ExitCode==0){closing=true;Close();} else Fail();
                return;
            }
            if(phase=="waiting" && action=="") Command("poll");
            if(phase=="workspace" && workspace!=null && !workspace.HasExited && marked<12) {
                workspace.Refresh();var window=workspace.MainWindowHandle;
                if(window!=IntPtr.Zero) {
                    IntPtr reply;
                    for(int i=0;i<2;i++) SendMessageTimeout(window,128,(IntPtr)i,symbol.Handle,2,120,out reply);
                    marked++;
                }
            }
        } catch { Fail(); }
    }
    void Fail() {
        alive=false;action="";phase="failed";
        note.Text="工作区未正常启动或已经断开，请关闭后重试。";
        primary.Enabled=false;spaces.Visible=secondary.Visible=identity.Visible=false;
        Show();Activate();
    }
    static int Links(bool install) {
        string exe=Application.ExecutablePath;
        var existing=Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenCodePrism");
        if(existing==null)return 1;
        using(existing) {
            if((string)existing.GetValue("BrandId")!=BrandID ||
               !String.Equals((string)existing.GetValue("UninstallString"),"\""+Path.Combine(Path.GetDirectoryName(exe),"Uninstall.exe")+"\"",StringComparison.OrdinalIgnoreCase))return 1;
        }
        var shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic shortcuts=shell;
        string dir=Path.GetDirectoryName(exe);
        if(!File.Exists(Path.Combine(dir,".prism-install.ini")))return 1;
        foreach(var folder in new[]{Environment.SpecialFolder.DesktopDirectory,Environment.SpecialFolder.Programs}) {
            string target=Environment.GetFolderPath(folder);
            if(String.IsNullOrEmpty(target) || !Directory.Exists(target))continue;
            string path=Path.Combine(target,"数智黄淮.lnk");
            dynamic link=shortcuts.CreateShortcut(path);
            if(File.Exists(path) && !String.Equals(link.TargetPath,exe,StringComparison.OrdinalIgnoreCase))continue;
            if(!install) {if(File.Exists(path)) File.Delete(path);continue;}
            link.TargetPath=exe;link.WorkingDirectory=dir;link.Arguments="";
            link.Description="黄淮学院智能体工作台";link.IconLocation=exe+",0";link.Save();
        }
        if(install) {
            using(var key=Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenCodePrism",true)){
                if(key==null || (string)key.GetValue("BrandId")!=BrandID)return 1;
                key.SetValue("DisplayName","数智黄淮");key.SetValue("Publisher","黄淮学院");key.SetValue("DisplayIcon",exe+",0");
            }
        }
        return 0;
    }
    [STAThread] static int Main(string[] args) {
        bool registering=args.Length==1 && (args[0]=="--install-links" || args[0]=="--uninstall-links");
        try {
            LoadPreset();
            if(registering)return Links(args[0]=="--install-links");
            SetProcessDPIAware();
            Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
            bool first;
            using(var mutex=new System.Threading.Mutex(false,@"Local\OpenCodePrismDesktop",out first)) {
                if(!first) {MessageBox.Show("客户端已打开或正在安装。请在任务栏通知区域打开数智黄淮。","数智黄淮");return 0;}
                using(var app=new Campus())Application.Run(app);
            }
            return 0;
        } catch {
            if(!registering) MessageBox.Show("客户端启动失败，请检查安装文件是否完整。","数智黄淮");
            return 1;
        }
    }
}
