const { contextBridge, ipcRenderer } = require("electron");

const listen = (channel) => (listener) => {
  const heard = (_event, value) => listener(value);
  ipcRenderer.on(channel, heard);
  return () => { ipcRenderer.removeListener(channel, heard); };
};

/** The card window's bridge (shared/cards.ts CardWindowBridge). */
contextBridge.exposeInMainWorld("cardWindow", {
  place: () => ipcRenderer.invoke("cards:place"),
  onPlace: listen("cards:place"),
  set: (change) => ipcRenderer.send("card-window:set", change),
  open: (target) => ipcRenderer.send("card-window:open", target),
  onOpen: listen("cards:open"),
  wanted: (on) => ipcRenderer.send("card-window:wanted", on === true),
  grab: (grip) => ipcRenderer.send("card-window:grab", grip),
  pull: () => ipcRenderer.send("card-window:pull"),
  drop: () => ipcRenderer.send("card-window:drop"),
  openChat: (botId, threadId) => ipcRenderer.send("card-window:chat", { botId, threadId }),
});
