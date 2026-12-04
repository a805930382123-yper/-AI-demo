# R1 统一数据底座、事件和模拟环境

基线为本地 `refactor/retail-agent-v2` 的 R0 提交 `ef16f45`。本轮提交主题为 `R1: unify ledger and fixtures`，可用 `git log -1 --format=%H -- docs/rebuild/R1-report.md` 查询。

## 交付

- `src/domain/types.ts` 定义三端共用的门店、统一 SKU、经营关系、位置、批次、账面与有效事实、订单、事件及模拟时钟。事实字段保留来源、业务时间和版本。数量为最小零售单位，金额以整数分计算。
- `src/fixtures/` 生成 3 家可操作门店、9 款共享商品、20 家只读样本、5 个资源，以及逐日 POS、库存、批次和确认订单。A 的牛奶 12 盒和 B 的冰红茶 30 瓶分别来自各自确认订单；C 的 72 瓶历史采购不计当前库存或在途。
- `src/services/businessService.ts` 提供交易式命令执行、事件记录、操作 ID 去重。真实模拟销售先验库存与时间，再更新有效总量与位置置信度，保留 ERP 记录。时钟只由业务命令前进；初始订单到期事件已排入队列，履约处理在 R4 接入。
- `src/services/persistence.ts` 和 `src/main.tsx` 使用带 `schemaVersion: 2` 的 `yuehe-retail-demo-v2`，保留 v1。重置前显示确认并可导出。写入前检查浏览器当前存储是否仍为上一次读取的快照；发现另一页面已保存时提示刷新。
- `src/views/` 的新版三端外壳、商品详情与货盘共享 `src/selectors/business.ts`。彩华按样板门店权限显示操作事实；C 只提供获授权的采购和建档内容。旧页面与 `data.ts`、`state.ts`、`orders.ts` 暂留源码参考，旧入口已从新版 `main.tsx` 解除，旧链没有写入新版业务状态。
- 测试依赖按锁文件安装了 Vitest 和 Playwright，仅用于开发。`npm test` 运行领域/持久化测试，`npm run test:e2e` 运行 Chromium 浏览器测试。环境的复验方式是 `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:e2e`；普通环境可用 `npx playwright install chromium` 安装测试浏览器。

## 运行与验收

| 检查 | 实际结果 |
| --- | --- |
| `npm ci --offline --cache /tmp/ai-demo-npm-cache` | 退出 0，按锁文件安装 77 个包，验证新增测试工具可重装。 |
| `npm run build` | 退出 0，TypeScript 检查与 Vite 生产构建成功。 |
| `npm test` | 11 个测试通过。断言唯一 ID、外键、单位、初始库存及到货、位置及批次、逐日销售、样本、权限，验证命令幂等、拒绝超卖、持久化恢复、旧键保留。 |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:e2e` | 3 个用例通过。B 的饮用水在三端都为 `SKU-001`、账面与有效均 `40 瓶`；切 C 的彩华仅显示采购 `72 瓶`。模拟时间推进和刷新恢复，导出、取消、确认重置可实际操作。375px 页面无横向溢出。 |
| A/B/C 口径 | A 有效总库存 `7/7`，B `2/7`，C 经营总数未知。B 冰红茶 28 天 `560` 瓶，最后四日为 `0`；账面 `30`、有效未知、在途 `30`。SKU-006 参照中位数 `12`、SKU-009 中位数 `24`。 |
| AC-01、AC-16 | R1 相应子项通过，三端初始共享事实与门店隔离、同命令/销售事件去重、模拟时间和存储恢复均实测。任务、记忆、到期事件执行与最终三端同源联动分别由 R4、R5 验收。 |

[桌面界面](evidence/R1-desktop.png) · [门店窄屏](evidence/R1-mobile.png)

## 独立审查与 R2 门禁

独立审查复跑 Vitest 3.2.7 的 11/11 用例、Chromium 3/3 及生产构建，均退出 0。审查核对合成门店与各口径，以及旧写入链已解除。R6 恢复外部快照时须进一步验证字段和外键关系。

R1 可启动，三端可查询同一状态，库存事实、旧数据保留和基础隔离可复验。业务状态快照只保存在同一浏览器；写入检测提供普通多页面冲突提示。R2 将接入盘点会话、增量确认、统一诊断与问题池。R3 才接建议和采购决策，R4 完成到货、批次库存及任务闭环。因此当前界面提供事实与数据状态，经营建议、订单执行、自动业务时间事件未以静态状态模拟。旧分享文件仍属于 R0 版本。
