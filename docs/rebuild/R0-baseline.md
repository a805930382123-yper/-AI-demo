# R0 基线审计

## 仓库和分支

| 项目 | 结果 |
|---|---|
| origin | https://github.com/a805930382123-yper/-AI-demo.git |
| 原分支、HEAD | `main`，`811dea9b24e383c58044c16b5b3902d0b4bdcca9`，唯一原有提交「导入门店AI经营助手 Demo」 |
| 远端 main | `git ls-remote origin refs/heads/main` 返回相同 SHA |
| 施工前工作区 | `git status --short` 无输出，`main...origin/main` 无偏离 |
| 本地重构分支 | 已由上述提交切出 `refactor/retail-agent-v2`，以原提交作为可回查基线 |
| R0 变更 | 本目录的基线、进度及 9 张截图。源码、锁文件、构建配置、原分享版均保持基线版本。可用 `git log -1 --format=%H -- docs/rebuild/R0-baseline.md` 查询报告的提交 |

## 依赖与构建

| 实际检查 | 结果 |
|---|---|
| 配置 | React/React DOM 19.2.7、TypeScript 5.9.3、Vite 6.4.6、Tailwind Vite 插件 4.3.3、lucide-react 0.577.0。TS 为 `strict` / ES2022 / Bundler。锁文件为 npm v3。 |
| 原脚本与入口 | `npm run dev` → `index.html` → `src/main.tsx`；`npm run build` → `tsc --noEmit && vite build`；`npm run preview`。仓库没有现成测试脚本、测试文件或 CI 工作流。 |
| `npm ci` | Node 24.18.0 / npm 11.16.0，退出 0，安装 40 个包。npm 提示 esbuild postinstall 未列入 allowScripts，后续构建实际成功。 |
| `npm run build` | 退出 0；TS 检查通过，Vite 转换 1772 个模块，生成入口、371.70 kB JS、81.69 kB CSS。 |
| `npm run dev -- --host 127.0.0.1 --port 4173 --strictPort` | 服务启动，Playwright 实际访问。 |
| 浏览器走查 | 临时目录安装 Playwright 1.65.2，使用本机 Edge 158.0.4370.45。1366×1000 桌面及 390×844 窄屏。最终走查脚本退出 0，监测到的页面异常、控制台错误和请求失败均为 0。范围见下表。该脚本是 R0 走查工具，仓库 E2E 套件由后续轮次提供。 |

## 页面运行和截图

| 检查 | 实际观察 | 截图 |
|---|---|---|
| 门店首页和初始问答 | 默认幸福里社区便利店；点击「今天补什么」得到「先核实店内库存」。点击外层「经营动作」进入「选择盘点范围」。 | [首页](r0-screenshots/01-mobile-home.png)、[范围](r0-screenshots/02-inventory-scope.png)、[390px 首页](r0-screenshots/09-mobile-narrow.png) |
| 盘点输入和切换草稿 | 重点盘点录入冰红茶货架 1 瓶。重选同范围保留数量和会话 ID。切换至全店时取消弹窗保留原值，确认后生成空草稿和新 ID。 | [输入](r0-screenshots/03-inventory-input.png) |
| 盘点复核和数据差异 | 重新开始重点盘点，填冰红茶货架 0、后仓 23；差异页显示账面 25、实盘 23、差异 −2。确认后快照记录 23，`orderBook.stock.daily5` 仍为 25。 | [差异摘要](r0-screenshots/04-inventory-review.png) |
| 经营动作、历史和刷新 | 盘点确认后显示入口，点击日常进货、暂停进货、促销活动、新品试卖均进入对应页面。刷新后入口仍可用，历史抽屉打开。节日备货扩展单独打开。 | [动作入口](r0-screenshots/05-mobile-actions.png)、[日常进货](r0-screenshots/06-replenishment.png) |
| 彩华和中台 | 从「辅助视角」分别切换。彩华实际展示门店总览、数据健康与门店资产、策略运营与商品机会、节日备货监控。中台实际展示三场景决策工作流、记忆中枢。切回门店后可继续操作。 | [彩华](r0-screenshots/07-platform-admin.png)、[中台](r0-screenshots/08-engine.png) |
| 旧分享版 | 禁用网络后以 `file://` 独立打开原 HTML，首页可渲染。点击重置、刷新后，测试上下文内该文件的 `yuehe-retail-demo-v1` 存储仍存在。 | 独立文件检查 |

