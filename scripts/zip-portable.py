"""Create a portable archive without machine-specific caches or symlinks."""
import os
import sys
import zipfile
import json
from pathlib import Path

root = Path(sys.argv[1]).resolve()
output = Path(sys.argv[2]).resolve()


def supports(value, allowed):
    if not allowed:
        return True
    if f"!{value}" in allowed:
        return False
    positive = [item for item in allowed if not item.startswith("!")]
    return not positive or value in positive or "any" in positive


def windows_x64_package(directory):
    manifest = directory / "package.json"
    if "node_modules" not in directory.parts or not manifest.is_file():
        return True
    package = json.loads(manifest.read_text(encoding="utf-8"))
    return supports("win32", package.get("os")) and supports("x64", package.get("cpu"))


with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    for folder, directories, files in os.walk(root, followlinks=False):
        location = Path(folder)
        excluded = {"__pycache__"}
        if location == root:
            excluded.update({".option-finder-updater", ".wrangler", ".vinext"})
        if location == root / ".runtime":
            excluded.update({"downloads", "store", "pip-cache"})
        directories[:] = [name for name in directories if name not in excluded and windows_x64_package(location / name)]
        for name in directories + files:
            path = location / name
            if path.is_symlink() or path.is_junction():
                raise RuntimeError(f"A non-portable link was found: {path.relative_to(root)}")
        for name in files:
            path = location / name
            if name.startswith(".env") and name != ".env.example":
                continue
            if name.endswith((".pyc", ".pyo", ".tsbuildinfo", ".log")):
                continue
            archive.write(path, Path("OptionFinder") / path.relative_to(root))
