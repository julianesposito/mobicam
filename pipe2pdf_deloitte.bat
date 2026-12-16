@echo off
setlocal DisableDelayedExpansion
rem Optional configuration before invocation:
rem   set "PIPE2PDF_TITLE=Network Configuration"
rem   set "PIPE2PDF_SUBTITLE=Infrastructure diagnostics"
rem   set "PIPE2PDF_LABEL=Internal use"
rem The PowerShell program below is embedded in this batch file.
set "PIPE2PDF_SELF=%~f0"
powershell.exe -NoLogo -NoProfile -Command "$s=[IO.File]::ReadAllText($env:PIPE2PDF_SELF); $p=$s -split '(?m)^#=== POWERSHELL ===\r?$',2; & ([scriptblock]::Create($p[1]))"
set "PIPE2PDF_RESULT=%ERRORLEVEL%"
endlocal & exit /b %PIPE2PDF_RESULT%

#=== POWERSHELL ===
$ErrorActionPreference = 'Stop'
$profilePath = $null
try {
    # Chrome location: system-wide or per-user installation.
    $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA)
    $chrome = $null
    foreach ($root in $roots) {
        if (-not $root) { continue }
        $candidate = Join-Path $root 'Google\Chrome\Application\chrome.exe'
        if (Test-Path -LiteralPath $candidate) { $chrome = $candidate; break }
    }
    if (-not $chrome) {
        $command = Get-Command chrome.exe -ErrorAction SilentlyContinue
        if ($command) { $chrome = $command.Source }
    }
    if (-not $chrome) { throw 'Google Chrome was not found.' }

    # Unique paths avoid conflicts with concurrent report generation.
    $base = Join-Path ([IO.Path]::GetTempPath()) ('pipe2pdf_' + [Guid]::NewGuid().ToString('N'))
    $htmlPath = $base + '.html'
    $pdfPath = $base + '.pdf'
    $profilePath = $base + '_chrome'
    $stderrPath = $base + '_chrome.log'
    $stdoutPath = $base + '_stdout.log'

    # Read the entire pipe, preserving indentation and blank lines.
    $inputText = [Console]::In.ReadToEnd()
    $title = $env:PIPE2PDF_TITLE
    if ([string]::IsNullOrWhiteSpace($title)) { $title = 'Command output report' }
    $subtitle = $env:PIPE2PDF_SUBTITLE
    if ([string]::IsNullOrWhiteSpace($subtitle)) { $subtitle = 'Technical output and system information' }
    $label = $env:PIPE2PDF_LABEL
    if ([string]::IsNullOrWhiteSpace($label)) { $label = 'Generated report' }
    $date = Get-Date -Format 'dd MMMM yyyy'
    $timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz'

    # The entire HTML template is outside CMD's quoting rules.
    $template = @'
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>__TITLE__</title>
<style>
:root { --green: #86BC25; --ink: #141414; --muted: #565C60; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; color: var(--ink); }
body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }

/* Chrome 131+ supports CSS print-margin boxes and page counters. */
@page {
    size: A4 portrait;
    margin: 22mm 17mm 19mm;
    @top-left {
        content: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22104%22%20height%3D%2227%22%20viewBox%3D%220%200%20104%2027%22%3E%3Ctext%20x%3D%220%22%20y%3D%2221%22%20font-family%3D%22Arial%2Csans-serif%22%20font-size%3D%2224%22%20font-weight%3D%22bold%22%20letter-spacing%3D%22-1.5%22%20fill%3D%22%23141414%22%3EDeloitte%3Ctspan%20fill%3D%22%2386BC25%22%3E.%3C%2Ftspan%3E%3C%2Ftext%3E%3C%2Fsvg%3E");
        vertical-align: middle;
        border-bottom: 0.6mm solid #86BC25;
    }
    @top-right {
        content: "TECHNICAL REPORT";
        font: bold 8pt Arial, sans-serif;
        letter-spacing: 1.2px;
        color: #565C60;
        text-align: right;
        vertical-align: middle;
        border-bottom: 0.6mm solid #86BC25;
    }
    @bottom-left {
        content: "User-generated command output";
        font: 8pt Arial, sans-serif;
        color: #565C60;
        border-top: 0.25mm solid #D7DADD;
        vertical-align: middle;
    }
    @bottom-right {
        content: "Page " counter(page) " of " counter(pages);
        font: bold 8pt Arial, sans-serif;
        color: #141414;
        border-top: 0.25mm solid #D7DADD;
        vertical-align: middle;
    }
}
@page :first {
    margin: 0;
    @top-left { content: none; border: 0; }
    @top-right { content: none; border: 0; }
    @bottom-left { content: none; border: 0; }
    @bottom-right { content: none; border: 0; }
}

