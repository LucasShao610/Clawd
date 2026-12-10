// Clawd - preload: the bridge between the page and the main process.
//
// This script runs just before the page loads. It can use Electron's ipcRenderer, but the page can't.
// contextBridge.exposeInMainWorld copies a plain object into the page as `window.clawd`, so the page
// gets exactly these functions and nothing more: it can never send arbitrary IPC messages or reach Node.
//
//   ipcRenderer.send(channel, ...)    one-way message, handled by `on(...)` in main.js
//   ipcRenderer.invoke(channel, ...)  request/response, returns a Promise; handled by `handle(...)`
//   on(channel, fn)                   listen for messages the main process pushes to the page
const { contextBridge, ipcRenderer } = require("electron");

// Subscribes fn to a channel, passing only the payload (not Electron's event object, which would
// expose more than the page needs). Returns a function that unsubscribes.
const on = (channel, fn) => {
  const handler = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("clawd", {
  // window: click-through, position and the right-click menu
  setIgnoreMouse: (ignore) => ipcRenderer.send("win:setIgnoreMouse", ignore),
  getWindowState: () => ipcRenderer.invoke("win:getState"),
  moveTo: (x, y) => ipcRenderer.send("win:moveTo", { x, y }),
  savePosition: () => ipcRenderer.send("win:savePosition"),
  focus: () => ipcRenderer.send("win:focus"),
  setChatOpen: (open) => ipcRenderer.send("win:chatOpen", open),
  showMenu: () => ipcRenderer.send("app:showMenu"),
  // skins: the current skin, changes from the menu, and messages for the speech bubble
  getSkin: () => ipcRenderer.invoke("skin:get"),
  onSkinChanged: (fn) => on("skin:changed", fn),
  onSay: (fn) => on("ui:say", fn),
  // settings: whether credentials exist, and saving the API key (the key itself never comes back)
  settingsStatus: () => ipcRenderer.invoke("settings:status"),
  setApiKey: (key) => ipcRenderer.invoke("settings:setApiKey", key),
  // chat: send resolves when the reply is finished; onDelta receives the text as it streams in
  send: (text) => ipcRenderer.invoke("chat:send", text),
  stop: () => ipcRenderer.send("chat:stop"),
  reset: () => ipcRenderer.send("chat:reset"),
  onDelta: (fn) => on("chat:delta", fn),
  onResetText: (fn) => on("chat:reset-text", fn),
  onChatReset: (fn) => on("chat:reset", fn),
  onOpenChat: (fn) => on("ui:openChat", fn),
  onOpenSettings: (fn) => on("ui:openSettings", fn),
  onActivity: (fn) => on("ui:activity", fn),
});
