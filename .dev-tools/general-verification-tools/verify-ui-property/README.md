> 归属：[.dev-tools](../../README.md)

# verify-ui-property：代码层与界面层属性测试

本目录提供 `eucli-studio` 的两层属性测试原子：代码层用 `fast-check` 检验领域纯函数的不变量；界面层用轻量档 + 无头 `playwright-cli` 做确定性随机交互探索。两层都以固定种子保证可复现，失败时输出最小反例或完整动作轨迹。

## 一、代码层：`fast-check`

```text
pnpm run test:property
```

- 独立配置：`vitest.property.config.ts`，只跑 `src/**/*.property.test.ts`。
- 用例：`src/domain/domainInvariants.property.test.ts`，5 组属性 × 每组 100 次随机输入，共 500 轮。
- 默认种子 `20261210`；覆盖种子复现：

```text
PROPERTY_SEED=123456 pnpm run test:property
```

Windows PowerShell 下等价写法：

```text
$env:PROPERTY_SEED=123456; pnpm run test:property
```

覆盖的不变量：

1. `sortChatListItemsForDisplay`：置换不变、排序幂等、相邻项按「事件锚点降序 → 创建时间降序 → id 升序」全序；事件锚点存在时改写 meta 的 `updatedAt` / `lastMessageAt` 不改变顺序。
2. `normalizeBranchId` / `normalizeBranchName` / `normalizeChatBranching`：规范化幂等；id 结果非空、长度 ≤ 60 且只含 `[a-zA-Z0-9._-]`；名称结果非空、长度 ≤ 60 且无连续空白；分支数量 1..200、id 唯一、`activeBranchId` 始终存在、二次归一化深等。
3. `normalizeBranchTreeSettings`：`dir` / `view` 封闭在合法选项内，`followSelected` 为布尔，`modalHotkey` 长度不超过上限，二次归一化深等。
4. `normalizeCacheRate` / `formatCacheRate`：`[0, 1]` 有限浮点恒等且格式匹配 `/^(100|\d{1,2}(\.\d)?)%$/`；越域、`NaN`、`±Infinity` 与非数字一律返回 `null` / `'?'`。
5. `chatNavigationFromOrderedChats`：相邻导航无自环且互为对称；首项 `newerId` 为空、末项 `olderId` 为空。

常规单测与属性测试保持独立原子：`pnpm run test:unit` 显式排除 `**/*.property.test.ts`。

## 二、界面层：`verify-ui-property`

```text
node .dev-tools/general-verification-tools/verify-ui-property/run.mjs [--seed <int>] [--steps <int>] [--backend-exe <path>]
```

- 默认 `--seed 20261210`、`--steps 24`，单次约 20~40 秒。
- 外层在系统临时目录编译或复用真实 `backend-go` 侧车（结束后清理），通过 `eucli-inst run --manifest launch/eucli-inst.toml` 托管轻量档实例。
- 内层使用唯一无头 `playwright-cli` 会话（`eucli-ui-prop-<leaseId>`），以 `EUCLI_INST_EVIDENCE_DIR` 为工作目录，退出时必定关闭会话。
- 随机动作：`fill_url`、`fill_key`、`toggle_key_visibility`、`focus_and_key`、`resize_viewport`、低概率 `reload_page`；由 Mulberry32 伪随机序列驱动，动作轨迹只取决于 `--seed`。
- 每一步结束校验 4 条硬不变量：
  1. 页面零未捕获异常与未处理 Promise 拒绝（`window.__eucliPropErrors` 为空）；
  2. 根对话框 `.eucliConnectDialog` 与 `#eucliConnectTitle` 持续挂载、非空且未白屏；
  3. 提交按钮 `disabled` 严格等价于 `!urlInput.value.trim()`（不在提交中时）；
  4. `#eucliBoxKey` 的 `type` 与可见性按钮 `aria-label` 一致。
- 全部通过后核查控制台无未预期 error（仅过滤 Emotion 开发期 SSR 提示这一条已知噪声），把报告写入 `EUCLI_INST_EVIDENCE_DIR/verify-ui-property.report.json`（含 `ok` / `seed` / `steps` / `actionCounts` / `history`）。
- 任一不变量被违背：立即打印最小复现种子与完整动作轨迹，截图到 `EUCLI_INST_EVIDENCE_DIR/failure-step-<n>.png`，给出复现命令并以非 0 退出。

固定种子复现：

```text
node .dev-tools/general-verification-tools/verify-ui-property/run.mjs --seed 20261210 --steps 20
```

## 三、前置依赖

- Node.js 与已安装的依赖（`pnpm install`）。
- Go 工具链（现场编译 `backend-go` 侧车）。
- `eucli-inst` 客户端与运行中的服务端。
- 无头 `playwright-cli`。
