#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
# Chisel: set up the local AI models in WSL (Ubuntu), exactly as tested with Chisel.
#
#   bash chisel_setup.sh                       interactive menu
#   bash chisel_setup.sh --check [--json]      only report what is installed
#   bash chisel_setup.sh --models-dir /mnt/d/ChiselModels --comfyui --flux2 --trellis [--yes]
#
# Parts:
#   --comfyui   ComfyUI v0.37.0 in ~/ComfyUI (own .venv, Python 3.13) for the 'Bild' tab, plus BiRefNet
#               (cut-out for TRELLIS). Model folders live on the Windows drive (models-dir/ComfyUI/models).
#   --flux2     FLUX.2 [klein] 4B (Apache 2.0): the image model Chisel tested best for 3D input (12.5 GB).
#   --trellis   Microsoft TRELLIS-image-large (MIT) in ~/chisel-models: code, venv-trellis (Python 3.10,
#               PyTorch 2.4 + CUDA 11.8) and weights + DINOv2 in models-dir. Only the mesh path is installed;
#               nvdiffrast, the Gaussian rasterizer (both non-commercial) and kaolin are left out.
#
# Nothing is downloaded before the plan with sizes is shown and confirmed (or --yes is given).
# Existing installs and files are kept: the script only adds what is missing. Nothing needs sudo.
# Afterwards, in the Chisel viewer: Generatoren -> scan the models folder -> 'Anbinden' (TRELLIS),
# and Bild -> 'ComfyUI anbinden'.

set -euo pipefail

COMFY_TAG="v0.37.0"
COMFY_DIR="$HOME/ComfyUI"
COMFY_PY="3.13"
TORCH_COMFY="2.14.0"
TRELLIS_COMMIT="193e0502b5cb3eb5997ec457d5340e95d09b158e"
FLEXICUBES_COMMIT="815e075a2a400d06c48d94c347674344ed6ae5c5"
UTILS3D_COMMIT="9a4eb15e4021b67b12c460c7057d642626897ec8"
MODELS_HOME="$HOME/chisel-models"
TRELLIS_DIR="$MODELS_HOME/TRELLIS"
TRELLIS_VENV="$MODELS_HOME/venv-trellis"
HF="https://huggingface.co"
# pinned revisions + SHA-256 (same as Chisel's viewer download, chisel_mcp/downloads.py)
BIREFNET_URL="$HF/Comfy-Org/BiRefNet/resolve/884af709e9b795d89dafbf97f29c8d6a2386f5c6/background_removal/birefnet.safetensors"
BIREFNET_SHA="9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154"
FLUX2_FILES=(
  "diffusion_models/flux-2-klein-4b-fp8.safetensors|$HF/black-forest-labs/FLUX.2-klein-4b-fp8/resolve/5b4408e59397a4a37ccb46afe426d8ed86379441/flux-2-klein-4b-fp8.safetensors|97ed34fe0567e436200f2faee3939b88f2b5d99f8af2a4dc16532c4245c0ccb6"
  "text_encoders/qwen_3_4b.safetensors|$HF/Comfy-Org/Flux-2-Klein-4B/resolve/5b3abca5c0dc1ecd4eaf3340868d09063fc1c965/split_files/text_encoders/qwen_3_4b.safetensors|6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a"
  "vae/flux2-vae.safetensors|$HF/Comfy-Org/Flux-2-Klein-4B/resolve/5b3abca5c0dc1ecd4eaf3340868d09063fc1c965/split_files/vae/flux2-vae.safetensors|868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3"
)
COMFY_SUBDIRS=(checkpoints loras embeddings diffusion_models text_encoders vae background_removal)

MODELS_DIR=""
COMFY_MODELS=""
TRELLIS_WEIGHTS=""
DO_COMFY=0; DO_FLUX=0; DO_TRELLIS=0; YES=0; CHECK=0; JSON=0

