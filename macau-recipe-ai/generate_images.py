# -*- coding: utf-8 -*-
"""华为云 MaaS 图片批量生成脚本
================================
读取 recipes_export.json，对每道菜调用华为云 ModelArts Studio（MaaS）
图像生成 API，用以下 4 个提示词各生成一张图，并直接写入系统静态目录
（生成即整合，Flask 自动重载 / 发布后即刻生效）：

  - create_img_prompt    -> static/dish_photos/<code>.jpg        （成品图）
  - step1_img_prompt     -> static/dish_steps/<code>-step1.jpg   （步骤1图）
  - step2_img_prompt     -> static/dish_steps/<code>-step2.jpg   （步骤2图）
  - step3_img_prompt     -> static/dish_steps/<code>-step3.jpg   （步骤3图）

用法：
  # 推荐：API Key 用环境变量传，避免写进代码/仓库
  set MAAS_API_KEY=你的Key        (Windows CMD)
  $env:MAAS_API_KEY="你的Key"     (PowerShell)
  export MAAS_API_KEY=你的Key     (Linux/macOS/Git Bash)

  python generate_images.py                 # 全量 218 道 × 4 张（4 线程并发）
  python generate_images.py --limit 1       # 先生成 1 道试效果（省额度）
  python generate_images.py --code MC-0131  # 只生成指定菜式
  python generate_images.py --size 512x512  # 直接输出 512×512（默认 1024x1024）
  python generate_images.py --workers 6     # 加大并发到 6 线程（更快，注意限流）
  python generate_images.py --start MC-0055:step3  # 从第 55 道菜的第 3 张步骤图开始补跑
  python generate_images.py --start 55:step3       # 同上，用序号指定第 55 道菜
  python generate_images.py --start 55:step3 --dry-run  # 只列出将生成嘅档，唔调用 API

特性：
  - 并发生成：默认 4 线程同时请求 API（--workers 可调），速度约为串行的 4 倍
  - 断点续跑：已存在的目标文件自动跳过（--force 可强制重生成）
  - 限速保护：429/5xx 自动退避重试（最多 5 次），并发下仍稳健
  - 失败记录：写入 generated-images/_failed.json，方便补跑
"""

import argparse
import base64
import io
import json
import os
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests

BASE_DIR = Path(__file__).resolve().parent
EXPORT_JSON = BASE_DIR / "recipes_export.json"
DISH_DIR = BASE_DIR / "static" / "dish_photos"   # 成品图（app 直接引用）
STEP_DIR = BASE_DIR / "static" / "dish_steps"    # 步骤图（app 直接引用）
FAIL_DIR = BASE_DIR / "generated-images"         # 仅放失败清单

API_URL = "https://api.modelarts-maas.com/v1/images/generations"
DEFAULT_MODEL = "qwen-image"
PROMPT_FIELDS = (
    ("create_img_prompt", DISH_DIR, "{code}.jpg"),
    ("step1_img_prompt", STEP_DIR, "{code}-step1.jpg"),
    ("step2_img_prompt", STEP_DIR, "{code}-step2.jpg"),
    ("step3_img_prompt", STEP_DIR, "{code}-step3.jpg"),
)
FIELD_ORDER = tuple(f for f, _, _t in PROMPT_FIELDS)
FIELD_ALIASES = {
    "create": "create_img_prompt",
    "main": "create_img_prompt",
    "step1": "step1_img_prompt",
    "step2": "step2_img_prompt",
    "step3": "step3_img_prompt",
}


def resolve_start(dishes, value):
    """解析 --start，返回 (起始菜式下标, 起始字段)。"""
    if not value:
        return 0, None
    code, sep, field = value.partition(":")
    code = code.strip()
    if not code:
        return 0, None
    if code.isdigit():                      # 用 1-based 序号，如 55
        idx = int(code) - 1
        if idx < 0 or idx >= len(dishes):
            sys.exit(f"错误：--start 序号 {code} 超出范围（1~{len(dishes)}）")
    else:                                   # 用菜式编号，如 MC-0055
        idx = next((i for i, d in enumerate(dishes)
                    if d.get("code") == code), None)
        if idx is None:
            sys.exit(f"错误：找不到菜式 {code}")
    field = field.strip()
    if field:
        field = FIELD_ALIASES.get(field, field)
        if field not in FIELD_ORDER:
            sys.exit(f"错误：未知字段 {field}，可选：{', '.join(FIELD_ORDER)}")
    return idx, field


def get_api_key(cli_key):
    key = cli_key or os.environ.get("MAAS_API_KEY", "").strip()
    if not key:
        key_file = BASE_DIR / "maas_key.txt"
        if key_file.exists():
            lines = key_file.read_text(encoding="utf-8", errors="replace").splitlines()
            if lines:
                key = lines[0].strip()
    if not key:
        sys.exit(
            "错误：未提供 API Key。请设置环境变量 MAAS_API_KEY，"
            "或把 Key 写入 maas_key.txt 第一行（不要把 Key 提交进 git 仓库）。"
        )
    return key


