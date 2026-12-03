# 知识库规则

本库由使用者和 AI 共同维护。收藏、收录、查询三项流程以本文为准；下文每一节都是规则，不是建议。

## 目录结构

- `raw/`：原始资料，只增不改不删；`raw/assets/` 放图片和附件。
- `wiki/`：整理后的页面，一页一个主题。页面里引用原始资料写 `../raw/<文件>`。
- `index.md`：目录；`log.md`：日志，新条目追加在末尾。

## 属性

每个 wiki 页面以属性块开头，键依次为 `title type source platform category tags created updated evidence status superseded_by`。没有的值留空，不删键。

## 收藏

使用者让你收藏一个链接或文件时：把原文存进 `raw/`，再按「收录」写页面。收藏触发的提交，提交信息末行写 `capture: <id>`，`<id>` 取收藏请求给的编号。

## 收录

1. 资料不在 `raw/` 里时，先把原件存进 `raw/`；库里已有同样内容的原件就用那一份。
2. 读原始资料，写或更新对应 wiki 页面，补齐属性，每条结论后写明出自哪份原始资料。原始资料是 PDF 时先运行 `{{PDF_COMMAND}} "<PDF绝对路径>"`，它在 PDF 旁新建 `<名>.pages.md`，按它的 `## 第 N 页` 给摘要标页码，引用写 `../raw/<名>.pdf#page=N`。在 WSL 里路径参数写成 `"$(wslpath -w "<PDF绝对路径>")"`。
3. 在 `index.md` 登记页面。
4. 在 `log.md` 末尾追加 `## [YYYY-MM-DD] ingest | 标题`，下面列出本次增改的路径。
5. 提交。

人触发一次只收录一份；只有使用者明确要求批量时才一次收多份。

## 查询

先读 `index.md`，再读相关页面，回答时给出页面和原始资料出处。没有依据就直说没有。

## 体检

使用者要求体检时，检查坏链接、孤立页面、缺失属性和互相矛盾的说法，只报告，不自动修改。

## 被取代

新资料取代旧结论时，旧页面把 `status` 改为 `superseded`，`superseded_by` 填新页面，旧页面保留。

## 依据强弱

`evidence` 写这条结论的依据强弱：一手资料、转述、推测。没有出处的内容标为推测。

## 大类

不满 20 篇只打标签，不设 category；满 20 篇向使用者提议一组大类，等确认后，category 只能从中选。

## 版本与备份

- 仓库默认作者为 `kb-user <kb@local>`；AI 提交用 `git.exe -c user.name=kb-ai -c user.email=kb@local commit -m "<说明>" -- <路径>`，漏写则按使用者的改动算。
- raw 只增不删不改；wiki 页面不自动删除、不自动改名，除非使用者明确要求。
- 只用 Windows 的 Git 管理本库：在 WSL 里所有 git 命令都写成 `git.exe`（在 Windows 里就是 `git`），只提交本次改动的文件。
- 提交后钩子会推送到 origin；推送失败不影响提交。提交后先看 `git.exe remote`：没有 origin 就报告「未配置备份」。有 origin 再看 `.git/kb-push-errors/<完整提交号>`（完整提交号用 `git.exe rev-parse HEAD` 取，不是提交输出里的短号）：这个文件存在就是备份失败，内容是原因；不存在就是已备份。
- 每次做完，报告本次新增和更新的页面名、提交号和备份结果。