say()  { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
die()  { printf '\nFEHLER: %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --models-dir) MODELS_DIR="$2"; shift 2 ;;
    --comfy-models) COMFY_MODELS="$2"; shift 2 ;;
    --trellis-weights) TRELLIS_WEIGHTS="$2"; shift 2 ;;
    --comfyui) DO_COMFY=1; shift ;;
    --flux2) DO_FLUX=1; shift ;;
    --trellis) DO_TRELLIS=1; shift ;;
    --all) DO_COMFY=1; DO_FLUX=1; DO_TRELLIS=1; shift ;;
    --yes|-y) YES=1; shift ;;
    --check) CHECK=1; shift ;;
    --json) JSON=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unbekannte Option: $1 (--help zeigt alle)" ;;
  esac
done

# ---------------------------------------------------------------- checks

gpu_info() {  # "name|driver|vram_mb|compute_cap" or empty
  command -v nvidia-smi >/dev/null 2>&1 || return 0
  nvidia-smi --query-gpu=name,driver_version,memory.total,compute_cap --format=csv,noheader,nounits 2>/dev/null \
    | head -1 | sed 's/, /|/g'
}

have_comfy()   { [ -f "$COMFY_DIR/main.py" ] && [ -x "$COMFY_DIR/.venv/bin/python" ]; }
have_trellis() { [ -d "$TRELLIS_DIR/trellis" ] && [ -x "$TRELLIS_VENV/bin/python" ]; }
file_ok()      { [ -f "$1" ] && [ "$(stat -c %s "$1")" -gt 1000000 ]; }

report() {
  local gpu; gpu="$(gpu_info)"
  local c=false t=false b=false f=false w=false
  have_comfy && c=true
  have_trellis && t=true
  if [ -n "$COMFY_MODELS" ]; then
    file_ok "$COMFY_MODELS/background_removal/birefnet.safetensors" && b=true
    file_ok "$COMFY_MODELS/diffusion_models/flux-2-klein-4b-fp8.safetensors" \
      && file_ok "$COMFY_MODELS/text_encoders/qwen_3_4b.safetensors" \
      && file_ok "$COMFY_MODELS/vae/flux2-vae.safetensors" && f=true
  fi
  [ -n "$TRELLIS_WEIGHTS" ] && [ -f "$TRELLIS_WEIGHTS/pipeline.json" ] && [ -d "$TRELLIS_WEIGHTS/ckpts" ] && w=true
  if [ "$JSON" = 1 ]; then
    gpu="${gpu//|/, }"
    printf '{"gpu":"%s","comfyui":%s,"comfy_dir":"%s","birefnet":%s,"flux2":%s,"trellis_code":%s,"trellis_weights":%s,"models_dir":"%s"}\n' \
      "$gpu" "$c" "$COMFY_DIR" "$b" "$f" "$t" "$w" "$MODELS_DIR"
  else
    say "Grafikkarte:     ${gpu:-keine NVIDIA-Karte in WSL gefunden}"
    say "ComfyUI:         $c ($COMFY_DIR)"
    say "BiRefNet:        $b"
    say "FLUX.2 klein:    $f"
    say "TRELLIS-Code:    $t ($TRELLIS_DIR)"
    say "TRELLIS-Gewichte: $w (${TRELLIS_WEIGHTS:-kein Modellordner angegeben})"
  fi
}

to_linux_path() {  # accepts D:\Foo or /mnt/d/Foo
  case "$1" in
    [A-Za-z]:\\*|[A-Za-z]:/*) wslpath -a "$1" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

set_dirs() {
  [ -n "$MODELS_DIR" ] && MODELS_DIR="$(to_linux_path "$MODELS_DIR")"
  [ -n "$COMFY_MODELS" ] && COMFY_MODELS="$(to_linux_path "$COMFY_MODELS")"
  [ -n "$TRELLIS_WEIGHTS" ] && TRELLIS_WEIGHTS="$(to_linux_path "$TRELLIS_WEIGHTS")"
  MODELS_DIR="${MODELS_DIR%/}"; COMFY_MODELS="${COMFY_MODELS%/}"; TRELLIS_WEIGHTS="${TRELLIS_WEIGHTS%/}"
  # an existing ComfyUI keeps its own model folders (from its extra_model_paths.yaml, else its models/)
  if [ -z "$COMFY_MODELS" ] && have_comfy; then
    local base=""
    [ -f "$COMFY_DIR/extra_model_paths.yaml" ] \
      && base="$(sed -n 's/^ *base_path: *//p' "$COMFY_DIR/extra_model_paths.yaml" | head -1)"
    if [ -n "$base" ] && [ -d "${base%/}/models" ]; then COMFY_MODELS="${base%/}/models"
    else COMFY_MODELS="$COMFY_DIR/models"
    fi
  fi
  if [ -n "$MODELS_DIR" ]; then
    [ -z "$COMFY_MODELS" ] && COMFY_MODELS="$MODELS_DIR/ComfyUI/models"
    [ -z "$TRELLIS_WEIGHTS" ] && TRELLIS_WEIGHTS="$MODELS_DIR/TRELLIS-image-large"
  fi
  return 0
}

