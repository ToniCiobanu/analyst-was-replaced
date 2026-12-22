#!/usr/bin/env python3
"""Pack extension/ into a .vsix and install it into this machine's VS Code.

Run it from VS Code's own terminal. After changing extension.js or media/, run it again,
then Ctrl/Cmd+Shift+P, "Developer: Reload Window". Level files don't need this, only a reload.
"""
import json, shutil, subprocess, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "extension"
pkg = json.loads((EXT / "package.json").read_text())
out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "farm.vsix"

manifest = f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="{pkg['name']}" Version="{pkg['version']}" Publisher="{pkg['publisher']}"/>
    <DisplayName>{pkg['displayName']}</DisplayName>
    <Description xml:space="preserve">{pkg['description']}</Description>
    <Categories>Education</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="{pkg['engines']['vscode']}"/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace"/>
    </Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets>
</PackageManifest>"""
types = """<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="json" ContentType="application/json"/><Default Extension="js" ContentType="application/javascript"/>
  <Default Extension="css" ContentType="text/css"/><Default Extension="svg" ContentType="image/svg+xml"/>
  <Default Extension="txt" ContentType="text/plain"/><Default Extension="py" ContentType="text/plain"/>
  <Default Extension="R" ContentType="text/plain"/><Default Extension="vsixmanifest" ContentType="text/xml"/>
</Types>"""

out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("extension.vsixmanifest", manifest)
    z.writestr("[Content_Types].xml", types)
    for f in sorted(EXT.rglob("*")):
        if f.is_file() and "__pycache__" not in f.parts:
            z.write(f, f"extension/{f.relative_to(EXT)}")
    if len(sys.argv) == 1:  # so "Play the farm" works in windows that are open on some other folder
        z.writestr("extension/home.json", json.dumps({"folder": str(ROOT.parent)}))
print("packed", out)
if len(sys.argv) > 1:
    sys.exit()
code = shutil.which("code")
if not code:
    sys.exit("Can't find the `code` command. Run this from VS Code's terminal, or use Extensions > ... > Install from VSIX.")
subprocess.run([code, "--install-extension", str(out), "--force"], check=True)
