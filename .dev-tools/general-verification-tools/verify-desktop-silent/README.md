# verify-desktop-silent：完整静默实机档桌面验收原子

> 归属：[开发工具总入口](../../README.md)

面向 `eucli-studio` 完整桌面链路的一次性自动化验收：由 `eucli-inst` 按
`launch/eucli-inst-desktop.toml` 申请隔离租约，在租约临时目录内组装独立运行副本，
以 `--fw-launched --fw-action hide` 静默拉起真实 Tauri 客户端，开放 WebView2 动态
CDP 调试端口，再由已安装的 `playwright-cli`（首选）或 `chrome-devtools`（回落）
实连真机页面完成运行时检查与证据采集；退出后核验本次租约的进程树彻底回收、CDP
端口关闭且源码仓零污染。

## 与轻量档的分工

| 原子 | 拉起方式 | 浏览器驱动 | 验证重点 |
| --- | --- | --- | --- |
| `verify-ui-light` | 隔离 Vite 开发服务器 + 真实本地侧车 | 无头 `playwright-cli` | 秒级界面交互、配置落盘回环 |
| `verify-desktop-silent` | 真实 Tauri 桌面客户端 + 同级本地侧车 | 真机 WebView2 CDP | 静默隐藏、Tauri 运行时、真实侧车握手 |

两档互补：轻量档覆盖高频界面回归；完整档覆盖桌面外壳、静默启动与真机 WebView2
协议接入。

## 运行

在仓库根执行：

```text
node .dev-tools/general-verification-tools/verify-desktop-silent/run.mjs
node .dev-tools/general-verification-tools/verify-desktop-silent/run.mjs --app-dir <桌面应用包目录>
node .dev-tools/general-verification-tools/verify-desktop-silent/run.mjs --build-if-missing
```

### 桌面应用包发现规则

1. `--app-dir <dir>`：显式指定，目录必须同时包含 `eucli-studio-app.exe` 与
   `eucli-studio-backend.exe`；不可用时以非 0 退出并给出中文诊断。
2. 未指定时依次查找仓库根的 `dist-app/v5-windows/package`、
   `dist-app/v5-windows-dev/package`。
3. 都找不到且带 `--build-if-missing` 时执行 `pnpm run build:app:dev`，再取
   `dist-app/v5-windows-dev/package`。

### 前置条件

- Windows（静默窗口核验使用 PowerShell/CIM 与 Win32 窗口枚举）。
- `eucli-inst` 服务可连通：先执行 `eucli-inst ping` 确认。
- 已安装 `playwright-cli`；若真机 WebView2 下出现兼容问题，会自动改用
  `chrome-devtools`。两条通道都会在 `finally` 中分离或停止，不留后台守护进程。

## 5 项验收点

1. **WebView2 CDP 端点与页面目标**：`/json/version` 返回 `Browser` 与
   `webSocketDebuggerUrl`；最长 20 秒内 `/json/list` 出现类型为 `page` 且指向
   `tauri.localhost` 或 `http://127.0.0.1` 的目标。
2. **静默隐藏窗口硬验收**：按 `${EUCLI_INST_TEMP_DIR}\app\` 精确定位
   `eucli-studio-app.exe`，确认进程存活、无可见应用窗口，并记录
   `MainWindowHandle`。Tao 在 Windows 上会创建 `Tao Thread Event Target` 等
   基础设施窗口，它们不算应用窗口；若托管进程运行在其他桌面导致窗口不可枚举，
   则以 `MainWindowHandle == 0` 作为权威信号。
3. **真机驱动接入**：`playwright-cli -s=eucli-desktop-<租约>` 经 CDP 挂载真机
   WebView2；失败时回落到 `chrome-devtools` 的隔离 daemon 会话。必须在真机页面
   执行探针并拿到真实返回值。
4. **Tauri 运行时与本地侧车联调**：最长 25 秒轮询断言
   `typeof window.__TAURI_INTERNALS__ === 'object'`、`#eucliConnectTitle` 渲染
   「连接 eucli-box」、`.releaseFacts` 渲染真实客户端版本（证明 Tauri 壳已拉起同级
   `eucli-studio-backend.exe` 并完成 WebSocket 握手与 `bootstrap`）、
   `#eucliBoxUrl` / `#eucliBoxKey` 可交互且不处于启动错误态；同时断言页面控制台
   无错误、WebView2 用户数据目录落在租约数据目录内。
5. **证据留存**：报告写入 `EUCLI_INST_EVIDENCE_DIR/verify-desktop-silent.report.json`，
   截图尝试写入 `EUCLI_INST_EVIDENCE_DIR/desktop-silent.png`（大于 1KB）。隐藏窗口下
   若合成帧不可用，会在报告记录 `screenshotSkippedReason`，不掩盖其他检查结果。

## 输出与退出码

- 外层透传 `eucli-inst` 与内层日志；内层 stdout 额外输出一行带
  `__EUCLI_VERIFY_DESKTOP_SILENT_REPORT__` 标记的紧凑 JSON，供外层读取
  `leaseTempDir`、`leaseDataDir`、`cdpPort`。
- 外层在 `eucli-inst run` 结束后只按本次租约目录前缀查询残留进程，断言
  `eucli-studio-app.exe`、`eucli-studio-backend.exe` 与 `msedgewebview2.exe` 全部为
  0 个，并确认 CDP 端口无法建立 TCP 连接；不会误伤操作者自己运行的桌面实例。
- 任一检查失败均以非 0 退出并打印中文诊断；全部通过时退出码为 0，并输出
  `protect: clean`、残留进程数与端口关闭结论。

## 证据目录

证据固定落在本次 `eucli-inst` 租约的 `EUCLI_INST_EVIDENCE_DIR`：报告 JSON、截图、
`playwright-cli` 的隔离会话文件（若使用）以及 `chrome-devtools` 的临时探针文件都不会
写入源码仓。
