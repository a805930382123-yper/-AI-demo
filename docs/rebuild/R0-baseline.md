# R0 基线审计与施工准备

## 基线与保护

- 仓库 `/workspace/-AI-demo`。原本地分支 `work`，起始提交 `811dea9b24e383c58044c16b5b3902d0b4bdcca9`（导入门店AI经营助手 Demo）。最初 `git status --short` 无输出，未发现需要迁移的未提交改动。`work` 保留于原提交。
- `origin` 的读写地址均为 `https://github.com/a805930382123-yper/-AI-demo.git`。本地 `origin/main` 与 `git ls-remote origin refs/heads/main` 查询的远程 `main` 均为上述提交，与任务书一致。
- 从基线创建本地分支 `refactor/retail-agent-v2`。本轮结束提交为此文件首次入库的 `R0: audit baseline and prepare rebuild`，可用 `git log -1 --format=%H -- docs/rebuild/R0-baseline.md` 查询。没有远程写操作。
- 本轮仅新增审计文档、进度表和浏览器截图。业务源码、依赖、锁文件、旧分享版和原分支均保留。`dist/`、`node_modules/` 由原 `.gitignore` 排除。

## 安装、构建与运行

| 检查 | 实际结果 |
| --- | --- |
| 环境与配置 | Node `24.22.3`、npm `11.19.1`、锁文件 v3。React/React DOM `19.2.7`、TypeScript `5.9.3`、Vite `6.4.6`、lucide-react `0.577.0`。TS 严格模式、ES2022。Vite 配置仅接入 Tailwind。 |
| `npm ci --offline --cache /tmp/ai-demo-npm-cache` | 退出 0，按锁文件安装 39 个包。npm 提示 esbuild 安装脚本未列入 allowScripts，随后实际构建成功。 |
| `npm run build` | 退出 0，完成 `tsc --noEmit` 和 Vite 构建。输出 `dist/index.html`、81.69 kB CSS、371.70 kB JS。 |
| `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort` | 服务成功监听，浏览器以 HTTP 加载该生产构建。源代码开发入口为 `npm run dev`，页面入口为 `index.html` → `src/main.tsx`。 |
| 既有自动测试 | `package.json` 只定义 `dev`、`build`、`preview`。无既有测试脚本、配置或用例可运行。R0 用 Playwright 控制已有 Chromium 做真实浏览器走查。 |
| 旧分享文件 | 根目录的 HTML 含内联模块 JS 与 CSS。去除首尾空白后，两段内容的 SHA-256 与本轮构建输出对应资产完全相同。仓库没有生成脚本或 Vite 单文件插件，原生成步骤未入库。用独立的本机 HTTP 静态服务只提供这份 HTML，浏览器可开始盘点并刷新继续，测得 0 个外部请求。Chromium 管理策略拒绝 `file://`（`ERR_BLOCKED_BY_ADMINISTRATOR`），因此直接双击文件与该协议下的存储行为未验证。R6 重新核对分享需求和新版打包。 |

### 浏览器走查

Chromium `156.0.8078.79` 使用系统 Playwright。以下操作使用隔离存储，桌面视口 1280×900，手机视口 375×812。临时 Playwright 脚本校验 8 组操作与结果，退出 0。所有操作的 `pageerror` 与 `console.error` 捕获数均为 0。

| 检查 | 实际结果与可复查步骤 |
| --- | --- |
| 门店首页与经营入口 | 首页显示「幸福里社区便利店」。清空状态后点击外层「经营动作」进入盘点范围页，看到重点、区域、全店三个入口。此时首页没有「日常进货」入口。[首页截图](evidence/R0-home.png) |
| B 类账实问题的旧例 | 重点盘点录入冰红茶货架 `0`、后仓 `24`，差异页显示账面 `25`、实盘 `24`、差异 `-1`。确认后浏览器中的 `inventoryHistory` 记录实盘 `24`，`orderBook.stock.daily5` 仍为 `25`。在独立检验中切换未提交盘点范围，确认后旧草稿条目清空。[盘点复核截图](evidence/R0-inventory-review.png) |
| 经营动作与草稿 | 日常进货显示两天预计需求 `40 瓶`、建议 `2 箱`、`¥76`。勾选采购，进入并保存清单，显示「等待平台对接」。浏览器状态有 `2 箱`、`¥76` 的草稿，订单数为 `0`，刷新后记录保留。[经营动作截图](evidence/R0-action.png) |
| 经营智能体中台 | 从「辅助视角」进入中台，展开「P0-1 日常补货工作流」，可见「接下来 3 天」口径。该口径与同次走查门店显示的两天并存。[中台截图](evidence/R0-engine.png) |
| 彩华运营 | 进入总览，显示 6 个代表门店样本、300 家试点、218 家本周活跃。可以进入「数据健康与门店资产」。[运营总览截图](evidence/R0-admin.png) |
| 窄屏与浏览器错误 | 375px 首页无页面级横向溢出，能点进重点盘点输入。上述浏览器样本未捕获到浏览器 `pageerror` 或 `console.error`。[窄屏截图](evidence/R0-narrow.png) |

