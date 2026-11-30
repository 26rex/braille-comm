# -*- coding: utf-8 -*-
"""华为云 ECS 专用 Gunicorn 配置（1 vCPU / 1 GiB 内存）。

与云端发布用的 gunicorn_conf.py 不同：
  * 只开 1 个 worker + 2 条线程，避免 1 GiB 内存被多 worker 撑爆；
  * 绑在 127.0.0.1:8000，由 Nginx 反向代理对外，不直接暴露端口；
  * 不读取 PORT 环境变量，ECS 上无需注入任何端口变量。

启动方式：gunicorn -c deploy/gunicorn_ecs.conf.py app:app
"""
bind = "127.0.0.1:8000"
workers = 1
threads = 2
timeout = 60
graceful_timeout = 15
keepalive = 5
max_requests = 300
max_requests_jitter = 50
accesslog = "-"
errorlog = "-"
