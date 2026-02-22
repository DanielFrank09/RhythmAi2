import { ipcMain as a, app as l, shell as S, BrowserWindow as x, protocol as I, net as k, dialog as P } from "electron";
import s from "node:path";
import o from "node:fs";
import { fileURLToPath as N } from "node:url";
import { autoUpdater as d } from "electron-updater";
import g from "electron-log";
d.logger = g;
d.autoDownload = !0;
d.autoInstallOnAppQuit = !0;
function A(n) {
  d.checkForUpdatesAndNotify().catch((e) => {
    g.error("Auto-update check failed:", e);
  }), setInterval(
    () => {
      d.checkForUpdatesAndNotify().catch((e) => {
        g.error("Periodic auto-update check failed:", e);
      });
    },
    4 * 60 * 60 * 1e3
  ), d.on("update-available", (e) => {
    g.info("Update available:", e.version), n.webContents.send("update-available", { version: e.version });
  }), d.on("download-progress", (e) => {
    n.webContents.send("download-progress", { percent: e.percent });
  }), d.on("update-downloaded", (e) => {
    g.info("Update downloaded:", e.version), n.webContents.send("update-downloaded", { version: e.version });
  }), d.on("error", (e) => {
    g.error("Auto-updater error:", e);
  }), a.on("install-update", () => {
    d.quitAndInstall(!1, !0);
  });
}
const w = s.dirname(N(import.meta.url)), U = s.join(w, "../dist"), J = s.join(w, "preload.mjs"), m = process.env.VITE_DEV_SERVER_URL, j = !!m, v = /* @__PURE__ */ new Set([".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac", ".wma"]);
let i = null;
function F(n) {
  return o.existsSync(n) || o.mkdirSync(n, { recursive: !0 }), n;
}
function y() {
  const n = s.join(l.getPath("userData"), "settings.json");
  if (o.existsSync(n))
    try {
      const e = JSON.parse(o.readFileSync(n, "utf-8"));
      if (e.songsDir && o.existsSync(e.songsDir))
        return e.songsDir;
    } catch {
    }
  return F(s.join(l.getPath("userData"), "songs"));
}
function O() {
  return F(s.join(l.getPath("userData"), "beatmap-cache"));
}
function _() {
  return s.join(l.getPath("userData"), "songs-cache.json");
}
function C() {
  return s.join(l.getPath("userData"), "song-pack-status.json");
}
function L() {
  return s.join(l.getPath("userData"), "settings.json");
}
function D() {
  const n = _();
  if (!o.existsSync(n)) return {};
  try {
    return JSON.parse(o.readFileSync(n, "utf-8"));
  } catch {
    return {};
  }
}
function R(n) {
  o.writeFileSync(_(), JSON.stringify(n, null, 2));
}
function $(n) {
  return n.replace(/\.[^/.]+$/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function V(n) {
  let e = 5381;
  for (let t = 0; t < n.length; t++)
    e = (e << 5) + e + n.charCodeAt(t) | 0;
  return e;
}
function q(n, e) {
  const t = $(n), r = Math.round(e), c = `${t}::${r}`;
  return `song_${(V(c) >>> 0).toString(36)}`;
}
function b() {
  i = new x({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: "Rhythm AI",
    icon: s.join(w, "../build-resources/icon.png"),
    backgroundColor: "#0a0a0a",
    show: !1,
    webPreferences: {
      preload: J,
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1,
      webSecurity: !j
    }
  }), i.once("ready-to-show", () => i == null ? void 0 : i.show()), i.webContents.setWindowOpenHandler(({ url: n }) => (S.openExternal(n), { action: "deny" })), m ? (i.loadURL(m), i.webContents.openDevTools({ mode: "detach" })) : i.loadFile(s.join(U, "index.html")), i.on("closed", () => {
    i = null;
  });
}
function z() {
  I.handle("local-song", (n) => {
    const e = decodeURIComponent(n.url.replace("local-song://", ""));
    return k.fetch(`file://${e}`);
  });
}
a.handle("is-electron", () => !0);
a.handle("get-app-version", () => l.getVersion());
a.handle("get-user-data-path", () => l.getPath("userData"));
a.handle("get-songs-dir", () => y());
a.handle("list-local-songs", async () => {
  const n = y();
  if (!o.existsSync(n)) return [];
  const e = D(), t = o.readdirSync(n), r = [];
  for (const c of t) {
    const u = s.extname(c).toLowerCase();
    if (!v.has(u)) continue;
    const f = s.join(n, c), p = o.statSync(f), h = e[c];
    r.push({
      name: s.basename(c, u),
      filename: c,
      path: f,
      size: p.size,
      lastModified: p.mtimeMs,
      songId: (h == null ? void 0 : h.songId) ?? null,
      duration: (h == null ? void 0 : h.duration) ?? null
    });
  }
  return r;
});
a.handle("read-audio-file", async (n, e) => {
  if (!o.existsSync(e)) throw new Error(`File not found: ${e}`);
  const t = o.readFileSync(e);
  return t.buffer.slice(t.byteOffset, t.byteOffset + t.byteLength);
});
a.handle("import-songs", async (n, e = "copy") => {
  if (!i) return [];
  const t = await P.showOpenDialog(i, {
    title: "Import Songs",
    filters: [{ name: "Audio Files", extensions: [...v].map((u) => u.slice(1)) }],
    properties: ["openFile", "multiSelections"]
  });
  if (t.canceled || t.filePaths.length === 0) return [];
  const r = y(), c = [];
  for (const u of t.filePaths) {
    const f = s.basename(u), p = s.join(r, f);
    if (e === "link") {
      const h = p + ".songlink";
      o.writeFileSync(h, u, "utf-8"), c.push(u);
    } else
      o.existsSync(p) || o.copyFileSync(u, p), c.push(p);
  }
  return c;
});
a.handle("import-songs-from-paths", async (n, e) => {
  const t = y(), r = [];
  for (const c of e) {
    const u = s.extname(c).toLowerCase();
    if (!v.has(u)) continue;
    const f = s.join(t, s.basename(c));
    o.existsSync(f) || o.copyFileSync(c, f), r.push(f);
  }
  return r;
});
a.handle("delete-local-song", async (n, e) => {
  const t = y(), r = s.resolve(e);
  if (!r.startsWith(s.resolve(t)))
    throw new Error("Cannot delete files outside of songs directory");
  return o.existsSync(r) ? (o.unlinkSync(r), !0) : !1;
});
a.handle("open-songs-folder", () => S.openPath(y()));
a.handle("read-songs-cache", () => D());
a.handle("write-songs-cache-entry", async (n, e, t) => {
  const r = D();
  r[e] = t, R(r);
});
a.handle("read-beatmap-cache", async (n, e) => {
  const t = s.join(O(), `${e}.json`);
  if (!o.existsSync(t)) return null;
  try {
    return JSON.parse(o.readFileSync(t, "utf-8"));
  } catch {
    return null;
  }
});
a.handle("write-beatmap-cache", async (n, e, t) => {
  const r = s.join(O(), `${e}.json`);
  o.writeFileSync(r, JSON.stringify(t));
});
a.handle("compute-song-id", async (n, e, t) => q(e, t));
a.handle("get-song-pack-status", async () => {
  const n = C();
  if (o.existsSync(n))
    try {
      return JSON.parse(o.readFileSync(n, "utf-8"));
    } catch {
    }
  return { downloaded: !1, version: null };
});
a.handle("set-song-pack-status", async (n, e) => {
  o.writeFileSync(C(), JSON.stringify(e, null, 2));
});
a.handle("change-songs-dir", async () => {
  if (!i) return null;
  const n = await P.showOpenDialog(i, {
    title: "Choose Songs Folder",
    properties: ["openDirectory"]
  });
  if (n.canceled || n.filePaths.length === 0) return null;
  const e = n.filePaths[0], t = L();
  let r = {};
  if (o.existsSync(t))
    try {
      r = JSON.parse(o.readFileSync(t, "utf-8"));
    } catch {
    }
  return r.songsDir = e, o.writeFileSync(t, JSON.stringify(r, null, 2)), e;
});
a.handle("open-external", async (n, e) => {
  await S.openExternal(e);
});
function E() {
  return s.join(l.getPath("userData"), "offline-score-queue.json");
}
a.handle("read-offline-score-queue", () => {
  const n = E();
  if (!o.existsSync(n)) return [];
  try {
    return JSON.parse(o.readFileSync(n, "utf-8"));
  } catch {
    return [];
  }
});
a.handle("write-offline-score-queue", (n, e) => {
  o.writeFileSync(E(), JSON.stringify(e));
});
l.whenReady().then(() => {
  z(), b(), j || A(i), l.on("activate", () => {
    x.getAllWindows().length === 0 && b();
  });
});
l.on("window-all-closed", () => {
  process.platform !== "darwin" && l.quit();
});
l.on("web-contents-created", (n, e) => {
  e.setWindowOpenHandler(({ url: t }) => (S.openExternal(t), { action: "deny" }));
});
