# Smell baseline

本文件只供 `code-simplifier` 通道定位 Snapshot 中的简化机会。下列名称是候选搜索词，不是自动违规：

- **Mysterious Name**：命名遮蔽当前职责或约束；
- **Duplicated Code**：同一知识或流程存在多个维护点；
- **Feature Envy**：行为更依赖别处数据，职责落点失真；
- **Data Clumps**：同组数据反复同行，边界缺少真实概念；
- **Primitive Obsession**：原始值承载了需要共同验证的领域规则；
- **Repeated Switches**：同一分支集合散落在多个位置；
- **Shotgun Surgery**：一个行为变化需要触碰许多分散位置；
- **Divergent Change**：一个模块因多类无关原因频繁承担变化；
- **Speculative Generality**：当前需求未使用的抽象、配置或扩展点；
- **Message Chains**：调用方穿透多层对象结构取得行为；
- **Middle Man**：中间层只转发，没有隐藏复杂度；
- **Refused Bequest**：继承关系迫使实现接受不适用的契约。

只有同时满足以下条件才形成 finding：

1. Snapshot 新增或显著恶化了该问题；
2. 能说明当前具体的维护、正确性、性能或验证成本；
3. 最小修复不会扩大 accepted scope 或削弱边界处理；
4. 适用仓库规则没有明确认可当前实现；
5. 问题不只是 formatter、lint 或 typecheck 已覆盖的机械检查。

只有名称、没有当前成本和最小修复方向时跳过。多个名称指向同一 root cause 时只报一个 finding。
