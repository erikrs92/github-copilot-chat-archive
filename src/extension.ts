import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  createArchiveName,
  getSessionTitle,
  isCopilotSession,
} from "./sessionStore";

const ARCHIVE_FOLDER_SETTING = "destinationFolder";
const USER_DATA_SETTING = "userDataDirectories";
const ARCHIVE_COMMAND = "copilotChatArchive.chooseDestination";
const SCAN_INTERVAL_MS = 5_000;

let scanTimer: NodeJS.Timeout | undefined;
let scanInProgress = false;
let lastReportedError: string | undefined;
let output: vscode.OutputChannel;
const archivedFingerprints = new Map<string, string>();

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel("Copilot Chat Archive");
  context.subscriptions.push(output);

  context.subscriptions.push(
    vscode.commands.registerCommand(ARCHIVE_COMMAND, async () => {
      const selected = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: "Use this folder",
        title: "Choose the Copilot Chat archive folder",
      });
      if (!selected?.[0]) {
        return;
      }

      await vscode.workspace
        .getConfiguration("copilotChatArchive")
        .update(ARCHIVE_FOLDER_SETTING, selected[0].fsPath, vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(
        `Copilot chats will be archived in ${selected[0].fsPath}`,
      );
      void scanAndArchive();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "copilotChatArchive.chooseUserDataDirectory",
      async () => {
        const selected = await vscode.window.showOpenDialog({
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          openLabel: "Use this folder",
          title: "Choose the VS Code User data folder",
        });
        if (!selected?.[0]) {
          return;
        }

        await vscode.workspace
          .getConfiguration("copilotChatArchive")
          .update(USER_DATA_SETTING, [selected[0].fsPath], vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(
          "VS Code session storage folder updated. Copilot Chat Archive will scan it.",
        );
        archivedFingerprints.clear();
        void scanAndArchive();
      },
    ),
  );

  scanTimer = setInterval(() => void scanAndArchive(), SCAN_INTERVAL_MS);
  void scanAndArchive();

  if (!getArchiveFolder()) {
    void vscode.window
      .showInformationMessage(
        "Choose a folder for automatic local archiving of GitHub Copilot chats.",
        "Choose Folder",
      )
      .then((choice) => {
        if (choice === "Choose Folder") {
          return vscode.commands.executeCommand(ARCHIVE_COMMAND);
        }
      });
  }
}

export function deactivate(): void {
  if (scanTimer) {
    clearInterval(scanTimer);
    scanTimer = undefined;
  }
}

async function scanAndArchive(): Promise<void> {
  if (scanInProgress) {
    return;
  }

  const archiveFolder = getArchiveFolder();
  if (!archiveFolder) {
    return;
  }

  scanInProgress = true;
  try {
    const sources = [
      ...(await findSessionFiles(getUserDataDirectories())),
      ...(await findCliSessionFiles()),
    ];
    const selected =
      getArchiveScope() === "latest" ? await pickLatest(sources) : sources;
    for (const source of selected) {
      await archiveSession(source, archiveFolder);
    }
  } catch (error) {
    reportError("Unable to scan VS Code chat storage", error);
  } finally {
    scanInProgress = false;
  }
}

interface SessionSource {
  file: string;
  sessionId: string;
  verifyCopilot: boolean;
}

async function archiveSession(
  source: SessionSource,
  archiveFolder: string,
): Promise<void> {
  try {
    const fileStat = await fs.stat(source.file);
    const fingerprint = `${archiveFolder}\0${fileStat.size}:${fileStat.mtimeMs}`;
    if (archivedFingerprints.get(source.file) === fingerprint) {
      return;
    }

    let title: string | undefined;
    if (source.verifyCopilot) {
      const contents = await fs.readFile(source.file, "utf8");
      if (!isCopilotSession(contents)) {
        archivedFingerprints.set(source.file, fingerprint);
        return;
      }
      title = getSessionTitle(contents);
    } else {
      title = getSessionTitle(await fs.readFile(source.file, "utf8"));
    }

    await fs.mkdir(archiveFolder, { recursive: true });
    const archiveName = createArchiveName(title, source.sessionId);
    const archiveFile = path.join(archiveFolder, archiveName);
    const temporaryFile = `${archiveFile}.${process.pid}.tmp`;
    await fs.copyFile(source.file, temporaryFile);
    await fs.rename(temporaryFile, archiveFile);
    archivedFingerprints.set(source.file, fingerprint);
    lastReportedError = undefined;
    output.appendLine(`Archived ${archiveName} to ${archiveFolder}`);
  } catch (error) {
    reportError(`Unable to archive ${path.basename(source.file)}`, error);
  }
}

