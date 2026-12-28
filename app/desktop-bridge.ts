export type YunheDesktopBridge = {
  isDesktop: true;
  platform: string;
  exportPdf: () => Promise<Uint8Array>;
  info: () => Promise<{
    lanAccessEnabled: boolean;
    dataRoot: string;
    logsDir: string;
    version: string;
    mode?: "cloud" | "local";
    serverUrl?: string;
    officialServerUrl?: string;
    managedByEnv?: boolean;
  }>;
  setWorkspaceMode: (input: {
    mode: "local" | "cloud";
    cloudUrl?: string;
  }) => Promise<{
    ok: boolean;
    restarting: boolean;
    mode: "local" | "cloud";
    serverUrl: string;
  }>;
  checkForUpdates: () => Promise<{
    currentVersion: string;
    latestVersion: string;
    updateAvailable: boolean;
    url: string;
    publishedAt: string;
    notes: string;
  }>;
  openDataDir: () => Promise<{ ok: boolean }>;
  openLogDir: () => Promise<{ ok: boolean }>;
  toggleLanAccess: () => Promise<{ enabled: boolean }>;
  minimizeWindow: () => void;
  toggleMaximizeWindow: () => Promise<{ maximized: boolean }>;
  closeWindow: () => void;
  isWindowMaximized: () => Promise<{ maximized: boolean }>;
  onWindowStateChange: (callback: (maximized: boolean) => void) => () => void;
};

declare global {
  interface Window {
    yunheDesktop?: YunheDesktopBridge;
  }
}

export function hasDesktopPdfExport(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.yunheDesktop?.exportPdf === "function"
  );
}

/** Ask the Electron desktop shell to print the current page to PDF using its native engine. */
export async function createDesktopPdfBlob(): Promise<Blob | null> {
  if (!hasDesktopPdfExport()) return null;
  const raw = await window.yunheDesktop!.exportPdf();
  if (!(raw instanceof Uint8Array) || raw.byteLength === 0)
    throw new Error("本地 PDF 引擎未返回有效文件。");
  const bytes = new Uint8Array(raw.byteLength);
  bytes.set(raw);
  return new Blob([bytes.buffer], { type: "application/pdf" });
}
