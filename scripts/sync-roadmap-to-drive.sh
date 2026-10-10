#!/bin/bash
set -e

echo "=== ASCPT Roadmap Google Drive Sync Engine ==="

FILE="To_react.md"

if [ ! -f "$FILE" ]; then
  echo "Error: $FILE not found in current directory!"
  exit 1
fi

# Check rclone dependency
if ! command -v rclone &> /dev/null; then
  echo "Error: rclone is not installed or not in PATH."
  echo "Please ensure rclone is configured with your 'gdrive' remote."
  exit 1
fi

echo "[1/2] Uploading $FILE to Google Drive..."
rclone copy "$FILE" "gdrive:ASCPT_Roadmap/" -v || rclone copy "$FILE" "gdrive:" -v

echo "[2/2] Sync Complete!"
echo "✓ $FILE has been successfully uploaded to your Google Drive."
