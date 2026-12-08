# PC Stream Host (Windows 11)

Electron desktop host for the PC Stream browser client.

## Requirements
- Windows 11 (Windows 10 may also work)
- Node.js 20 or newer
- The PC must remain powered on, awake, and connected while streaming.

## Run from source
```powershell
npm install
npm start
```

## Build an installer
```powershell
npm run dist
```
The Windows installer is written to the `dist` directory.

## Use
1. Deploy the signaling/browser service from `PC_STREAM_CLIENT` to Render.
2. Paste its HTTPS URL into the host app (replace the example URL).
3. Choose a display and select **Start host**.
4. Enter the generated room code and six-digit PIN in the browser client.
5. Keep the host app open until you stop the session.

## Current limitations
This first scaffold includes screen capture and WebRTC offer/answer signaling. Remote OS keyboard/mouse injection, audio capture, TURN relay configuration, reconnect handling, and production-grade authorization are not implemented yet. The browser currently sends input events only as a protocol scaffold; the host intentionally does not execute them.

## Security
The host creates a new random room ID and PIN each time. The PIN is hashed before it is sent to the signaling server. Never share the PIN publicly. Do not expose Windows Remote Desktop or VNC directly to the internet.
