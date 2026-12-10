> 归属：[开发工具](../README.md)

# eucli-testdata：eucli-studio 测试数据生成器

开发期测试数据生成器：在独立目录里生成可重复、可核验的 `eucli-studio` 客户端数据，用于全新引导态、连接联调、偏好投影、压力布局与损坏样本回归。纯 Node ESM 实现，零第三方依赖，不修改产品源码、`package.json` 或 `pnpm-lock.yaml`。

全部 6 颗主题原子（`base` + 5 主题）与 4 套自由叠层封装均已挂载：

- 预设：`fresh-onboarding`、`connected-ready`、`disconnected`、`stress-layout`；
- 主题：`base`、`bulk-layout`、`connection`、`corrupt-and-legacy`、`custom-inject`、`preferences`。

## 快速开始

在仓库根运行：

```powershell
node .dev-tools/eucli-testdata/cli.mjs list --json
node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\eucli-demo"
node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\eucli-demo" --append --json
node .dev-tools/eucli-testdata/cli.mjs clean --out "$env:TEMP\eucli-demo" --json
```

`generate` 的常用参数：

| 参数 | 说明 |
| --- | --- |
| `--out <dir>` | 输出目录，必填；必须是仓库之外的安全目录 |
| `--root <dir>` | 仓库根，缺省时从工具所在位置向上定位 |
| `--preset <name>` | 预设名称；与 `--topics` 同时给出时先预设后显式去重合并 |
| `--topics <a,b>` | 主题名称列表，逗号分隔 |
| `--seed <int>` | 随机种子，默认 `20261211` |
| `--scale <int>` | 生成规模，默认 `1` |
| `--reset` | 清空并重建本工具生成的目录 |
| `--append` | 在已有生成目录追加批次 |
| `--box-url <url>` | eucli-box 地址，供 `connection` 与 `custom-inject` 消费 |
| `--box-key <key>` | eucli-box 访问密钥，供 `connection` 与 `custom-inject` 消费 |
| `--disconnected` | 标记连接挂起，供 `connection` 消费 |
| `--custom-file <path>` | 读取自定义规格原文 |
| `--custom-json <json>` | 直接提供自定义规格原文 |
| `--json` | 以 JSON 输出结果 |

退出码：成功 `0`，运行失败 `1`，参数错误 `2`。`clean --json` 额外返回 `removed`，表示目录是否真的从文件系统消失。

## 预设（自由叠层封装）

封装只声明主题组合与主题缺省值，不携带生成逻辑；`base` 由引擎自动前置，无需写入封装。

| 预设 | 主题组合 | 用途 |
| --- | --- | --- |
| `fresh-onboarding` | 仅引擎自动前置的 `base` | 全新引导态：未配置连接、空偏好投影 |
| `connected-ready` | `connection`、`preferences` | 连接指定 eucli-box，并铺设完整偏好投影、引导标记与壁纸素材 |
| `disconnected` | `connection`、`preferences`，`defaults.disconnected = true` | 保留连接地址与钥匙，但处于主动断连挂起态 |
| `stress-layout` | `connection`、`preferences`、`bulk-layout` | 连接与偏好之上叠加大规模侧栏分组与活跃会话投影 |

## 主题原子

| 主题 | 类别 | 落盘模式 | 职责 |
| --- | --- | --- | --- |
| `base` | base | 常规 | 数据契约元信息、迁移账本与客户端配置引导态；`--append` 时只核验并复用 |
| `connection` | curated | 常规 | 写入 `eucliBoxUrl`、`eucliBoxKey`、`eucliBoxDisconnected`；缺省使用确定性占位值 |
| `preferences` | curated | 常规 | 偏好投影、`clientState.preferences`、目录映射、引导标记与 2 张 PNG 壁纸 |
| `bulk-layout` | synthetic | 常规 | 由 `--scale` 线性放缩的确定性侧栏分组与活跃会话指针 |
| `custom-inject` | custom | 常规 | 按 JSON 规格定向深合并 `connection` / `projection` / `clientState` |
| `corrupt-and-legacy` | legacy | standaloneRaw | 冻结损坏与高版本样本，独立成批，禁止 `--append` 或与常规主题混跑 |

`corrupt-and-legacy` 在 `<outDir>/` 下生成 4 个隔离变体目录：

- `corrupt-config/`：客户端配置被截断，命中侧车 JSON 解析失败路径；
- `corrupt-migrations/`：迁移账本被截断，启动期显式失败；
- `future-version/`：`dataVersion = 999`，启动期高版本拦截；
- `invalid-preferences/`：`clientState.preferences` 形状非法。

可通过 `--custom-json '{"variant":"corrupt-config"}'` 只生成指定变体。

