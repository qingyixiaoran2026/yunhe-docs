"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// Expose only the narrow desktop capabilities needed by the web UI. The page
// still runs with contextIsolation, sandbox and without Node.js integration.
contextBridge.exposeInMainWorld(
  "yunheDesktop",
  Object.freeze({
    isDesktop: true,
    platform: process.platform,
    exportPdf: () => ipcRenderer.invoke("yunhe:export-pdf"),
    info: () => ipcRenderer.invoke("yunhe:desktop-info"),
    setWorkspaceMode: (input) =>
      ipcRenderer.invoke("yunhe:set-workspace-mode", input),
    checkForUpdates: () => ipcRenderer.invoke("yunhe:check-updates"),
    openDataDir: () => ipcRenderer.invoke("yunhe:open-data-dir"),
    openLogDir: () => ipcRenderer.invoke("yunhe:open-log-dir"),
    toggleLanAccess: () => ipcRenderer.invoke("yunhe:toggle-lan-access"),
    minimizeWindow: () => ipcRenderer.send("yunhe:window-minimize"),
    toggleMaximizeWindow: () =>
      ipcRenderer.invoke("yunhe:window-toggle-maximize"),
    closeWindow: () => ipcRenderer.send("yunhe:window-close"),
    isWindowMaximized: () => ipcRenderer.invoke("yunhe:window-is-maximized"),
    onWindowStateChange: (callback) => {
      const listener = (_event, maximized) => callback(Boolean(maximized));
      ipcRenderer.on("yunhe:window-state", listener);
      return () => ipcRenderer.removeListener("yunhe:window-state", listener);
    },
  })
);
