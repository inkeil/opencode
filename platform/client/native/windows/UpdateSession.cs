using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

// Only an explicitly approved restart may leave a short-lived session for the next
// version. Neither the installer nor any child process needs access to the token.
static class UpdateSession {
    sealed class Transfer {
        public string origin { get; set; }
        public object account { get; set; }
        public long deadline { get; set; }
    }

    static readonly string FileName = Path.Combine(Environment.GetFolderPath(
        Environment.SpecialFolder.LocalApplicationData), "OpenCode Prism", "User Data", "login", "pending-update.dat");

    static byte[] Context(string version) {
        return Encoding.UTF8.GetBytes("Prism update\n" + Build.BrandId + "\n" + Build.Channel + "\n" + version);
    }

    public static void Clear() {
        try { File.Delete(FileName); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    public static bool Save(string payload, Uri server, string version) {
        try {
            if (payload.Length > 16384 || server == null) return false;
            var json = new JavaScriptSerializer();
            var item = json.Deserialize<Transfer>(payload);
            if (item == null || item.account == null || LoginPage.Service(item.origin) != server) return false;
            item.deadline = DateTime.UtcNow.AddMinutes(10).Ticks;
            var blob = ProtectedData.Protect(Encoding.UTF8.GetBytes(json.Serialize(item)), Context(version),
                DataProtectionScope.CurrentUser);
            Directory.CreateDirectory(Path.GetDirectoryName(FileName));
            using (var file = new FileStream(FileName, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                file.Write(blob, 0, blob.Length);
                file.Flush(true);
            }
            return true;
        } catch (Exception) {
            Clear();
            return false;
        }
    }

    public static string Consume(string origin) {
        try {
            byte[] blob;
            using (var file = new FileStream(FileName, FileMode.Open, FileAccess.Read, FileShare.None,
                4096, FileOptions.DeleteOnClose)) {
                if (file.Length > 65536) return null;
                blob = new BinaryReader(file).ReadBytes((int)file.Length);
            }
            var bytes = ProtectedData.Unprotect(blob, Context(Build.Version), DataProtectionScope.CurrentUser);
            var json = new JavaScriptSerializer();
            var item = json.Deserialize<Transfer>(Encoding.UTF8.GetString(bytes));
            var now = DateTime.UtcNow;
            if (item == null || item.deadline <= now.Ticks || item.deadline > now.AddMinutes(10).Ticks ||
                item.account == null || item.origin != origin || LoginPage.Service(origin) == null) return null;
            return json.Serialize(new { action = "resume", origin, item.account });
        } catch (Exception) {
            Clear();
            return null;
        }
    }
}