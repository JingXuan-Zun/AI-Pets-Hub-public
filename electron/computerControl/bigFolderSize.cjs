const { spawnScript } = require('./jsonScript.cjs');

// How big a very full folder is ("C 盘什么最占地方", 12-25). Asking for every file one by one got through
// 13 of 270 GB in 25 s; Windows hands out the sizes together with the names, and many folders are
// read at once.

const COUNTER = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
public sealed class DesktopPetPart { public string Path; public bool Folder; public long Bytes; public long Files; public int Open; }
public static class DesktopPetSizes {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)]
  struct Found { public uint Attributes; public long Created; public long Read; public long Written; public uint SizeHigh; public uint SizeLow; public uint Tag; public uint Other; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string Short; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr FindFirstFileEx(string name, int level, out Found found, int search, IntPtr filter, int flags);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool FindNextFile(IntPtr handle, out Found found);
  [DllImport("kernel32.dll")] static extern bool FindClose(IntPtr handle);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint GetCompressedFileSize(string name, out uint high);
  /** What it takes on the disk: files with holes (disk images of phones and Docker) say far more than that. */
  static long SizeOf(ref Found found, string folder) {
    if ((found.Attributes & 0x400000) != 0) return 0;
    if ((found.Attributes & 0x1A00) != 0) { uint high; uint low = GetCompressedFileSize(folder + "\\" + found.Name, out high); if (low != 0xffffffff || high != 0) return ((long)high << 32) | low; }
    return ((long)found.SizeHigh << 32) | found.SizeLow;
  }
  sealed class Job { public string Folder; public DesktopPetPart Part; }
  static readonly IntPtr None = new IntPtr(-1);
  static IEnumerable<Found> Inside(string folder) {
    Found found; var handle = FindFirstFileEx(folder + "\\*", 1, out found, 0, IntPtr.Zero, 2); if (handle == None) yield break;
    try { do { if (found.Name != "." && found.Name != "..") yield return found; } while (FindNextFile(handle, out found)); } finally { FindClose(handle); }
  }
  public static bool Complete;
  public static List<DesktopPetPart> Count(string root, int seconds) {
    var clock = Stopwatch.StartNew(); var parts = new List<DesktopPetPart>(); var jobs = new ConcurrentStack<Job>(); int open = 0; bool late = false;
    string prefix = root.StartsWith("\\\\") ? root.TrimEnd('\\') : "\\\\?\\" + root.TrimEnd('\\');
    foreach (var found in Inside(prefix)) {
      // Links lead elsewhere; a file that is only in the cloud takes no room here.
      bool folder = (found.Attributes & 0x10) != 0; if (folder && (found.Attributes & 0x400) != 0) continue;
      var part = new DesktopPetPart { Path = root.TrimEnd('\\') + "\\" + found.Name, Folder = folder }; parts.Add(part);
      if (folder) { part.Open = 1; open++; jobs.Push(new Job { Folder = prefix + "\\" + found.Name, Part = part }); } else { part.Files = 1; var entry = found; part.Bytes = SizeOf(ref entry, prefix); }
    }
    var threads = new List<Thread>();
    for (int i = 0; i < 16; i++) {
      var thread = new Thread(() => {
        Job job;
        while (Volatile.Read(ref open) > 0) {
          if (clock.Elapsed.TotalSeconds > seconds) { late = true; return; }
          if (!jobs.TryPop(out job)) { Thread.Sleep(1); continue; }
          long bytes = 0, files = 0;
          foreach (var found in Inside(job.Folder)) {
            if ((found.Attributes & 0x10) == 0) { files++; var entry = found; bytes += SizeOf(ref entry, job.Folder); }
            else if ((found.Attributes & 0x400) == 0) { Interlocked.Increment(ref open); Interlocked.Increment(ref job.Part.Open); jobs.Push(new Job { Folder = job.Folder + "\\" + found.Name, Part = job.Part }); }
          }
          Interlocked.Add(ref job.Part.Bytes, bytes); Interlocked.Add(ref job.Part.Files, files); Interlocked.Decrement(ref job.Part.Open); Interlocked.Decrement(ref open);
        }
      }) { IsBackground = true }; threads.Add(thread); thread.Start();
    }
    foreach (var thread in threads) thread.Join();
    Complete = !late; parts.Sort((a, b) => b.Bytes.CompareTo(a.Bytes)); return parts;
  }
}
"@
`;

async function bigFolderSize(root, { limit = 15, run = spawnScript, seconds = 60 } = {}) {
  const parts = JSON.parse(await run(`${COUNTER}
$parts = [DesktopPetSizes]::Count('${root.replace(/'/gu, "''")}', ${seconds})
@{ complete = [DesktopPetSizes]::Complete; bytes = [long]($parts | Measure-Object Bytes -Sum).Sum; files = [long]($parts | Measure-Object Files -Sum).Sum; entries = @($parts | Select-Object -First ${limit} | ForEach-Object { @{ path = $_.Path; kind = $(if ($_.Folder) { 'directory' } else { 'file' }); bytes = $_.Bytes; partial = ($_.Open -gt 0) } }) } | ConvertTo-Json -Depth 4 -Compress`, (seconds + 30) * 1000));
  return { ...parts, ok: true };
}

module.exports = { bigFolderSize };
