> 归属：[开发工具](../README.md)

# eucli-testdata：eucli-studio 测试数据生成器

开发期测试数据生成器：在独立目录里生成可重复、可核验的 `eucli-studio` 客户端数据，用于全新引导态、追加批次与回归对比。纯 Node ESM 实现，零第三方依赖，不修改产品源码、`package.json` 或 `pnpm-lock.yaml`。

当前为阶段一（T01）：核心引擎、CLI 与必备基底主题 `base`。其余主题与预设由阶段三 T04 统一挂接。

## 快速开始

在仓库根运行：

```text
node .dev-tools/eucli-testdata/cli.mjs list --json
node .dev-tools/eucli-testdata/cli.mjs generate --out "E:/Temp/eucli-demo"
node .dev-tools/eucli-testdata/cli.mjs generate --out "E:/Temp/eucli-demo" --append --json
node .dev-tools/eucli-testdata/cli.mjs clean --out "E:/Temp/eucli-demo" --json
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
| `--json` | 以 JSON 输出结果 |

`--box-url`、`--box-key`、`--disconnected`、`--custom-file`、`--custom-json` 会原样进入每个主题的批次上下文，供后续阶段主题消费。退出码：成功 `0`，运行失败 `1`，参数错误 `2`。

## 数据契约来源

所有字段与文件名均以真实 Go 源码为准，引擎不硬编码版本数字：

- `backend-go/datacontract.go`：`_meta.json`、`_migrations.json`、`dataSchemaVersion`、`dataVersion`；
- `backend-go/config.go`：`eucli-studio-client-config.json` 的 `eucliBoxUrl`、`eucliBoxKey`、`eucliBoxDisconnected`、`projection`、`clientState`；
- `backend-go/wallpaper_files.go`：壁纸素材相对路径 `wallpapers/<id>.png`。

`engine/paths.mjs` 在每次运行时解析 `backend-go/datacontract.go` 中的两个整数常量，分支升级数据版本后生成器自动跟随。

## 输出结构

`base` 主题在 `fresh` / `reset` 批次写入：

```text
<outDir>/
  .testdata-manifest.json
  _meta.json
  _migrations.json
  eucli-studio-client-config.json
```

- `_meta.json`：`schemaVersion`、`dataVersion`、`updatedAt`（取本批次的确定性基准时间）；
- `_migrations.json`：`schemaVersion`、`dataVersion`、`applied: []`；
- `eucli-studio-client-config.json`：全新引导态，连接信息为空字符串、`eucliBoxDisconnected: false`、`projection` 各容器完整且为空、`clientState: {}`。

`append` 批次只核验上述三个文件存在、JSON 合法且版本与当前仓库一致，随后原样复用，绝不覆盖已有内容，并返回全零计数与复用说明。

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
      "preset": "fresh-onboarding",
      "topics": ["base"],
      "counts": { "base": { "meta": 1, "migrations": 1, "config": 1 } }
    }
  ]
}
```

`counts` 按主题名分组，指标值均为非负整数。清单采用同目录临时文件 + 原子重命名落盘。

## 确定性

- 批次基准时间固定为 `Date.UTC(2026, 0, 1) + batchIndex * 86400000`，绝不读取当前时钟；
- 每个主题的伪随机源由 `(seed, batchIndex, topicName)` 经 FNV-1a 与 mulberry32 派生，相同输入产出逐位一致的序列；
- 相同 `--seed`、相同批次与主题组合，在两个目录生成的产物逐字节一致。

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
  cli.mjs                 CLI 入口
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
node --test ".dev-tools/eucli-testdata/tests/**/*.test.mjs"
node .dev-tools/eucli-testdata/cli.mjs list --json
```

单测覆盖受保护路径守卫、完整生命周期、确定性、非生成器目录反证、版本不匹配拒绝、`standaloneRaw` 约束与 PNG 合法性。
