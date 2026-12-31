$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force smoke | Out-Null
$setup = (Get-Item src-tauri/target/release/bundle/nsis/*.exe).FullName
Start-Process $setup -ArgumentList '/S' -Wait
$exe = Join-Path $env:LOCALAPPDATA 'MarkdownXF\markdownxf.exe'
if (!(Test-Path $exe)) { Get-ChildItem $env:LOCALAPPDATA\MarkdownXF; throw "没有找到安装后的程序" }
"安装包 {0:N1} MB，程序 {1:N1} MB" -f ((Get-Item $setup).Length / 1MB), ((Get-Item $exe).Length / 1MB)

$dir = Join-Path $env:TEMP '课程 讲义'
New-Item -ItemType Directory -Force $dir | Out-Null
$doc = Join-Path $dir '第一讲 湖畔.md'
"# 湖畔的清晨`r`n`r`n五点半，被**窗外的鸟鸣**叫醒。`r`n`r`n- [x] 备份照片`r`n- [ ] 带上咖啡`r`n" | Set-Content -NoNewline -Encoding utf8 $doc
$before = (Get-FileHash $doc).Hash

$type = (Get-ItemProperty 'HKCU:\Software\Classes\.md' -ErrorAction SilentlyContinue).'(default)'
"文件关联：.md -> $type"
$watch = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process $exe -ArgumentList "`"$doc`"" -PassThru
do { Start-Sleep -Milliseconds 50; $p.Refresh() } while ($p.MainWindowTitle -notlike '*第一讲 湖畔*' -and $watch.Elapsed.TotalSeconds -lt 60)
"标题「$($p.MainWindowTitle)」，启动到文稿就绪 $($watch.ElapsedMilliseconds) ms"
Start-Sleep 3

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
[Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
$bmp.Save("$PWD\smoke\desktop.png")

if ($p.HasExited) { throw "程序意外退出，代码 $($p.ExitCode)" }
if ($p.MainWindowTitle -notlike '*第一讲 湖畔*') { throw "没有打开传入的文稿" }
if ((Get-FileHash $doc).Hash -ne $before) { throw "只是打开就改动了文件" }
$all = Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq $p.Id -or $_.CommandLine -like '*com.markdownxf.app*' }
"内存（含 WebView2 子进程）{0:N0} MB" -f (($all | Measure-Object WorkingSetSize -Sum).Sum / 1MB)

# 第二次启动应交给已有窗口
$second = Start-Process $exe -ArgumentList "`"$doc`"" -PassThru
if (!$second.WaitForExit(15000)) { throw "单实例没有生效" }
$p.CloseMainWindow() | Out-Null
if (!$p.WaitForExit(15000)) { throw "窗口无法正常关闭" }
"通过"
