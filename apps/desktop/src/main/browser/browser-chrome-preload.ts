import { contextBridge, ipcRenderer } from "electron";

const invoke = (channel: string, payload?: unknown) => ipcRenderer.invoke(`rb:${channel}`, payload);

contextBridge.exposeInMainWorld("rb", {
  display: () => invoke("display"),
  open: (url?: string) => invoke("open", { url }),
  activate: (tabId: string) => invoke("activate", { tabId }),
  close: (tabId: string) => invoke("close", { tabId }),
  navigate: (tabId: string, direction: "back" | "forward") =>
    invoke("navigate", { tabId, direction }),
  reload: (tabId: string) => invoke("reload", { tabId }),
  setUrl: (tabId: string, url: string) => invoke("setUrl", { tabId, url }),
  setVisible: (visible: boolean, bounds: { x: number; y: number; width: number; height: number }) =>
    invoke("setVisible", { visible, bounds }),
  onChanged: (listener: (state: unknown) => void) => {
    ipcRenderer.on("rb:changed", (_event, state: unknown) => listener(state));
  },
});
