"""Explicit setup downloads public model weights only; never reads user media."""
from pathlib import Path
import urllib.request,hashlib
p=Path(__file__).resolve().parent/'.local/models/u2net.onnx';p.parent.mkdir(parents=True,exist_ok=True)
expected='60024c5c889badc19c04ad937298a77b'
if not p.exists() or hashlib.md5(p.read_bytes()).hexdigest()!=expected:
    print('下载免费 U²-Net 模型（约 176 MB），不会上传素材。',flush=True)
    tmp=p.with_suffix('.download')
    urllib.request.urlretrieve('https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx',tmp)
    if hashlib.md5(tmp.read_bytes()).hexdigest()!=expected:tmp.unlink();raise RuntimeError('模型校验失败，请重试。')
    tmp.replace(p)
print('本机模型校验完成。',flush=True)
