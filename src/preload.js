const { contextBridge, ipcRenderer } = require("electron");

const on = (channel, fn) => {
  const handler = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("clawd", {
  // window
  setIgnoreMouse: (ignore) => ipcRenderer.send("win:setIgnoreMouse", ignore),
  getWindowState: () => ipcRenderer.invoke("win:getState"),
  moveTo: (x, y) => ipcRenderer.send("win:moveTo", { x, y }),
  savePosition: () => ipcRenderer.send("win:savePosition"),
  focus: () => ipcRenderer.send("win:focus"),
  setChatOpen: (open) => ipcRenderer.send("win:chatOpen", open),
  showMenu: () => ipcRenderer.send("app:showMenu"),
  // skins
  getSkin: () => ipcRenderer.invoke("skin:get"),
  onSkinChanged: (fn) => on("skin:changed", fn),
  onSay: (fn) => on("ui:say", fn),
  // settings
  settingsStatus: () => ipcRenderer.invoke("settings:status"),
  setApiKey: (key) => ipcRenderer.invoke("settings:setApiKey", key),
  // chat
  send: (text) => ipcRenderer.invoke("chat:send", text),
  stop: () => ipcRenderer.send("chat:stop"),
  reset: () => ipcRenderer.send("chat:reset"),
  onDelta: (fn) => on("chat:delta", fn),
  onResetText: (fn) => on("chat:reset-text", fn),
  onChatReset: (fn) => on("chat:reset", fn),
  onOpenChat: (fn) => on("ui:openChat", fn),
  onOpenSettings: (fn) => on("ui:openSettings", fn),
});
