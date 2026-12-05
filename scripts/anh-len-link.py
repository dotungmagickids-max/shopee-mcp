"""Ảnh trên 500 KB (Pancake từ chối) hoặc ảnh trên máy / kho Drive MEDIA MAGICKIDS
→ thu nhỏ dưới 480 KB và cấp link công khai tạm 3 ngày,
Ảnh sản phẩm Pancake (content.pancake.vn) dưới 500 KB thì đưa thẳng url vào upload_media, không cần script.
Nhận cả đường dẫn file lẫn link http(s).
để dán vào các công cụ chỉ nhận link: Pancake upload_media (url=...), TikTok, Shopee upload_image.

Cách dùng (Python trên máy anh):
  python "D:\\Magic OS\\cong-cu\\anh-len-link.py" --tim BD24066          # liệt kê ảnh có mã này trong kho Drive
  python "D:\\Magic OS\\cong-cu\\anh-len-link.py" "<đường dẫn ảnh>" ...   # thu nhỏ dưới 480 KB, tải lên, in link

Mỗi ảnh in một dòng JSON: {"file", "url", "kb"}. Lấy "url" đưa vào upload_media(url=...),
được content_id rồi gửi bằng send_message(content_ids=[...]).
Khoá đọc từ C:\\Users\\Admin\\magickids-kho-key.txt lúc chạy, không in ra.
"""
import argparse
import base64
import io
import json
import os
import sys
import urllib.error
import urllib.request

from PIL import Image, ImageOps

KHO_DRIVE = r"G:\.shortcut-targets-by-id\19i6HhLbu3FDjVBS2U9o8fSxAdRROjDEC\MEDIA MAGICKIDS"
THU_MUC_ANH = ["2. MEDIA EDITED", "MEDIA 2026", "MEDIA 2025", "MEDIA 2024"]
DUOI_ANH = (".jpg", ".jpeg", ".png", ".webp")
KEY_FILE = r"C:\Users\Admin\magickids-kho-key.txt"
API = "https://magickids-shopee.vercel.app/api/anh"
GIOI_HAN = 480 * 1024  # Pancake nhận ảnh tối đa 500 KB


def tim(ma: str, toi_da: int) -> list[str]:
    ma = ma.lower()
    ra = []
    for tm in THU_MUC_ANH:
        goc = os.path.join(KHO_DRIVE, tm)
        for root, _dirs, files in os.walk(goc):
            for f in files:
                if f.lower().endswith(DUOI_ANH) and (ma in f.lower() or ma in root.lower()):
                    p = os.path.join(root, f)
                    try:
                        ra.append((os.path.getmtime(p), p))
                    except OSError:
                        pass
    ra.sort(reverse=True)
    return [p for _t, p in ra[:toi_da]]


def mo_anh(path: str) -> Image.Image:
    if path.startswith(("http://", "https://")):
        with urllib.request.urlopen(path, timeout=60) as r:
            return Image.open(io.BytesIO(r.read()))
    return Image.open(path)


def thu_nho(path: str) -> bytes:
    im = ImageOps.exif_transpose(mo_anh(path))
    if im.mode not in ("RGB", "L"):
        nen = Image.new("RGB", im.size, (255, 255, 255))
        nen.paste(im, mask=im.convert("RGBA").split()[-1])
        im = nen
    im = im.convert("RGB")
    canh = 1600
    while True:
        anh = im.copy()
        anh.thumbnail((canh, canh), Image.LANCZOS)
        for q in (88, 82, 76, 70, 62):
            buf = io.BytesIO()
            anh.save(buf, "JPEG", quality=q, optimize=True, progressive=True)
            if buf.tell() <= GIOI_HAN:
                return buf.getvalue()
        canh = int(canh * 0.8)
        if canh < 400:
            raise ValueError("không thu nhỏ được dưới 480 KB")


def tai_len(data: bytes, ten: str, key: str) -> dict:
    body = json.dumps({"b64": base64.b64encode(data).decode(), "ten": ten}).encode()
    req = urllib.request.Request(API, data=body, method="POST",
                                 headers={"Content-Type": "application/json", "x-mk-key": key})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code}: {e.read().decode(errors='replace')[:300]}")


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="*")
    ap.add_argument("--tim", help="mã hàng cần tìm ảnh trong kho Drive")
    ap.add_argument("--toi-da", type=int, default=30)
    a = ap.parse_args()
    if a.tim:
        for p in tim(a.tim, a.toi_da):
            print(p)
        return 0
    if not a.files:
        ap.print_help()
        return 1
    key = open(KEY_FILE, encoding="utf-8").read().strip()
    loi = 0
    for f in a.files:
        try:
            data = thu_nho(f)
            ten = os.path.splitext(os.path.basename(f.split("?")[0]))[0] + ".jpg"
            r = tai_len(data, ten, key)
            print(json.dumps({"file": f, "url": r["url"], "kb": round(len(data) / 1024)}, ensure_ascii=False))
        except Exception as e:  # noqa: BLE001
            loi += 1
            print(json.dumps({"file": f, "loi": str(e)}, ensure_ascii=False))
    return 1 if loi else 0


if __name__ == "__main__":
    raise SystemExit(main())
