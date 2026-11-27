# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
# Chisel: set up the local image AI directly on Windows (no WSL): ComfyUI + BiRefNet, optional FLUX.2 klein.
# Same flags as chisel_setup.sh. TRELLIS (3D) still needs WSL.
#   chisel_setup.cmd --windows --check [--json]
#   chisel_setup.cmd --windows --models-dir D:\ChiselModels --comfyui --flux2 [--yes]
#   --comfy-dir C:\path  ComfyUI folder (default %USERPROFILE%\ComfyUI)
# Nothing is downloaded before the plan with sizes is shown and confirmed (or --yes). Existing files stay.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$ComfyTag = 'v0.37.0'
$ComfyPy = '3.13'
$TorchComfy = '2.14.0'
$HF = 'https://huggingface.co'
# pinned revisions + SHA-256 (same as Chisel's viewer download, chisel_mcp/downloads.py)
$BirefnetUrl = "$HF/Comfy-Org/BiRefNet/resolve/884af709e9b795d89dafbf97f29c8d6a2386f5c6/background_removal/birefnet.safetensors"
$BirefnetSha = '9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154'
$Flux2Files = @(
    @('diffusion_models\flux-2-klein-4b-fp8.safetensors', "$HF/black-forest-labs/FLUX.2-klein-4b-fp8/resolve/5b4408e59397a4a37ccb46afe426d8ed86379441/flux-2-klein-4b-fp8.safetensors", '97ed34fe0567e436200f2faee3939b88f2b5d99f8af2a4dc16532c4245c0ccb6'),
    @('text_encoders\qwen_3_4b.safetensors', "$HF/Comfy-Org/Flux-2-Klein-4B/resolve/5b3abca5c0dc1ecd4eaf3340868d09063fc1c965/split_files/text_encoders/qwen_3_4b.safetensors", '6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a'),
    @('vae\flux2-vae.safetensors', "$HF/Comfy-Org/Flux-2-Klein-4B/resolve/5b3abca5c0dc1ecd4eaf3340868d09063fc1c965/split_files/vae/flux2-vae.safetensors", '868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3')
)
$ComfySubdirs = 'checkpoints', 'loras', 'embeddings', 'diffusion_models', 'text_encoders', 'vae', 'background_removal'

$ComfyDir = Join-Path $env:USERPROFILE 'ComfyUI'
$ModelsDir = ''
$DoComfy = $false; $DoFlux = $false; $Yes = $false; $Check = $false; $Json = $false; $Help = $false
for ($i = 0; $i -lt $args.Count; $i++) {
    switch ($args[$i]) {
        '--models-dir' { $i++; $ModelsDir = $args[$i] }
        '--comfy-dir' { $i++; $ComfyDir = $args[$i] }
        '--comfyui' { $DoComfy = $true }
        '--flux2' { $DoFlux = $true }
        '--all' { $DoComfy = $true; $DoFlux = $true }
        '--trellis' { Write-Host 'TRELLIS (3D) braucht WSL: erst  wsl --install , dann chisel_setup.cmd --trellis.'; exit 1 }
        '--yes' { $Yes = $true }
        '--check' { $Check = $true }
        '--json' { $Json = $true }
        '--windows' { }
        { $_ -in '--help', '-h' } { $Help = $true }
        default { Write-Host "Unbekannte Option: $($args[$i])"; exit 2 }
    }
}
if ($Help) {
    Write-Host @'
Chisel: lokale Bild-KI direkt unter Windows einrichten (ohne WSL).
  chisel_setup.cmd --windows                    Menue
  chisel_setup.cmd --windows --check [--json]   nur pruefen
  chisel_setup.cmd --windows --models-dir D:\ChiselModels --comfyui --flux2 [--yes]
Teile:
  --comfyui  ComfyUI v0.37.0 in %USERPROFILE%\ComfyUI (eigene .venv, Python 3.13, PyTorch 2.14) + BiRefNet
  --flux2    FLUX.2 [klein] 4B (Apache 2.0), das fuer 3D-Vorlagen beste Bildmodell (12,5 GB)
TRELLIS (3D aus Bildern) laeuft nur in WSL.
Danach im Chisel-Viewer: Bild -> 'ComfyUI anbinden'.
'@
    exit 0
}