走查覆盖页面和上表列出的操作；完整订单、收货、资源发布、记忆生效和新版业务用例由后续各轮验证。复核、窄屏首页截图已查看。

## 实际代码与迁移映射

| 基线模块和证据 | 迁移后的职责及保留资产 |
|---|---|
| [main.tsx](../../src/main.tsx) 持有单一 v1 对象和三端入口。第 36–38 行以当前盘点作为动作门槛；[Mobile.tsx](../../src/Mobile.tsx) 第 60–78、98–113 行把问答、四项动作绑在 `countedAt`。日历与跨日逻辑读真实系统时钟。 | R1 接入统一业务状态、门店和时钟，复用三端外壳、手机框；R2 将盘点变为定向核验并解开动作入口；R6 接入问答意图和确认服务。 |
| [storeInventory.ts](../../src/storeInventory.ts) 第 140–154 行按硬编码 ID 归区，`inventoryRecords` 要求当前会话的货架和后仓都有值才算实盘，`confirmInventoryCount` 只改盘点和快照。第 229 行起从本次会话生成动作；[Inventory.tsx](../../src/Inventory.tsx) 第 43–56 行对换范围确认后替换会话。 | R1 建 canonical SKU、门店经营关系和真实位置；R2 建增量事实、独立盘点草稿、观察历史、三视角诊断及统一问题池。复用范围选择、手工录入、差异复核与 [InventoryBatch.tsx](../../src/InventoryBatch.tsx) 识别预览。 |
| [data.ts](../../src/data.ts) 第 27、89、114 行按场景组装商品及样本账；[orders.ts](../../src/orders.ts) 第 42–54 行按同名同规格和特例合并库存 ID，库存读取 `orderBook.stock` 或样本、在途叠加订单和外采。 | R1 以 3 家可操作店、9 SKU、20 只读样本、5 资源及逐日销售替代旧场景数据；旧数据、页面仅作案例或只读参考。 |
| `inventoryPurchaseNeed` 使用 2 天需求，[EngineHub.tsx](../../src/EngineHub.tsx) 第 23 行解释 3 天覆盖，`recommendedQuantity` 基于预设量及旧账差值。`mergeInventoryPurchases` 默认把同 SKU 行相加，`mergedPurchases` 按先前来源已覆盖箱数补足。 | R3 共用建议计算、覆盖期参数、证据和版本；按日期窗口统一协调预算、库存、在途和规格，复用 [Quantity.tsx](../../src/Quantity.tsx)、[ProductSpecifications.tsx](../../src/ProductSpecifications.tsx)、[InventoryActions.tsx](../../src/InventoryActions.tsx)、[Holiday.tsx](../../src/Holiday.tsx) 的控件和交互。 |
| [Mobile.tsx](../../src/Mobile.tsx) 第 145–159 行调用 `saveExecutionDecisions` 写库存盘点的执行快照；[state.ts](../../src/state.ts) 的 `lines/sheet/activity` 则供节日旧链读取及更新，`orders.ts` 另有 `submitPurchase/receivePurchase`。当前可见导航没有挂载 [ExecutionSummary.tsx](../../src/ExecutionSummary.tsx)、[StoreOrders.tsx](../../src/StoreOrders.tsx)、[ShelfReviews.tsx](../../src/ShelfReviews.tsx) 或 [EnginePanel.tsx](../../src/EnginePanel.tsx)。 | R4 将建议、任务、草稿、订单、配送、收货和补架接入同一事件链。复用采购数量、订单卡片、反馈及历史展示；R6 逐一核对引用与核心回归，再清理失效模块。 |
| [AdminOverview.tsx](../../src/AdminOverview.tsx) 第 61 行起混用静态试点样本与首店 `activity`；[Admin.tsx](../../src/Admin.tsx) 仍有资产体检样本、节日队列。[Strategy.tsx](../../src/Strategy.tsx)、`campaign.ts/trialPlans.ts` 含可用的运营交互和单独运营状态。 | R5 把三家授权门店、20 家只读样本、业务漏斗和采购履约分开计算，接入双入口资源适配；保留侧栏、筛选、详情抽屉、活动和试卖交互。 |
| `main.tsx` 第 112–121 行可从调整活动晋升 `learnedRules`；`EngineHub.tsx` 和 `Admin.tsx` 展示规则，未发现推荐函数读该字段。`Mobile.tsx` 按关键词路由问答，[inventoryReport.ts](../../src/inventoryReport.ts) 按商品与正则解析报数。 | R5 建显式记忆生效、撤回和可追溯规则输入；R2/R6 保留识别模拟，写入交由统一确认和业务服务。 |

