# Spielt am echten Windows-Schreibtisch durch, was während einer Sendung passiert, und misst dabei,
# wie viel vom Bildschirm nicht mehr die grüne Ausgabe zeigt. Gibt je Schritt eine Zeile JSON aus.
# Mit -Kontrolle ohne die Ausgabe: Zeigt dieser Rechner Benachrichtigungen über einem gewöhnlichen grünen Fenster überhaupt an?
param([switch]$Kontrolle)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms @'
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class Tisch {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static void Taste(byte vk, bool ab) { keybd_event(vk, 0, ab ? 0u : 2u, UIntPtr.Zero); Thread.Sleep(40); }
  public static string Vorn() { var s = new StringBuilder(300); GetWindowText(GetForegroundWindow(), s, 300); return s.ToString(); }
  /// Anteil der Bildpunkte in Prozent, die nicht grün sind.
  public static double Fremd() {
    var b = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
    using (var bild = new Bitmap(b.Width, b.Height, PixelFormat.Format32bppRgb)) {
      using (var g = Graphics.FromImage(bild)) g.CopyFromScreen(b.Location, Point.Empty, b.Size);
      var d = bild.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
      var p = new int[b.Width * b.Height]; Marshal.Copy(d.Scan0, p, 0, p.Length); bild.UnlockBits(d);
      int n = 0; foreach (var x in p) if ((x & 0xffffff) != 0x00ff00) n++;
      return Math.Round(100.0 * n / p.Length, 2);
    }
  }
}
'@
[Tisch]::SetProcessDPIAware() | Out-Null

function Miss([string]$schritt, [int]$ms = 1500) {
  $uhr = [Diagnostics.Stopwatch]::StartNew(); $hoechstens = 0; $bilder = 0; $gestoert = 0; $dauer = 0; $vorher = 0
  while ($uhr.ElapsedMilliseconds -lt $ms) {
    $f = [Tisch]::Fremd(); $bilder++
    $jetzt = $uhr.ElapsedMilliseconds
    if ($f -gt 0) { $gestoert++; $dauer += $jetzt - $vorher }
    $vorher = $jetzt
    if ($f -gt $hoechstens) { $hoechstens = $f }
  }
  @{ schritt = $schritt; hoechstens = $hoechstens; amEnde = [Tisch]::Fremd(); gestoert = $gestoert; dauer = $dauer; bilder = $bilder; vorn = [Tisch]::Vorn() } | ConvertTo-Json -Compress
}
function Druecke([byte[]]$tasten) { foreach ($t in $tasten) { [Tisch]::Taste($t, $true) }; [array]::Reverse($tasten); foreach ($t in $tasten) { [Tisch]::Taste($t, $false) } }
$ALT = 0x12; $TAB = 0x09; $WIN = 0x5B; $D = 0x44; $M = 0x4D; $ESC = 0x1B; $LAUTER = 0xAF
function Melde {
  $null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
  $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText01)
  $xml.GetElementsByTagName('text').Item(0).InnerText = 'Testnachricht'
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($xml))
}

if ($Kontrolle) {
  $g = New-Object Windows.Forms.Form
  $g.FormBorderStyle = 'None'; $g.StartPosition = 'Manual'; $g.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $g.TopMost = $true; $g.BackColor = [Drawing.Color]::FromArgb(0, 255, 0)
  $g.Show(); [Windows.Forms.Application]::DoEvents()
  Miss 'windows-kontrolle-ruhe'
  Melde
  Miss 'windows-kontrolle-benachrichtigung' 3000
  $g.Close()
  exit
}

Miss 'ruhe'
$a = Start-Process notepad -WindowStyle Maximized -PassThru
Miss 'programm-gestartet' 3000
$b = Start-Process mspaint -WindowStyle Maximized -PassThru -ErrorAction SilentlyContinue
Miss 'zweites-programm' 3000
# Nach dem Start von Windows bleibt der Umschalter beim ersten Aufruf manchmal offen stehen, auch ganz ohne die Ausgabe
# (gemessen nach Neustarts der Windows-Oberfläche). Deshalb vorher einmal aufrufen und, falls er steht, schließen.
Druecke @($ALT, $TAB)
Start-Sleep -Milliseconds 1000
if ([Tisch]::Vorn() -eq 'Task Switching') { Druecke @($ESC); Start-Sleep -Milliseconds 500 }
Druecke @($ALT, $TAB)
Miss 'alt-tab-danach' 2000
Druecke @($WIN, $D)
Miss 'win-d' 2500
Druecke @($WIN, $D)
Miss 'win-d-zurueck' 2000
Druecke @($WIN, $M)
Miss 'win-m' 2500

# Ein anderes Fenster, das auch immer vorn sein will.
$f = New-Object Windows.Forms.Form
$f.TopMost = $true; $f.WindowState = 'Maximized'; $f.BackColor = 'Red'; $f.Text = 'Vordraengler'
$f.Show(); [Windows.Forms.Application]::DoEvents(); $f.Activate()
Miss 'vordraengler' 2000
$f.Close()

# Einblendungen von Windows selbst: Die liegen über allem, hier nur zum Messen.
[Tisch]::Taste($ALT, $true); [Tisch]::Taste($TAB, $true); [Tisch]::Taste($TAB, $false)
Miss 'windows-alt-tab-gehalten' 1500
[Tisch]::Taste($ALT, $false)
Miss 'nach-alt-tab-gehalten' 1500
Druecke @($LAUTER)
Miss 'windows-lautstaerke' 1500
Start-Sleep -Seconds 3
Melde
Miss 'windows-benachrichtigung' 3000
Druecke @($ESC)
Stop-Process -Id $a.Id -ErrorAction SilentlyContinue
if ($b) { Stop-Process -Id $b.Id -ErrorAction SilentlyContinue }
