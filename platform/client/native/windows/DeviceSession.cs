using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

// Only the Windows host persists a remembered device. Keep this separate from
// one-shot upgrade handoffs and from the CLI's per-workspace data directories.
static class DeviceSession {
    sealed class Device {
        public string refreshToken { get; set; }
        public long expires { get; set; }
        public long? space { get; set; }
        public string model { get; set; }
    }
    sealed class Entry {
        public string origin { get; set; }
        public Device device { get; set; }
    }
    static readonly string FileName = Path.Combine(Environment.GetFolderPath(
        Environment.SpecialFolder.LocalApplicationData), "OpenCode Prism", "User Data", "login", "device.dat");
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16384, RecursionLimit = 6 };
    public static bool Failed { get; private set; }

    static byte[] Context(string origin) {
        return Encoding.UTF8.GetBytes("Prism device v1\n" + Build.BrandId + "\n" + Build.Channel + "\n" + origin);
    }

    static bool Valid(Device value) {
        return value != null && Regex.IsMatch(value.refreshToken ?? "", @"\A[a-f0-9]{64}\z") &&
            value.expires > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }

    static void Clear() {
        try { File.Delete(FileName); }
        catch (IOException) { Failed = true; }
        catch (UnauthorizedAccessException) { Failed = true; }
    }

    static void Persist(Entry entry) {
        var blob = ProtectedData.Protect(Encoding.UTF8.GetBytes(Json.Serialize(entry)), Context(entry.origin),
            DataProtectionScope.CurrentUser);
        Directory.CreateDirectory(Path.GetDirectoryName(FileName));
        var temp = FileName + "." + Guid.NewGuid().ToString("N");
        try {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                file.Write(blob, 0, blob.Length);
                file.Flush(true);
            }
            if (File.Exists(FileName)) File.Replace(temp, FileName, null);
            else File.Move(temp, FileName);
        } finally {
            File.Delete(temp);
        }
    }

    // Consume device notifications on the same pipe as their originating account
    // command, before returning control to the UI or starting the workspace.
    public static bool Handle(string line, Uri server) {
        const string save = "DEVICE_SAVE ";
        const string clear = "DEVICE_CLEAR ";
        bool remove = line.StartsWith(clear, StringComparison.Ordinal);
        if (!remove && !line.StartsWith(save, StringComparison.Ordinal)) return false;
        try {
            var entry = Json.Deserialize<Entry>(line.Substring(remove ? clear.Length : save.Length));
            if (server == null || entry == null || LoginPage.Service(entry.origin) != server) return true;
            Failed = false;
            if (remove) Clear();
            else if (Valid(entry.device)) Persist(entry);
            else throw new InvalidDataException();
        } catch (Exception) {
            // A previous refresh token cannot be reused after rotation.
            Clear();
            Failed = true;
        }
        return true;
    }

    public static string Resume(string origin) {
        if (LoginPage.Service(origin) == null || !File.Exists(FileName)) return null;
        try {
            byte[] blob;
            using (var file = new FileStream(FileName, FileMode.Open, FileAccess.Read, FileShare.Read)) {
                if (file.Length > 65536) throw new InvalidDataException();
                blob = new BinaryReader(file).ReadBytes((int)file.Length);
            }
            var bytes = ProtectedData.Unprotect(blob, Context(origin), DataProtectionScope.CurrentUser);
            var entry = Json.Deserialize<Entry>(Encoding.UTF8.GetString(bytes));
            if (entry == null || entry.origin != origin || !Valid(entry.device)) {
                Clear();
                return null;
            }
            var device = new System.Collections.Generic.Dictionary<string, object> {
                { "refreshToken", entry.device.refreshToken }, { "expires", entry.device.expires }
            };
            if (entry.device.space.HasValue) device["space"] = entry.device.space.Value;
            if (entry.device.model != null) device["model"] = entry.device.model;
            return Json.Serialize(new { action = "resumeDevice", origin, device });
        } catch (Exception) {
            Clear();
            return null;
        }
    }
}