if [ "$CHECK" = 1 ]; then set_dirs; report; exit 0; fi

# ---------------------------------------------------------------- interactive menu

if [ "$DO_COMFY$DO_FLUX$DO_TRELLIS" = "000" ]; then
  say "Chisel: lokale KI-Modelle einrichten (WSL)"
  say ""
  say "  1) ComfyUI + BiRefNet         Reiter 'Bild', Freisteller für TRELLIS   (~4 GB laden)"
  say "  2) FLUX.2 [klein] 4B          Bildmodell, beste Vorlagen für 3D        (~12,5 GB laden)"
  say "  3) TRELLIS                    Bild zu 3D mit Farbe                      (~7,5 GB laden)"
  say "  4) alles"
  read -r -p "Auswahl (z. B. 1 3 oder 4): " choice
  for c in $choice; do
    case "$c" in 1) DO_COMFY=1 ;; 2) DO_FLUX=1 ;; 3) DO_TRELLIS=1 ;; 4) DO_COMFY=1; DO_FLUX=1; DO_TRELLIS=1 ;; esac
  done
  [ "$DO_COMFY$DO_FLUX$DO_TRELLIS" = "000" ] && die "Nichts gewählt."
fi

if [ -z "$MODELS_DIR" ] && { [ "$DO_FLUX" = 1 ] || [ "$DO_TRELLIS" = 1 ] || { [ "$DO_COMFY" = 1 ] && ! have_comfy; }; }; then
  [ "$YES" = 1 ] && die "--models-dir fehlt."
  say ""
  say "Wohin mit den Modelldateien? Ein Windows-Ordner mit viel Platz, z. B. D:\\ChiselModels"
  read -r -p "Ordner: " MODELS_DIR
  [ -z "$MODELS_DIR" ] && die "Kein Ordner angegeben."
fi
set_dirs

# FLUX.2 needs ComfyUI; TRELLIS needs BiRefNet's runner (ComfyUI) for photos without transparency
if [ "$DO_FLUX" = 1 ] && ! have_comfy; then DO_COMFY=1; fi

# ---------------------------------------------------------------- requirements

GPU="$(gpu_info)"
[ -z "$GPU" ] && die "Keine NVIDIA-Grafikkarte in WSL sichtbar (nvidia-smi). Aktuellen NVIDIA-Treiber unter Windows installieren, dann 'wsl --shutdown'."
IFS='|' read -r GPU_NAME DRIVER VRAM_MB CC <<<"$GPU"
DRIVER_MAJOR="${DRIVER%%.*}"
CC_MAJOR="${CC%%.*}"
for tool in git curl; do
  command -v "$tool" >/dev/null 2>&1 || die "'$tool' fehlt. Einmal ausführen: sudo apt update && sudo apt install -y git curl"
done

if [ "$DO_TRELLIS" = 1 ]; then
  [ "$CC_MAJOR" -ge 12 ] && die "TRELLIS braucht PyTorch 2.4 mit CUDA 11.8; das unterstützt $GPU_NAME (RTX 50, Compute $CC) noch nicht."
  [ "$CC_MAJOR" -lt 7 ] && die "$GPU_NAME ist für TRELLIS zu alt (Compute $CC, nötig ab 7.0)."
  [ "${VRAM_MB%.*}" -lt 7500 ] && die "TRELLIS braucht 8 GB Grafikspeicher, $GPU_NAME hat $VRAM_MB MB."
