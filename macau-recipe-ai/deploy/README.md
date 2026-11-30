# deploy/ —— 华为云 ECS 部署文件

本目录用于把网站部署到**华为云 ECS（Ubuntu 22.04）**，与原有云端发布方式互不干扰，
`gunicorn_conf.py`、`Procfile`、`render.yaml` 等原文件未被改动。

| 文件 | 用途 |
| --- | --- |
| `gunicorn_ecs.conf.py` | 1 vCPU / 1 GiB 专用：1 worker + 2 线程，绑 127.0.0.1:8000 |
| `nginx-macau.conf` | Nginx 站点模板，80 端口反代 Gunicorn，静态图直出 |
| `macau-recipe.service` | systemd 单元模板，开机自启、崩溃自动重启 |
| `setup_ecs.sh` | 一键安装依赖 + 配 swap + 写服务 + 起 Nginx |
| `部署操作清单.md` | **给用户看的完整步骤**（从上传压缩包到验证） |

## 一键部署

```bash
cd /opt/macau-recipe-ai
sudo bash deploy/setup_ecs.sh
```

## 设计约束

- **Key 不进包**：`maas_key.txt` 需单独传到服务器并 `chmod 600`；打包脚本会排除它。
- **不设 MaaS 环境变量**：`MaaS_API_KEY` / `MaaS_MODEL` / `MaaS_API_URL` 优先级高于
  `maas_key.txt`，ECS 上保持未设置，代码才会读取华为云 MaaS 配置。
- **低内存**：单 worker，另配 2G swap，避免 AI 长请求时被 OOM killer 杀掉。
- **前端资源版本** `?v=20261130f` 与 `app.py` 的 `build` 一致，勿单独改前端。
