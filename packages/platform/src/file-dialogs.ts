import { runDirect, type CommandResult, type DirectCommand } from "./process.js";
import { assertSupportedPlatform, type SupportedPlatform } from "./paths.js";

export type FileDialogKind = "directory" | "open_file" | "open_zip" | "save_zip";

export function buildFileDialogCommand(
  platformInput: NodeJS.Platform,
  kind: FileDialogKind
): DirectCommand {
  assertSupportedPlatform(platformInput);
  const platform: SupportedPlatform = platformInput;
  if (platform === "win32") {
    const script = kind === "directory"
      ? "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog() -eq 'OK'){[Console]::Out.Write($d.SelectedPath)}"
      : kind === "open_zip"
        ? "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.OpenFileDialog; $d.Filter='ZIP backup (*.zip)|*.zip'; if($d.ShowDialog() -eq 'OK'){[Console]::Out.Write($d.FileName)}"
        : kind === "open_file"
          ? "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.OpenFileDialog; $d.Filter='All files (*.*)|*.*'; if($d.ShowDialog() -eq 'OK'){[Console]::Out.Write($d.FileName)}"
          : "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.SaveFileDialog; $d.Filter='ZIP backup (*.zip)|*.zip'; if($d.ShowDialog() -eq 'OK'){[Console]::Out.Write($d.FileName)}";
    return { command: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-Command", script], shell: false };
  }
  const script = kind === "directory"
    ? "POSIX path of (choose folder)"
    : kind === "open_zip"
      ? "POSIX path of (choose file of type {\"com.pkware.zip-archive\"})"
      : kind === "open_file"
        ? "POSIX path of (choose file)"
        : "POSIX path of (choose file name default name \"codex-taskboard-backup.zip\")";
  return { command: "osascript", args: ["-e", script], shell: false };
}

export async function showFileDialog(
  platform: NodeJS.Platform,
  kind: FileDialogKind,
  runner: (command: DirectCommand) => Promise<CommandResult> = runDirect
): Promise<string | null> {
  const result = await runner(buildFileDialogCommand(platform, kind));
  if (platform === "darwin" && result.exitCode !== 0 && /user canceled|-128\b/i.test(result.stderr)) return null;
  if (result.exitCode !== 0) throw new Error(`FILE_DIALOG_FAILED: ${result.stderr.trim() || result.exitCode}`);
  const selected = result.stdout.trim();
  return selected || null;
}
