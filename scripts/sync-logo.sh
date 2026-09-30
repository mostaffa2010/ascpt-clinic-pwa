#!/bin/bash
set -e

echo "=== ASCPT Logo & Icons Automation Engine ==="

# Check Pillow dependency in Termux
if ! python3 -c "import PIL" 2>/dev/null; then
  echo "[0/4] Installing Pillow dependency..."
  pkg install -y python-pillow 2>/dev/null || pip install pillow
fi

# 1. Download image from Google Drive via Rclone
echo "[1/4] Fetching new logo from Google Drive..."
rclone copy "gdrive:Untitled design_20260930_034845_0000.png" ./
SRC_IMG="Untitled design_20260930_034845_0000.png"

if [ ! -f "$SRC_IMG" ]; then
  echo "Error: Image not found via rclone! Please check Google Drive remote."
  exit 1
fi

# 2. Generate all standard icons and splash screens
echo "[2/4] Generating all standard PWA icons and splash screens..."
python3 scripts/update-icons.py "$SRC_IMG"

# 3. Clean up raw image
echo "[3/4] Cleaning temporary files..."
rm -f "$SRC_IMG"

# 4. Git commit and push
echo "[4/4] Committing and deploying to production..."
git add .
git commit -m "feat(branding): update ASCPT application logo, PWA icons, splash screens, and bump version to v1.0.1"
git push

echo "=== Done! New logo deployed and PWA cache invalidated successfully to v1.0.1 ==="
