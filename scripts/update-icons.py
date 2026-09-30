#!/usr/bin/env python3
import os
import sys
from PIL import Image

def generate_icons(source_path):
    if not os.path.exists(source_path):
        print(f"Error: Source image not found at {source_path}")
        sys.exit(1)
        
    img = Image.open(source_path).convert("RGBA")
    icons_dir = os.path.join(os.path.dirname(__file__), "..", "icons")
    splash_dir = os.path.join(icons_dir, "splash")
    os.makedirs(icons_dir, exist_ok=True)
    os.makedirs(splash_dir, exist_ok=True)
    
    # 1. Standard Icons
    standard_specs = [
        ("favicon-32x32.png", (32, 32), "RGBA"),
        ("badge-72x72.png", (72, 72), "RGBA"),
        ("badge-96x96.png", (96, 96), "RGBA"),
        ("badge-framed-96x96.png", (96, 96), "RGBA"),
        ("apple-touch-icon.png", (180, 180), "RGB"),
        ("icon-192.png", (192, 192), "RGBA"),
        ("icon-512.png", (512, 512), "RGBA"),
    ]
    
    for filename, size, mode in standard_specs:
        out_path = os.path.join(icons_dir, filename)
        resized = img.resize(size, Image.Resampling.LANCZOS)
        if mode == "RGB":
            # White background for non-alpha RGB icons if needed
            bg = Image.new("RGB", size, (255, 255, 255))
            bg.paste(resized, (0, 0), resized)
            bg.save(out_path, "PNG", optimize=True)
        else:
            resized.save(out_path, "PNG", optimize=True)
        print(f"✓ Generated: icons/{filename} ({size[0]}x{size[1]})")
        
    # 2. Splash Screens
    splash_sizes = [
        (1125, 2436),
        (1170, 2532),
        (1179, 2556),
        (1242, 2208),
        (1242, 2688),
        (1284, 2778),
        (1290, 2796),
        (1620, 2160),
        (1640, 2360),
        (1668, 2388),
        (2048, 2732),
        (750, 1334),
        (828, 1792)
    ]
    
    bg_color = (248, 250, 252) # #f8fafc (App background)
    
    for w, h in splash_sizes:
        splash_filename = f"splash-{w}x{h}.png"
        out_path = os.path.join(splash_dir, splash_filename)
        
        splash_img = Image.new("RGB", (w, h), bg_color)
        
        # Logo size: ~25% of screen width
        logo_dim = int(w * 0.26)
        logo_resized = img.resize((logo_dim, logo_dim), Image.Resampling.LANCZOS)
        
        pos_x = (w - logo_dim) // 2
        pos_y = (h - logo_dim) // 2
        
        splash_img.paste(logo_resized, (pos_x, pos_y), logo_resized)
        splash_img.save(out_path, "PNG", optimize=True)
        print(f"✓ Generated: icons/splash/{splash_filename} ({w}x{h})")

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python3 update-icons.py <path_to_new_logo.png>")
        sys.exit(1)
    generate_icons(sys.argv[1])
