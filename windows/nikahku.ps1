# nikahKu - skrip bantu Docker di Windows (PowerShell 5.1+ / PowerShell 7)
# Pemakaian:
#   windows\nikahku.ps1                 -> menu interaktif
#   windows\nikahku.ps1 -Action start   -> build & jalankan (--build)
#   windows\nikahku.ps1 -Action stop    -> hentikan container
#   windows\nikahku.ps1 -Action status  -> status layanan
#   windows\nikahku.ps1 -Action logs    -> ikuti log (Ctrl+C untuk keluar)
#
# File ini sengaja memakai karakter ASCII biasa agar aman dibaca
# PowerShell 5.1 di Windows.

param(
    [ValidateSet('menu', 'start', 'stop', 'status', 'logs')]
    [string]$Action = 'menu',
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $Root
$ComposeFile = Join-Path $Root 'docker-compose.prod.yml'

$FrontendPort = if ($env:NIKAHKU_FRONTEND_PORT) { $env:NIKAHKU_FRONTEND_PORT } else { '5173' }
$BackendPort = if ($env:NIKAHKU_BACKEND_PORT) { $env:NIKAHKU_BACKEND_PORT } else { '5000' }
$FrontendUrl = "http://localhost:$FrontendPort"
$BackendHealthUrl = "http://127.0.0.1:$BackendPort/api/health"

$script:Interactive = ($Action -eq 'start') -and (-not $NoBrowser)
$script:IsWindowsOS = ([System.Environment]::OSVersion.Platform -eq 'Win32NT')

function Write-Step([string]$Message) { Write-Host "[nikahKu] $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message) { Write-Host "[OK] $Message" -ForegroundColor Green }
function Write-Note([string]$Message) { Write-Host "[INFO] $Message" -ForegroundColor Yellow }
function Write-Fail([string]$Message) { Write-Host "[GAGAL] $Message" -ForegroundColor Red }

function Test-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Write-Fail "Docker belum terpasang. Install Docker Desktop dulu: https://www.docker.com/products/docker-desktop/"
        return $false
    }

    $null = & docker info 2>$null
    if ($LASTEXITCODE -eq 0) { return $true }

    Write-Note "Docker Desktop belum berjalan / belum siap."
    if ($script:IsWindowsOS) {
        $candidates = @()
        $pf = [Environment]::GetEnvironmentVariable('ProgramFiles')
        $pf86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
        if ($pf) { $candidates += (Join-Path $pf 'Docker\Docker\Docker Desktop.exe') }
        if ($pf86) { $candidates += (Join-Path $pf86 'Docker\Docker\Docker Desktop.exe') }
        foreach ($exe in $candidates) {
            if (Test-Path -LiteralPath $exe) {
                Write-Step "Mencoba membuka Docker Desktop..."
                try { Start-Process -FilePath $exe | Out-Null } catch { }
                break
            }
        }
    }

    Write-Step "Menunggu Docker Desktop siap (bisa 1-2 menit)..."
    $deadline = (Get-Date).AddSeconds(150)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 3
        $null = & docker info 2>$null
        if ($LASTEXITCODE -eq 0) {
            Write-Ok "Docker siap."
            return $true
        }
    }

    Write-Fail "Docker belum siap. Buka Docker Desktop, tunggu sampai status 'Engine running', lalu coba lagi."
    return $false
}

function Get-EnvValue([string]$Text, [string]$Key) {
    $pattern = "(?m)^\s*" + [regex]::Escape($Key) + "\s*=\s*(.*?)\s*$"
    $m = [regex]::Match($Text, $pattern)
    if (-not $m.Success) { return $null }
    $v = $m.Groups[1].Value.Trim()
    if ($v.Length -ge 2) {
        $first = $v.Substring(0, 1)
        $last = $v.Substring($v.Length - 1, 1)
        if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
            $v = $v.Substring(1, $v.Length - 2).Trim()
        }
    }
    return $v
}

function Read-EnvText([string]$Path) {
    $text = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    return $text.TrimStart([char]0xFEFF)
}