.cover {
    position: relative; width: 210mm; height: 296.5mm;
    overflow: hidden; background: #111111; color: #fff;
    padding: 20mm; break-after: page;
}
.wordmark { font-weight: 900; font-size: 34pt; letter-spacing: -2.4px; line-height: 1; }
.wordmark span { color: #86BC25; }
.cover .ring { position: absolute; width: 151mm; height: 151mm;
    border: 0.5mm solid #86BC25; border-radius: 50%; left: 128mm; top: 54mm; opacity: .7; }
.cover .ring2 { position: absolute; width: 112mm; height: 112mm;
    border: 0.35mm solid #86BC25; border-radius: 50%; left: 147.5mm; top: 73.5mm; opacity: .4; }
.cover .dot { position: absolute; width: 19mm; height: 19mm;
    background: #86BC25; border-radius: 50%; left: 168mm; top: 80mm; }
.cover-main { position: relative; z-index: 1; margin-top: 64mm; width: 156mm; }
.eyebrow { font-size: 10pt; font-weight: 700; color: #86BC25; letter-spacing: 2px; text-transform: uppercase; }
.cover h1 { font-size: 38pt; font-weight: 400; line-height: 1.09; letter-spacing: -1.2px;
    margin: 8mm 0 6mm; overflow-wrap: anywhere; }
.cover .subtitle { font-size: 15pt; line-height: 1.45; color: #D0D4D5; margin: 0; overflow-wrap: anywhere; }
.cover-bottom { position: absolute; bottom: 20mm; left: 20mm; right: 20mm;
    border-top: .75mm solid #86BC25; padding-top: 6mm;
    display: flex; justify-content: space-between; gap: 5mm; align-items: flex-start; }
.cover-bottom strong { display: block; font-size: 11pt; font-weight: 600; overflow-wrap: anywhere; }
.cover-bottom small { display: block; font-size: 8pt; color: #BCBFC1; margin-bottom: 2mm; text-transform: uppercase; letter-spacing: 1px; }
.cover-bottom div:last-child { text-align: right; }

.report { padding-top: 5mm; }
.report-heading { border-left: 1.6mm solid #86BC25; padding-left: 4mm; margin-bottom: 5mm; break-after: avoid; }
.report-heading h2 { font-size: 23pt; font-weight: 500; margin: 0 0 2mm; line-height: 1.15; }
.report-heading p { font-size: 9pt; margin: 0; color: #565C60; }
pre {
    margin: 0; padding: 5mm 4mm; background: #F3F4F4; color: #141414;
    border-left: 0.7mm solid #86BC25;
    font: 9pt/1.48 Consolas, "Courier New", monospace;
    white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4;
    orphans: 2; widows: 2;
    box-decoration-break: clone; -webkit-box-decoration-break: clone;
}
@media screen {
    body { background: #eceeef; }
    .cover { margin: 16px auto; }
    .report { background: white; width: 210mm; margin: 16px auto; padding: 17mm; }
}
</style>
</head>
<body>
<section class="cover">
    <div class="wordmark" aria-label="Deloitte">Deloitte<span>.</span></div>
    <div class="ring" aria-hidden="true"></div>
    <div class="ring2" aria-hidden="true"></div>
    <div class="dot" aria-hidden="true"></div>
    <div class="cover-main">
        <div class="eyebrow">Technical report</div>
        <h1>__TITLE__</h1>
        <p class="subtitle">__SUBTITLE__</p>
    </div>
    <div class="cover-bottom">
        <div><small>Document</small><strong>__LABEL__</strong></div>
        <div><small>Generated</small><strong>__DATE__</strong></div>
    </div>
</section>
<main class="report">
    <header class="report-heading">
        <h2>Command output</h2>
        <p>Captured __TIMESTAMP__</p>
    </header>
    <pre>
__OUTPUT__</pre>
</main>
</body>
</html>
'@

    # Substitute only template placeholders. Piped text is never executed.
    $values = @{
        '__TITLE__' = [Net.WebUtility]::HtmlEncode($title)
        '__SUBTITLE__' = [Net.WebUtility]::HtmlEncode($subtitle)
        '__LABEL__' = [Net.WebUtility]::HtmlEncode($label)
        '__DATE__' = [Net.WebUtility]::HtmlEncode($date)
        '__TIMESTAMP__' = [Net.WebUtility]::HtmlEncode($timestamp)
        '__OUTPUT__' = [Net.WebUtility]::HtmlEncode($inputText)
    }
    $html = [regex]::Replace($template, '__[A-Z]+__', {
        param($match)
        if ($values.ContainsKey($match.Value)) { return [string]$values[$match.Value] }
        return $match.Value
    })
    [IO.File]::WriteAllText($htmlPath, $html, [Text.UTF8Encoding]::new($false))

    # Use a private browser profile; do not interrupt a running Chrome session.
    $htmlUri = ([Uri]::new($htmlPath)).AbsoluteUri
    $chromeArguments = @(
        '--headless',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--no-pdf-header-footer',
        ('--user-data-dir="' + $profilePath + '"'),
        ('--print-to-pdf="' + $pdfPath + '"'),
        ('"' + $htmlUri + '"')
    )
    $process = Start-Process -FilePath $chrome -ArgumentList $chromeArguments -Wait -PassThru -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath
    if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $pdfPath)) {
        throw "Chrome failed to create the PDF (exit code $($process.ExitCode)). See $stderrPath"
    }
    if ((Get-Item -LiteralPath $pdfPath).Length -lt 5) { throw 'Chrome generated an empty PDF.' }
    Remove-Item -LiteralPath $stderrPath, $stdoutPath -Force -ErrorAction SilentlyContinue
    Write-Host "PDF:  $pdfPath"
    Write-Host "HTML: $htmlPath"
    Start-Process -FilePath $pdfPath
    exit 0
}
catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
finally {
    if ($profilePath -and (Test-Path -LiteralPath $profilePath)) {
        Remove-Item -LiteralPath $profilePath -Recurse -Force -ErrorAction SilentlyContinue
    }
}
