# 澳门风味 · 传统美食食谱 AI

> 讲一句「我想做 6 个葡式蛋挞」，就给你**精确到克**、有传统做法与安全提醒的食谱。
> 218 道澳门传统菜 · 全繁体（港澳书面语）· 手机 / 平板 / 电脑皆可用。

| 项目 | 内容 |
| --- | --- |
| 线上演示 | <https://macau-recipe-ai.app.workbuddy.host/?sharecode=DP6YGFGVGZ> |
| 源码仓库 | <https://github.com/26rex/huawei-ict>（代码在 `macau-recipe-ai/` 子目录） |
| 当前版本 | `20261130i` · 218 道菜 · 编号 `MC-0001` ～ `MC-0218` |
| 后端 | Python 3 + Flask + gunicorn + requests |
| 前端 | 原生 HTML / CSS / JavaScript，无框架、无需构建 |
| 运行期 AI | 华为云 MaaS `openpangu-2.1-pro`（文本润色 / 库外生成）· `qwen-image`（菜品图 / 步骤图生成） |
| 界面语言 | 繁体中文（港澳书面语），兼容简体与粤语语音输入 |
| 开源许可证 | MIT，见 [`LICENSE`](LICENSE) |

> ⚠️ 仓库内 `比赛提交说明.md` 为**早期版本记录**（179 道菜，部分表述已过时），
> 最新事实一律以本 README 与《方案书》为准。

---

## 一、作品要解决的真实问题

想在家复刻一道澳门传统菜时，常见三种挫败：

1. **网上食谱不准确或根本找不到**——澳门土生葡菜、地道茶餐厅菜与手信，很多只在口头相传或零散游记里，搜到的版本互相矛盾；
2. **份量含糊**——「盐适量」「糖少许」，想做 6 个蛋挞却只查到 12 个的配方；
3. **通用 AI 会编**——直接问大模型，克数常是编的，还会杜撰「传统做法」与历史渊源；菜名不在工具菜库里时更只会回一句「我不会」。

于是我们做了一个**「说人话就出精准食谱」的 AI 助手**：库内配方由数据表确定性换算，传统做法人工核对；库外食物不拒答，而是先给一份**澳门本地做法**、再给一份**普通做法**；用户说手里有什么食材，就只推荐食材表里真的用到它的菜。

## 二、功能一览

| 能力 | 说明 |
| --- | --- |
| 218 道标准配方 | 六大类，人工核对克数、传统做法与四类安全提醒；份量 1～200 按数据表确定性换算，克数不交给模型自由生成 |
| 点名即出食谱 | 支持菜名、港澳别名、唯一编号 `MC-0082`、`编号 1`、`1 号`、句中带份量 |
| 库外食物「双做法」 | 任何食物（如「甜甜圈」）一律不拒答：① 澳门本地做法（优先，借目录内最接近的传统菜作骨架，如 MC-0048 鸡蛋仔）② 普通做法；附「查看完整传统食谱」按钮 |
| 按现有食材推荐 | `ingredient_recommend.py` 先抽出食材，逐道核对**食材表**只挑真正用到的菜，卡片标明「✅ 用到：鸡腿肉」；含 🎤 语音错字纠正（「肌肉 → 鸡肉」）；零命中时老实说明、不随机乱推 |
| 笔画目录 | `catalog_index.py` 内置 159 字笔画表，按菜名逐字笔画排序分配 MC 编号；可按笔画 / 编号 / 菜名排序、分页、查 `12画` |
| 话题守门 | 无关问题（天气、算术）温柔拒绝并给出可用建议，不硬生成食谱 |
| 交互体验 | 逐字打字机输出、食谱卡逐段浮现、语音输入（按一下开始、讲完再按一下停止）、语音播报与每条消息重播 |
| 响应式 | 390 / 820 / 1024+ 三档断点，`dvh`、`safe-area`、16px 输入防 iOS 缩放、目录弹层手机全屏 |
| 全站繁体 | 输入繁→简归一、输出简→港澳繁体（`@app.after_request`），并保护「竹昇麵／乾炒牛河／里斯本」等港澳用词与专名 |
| 安全 | API Key 只存后端、前端零 Key；防提示词注入；每张卡含过敏原、食材、火候器具、特殊人群四类提醒 |
| 失败降级 | 无 Key / 模型调用失败时自动回落本地推导并明确标注「估算」，作品永不崩溃 |

## 三、技术架构