def load_dishes(limit=None, only_code=None):
    with io.open(EXPORT_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)
    dishes = data.get("dishes") or []
    if only_code:
        # 支持逗号分隔多道菜：--code MC-0082,MC-0130,MC-0131
        codes = [c.strip() for c in only_code.split(",") if c.strip()]
        by_code = {d.get("code"): d for d in dishes}
        missing = [c for c in codes if c not in by_code]
        if missing:
            sys.exit(f"错误：找不到菜式 {', '.join(missing)}")
        dishes = [by_code[c] for c in codes]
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
    ap.add_argument("--code",
                    help="只处理指定菜式，可逗号分隔多道，如 --code MC-0082,MC-0131")
    ap.add_argument("--seed", type=int, default=None, help="随机种子（默认每次随机）")
    ap.add_argument("--start",
                    help="从指定位置开始，如 --start MC-0055:step3 或 --start 55:step3"
                         "（菜式编号/序号 + 可选字段）")
    ap.add_argument("--sleep", type=float, default=1.0,
                    help="每张图完成后额外等待秒数（并发下每个线程各自等待），默认 1")
    ap.add_argument("--workers", type=int, default=4,
                    help="并发线程数，默认 4；遇 429 限流就调小，网络宽松可调大到 6~8")
    ap.add_argument("--force", action="store_true", help="覆盖已存在的文件")
    ap.add_argument("--dry-run", action="store_true",
                    help="只列出将要生成的档，不调用 API、不需要 API Key")
    args = ap.parse_args()

    print("generate_images.py 启动", flush=True)
    dishes = load_dishes(limit=args.limit, only_code=args.code)
    start_idx, start_field = resolve_start(dishes, args.start)
    if start_idx:
        dishes = dishes[start_idx:]
    DISH_DIR.mkdir(parents=True, exist_ok=True)
    STEP_DIR.mkdir(parents=True, exist_ok=True)
    FAIL_DIR.mkdir(exist_ok=True)

    total = len(dishes) * len(PROMPT_FIELDS)
    done, failed, skipped = 0, [], 0
    print(f"共 {len(dishes)} 道菜 × {len(PROMPT_FIELDS)} 张（size={args.size}, "
          f"model={args.model}, workers={args.workers}）", flush=True)
    if args.start:
        print(f"起点：{dishes[0].get('code', '?')} / {start_field or '第一张'}",
              flush=True)

    if args.dry_run:
        todo = []
        for di, dish in enumerate(dishes, 1):
            code = dish.get("code") or f"dish{di}"
            for field, out_dir, tpl in PROMPT_FIELDS:
                if di == 1 and start_field and \
                        FIELD_ORDER.index(field) < FIELD_ORDER.index(start_field):
                    continue
                if not (dish.get(field) or "").strip():
                    continue
                if (out_dir / tpl.format(code=code)).exists() and not args.force:
                    continue
                todo.append(str(out_dir.relative_to(BASE_DIR) / tpl.format(code=code)))
        print(f"[dry-run] 实际会生成 {len(todo)} 张（唔调用 API）", flush=True)
        print(f"[dry-run] 头 10 个：{', '.join(todo[:10]) or '（无）'}", flush=True)
        return

    api_key = get_api_key(args.api_key)

    # 先收集全部任务（断点跳过逻辑不变），再交给线程池并发生成
    tasks = []
    for di, dish in enumerate(dishes, 1):
        code = dish.get("code") or f"dish{di}"
        name = dish.get("name") or ""
        for field, out_dir, tpl in PROMPT_FIELDS:
            if di == 1 and start_field and \
                    FIELD_ORDER.index(field) < FIELD_ORDER.index(start_field):
                continue  # 起始菜式中，跳过起点之前的字段
            prompt = (dish.get(field) or "").strip()
            if not prompt:
                print(f"跳过 {code} {field}：缺少提示词", flush=True)
                failed.append({"code": code, "field": field, "error": "missing prompt"})
                continue
            out_path = out_dir / tpl.format(code=code)
            if out_path.exists() and not args.force:
                skipped += 1
                continue
            tasks.append((di, len(dishes), code, name, field, prompt, out_path))

    todo_count = len(tasks)
    print(f"待生成 {todo_count} 张（已存在跳过 {skipped} 张），"
          f"{args.workers} 线程并发执行", flush=True)

    lock = threading.Lock()
    progress = {"n": 0}
    t0 = time.time()

    def work(task):
        di, di_total, code, name, field, prompt, out_path = task
        err = None
        try:
            img = request_image(api_key, args.model, prompt, args.size, args.seed)
            out_path.write_bytes(img)
            ok = True
            msg = f"OK {out_path.name}  ({out_path.stat().st_size // 1024} KB)"
        except Exception as e:
            ok, err = False, str(e)
            msg = f"FAIL {code} {field}: {err}"
        if args.sleep > 0:
            time.sleep(args.sleep)  # 每线程各自限速，降低被限流概率
        with lock:
            progress["n"] += 1
            n = progress["n"]
            print(f"[{n}/{todo_count}] {code} {name} | {msg}", flush=True)
        return ok, (code, field, err)

    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futures = [pool.submit(work, t) for t in tasks]
        for fut in as_completed(futures):
            ok, info = fut.result()
            if ok:
                done += 1
            else:
                failed.append({"code": info[0], "field": info[1], "error": info[2]})

    dt = time.time() - t0
    print(f"\n完成：成功 {done}，跳过（已存在）{skipped}，失败 {len(failed)}"
          f"，用时 {dt/60:.1f} 分钟", flush=True)
    if failed:
        fail_path = FAIL_DIR / "_failed.json"
        with io.open(fail_path, "w", encoding="utf-8") as f:
            json.dump(failed, f, ensure_ascii=False, indent=2)
        print(f"失败清单已写入 {fail_path}，修正后可用 --force 补跑对应菜式")


if __name__ == "__main__":
    main()
