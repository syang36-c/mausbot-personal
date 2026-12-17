export function removeWindowsLoginItems(app) {
  for (const { name, args, scope } of app.getLoginItemSettings().launchItems) {
    if (scope === "user" && (name === "OpenMausBot at login" || (args.length === 1 && args[0] === "--omb-hidden"))) {
      app.setLoginItemSettings({ openAtLogin: false, name, args });
    }
  }
}
