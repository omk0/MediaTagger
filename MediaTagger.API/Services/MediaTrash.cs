using System.Diagnostics;
using Microsoft.VisualBasic.FileIO;

namespace MediaTagger.API.Services;

/// <summary>Deletes photos and videos: into the recycle bin where there is one.</summary>
public class MediaTrash
{
    private readonly TagsService _tags;
    private readonly FileSystemService _files;

    public MediaTrash(TagsService tags, FileSystemService files)
    {
        _tags = tags;
        _files = files;
    }

    public void Delete(string filePath)
    {
        // The file goes first: if the bin refuses it, nothing about it has changed.
        Send(filePath);
        // Its tags are kept aside for a while, so a restore from the bin brings them back.
        try { _tags.RemoveFileTags(filePath); }
        catch (TagsFileUnreadableException) { /* the stale entry is harmless; the file is gone */ }
        _files.InvalidateFolder(Path.GetDirectoryName(filePath) ?? "");
    }

    /// <summary>
    /// Windows has no recycle bin on network drives and deletes there for good; Linux
    /// (a NAS) has none that a server process can use.
    /// </summary>
    public static bool Keeps(string filePath)
    {
        if (OperatingSystem.IsMacOS()) return true;
        if (!OperatingSystem.IsWindows()) return false;
        if (filePath.StartsWith(@"\\") || filePath.StartsWith("//")) return false;
        try
        {
            var root = Path.GetPathRoot(filePath);
            return !string.IsNullOrEmpty(root) && new DriveInfo(root).DriveType != DriveType.Network;
        }
        catch (Exception ex) when (ex is ArgumentException or IOException) { return false; }
    }

    protected virtual void Send(string filePath)
    {
        if (OperatingSystem.IsWindows())
        {
            // The same call a PowerShell one-liner would make, without paying for
            // a PowerShell start-up on every delete.
            FileSystem.DeleteFile(filePath, UIOption.OnlyErrorDialogs, RecycleOption.SendToRecycleBin);
        }
        else if (OperatingSystem.IsMacOS())
        {
            var escapedPath = filePath.Replace("\\", "\\\\").Replace("\"", "\\\"");
            var psi = new ProcessStartInfo
            {
                FileName = "osascript",
                Arguments = "-e \"tell application \\\"Finder\\\" to delete POSIX file \\\"" + escapedPath + "\\\"\"",
                CreateNoWindow = true,
                UseShellExecute = false
            };
            Process.Start(psi)?.WaitForExit(10000);
        }
        else
        {
            File.Delete(filePath);
        }
    }
}
