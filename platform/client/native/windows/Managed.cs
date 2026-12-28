using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Cache;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Media.Imaging;

// This pre-login client never receives account credentials or a server-supplied trust anchor.
static class Managed {
    static Managed() {
        // The standalone Framework compiler otherwise targets legacy TLS defaults.
        ServicePointManager.SecurityProtocol = SecurityProtocolType.SystemDefault;
    }

    public sealed class Brand {
        public string id { get; set; }
        public string name { get; set; }
        public string subtitle { get; set; }
        public string logoUrl { get; set; }
        public string iconUrl { get; set; }
        public string vendor { get; set; }
        public string copyright { get; set; }
        public string accent { get; set; }
    }
    public sealed class Configuration {
        public string announcement { get; set; }
        public bool checkUpdates { get; set; }
        public bool? allowServerChange { get; set; }
        public bool? showTemplates { get; set; }
        public bool? showQuickStart { get; set; }
        public bool? colorIcons { get; set; }
    }
    public sealed class Release {
        public string brand { get; set; }
        public string channel { get; set; }
        public string version { get; set; }
        public string notes { get; set; }
        public string url { get; set; }
        public string sha256 { get; set; }
        public long size { get; set; }
        public string signature { get; set; }
    }
    public sealed class Bootstrap {
        public bool supportsDeviceLogin { get; set; }
        public Brand brand { get; set; }
        public Configuration config { get; set; }
        public Release update { get; set; }
    }

    internal static string Product { get { return Branding.Preset == null ? "prism-windows-x64-v1" : "prism-windows-x64-v2"; } }

    static Uri Asset(Uri origin, string kind, string value) {
        // Exactly one URL-safe identifier. No userinfo, query, path traversal or redirects.
        if (String.IsNullOrEmpty(value) ||
            !Regex.IsMatch(value, @"\A/api/client/" + kind + @"/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,255}\z"))
            throw new InvalidDataException("资源路径无效");
        return new Uri(origin, value);
    }

