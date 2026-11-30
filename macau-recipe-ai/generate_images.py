# -*- coding: utf-8 -*-
"""华为云 MaaS 图片批量生成脚本
================================
读取 recipes_export.json，对每道菜调用华为云 ModelArts Studio（MaaS）
图像生成 API，用以下 4 个提示词各生成一张图：

  - create_img_prompt    -> generated-images/<code>.jpg          （成品图）
  - step1_img_prompt     -> generated-images/<code>-step1.jpg    （步骤1图）
  - step2_img_prompt     -> generated-images/<code>-step2.jpg    （步骤2图）
  - step3_img_prompt     -> generated-images/<code>-step3.jpg    （步骤3图）

用法：
  # 推荐：API Key 用环境变量传，避免写进代码/仓库
  set MAAS_API_KEY=你的Key        (Windows CMD)
  $env:MAAS_API_KEY="你的Key"     (PowerShell)
  export MAAS_API_KEY=你的Key     (Linux/macOS/Git Bash)

  python generate_images.py                 # 全量 218 道 × 4 张
  python generate_images.py --limit 1       # 先生成 1 道试效果（省额度）
  python generate_images.py --code MC-0131  # 只生成指定菜式
  python generate_images.py --size 512x512  # 直接输出 512×512（默认 1024x1024）

特性：
  - 断点续跑：已存在的目标文件自动跳过（--force 可强制重生成）
  - 限速保护：每张之间默认间隔 2 秒，429/5xx 自动退避重试（最多 5 次）
  - 失败记录：写入 generated-images/_failed.json，方便补跑
"""

import argparse
import base64
import io
import json
import os
import re
import sys
import time
from pathlib import Path

import requests

BASE_DIR = Path(__file__).resolve().parent
EXPORT_JSON = BASE_DIR / "recipes_export.json"
OUT_DIR = BASE_DIR / "generated-images"

API_URL = "https://api.modelarts-maas.com/v1/images/generations"
DEFAULT_MODEL = "qwen-image"
PROMPT_FIELDS = (
    ("create_img_prompt", "{code}.jpg"),
    ("step1_img_prompt", "{code}-step1.jpg"),
    ("step2_img_prompt", "{code}-step2.jpg"),
    ("step3_img_prompt", "{code}-step3.jpg"),
)


def get_api_key(cli_key):
    key = cli_key or os.environ.get("MAAS_API_KEY", "").strip()
    if not key:
        sys.exit(
            "错误：未提供 API Key。请设置环境变量 MAAS_API_KEY，"
            "或用 --api-key 参数传入（不要把 Key 提交进 git 仓库）。"
        )
    return key


def load_dishes(limit=None, only_code=None):
    with io.open(EXPORT_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)
    dishes = data.get("dishes") or []
    if only_code:
        dishes = [d for d in dishes if d.get("code") == only_code]
        if not dishes:
            sys.exit(f"错误：找不到菜式 {only_code}")
    if limit:
        dishes = dishes[:limit]
    return dishes


def decode_b64_image(raw):
    """解码 MaaS 返回的 b64_json（带 data:image/xxx;base64, 前缀，多为 PNG）。
    统一转成 JPEG 二进制，配合 app 的 .jpg 配图命名。"""
    mime = ""
    payload = raw
    m = re.match(r"^data:image/(\w+);base64,", raw)
    if m:
        mime = m.group(1).lower()
        payload = raw[m.end():]
    data = base64.b64decode(payload)
    if mime != "png":
        return data  # 本身已是 jpeg 等格式，直接返回
    try:
        from PIL import Image
    except ImportError:
        return data  # 无 PIL 时原样返回 PNG（扩展名会有出入）
    im = Image.open(io.BytesIO(data))
    if im.mode in ("RGBA", "P", "LA"):
        im = im.convert("RGB")
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def request_image(api_key, model, prompt, size, seed, max_retry=5):
    """调用 MaaS 文生图 API，返回图片二进制。失败时抛 RuntimeError。"""
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }
    payload = {
        "model": model,
        "prompt": prompt,
        "size": size,
        "response_format": "b64_json",  # MaaS 暂仅支持 b64_json
    }
    if seed is not None:
        payload["seed"] = seed

    backoff = 5
    for attempt in range(1, max_retry + 1):
        try:
            resp = requests.post(API_URL, headers=headers,
                                 json=payload, timeout=120)
        except requests.RequestException as e:
            if attempt == max_retry:
                raise RuntimeError(f"网络异常：{e}")
            print(f"    网络异常（第{attempt}次），{backoff}s 后重试：{e}")
            time.sleep(backoff)
            backoff = min(backoff * 2, 60)
            continue

        if resp.status_code == 200:
            try:
                body = resp.json()
            except ValueError:
                raise RuntimeError(f"响应非 JSON：{resp.text[:200]}")
            items = body.get("data") or []
            if not items or not items[0].get("b64_json"):
                raise RuntimeError(f"响应缺少 b64_json：{str(body)[:200]}")
            return decode_b64_image(items[0]["b64_json"])

        # 429 / 5xx：退避重试；4xx：直接失败（多为 Key/参数问题）
        detail = resp.text[:200]
        if resp.status_code == 429 or resp.status_code >= 500:
            if attempt == max_retry:
                raise RuntimeError(f"HTTP {resp.status_code}（重试耗尽）：{detail}")
            print(f"    HTTP {resp.status_code}（第{attempt}次），{backoff}s 后重试")
            time.sleep(backoff)
            backoff = min(backoff * 2, 60)
            continue
        raise RuntimeError(f"HTTP {resp.status_code}：{detail}")

    raise RuntimeError("未知错误")


