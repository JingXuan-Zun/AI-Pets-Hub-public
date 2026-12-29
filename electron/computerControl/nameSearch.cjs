const path = require('path');
const { spawnScript } = require('./jsonScript.cjs');

// Files AND folders by name, in one place or on all drives at once (12-26). The older search matched
// files only, one place at a time, and walked in the app's own thread: "is anything of the game
// left" took eight empty searches while its folder lay on D:, and the pet stood still for 25 s.

const SEARCHER = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
public sealed class DesktopPetNamed { public string Path; public bool Folder; public long Bytes; public long Written; public int Depth; }
public static class DesktopPetNames {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)]
  struct Found { public uint Attributes; public long Created; public long Read; public long Written; public uint SizeHigh; public uint SizeLow; public uint Tag; public uint Other; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string Short; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr FindFirstFileEx(string name, int level, out Found found, int search, IntPtr filter, int flags);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool FindNextFile(IntPtr handle, out Found found);
  [DllImport("kernel32.dll")] static extern bool FindClose(IntPtr handle);
  static readonly IntPtr None = new IntPtr(-1);
  sealed class Job { public string Folder; public int Depth; }
  public static bool Complete; public static long Looked;
  public static DesktopPetNamed[] Search(string[] roots, string pattern, string skip, bool foldersOnly, int depth, int limit, int seconds) {
    var clock = Stopwatch.StartNew();
    var wanted = new Regex(pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant); var skipped = new Regex(skip, RegexOptions.IgnoreCase);
    var hits = new ConcurrentBag<DesktopPetNamed>(); var jobs = new ConcurrentQueue<Job>(); int open = 0; bool late = false; long looked = 0;
    foreach (var root in roots) { open++; jobs.Enqueue(new Job { Folder = root.TrimEnd('\\'), Depth = 0 }); }
    var threads = new List<Thread>();
    for (int i = 0; i < 16; i++) {
      var thread = new Thread(() => {
        Job job;
        while (Volatile.Read(ref open) > 0) {
          if (clock.Elapsed.TotalSeconds > seconds || hits.Count >= limit * 4) { late = true; return; }
          if (!jobs.TryDequeue(out job)) { Thread.Sleep(1); continue; }
          Found found; var handle = FindFirstFileEx("\\\\?\\" + job.Folder + "\\*", 1, out found, 0, IntPtr.Zero, 2);
          if (handle != None) {
            try {
              do {
                if (found.Name == "." || found.Name == "..") continue;
                bool folder = (found.Attributes & 0x10) != 0; bool link = folder && (found.Attributes & 0x400) != 0; Interlocked.Increment(ref looked);
                if ((folder || !foldersOnly) && wanted.IsMatch(found.Name)) hits.Add(new DesktopPetNamed { Path = job.Folder + "\\" + found.Name, Folder = folder, Bytes = ((long)found.SizeHigh << 32) | found.SizeLow, Written = found.Written, Depth = job.Depth });
                if (folder && !link && job.Depth < depth && !skipped.IsMatch(found.Name)) { Interlocked.Increment(ref open); jobs.Enqueue(new Job { Folder = job.Folder + "\\" + found.Name, Depth = job.Depth + 1 }); }
              } while (FindNextFile(handle, out found));
            } finally { FindClose(handle); }
          }
          Interlocked.Decrement(ref open);
        }
      }) { IsBackground = true };
      threads.Add(thread); thread.Start();
    }
    foreach (var thread in threads) thread.Join();
    Complete = !late; Looked = looked;
    var list = new List<DesktopPetNamed>(hits);
    list.Sort((a, b) => a.Depth != b.Depth ? a.Depth.CompareTo(b.Depth) : a.Folder != b.Folder ? (a.Folder ? -1 : 1) : b.Written.CompareTo(a.Written));
    if (list.Count > limit) list.RemoveRange(limit, list.Count - limit);
    return list.ToArray();
  }
}
"@
`;

const SKIPPED = '^(?:\\$recycle\\.bin|system volume information|\\$winreagent|windows\\.old|winsxs|node_modules|\\.git|__pycache__)$';
const DRIVES = "[IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and ($_.DriveType -eq 'Fixed' -or $_.DriveType -eq 'Removable') } | ForEach-Object { $_.Name }";
const literal = (value) => `'${String(value).replace(/'/gu, "''")}'`;
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** "*.mp4" as written; words anywhere in the name, blanks and dashes between them do not matter. */
function namePattern(query) {
  const text = String(query ?? '').trim();
  if (/[*?]/u.test(text)) return `^${escapeRegex(text).replace(/\\\*/gu, '.*').replace(/\\\?/gu, '.')}$`;
  return text.split(/\s+/u).map(escapeRegex).join('[\\s_\\-]*');
}

/** Nearest to the top first, folders before files. No roots: all drives. */
async function searchNames({ depth = 24, foldersOnly = false, limit = 60, pattern, roots = [], run = spawnScript, seconds = 25 }) {
  const result = JSON.parse(await run(`${SEARCHER}
$roots = @(${roots.length ? roots.map((root) => literal(path.resolve(root))).join(', ') : DRIVES})
$found = [DesktopPetNames]::Search([string[]]$roots, ${literal(pattern)}, ${literal(SKIPPED)}, $${Boolean(foldersOnly)}, ${depth}, ${limit}, ${seconds})
@{ complete = [DesktopPetNames]::Complete; looked = [DesktopPetNames]::Looked; roots = $roots; entries = @($found | ForEach-Object { @{ path = $_.Path; kind = $(if ($_.Folder) { 'directory' } else { 'file' }); sizeBytes = $_.Bytes; modifiedAt = ([DateTimeOffset][DateTime]::FromFileTimeUtc($_.Written)).ToUnixTimeMilliseconds() } }) } | ConvertTo-Json -Depth 4 -Compress`, (seconds + 20) * 1000));
  return { ...result, ok: true };
}

module.exports = { escapeRegex, namePattern, searchNames };