## 分享版生成方式

当前 `vite.config.ts` 没有单文件插件，`package.json` 没有分享版脚本。原 `悦合集门店AI经营助手-分享版.html` 把构建 JS 写入内联 `script type="module"`、CSS 写入内联 `style`，未引用外部 JS/CSS。用本次构建结果去掉外层空白后逐字符比较，两段内容分别一致。这确认了原文件的打包方式，仓库没有记录当时的生成命令。R6 可用新版产物重做同类内联打包，并重复验证 file:// 离线启动、资源和保存行为。

## 数据版本及测试计划

- R1 延用轻量 React 状态接线，新版使用独立持久化键和 `schemaVersion`，保留 `yuehe-retail-demo-v1`。现有场景 ID 和双执行模型缺少可核验映射，新版初始化用合成 fixtures。统一模拟时钟、命令 ID、事件 ID、事实版本；重置和检查点走合法事件前缀及明确状态恢复。
- 每轮执行构建；从 R1 增加业务单测与集成测试，覆盖 fixture 外键、数量单位、覆盖率、库存守恒、未知与 0、命令幂等、存储恢复。按方案优先采用与现有 Vite 兼容的 Vitest；R0 尚未安装到仓库。
- Playwright 临时安装和本机 Edge 已验证可行。R6 提供仓库 E2E 命令，浏览器覆盖七条故事和三端切换、跨日、刷新、权限和异常分支；视觉检查覆盖窄屏及桌面。
- 风险集中于旧链并存、单端写入、日期漂移和静态统计。迁移后仅新版服务可写统一业务事实；接入阶段应明确哪些旧入口仍无新版等价功能。

## 新版业务断言与旧版差异

| 故事 | 新版门禁 | 本轮基线 |
|---|---|---|
| S01 | A 无新盘点即可看到饮用水 3 箱/108 元，暂停 14 天，临期仅 6 杯 | 实测有全局盘点门槛；旧数据用场景商品和最近到期日 |
| S02 | B 实盘 25、ERP 30、差 −5、采购 0；补架后 12/13/25 | 实测旧账面为 25，录入 23 仅写入快照；新版 B 不是旧例店数据 |
| S03 | B 覆盖 2/7→3/7→4/7→5/7，三视角同问题 ID | 实测不同范围确认会清除未完成草稿；尚无统一覆盖及问题池 |
| S04 | C 仅历史采购时库存未知，两处核验后才有总量 24 | C 的分阶段建档和数据权限未接通 |
| S05 | 14 箱/504 元、先 3 后 11、逐日收货及销售账平，D10 余 12/在途 0 | 两套采购合并口径，当前门店入口没有完整履约链 |
| S06 | A/B 匹配、C 待核验；按事件计算采纳率 50% | 基线存在试卖与运营样本展示，缺同源适配/漏斗验收 |
| S07 | 12 售 3 余、80%、72 元收入、24 元已售毛利，记忆 2→1→2 箱 | 基线记忆记录未参与推荐计算，尚无可重放对照 |

AC-01 至 AC-20 属于新版验收矩阵，R0 未运行新版用例。上表与浏览器走查记录的是原版行为和可复核差异。

## R0 门禁

原项目可安装、构建、运行，关键页面可进入，旧分享版可独立打开。基线风险与迁移范围已记录，R0 施工侧满足进入 R1 的条件。独立验收及放行由审查方补记到进度。
