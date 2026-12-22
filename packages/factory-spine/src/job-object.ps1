# Holds a Windows job object that ends every process in it when this helper ends
# (process-group.ts starts it). It prints "ready", then reads process ids, one per line,
# puts each process into the job and answers "ok" or "no". When its input closes, because
# the step is over or the spine died, it ends the whole job, waits until its processes are
# gone and exits with 42, which tells the spine that nothing of the step runs. If the
# helper itself is ended, Windows ends the job.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class StepJob
{
    [StructLayout(LayoutKind.Sequential)]
    struct Limits
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemory, PeakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Accounting
    {
        public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
        public uint PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
    }

    const int AccountingInformation = 1;
    const int ExtendedLimitInformation = 9;
    const uint KillOnJobClose = 0x2000;
    const uint SetQuotaAndTerminate = 0x0101;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, int size);
    [DllImport("kernel32.dll")]
    static extern bool QueryInformationJobObject(
        IntPtr job, int kind, ref Accounting data, int size, IntPtr returned);
    [DllImport("kernel32.dll")]
    static extern bool TerminateJobObject(IntPtr job, uint exitCode);
    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")]
    static extern IntPtr OpenProcess(uint access, bool inherit, int id);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    static IntPtr job;

    public static bool Open()
    {
        job = CreateJobObject(IntPtr.Zero, null);
        Limits limits = new Limits();
        limits.LimitFlags = KillOnJobClose;
        return job != IntPtr.Zero && SetInformationJobObject(
            job, ExtendedLimitInformation, ref limits, Marshal.SizeOf(typeof(Limits)));
    }

    public static bool Add(int id)
    {
        IntPtr process = OpenProcess(SetQuotaAndTerminate, false, id);
        if (process == IntPtr.Zero) return false;
        try { return AssignProcessToJobObject(job, process); }
        finally { CloseHandle(process); }
    }

    // Exits here: Windows PowerShell fails to take a returned value from this method.
    public static void End()
    {
        Environment.Exit(TerminateJobObject(job, 1) && Gone() ? 42 : 1);
    }

    static bool Gone()
    {
        Accounting now = new Accounting();
        int size = Marshal.SizeOf(typeof(Accounting));
        for (int i = 0; i < 1000; i++)
        {
            if (!QueryInformationJobObject(job, AccountingInformation, ref now, size, IntPtr.Zero))
                return false;
            if (now.ActiveProcesses == 0) return true;
            System.Threading.Thread.Sleep(10);
        }
        return false;
    }
}
'@
if (-not [StepJob]::Open()) { exit 1 }
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
    [Console]::Out.WriteLine($(if ([StepJob]::Add([int]$line)) { 'ok' } else { 'no' }))
}
[StepJob]::End()
