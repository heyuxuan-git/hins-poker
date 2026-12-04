# hin's poker · 阿云部署手册（零基础）

目标：一台阿里云服务器上同时跑 **网页** 和 **联机房间服务**，朋友打开一条链接就能建房。

最终开黑链接形如：

```text
https://你的域名
```

联机地址自动是：

```text
wss://你的域名/ws
```

---

## 你将得到什么

| 组件 | 作用 |
|------|------|
| 阿里云轻量/ECS | 一台常开 Linux 机器 |
| Nginx | 对外提供网页 + 把 `/ws` 转给房间服务 |
| Node.js `server/index.js` | 房间码、进出桌、消息转发 |
| HTTPS 证书 | 手机浏览器/PWA 需要，也是 `wss` 的前提 |

单机练习不依赖服务器；**只有「创建/加入房间」需要下面这套。**

---

## 第 0 步 · 准备清单

- [ ] 阿里云账号（可支付宝充值）
- [ ] 一张能付款的卡/支付宝（买服务器用）
- [ ] （建议）一个域名，已实名
- [ ] 电脑能开终端（macOS 自带「终端」；Windows 用 PowerShell 或 Termius 等 SSH 工具）
- [ ] 本项目代码在 GitHub：`heyuxuan-git/hins-poker`

---

## 第 1 步 · 购买服务器（约 5–10 分钟）

