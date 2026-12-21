# Host-owned launcher. No repository text is interpreted as PowerShell.
$ErrorActionPreference = 'Stop'
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.ComponentModel;
using System.Security.Principal;
public static class C1Process {
  [StructLayout(LayoutKind.Sequential)] struct Startup {
    public int cb;
    public IntPtr reserved, desktop, title;
    public int x, y, width, height, cols, rows, fill, flags;
    public short show, unused;
    public IntPtr reserved2, stdin, stdout, stderr, attributes;
  }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInfo {
    public IntPtr process, thread;
    public int pid, tid;
  }
  [StructLayout(LayoutKind.Sequential)] struct Caps {
    public IntPtr sid, capabilities;
    public int count, reserved;
  }
  [DllImport("userenv.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int CreateAppContainerProfile(string name, string display, string description, IntPtr caps, int count, out IntPtr sid);
  [DllImport("userenv.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int DeleteAppContainerProfile(string name);
  [DllImport("advapi32.dll")] static extern IntPtr FreeSid(IntPtr sid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
  static readonly string name = "ProofShift.C1." + Guid.NewGuid().ToString("N");
  public static void Cleanup() {
    if (sid == IntPtr.Zero) return;
    FreeSid(sid);
    sid = IntPtr.Zero;
    int hr = DeleteAppContainerProfile(name);
    if (hr != 0) throw new Exception("DeleteAppContainerProfile: " + hr);
  }
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list, int flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr prev, IntPtr returned);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool CreateProcess(string image, StringBuilder command, IntPtr pa, IntPtr ta, bool inherit, int flags, IntPtr env, string cwd, ref Startup si, out ProcessInfo pi);
  [DllImport("kernel32.dll")] static extern int WaitForSingleObject(IntPtr handle, int ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out int code);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr handle, int code);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int kind);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetHandleInformation(IntPtr h, int mask, int flags);
  static IntPtr sid;
  public static string Identity() {
    IntPtr created;
    int hr = CreateAppContainerProfile(name, name, "Temporary C1 verifier", IntPtr.Zero, 0, out created);
    if (hr != 0) throw new Exception("CreateAppContainerProfile: " + hr);
    sid = created;
    return new SecurityIdentifier(sid).Value;
  }
  static void Check(bool ok, [System.Runtime.CompilerServices.CallerLineNumber] int line = 0) {
    if (!ok) {
      int code = Marshal.GetLastWin32Error();
      throw new Win32Exception(code, "C1 native line " + line + ": Win32 " + code + " " + new Win32Exception(code).Message);
    }
  }
  public static int Run(string image, string line, string cwd) {
    Startup si = new Startup();
    si.cb = Marshal.SizeOf(si);
    si.flags = 256;
    si.stdout = GetStdHandle(-11);
    si.stderr = GetStdHandle(-12);
    Check(SetHandleInformation(si.stdout, 1, 1));
    Check(SetHandleInformation(si.stderr, 1, 1));
    IntPtr size = IntPtr.Zero;
    InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
    si.attributes = Marshal.AllocHGlobal(size);
    Check(InitializeProcThreadAttributeList(si.attributes, 1, 0, ref size));
    Caps caps = new Caps { sid = sid };
    IntPtr value = Marshal.AllocHGlobal(Marshal.SizeOf(caps));
    Marshal.StructureToPtr(caps, value, false);
    try {
    Check(UpdateProcThreadAttribute(si.attributes, 0, new IntPtr(0x20009), value, new IntPtr(Marshal.SizeOf(caps)), IntPtr.Zero, IntPtr.Zero));
    ProcessInfo pi;
    if (!System.IO.File.Exists(image) || !System.IO.Directory.Exists(cwd)) throw new Exception("Missing executable or cwd");
    if (!CreateProcess(image, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, true, 0x08080000, IntPtr.Zero, cwd, ref si, out pi)) {
      int code = Marshal.GetLastWin32Error();
      throw new Win32Exception(code, "CreateProcessW: Win32 " + code + " " + new Win32Exception(code).Message);
    }
    try {
      if (WaitForSingleObject(pi.process, 30000) != 0) {
        Check(TerminateProcess(pi.process, 124));
        WaitForSingleObject(pi.process, 2000);
        return 124;
      }
      int exitCode;
      Check(GetExitCodeProcess(pi.process, out exitCode));
      return exitCode;
    } finally { CloseHandle(pi.process); CloseHandle(pi.thread); }
    } finally {
      DeleteProcThreadAttributeList(si.attributes);
      Marshal.FreeHGlobal(si.attributes);
      Marshal.FreeHGlobal(value);
    }
  }
}
'@
try {
$sid = [C1Process]::Identity()
foreach ($path in $request.read) {
  & "$env:SystemRoot\System32\icacls.exe" $path /grant "*${sid}:(OI)(CI)RX" | Out-Null
  if ($LASTEXITCODE) { throw 'Cannot grant read' }
}
foreach ($path in $request.write) {
  & "$env:SystemRoot\System32\icacls.exe" $path /grant "*${sid}:(OI)(CI)M" /setintegritylevel '(OI)(CI)L' | Out-Null
  if ($LASTEXITCODE) { throw 'Cannot grant write' }
}
$parts = foreach ($arg in (@($request.node) + $request.argv)) {
  if ($arg -match '["\r\n]|\\$') { throw 'Unsafe fixed argument' }
  '"' + $arg + '"'
}
$result = [C1Process]::Run($request.node, ($parts -join ' '), $request.cwd)
# A second, trusted Winsock client runs inside the same zero-capability profile.
# Ask Windows for the actual denial reason in the process that tried the socket.
if ($result -eq 0 -and $request.probePort) {
  $port = [int]$request.probePort
  $address = [ipaddress]::Parse($request.probeHost).ToString()
  $client = Join-Path $request.cwd 'netcheck.exe'
  Add-Type -OutputAssembly $client -OutputType ConsoleApplication -TypeDefinition @'
using System;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
public static class NetworkCheck {
  [DllImport("FirewallAPI.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  static extern uint NetworkIsolationDiagnoseConnectFailureAndGetInfo(string server, out int cause);
  public static int Main(string[] args) {
    using (var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp)) {
      var local = IPAddress.Parse(args[1]);
      socket.Bind(new IPEndPoint(local, 0));
      try { socket.Connect(local, int.Parse(args[0])); }
      catch (SocketException ex) {
        int cause;
        uint status = NetworkIsolationDiagnoseConnectFailureAndGetInfo(args[1], out cause);
        Console.WriteLine("{\"winsock\":" + ex.ErrorCode + ",\"status\":" + status + ",\"cause\":" + cause + "}");
        return 0;
      }
      Console.WriteLine("{\"winsock\":0}");
      return 0;
    }
  }
}
'@
  $result = [C1Process]::Run($client, ('"' + $client + '" ' + $port + ' ' + $address), $request.cwd)
}
} finally {
  [C1Process]::Cleanup()
}
exit $result
