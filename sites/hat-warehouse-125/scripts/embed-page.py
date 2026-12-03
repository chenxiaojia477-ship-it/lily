from base64 import b64encode
from pathlib import Path

root = Path(__file__).resolve().parent.parent
html = b64encode((root / 'index.html').read_bytes()).decode('ascii')
template = (root / 'worker-template.js').read_text(encoding='utf-8')
(root / 'worker' / 'index.js').write_text(template.replace('__HTML_BASE64__', html), encoding='utf-8')