def main():
    ap = argparse.ArgumentParser(description="华为云 MaaS 批量菜式图片生成")
    ap.add_argument("--api-key", help="MaaS API Key（建议改用环境变量 MAAS_API_KEY）")
    ap.add_argument("--model", default=DEFAULT_MODEL, help=f"模型名，默认 {DEFAULT_MODEL}")
    ap.add_argument("--size", default="1024x1024",
                    help="尺寸，宽高需被16整除且在 512~2048 内，默认 1024x1024")
    ap.add_argument("--limit", type=int, help="只处理前 N 道菜（试跑用）")
    ap.add_argument("--code", help="只处理指定菜式编号，如 MC-0131")
    ap.add_argument("--seed", type=int, default=None, help="随机种子（默认每次随机）")
    ap.add_argument("--sleep", type=float, default=2.0, help="每张图间隔秒数，默认 2")
    ap.add_argument("--force", action="store_true", help="覆盖已存在的文件")
    args = ap.parse_args()

    api_key = get_api_key(args.api_key)
    dishes = load_dishes(limit=args.limit, only_code=args.code)
    OUT_DIR.mkdir(exist_ok=True)

    total = len(dishes) * len(PROMPT_FIELDS)
    done, failed, skipped = 0, [], 0
    print(f"共 {len(dishes)} 道菜 × {len(PROMPT_FIELDS)} 张 = {total} 张待处理"
          f"（size={args.size}, model={args.model}）")

    t0 = time.time()
    for di, dish in enumerate(dishes, 1):
        code = dish.get("code") or f"dish{di}"
        name = dish.get("name") or ""
        print(f"[{di}/{len(dishes)}] {code} {name}")

        for field, tpl in PROMPT_FIELDS:
            prompt = (dish.get(field) or "").strip()
            if not prompt:
                print(f"    跳过：缺少 {field}")
                failed.append({"code": code, "field": field, "error": "missing prompt"})
                continue
            out_path = OUT_DIR / tpl.format(code=code)
            if out_path.exists() and not args.force:
                skipped += 1
                continue

            try:
                img = request_image(api_key, args.model, prompt, args.size, args.seed)
                out_path.write_bytes(img)
                done += 1
                print(f"    OK {out_path.name}  ({out_path.stat().st_size // 1024} KB)")
            except Exception as e:
                print(f"    FAIL {field}: {e}")
                failed.append({"code": code, "field": field, "error": str(e)})
            time.sleep(args.sleep)

    dt = time.time() - t0
    print(f"\n完成：成功 {done}，跳过（已存在）{skipped}，失败 {len(failed)}"
          f"，用时 {dt/60:.1f} 分钟")
    if failed:
        fail_path = OUT_DIR / "_failed.json"
        with io.open(fail_path, "w", encoding="utf-8") as f:
            json.dump(failed, f, ensure_ascii=False, indent=2)
        print(f"失败清单已写入 {fail_path}，修正后可用 --force 补跑对应菜式")


if __name__ == "__main__":
    main()