function Say($t) { if (-not $Json) { Write-Host $t } }
function Die($t) {
    if ($Json) { [ordered]@{ ok = $false; error = $t } | ConvertTo-Json -Compress | Write-Output } else { Write-Host "Fehler: $t" }
    exit 1
}
function Test-FileOk($p) { (Test-Path -LiteralPath $p -PathType Leaf) -and ((Get-Item -LiteralPath $p).Length -gt 1MB) }
function Get-Gpu {
    $smi = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
    if (-not $smi) { return $null }
    $line = & $smi.Source --query-gpu=name,driver_version,memory.total,compute_cap --format=csv,noheader,nounits 2>$null |
        Select-Object -First 1
    if (-not $line) { return $null }
    $p = $line -split ',\s*'
    [ordered]@{ name = $p[0]; driver = $p[1]; vram_mb = [int]$p[2]; compute_cap = $p[3] }
}
function Test-Comfy { (Test-Path (Join-Path $ComfyDir 'main.py')) -and (Test-Path (Join-Path $ComfyDir '.venv\Scripts\python.exe')) }

# models folder: an existing ComfyUI keeps its own (its extra_model_paths.yaml or ComfyUI\models)
$ComfyModels = ''
function Set-Dirs {
    $script:ModelsDir = $script:ModelsDir.TrimEnd('\', '/')
    $yaml = Join-Path $ComfyDir 'extra_model_paths.yaml'
    if (Test-Comfy) {
        $m = if (Test-Path $yaml) { Select-String -LiteralPath $yaml -Pattern '^\s*base_path:\s*"?([^"]+?)"?\s*$' | Select-Object -First 1 } else { $null }
        if ($m) {
            $b = $m.Matches[0].Groups[1].Value.TrimEnd('\', '/')
            $script:ComfyModels = if (Test-Path (Join-Path $b 'models')) { Join-Path $b 'models' } else { $b }
        } else { $script:ComfyModels = Join-Path $ComfyDir 'models' }
    } elseif ($script:ModelsDir) { $script:ComfyModels = Join-Path $script:ModelsDir 'ComfyUI\models' }
}

function Write-Report {
    Set-Dirs
    $gpu = Get-Gpu
    $c = Test-Comfy
    $b = $false; $f = $false
    if ($ComfyModels) {
        $b = Test-FileOk (Join-Path $ComfyModels 'background_removal\birefnet.safetensors')
        $f = @($Flux2Files | Where-Object { -not (Test-FileOk (Join-Path $ComfyModels $_[0])) }).Count -eq 0
    }
    $wsl = $false
    try { & wsl.exe --version *> $null; if ($LASTEXITCODE -eq 0) { & wsl.exe -e true *> $null; $wsl = ($LASTEXITCODE -eq 0) } } catch { }
    if ($Json) {
        [ordered]@{ ok = $true; runtime = 'windows'; gpu = $gpu; comfyui = $c; comfy_dir = $ComfyDir; comfy_models = $ComfyModels
            birefnet = $b; flux2 = $f; wsl = $wsl; trellis = 'needs_wsl'; models_dir = $ModelsDir } |
            ConvertTo-Json -Compress -Depth 3 | Write-Output
    } else {
        $g = if ($gpu) { "$($gpu.name), Treiber $($gpu.driver), $($gpu.vram_mb) MB" } else { 'keine NVIDIA-Karte gefunden' }
        Say "Grafikkarte:   $g"
        Say "ComfyUI:       $c ($ComfyDir, Windows)"
        Say "Modellordner:  $(if ($ComfyModels) { $ComfyModels } else { '(keiner angegeben)' })"
        Say "BiRefNet:      $b"
        Say "FLUX.2 klein:  $f"
        Say "WSL:           $wsl (TRELLIS braucht WSL)"
    }
}

if ($Check) { Write-Report; exit 0 }

if (-not ($DoComfy -or $DoFlux)) {
    Write-Host 'Was soll eingerichtet werden?'
    Write-Host '  1) ComfyUI + BiRefNet (Bild-Reiter)      ~4 GB'
    Write-Host '  2) ComfyUI + FLUX.2 klein                ~16,5 GB'
    Write-Host '  3) Nur pruefen'
    switch (Read-Host 'Auswahl [1-3]') {
        '1' { $DoComfy = $true }
        '2' { $DoComfy = $true; $DoFlux = $true }
        default { Write-Report; exit 0 }
    }
    if (-not $ModelsDir -and -not (Test-Comfy)) {
        $ModelsDir = Read-Host 'Ordner fuer die Modelldateien (z.B. D:\ChiselModels)'
    }
}
if ($DoFlux -and -not (Test-Comfy)) { $DoComfy = $true }
if (-not (Test-Comfy) -and -not $ModelsDir) { Die 'Bitte --models-dir angeben (Ordner fuer die Modelldateien).' }
Set-Dirs

# ---------------------------------------------------------------- requirements
$gpu = Get-Gpu
if (-not $gpu) { Die 'Keine NVIDIA-Grafikkarte gefunden (nvidia-smi fehlt). ComfyUI braucht hier eine NVIDIA-Karte.' }
$drv = [int](($gpu.driver -split '\.')[0])
$TorchIndex = if ($drv -ge 580) { 'cu130' } elseif ($drv -ge 570) { 'cu128' } elseif ($drv -ge 560) { 'cu126' } else { $null }
if (-not $TorchIndex) { Die "Grafiktreiber $($gpu.driver) ist zu alt. Bitte mindestens 560 installieren." }
if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) { Die 'curl.exe fehlt (ab Windows 10 1803 eingebaut).' }

# ---------------------------------------------------------------- plan
$plan = @(); $total = 0.0
function Add-Plan($gb, $text) { $script:plan += $text; $script:total += $gb }
if ($DoComfy -and -not (Test-Comfy)) { Add-Plan 3.6 "ComfyUI $ComfyTag nach $ComfyDir, Python $ComfyPy, PyTorch $TorchComfy ($TorchIndex) + Pakete (~3,6 GB)" }
if ($DoComfy -and -not (Test-FileOk (Join-Path $ComfyModels 'background_removal\birefnet.safetensors'))) { Add-Plan 0.45 'BiRefNet (Freistellen, MIT) 0,45 GB' }
if ($DoFlux) {
    foreach ($e in $Flux2Files) { if (-not (Test-FileOk (Join-Path $ComfyModels $e[0]))) { Add-Plan 4.2 "FLUX.2 klein: $($e[0])" } }
}
Say ''
Say "Plan (Modelle nach $ComfyModels):"
if ($plan.Count -eq 0) { Say '  Alles schon da.'; Write-Report; exit 0 }
foreach ($p in $plan) { Say "  - $p" }
Say ("  Zusammen etwa {0:N1} GB Download." -f $total)
if (-not $Yes) {
    $a = Read-Host 'Fortfahren? [j/N]'
    if ($a -notmatch '^[jJyY]') { Say 'Abgebrochen.'; exit 1 }
}

function Get-File($url, $dest, $sha) {
    if (Test-FileOk $dest) { Say "  vorhanden: $dest"; return }
    New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
    Say "  lade $(Split-Path $dest -Leaf) ..."
    & curl.exe -fL --retry 3 -C - -o "$dest.part" $url
    if ($LASTEXITCODE -ne 0) { Die "Download fehlgeschlagen: $url" }
    if ($sha) {
        Say '  pruefe Pruefsumme ...'
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath "$dest.part").Hash.ToLower() -ne $sha) {
            Remove-Item -LiteralPath "$dest.part" -Force
            Die "Pruefsumme von $(Split-Path $dest -Leaf) stimmt nicht (Datei verworfen). Bitte noch einmal starten."
        }
    }
    Move-Item -LiteralPath "$dest.part" -Destination $dest -Force
}

