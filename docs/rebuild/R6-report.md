# R6 三端收口、演示控制台和交付报告

本轮基于本地 `refactor/retail-agent-v2` 的 `6a111b16987020d0f50fff04bb179335b2caf799`。施工提交为 `R6: finish demo navigation checkpoints and verification`，SHA 可用 `git log -1 --format=%H -- docs/rebuild/R6-report.md` 查询。

## 交付

- 门店提供今日、货盘、任务、我的四项底栏。今日简报读取统一问题、建议和任务，可直达核验、任务和问答。货盘支持查找商品或位置、核对库存和查看历史。我的门店包括日常采购预算、试卖约束、记忆与授权。
- 中台提供运行总览、数据与货盘、经营诊断、决策与任务、记忆中枢、效果评估六个侧栏。彩华提供运营总览、门店资产、经营机会、资源与策略、执行与成效、数据与权限六个侧栏。模块使用同一实体、事件和授权读取口径。
- 外层控制台可切换门店与视角、推进模拟时钟、切换天气或直达模拟销售/收货，支持七个检查点、重置和恢复上次进度。检查点由初始 fixtures 和合法命令前缀建立，复盘点停在待确认复盘，保留交互入口。
- 问答支持补货查询、建议解释、区域诊断、外部采购和补架。写入前展示预览，确认调用原业务命令；外采草稿仍须在采购页确认。
- 移除了从新版应用、构建入口和测试均无引用的 36 个 V1 模块。保留在新版盘点和采购中复用的识别解析、调量控件及样式。V1 提交保留在 Git 历史。

## 验证与交接

- `npm test` 64/64 通过；`npm run test:e2e` 9/9 通过，其中 S01–S07 分别有可复跑浏览器流程；`npm run build` 通过。浏览器验证移动宽度、三端切换、授权撤回、幂等相关操作、跨日和刷新。
- 新增 `src/fixtures/checkpoints.ts`、`src/domain/questions.ts`、`src/views/StoreQuestions.tsx`、`tests/browser.e2e.mjs` 和 `tests/r6.test.ts`。更新应用入口、三端外壳及相关业务 UI，沿用原状态、持久化 API 及样式。
- [最终验收矩阵](final-acceptance.md) 逐项关联 20 条验收证据。[README](../../README.md) 和 [讲解脚本](demo-script.md) 提供可运行、可演示的交付入口。
- 三端截图保存为 [门店今日](r6-screenshots/01-mobile-today.png)、[中台计算追溯](r6-screenshots/02-hub-trace.png)、[彩华计划预览](r6-screenshots/03-platform-plan.png)。
- 施工侧门禁通过。分享版独立打开证据由打包施工提交提供，最终独立验收由总控完成。