function Get-EnvProblems {
    $problems = New-Object System.Collections.Generic.List[string]
    $backendEnv = Join-Path (Join-Path $Root 'backend') '.env'
    $frontendEnv = Join-Path (Join-Path $Root 'frontend') '.env'

    if (-not (Test-Path -LiteralPath $backendEnv)) {
        $problems.Add('backend/.env tidak ditemukan')
    } else {
        $t = Read-EnvText $backendEnv
        $url = Get-EnvValue $t 'SUPABASE_URL'
        $key = Get-EnvValue $t 'SUPABASE_SERVICE_ROLE_KEY'
        if ([string]::IsNullOrWhiteSpace($url)) {
            $problems.Add('backend/.env: SUPABASE_URL masih kosong')
        } elseif ($url -notmatch '^https?://') {
            $problems.Add('backend/.env: SUPABASE_URL harus diawali http:// atau https://')
        }
        if ([string]::IsNullOrWhiteSpace($key)) {
            $problems.Add('backend/.env: SUPABASE_SERVICE_ROLE_KEY masih kosong')
        } elseif ($key -imatch '^(isi|ganti|contoh|xxx|your|placeholder)') {
            $problems.Add('backend/.env: SUPABASE_SERVICE_ROLE_KEY masih berisi contoh')
        }
    }

    if (-not (Test-Path -LiteralPath $frontendEnv)) {
        $problems.Add('frontend/.env tidak ditemukan')
    } else {
        $t = Read-EnvText $frontendEnv
        $url = Get-EnvValue $t 'VITE_SUPABASE_URL'
        $anon = Get-EnvValue $t 'VITE_SUPABASE_ANON_KEY'
        if ([string]::IsNullOrWhiteSpace($url)) {
            $problems.Add('frontend/.env: VITE_SUPABASE_URL masih kosong')
        } elseif ($url -notmatch '^https?://') {
            $problems.Add('frontend/.env: VITE_SUPABASE_URL harus diawali http:// atau https://')
        } elseif ($url -imatch 'PROJEK\.supabase\.co') {
            $problems.Add('frontend/.env: VITE_SUPABASE_URL masih berisi contoh (PROJEK.supabase.co)')
        }
        if ([string]::IsNullOrWhiteSpace($anon)) {
            $problems.Add('frontend/.env: VITE_SUPABASE_ANON_KEY masih kosong')
        } elseif ($anon -imatch '^(isi|ganti|contoh|xxx|your|placeholder)') {
            $problems.Add('frontend/.env: VITE_SUPABASE_ANON_KEY masih berisi contoh')
        }
    }

    return $problems
}

function Initialize-EnvFiles {
    $pairs = @(
        @{
            Dir = (Join-Path $Root 'backend');
            Env = (Join-Path (Join-Path $Root 'backend') '.env');
            Example = (Join-Path (Join-Path $Root 'backend') '.env.example')
        },
        @{
            Dir = (Join-Path $Root 'frontend');
            Env = (Join-Path (Join-Path $Root 'frontend') '.env');
            Example = (Join-Path (Join-Path $Root 'frontend') '.env.example')
        }
    )

    foreach ($p in $pairs) {
        if (-not (Test-Path -LiteralPath $p.Env)) {
            if (Test-Path -LiteralPath $p.Example) {
                Copy-Item -LiteralPath $p.Example -Destination $p.Env
                Write-Note ("{0}/.env belum ada -> dibuat dari .env.example" -f (Split-Path -Leaf $p.Dir))
            } else {
                Write-Fail ("{0}/.env dan .env.example tidak ditemukan." -f (Split-Path -Leaf $p.Dir))
                return $false
            }
        }
    }

    $problems = Get-EnvProblems
    if ($problems.Count -eq 0) { return $true }

    Write-Fail "Konfigurasi .env belum lengkap:"
    foreach ($item in $problems) { Write-Host "  - $item" -ForegroundColor Red }

    if ($script:Interactive) {
        if ($script:IsWindowsOS -and (Get-Command notepad.exe -ErrorAction SilentlyContinue)) {
            $envBackend = Join-Path (Join-Path $Root 'backend') '.env'
            $envFrontend = Join-Path (Join-Path $Root 'frontend') '.env'
            Start-Process -FilePath 'notepad.exe' -ArgumentList @(
                ('"' + $envBackend + '"'),
                ('"' + $envFrontend + '"')
            ) | Out-Null
        }
        Write-Note "Isi kunci Supabase di backend/.env dan frontend/.env, simpan (Ctrl+S), lalu kembali ke jendela ini."
        Read-Host "Tekan Enter setelah selesai mengisi .env" | Out-Null
        $problems = Get-EnvProblems
        if ($problems.Count -eq 0) { return $true }
        Write-Fail "Konfigurasi .env masih belum lengkap:"
        foreach ($item in $problems) { Write-Host "  - $item" -ForegroundColor Red }
    }

    Write-Note "Lihat contoh format di backend/.env.example dan frontend/.env.example, lalu jalankan lagi."
    return $false
}

