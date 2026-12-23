using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace MediaTagger.API.Services;

/// <summary>
/// Tells two copies from one file reached by two paths: a share opened both as Z:\ and as
/// \\nas\photos, a link, a hard link. The bytes match either way, but deleting "the other
/// copy" of the second kind deletes the only one.
/// </summary>
public static class FileIdentity
{
    /// <summary>The same text for the same file on disk; null when it cannot be told.</summary>
    public static string? Of(string path)
    {
        try
        {
            if (!OperatingSystem.IsWindows())
                return new FileInfo(path).ResolveLinkTarget(returnFinalTarget: true)?.FullName ?? Path.GetFullPath(path);

            using var handle = File.OpenHandle(path, FileMode.Open, FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete);
            if (!GetFileInformationByHandle(handle, out var info)) return null;
            var index = ((ulong)info.IndexHigh << 32) | info.IndexLow;
            return index == 0 ? null : $"{info.VolumeSerialNumber:X8}:{index:X16}";
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return null; }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct FileInformation
    {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created;
        public System.Runtime.InteropServices.ComTypes.FILETIME Accessed;
        public System.Runtime.InteropServices.ComTypes.FILETIME Written;
        public uint VolumeSerialNumber;
        public uint SizeHigh;
        public uint SizeLow;
        public uint Links;
        public uint IndexHigh;
        public uint IndexLow;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileInformation information);
}
