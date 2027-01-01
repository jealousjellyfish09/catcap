#!/usr/bin/env python3
"""Build a .icns from a PNG logo (no macOS iconutil needed)."""
import io, struct, sys
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
img = Image.open(src).convert('RGBA')
# (OSType, pixel size) PNG-based icns entries
entries = [('icp4', 16), ('icp5', 32), ('ic11', 32), ('ic12', 64),
           ('ic07', 128), ('ic13', 256), ('ic08', 256), ('ic14', 512),
           ('ic09', 512), ('ic10', 1024)]
body = b''
for ostype, size in entries:
    if size > max(img.size) and size > 512:
        continue
    buf = io.BytesIO()
    img.resize((size, size), Image.LANCZOS).save(buf, 'PNG')
    data = buf.getvalue()
    body += ostype.encode() + struct.pack('>I', len(data) + 8) + data
with open(out, 'wb') as f:
    f.write(b'icns' + struct.pack('>I', len(body) + 8) + body)
print('wrote', out)
