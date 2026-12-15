export interface FsWritable {
  write: (data: Blob | BufferSource | string) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
}

export interface FsFileHandle {
  name: string;
  createWritable: () => Promise<FsWritable>;
}

export interface FsDirectoryHandle {
  name: string;
  queryPermission?: (opts: { mode: "read" | "readwrite" }) => Promise<"granted" | "denied" | "prompt">;
  requestPermission?: (opts: { mode: "read" | "readwrite" }) => Promise<"granted" | "denied" | "prompt">;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FsFileHandle>;
}

interface WinFsApi {
  showSaveFilePicker?: (opts?: {
    suggestedName?: string;
    excludeAcceptAllOption?: boolean;
  }) => Promise<FsFileHandle>;
  showDirectoryPicker?: (opts?: {
    id?: string;
    mode?: "read" | "readwrite";
  }) => Promise<FsDirectoryHandle>;
}

const IDB_NAME = "tmd_saver_prefs";
const IDB_STORE = "handles";
const DIR_KEY = "default_output_dir";

export function isSaveAsSupported(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as WinFsApi).showSaveFilePicker === "function";
}

export function isDirectoryPickerSupported(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as WinFsApi).showDirectoryPicker === "function";
}

function sanitizeLocalFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").trim() || "download";
}

function openPrefsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function persistDirectoryHandle(handle: FsDirectoryHandle | null): Promise<void> {
  try {
    const db = await openPrefsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      if (handle) {
        store.put(handle, DIR_KEY);
      } else {
        store.delete(DIR_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // IndexedDB unavailable or handle not serializable
  }
}

export async function loadPersistedDirectoryHandle(): Promise<FsDirectoryHandle | null> {
  if (!isDirectoryPickerSupported()) return null;
  try {
    const db = await openPrefsDb();
    const handle = await new Promise<FsDirectoryHandle | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(DIR_KEY);
      req.onsuccess = () => resolve((req.result as FsDirectoryHandle) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function pickOutputDirectory(): Promise<FsDirectoryHandle | null> {
  const picker = (window as unknown as WinFsApi).showDirectoryPicker;
  if (!picker) return null;
  try {
    const dir = await picker({ id: "tmd-output", mode: "readwrite" });
    await persistDirectoryHandle(dir);
    return dir;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return null;
    }
    throw err;
  }
}

async function ensureReadWritePermission(dir: FsDirectoryHandle): Promise<boolean> {
  if (dir.queryPermission) {
    const state = await dir.queryPermission({ mode: "readwrite" });
    if (state === "granted") return true;
  }
  if (dir.requestPermission) {
    const req = await dir.requestPermission({ mode: "readwrite" });
    return req === "granted";
  }
  return true;
}

async function streamUrlIntoFileHandle(url: string, fileHandle: FsFileHandle): Promise<void> {
  const resp = await fetch(url, { credentials: "include" });
  if (!resp.ok) {
    throw new Error(`Download failed (HTTP ${resp.status})`);
  }
  const writable = await fileHandle.createWritable();
  try {
    if (resp.body && "pipeTo" in resp.body) {
      await resp.body.pipeTo(writable as unknown as WritableStream<Uint8Array>);
    } else {
      const blob = await resp.blob();
      await writable.write(blob);
      await writable.close();
    }
  } catch (err) {
    try {
      await writable.abort?.();
    } catch {
      // ignore abort error
    }
    throw err;
  }
}

export async function saveUrlWithSaveAsDialog(url: string, suggestedName: string): Promise<boolean> {
  const picker = (window as unknown as WinFsApi).showSaveFilePicker;
  if (!picker) {
    triggerBrowserDownload(url, suggestedName);
    return true;
  }
  try {
    // Open Save As picker immediately while user activation is fresh
    const handle = await picker({ suggestedName: sanitizeLocalFilename(suggestedName) });
    await streamUrlIntoFileHandle(url, handle);
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return false;
    }
    throw err;
  }
}

export async function saveUrlToDirectory(
  dir: FsDirectoryHandle,
  url: string,
  filename: string
): Promise<void> {
  const allowed = await ensureReadWritePermission(dir);
  if (!allowed) {
    throw new Error("Folder write permission was denied");
  }
  const safeName = sanitizeLocalFilename(filename);
  const fileHandle = await dir.getFileHandle(safeName, { create: true });
  await streamUrlIntoFileHandle(url, fileHandle);
}

export function triggerBrowserDownload(url: string, filename: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
