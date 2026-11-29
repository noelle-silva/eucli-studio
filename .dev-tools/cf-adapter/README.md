# cf-adapter（eucli-code-factory 契约 3 适配器）

为 `eucli-studio` 实现 `eucli-code-factory` 契约 3（`.dev-tools/adapter.toml`）要求的 7 条命令，零第三方依赖：

- `deps`：按 `package-lock.json` 使用本空间 `EUCLI_CF_DEPS_STORE/npm` 缓存执行 `npm ci`，并下载 `backend-go` 的 Go 模块至 `EUCLI_CF_DEPS_STORE/go/pkg/mod`。
- `build`：以 `CARGO_TARGET_DIR=${EUCLI_CF_BUILD_DIR}/cargo-target` 执行正式构建（前端 + Go sidecar + Tauri release exe），将完整可运行 `package/` 装配到 `EUCLI_CF_BUILD_DIR/package/` 并清理工作树中间产物。
- `start`：校验注入的实例身份后缀与数据根，以 `--fw-launched --fw-action hide` 在后台启动隔离实例（独立单实例锁、独立 WebView2 目录与独立数据目录）。
- `health`：读取 `fw-app-control-ready` 帧并向控制端口发送受鉴权探测确认实例就绪。
- `stop`：通过控制端口发送 `close` 走统一优雅关停（超时则按进程树清理），幂等返回成功。
- `seed`：本桌面视窗无需预置基线数据，按契约返回 `not-applicable`。
- `test`：校验运行中隔离实例后，依次运行版本一致性检查、TypeScript 类型检查、构建脚本与前端单测、Go 后台测试及 Rust 壳单元测试。
- `package`：以真实 Release 参数（与 `verify` 的快速档位彻底隔离）执行 `npm run build:ui` 与 `cargo build --release`，装配运行时清单并校验 Windows exe 元数据，打出原始 ZIP 留在当前分支运行区 `build/release-out/`。**该子命令面向 `eucli-run`，stdout 只输出单行结果 JSON（不含 `{ status: 'ok' }` 包装），日志一律走 stderr。**

## `run-ephemeral.mjs`（`eucli-run.json` 的临时分支隔离调度）

只依赖 Node 内置模块，不写任何磁盘文件，把一次正式打包 / 回归测试放进 `eucli-cf` 临时分支执行：

- `package`：开 `000-ephemeral/pkg-<ts>-<pid>` 临时分支 → 在其工作树内执行 `index.mjs package` → 成功后**保留**临时分支并输出含 `branch` 字段的单行 JSON（产物 ZIP 留在该临时分支运行区），失败则立刻退役临时分支并以退出码 `1` 结束。
- `package-cleanup [branch]`：传 `branch` 时校验其以 `000-ephemeral/pkg-` 开头后退役；未传时扫描 `eucli-cf status` 退役全部 `000-ephemeral/pkg-` 临时分支。stdout 输出 `{"status":"ok","retired":[...]}`。
- `test`：开 `000-ephemeral/test-<ts>-<pid>` 临时分支并执行 `npm run test`，无论成败都在 `finally` 中退役该分支，按测试退出码退出。

发布链路：`eucli-run run eucli-studio package` → `fw-release-protocol` 读取 `zipPath` 发布 → 收尾时自动 `eucli-run run eucli-studio package-cleanup -- <branch>` 销毁临时分支与运行区。
