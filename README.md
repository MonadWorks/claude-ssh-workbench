# Claude SSH Workbench

A minimal browser workbench for **the real Claude Code terminal on a remote Windows machine**. The center is an xterm.js terminal connected through an SSH PTY. The side panels provide a session list and a read-only file browser. There is no custom chat interface, model picker, or permission-mode toolbar.

中文：通过浏览器直接操作远端 Claude Code 原生终端，保留会话列表和文件浏览。打开自动恢复上次会话；模型、思考强度、模式、停止等操作都在 Claude 原生终端内完成。鼠标滚动时会自动请求完整重绘，修复 Windows 后台会话局部更新留下的旧字符；长触控板手势也会持续修复，原任务和未发送输入保留。终端使用固定单元格渲染，避免中文标点撑出右边界；直接拖选文字后按 ⌘C（Windows/Linux：Ctrl+Shift+C），或点击 Copy，即可复制到当前电脑的剪贴板。

## What it does

- Opens interactive Claude Code over SSH using the remote machine's existing login.
- **Starts every new or resumed process with `--dangerously-skip-permissions`.** This intentionally allows Claude to run tools without approval. Use only with a remote account and workspace you are authorized to control. Claude may ask you to accept its native first-use bypass dialog once.
- Lists remote conversations by Claude title or prompt, with a recent message, project and date. Search across projects. Reopening the page restores the previous selection, and a fresh browser starts at the conversation chooser.
- Use the pencil beside a conversation to rename it without opening a terminal. The workbench saves the name locally and syncs it to Claude’s native session history as soon as the transcript is available. Renaming preserves the last-message order.
- 点击侧栏会话旁的铅笔即可改名。名字先保存在本机，远端会话记录就绪后自动同步到 Claude，列表继续按你最后发消息的时间排序。
- Click **↓** to move a conversation into the collapsed **Moved to bottom** group. Search includes these conversations. **↑** returns one to its place in last-message order. This sidebar preference is saved on the workbench computer and shared across its tabs.
- 点击 **↓** 可将会话收进列表末尾默认折叠的 **Moved to bottom** 分组。搜索也会显示其中的会话。点击 **↑** 即可按最后发言时间移回主列表。位置保存在工作台电脑上，各标签页同步。
- Hosts each terminal under Claude Code's **remote background supervisor**. Closing the browser, stopping the local backend, or losing SSH leaves the remote worker running. Reconnecting attaches to the same terminal.
- Restores terminal colors, cursor, alternate screen, scrollback and unsent input when reattaching to a live process.
- Checks for the actual remote transcript before deciding between `--session-id` and `--resume`. Saved sessions remain on the remote computer.
- Renders text in fixed cells to keep CJK punctuation inside the terminal width, with a DOM fallback when WebGL is unavailable. Drag to select locally even when Claude enables mouse tracking; use **⌘C** on macOS, **Ctrl+Shift+C** on Windows/Linux, or **Copy** to copy to this computer’s clipboard. Single clicks and wheel scrolling still reach Claude.
- Supports terminal keyboard input, Chinese IME, paste and viewport resize. Use Claude's `/model`, `/effort`, `/add-dir`, `/exit`, Escape and other native controls directly.
- Automatically requests a native full repaint at most once every 120 ms while mouse-wheel input is arriving. This works around stale cells left by incremental scrolling in Windows attached sessions, including long trackpad gestures, while preserving the current task, scroll position and input draft.
- If the cursor settles on the prompt divider or permission footer, the workbench resizes the remote terminal and restores its dimensions so Claude lays out the draft again. **Redraw** also resyncs the browser screen. Both keep the worker and input draft alive.
- Browses remote files, previews UTF-8 text up to 2 MB, inserts a file path into terminal input without submitting it, and shows Git changes when Git is installed remotely.

## Requirements

- Local machine: macOS or Linux, Node.js **22.15+**, npm, and OpenSSH client. The current integration was verified from macOS to Windows.
- Remote machine: Windows with OpenSSH Server and native Claude Code **2.1.308+** installed at `%USERPROFILE%\.local\bin\claude.exe`, already signed in. The workspace must already be trusted in Claude Code.
- A working SSH alias with noninteractive authentication. Verify `ssh claude-host` first, including the host fingerprint. Credentials and host-key verification stay with your existing OpenSSH configuration.
- Network access between the two machines. Tailscale is optional; any network that permits your SSH connection works.