async function pickLatest(sources: SessionSource[]): Promise<SessionSource[]> {
  let latest: SessionSource | undefined;
  let latestTime = -1;
  for (const source of sources) {
    try {
      const { mtimeMs } = await fs.stat(source.file);
      if (mtimeMs > latestTime) {
        latest = source;
        latestTime = mtimeMs;
      }
    } catch {
      // The session file may disappear between listing and stat.
    }
  }
  return latest ? [latest] : [];
}

function getArchiveScope(): "all" | "latest" {
  const scope = vscode.workspace
    .getConfiguration("copilotChatArchive")
    .get<string>("scope", "all");
  return scope === "latest" ? "latest" : "all";
}

// Copilot CLI / agent sessions live in ~/.copilot/session-state/<id>/events.jsonl.
async function findCliSessionFiles(): Promise<SessionSource[]> {
  const root = path.join(os.homedir(), ".copilot", "session-state");
  const sources: SessionSource[] = [];
  for (const directory of await readDirectories(root)) {
    const file = path.join(directory, "events.jsonl");
    try {
      await fs.access(file);
    } catch {
      continue;
    }
    sources.push({
      file,
      sessionId: path.basename(directory),
      verifyCopilot: false,
    });
  }
  return sources;
}

async function findSessionFiles(
  userDataDirectories: string[],
): Promise<SessionSource[]> {
  const sessionDirectories: string[] = [];
  for (const userDataDirectory of userDataDirectories) {
    const workspaceStorage = path.join(userDataDirectory, "workspaceStorage");
    for (const workspaceDirectory of await readDirectories(workspaceStorage)) {
      sessionDirectories.push(path.join(workspaceDirectory, "chatSessions"));
    }
    sessionDirectories.push(
      path.join(userDataDirectory, "globalStorage", "emptyWindowChatSessions"),
    );
  }

  const files: SessionSource[] = [];
  for (const directory of sessionDirectories) {
    for (const file of await readFiles(directory)) {
      if (path.extname(file).toLowerCase() === ".jsonl") {
        files.push({
          file,
          sessionId: path.basename(file, path.extname(file)),
          verifyCopilot: true,
        });
      }
    }
  }
  return files;
}

async function readDirectories(directory: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(directory, entry.name));
  } catch (error) {
    if (isMissingPath(error)) {
      return [];
    }
    reportError(`Unable to read ${directory}`, error);
    return [];
  }
}

async function readFiles(directory: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(directory, entry.name));
  } catch (error) {
    if (isMissingPath(error)) {
      return [];
    }
    reportError(`Unable to read ${directory}`, error);
    return [];
  }
}

function getArchiveFolder(): string {
  const configured = vscode.workspace
    .getConfiguration("copilotChatArchive")
    .get<string>(ARCHIVE_FOLDER_SETTING, "")
    .trim();
  return configured ? expandHome(configured) : "";
}

function getUserDataDirectories(): string[] {
  const configured = vscode.workspace
    .getConfiguration("copilotChatArchive")
    .get<string[]>(USER_DATA_SETTING, []);
  if (configured.length > 0) {
    return configured.map(expandHome);
  }

  const roots = getDefaultUserDataDirectories();
  return roots.filter((root) => root !== "");
}

function getDefaultUserDataDirectories(): string[] {
  const home = os.homedir();
  switch (process.platform) {
    case "win32": {
      const appData = process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
      return [
        path.join(appData, "Code", "User"),
        path.join(appData, "Code - Insiders", "User"),
        path.join(appData, "VSCodium", "User"),
      ];
    }
    case "darwin": {
      const applicationSupport = path.join(home, "Library", "Application Support");
      return [
        path.join(applicationSupport, "Code", "User"),
        path.join(applicationSupport, "Code - Insiders", "User"),
        path.join(applicationSupport, "VSCodium", "User"),
      ];
    }
    default: {
      const configHome = process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
      return [
        path.join(configHome, "Code", "User"),
        path.join(configHome, "Code - Insiders", "User"),
        path.join(configHome, "VSCodium", "User"),
      ];
    }
  }
}

function expandHome(value: string): string {
  if (value === "~") {
    return os.homedir();
  }
  if (value.startsWith(`~${path.sep}`)) {
    return path.join(os.homedir(), value.slice(2));
  }
  return path.resolve(value);
}

function isMissingPath(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

function reportError(context: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  const message = `${context}: ${detail}`;
  output.appendLine(message);
  if (lastReportedError !== message) {
    void vscode.window.showErrorMessage(`Copilot Chat Archive: ${message}`);
  }
  lastReportedError = message;
}