```
浏览器（Azulejo 蓝白瓷砖聊天页 · 原生 JS）
   │  POST /api/chat {message}
   ▼
Flask 服务端 app.py
   ├─ i18n.to_simplified()          输入归一：繁体 / 粤语错字 → 简体
   ├─ 意图分流
   │    ├─ 点名 / 编号   → parse_user_request() → recipes*.py → 确定性份量换算
   │    ├─ 食材推荐     → ingredient_recommend.py → 逐道核对食材表
   │    ├─ 库外菜       → ai_recipe_search.py → 检索最相似传统菜 + 双做法生成
   │    └─ 无关问题     → 温柔拒绝 + 真实菜式推荐卡
   ├─ 有 Key：华为云 MaaS OpenAI 兼容接口（openpangu-2.1-pro）
   ├─ 无 Key：本地数据表推导（醒目标注为估算）
   └─ @app.after_request → i18n.convert_obj() 全量输出转港澳繁体
```

- **确定性 + 生成式双轨**：库内克数与传统做法不经过模型；模型只负责库外菜生成、食物问答与文案，从根源避免「AI 编克数」。
- **检索增强**：库外菜先从 218 道菜谱库检索最相似参考配方作上下文，参考菜名公开列在卡片上，过程可解释、可复现；不调用任何第三方搜索引擎。
- **简繁转换零依赖**：`i18n.py` + 内嵌 `zhconv/` 词表，云端无需额外 pip 安装。
- **前端零框架**：`static/` 三件套直接由 Flask 提供，无 npm、无构建步骤。

## 四、主要接口

| 接口 | 说明 |
| --- | --- |
| `GET /` | 网页首页（`lang="zh-HK"`） |
| `GET /api/status` | 运行状态、菜谱总数、当前模式、模型与接口地址 |
| `GET /api/catalog?q=&page=&size=&sort=` | 笔画目录：菜名 / 编号 / 首字笔画查询与分页 |
| `POST /api/chat` | 对话入口；返回 `type = recipe / recommend / guide`，食谱含 `sections`（双做法）、`macau_ref`、`search_meta` |
| `POST /api/config_key` | 运行时设置 Key（只存后端，前端不回显） |

## 五、本机运行（作品可复现）

```bash
cd macau-recipe-ai
python -m pip install -r requirements.txt
python app.py
# 浏览器打开 http://127.0.0.1:5000
```

Windows 用户可直接双击 `start.bat`（首次自动安装依赖）。**无需 API Key 也能完整演示**：
218 道库内菜、目录、份量换算、双做法、食材推荐、语音与响应式全部可用。

## 六、配置 AI Key（真实 AI 模式）

优先级：**环境变量 > `maas_key.txt` > 内置默认值**；改文件或在网页点「🔑 设置 Key」即时生效，无需重启。

```bash
export MaaS_API_KEY="你的Key"
export MaaS_MODEL="openpangu-2.1-pro"
export MaaS_API_URL="https://api.modelarts-maas.com/openai/v1/chat/completions"
```

或新建 `maas_key.txt`（三行，已由 `.gitignore` 排除，**切勿提交**）：

```
你的Key
openpangu-2.1-pro
https://api.modelarts-maas.com/openai/v1/chat/completions
```

**关于华为云 MaaS 的说明**：本项目核心 AI 基于华为云 MaaS 实现，采用 OpenAI 兼容接口（Bearer API Key 鉴权）。文本对话使用 `openpangu-2.1-pro` 负责步骤润色、温馨提示与目录外菜式生成；菜品图与步骤图使用 `qwen-image`（同为华为云 MaaS 模型）生成。接口地址、模型切换、RAG 与降级逻辑均已实现，`华为云MaaS接入指南.md` 与 `render.yaml` 完整保留。线上 `/api/status` 显示 `mode: maas`、`maas_configured: true`，可验证真实调用。无任何 Key 时系统自动降级为本地演示模式，标准配方与份量换算仍完整可用。

## 七、云端部署

```bash
gunicorn -c gunicorn_conf.py app:app   # 自动读 PORT；平台注入空值时回落 3000
```

- `requirements.txt`：Flask / requests / gunicorn
- `render.yaml`：Render Blueprint，连 GitHub 后 push 到 `main` 自动部署；`MaaS_API_KEY` 用 `sync: false`，须在后台 Environment 手填
- 线上以华为云 ECS 部署（HTTPS），已配置 MaaS Key 并运行于真实 AI 模式（`/api/status` 可验证 `mode: maas`）。Key 仅存服务器环境变量，不写入仓库、前端或源码包；页面「🔑 设置 Key」可供评委临时体验。

## 八、测试

```bash
python tests/smoke_test.py        # 19 个用例，产出 tests/test_results.json
```

覆盖：库内点名 / 编号寻址 / 港澳繁体用字 / 笔画目录 / 库外双做法与别名 / 指定份量 / 食材推荐与错字纠正 / 零命中降级 / 无关问题守门 / 一般推荐卡 / 防提示词注入 / 健康检查 / 真实 AI 链路 / 前端零 Key。
最近一次执行（2026-11-29）：**19 / 19 PASS**，逐条结果见《方案书》测试记录表与 `tests/test_results.json`。

