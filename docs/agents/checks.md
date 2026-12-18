# 检查命令

`tdd`、`writing-plans`、`systematic-debugging` 等 skill 按小节名读取本文件；改检查命令只改这里。

## 全仓基线

- `pnpm lint`
- `pnpm check:layers`
- `pnpm typecheck`
- 全量 `pnpm test`

## 受影响检查

- 改动文件命令：`npx oxlint --deny-warnings <changed files>`
- `codegraph affected` 列出过半测试文件，或改动落在 `vite.config.ts`、`server/testing/`、`package.json`、`pnpm-lock.yaml` 时，全量 `pnpm test` 即受影响检查
- 改动服务端或会话逻辑时另按 `docs/verification/README.md` 验证（用隔离夹具，不碰正在运行的应用）

## 阶段验收命令

- `pnpm typecheck`

## 测试命令

- 单个测试文件：`npx vitest run <测试文件>`
- 失败用例重跑：`npx vitest run <file> -t <name>`

## 轻档检查

- 改动文件 `npx oxlint --deny-warnings <文件...>`
- 改动服务端时 `npx tsc -p tsconfig.server.json --noEmit`
- `pnpm typecheck` 覆盖改动的生产与测试文件
- 禁列：全量 `pnpm test`、整库 `pnpm lint`

## 依赖方向守卫

- 契约文件：`scripts/check-layer-imports.mjs`（边界测试 `scripts/testing/layer-import-ratchet.test.ts`）
- 查找命令：`rg -n "LAYER_IMPORT_CEILINGS" scripts/check-layer-imports.mjs`
- 检查命令：`pnpm check:layers`

## PR 正文

- `CONTRIBUTING.md` 与 `AGENTS.md`

## 根因记录

- 写入 `todo/`
