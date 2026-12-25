# Збирає застосунок з поточного коду і запускає його замість відкритого зараз.
# Усе, що може не зібратися, збирається до закриття вікна: помилка в коді лишає вам робочий застосунок.
$ErrorActionPreference = 'Stop'
$Host.UI.RawUI.WindowTitle = 'MediaTagger: збірка'

$api = Join-Path $PSScriptRoot 'MediaTagger.API'
$client = Join-Path $PSScriptRoot 'mediaTagger.client'
$shell = Join-Path $PSScriptRoot 'MediaTagger.Electron'
$published = Join-Path $api 'bin\publish'
$electron = Join-Path $shell 'node_modules\electron\dist\electron.exe'

function Invoke-Step([string]$Title, [scriptblock]$Command) {
    Write-Host "`n$Title" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "Не вдалося: $Title" }
}

# Залежності змінюються рідко, а перевірка їх щоразу забирає час.
function Update-Packages([string]$Folder) {
    $installed = Join-Path $Folder 'node_modules\.package-lock.json'
    $wanted = Join-Path $Folder 'package-lock.json'
    if ((Test-Path $installed) -and (Get-Item $installed).LastWriteTime -ge (Get-Item $wanted).LastWriteTime) { return }
    Invoke-Step "Залежності: $(Split-Path $Folder -Leaf)" { npm install --prefix $Folder }
    (Get-Item $installed).LastWriteTime = Get-Date
}

# Лише програми з цієї папки: інші копії застосунку не чіпаються.
function Get-Running([string]$Path) {
    @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($Path)) -ErrorAction SilentlyContinue | Where-Object Path -eq $Path)
}

function Close-App {
    $running = Get-Running $electron
    if ($running) {
        Write-Host "`nЗакриваю відкритий MediaTagger" -ForegroundColor Cyan
        $running | Where-Object MainWindowHandle -ne 0 | ForEach-Object { [void]$_.CloseMainWindow() }
        $deadline = (Get-Date).AddSeconds(15)
        while ((Get-Running $electron) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }
        if (Get-Running $electron) { throw 'MediaTagger не закрився. Закрийте його самі й запустіть збірку ще раз.' }
    }
    # Без вікна сервер нікому не потрібен, а його файли зайняті, доки він працює.
    Get-Running (Join-Path $published 'MediaTagger.API.exe') | ForEach-Object { Stop-Process -InputObject $_ -Force; $_.WaitForExit() }
}

try {
    Update-Packages $client
    Invoke-Step 'Збираю API' { dotnet build $api -c Release --nologo -tl:off -clp:ErrorsOnly }
    Invoke-Step 'Збираю вікно' { npm run build --prefix $client }
    Close-App
    Update-Packages $shell
    Invoke-Step 'Оновлюю застосунок' { dotnet publish $api -c Release --no-build -o $published --nologo -tl:off -clp:ErrorsOnly }
    Write-Host "`nГотово, запускаю" -ForegroundColor Green
    Start-Process $electron -ArgumentList '.' -WorkingDirectory $shell
} catch {
    Write-Host "`n$($_.Exception.Message)" -ForegroundColor Red
    [void](Read-Host 'Enter — закрити це вікно')
    exit 1
}
