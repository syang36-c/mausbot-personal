$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Presenting {
  [DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string className, string windowName);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
}
'@
$state = 0
[void][Presenting]::SHQueryUserNotificationState([ref]$state)
# screenClass is PowerPoint's slide show window, found on any screen.
$window = [Presenting]::FindWindow('screenClass', [NullString]::Value)
$slideshow = ($window -ne [IntPtr]::Zero) -and [Presenting]::IsWindowVisible($window)
'{{"state":{0},"slideshow":{1}}}' -f $state, $slideshow.ToString().ToLower()
