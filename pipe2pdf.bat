@echo off
setlocal
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" (
    echo Google Chrome not found. >&2
    exit /b 1
)
set "BASENAME=%TEMP%\pipe2pdf_%RANDOM%_%RANDOM%"
set "HTMLFILE=%BASENAME%.html"
set "PDFFILE=%BASENAME%.pdf"
powershell.exe -NoProfile -Command ^
    "$text = [Console]::In.ReadToEnd();" ^
    "$text = [System.Net.WebUtility]::HtmlEncode($text);" ^
    "$html = '<!DOCTYPE html>' +" ^
    "'<html lang=''en''><head>' +" ^
    "'<meta charset=''UTF-8''>' +" ^
    "'<title>Command Output</title>' +" ^
    "'<style>' +" ^
    "'@page { size: A4; margin: 15mm; }' +" ^
    "'body { margin: 0; color: black; background: white; }' +" ^
    "'pre { font-family: Consolas, monospace; font-size: 10pt; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }' +" ^
    "'</style></head><body><pre>' +" ^
    "([string][char]10) + $text + '</pre></body></html>';" ^
    "[System.IO.File]::WriteAllText($env:HTMLFILE, $html, [System.Text.Encoding]::UTF8);"
if errorlevel 1 exit /b 1
"%CHROME%" --headless --disable-gpu ^
    --no-pdf-header-footer ^
    --user-data-dir="%BASENAME%_chrome" ^
    --print-to-pdf="%PDFFILE%" ^
    "%HTMLFILE%" >nul 2>&1
if not exist "%PDFFILE%" (
    echo PDF generation failed. >&2
    exit /b 1
)
rd /s /q "%BASENAME%_chrome" 2>nul
start "" "%PDFFILE%"
endlocal