## 九、目录结构

```
macau-recipe-ai/
├── app.py                     Flask 入口、意图分流、份量换算、繁体输出
├── ai_recipe_search.py        库外菜：相似配方检索 + 双做法生成 + 本地兜底
├── ingredient_recommend.py    食材识别、逐道核对食材表、结构化推荐
├── catalog_index.py           笔画表、逐字笔画排序、MC 编号与查询
├── i18n.py / zhconv/          简繁转换（输入归一 + 输出转港澳繁体）
├── recipes.py                 基础配方、合并逻辑、份量换算
├── recipes_*.py               218 道菜谱数据，按六大类分档（保持简体以保编号/笔画/别名匹配）
├── recipe_enrich.py           传统做法与四类安全提醒
├── recipe_generator.py        本地推导兜底数据表
├── static/                    index.html / app.js / style.css（Azulejo 主题）
├── tests/                     smoke_test.py + test_results.json
├── requirements.txt / Procfile / gunicorn_conf.py / render.yaml
├── start.bat / 设置APIKey.bat
├── README.md                  本说明
├── LICENSE                    MIT 开源许可证
├── 【先看我】使用说明.txt      开箱即用步骤
├── 部署上线指引.md             云端部署步骤
├── 华为云MaaS接入指南.md        MaaS Key 申请与切换（备用）
└── 比赛提交说明.md             早期版本记录（部分内容已过时，见本文件顶部提示）
```

## 十、引用与出处

- **菜谱内容**：为依据公开的澳门土生葡菜、粤菜、茶餐厅与手信饮食文化资料整理、换算与核对的**编辑性汇编**；克数、份量与步骤为团队设定，非对任何单一来源的逐字复制。葡挞由 Andrew Stow 引入澳门等背景属公开史料。
- **简繁转换**：`zhconv/` 为内嵌开源词表，依其原项目随附授权使用。
- **界面素材**：Azulejo 蓝白瓷砖纹样由本项目以 CSS 自行绘制；图标均为系统 emoji；未使用第三方图片素材。
- **浏览器能力**：语音输入 `SpeechRecognition`、语音播报 `speechSynthesis` 均为浏览器原生 API，无第三方 SDK。
- **模型服务**：华为云 MaaS `openpangu-2.1-pro`（文本）与 `qwen-image`（图像生成），均通过 OpenAI 兼容接口调用；规格见官方控制台与接入指南。

## 十一、AI 工具使用声明（如实说明）

1. **开发辅助**：使用华为云 CodeArts IDE（码道）及 WorkBuddy / CodeBuddy AI 助手辅助编写、重构代码，生成文档、测试用例与截图验证脚本；所有产出均经团队人工审阅并实际运行验证。
2. **运行期 AI**：华为云 MaaS `openpangu-2.1-pro` 用于步骤润色、温馨提示、目录外菜式生成与食物问答，`qwen-image` 用于菜品图与步骤图生成；**218 道库内标准配方的克数与传统做法为人工整理，不由模型生成**。
3. **不夸大**：无 Key 时系统明确标示「演示模式 · 标准配方」，AI 生成结果一律标注「估算／请按实际核对」；不把估算冒充人工核对配方，不编造传统渊源。
4. **密钥合规**：API Key 仅存服务端，前端源码、接口响应、GitHub 仓库与源码压缩包均不含真实 Key（`tests/smoke_test.py` 有静态扫描用例）。

## 十二、团队与协作

| GitHub 账号 | 角色 |
| --- | --- |
| [@26rex](https://github.com/26rex) | 仓库管理员，统筹与提交 |
| [@cyrussun2010](https://github.com/cyrussun2010) | 协作者（write） |
| [@tii0709ry-beep](https://github.com/tii0709ry-beep) | 协作者（write） |

约定：改动前先 `git pull`；每次代码修改均 commit + push 到 `main`；决策与里程碑记在仓库 `進度.md`；密钥文件由 `.gitignore` 排除。

## 十三、许可证与免责

- 代码以 **MIT License** 开放，全文见 `LICENSE`。
- 食谱内容仅供学习与比赛展示参考；实际下厨请自行核对食材新鲜度、过敏原、生熟分开与彻底煮熟，孕妇、长者、儿童及慢性病患者请酌量。

## 十四、已知限制

- 线上已配置华为云 MaaS Key 并运行真实 AI 模式；未配置 Key 的环境会自动降级为本地推导（已标注估算），功能仍完整可用。
- 步骤图目前覆盖 62 道菜（186 张，每道 3 张），其余菜式持续补齐中。
- 语音输入依赖浏览器对 Web Speech API 的支持（Chrome / Edge 体验最佳）。
- 菜谱库为团队整理，不宣称涵盖所有澳门传统菜式；新派创作类已明确标注，不冒充传统。
