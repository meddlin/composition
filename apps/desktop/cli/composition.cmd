@echo off
rem Launcher for the Composition command line tool that ships inside the Windows app
rem (resources\cli\bin\, the only folder of it that goes on the PATH). It runs the app's own
rem Node 26 on the bundled CLI, so nothing needs installing, and points search at the
rem Meilisearch the app ships. Keep this file plain ASCII with CRLF line endings.
setlocal DisableDelayedExpansion

rem In a subroutine, because %~dp0 is the current folder, not this one, when the command was
rem typed in quotes and found on the PATH.
call :locate

if not defined COMPOSITION_MEILI_BIN if exist "%_here%..\..\meilisearch\meilisearch.exe" set "COMPOSITION_MEILI_BIN=%_here%..\..\meilisearch\meilisearch.exe"

"%_here%..\composition-node.exe" "%_here%..\app\bin\composition.mjs" %*
exit /b %errorlevel%

:locate
set "_here=%~dp0"
exit /b 0
