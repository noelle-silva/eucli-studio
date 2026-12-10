> 归属：[文档总索引](README.md)

# 开发、构建与测试

本应用采用 Tauri v2（Rust）+ React/Vite（pnpm）+ Go sidecar 架构。完整脚本清单以 `package.json` 为准，应用声明以 `fw-app.json` 为准。

如需自定义输出目录、多实例并行调试或运行真实浏览器渲染压测，先看 [dev/README.md](../dev/README.md)、[launch/README.md](../launch/README.md) 与 [bench/README.md](../bench/README.md)。

## 常用开发与构建入口

```powershell
pnpm run tauri:dev           # 开发启动（界面渲染层端口按 launch/launch.local.json 对齐）
pnpm run build:backend       # 编译 Go sidecar
pnpm run check:worker-bundle # 校验界面渲染层 Worker 产物打包
pnpm run build:ui            # backend + vite + worker 校验 + resources
pnpm run build:app:dev       # 装配开发态程序目录
pnpm run build:app           # 装配正式态程序目录
pnpm run apps:version:check  # 校验版本号一致性
```

## 自动化验证：底层原子与自由叠层封装

仓根 `eucli-run.json` 把验证拆成两层：底层 `atom-*` 原子可单独直调，上层 `verify-*` 薄封装只按动作名串行编排，支持任意多层嵌套。原子清单、零污染保护策略与封装定义见 [.dev-tools/general-verification-tools/README.md](../.dev-tools/general-verification-tools/README.md)。

### 底层原子

| 原子 | 命令 | 覆盖 |
| --- | --- | --- |
| `atom-static-lint` | `node .dev-tools/general-verification-tools/verify-static-lint/run.mjs` | 三语言静态检查：`tsc --noEmit`、`eslint .`、Go `golangci-lint`、Rust `cargo clippy -D warnings` |
| `atom-version-check` | `node scripts/bump-app-version.mjs --check` | 版本号一致性 |
| `atom-test-build` | `pnpm run test:build` | 构建脚本单测 |
| `atom-test-unit` | `pnpm run test:unit` | 常规 Vitest 单测（排除属性测试） |
| `atom-test-go` | `go -C backend-go test -count=1 ./...` | Go 本地侧车单测 |
| `atom-test-rust` | `node .dev-tools/general-verification-tools/verify-static-lint/run.mjs --rust-test` | Rust 桌面外壳单测（复用 schema 与 MAX_PATH 零污染保护） |
| `atom-test-property` | `pnpm run test:property` | `fast-check` 领域纯函数属性测试 |
| `atom-ui-light` | `node .dev-tools/general-verification-tools/verify-ui-light/run.mjs` | 轻量档界面自动化验收 |
| `atom-ui-property` | `node .dev-tools/general-verification-tools/verify-ui-property/run.mjs` | 界面随机交互属性探索 |
| `atom-desktop-silent` | `node .dev-tools/general-verification-tools/verify-desktop-silent/run.mjs` | 完整静默实机档桌面验收 |
| `atom-bench-render` | `node bench/run-bench.mjs` | 真实 Chromium 渲染基准 |
| `atom-test-perf` | `pnpm run test:perf` | 性能基准测试 |

### 自由叠层封装

| 封装 | 串行动作 | 用途 |
| --- | --- | --- |
| `verify-static` | `atom-static-lint` → `atom-version-check` | 静态检查与版本一致性 |
| `verify-unit` | `atom-test-build` → `atom-test-unit` → `atom-test-go` → `atom-test-rust` → `atom-test-property` | 全部单测与属性测试 |
| `verify-ui-fast` | `atom-ui-light` → `atom-ui-property` | 轻量档界面验收与随机交互探索 |
| `verify-fast` | `verify-static` → `atom-test-property` → `atom-ui-light` | 快速闭环（内部嵌套调用 `verify-static`） |
| `verify-all` | `verify-static` → `verify-unit` → `verify-ui-fast` → `atom-desktop-silent` | 整仓完整验收 |

在仓库根执行封装（失败即停并透传退出码）：

```text
eucli-run run eucli-studio verify-fast    # 快速闭环
eucli-run run eucli-studio verify-all     # 整仓完整验收
```

### 属性测试

代码层属性测试使用独立配置 `vitest.property.config.ts`，只跑 `src/**/*.property.test.ts`；默认种子 `20261210`，覆盖种子复现可用 `PROPERTY_SEED=<seed>` 覆盖。界面层属性探索由 `atom-ui-property` 以固定种子驱动真实页面随机交互，失败时输出最小复现种子与完整动作轨迹。两层细节见 [verify-ui-property/README.md](../.dev-tools/general-verification-tools/verify-ui-property/README.md)。

### 双档界面验收

| 档位 | 原子 | 拉起方式 | 验证重点 |
| --- | --- | --- | --- |
| 轻量档 | `atom-ui-light` | 隔离 Vite 开发服务器 + 真实 Go 本地侧车 + 无头 `playwright-cli` | 秒级界面交互、启动握手与配置落盘回环 |
| 完整静默实机档 | `atom-desktop-silent` | 真实 Tauri 桌面客户端 + 同级本地侧车 + 真机 WebView2 CDP | 静默隐藏、Tauri 运行时、真实侧车握手与退出后进程树/端口回收 |

两档互补：轻量档覆盖高频界面回归，完整档覆盖桌面外壳与真机协议接入。

<!-- edm-dep: package.json @ f9cf8e37905f -->
<!-- edm-dep: fw-app.json @ 5a4ff2b1a44b -->