fi

# PyTorch build for ComfyUI by driver (WSL reports the Windows driver version)
if   [ "$DRIVER_MAJOR" -ge 580 ]; then TORCH_INDEX="cu130"
elif [ "$DRIVER_MAJOR" -ge 570 ]; then TORCH_INDEX="cu128"
elif [ "$DRIVER_MAJOR" -ge 560 ]; then TORCH_INDEX="cu126"
else die "NVIDIA-Treiber $DRIVER ist zu alt (mindestens 560). Bitte unter Windows aktualisieren."
fi

# ---------------------------------------------------------------- plan

plan_gb=0
add() { plan_gb=$(awk "BEGIN{print $plan_gb+$1}"); say "  - $2"; }
step "Plan"
say "Grafikkarte: $GPU_NAME, $VRAM_MB MB, Treiber $DRIVER"
command -v uv >/dev/null 2>&1 || [ -x "$HOME/.local/bin/uv" ] || add 0.05 "uv (Paketverwaltung, astral.sh) nach ~/.local/bin"
if [ "$DO_COMFY" = 1 ]; then
  if have_comfy; then say "  - ComfyUI ist schon da ($COMFY_DIR), wird nicht verändert"
  else add 3.6 "ComfyUI $COMFY_TAG nach $COMFY_DIR, Python $COMFY_PY, PyTorch $TORCH_COMFY ($TORCH_INDEX) + Pakete (~3,6 GB, belegt ~6,6 GB)"
  fi
  file_ok "$COMFY_MODELS/background_removal/birefnet.safetensors" \
    || add 0.44 "BiRefNet (MIT, 0,44 GB) nach $COMFY_MODELS/background_removal"
