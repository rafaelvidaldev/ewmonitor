Option Explicit

Dim fso, shell, scriptsDir, repoDir, exitCode
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptsDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoDir = fso.GetParentFolderName(scriptsDir)

shell.CurrentDirectory = repoDir
exitCode = shell.Run("cmd.exe /c npm run job:collect >> .collector.log 2>&1", 0, True)
WScript.Quit exitCode
