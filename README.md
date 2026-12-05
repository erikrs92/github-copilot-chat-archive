# GitHub Copilot Chat Archive

This experimental VS Code extension copies local GitHub Copilot Chat session files into `~/Documents/CopilotChatStore/` by default. You can choose a different folder with **Copilot Chat Archive: Choose Archive Folder**. It checks for new or updated sessions every five seconds and archives the current JSONL snapshot using the chat's opening prompt as a readable filename, plus a short session ID to prevent name collisions. Existing archives are updated as the conversation changes. Files are not uploaded or sent anywhere.

## Important limitation

VS Code does not currently expose a stable extension API for automatically reading and exporting built-in Copilot conversations. This extension therefore reads VS Code's internal session files, whose layout and JSONL format may change in a future VS Code release. It archives only sessions whose metadata identifies the responder as GitHub Copilot.

The extension uses the standard VS Code local session locations for Stable, Insiders, and VSCodium. For a custom profile, portable installation, or custom `--user-data-dir`, run **Copilot Chat Archive: Choose VS Code Session Storage Folder** and choose the VS Code `User` data directory (the directory containing `workspaceStorage` and `globalStorage`).

It also archives Copilot CLI / agent sessions stored in `~/.copilot/session-state/<id>/events.jsonl`, saved with the same readable naming.

## Scope

Set `copilotChatArchive.scope` in Settings: `all` (default) archives every session, including existing history; `latest` archives only the most recently modified session. The change applies on the next scan.

## Install and use

No Node.js or npm is needed to use the extension.

1. In VS Code, open Extensions (`Ctrl+Shift+X`), choose **⋯ → Install from VSIX…**, and select `github-copilot-chat-archive-1.0.0.vsix`. Alternatively, run `code --install-extension github-copilot-chat-archive-1.0.0.vsix`.
2. The extension activates automatically when VS Code starts.
3. Keep the default archive folder or run **Copilot Chat Archive: Choose Archive Folder** to select another.
4. Start or continue GitHub Copilot Chat. Matching session snapshots appear in the chosen folder as `.jsonl` files.

The built-in **Chat: Export Chat...** command remains the supported option for manually exporting a single open conversation.

## Development (requires Node.js and npm)

1. Open this folder in VS Code and run `npm install`.
2. Press `F5` to start an Extension Development Host.
3. Run `npm test` to compile and run the tests.
4. Run `npx @vscode/vsce package` to build a new `.vsix` (increase `version` in `package.json` first).
