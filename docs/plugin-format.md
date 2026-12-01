# 插件格式（plugin.json，第 1 版）

一个插件就是一个文件夹。桌宠在 设置 → 扩展 → 插件市场 里可以：

- **从文件夹安装**：选中插件文件夹；
- **从 GitHub 安装**：贴仓库链接 `https://github.com/作者/仓库`，仓库里有多个插件时贴文件夹链接 `https://github.com/作者/仓库/tree/main/插件文件夹`。

装好的插件放在桌宠数据目录的 `plugins/<id>/` 下。重装同一个 id 会覆盖，上一个版本留在 `plugins/.previous/<id>/`。

## 三种插件

| kind | 是什么 | 文件夹里要有 |
|---|---|---|
| `skill` | 技能：一份写给角色看的说明（怎么教画画、怎么写周报……），不运行代码 | `SKILL.md` |
| `mcp` | 工具服务器：一个 [MCP](https://modelcontextprotocol.io) 程序，任何语言都可以写，角色通过它调用工具 | 启动它需要的文件 |
| `api` | API 工具：只调用一个网上公开接口（天气、翻译、搜索……），用数据写成，不运行任何程序；角色在聊天里就能做 | 只要 `plugin.json` |

**只有 `SKILL.md`、没有 `plugin.json` 的文件夹也能直接装**（为 Claude Code 等工具写的技能原样可用）：名字和说明取自 SKILL.md 开头的 `name` / `description`。

## plugin.json

```json
{
  "id": "drawing-teacher",
  "name": "绘画老师",
  "version": "1.0.0",
  "description": "二次元 + 韩系半厚涂的绘画老师：规划、讲解、布置作业、批改。",
  "author": "你的名字",
  "kind": "skill",
  "skill": { "file": "SKILL.md" },
  "permissions": ["read-instructions"],
  "useWhen": "用户想学画画、发来自己的画、问画画问题时。",
  "examples": ["帮我看看这张画", "这周练什么"],
  "troubleshooting": ["批改很笼统：在设置里换一个更好的视觉模型。"]
}
```

MCP 插件把 `skill` 换成 `mcp`：

```json
{
  "id": "weather-tool",
  "name": "天气工具",
  "version": "1.0.0",
  "description": "查询任意城市的天气和预报。",
  "kind": "mcp",
  "mcp": { "command": "node", "args": ["server.js"], "env": {} },
  "permissions": ["network"],
  "requires": [{ "name": "Node.js 20 或更新", "install": "https://nodejs.org" }],
  "setup": ["在插件文件夹里运行一次 npm install。"]
}
```

在线服务用 `"mcp": { "url": "https://…" }`。`command` 在插件文件夹里运行。

## 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 小写字母、数字、`.` `-` `_`，2～63 个字符，全局唯一 |
| `name` | 是 | 显示的名字 |
| `description` | 是 | 一句话说明，用户能看懂 |
| `kind` | 是 | `skill` 或 `mcp` |
| `version` | 否 | 版本号，默认 `0.1.0` |
| `author`、`homepage` | 否 | 作者、主页 |
| `skill.file` | 否 | 技能说明文件，默认 `SKILL.md` |
| `mcp.command` / `mcp.args` / `mcp.env` / `mcp.url` | mcp 二选一 | 启动命令及参数、环境变量；或在线服务地址 |
| `permissions` | 否 | 见下表；不写时技能为 `read-instructions`，MCP 为 `run-program` |
| `requires` | 否 | 需要先装好的东西：`[{ "name": "…", "install": "下载地址或做法" }]` |
| `setup` | 否 | 设置步骤，一条一步 |
| `useWhen` | 否 | 什么时候适合用（角色推荐插件时读这一句） |
| `examples` | 否 | 用户可以怎么说 |
| `troubleshooting` | 否 | 常见问题和解决办法（角色帮用户排错时读） |

权限（安装前会给用户看）：

| 权限 | 意思 |
|---|---|
| `read-instructions` | 只读说明 |
| `run-program` | 在电脑上运行程序 |
| `network` | 联网 |
| `send-messages` | 替用户发消息 |
| `credentials` | 使用账号或密钥 |
| `change-computer` | 改动电脑 |

## 插件自己的设置（settings）

插件可以声明几项设置，用户在插件页面里改，也可以直接跟角色说（“天气默认查北京”），角色会找到并改好：

```json
"settings": [
  { "key": "city", "label": "默认城市", "kind": "text", "default": "上海", "env": "WEATHER_CITY",
    "forModel": "没说城市时查哪里（“默认查北京”）" },
  { "key": "unit", "label": "温度单位", "kind": "choice", "env": "WEATHER_UNIT",
    "choices": [{ "value": "c", "label": "摄氏" }, { "value": "f", "label": "华氏" }] },
  { "key": "days", "label": "预报天数", "kind": "number", "range": { "min": 1, "max": 7 }, "default": 3 }
]
```

| 字段 | 说明 |
|---|---|
| `key` | 英文字母开头，字母、数字、下划线 |
| `label` | 显示的名字 |
| `kind` | `boolean`（开关）、`choice`（几选一，配 `choices`）、`number`（数字，可配 `range`）、`text`（一段文字，最多 200 字） |
| `default` | 默认值 |
| `forModel` | 写给角色看：这项管什么、用户会怎么说 |
| `risk` | `personal`（默认，角色直接改）或 `change`（会改变插件行为的，角色改之前先问用户） |
| `env` | 只对 MCP 插件：把值作为这个环境变量传给你的程序，改了以后程序会自动重启 |

技能插件读不到环境变量，值会以“用户的设置：…”附在 SKILL.md 后面交给角色。

**不能放密钥、令牌、密码**：名字里带 key / token / secret / password / 密钥 / 令牌 / 密码 的设置会被丢掉。需要密钥的插件请在 `setup` 里写清楚用户自己在哪里填（`api` 插件用下面的 `secrets`）。

## API 工具插件（kind: api，2026-11-21）

只调用网上公开接口的工具，不用写代码。请求由桌宠的主进程发出：只能访问 `baseUrl` 这一个 https 地址（不能是本机或局域网），不跟随跳转，15 秒超时，回答最多取 1 MB、给角色看前 6000 字。

```json
{
  "id": "weather-cn", "kind": "api", "name": "天气查询", "description": "查城市天气", "version": "0.1.0",
  "useWhen": "用户问天气时",
  "basedOn": { "name": "dsh-weather", "url": "https://www.npmjs.com/package/dsh-weather", "license": "MIT" },
  "api": {
    "baseUrl": "https://api.example.com/v1",
    "secrets": [{ "key": "apiKey", "label": "API Key", "getUrl": "https://example.com/keys", "help": "注册后在控制台复制" }],
    "auth": { "in": "header", "name": "Authorization", "value": "Bearer {{secret.apiKey}}" },
    "tools": [{
      "name": "now", "description": "查一个城市的实时天气", "method": "GET",
      "path": "/weather/{{city}}", "query": { "lang": "zh" },
      "args": [{ "key": "city", "description": "城市名", "required": true, "type": "string" }],
      "pick": "data.current"
    }]
  }
}
```

| 字段 | 说明 |
|---|---|
| `baseUrl` | https 地址；所有调用都留在这个主机和路径下 |
| `tools[].name` | 小写英文、数字、下划线；最多 20 个工具 |
| `tools[].method` | `GET`（默认）或 `POST`；POST 的工具角色每次调用前先问用户 |
| `tools[].path` / `query` / `headers` / `body` | `{{参数名}}` 换成调用时的参数（接口文档常见的 `{city}` 也认）；path 里的值会被转义；body 里整段是 `"{{n}}"` 时保留数字 / 布尔类型 |
| `tools[].args` | 参数：`key`、`description`、`required`、`type`（string / number / boolean） |
| `tools[].pick` | 只取回答里的这一部分（`a.b.0.c`），省得角色读一大堆 |
| `secrets` | 要用户填的密钥：名字、去哪申请（`getUrl`）。用户在插件页面的**密钥框**里填，加密保存在本机，角色看不到，不会随插件发布 |
| `auth` | 密钥放哪：请求头（`in: header`）或网址参数（`in: query`）；`value` 里只能用 `{{secret.名字}}`。密钥不能出现在 path、query、body 里 |
| `basedOn` | 照着谁的插件做的（例如 DeepSeek Harness 插件）：名字、链接、原许可证，显示在插件页和审核页 |

权限自动定为“联网”（有 `secrets` 时加“使用账号或密钥”），写别的也会被改正。卸载插件时它的密钥一起删除。

## 装好以后

- 插件默认只对**安装时选中的角色**开启（技能），或对所有角色开启（MCP）；每个角色可以单独开关。
- 角色能读到 `description`、`useWhen`、`examples`、`setup`、`troubleshooting`，用来向用户介绍插件、带着用户设置、帮用户排错。
- 安装不会运行插件里的任何代码；MCP 插件在角色第一次调用它的工具时才启动。
