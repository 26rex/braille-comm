# -*- coding: utf-8 -*-
"""云端生产启动配置（gunicorn -c gunicorn_conf.py app:app）。

平台会注入 PORT 环境变量；若注入为空或缺失，则回落到 3000（发布平台默认端口）。
唔依赖 shell 展开 $PORT，避免「'' is not a valid port number」呢类启动失败。
本地开发继续用 `python app.py`（127.0.0.1:5000），唔受影响。
"""
import os

_port = (os.environ.get("PORT") or "").strip()
bind = "0.0.0.0:" + (_port if _port.isdigit() else "3000")
# 云端稳定性加固：提高并发槽位、缩短卡死 worker 的回收时间，并定期重启
# worker，避免长时间运行后进程无响应、令所有请求（含静态档）全部超时。
workers = 4
threads = 4
timeout = 60
graceful_timeout = 15
keepalive = 5
max_requests = 300
max_requests_jitter = 50
accesslog = "-"
errorlog = "-"
