' Inicializador silencioso (zero janela de CMD/PowerShell) para o Atlas Studio / Beta Piloto Isolado.
Option Explicit

Dim shell, fso, scriptDir, psScript, argStr, i, a, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
psScript = fso.BuildPath(scriptDir, "launch-beta-pilot.ps1")

argStr = ""
For i = 0 To WScript.Arguments.Count - 1
  a = WScript.Arguments(i)
  If InStr(a, " ") > 0 Then
    argStr = argStr & " """ & Replace(a, """", "\""") & """"
  Else
    argStr = argStr & " " & a
  End If
Next

cmd = "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & psScript & """" & argStr
' WindowStyle = 0 (SW_HIDE), WaitOnReturn = False -> nenhuma janela de terminal aparece ou rouba o foco.
shell.Run cmd, 0, False