function Get-Uv {
    $uv = Get-Command uv.exe -ErrorAction SilentlyContinue
    if ($uv) { return $uv.Source }
    $local = Join-Path $env:USERPROFILE '.local\bin\uv.exe'
    if (Test-Path $local) { return $local }
    Say '  installiere uv (Astral, Python-Paketmanager) ...'
    $env:UV_NO_MODIFY_PATH = '1'
    $installer = Join-Path $env:TEMP 'uv-install.ps1'
    & curl.exe -fsSL -o $installer https://astral.sh/uv/install.ps1
    if ($LASTEXITCODE -ne 0) { Die 'uv-Installer nicht ladbar.' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installer | Out-Null
    if (-not (Test-Path $local)) { Die 'uv wurde nicht installiert.' }
    return $local
}

# ---------------------------------------------------------------- ComfyUI
if ($DoComfy) {
    Say ''; Say '== ComfyUI (Windows)'
    if (-not (Test-Comfy)) {
        if ((Test-Path $ComfyDir) -and -not (Test-Path (Join-Path $ComfyDir 'main.py'))) {
            if (@(Get-ChildItem -LiteralPath $ComfyDir -Force).Count) { Die "$ComfyDir existiert, ist aber kein ComfyUI." }
        }
        $uv = Get-Uv
        if (-not (Test-Path (Join-Path $ComfyDir 'main.py'))) {
            $zip = Join-Path $env:TEMP "ComfyUI-$ComfyTag.zip"
            & curl.exe -fL --retry 3 -o $zip "https://github.com/comfyanonymous/ComfyUI/archive/refs/tags/$ComfyTag.zip"
            if ($LASTEXITCODE -ne 0) { Die 'ComfyUI-Download fehlgeschlagen.' }
            $tmp = Join-Path $env:TEMP "ComfyUI-$ComfyTag-x"
            if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
            Expand-Archive -LiteralPath $zip -DestinationPath $tmp
            $inner = Get-ChildItem -LiteralPath $tmp -Directory | Select-Object -First 1
            New-Item -ItemType Directory -Force -Path $ComfyDir | Out-Null
            Get-ChildItem -LiteralPath $inner.FullName -Force | Move-Item -Destination $ComfyDir
            Remove-Item -Recurse -Force $tmp, $zip
        }
        & $uv python install $ComfyPy; if ($LASTEXITCODE) { Die 'uv python install fehlgeschlagen.' }
        & $uv venv --python $ComfyPy (Join-Path $ComfyDir '.venv'); if ($LASTEXITCODE) { Die 'uv venv fehlgeschlagen.' }
        $py = Join-Path $ComfyDir '.venv\Scripts\python.exe'
        & $uv pip install --python $py "torch==$TorchComfy" torchvision torchaudio --index-url "https://download.pytorch.org/whl/$TorchIndex"
        if ($LASTEXITCODE) { Die 'PyTorch-Installation fehlgeschlagen.' }
        & $uv pip install --python $py -r (Join-Path $ComfyDir 'requirements.txt')
        if ($LASTEXITCODE) { Die 'ComfyUI-Pakete fehlgeschlagen.' }
        foreach ($d in $ComfySubdirs) { New-Item -ItemType Directory -Force -Path (Join-Path $ComfyModels $d) | Out-Null }
        $yaml = Join-Path $ComfyDir 'extra_model_paths.yaml'
        $inside = $ComfyModels.ToLower().StartsWith($ComfyDir.ToLower())
        if (-not (Test-Path $yaml) -and -not $inside) {
            $base = (Split-Path $ComfyModels) -replace '\\', '/'
            @('# written by chisel_setup: model files on another drive', 'chisel:', "  base_path: `"$base`"",
              '  is_default: true') + ($ComfySubdirs | ForEach-Object { "  ${_}: models/$_" }) |
                Set-Content -LiteralPath $yaml -Encoding ascii
        }
    } else { Say "  vorhanden: $ComfyDir (bleibt unveraendert)" }
    Get-File $BirefnetUrl (Join-Path $ComfyModels 'background_removal\birefnet.safetensors') $BirefnetSha
    $py = Join-Path $ComfyDir '.venv\Scripts\python.exe'
    & $py -c "import torch; assert torch.cuda.is_available(); print('CUDA ok:', torch.cuda.get_device_name(0))"
    if ($LASTEXITCODE) { Die 'PyTorch sieht die Grafikkarte nicht.' }
}
if ($DoFlux) {
    Say ''; Say '== FLUX.2 klein'
    foreach ($e in $Flux2Files) { Get-File $e[1] (Join-Path $ComfyModels $e[0]) $e[2] }
}

Say ''
Write-Report
Say ''
Say "Fertig. Im Chisel-Viewer: Bild -> 'ComfyUI anbinden' (Chisel findet $ComfyDir)."