## 单仓用法

```powershell
# 全新引导态
node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\eucli-fresh" --preset fresh-onboarding --json

# 连接就绪：指向本机 eucli-box 隔离实例
node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\eucli-ready" --preset connected-ready `
  --box-url http://127.0.0.1:19001 --box-key demo-access-key --json

# 追加定向注入（批次 2），与既有偏好、连接信息共存
node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\eucli-ready" --append `
  --topics custom-inject --custom-json '{"clientState":{"demoMarker":"ready"}}' --json

# 大规模侧栏布局
node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\eucli-stress" --preset stress-layout --scale 3 `
  --box-url http://127.0.0.1:19001 --box-key demo-access-key --json

# 冻结损坏样本（独立目录，不支持 --append）
node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\eucli-legacy" --topics corrupt-and-legacy --json
```

## 双实例联调：接入 eucli-box 的 studio-showcase 租约

目标：把 eucli-box 仓库中名为 `studio-showcase` 的演示租约实例，通过 `--box-url` / `--box-key` 接入 eucli-studio 的测试数据目录，让本地侧车按真实连接身份启动。

**第 1 步：在 eucli-box 仓库准备并拉起 `studio-showcase` 租约**

```powershell
# 1.1 申请命名租约（profile=verify 使用可复现的隔离画像）
eucli-inst --json lease acquire --repo <eucli-box 仓库根> --profile verify --name studio-showcase `
  --var box_exe=<eucli-box.exe 路径> --var key=<占位钥匙>

# 1.2 清空平台渲染的启动画像后灌入演示数据（先移除 <dirs.data>/service-profile.json）
go -C .dev-tools run ./eucli-testdata generate --out <dirs.data> --preset studio-showcase --json

# 1.3 用生成器输出的 accessKey 拉起 eucli-box，并读取 api 端口
eucli-inst --json up --repo . --profile verify --name studio-showcase `
  --var box_exe=<eucli-box.exe 路径> --var key=<生成器输出的 accessKey>
eucli-inst --json inspect studio-showcase
```

记下 `inspect` 返回的 `data.ports.api` 与生成器输出的 `accessKey`，后续分别作为 `--box-url` 的端口与 `--box-key`。

**第 2 步：在 eucli-studio 仓库把测试数据指向该实例并托管启动**

```powershell
# 2.1 申请 eucli-studio 命名租约
eucli-inst --json lease acquire --repo <eucli-studio 仓库根> --name studio-web `
  --var backend_exe=<eucli-studio-backend.exe 路径>

# 2.2 向租约数据目录灌入连接就绪数据（地址与 Key 来自第 1 步）
node .dev-tools/eucli-testdata/cli.mjs generate --out <studio 租约 dirs.data> --preset connected-ready `
  --box-url http://127.0.0.1:<ports.api> --box-key <accessKey> --json

# 2.3 拉起 eucli-studio 轻量托管实例
eucli-inst --json up --repo <eucli-studio 仓库根> --name studio-web `
  --var backend_exe=<eucli-studio-backend.exe 路径>
```

需要复现「用户主动断连」时，把 2.2 的预设换成 `disconnected`：地址与 Key 保留，`eucliBoxDisconnected` 置为 `true`。联调结束后依次执行 `eucli-inst down <租约名>` 与 `eucli-inst lease release <租约名>` 回收两个实例。

## 数据契约来源

所有字段与文件名均以真实 Go 源码为准，引擎不硬编码版本数字：

- `backend-go/datacontract.go`：`_meta.json`、`_migrations.json`、`dataSchemaVersion`、`dataVersion`；
- `backend-go/config.go`：`eucli-studio-client-config.json` 的 `eucliBoxUrl`、`eucliBoxKey`、`eucliBoxDisconnected`、`projection`、`clientState`；
- `backend-go/wallpaper_files.go`：壁纸素材相对路径 `wallpapers/<id>.png` 与文件名约束。

`engine/paths.mjs` 在每次运行时解析 `backend-go/datacontract.go` 中的两个整数常量，分支升级数据版本后生成器自动跟随。

## 输出结构

常规主题在 `fresh` / `reset` 批次写入：

```text
<outDir>/
  .testdata-manifest.json
  _meta.json
  _migrations.json
  eucli-studio-client-config.json
  wallpapers/                     # preferences 主题写入
    td-<批次>-wallpaper-day.png
    td-<批次>-wallpaper-night.png
```

- `_meta.json`：`schemaVersion`、`dataVersion`、`updatedAt`（取本批次的确定性基准时间）；
- `_migrations.json`：`schemaVersion`、`dataVersion`、`applied: []`；
- `eucli-studio-client-config.json`：字段与 `backend-go/config.go` 的 `clientConfig` 完全对齐；
- `wallpapers/`：1×1 RGBA PNG，文件名满足 `^[A-Za-z0-9_-]{1,64}\.png$`。