This first version targets a Windows remote host. It is not yet a generic Linux/macOS remote adapter.

## Run locally

```sh
git clone https://github.com/MonadWorks/claude-ssh-workbench.git
cd claude-ssh-workbench
npm ci
cp .env.example .env
```

Edit `.env` with your SSH alias and remote directory:

```dotenv
SSH_HOST=claude-host
REMOTE_WORKSPACE=C:\Projects
PORT=4188
```

Then:

```sh
npm run build
npm start
```

Open **http://127.0.0.1:4188**. The backend is needed to view or control terminals, but remote tasks continue when it stops. For development, `npm run dev` serves Vite on port 5173 and proxies to the backend on port 4188. The development proxy uses these default ports.

The first connection can take several seconds. First-use login, trust and bypass notices are Claude's native terminal screens. Use the terminal to complete any notices. No subscription or API credentials are bundled with this repository.

## Files in the browser workbench

SSH does not forward the Mac's image clipboard to the remote Windows clipboard, so the workbench sends files itself through the same SSH alias:

- **Paste** a screenshot into the terminal (Command + V after **Control + Shift + Command + 4**). A clipboard that also holds text pastes the text as usual; only file/image clipboards without text are uploaded.
- **Drop** files anywhere on the page, or use **Uplink** in the terminal bar to choose files.

