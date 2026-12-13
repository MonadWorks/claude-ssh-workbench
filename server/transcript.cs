// Runs in Windows PowerShell's .NET Framework. Read native transcripts locally;
// return only conversation labels and short text previews across SSH.
using System;
using System.IO;
using System.Globalization;
using System.Text;
using System.Collections;
using System.Collections.Generic;
using System.Security.AccessControl;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

public static class WorkbenchTranscript {
    public static void Rename(string file, string title) {
        var record = new { type = "custom-title", customTitle = title, sessionId = Path.GetFileNameWithoutExtension(file) };
        var bytes = Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(record) + "\n");
        // FILE_APPEND_DATA lets Windows append this single record atomically alongside Claude.
        using (var stream = new FileStream(file, FileMode.Open, FileSystemRights.AppendData,
                   FileShare.ReadWrite | FileShare.Delete, 4096, FileOptions.None)) {
            stream.Write(bytes, 0, bytes.Length);
        }
    }
    static readonly Regex whitespace = new Regex(@"\s+");
    static readonly Regex internalLabel = new Regex(@"^(?:workbench-)?[0-9a-f-]{36}$", RegexOptions.IgnoreCase);
    static string Clean(string value) {
        if (String.IsNullOrWhiteSpace(value)) return "";
        var text = whitespace.Replace(value, " ").Trim();
        if (text.StartsWith("<") || internalLabel.IsMatch(text) ||
            text.StartsWith("This session is being continued from a previous conversation")) return "";
        return text.Length <= 200 ? text : text.Substring(0, 200);
    }
    static object Get(IDictionary<string, object> row, string key) {
        object value;
        return row != null && row.TryGetValue(key, out value) ? value : null;
    }
    static string Prompt(object content) {
        if (content is string) return Clean((string)content);
        var blocks = content as IList;
        if (blocks != null) foreach (var block in blocks) {
            var part = block as IDictionary<string, object>;
            if (Get(part, "type") as string != "text") continue;
            var text = Clean(Get(part, "text") as string);
            if (text.Length > 0) return text;
        }
        return "";
    }
    public static string[] Read(string file) {
        string cwd = "", custom = "", auto = "", summary = "", first = "", latest = "";
        string sessionId = Path.GetFileNameWithoutExtension(file);
        DateTimeOffset lastUser = DateTimeOffset.MinValue;
        var json = new JavaScriptSerializer();
        using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read,
                   FileShare.ReadWrite | FileShare.Delete, 65536, FileOptions.SequentialScan))
        using (var reader = new StreamReader(stream, Encoding.UTF8, true, 65536)) {
            string line;
            while ((line = reader.ReadLine()) != null) {
                // API snapshots and tool output can be megabytes long. Claude
                // serializes one compact JSON object per line, with type near the start.
                if (line.StartsWith("{\"type\":\"api-", StringComparison.Ordinal)) continue;
                int prefix = Math.Min(2048, line.Length);
                if (line.IndexOf("\"type\":\"user\"", 0, prefix, StringComparison.Ordinal) < 0 &&
                    !line.StartsWith("{\"type\":\"custom-title\"") && !line.StartsWith("{\"type\":\"ai-title\"") &&
                    !line.StartsWith("{\"type\":\"summary\"") && !line.StartsWith("{\"type\":\"last-prompt\"")) continue;
                if (line.Length > 524288 && line.IndexOf("\"type\":\"user\"", 0, prefix, StringComparison.Ordinal) < 0) continue;
                json.MaxJsonLength = Math.Max(524288, line.Length);
                IDictionary<string, object> row;
                try { row = json.DeserializeObject(line) as IDictionary<string, object>; }
                catch (ArgumentException) { continue; }
                catch (InvalidOperationException) { continue; }
                if (Object.Equals(Get(row, "isSidechain"), true) || Object.Equals(Get(row, "isMeta"), true)) continue;
                switch (Get(row, "type") as string) {
                    case "custom-title":
                        var name = (Get(row, "customTitle") as string ?? "").Trim();
                        if (!internalLabel.IsMatch(name)) custom = name;
                        break;
                    case "ai-title": auto = Clean(Get(row, "aiTitle") as string); break;
                    case "summary": summary = Clean(Get(row, "summary") as string); break;
                    case "last-prompt":
                        var last = Clean(Get(row, "lastPrompt") as string);
                        if (last.Length > 0) latest = last;
                        break;
                    case "user":
                        cwd = Get(row, "cwd") as string ?? cwd;
                        if (Object.Equals(Get(row, "isCompactSummary"), true) || Get(row, "toolUseResult") != null ||
                            Get(row, "sourceToolAssistantUUID") != null || Get(row, "sourceToolUseID") != null) break;
                        var message = Get(row, "message") as IDictionary<string, object>;
                        var content = Get(message, "content");
                        var text = Prompt(content);
                        var blocks = content as IList;
                        bool attachment = false, toolResult = false;
                        if (blocks != null) foreach (var block in blocks) {
                            var kind = Get(block as IDictionary<string, object>, "type") as string;
                            if (kind == "image" || kind == "document") attachment = true;
                            if (kind == "tool_result") toolResult = true;
                        }
                        DateTimeOffset sent;
                        string owner = Get(row, "sessionId") as string;
                        if (!toolResult && (text.Length > 0 || attachment) && (owner == null || owner == sessionId) &&
                            DateTimeOffset.TryParse(Get(row, "timestamp") as string, CultureInfo.InvariantCulture,
                                DateTimeStyles.AssumeUniversal, out sent) && sent > lastUser) lastUser = sent;
                        if (text.Length > 0) { if (first.Length == 0) first = text; latest = text; }
                        break;
                }
            }
        }
        foreach (var title in new[] { custom, auto, summary, first, latest })
            if (cwd.Length > 0 && title.Length > 0) return new[] { cwd, title, latest, lastUser == DateTimeOffset.MinValue ? "0" :
                lastUser.ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture) };
        if (cwd.Length > 0 && lastUser != DateTimeOffset.MinValue)
            return new[] { cwd, "Attachment", "", lastUser.ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture) };
        return null;
    }
}