    static long Read(Uri url, Stream target, long limit, CancellationToken stop, IProgress<int> progress = null) {
        var request = (HttpWebRequest)WebRequest.Create(url);
        request.AllowAutoRedirect = false;
        request.UseDefaultCredentials = false;
        request.CachePolicy = new RequestCachePolicy(RequestCacheLevel.NoCacheNoStore);
        request.Timeout = progress == null ? 5000 : 15000;
        request.ReadWriteTimeout = progress == null ? 5000 : 30000;
        using (var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop)) {
            deadline.CancelAfter(progress == null ? 8000 : 1800000);
            using (deadline.Token.Register(request.Abort))
            using (var response = (HttpWebResponse)request.GetResponse()) {
                if (response.StatusCode != HttpStatusCode.OK || response.ContentLength > limit)
                    throw new InvalidDataException();
                var buffer = new byte[65536];
                long total = 0;
                int percent = 0;
                using (var stream = response.GetResponseStream()) {
                    int count;
                    while ((count = stream.Read(buffer, 0, buffer.Length)) > 0) {
                        deadline.Token.ThrowIfCancellationRequested();
                        total += count;
                        if (total > limit) throw new InvalidDataException();
                        target.Write(buffer, 0, count);
                        if (progress != null && (int)(total * 100 / limit) > percent) {
                            percent = (int)(total * 100 / limit);
                            progress.Report(percent);
                        }
                    }
                }
                return total;
            }
        }
    }

    public static Bootstrap Fetch(Uri origin, CancellationToken stop) {
        var url = new Uri(origin, "/api/client/bootstrap?platform=windows&arch=x64&channel=" +
            Build.Channel + "&version=" + Build.Version + (Branding.Preset == null ? "" : "&brand=" + Build.BrandId));
        using (var data = new MemoryStream()) {
            Read(url, data, 65536, stop);
            var json = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 10 };
            var result = json.Deserialize<Bootstrap>(new UTF8Encoding(false, true).GetString(data.ToArray()));
            if (result == null || result.config == null) throw new InvalidDataException();
            return result;
        }
    }

    public static byte[] ImageBytes(Uri origin, string source, CancellationToken stop) {
        using (var data = new MemoryStream()) {
            Read(Asset(origin, "logo", source), data, 131072, stop);
            return data.ToArray();
        }
    }

    public static BitmapImage Decode(byte[] bytes) {
        using (var data = new MemoryStream(bytes)) {
            if (bytes.Length > 131072 || data.Length < 33 || BitConverter.ToString(bytes, 0, 16) != "89-50-4E-47-0D-0A-1A-0A-00-00-00-0D-49-48-44-52")
                throw new InvalidDataException();
            for (int i = 16; i <= 20; i += 4) {
                int dimension = IPAddress.NetworkToHostOrder(BitConverter.ToInt32(bytes, i));
                if (dimension < 1 || dimension > 1024) throw new InvalidDataException();
            }
            data.Position = 0;
            var image = new BitmapImage();
            image.BeginInit();
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.StreamSource = data;
            image.EndInit();
            image.Freeze();
            return image;
        }
    }

    public static bool Newer(Release item) {
        if (item == null || item.channel != Build.Channel || item.version == null ||
            item.brand != (Branding.Preset == null ? null : Build.BrandId) ||
            !Regex.IsMatch(item.version, @"\A(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}\z")) return false;
        var version = new Version(item.version);
        return version.Major <= 65534 && version.Minor <= 65534 && version.Build <= 65534 &&
            version > new Version(Build.Version);
    }

    public static Uri Verify(Uri origin, Release item) {
        if (!Newer(item) || (Branding.Preset != null && !Branding.IsHome(origin)) ||
            item.size < 1 || item.size > 1073741824 ||
            !Regex.IsMatch(item.sha256 ?? "", @"\A[0-9a-fA-F]{64}\z") ||
            String.IsNullOrEmpty(item.signature) || item.signature.Length > 700 || Build.Modulus.Length == 0)
            throw new InvalidDataException();
        var url = Asset(origin, "download", item.url);
        var product = Branding.Preset == null ? Product : Product + "\n" + Build.BrandId;
        string text = String.Join("\n", product, item.channel, item.version,
            item.size.ToString(CultureInfo.InvariantCulture), item.sha256.ToLowerInvariant());
        using (var key = RSA.Create()) {
            key.ImportParameters(new RSAParameters {
                Modulus = Convert.FromBase64String(Build.Modulus),
                Exponent = Convert.FromBase64String(Build.Exponent)
            });
            if (!key.VerifyData(Encoding.UTF8.GetBytes(text), Convert.FromBase64String(item.signature),
                HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) throw new InvalidDataException();
        }
        return url;
    }

    public sealed class Installer : IDisposable {
        public static bool Registered {
            get {
                var directory = Microsoft.Win32.Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenCodePrism",
                    "InstallLocation", null) as string;
                return !String.IsNullOrEmpty(directory) && String.Equals(Path.Combine(directory, "Prism.exe"),
                    typeof(Managed).Assembly.Location, StringComparison.OrdinalIgnoreCase);
            }
        }
        public string Version { get; private set; }
        readonly string directory = Path.Combine(Path.GetTempPath(), "OpenCodePrism-" + Guid.NewGuid().ToString("N"));
        readonly string path;
        FileStream verified;
        bool started;

        public Installer(Uri server, Release item, CancellationToken stop, IProgress<int> progress) {
            var url = Verify(server, item);
            Version = item.version;
            path = Path.Combine(directory, "PrismSetup.exe");
            Directory.CreateDirectory(directory);
            try {
                using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    if (Read(url, file, item.size, stop, progress) != item.size) throw new InvalidDataException();
                stop.ThrowIfCancellationRequested();
                // Keep this handle open from validation through process creation to block file replacement.
                verified = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
                using (var sha = SHA256.Create()) {
                    var actual = BitConverter.ToString(sha.ComputeHash(verified)).Replace("-", "");
                    if (!String.Equals(actual, item.sha256, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                }
                var info = FileVersionInfo.GetVersionInfo(path);
                if ((Branding.Preset == null && info.ProductName != "OpenCode Prism") || info.ProductVersion != item.version ||
                    info.Comments != Product + "/" + Build.Channel + (Branding.Preset == null ? "" : "/" + Build.BrandId))
                    throw new InvalidDataException();
                stop.ThrowIfCancellationRequested();
            } catch {
                Dispose();
                throw;
            }
        }

        public void Start() {
            using (var process = Process.Start(new ProcessStartInfo {
                FileName = path, Arguments = Registered ? "/S /PRISMUPDATE" : "",
                UseShellExecute = false, WorkingDirectory = directory
            })) {
                if (process == null) throw new IOException();
                started = true;
            }
        }

        public void Dispose() {
            if (verified != null) verified.Dispose();
            if (started) return;
            try { File.Delete(path); Directory.Delete(directory); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
