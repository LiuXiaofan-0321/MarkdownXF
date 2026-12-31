# 等系统的「另存为」对话框出现，核对建议的文件名，按默认位置保存，输出「文档」文件夹的路径。
# 模拟按键会丢 Ctrl，无障碍接口在无人值守的机器上找不到控件，所以直接发窗口消息。
# 对话框不认用消息改过的文件名，因此不改名，由调用方去「文档」里取文件。
param([string]$Hint)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class SaveDialog {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Each run, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageW")] static extern IntPtr GetText(IntPtr h, uint m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static void Run(string hint) {
    var seen = "没有出现对话框";
    for (var i = 0; i < 150; i++, Thread.Sleep(100)) {
      var dialog = FindWindow("#32770", "Save As");
      if (dialog == IntPtr.Zero) dialog = FindWindow("#32770", "另存为");
      if (dialog == IntPtr.Zero) continue;
      var edit = IntPtr.Zero;
      seen = "";
      EnumChildWindows(dialog, (h, l) => {
        var cls = new StringBuilder(64);
        GetClassName(h, cls, 64);
        if (cls.ToString() != "Edit") return true;
        var text = new StringBuilder(1024);
        GetText(h, 0x000D, (IntPtr)1024, text);
        seen += "[" + text + "]";
        if (!text.ToString().Contains(hint)) return true;
        edit = h;
        return false;
      }, IntPtr.Zero);
      var ok = GetDlgItem(dialog, 1);
      if (edit == IntPtr.Zero || ok == IntPtr.Zero) continue;
      Thread.Sleep(300);
      PostMessage(dialog, 0x0111, (IntPtr)1, ok);
      return;
    }
    throw new Exception("无法操作保存对话框：" + seen);
  }
}
'@
[SaveDialog]::Run($Hint)
[Environment]::GetFolderPath('MyDocuments')
