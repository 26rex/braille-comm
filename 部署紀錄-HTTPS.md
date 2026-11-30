# 部署紀錄：把 1.95.153.55 開成 HTTPS（麥克風才可用）

最後更新：2026-11-30

## 為什麼要做

瀏覽器只在**安全上下文**（https 或 localhost）才會給麥克風權限。本站的語音輸入用 Web Speech
API，走 http 時按 🎤 不會有反應，所以必須讓 `https://1.95.153.55/` 直接可用。沒有域名，因此用
Let's Encrypt 的**裸 IP 憑證**（2026 年 1 月起正式簽發，只有 6 天有效期，必須自動續期）。

## 主機現況（華為雲中國站，區域 cn-southwest-2「西南-貴陽一」）

| 項目 | 值 |
| --- | --- |
| 實例 | `ecs-e985`（1c19cec4-7d53-4d0e-9b09-409d413568de） |
| 系統 | Ubuntu 24.04.4 LTS，1 vCPU / 1 GiB，40 GB |
| 公網 IP | 1.95.153.55（全動態 BGP），內網 192.168.0.128 |
| 應用目錄 | `/opt/macau-recipe-ai`（虛擬環境 `.venv`） |
| 進程 | `macau-recipe.service` → gunicorn 監聽 `127.0.0.1:8000` |
| 反向代理 | nginx 1.24.0，站點設定 `/etc/nginx/sites-available/macau-recipe` |
| 憑證 | `/etc/letsencrypt/live/1.95.153.55/`（Let's Encrypt，ECDSA，shortlived profile） |
| 線上版本 | build `20261130i`（＝ repo `main` 的 `6252352`，218 道 ＋ 186 張步驟圖） |

## 之後要更新網站時（一行）

以 GitHub `main` 為唯一來源，從本機 repo 推上去（`maas_key.txt`、`.venv`、systemd 單元不動）：

```bash
cd ~/Documents/學校/澳門風味AI食譜助手/07_華為ICT專案/huawei-ict
git pull --ff-only
rsync -azc --exclude '.git' --exclude '.venv' --exclude 'maas_key.txt' \
  --exclude '__pycache__' --exclude '*.pyc' -e "ssh -i ~/.ssh/hermes_ecs" \
  macau-recipe-ai/ root@1.95.153.55:/opt/macau-recipe-ai/
ssh -i ~/.ssh/hermes_ecs root@1.95.153.55 \
  'cd /opt/macau-recipe-ai && .venv/bin/pip -q install -r requirements.txt && systemctl restart macau-recipe'
curl -s https://1.95.153.55/api/status | head -c 200   # 看 build 有沒有變
```

部署前先備份：`ssh ... 'tar czf /root/macau-recipe-ai-$(date +%F-%H%M).tgz -C /opt --exclude=macau-recipe-ai/.venv macau-recipe-ai'`。

## 這次改了什麼

1. **安全組 `default` 新增入方向規則**：TCP 443、來源 `0.0.0.0/0`、優先權 100、描述 `https`。
   原本只放行 22 與 80，443 是丟包（連線逾時）。
2. **nginx 改成 80 → 301 → 443**，但 `/.well-known/acme-challenge/` 留在 80 直通
   （root `/var/www/html`），否則續期會被自己的跳轉擋死。
3. **certbot 5.10.0** 裝在 `/opt/certbot`（pip 虛擬環境，不裝 snap，1 GiB 記憶體較省）。
   `--ip-address 1.95.153.55 --preferred-profile shortlived` 搭配 **webroot** 驗證成功，
   續期零停機（不需要停 nginx）。
4. **自動續期**：`certbot-ip-renew.timer` 每日 03:17（±30 分鐘）執行
   `certbot renew --quiet --deploy-hook "systemctl reload nginx"`；
   `/etc/letsencrypt/renewal/1.95.153.55.conf` 內設 `renew_before_expiry = 4 days`
   （6 天憑證若用預設 30 天門檻，等於每 12 小時續一次，會撞每週重複憑證上限）。
5. 動 nginx 前的備份：`/root/macau-recipe.nginx.bak.2026-11-30-1821`、
   `/root/nginx-full-backup-2026-11-30-1821.conf`。

## 驗證方式（照抄即可）

```bash
# 80 應該 301 到 https
curl -sSI http://1.95.153.55/ | head -3

# 443 應該 200，且憑證驗證通過
curl -sSI https://1.95.153.55/ | head -3
echo | openssl s_client -connect 1.95.153.55:443 -servername 1.95.153.55 2>&1 | grep -E "Verify return code|Cipher"

# 憑證 SAN 應為 IP Address:1.95.153.55，到期日 6 天內
openssl s_client -connect 1.95.153.55:443 </dev/null 2>/dev/null | openssl x509 -noout -dates -text | grep -E "Not After|IP Address"

# 續期演練（用 staging，不會消耗額度）
/opt/certbot/bin/certbot renew --dry-run
```

伺服器上的按時續期狀態：`systemctl list-timers certbot-ip-renew.timer`、
`/opt/certbot/bin/certbot certificates`。

## 已知限制

- **憑證綁死 1.95.153.55**。若換彈性公網 IP，憑證立即失效，要重簽並改
  `/etc/nginx/sites-available/macau-recipe` 的兩行路徑。
- **6 天有效期**：續期連續失敗 2 天，網站就會憑證過期。發現瀏覽器跳「不安全」時，
  先看 `journalctl -u certbot-ip-renew.service -n 40`。
- **HTTPS 只是前提，語音仍需要 Chrome + 連得上 Google**：Web Speech API 把音訊送到 Google
  識別，示範機要用 Chrome（Safari 在 iOS 上雖支援，但用的是 Apple 的識別服務，表現不同），
  首次要在網址列左邊的權限圖示允許麥克風。

## 回滾

```bash
cp -a /root/macau-recipe.nginx.bak.2026-11-30-1821 /etc/nginx/sites-available/macau-recipe
nginx -t && systemctl reload nginx
# 需要連安全組一併收回時：控制台把 TCP 443 那條規則刪除
```