function Test-Url([string]$Url) {
    try {
        $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 4
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Wait-Ready([int]$TimeoutSeconds = 180) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if ((Test-Url $BackendHealthUrl) -and (Test-Url $FrontendUrl)) { return $true }
        Start-Sleep -Seconds 2
    }
    return $false
}

function Open-Browser([string]$Url) {
    try {
        if ($script:IsWindowsOS) {
            Start-Process -FilePath $Url | Out-Null
        } elseif (Get-Command xdg-open -ErrorAction SilentlyContinue) {
            & xdg-open $Url *> $null
        }
    } catch { }
}

function Start-App {
    Write-Step "Memeriksa Docker..."
    if (-not (Test-Docker)) { return 1 }

    Write-Step "Memeriksa file .env..."
    if (-not (Initialize-EnvFiles)) { return 1 }

    Write-Step "Membangun & menjalankan container..."
    Write-Note "Build pertama bisa 10-30 menit dan butuh internet (mengunduh dependensi + model wajah sekitar 243 MB). Build berikutnya cepat."
    & docker compose -f $ComposeFile up -d --build
    if ($LASTEXITCODE -ne 0) {
        Write-Fail "docker compose gagal. Periksa pesan di atas (koneksi internet / ruang disk / Docker Desktop)."
        return 1
    }

    Write-Step "Menunggu layanan siap..."
    if (-not (Wait-Ready -TimeoutSeconds 180)) {
        Write-Fail "Layanan belum sehat setelah 180 detik. Status & log terakhir:"
        & docker compose -f $ComposeFile ps
        & docker compose -f $ComposeFile logs --tail 40
        return 1
    }

    Write-Ok "Aplikasi siap dibuka: $FrontendUrl"
    Write-Host "  Hentikan dengan HENTIKAN-NIKAHKU.bat (atau: docker compose -f docker-compose.prod.yml down)"
    if (-not $NoBrowser) { Open-Browser $FrontendUrl }
    return 0
}

function Stop-App {
    if (-not (Test-Docker)) { return 1 }
    Write-Step "Menghentikan container..."
    & docker compose -f $ComposeFile down
    if ($LASTEXITCODE -ne 0) {
        Write-Fail "Gagal menghentikan container."
        return 1
    }
    Write-Ok "Aplikasi dihentikan. Image & data Supabase tetap aman."
    return 0
}

function Show-Status {
    if (-not (Test-Docker)) { return 1 }
    & docker compose -f $ComposeFile ps
    Write-Host ""
    Write-Host "Alamat aplikasi  : $FrontendUrl"
    Write-Host "Kesehatan backend: $BackendHealthUrl"
    if ((Test-Url $BackendHealthUrl) -and (Test-Url $FrontendUrl)) {
        Write-Ok "Aplikasi merespons."
    } else {
        Write-Note "Aplikasi belum merespons (belum dijalankan atau masih starting)."
    }
    return 0
}

function Show-Logs {
    if (-not (Test-Docker)) { return 1 }
    Write-Note "Menampilkan log (tekan Ctrl+C untuk berhenti)..."
    & docker compose -f $ComposeFile logs --tail 100 -f
    return 0
}

function Show-Menu {
    while ($true) {
        Write-Host ""
        Write-Host "=============================================="
        Write-Host " nikahKu - Docker untuk Windows"
        Write-Host "=============================================="
        Write-Host " 1. Jalankan aplikasi   ($FrontendUrl)"
        Write-Host " 2. Hentikan aplikasi"
        Write-Host " 3. Status layanan"
        Write-Host " 4. Lihat log (Ctrl+C untuk keluar)"
        Write-Host " 5. Keluar"
        Write-Host ""
        $choice = Read-Host "Pilih menu [1-5]"
        switch ($choice) {
            '1' { [void](Start-App) }
            '2' { [void](Stop-App) }
            '3' { [void](Show-Status) }
            '4' { [void](Show-Logs) }
            '5' { return }
            default { Write-Note "Pilihan tidak dikenal. Masukkan angka 1-5." }
        }
    }
}

switch ($Action) {
    'menu' { Show-Menu }
    'start' { $code = Start-App; exit $code }
    'stop' { $code = Stop-App; exit $code }
    'status' { $code = Show-Status; exit $code }
    'logs' { $code = Show-Logs; exit $code }
}
