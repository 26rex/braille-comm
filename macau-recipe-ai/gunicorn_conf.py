# -*- coding: utf-8 -*-
"""云端生产启动配置（gunicorn -c gunicorn_conf.py app:app）。

平台会注入 PORT 环境变量；若注入为空或缺失，则回落到 3000（发布平台默认端口）。
唔依赖 shell 展开 $PORT，避免「'' is not a valid port number」呢类启动失败。
本地开发继续用 `python app.py`（127.0.0.1:5000），唔受影响。
"""
import os

_port = (os.environ.get("PORT") or "").strip()
bind = "0.0.0.0:" + (_port if _port.isdigit() else "3000")
workers = 2
threads = 2
timeout = 120
accesslog = "-"
errorlog = "-"