`append` 批次的 `base` 只核验上述基底文件存在、JSON 合法且版本与当前仓库一致，随后原样复用，绝不覆盖已有内容；其余主题按各自语义合并。

清单 `.testdata-manifest.json` 由本工具独占维护：

```json
{
  "tool": "eucli-studio-testdata",
  "schemaVersion": 1,
  "dataSchemaVersion": 1,
  "dataVersion": 1,
  "batches": [
    {
      "batchIndex": 1,
      "batchPrefix": "b001",
      "mode": "fresh",
      "seed": 20261211,
      "preset": "connected-ready",
      "topics": ["base", "connection", "preferences"],
      "counts": { "base": { "meta": 1, "migrations": 1, "config": 1 } }
    }
  ]
}
```

`counts` 按主题名分组，指标值均为非负整数。清单采用同目录临时文件 + 原子重命名落盘。

## 确定性

- 批次基准时间固定为 `Date.UTC(2026, 0, 1) + batchIndex * 86400000`，绝不读取当前时钟；
- 每个主题的伪随机源由 `(seed, batchIndex, topicName)` 经 FNV-1a 与 mulberry32 派生，相同输入产出逐位一致的序列；
- 相同 `--seed`、相同批次与主题组合，在两个目录生成的产物逐字节一致；
- 连接主题的占位地址与占位密钥同样由种子派生，便于对比。

## 安全守则

- 输出目录必须是仓库之外、文件系统根目录之外、当前用户主目录之外，且不能是当前工作目录、仓库根、仓库根的任意子路径或上级目录；
- 路径判定前先消解已存在父目录的符号链接；
- `fresh` 只接受不存在或为空的目录；
- `reset` 只接受空目录或带本工具合法清单的生成器目录；
- `clean` 只删除带本工具合法清单的目录，普通目录与外来清单一律拒绝；
- `append` 要求合法清单且数据契约版本一致；
- `fresh` / `reset` 在新建目录后若主题失败，自动回滚删除，不留半成品。

## 目录与模块

```text
.dev-tools/eucli-testdata/
  cli.mjs                 CLI 入口：挂载全部主题与预设
  presets.mjs             新增 3 套自由叠层封装
  engine/
    errors.mjs            统一错误类型
    validation.mjs        共享值校验
    atomic-file.mjs       原子落盘
    paths.mjs             仓库根定位、契约版本读取、输出目录守卫
    prng.mjs              确定性伪随机源
    manifest.mjs          清单结构与读写
    lifecycle.mjs         fresh / reset / append / clean 生命周期
    config-io.mjs         客户端配置规范化与读写
    png.mjs               零依赖 PNG 二进制构造
    runner.mjs            批次上下文与主题编排
  topics/
    base.mjs              必备基底主题
    connection.mjs        参数化连接态主题
    preferences.mjs       偏好投影与壁纸主题
    bulk-layout.mjs       确定性大规模布局主题
    custom-inject.mjs     定向注入主题
    corrupt-and-legacy.mjs 冻结损坏与高版本样本主题
  tests/                  node:test 单测
```

## 主题接口

```js
{
  name: 'topic-name',
  category: 'base' | 'curated' | 'synthetic' | 'custom' | 'legacy',
  description: '主题说明',
  standaloneRaw: false,
  generate(context) {
    return { counts: { metric: 1 }, notes: ['可选说明'] }
  },
}
```

- `generate` 返回对象可省略；`counts` 为可选的非负整数指标表，`notes` 为可选的字符串说明数组；
- `standaloneRaw: true` 的主题不前置 `base`，且禁止与常规主题混跑、禁止用于 `--append`；
- 常规主题自动前置 `base`；
- 预设对象为 `{ name, description, topics, defaults? }`，`defaults.disconnected` 会以浅拷贝写入共享的 `context.state.presetDefaults`。

## 验证

```text
node --test ".dev-tools/eucli-testdata/tests/**/*.test.mjs" ".dev-tools/general-verification-tools/verify-testdata/**/*.test.mjs"
node .dev-tools/eucli-testdata/cli.mjs list --json
node .dev-tools/general-verification-tools/verify-testdata/run.mjs
```

单测覆盖受保护路径守卫、完整生命周期、确定性、非生成器目录反证、版本不匹配拒绝、`standaloneRaw` 约束、PNG 合法性、4 套封装与 6 颗主题清单及叠加去重；`verify-testdata` 覆盖真实 `eucli-inst` 租约、真实本地侧车 IPC、冻结样本反证与 `clean` 安全回收。
