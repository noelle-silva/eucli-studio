> 归属：[仓库总入口](../README.md)

# .dev-tools：开发工具与分支适配器

本目录存放仓库级长期开发工具与分支适配器配置，与产品源码分离。

## 现有内容

- `adapter.toml`（契约 4）：供 `eucli-cf` 在开分支时读取，按模板 `launch/launch.example.json` 渲染生成当前分支专用的 `launch/launch.local.json`（不进 Git）。配置项语义见 [launch/README.md](../launch/README.md)。
- `eucli-testdata/`：开发期测试数据生成器（4 套自由叠层封装、6 颗主题原子、确定性与安全回收）；用法、主题清单与双实例联调步骤见 [eucli-testdata/README.md](eucli-testdata/README.md)。
- `general-verification-tools/`：长期验证原子（三语言静态检查、测试数据真机验收、双档界面验收、属性测试与桌面静默验收）；原子清单、零污染保护策略与 `eucli-run` 自由叠层封装见 [general-verification-tools/README.md](general-verification-tools/README.md)。

<!-- edm-dep: .dev-tools/adapter.toml @ 3ed4383d6b18 -->
