const { app, BrowserWindow, ipcMain, desktopCapturer, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { spawn } = require("child_process");

let inputWorker = null;
let inputEnabled = false;
const heldKeys = new Set();
const heldButtons = new Set();

function getStableRoomId() {
  const identityPath = path.join(app.getPath("userData"), "room-identity.json");
  try {
    const saved = JSON.parse(fs.readFileSync(identityPath, "utf8"));
    if (typeof saved.roomId === "string" && /^[0-9a-f-]{36}$/i.test(saved.roomId)) {
      return saved.roomId;
    }
  } catch {}
  const roomId = crypto.randomUUID();
  fs.mkdirSync(path.dirname(identityPath), { recursive: true });
  const tempPath = identityPath + ".tmp";
  fs.writeFileSync(tempPath, JSON.stringify({ roomId }, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tempPath, identityPath);
  return roomId;
}

const inputWorkerScript = "$ErrorActionPreference = \"Stop\"\nAdd-Type -TypeDefinition @'\nusing System;\nusing System.Runtime.InteropServices;\npublic static class PCStreamInput {\n  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }\n  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {\n    [FieldOffset(0)] public MOUSEINPUT mi;\n    [FieldOffset(0)] public KEYBDINPUT ki;\n  }\n  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {\n    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;\n  }\n  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {\n    public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;\n  }\n  [DllImport(\"user32.dll\", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);\n  static void SendMouse(uint flags, int dx, int dy, uint data) {\n    INPUT i = new INPUT(); i.type = 0; i.U.mi.dx = dx; i.U.mi.dy = dy; i.U.mi.mouseData = data; i.U.mi.dwFlags = flags;\n    SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT)));\n  }\n  public static void Key(int vk, bool down) {\n    INPUT i = new INPUT(); i.type = 1; i.U.ki.wVk = (ushort)vk; i.U.ki.dwFlags = down ? 0u : 2u;\n    SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT)));\n  }\n  public static void Move(int dx, int dy) { SendMouse(0x0001, dx, dy, 0); }\n  public static void Button(int button, bool down) {\n    uint flags = 0;\n    if (button == 0) flags = down ? 0x0002u : 0x0004u;\n    else if (button == 1) flags = down ? 0x0020u : 0x0040u;\n    else if (button == 2) flags = down ? 0x0008u : 0x0010u;\n    if (flags != 0) SendMouse(flags, 0, 0, 0);\n  }\n  public static void Wheel(int delta) {\n    if (delta == 0) return;\n    int amount = Math.Max(-1200, Math.Min(1200, delta));\n    SendMouse(0x0800, 0, 0, unchecked((uint)amount));\n  }\n}\n'@\nwhile ($null -ne ($line = [Console]::In.ReadLine())) {\n  try {\n    $m = ConvertFrom-Json -InputObject $line\n    switch ($m.type) {\n      \"key\" { [PCStreamInput]::Key([int]$m.vk, [bool]$m.down) }\n      \"pointer\" { [PCStreamInput]::Move([int]$m.dx, [int]$m.dy) }\n      \"button\" { [PCStreamInput]::Button([int]$m.button, [bool]$m.down) }\n      \"wheel\" { [PCStreamInput]::Wheel([int]$m.delta) }\n    }\n  } catch { }\n}";

function startInputWorker() {
  if (inputWorker) return;
  const scriptPath = path.join(app.getPath("userData"), "pcstream-input-worker.ps1");
  fs.writeFileSync(scriptPath, inputWorkerScript, "utf8");
  inputWorker = spawn("powershell.exe", [
    "-NoProfile", "-NoLogo", "-NonInteractive",
    "-ExecutionPolicy", "Bypass", "-File", scriptPath
  ], { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
  inputWorker.on("error", err => console.error("Input worker error:", err));
  inputWorker.stderr.on("data", data => console.error("Input worker:", String(data)));
  inputWorker.on("exit", () => { inputWorker = null; });
}

function writeInput(value) {
  if (inputWorker?.stdin?.writable) inputWorker.stdin.write(JSON.stringify(value) + "\n");
}

function stopInputWorker() {
  if (!inputWorker) return;
  for (const vk of heldKeys) writeInput({ type: "key", vk, down: false });
  for (const button of heldButtons) writeInput({ type: "button", button, down: false });
  heldKeys.clear();
  heldButtons.clear();
  const worker = inputWorker;
  inputWorker = null;
  try { worker.stdin.end(); } catch {}
  setTimeout(() => { try { worker.kill(); } catch {} }, 800);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 900, height: 680, minWidth: 680, minHeight: 560,
    backgroundColor: "#080d17",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, "index.html"));
}
app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { inputEnabled = false; stopInputWorker(); if (process.platform !== "darwin") app.quit(); });
app.on("before-quit", () => { inputEnabled = false; stopInputWorker(); });

ipcMain.handle("pcstream:list-screens", async () => {
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 320, height: 180 } });
  return sources.map(s => ({ id: s.id, name: s.name, thumbnail: s.thumbnail.toDataURL() }));
});
ipcMain.handle("pcstream:get-stable-room-id", () => getStableRoomId());
ipcMain.handle("pcstream:open-external", async (_event, url) => {
  if (typeof url !== "string" || !/^https:\/\//i.test(url)) return false;
  await shell.openExternal(url);
  return true;
});

ipcMain.on("pcstream:set-input-enabled", (event, enabled) => {
  if (!BrowserWindow.fromWebContents(event.sender)) return;
  inputEnabled = enabled === true;
  if (inputEnabled) startInputWorker();
  else stopInputWorker();
});

ipcMain.on("pcstream:release-inputs", (event) => {
  if (!BrowserWindow.fromWebContents(event.sender)) return;
  for (const vk of heldKeys) writeInput({ type: "key", vk, down: false });
  for (const button of heldButtons) writeInput({ type: "button", button, down: false });
  heldKeys.clear();
  heldButtons.clear();
});

ipcMain.on("pcstream:send-input", (event, input) => {
  if (!inputEnabled || !BrowserWindow.fromWebContents(event.sender) || !input || typeof input !== "object") return;

  if (input.type === "key" && Number.isInteger(input.vk) && input.vk > 0 && input.vk <= 255 && typeof input.down === "boolean") {
    if (input.down) heldKeys.add(input.vk); else heldKeys.delete(input.vk);
    writeInput({ type: "key", vk: input.vk, down: input.down });
  } else if (input.type === "pointer" && Number.isFinite(input.dx) && Number.isFinite(input.dy)) {
    writeInput({ type: "pointer", dx: Math.max(-500, Math.min(500, Math.trunc(input.dx))), dy: Math.max(-500, Math.min(500, Math.trunc(input.dy))) });
  } else if (input.type === "button" && [0, 1, 2].includes(input.button) && typeof input.down === "boolean") {
    if (input.down) heldButtons.add(input.button); else heldButtons.delete(input.button);
    writeInput({ type: "button", button: input.button, down: input.down });
  } else if (input.type === "wheel" && Number.isFinite(input.delta)) {
    writeInput({ type: "wheel", delta: Math.max(-1200, Math.min(1200, Math.trunc(input.delta))) });
  }
});