1. 打开 [阿里云官网](https://www.aliyun.com) → 登录。
2. 搜索 **「轻量应用服务器」**（比 ECS 更适合新手，面板简单）。
3. 点 **「立即购买」**，按下面选：

| 配置项 | 选择 |
|--------|------|
| 地域 | **华东1（杭州）** 或 **华东2（上海）**（国内朋友延迟低） |
| 实例规格 | **2核2G** 或 **2核4G**（最低 2G 内存即可） |
| 镜像 | **系统镜像 → Ubuntu 22.04 64位**（或 24.04） |
| 购买时长 | 按需：先买 **1 个月** 试通，再续费 |
| 带宽 | **3–5 Mbps** 起步够用 |
| 名称 | 随便，如 `hins-poker` |

4. 支付完成。
5. 在控制台 **「轻量应用服务器」→ 实例列表** 里能看到机器：
   - **公网 IP**（记下来，后面要用）
   - **设置密码** 或 **密钥**：若未设密码，点 **「重置密码」** 设一个强密码并记住。

> 也可以用 ECS，流程类似：买 Ubuntu、开安全组 22/80/443。

---

## 第 2 步 · 域名（强烈建议）

### 2.1 购买与解析

1. 阿里云搜索 **「域名注册」**，买一个（如 `yourpoker.com`）。
2. 按提示完成 **实名认证**（国内域名必须）。
3. **云解析 DNS** → 添加记录：

| 记录类型 | 主机记录 | 记录值 |
|----------|----------|--------|
| A | `@` | 你的公网 IP |
| A | `www` | 你的公网 IP |

4. 等待几分钟到几小时生效（`ping 你的域名` 能通即可）。

### 2.2 没有域名怎么办

可以先用 `http://公网IP` + `ws://IP:8787` 联机，但：

- 手机浏览器可能拦非安全 WebSocket  
- 体验差、链接不专业  

**建议：买域名再部署 HTTPS。**

---

## 第 3 步 · 安全组 / 防火墙

轻量服务器控制台 → 你的实例 → **「防火墙」**（ECS 是「安全组」）：

| 端口 | 协议 | 来源 | 用途 |
|------|------|------|------|
| 22 | TCP | 你的 IP 或 0.0.0.0/0 | SSH |
| 80 | TCP | 0.0.0.0/0 | 网页 HTTP |
| 443 | TCP | 0.0.0.0/0 | 网页 HTTPS / WSS |

**不要**长期对公网开放 `8787`（房间服务只给本机 Nginx 用）。

---

## 第 4 步 · 连上服务器（SSH）

### macOS / Linux

```bash
ssh root@你的公网IP
```

输入第 1 步设置的密码（输入时不显示字符，输完回车）。

### Windows

- 用 **Termius**、**Xshell**，或 PowerShell：

```powershell
ssh root@你的公网IP
```

看到 `root@...:~#` 即成功。

---

## 第 5 步 · 初始化环境（复制粘贴整段）

在 SSH 里逐段粘贴执行：

```bash
# 更新系统
apt update && apt upgrade -y

# 安装 Node 20、Nginx、Git、证书工具
apt install -y nginx git curl ufw

curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs

node -v    # 应显示 v20.x
nginx -v   # 应显示 nginx version
```

若 Nodesource 脚本太慢，可改用：

```bash
apt install -y nodejs npm   # Ubuntu 自带版本通常 ≥18，本项目可用
node -v
```

---

## 第 6 步 · 拉代码并安装依赖

```bash
cd /opt
git clone https://github.com/heyuxuan-git/hins-poker.git
cd hins-poker
npm install
```

若 GitHub 拉取失败，在电脑上打包上传亦可：

```bash
# 在你电脑项目目录
tar -czf hins-poker.tar.gz --exclude node_modules --exclude .git .
scp hins-poker.tar.gz root@你的公网IP:/opt/
```

服务器上：

```bash
cd /opt && tar -xzf hins-poker.tar.gz && cd hins-poker && npm install
```

---

## 第 7 步 · 房间服务常驻（systemd）

```bash
cat > /etc/systemd/system/hins-poker.service <<'EOF'
[Unit]
Description=hin's poker WebSocket room server
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/hins-poker
Environment=PORT=8787
ExecStart=/usr/bin/node server/index.js
Restart=always
RestartSec=3
User=root

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable hins-poker
systemctl start hins-poker
systemctl status hins-poker --no-pager
```

健康检查：

```bash
curl -s http://127.0.0.1:8787/health
# 期望：{"ok":true,"rooms":0}
```

---

## 第 8 步 · 网页目录 + Nginx

### 8.1 放静态文件

```bash
mkdir -p /var/www/hins-poker
cp -a /opt/hins-poker/. /var/www/hins-poker/
# 排除服务器目录也可以，但全拷最省事
chown -R www-data:www-data /var/www/hins-poker
```

以后更新网页（见第 11 步）就是覆盖 `/var/www/hins-poker`。

### 8.2 Nginx 配置

```bash
cat > /etc/nginx/sites-available/hins-poker <<'EOF'
server {
    listen 80;
    server_name 你的域名;   # ← 改成 yourpoker.com；没有域名就写公网IP

    root /var/www/hins-poker;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    # 联机 WebSocket → 本机 8787
    location /ws {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    location = /health {
        proxy_pass http://127.0.0.1:8787/health;
    }
}
EOF

ln -sf /etc/nginx/sites-available/hins-poker /etc/nginx/sites-enabled/hins-poker
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
```

把配置里的 `你的域名` 改成真实域名（或公网 IP）。

---

## 第 9 步 · HTTPS（手机 + wss 必需）

### 方法 A：certbot（推荐）

```bash
apt install -y certbot python3-certbot-nginx
certbot --nginx -d 你的域名 -d www.你的域名
# 按提示填邮箱、同意条款；选 redirect → 自动 80→443
```

### 方法 B：阿里云免费证书

1. 控制台 → **数字证书管理服务** → 免费证书 → 申请 `你的域名`
2. 按 DNS 验证（在云解析加 TXT）
3. 下载 **Nginx 格式** 证书到服务器：
   ```bash
   mkdir -p /etc/nginx/ssl
   # 用 scp 把 .pem / .key 传到 /etc/nginx/ssl/
   ```
4. 在 Nginx `server` 块中增加：

```nginx
    listen 443 ssl http2;
    server_name 你的域名;
    ssl_certificate     /etc/nginx/ssl/你的域名.pem;
    ssl_certificate_key /etc/nginx/ssl/你的域名.key;
```

5. `nginx -t && systemctl reload nginx`

验证：

```bash
curl -I https://你的域名
# HTTP/2 200 即成功
```

---

## 第 10 步 · 开机自启 + 防火墙

```bash
systemctl enable nginx hins-poker
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
ufw status
```

（阿里云控制台防火墙也要放行 80/443，两边都有才通。）

---

## 第 11 步 · 以后如何更新版本

### 只更新网页

服务器上：

```bash
cd /opt/hins-poker
git pull origin main
npm install   # 依赖有变时
cp -a . /var/www/hins-poker/
# 浏览器强刷；PWA 需删图标重装才会换 status-bar 等 meta
```

或在你电脑打包覆盖 `/var/www/hins-poker`。

### 只更新联机服务

```bash
cd /opt/hins-poker
git pull origin main
systemctl restart hins-poker
curl -s http://127.0.0.1:8787/health
```

---

## 第 12 步 · 验证（全部做完后）

在电脑浏览器打开：

1. `https://你的域名` → 应出现 **hin's poker** 大厅（v7.x）
2. 大厅切到 **「房间」** → 创建房间 → 得到 6 位房号  
3. 手机用流量（不要用和电脑同一 Wi-Fi 假装外网）打开同一链接 → 加入房间  
4. 双方能进同一桌、能发牌 → **成功**

联机链接（自动带服务器）：

```text
https://你的域名
```

大厅里创建后，把 **邀请链接**（含 `?ws=` 和 `#room=`）发给朋友亦可。

---

## 第 13 步 · 日常运维备忘

| 操作 | 命令 |
|------|------|
| 看房间服务日志 | `journalctl -u hins-poker -f` |
| 重启房间服务 | `systemctl restart hins-poker` |
| 重启网页 | `systemctl reload nginx` |
| 看 Nginx 错误 | `tail -f /var/log/nginx/error.log` |
| 磁盘清理 | `apt autoremove -y` |

**安全建议：**

- SSH 密钥登录优于纯密码  
- 不要把 `8787` 暴露到公网  
- 阿里云控制台开启 **安全告警 / 基础防护**

---

## 常见问题

**1. 手机能开网页，创建房间一直转圈**  
- `curl https://你的域名/health` 是否 `ok:true`  
- Nginx 是否配了 `/ws` 反代  
- 证书是否有效（地址必须是 `https://`，联机才会用 `wss://`）

**2. 页面是旧版本**  
- 确认已 `cp` 到 `/var/www/hins-poker`  
- 手机强刷；PWA 删图标重装  

**3. `git clone` 超时**  
- 用电脑下载 zip → `scp` 上传（见第 6 步）

**4. 服务器重启后全挂**  
- 已 `systemctl enable` 则会自启：`systemctl status nginx hins-poker`

**5. 想只更新前端、不动房间服务**  
- 只同步静态目录即可，不必 `restart hins-poker`

---

## 架构一览

```text
玩家浏览器
    │  HTTPS
    ▼
Nginx :443
    ├─ 静态文件  /var/www/hins-poker
    └─ /ws  ──►  Node :8787 (server/index.js)
                      │
                      └─ 房间码 / 座位 / 消息广播
```

---

## 费用参考（以官网标价为准）

| 项目 | 大约 |
|------|------|
| 轻量 2核2G | 常见活动价几十元/月～百元级/年 |
| 域名 | 约 ¥10–60/年（后缀而定） |
| 免费 SSL（certbot） | ¥0 |
| 流量 | 轻量套餐一般含流量包，打牌消耗极低 |

---

## 完成后你只需要记住

1. 游戏地址：`https://你的域名`  
2. 更新网页：服务器上 `git pull` + 拷到 `/var/www/hins-poker`  
3. 服务挂了：`systemctl restart hins-poker nginx`  

朋友无需安装任何东西，浏览器打开链接 → 房间 → 创建/加入即可。