R0 复核的是现有功能与缺口。AC-02 的无盘点补货路径在旧版出现实际阻断。AC-03 的账面、有效量和在途的验收口径在旧版没有统一实现，旧版实测值如上。AC-20 的生产构建子项已有旧版证据。其余新版 AC-01～AC-20 条件和 S01～S07 属于后续轮次，未按目标值验收。

## 业务链核对与模块迁移

| 旧链及确认的代码证据 | 目标职责与迁移办法 |
| --- | --- |
| [main.tsx:31](../../src/main.tsx#L31)、[Mobile.tsx:54](../../src/Mobile.tsx#L54) 根据 `countedAt` 重写经营路由并控制四类按钮，问答入口也遵守同一门槛。 | R1 接入三端共同的门店/时钟框架。R2 拆开盘点、诊断与经营，R3 接统一建议。R6 保留品牌外框和手机样式，改为四导航与独立控制台。 |
| [Inventory.tsx:41](../../src/Inventory.tsx#L41) 只持有一份活动会话，换范围可清除已录入的草稿。[storeInventory.ts:198](../../src/storeInventory.ts#L198) 的重点盘点固定最多 3 项，建议只看当前会话记录。[storeInventory.ts:205](../../src/storeInventory.ts#L205) 只有货架和后仓均录入才给旧实盘合计。 | R2 用按门店/范围/会话保存的草稿，确认字段增量进入货盘事实。复用输入、差异复核、历史卡片，支持局部提交与实际位置关系。 |
| [storeInventory.ts:214](../../src/storeInventory.ts#L214) 的 `confirmInventoryCount` 写 `inventory` 和 `inventoryHistory`。[orders.ts:47](../../src/orders.ts#L47) 的 `storeItemFacts` 读 `orderBook` 和场景样例，因此中台/旧库存计算继续读取原账。 | R1 的货盘、事件与选择器提供一套来源，R2 盘点确认通过服务写有效事实，保留 ERP 原账及差异。 |
| [data.ts:114](../../src/data.ts#L114) 为 `scene` 维护商品和销量/账面/在途样例。[orders.ts:41](../../src/orders.ts#L41) 用名称、规格和单位找同款，`regional-oolong` 特判。[storeInventory.ts:145](../../src/storeInventory.ts#L145) 用商品 ID 集合划分区域。 | R1 用 9 个 canonical SKU、3 店各自的经营关系和显式空间/批次；场景引用同一 SKU。20 个同类样本只读，与可操作门店隔离。 |
| [storeInventory.ts:219](../../src/storeInventory.ts#L219) 用实盘和两天需求算补货。[EngineHub.tsx:21](../../src/EngineHub.tsx#L21) 展示三天固定说明，结果使用旧 `state.lines`；[orders.ts:56](../../src/orders.ts#L56) 依赖预设 `item.qty`、原库存和在途算调整。 | R3 用同一决策函数和版本化输入，A 三天、B 指定场景两天；跟踪时窗、可售库存、到货、异常和业务依据。 |
| [storeInventory.ts:86](../../src/storeInventory.ts#L86) 默认累加同 SKU 的采用量并以主来源定价。[orders.ts:119](../../src/orders.ts#L119) 以已有覆盖量处理追加。节日还从旧 `lines` 进入新快照。 | R3 将二者迁移至统一需求时窗和采购草稿服务。重叠日按节日覆盖、非重叠日可累计，已确认在途只扣减一次。复用 `Quantity`、`ProductSpecifications` 和行动卡片。 |
| [InventoryActions.tsx:86](../../src/InventoryActions.tsx#L86) 只显示本机草稿。[storeInventory.ts:317](../../src/storeInventory.ts#L317) 保存到盘点/执行快照。`state.lines/sheet/activity/orderBook` 另有旧履约逻辑，`ExecutionSummary.tsx`、`StoreOrders.tsx` 未从 `main.tsx` 的组件树接入。`EnginePanel.tsx`、`StoreReport.tsx`、`ShelfReviews.tsx` 也无实际入口引用。 | R4 收敛建议决策→任务→采购草稿→订单→收货为单链。保留可复用的采购与反馈控件，迁移后由 R6 依据实际引用删除旧链。 |
| [AdminOverview.tsx:21](../../src/AdminOverview.tsx#L21) 维护六组静态试点数据，[AdminOverview.tsx:65](../../src/AdminOverview.tsx#L65) 叠加 `activity` 与部分平台计划互动。资产、策略、商品池、活动台账和试卖抽屉有现成组件。 | R5 复用彩华框架与资源交互，计划和反馈使用共享事件。按授权、计划版本和门店聚合，样本及真实模拟业务分开。 |
| [main.tsx:112](../../src/main.tsx#L112) 将操作提升为 `learnedRules` 文本，[EngineHub.tsx:198](../../src/EngineHub.tsx#L198) 和 `Admin.tsx` 读取它来展示，未发现算法查阅此数组。 | R5 建立记忆生命周期和范围，确认才生效，在首次新品试卖中调用并展示引用版本。 |
| [Mobile.tsx:67](../../src/Mobile.tsx#L67) 通过关键词意图分支返回预设提示，[inventoryReport.ts:4](../../src/inventoryReport.ts#L4) 用三款特例别名和正则识别，[InventoryBatch.tsx:11](../../src/InventoryBatch.tsx#L11) 默认引用冰红茶示例。 | R2 保留预览与确认的有效交互，按统一 SKU 别名匹配。R6 问答的查询用 selector，写入先预览再通过统一命令执行。识别保留可控模拟。 |
| [state.ts:8](../../src/state.ts#L8) 使用 `yuehe-retail-demo-v1`；[main.tsx:55](../../src/main.tsx#L55) 通过系统时间重载和过期，所有视角共用旧全局状态，没有可操作样板店隔离。 | R1 使用新 `schemaVersion` 和 `yuehe-retail-demo-v2`，旧存储保留。业务时钟自 `2026-09-28 09:00 Asia/Shanghai` 起，仅随命令前进。按门店及 SKU/位置读取事实。重置需确认，持久化先验证版本，R6 补检查点和快照恢复。 |

## 验证策略与分轮任务

| 阶段 | 实施及门禁证据 |
| --- | --- |
| R1 | 用契约和服务测试验证 3 店、9 SKU、20 只读样本、5 资源，统一单位/外键、A 7/7、B 2/7、C 总数未知，B 冰红茶 560 且末 4 天为 0，初始订单和批次一致，事件幂等、隔离、刷新以及模拟日期。三端实际展示同一事实。 |
| R2 | 盘点草稿、部分核验、零与未知、记录历史和诊断复用。用 S02/S03/S04 验证 25/-5、覆盖 2/7→3/7→4/7→5/7 和 C 仅在完全核验后得到 24。 |
| R3 | 用纯函数、事务和建议版本测试验证 A 水 3 箱/108 元、暂停 14 日、布丁 6 杯，B 补架 12/采购 0，A 统筹 14 箱/504 元，日常已订 3 箱仅追加 11，重叠 5 箱。 |
| R4 | 用状态迁移、库存逐行断言和三端走查验证草稿、订单、部分收货、异常、库存守恒、暂停复核、跨日和刷新。S05 验收 12 瓶、在途 0，入库 336、销售 342。 |
| R5 | 用真实模拟事件和界面验证 A/B 入选、C 待核验、20 样本隔离、漏斗和授权。S07 观察销量 12/余货 3/售罄 80%/收入 72/已售毛利 24，以及记忆 2→1→2 箱。 |
| R6 | Playwright 隔离存储，点击真实入口跑 S01～S07；覆盖切换门店/视角、重复操作、刷新、跨日、最窄视口、拒绝及数据不足。逐条记录 AC-01～20，并构建、核对新版分享方式。 |

R1 优先保留现有运行依赖。可用 Node 24 内置测试运行器和明确的 TS 转译入口执行契约测试，继续使用系统 Playwright 做浏览器测试；需要让 `npm ci` 后的测试在其他环境独立运行时，将测试依赖锁定到项目或记录浏览器安装命令。生产构建作为每轮独立检查。所有金额按整数分、所有库存按最小零售单位；来源时间和版本作为回归证据。覆盖率按有效总库存计算，单位置数不提升覆盖率。S05 的关键回归是库存何时实际增加，S06/S07 的关键回归是触达、履约、销售与观察结果都由独立事件推进。

## 风险、审查与门禁

- 紧邻的旧 `orders`、`inventoryHistory`、`campaignBook`、`ops` 状态具有交叉引用。迁移中的旧 UI 如需显示，只能通过只读适配；业务写入迁移到新服务，不并行维护两套可变事实。一次本地操作须校验、产生事件并完整持久化。
- 旧页中的 33 款、两天/三天、冰红茶账面 25/在途 0、平台 300 家、实时时钟和 R1～R6 设定不同。按施工任务书建立独立确定性数据，不从这些样例拼装新版事实。
- 旧分享版经本机 HTTP 单文件服务实际验证。R6 针对新构建和支持 `file://` 的浏览器重新验证，保留 Vite 的运行方式。
- 独立审查从 `git archive` 提取原提交，复查安装 39 个包、构建成功、Chromium 三端可运行、未盘点时经营入口被重定向、捕获的 `pageerror` 为 0。
- R0 门禁满足。本地基线已保留、远程一致、构建及旧端口可运行，已复核旧代码与产品目标的差异。R1 以前的业务缺口均纳入下一阶段迁移或测试。
