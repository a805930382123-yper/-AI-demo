# 新版 Demo 重构进度

- 原基线为 `main` 的 `811dea9b24e383c58044c16b5b3902d0b4bdcca9`，施工分支为 `refactor/retail-agent-v2`。
- R0 报告和截图随 `R0: capture original demo baseline` 提交。其 SHA 可用 `git log -1 --format=%H -- docs/rebuild/R0-baseline.md` 查询。

| 轮次 | 状态 | 工作与进入下一轮的条件 |
|---|---|---|
| R0 | 已独立验收通过 | [基线审计](R0-baseline.md) 已记录原版双库存/采购口径、旧入口、构建及浏览器证据；未变更契约。 |
| R1 | 已独立验收通过 | [R1 报告](R1-report.md)。三端统一读取、模拟时钟、独立版本化存储和合成 fixtures；13 项测试通过。对应提交 R1: unify ledger and demo fixtures。 |
| R2 | 独立复验通过 | [R2 报告](R2-report.md)。已修复 AC-07 的明确未知位置被漏算，补核 8+16 后才得 24。累计 27 项测试通过；返修提交 R2: block totals with unresolved positions。 |
| R3 | 已独立验收通过 | [R3 报告](R3-report.md)。统一诊断缺口、建议和采购协调，保留版本及确认快照。S01/S02/S05 决策断言通过，累计 40 项测试通过。 |
| R4 | 已独立复验通过 | [R4 报告](R4-report.md)。S02 库存守恒、S05 逐笔对账、三端订单与任务一致、跨日恢复已验证。销售、收货和补架后的旧盘点草稿会保留并要求复核，累计 53 项测试通过。 |
| R5 | 施工与验证完成，待独立验收 | [R5 报告](R5-report.md)。双入口同源匹配、版本化发布、计划响应、授权、试卖评估、实际记忆引用及三端追溯已验证，累计 59 项测试通过。 |
| R6 | 待 R5 放行 | 三端导航、控制台、问答和可重放检查点；执行全链路验收、构建、分享版与交付说明。 |