fi
if [ "$DO_FLUX" = 1 ]; then
  for entry in "${FLUX2_FILES[@]}"; do
    rel="${entry%%|*}"
    file_ok "$COMFY_MODELS/$rel" && continue
    case "$rel" in
      diffusion_models/*) add 4.07 "FLUX.2 klein 4B fp8 (Apache 2.0, 4,07 GB)" ;;
      text_encoders/*) add 8.04 "Text-Encoder Qwen3-4B (Apache 2.0, 8,04 GB)" ;;
      vae/*) add 0.34 "FLUX.2-VAE (Apache 2.0, 0,34 GB)" ;;
    esac
  done
fi
if [ "$DO_TRELLIS" = 1 ]; then
  have_trellis || add 2.9 "TRELLIS-Code (MIT) nach $TRELLIS_DIR, venv-trellis: Python 3.10, PyTorch 2.4 cu118, xformers, spconv, utils3d (~2,9 GB, belegt ~6 GB)"
  [ -f "$TRELLIS_WEIGHTS/pipeline.json" ] && [ -d "$TRELLIS_WEIGHTS/ckpts" ] \
    || add 3.3 "TRELLIS-image-large Gewichte (MIT, 3,3 GB) nach $TRELLIS_WEIGHTS"
  [ -f "$TRELLIS_WEIGHTS/torch_hub/hub/checkpoints/dinov2_vitl14_reg4_pretrain.pth" ] \
    || add 1.2 "DINOv2 ViT-L/14 (Apache 2.0, 1,2 GB) nach $TRELLIS_WEIGHTS/torch_hub"
fi
say ""
[ -n "$COMFY_MODELS" ] && say "ComfyUI-Modellordner: $COMFY_MODELS"
say "Insgesamt etwa $plan_gb GB aus dem Internet (GitHub, PyPI, download.pytorch.org, huggingface.co)."
if [ "$plan_gb" = "0" ]; then say "Alles schon da."; fi
if [ "$YES" != 1 ] && [ "$plan_gb" != "0" ]; then
  read -r -p "Starten? [j/N] " ok
  case "$ok" in j|J|y|Y|ja|Ja) ;; *) say "Abgebrochen, nichts geladen."; exit 0 ;; esac
fi

# ---------------------------------------------------------------- helpers

ensure_uv() {
  export PATH="$HOME/.local/bin:$PATH"
  command -v uv >/dev/null 2>&1 && return 0
  step "uv installieren"
  curl -LsSf https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 sh
  command -v uv >/dev/null 2>&1 || die "uv konnte nicht installiert werden."
}

download() {  # url target [sha256]
  local url="$1" target="$2" sha="${3:-}"
  if file_ok "$target"; then say "  vorhanden: $target"; return 0; fi
  mkdir -p "$(dirname "$target")"
  say "  lade $(basename "$target")"
  curl -fL --retry 3 -C - -o "$target.part" "$url"
  if [ -n "$sha" ]; then
    say "  pruefe Pruefsumme"
    if [ "$(sha256sum "$target.part" | cut -d' ' -f1)" != "$sha" ]; then
      rm -f "$target.part"
      die "Pruefsumme von $(basename "$target") stimmt nicht (Datei verworfen). Bitte noch einmal starten."
    fi
  fi
  mv "$target.part" "$target"
}

# ---------------------------------------------------------------- ComfyUI

install_comfy() {
  step "ComfyUI"
  if ! have_comfy; then
    [ -e "$COMFY_DIR" ] && [ ! -f "$COMFY_DIR/main.py" ] && die "$COMFY_DIR existiert, ist aber kein ComfyUI."
    [ -d "$COMFY_DIR" ] || git clone --depth 1 --branch "$COMFY_TAG" https://github.com/comfyanonymous/ComfyUI "$COMFY_DIR"
    uv python install "$COMFY_PY"
    uv venv --python "$COMFY_PY" "$COMFY_DIR/.venv"
    uv pip install --python "$COMFY_DIR/.venv/bin/python" "torch==$TORCH_COMFY" torchvision torchaudio \
      --index-url "https://download.pytorch.org/whl/$TORCH_INDEX"
    uv pip install --python "$COMFY_DIR/.venv/bin/python" -r "$COMFY_DIR/requirements.txt"
    for d in "${COMFY_SUBDIRS[@]}"; do mkdir -p "$COMFY_MODELS/$d"; done
  fi
  local yaml="$COMFY_DIR/extra_model_paths.yaml"
  if [ "$COMFY_MODELS" = "$COMFY_DIR/models" ]; then
    :  # ComfyUI's own folders, nothing to point at
  elif [ ! -f "$yaml" ]; then
    cat > "$yaml" <<EOF
# written by chisel_setup.sh: model files live on the Windows drive
chisel:
  base_path: ${COMFY_MODELS%/models}
  checkpoints: models/checkpoints
  loras: models/loras
  embeddings: models/embeddings
  diffusion_models: models/diffusion_models
  text_encoders: models/text_encoders
  vae: models/vae
  background_removal: models/background_removal
EOF
    say "  Modellordner: $COMFY_MODELS (in $yaml)"
  elif ! grep -q "${COMFY_MODELS%/models}" "$yaml"; then
    say "  Hinweis: $yaml gibt es schon und zeigt nicht auf $COMFY_MODELS. Ich ändere die Datei nicht."
    say "  Lege die Modelle dann in die dort genannten Ordner."
  fi
  download "$BIREFNET_URL" "$COMFY_MODELS/background_removal/birefnet.safetensors" "$BIREFNET_SHA"
  "$COMFY_DIR/.venv/bin/python" -c "import torch; assert torch.cuda.is_available(), 'CUDA nicht verfügbar'; print('  PyTorch', torch.__version__, 'CUDA ok')"
}

install_flux2() {
  step "FLUX.2 [klein] 4B"
  for entry in "${FLUX2_FILES[@]}"; do
    IFS='|' read -r rel url sha <<<"$entry"
    download "$url" "$COMFY_MODELS/$rel" "$sha"
  done
}

# ---------------------------------------------------------------- TRELLIS

install_trellis() {
  step "TRELLIS"
  local py="$TRELLIS_VENV/bin/python"
  if have_trellis; then
    say "  Code und venv-trellis sind schon da, werden nicht verändert"
  else
    install_trellis_env
  fi
  "$py" -c "import torch,xformers,spconv,utils3d,trimesh,easydict; assert torch.cuda.is_available(), 'CUDA nicht verfügbar'; print('  PyTorch', torch.__version__, 'CUDA ok')"
  install_trellis_weights
}

install_trellis_env() {
  mkdir -p "$MODELS_HOME"
  if [ ! -d "$TRELLIS_DIR/.git" ]; then
    git clone --no-checkout https://github.com/microsoft/TRELLIS.git "$TRELLIS_DIR"
  fi
  git -C "$TRELLIS_DIR" fetch --depth 1 origin "$TRELLIS_COMMIT" 2>/dev/null || git -C "$TRELLIS_DIR" fetch origin
  git -C "$TRELLIS_DIR" checkout -q "$TRELLIS_COMMIT"
  local fc="$TRELLIS_DIR/trellis/representations/mesh/flexicubes"
  if [ ! -f "$fc/flexicubes.py" ]; then
    rm -rf "$fc"
    git clone -q https://github.com/MaxtirError/FlexiCubes.git "$fc"
    git -C "$fc" checkout -q "$FLEXICUBES_COMMIT"
  fi
  if [ ! -x "$TRELLIS_VENV/bin/python" ]; then
    uv python install 3.10
    uv venv --python 3.10 "$TRELLIS_VENV"
  fi
  local py="$TRELLIS_VENV/bin/python"
  uv pip install --python "$py" torch==2.4.0 torchvision==0.19.0 xformers==0.0.27.post2 \
    --index-url https://download.pytorch.org/whl/cu118
  uv pip install --python "$py" spconv-cu118==2.3.8 numpy==1.26.4 pillow easydict scipy trimesh \
    "huggingface_hub>=0.24" safetensors opencv-python-headless tqdm imageio plyfile ninja \
    "git+https://github.com/EasternJournalist/utils3d.git@$UTILS3D_COMMIT"
}

install_trellis_weights() {
  local py="$TRELLIS_VENV/bin/python"
  if [ ! -f "$TRELLIS_WEIGHTS/pipeline.json" ] || [ ! -d "$TRELLIS_WEIGHTS/ckpts" ]; then
    say "  lade TRELLIS-image-large"
    mkdir -p "$TRELLIS_WEIGHTS"
    TARGET="$TRELLIS_WEIGHTS" "$py" -c "import os; from huggingface_hub import snapshot_download as s; s('microsoft/TRELLIS-image-large', local_dir=os.environ['TARGET'])"
  else
    say "  vorhanden: $TRELLIS_WEIGHTS"
  fi
  if [ ! -f "$TRELLIS_WEIGHTS/torch_hub/hub/checkpoints/dinov2_vitl14_reg4_pretrain.pth" ]; then
    say "  lade DINOv2"
    TORCH_HOME="$TRELLIS_WEIGHTS/torch_hub" "$py" -c \
      "import torch; torch.hub.load('facebookresearch/dinov2', 'dinov2_vitl14_reg', pretrained=True, trust_repo=True)"
  else
    say "  vorhanden: DINOv2"
  fi
}

# ---------------------------------------------------------------- run

ensure_uv
[ "$DO_COMFY" = 1 ] && install_comfy
[ "$DO_FLUX" = 1 ] && install_flux2
[ "$DO_TRELLIS" = 1 ] && install_trellis

step "Fertig"
report
win_dir="$(wslpath -w "$MODELS_DIR" 2>/dev/null || printf '%s' "$MODELS_DIR")"
say ""
say "Jetzt im Chisel-Viewer:"
[ "$DO_TRELLIS" = 1 ] && say "  - Generatoren: '$win_dir' scannen, dann bei TRELLIS 'Anbinden'"
{ [ "$DO_COMFY" = 1 ] || [ "$DO_FLUX" = 1 ]; } && say "  - Reiter Bild: 'ComfyUI anbinden' (oder 'Neu einlesen', wenn schon angebunden)"
exit 0