The backend uploads the batch over SFTP to a new folder under `%USERPROFILE%\ClaudeUploads`, verifies SHA-256 hashes, then types the quoted remote paths into the original terminal followed by a space. It never presses Enter: add your request and send it yourself. If you switched sessions or the original terminal is not connected, the paths are copied to the clipboard instead. PDFs, images, text, Office documents, archives and other regular files are accepted: up to 20 files, 20 MB each, 100 MB total. File names keep a numbered, sanitized version of the original name and extension. File transfer does not convert documents or run their contents; Claude handles each format using its available tools. Folders must be compressed first. Limits match the native helper below. The Uplink console keeps the last 24 transmissions (remote path and a small thumbnail, stored in this browser's local storage) so you can insert or copy them again; **Clear** removes them.

## Files from a Mac terminal

For an ordinary terminal without the browser, the optional native helper uploads files through the existing SSH connection configuration and copies their **remote file paths**. Paste those paths into Claude Code and add your request. It works with an ordinary terminal and does not need the browser or its backend running.

On macOS with Xcode Command Line Tools and Python 3 installed, build a desktop shortcut using your existing SSH alias:

```sh
python3 scripts/build-image-uploader.py --host claude-host --output "$HOME/Desktop/Claude Image Uploader.app"
```

Open the app, then choose **上传剪贴板图片** (upload clipboard image), **选择文件…** (choose files), or drag files into its window. To capture directly to the clipboard on a Mac, press **Control + Shift + Command + 4**, then press **Command + V** in the uploader. After success, switch back to the Claude terminal and press **Command + V** again to paste the remote paths. The helper never submits your Claude prompt. **再次复制路径** copies the last successful result again.

- Regular files including PDFs, images and documents; up to 20 files, 20 MB each and 100 MB per batch. Clipboard bitmap images are converted to PNG. The helper preserves a sanitized original filename and adds a batch-local sequence number.
- Uploads go to a unique folder under `%USERPROFILE%\ClaudeUploads`, outside your project repository. SHA-256 hashes are checked before paths are copied. Copies remain there until you remove them; a failed upload can leave partial files in its new batch folder.
- The app reads the clipboard only when you request it. Successful uploads replace the clipboard with text paths. No GitHub upload, account login, background watcher or additional network service is involved.
- SSH keys and host verification use your existing OpenSSH configuration. The generated app contains the chosen host alias in `Contents/Resources/config.json`, but no private keys or account tokens. Keep personal app builds out of Git.
- The UI is currently Chinese. The helper targets a Windows SSH server and shares its upload folder and limits with the browser uplink above, but runs independently of the browser and its backend.

To run the helper's offline validation checks on macOS:

```sh
swiftc scripts/macos-image-uploader/Transfer.swift tests/image-uploader.swift -o /tmp/image-uploader-tests
/tmp/image-uploader-tests
```

## Session behavior and limits

- Open terminals appear above the terminal pane. Switching between them keeps each terminal, its screen and its SSH connection alive. Click **×** on any open terminal or **Disconnect** on the current one to close its viewer. Closing the browser tab releases all of its viewers. Remote Claude keeps running. Refreshing the page reconnects to the last selection.
- **SSH connections** counts distinct connected terminals across all browser tabs, up to 8. Several viewers of the same terminal share one slot until the last viewer closes. The workbench keeps up to 200 local session entries.
- 已打开的终端显示在终端区上方。会话之间切换时保留原画面和 SSH 连接。点名称旁的 **×** 可单独关闭该终端，也可以用 **Disconnect** 关闭当前终端。关闭浏览器标签页会释放该页的全部连接，远端 Claude 继续运行。刷新网页会重新连接上次选中的会话。
- 页头 **SSH connections** 统计所有浏览器标签页实际连接的不同终端，上限为 8。多个标签页打开同一终端共用一个名额，最后一个连接关闭时释放。
- New terminals are started using `claude --bg --exec` and viewed using `claude attach`. The remote supervisor owns the PTY and Claude process; SSH owns only the viewer. Live reconnects preserve running work and unsent terminal input. This does not survive a remote reboot or shutdown, remote network loss, an explicit stop, a process crash, or exhausted usage limits. A task can still pause for input.
- A per-session remote file lock and a stable background-job name prevent duplicate workers when two tabs connect or a connection fails during startup. Completed workers resume from their saved Claude transcript on the next connection.
- **Existing foreground sessions are not moved automatically.** Run `/bg` in the original live Claude session before leaving it. The workbench refuses to duplicate a known foreground conversation; after backgrounding, reopening that conversation attaches to its native background session. Already-disconnected foreground processes cannot safely be adopted by changing this launcher.
- Native commands such as `/clear`, `/fork` or `/resume` can change Claude's session identity inside a terminal. While a workbench terminal is running, the sidebar follows the native conversation reported by its Claude process. History refreshes while the page is visible and when you return to the tab.
- Status in the sidebar describes the terminal connection, not whether Claude is currently thinking. Read the native terminal for task status and prompts.
- File and Git panels show the entire remote workspace. They do not provide per-session rollback.
- Terminal scrollback is limited to 2,000 lines. Claude's complete transcripts remain remote. Conversations are sorted by the time of the last user message. Assistant output, file writes and reopening a terminal keep its position. Conversations without a recorded user message time appear last.
- The interface is a space-opera "bridge": a starfield that jumps to lightspeed when you switch sessions, an opening crawl while a terminal connects, and status shown as glowing blades. The **Warp FX** button in the header turns ambient motion off; that choice is remembered per browser, and the default follows the system's reduced-motion setting.

## Privacy and access

The server binds **only to 127.0.0.1**, validates Host and Origin for HTTP/WebSocket requests, and requires a request marker for HTTP mutations. Keep it local; this is not an authenticated multi-user service and should not be exposed through a public reverse proxy.

The application uses your SSH client directly. It does not copy private keys, read Claude tokens, or supply a shared Claude account. `.env`, `.state/`, logs, generated builds and credential file patterns are ignored by Git. `.state/` contains private local session metadata and is never meant for publication. Terminal screens are held in backend memory for reattachment.

The remote supervisor is Claude Code's built-in service, authenticated with the existing remote login. It uses local Windows named pipes; this integration opens no additional network port. Per-session lock files live in `%LOCALAPPDATA%\ClaudeSSHWorkbench\locks`. Background job metadata stays in Claude's own config directory.

## Persistent sessions from a desktop terminal

The optional launcher opens Claude's native agent view. Every task dispatched there is hosted remotely and defaults to bypass permissions:

```sh
python3 scripts/remote-claude.py --host claude-host --dir 'C:\Projects'
python3 scripts/remote-claude.py --host claude-host --dir 'C:\Projects' --attach <job-id>
```

Enter a task to dispatch it, select a row and press Enter to enter its terminal, and press Left on an empty prompt to return to the list. Reopening the launcher lists the existing background jobs. Closing the SSH window detaches; `Ctrl+C` inside an attached task can still interrupt it. Native model, effort and permission settings remain available within Claude.

## Development

```sh
npm run dev
npm run check  # TypeScript/build + offline tests; no remote account required
```

`WORKBENCH_STATE_DIR` optionally overrides the local state directory for isolated tests. The install script fixes the executable bit on node-pty's macOS helper. Building node-pty from source on an unsupported prebuilt platform may require a compiler toolchain.

| Module | Responsibility |
| --- | --- |
| `src/components/TerminalPanel.tsx` | xterm view, input, resize and reconnect |
| `src/terminalInput.ts` | Clears committed IME residue after xterm consumes it |
| `src/components/SessionSidebar.tsx` | Session selection |
| `src/components/FilePanel.tsx` | Read-only file and Git views |
| `src/useWorkbench.ts` | Metadata and last-session selection |
| `src/useUplink.ts`, `src/uplink.ts` | File paste/drop/pick, upload stream and transmission log |
| `src/components/Uplink.tsx` | Uplink console, transmission card and drop target |
| `src/components/Starfield.tsx` | Background starfield, blaster fire and hyperspace jumps |
| `src/components/Holo.tsx` | Decrypting text and the connection opening crawl |
| `src/motion.ts` | Motion preference and decorative cross-component signals |
| `server/terminal.ts` | SSH PTY lifecycle, bounded VT buffer and WebSocket stream |
| `server/sessions.ts` | Local session metadata |
| `server/ssh.ts` | Encoded PowerShell commands and bypass-by-default CLI launch |
| `server/persistent-terminal.ps1` | Remote background-worker discovery, launch locking and attachment |
| `scripts/remote-claude.py` | Desktop-terminal entry into the remote persistent agent view |
| `server/history.ps1`, `server/transcript.cs` | Remote conversation metadata and running terminal identities |
| `server/remote.ps1` | Remote file and Git queries |
| `server/index.ts` | Local HTTP/WebSocket server and access checks |
| `server/uploads.ts` | File batch validation, SFTP upload and SHA-256 verification |

Offline tests cover bypass defaults, literal path quoting, terminal screen restoration, initial session selection, IME cleanup timing, and mixed file batch validation, filename sanitization, SFTP quoting and path insertion. Live integration requires your own authorized remote machine and is not run in CI.

With Chrome installed, run `npm run build` and `npm run test:terminal-tabs` to check switching, draft and scroll preservation, and connection limits against an isolated local SSH fixture. 安装 Chrome 后可执行相同命令，验证终端切换、草稿、滚动位置和连接计数。

For browser input regression checks, run `npx vite --host 127.0.0.1` and open `/tests/terminal-input.html` on the displayed development URL. Click **Run input regressions** to compare stock xterm against the fix for repeated Chinese text, then type with your actual OS input method in the fixed terminal. This page only displays received input locally; it makes no SSH connection. Synthetic composition events cover the stale-caret failure but do not replace testing with an OS IME. The fixture is excluded from the production build. `/tests/terminal-interaction.html` checks forward, reverse and multiline selection with remote mouse tracking enabled, single-click forwarding and CJK punctuation widths in WebGL/DOM renderers. Its Copy button supports a manual OS clipboard check using synthetic text.

Built with [xterm.js](https://xtermjs.org/), [node-pty](https://github.com/microsoft/node-pty) and the official [Claude Code CLI](https://code.claude.com/docs/en/cli-reference). Interface fonts are Orbitron, Rajdhani, Exo 2, News Cycle and JetBrains Mono (SIL Open Font License), bundled through [Fontsource](https://fontsource.org/) so the page makes no external font requests. This is an independent project, not an official Anthropic product.

## License

MIT. See [LICENSE](LICENSE).
