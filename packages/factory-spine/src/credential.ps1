# Reads or writes one entry of the Windows Credential Manager, or deletes all below a name
# (windows-account-store.ts starts it). The request is one line of JSON on standard input and the answer one line on
# standard output, both in base64: a secret on a command line or in a variable is visible to
# other processes. Exit codes: 0 done, 3 no such entry, 1 anything else, without a word why.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class XypeCredential {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Entry {
    public uint Flags; public uint Type; public string Target; public string Comment;
    public long LastWritten; public uint Size; public IntPtr Blob; public uint Persist;
    public uint AttributeCount; public IntPtr Attributes; public string Alias; public string User;
  }
  const uint Generic = 1, ThisMachine = 2;
  const int NotFound = 1168;
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredReadW(string target, uint type, uint flags, out IntPtr entry);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWriteW(ref Entry entry, uint flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredDeleteW(string target, uint type, uint flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredEnumerateW(string filter, uint flags, out uint count, out IntPtr entries);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr entry);

  static bool Failed() {
    if (Marshal.GetLastWin32Error() == NotFound) return false;
    throw new InvalidOperationException();
  }
  public static byte[] Read(string target) {
    IntPtr at;
    if (!CredReadW(target, Generic, 0, out at)) { Failed(); return null; }
    try {
      Entry entry = (Entry)Marshal.PtrToStructure(at, typeof(Entry));
      byte[] blob = new byte[entry.Size];
      if (entry.Size > 0) Marshal.Copy(entry.Blob, blob, 0, blob.Length);
      return blob;
    } finally { CredFree(at); }
  }
  public static void Write(string target, byte[] blob) {
    GCHandle pin = GCHandle.Alloc(blob, GCHandleType.Pinned);
    try {
      Entry entry = new Entry();
      entry.Type = Generic; entry.Persist = ThisMachine; entry.Target = target;
      entry.User = "xype-factory"; entry.Blob = pin.AddrOfPinnedObject();
      entry.Size = (uint)blob.Length;
      if (!CredWriteW(ref entry, 0)) throw new InvalidOperationException();
    } finally { pin.Free(); }
  }
  public static bool DeleteAll(string folder) {
    uint count; IntPtr entries;
    if (!CredEnumerateW(folder + "*", 0, out count, out entries)) return Failed();
    try {
      for (int i = 0; i < count; i++) {
        IntPtr at = Marshal.ReadIntPtr(entries, i * IntPtr.Size);
        Entry entry = (Entry)Marshal.PtrToStructure(at, typeof(Entry));
        bool own = entry.Type == Generic && entry.Target.StartsWith(folder, StringComparison.Ordinal);
        if (own && !CredDeleteW(entry.Target, Generic, 0)) Failed();
      }
    } finally { CredFree(entries); }
    return true;
  }
}
'@
try {
  $line = [Console]::In.ReadLine()
  $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line))
  $request = $text | ConvertFrom-Json
  switch ($request.do) {
    'read' {
      $blob = [XypeCredential]::Read($request.target)
      if ($null -eq $blob) { exit 3 }
      [Console]::Out.WriteLine([Convert]::ToBase64String($blob))
    }
    'write' { [XypeCredential]::Write($request.target, [Text.Encoding]::UTF8.GetBytes($request.secret)) }
    'delete-all' { if (-not [XypeCredential]::DeleteAll($request.target)) { exit 3 } }
    default { exit 1 }
  }
  exit 0
} catch { exit 1 }
