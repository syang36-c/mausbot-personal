#!/usr/bin/env python3
"""规划集（plan.md / tasks.md）的确定性检查、初始化、审核提示词生成，以及执行轮次的分批与合并。

用法（在仓库根目录运行）：
  plan_tasks.py init <规划目录> [--topic <主题>] [--reviewer <审核者>] [--executor <执行者>] [--model <模型>] [--force]
                                             初始化 plan.md / tasks.md / state.md 骨架
  plan_tasks.py next <规划目录>              当前 B#、行号范围、Ponytail 审核是否到期及覆盖范围
  plan_tasks.py round <规划目录>             本轮各批 B#；多于一批时各批互不读写同一文件，并给出基准提交
  plan_tasks.py merge <规划目录> <工作树> <基准> <B#>...  把一批在独立工作树里的改动并回主工作树并移除该工作树
  plan_tasks.py lint <规划目录>              规划期：字段、AC 覆盖、条目与 B# 的长度上限、先读与需要修改的文件和符号
  plan_tasks.py review-prompt <规划目录> [--repo-root <路径>]
                                             生成按档位与触发条件预填充的计划审核提示词
"""

import argparse
import ast
import itertools
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

REVIEW_EVERY = 4
MAX_BATCHES = 3
PLANNING_FILES = {"plan.md", "tasks.md", "spec.md", "state.md"}
FILE_TOKEN = re.compile(r"`([\w./@\[\]-]+\.\w+)")
PATH_REF = re.compile(r"`([\w./@\[\]-]+\.\w+)(?:::([\w.]+))?")
FILE_EXTENSIONS = {
    ".py",
    ".pyi",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".vue",
    ".json",
    ".toml",
    ".yaml",
    ".yml",
    ".md",
    ".sh",
    ".css",
    ".scss",
    ".html",
    ".sql",
    ".txt",
    ".ini",
    ".cfg",
    ".xml",
    ".csv",
}
DEFINITIONS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
REQUIRED_FIELDS = (
    "计划依据",
    "先读",
    "检查位置",
    "验证入口",
    "用例",
    "执行命令",
    "当前失败原因",
    "需要修改",
)
SEARCH_EXEMPT_FIELDS = ("检查位置", "验证入口", "用例", "当前失败原因", "需要修改")
MAX_READ_FIRST = 4
ALLOWED_EXTRA_TRIGGERS = {
    "共享代码",
    "跨模块公开接口",
    "安全权限",
    "安全/权限",
    "持久化",
    "共享样式",
}
FULL_TIER_TRIGGERS = {"跨模块公开接口", "安全权限", "安全/权限", "持久化"}
TEMPLATE_PLACEHOLDERS = (
    "[主题]",
    "[标题]",
    "[选择的做法]",
    "[条目标题]",
    "[主语 + 动词 + 可观察结果",
    "[测试文件路径]",
    "[稳定公开接口]",
    "[输入] → [期望值",
    "[针对性测试命令]",
    "[一句话：哪个符号现在缺什么]",
    "[生产文件::符号]",
    "[可执行命令]",
    "[覆盖完整交付范围的命令]",
    "[本次改动实际需要的",
    "[文件名]",
    "[目标测试路径]",
    "[真实入口 → 操作 → 最终结果",
    "[一个可观察断言",
    "[另一个独立验收结果]",
    "[子代理 / 跨模型 / 主代理",
    "[轻档 / 全档",
    "[子代理 / 主代理",
    "[写这份计划的主代理模型名",
    "[仅 `[契约]` 或 `[前置]`",
    "[事实 → 影响的步骤",
    "[共享代码 / 跨模块公开接口",
    "[本阶段受影响检查",
    "[可以继续下一阶段的可观察结果]",
    "[阶段验收；未分阶段时删除]",
    "<YYYY-MM-DD>",
    "<topic>",
    "<源包>",
    "<目标包>",
    "<契约名>",
    "<测试文件>",
    "<验证入口>",
    "由 B# 补",
    "最终文档必须删除所有示例和未解释占位符",
    "默认直接按顺序列出 `B#`",
    "搜索型 RED 删除",
    "规划时不创建本节",
    "[选定做法，一两句",
    "[调用方/使用者可见契约",
    "[涉及新建/移动/跨包",
    "[什么]",
    "[什么（由 B# 补",
    "[跨 `B#` 共用事实",
    "[单条可观察断言",
    "[另一独立验收结果]",
    "[需要的 lint/typecheck",
    "[预期结果]",
    "[预期结果；无则删]",
    "[真实入口 → 操作 → 最终结果",
    "[标题]",
    "[RED 不符 / GREEN 发现",
    "交付前删尽方括号占位符",
    "规划时不建本节",
    "[子代理 / 跨模型 / 主代理]",
    "[轻档 / 全档]",
    "[子代理 / 主代理]",
    "[主代理模型名]",
    "[主语 + 动词 + 可观察结果]",
    "[仅 `[契约]`/`[前置]` B 填 `B#`；其余删]",
    "[测试文件::先例]",
    "[事实 → 影响；无则删]",
    "`[输入]`",
    "[期望字面量]",
    "[缺什么，一句话]",
    "[承担职责，一句话；新建写明「新建」]",
    "[触发项]",
    "`[命令]`",
    "[预期]",
    "[阶段检查 + mypy]",
    "[真实入口 → 操作 → 结果]",
    "[可观察结果]",
    "[阶段验收；未分阶段时删]",
    "[结果]",
    "分阶段才加 `## 阶段",
)
MAX_CASES = 3
MAX_BEHAVIOR_CHARS = 2500
MAX_PLAN_ENTRY_CHARS = 1000
MAX_FIX_ENTRY_CHARS = 400
HEADING = re.compile(r"^### (✅ )?(B\d+) \[([^\]]*)\]")


@dataclass
class Behavior:
    id: str
    done: bool
    tags: str
    stage: int
    start: int  # 1-based 标题行号
    end: int
    text: str

    def field(self, name: str) -> str | None:
        # shortcut: 取 B# 文本里第一处「名称: `值`」，值里不能有反引号
        match = re.search(rf"{name}: `([^`]+)`", self.text)
        return match.group(1) if match else None

    def field_lines(self, *names: str) -> list[str]:
        """这些字段所在的行及其续行。"""
        found: list[str] = []
        depth = None
        for line in self.text.splitlines():
            indent = len(line) - len(line.lstrip())
            if line.lstrip().startswith(tuple(f"- {name}:" for name in names)):
                depth = indent
            elif depth is not None and line.strip() and indent <= depth:
                depth = None
            if depth is not None:
                found.append(line)
        return found

    def files(self, *names: str) -> set[str]:
        """这些字段及其续行里反引号内带扩展名的路径（`::符号` 之前的部分）。"""
        return {
            token
            for line in self.field_lines(*names)
            for token in FILE_TOKEN.findall(line)
            if _looks_like_file_path(token)
        } - PLANNING_FILES

    def declared_names(self) -> set[str]:
        """`需要修改` 里反引号内写出的符号名：`文件::符号` 取符号部分，不带路径的整段都算。"""
        found: set[str] = set()
        for line in self.field_lines("需要修改"):
            for span in re.findall(r"`([^`]+)`", line):
                if "§" not in span and ("::" in span or "/" not in span):
                    found.update(re.findall(r"[A-Za-z_]\w*", span.rpartition("::")[2]))
        return found


def main(argv: list[str]) -> int:
    parser = _build_parser()
    if len(argv) < 2:
        parser.print_help(sys.stderr)
        return 2
    try:
        parsed = parser.parse_args(argv[1:])
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 2
    handlers = {
        "init": lambda args: _run_init(args.plan_dir, args),
        "next": lambda args: cmd_next(args.plan_dir, []),
        "round": lambda args: cmd_round(args.plan_dir, []),
        "merge": lambda args: cmd_merge(args.plan_dir, args.rest),
        "lint": lambda args: cmd_lint(args.plan_dir, []),
        "review-prompt": lambda args: _run_review_prompt(args.plan_dir, args.repo_root),
    }
    return handlers[parsed.command](parsed)


def cmd_init(plan_dir: Path, args: list[str]) -> int:
    """从同级 templates/ 初始化规划目录的 plan.md、tasks.md 与 state.md 骨架。"""
    return main(["plan_tasks.py", "init", str(plan_dir), *args])


def cmd_next(plan_dir: Path, _args: list[str]) -> int:
    tasks_text = (plan_dir / "tasks.md").read_text(encoding="utf-8")
    behaviors = parse_behaviors(tasks_text)
    reviewer = re.search(r"\*\*Ponytail 审核者\*\*：\s*(\S+)", tasks_text)
    reviewer_name = reviewer.group(1) if reviewer else "子代理"
    current = next((b for b in behaviors if not b.done), None)
    if current is None:
        print("全部 B# 已完成：进入最终检查")
        return 0
    covered = review_due(behaviors, reviewer_name).get(current.id)
    print(f"当前: {current.id}（tasks.md 第 {current.start}–{current.end} 行）")
    if covered:
        print(
            f"Ponytail 审核: 本 B# 到期，审核者 {reviewer_name}，覆盖 {' '.join(covered)}"
        )
    else:
        print("Ponytail 审核: 本 B# 未到期，直接标 ✅")
    return 0


def cmd_round(plan_dir: Path, _args: list[str]) -> int:
    behaviors = parse_behaviors((plan_dir / "tasks.md").read_text(encoding="utf-8"))
    batches = round_batches(behaviors)
    if not batches:
        print("全部 B# 已完成：进入最终检查")
        return 0
    stage = batches[0][0].stage
    left = sum(not b.done and b.stage == stage for b in behaviors) - sum(
        map(len, batches)
    )
    if len(batches) == 1:
        print("本轮 1 批，在主工作树执行")
    else:
        print(f"本轮 {len(batches)} 批，各批互不读写同一文件：每批一个独立工作树")
        print(f"基准: {snapshot()}")
    for number, batch in enumerate(batches, 1):
        items = "、".join(f"{b.id}（第 {b.start}–{b.end} 行）" for b in batch)
        print(f"批 {number}: {items}")
    print(
        f"本轮之后本阶段还剩 {left} 个 B#" if left else "本轮完成后本阶段的 B# 全部完成"
    )
    return 0


def cmd_merge(plan_dir: Path, args: list[str]) -> int:
    if len(args) < 3:
        print(__doc__, file=sys.stderr)
        return 2
    worktree, base, ids = Path(args[0]).resolve(), args[1], args[2:]
    registered = {
        Path(line.split(" ", 1)[1])
        for line in git("worktree", "list", "--porcelain").splitlines()
        if line.startswith("worktree ")
    }
    if (
        worktree == Path(git("rev-parse", "--show-toplevel"))
        or worktree not in registered
    ):
        print(f"{worktree} 不是本仓库的另一个工作树")
        return 2
    # 工作树不在基准上时，它与基准的差异里混着别的提交，并回去会改掉主工作树里无关的文件
    if git("rev-parse", "HEAD", cwd=worktree) != git("rev-parse", base):
        print(f"{worktree} 的 HEAD 不是基准 {base}，未合并")
        return 1
    git("add", "-A", cwd=worktree)
    changed = git("diff", "--cached", "--name-only", base, cwd=worktree).splitlines()
    if changed:
        patch = subprocess.run(
            ["git", "diff", "--cached", "--binary", base],
            cwd=worktree,
            capture_output=True,
            check=True,
        ).stdout
        check = subprocess.run(
            ["git", "apply", "--check", "-"], input=patch, capture_output=True
        )
        if check.returncode:
            print(f"与主工作树冲突，未合并，工作树保留在 {worktree}:")
            print(check.stderr.decode(errors="replace").strip())
            return 1
        subprocess.run(["git", "apply", "-"], input=patch, check=True)
    behaviors = parse_behaviors((plan_dir / "tasks.md").read_text(encoding="utf-8"))
    declared = set().union(
        *(b.files("检查位置", "需要修改") for b in behaviors if b.id in ids)
    )
    print(f"已并入 {len(changed)} 个文件: {' '.join(changed) or '无改动'}")
    extra = [name for name in changed if not same_file({name}, declared)]
    if extra:
        print(f"不在 {' '.join(ids)} 的检查位置和需要修改里: {' '.join(extra)}")
    removed = subprocess.run(
        ["git", "worktree", "remove", "--force", str(worktree)],
        capture_output=True,
        text=True,
    )
    if removed.returncode:
        print(f"工作树未能移除: {removed.stderr.strip()}")
    subprocess.run(
        ["git", "branch", "-D", f"worktree-{worktree.name}"], capture_output=True
    )
    return 0


def cmd_lint(plan_dir: Path, _args: list[str]) -> int:
    report = _analyze_plan(plan_dir)
    for problem in report.problems:
        print(problem)
    print(report.summary_line)
    print(report.lint_line)
    return 1 if report.problems else 0


def cmd_review_prompt(plan_dir: Path, args: list[str]) -> int:
    """按档位与 architect 触发条件生成已填充的计划审核提示词。"""
    return main(["plan_tasks.py", "review-prompt", str(plan_dir), *args])


def plan_entries(plan_text: str) -> dict[tuple[str, str], str]:
    """(所在 `##` 节, `###` 标题) -> 条目正文。"""
    found: dict[tuple[str, str], list[str]] = {}
    section, key = "", None
    for line in plan_text.splitlines():
        if line.startswith("## "):
            section, key = line[3:].strip(), None
        elif line.startswith("### "):
            key = (section, line[4:].strip())
            found[key] = []
        elif key:
            found[key].append(line)
    return {key: "\n".join(lines).strip() for key, lines in found.items()}


def parse_behaviors(tasks_text: str) -> list[Behavior]:
    lines = tasks_text.splitlines()
    behaviors: list[Behavior] = []
    stage = 0
    starts: list[tuple[int, re.Match[str], int]] = []
    for index, line in enumerate(lines):
        if re.match(r"^## 阶段", line):
            stage += 1
        match = HEADING.match(line)
        if match:
            starts.append((index, match, stage))
    for index, match, stage_number in starts:
        end = next(
            (
                i
                for i in range(index + 1, len(lines))
                if lines[i].startswith(("### ", "## "))
            ),
            len(lines),
        )
        behaviors.append(
            Behavior(
                match.group(2),
                bool(match.group(1)),
                match.group(3),
                stage_number,
                index + 1,
                end,
                "\n".join(lines[index:end]),
            )
        )
    return behaviors


def round_batches(behaviors: list[Behavior]) -> list[list[Behavior]]:
    """当前阶段下一轮的各批 B#：每批不超过 REVIEW_EVERY 个，最多 MAX_BATCHES 批。

    两个 B# 有牵连（一个写的文件另一个读或写，或一个的正文提到另一个的编号）就归同一组，
    组内按编号顺序执行；不同组之间没有牵连，可以同时执行。
    """
    current = next((b for b in behaviors if not b.done), None)
    if current is None:
        return []
    pending = [b for b in behaviors if b.stage == current.stage and not b.done]
    writes = {b.id: b.files("检查位置", "需要修改") for b in pending}
    # 写不出文件的 B# 无法证明与别人无关：它单独成批，它之后的 B# 不提前
    barrier = next((i for i, b in enumerate(pending) if not writes[b.id]), len(pending))
    if barrier == 0:
        return [[pending[0]]]
    pending = pending[:barrier]
    # shortcut: 牵连只看这三类字段和编号引用，测试会 import 的其他文件不解析；
    # 漏掉的牵连由执行者的 RED 不符和合并后的重跑暴露，出现过再补
    reads = {b.id: writes[b.id] | b.files("先读") for b in pending}
    group = {b.id: [b] for b in pending}
    for a, b in itertools.combinations(pending, 2):
        if group[a.id] is not group[b.id] and (
            same_file(writes[a.id], reads[b.id])
            or same_file(writes[b.id], reads[a.id])
            or re.search(rf"\b{a.id}\b", b.text)
            or re.search(rf"\b{b.id}\b", a.text)
        ):
            merged = sorted(group[a.id] + group[b.id], key=pending.index)
            for member in merged:
                group[member.id] = merged
    groups = list({id(g): g for g in group.values()}.values())
    # 最长的组先开工：它决定这个阶段还要几轮
    groups.sort(key=lambda g: (-len(g), pending.index(g[0])))
    batches = [g[:REVIEW_EVERY] for g in groups[:MAX_BATCHES]]
    for g in groups[MAX_BATCHES:]:
        room = [b for b in batches if len(b) + len(g) <= REVIEW_EVERY]
        if room:
            min(room, key=len).extend(g)
    return sorted(
        (sorted(batch, key=pending.index) for batch in batches),
        key=lambda batch: pending.index(batch[0]),
    )


def same_file(left: set[str], right: set[str]) -> bool:
    """两组路径是否指向同一个文件；`en-US/chat.ts` 这类省略前缀的写法按路径后缀相等算同一个。"""
    return any(
        a == b or a.endswith("/" + b) or b.endswith("/" + a)
        for a in left
        for b in right
    )


def snapshot() -> str:
    """把主工作树当前内容（含未提交和未跟踪的文件，不含忽略的）存成不在任何分支上的提交。"""
    with tempfile.TemporaryDirectory() as tmp:
        index = Path(tmp) / "index"
        shutil.copy(git("rev-parse", "--git-path", "index"), index)
        env = {**os.environ, "GIT_INDEX_FILE": str(index)}
        git("add", "-A", env=env)
        tree = git("write-tree", env=env)
    return git("commit-tree", tree, "-p", "HEAD", "-m", "plan_tasks round base")


def git(*args: str, cwd: Path | None = None, env: dict[str, str] | None = None) -> str:
    return subprocess.run(
        ["git", *args], cwd=cwd, env=env, capture_output=True, text=True, check=True
    ).stdout.strip()


def review_due(behaviors: list[Behavior], reviewer: str) -> dict[str, list[str]]:
    """B# -> 它到期时覆盖的 B#。主代理每个都到期；其余阶段内每 REVIEW_EVERY 个、阶段末尾到期。"""
    due: dict[str, list[str]] = {}
    pending: list[str] = []
    for index, b in enumerate(behaviors):
        pending.append(b.id)
        position = sum(other.stage == b.stage for other in behaviors[: index + 1])
        last_in_stage = (
            index + 1 == len(behaviors) or behaviors[index + 1].stage != b.stage
        )
        if reviewer == "主代理" or position % REVIEW_EVERY == 0 or last_in_stage:
            due[b.id] = pending if reviewer != "主代理" else [b.id]
            pending = []
    return due


def find_behavior(plan_dir: Path, behavior_id: str) -> Behavior:
    for behavior in parse_behaviors(
        (plan_dir / "tasks.md").read_text(encoding="utf-8")
    ):
        if behavior.id == behavior_id:
            return behavior
    raise SystemExit(f"tasks.md 里没有 {behavior_id}")


def locate(file_name: str, tracked: list[str]) -> list[Path]:
    """路径指向的文件；`en-US/chat.ts` 这类省略前缀的写法按路径后缀在仓库文件里找。"""
    if Path(file_name).is_file():
        return [Path(file_name)]
    return [Path(name) for name in tracked if name.endswith("/" + file_name)]


def has_symbol(path: Path, symbol: str) -> bool:
    """文件里是否定义了该符号；`类.成员` 逐级进入类体，单段名字在整个文件里找。"""
    *parents, leaf = symbol.split(".")
    scope: ast.AST | None = parse_python(path)
    if scope is None:
        # shortcut: 非 Python 文件按文本查找，两侧不能紧挨 ASCII 标识符字符，注释里出现也算命中；
        # 需要时换成该语言的解析器
        text = path.read_text(encoding="utf-8")
        return (
            re.search(rf"(?<![A-Za-z0-9_$]){re.escape(leaf)}(?![A-Za-z0-9_$])", text)
            is not None
        )
    for part in parents:
        scope = next(
            (
                node
                for node in ast.walk(scope)
                if isinstance(node, DEFINITIONS) and node.name == part
            ),
            None,
        )
        if scope is None:
            return False
    if leaf in defined_names(scope):
        return True
    if not parents and isinstance(scope, ast.Module):
        return leaf in _module_reexports(scope, is_init=path.name == "__init__.py")
    return False


def defined_names(scope: ast.AST) -> set[str]:
    """scope 内定义或赋值的名字（含嵌套的类成员和 `self.x`），不含导入。"""
    names: set[str] = set()
    for node in ast.walk(scope):
        if isinstance(node, DEFINITIONS):
            names.add(node.name)
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            names.add(node.id)
        elif isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Store):
            names.add(node.attr)
    return names


def _module_reexports(module: ast.Module, *, is_init: bool) -> set[str]:
    """提取模块顶层的显式重导出、`__all__` 字符串及 `__init__.py` 顶层导入名。"""
    exported: set[str] = set()
    for node in module.body:
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                if alias.name == "*":
                    continue
                if is_init or alias.asname is not None:
                    exported.add(alias.asname or alias.name.split(".", 1)[0])
        else:
            all_value = _all_assignment_value(node)
            if all_value is not None:
                exported |= _extract_all_strings(all_value)
    return exported


def _all_assignment_value(node: ast.stmt) -> ast.expr | None:
    if isinstance(node, ast.Assign) and _assigns_all(node.targets):
        return node.value
    if (
        isinstance(node, ast.AugAssign)
        and isinstance(node.target, ast.Name)
        and node.target.id == "__all__"
    ):
        return node.value
    if (
        isinstance(node, ast.AnnAssign)
        and isinstance(node.target, ast.Name)
        and node.target.id == "__all__"
    ):
        return node.value
    return None


def _assigns_all(targets: list[ast.expr]) -> bool:
    for target in targets:
        if isinstance(target, ast.Name) and target.id == "__all__":
            return True
        if isinstance(target, (ast.Tuple, ast.List)) and any(
            isinstance(elt, ast.Name) and elt.id == "__all__" for elt in target.elts
        ):
            return True
    return False


def _extract_all_strings(value: ast.expr) -> set[str]:
    if isinstance(value, (ast.List, ast.Tuple, ast.Set)):
        return {
            elt.value
            for elt in value.elts
            if isinstance(elt, ast.Constant) and isinstance(elt.value, str)
        }
    if isinstance(value, ast.Call):
        for kw in value.keywords:
            if kw.arg == "submod_attrs" and isinstance(kw.value, ast.Dict):
                names: set[str] = set()
                for item in kw.value.values:
                    names |= _extract_all_strings(item)
                return names
    return set()


def parse_python(path: Path) -> ast.Module | None:
    """不是 Python、文件不存在或解析不了时返回 None。"""
    if path.suffix not in (".py", ".pyi") or not path.is_file():
        return None
    try:
        return ast.parse(path.read_text(encoding="utf-8"))
    except SyntaxError:
        return None


def _check_required_fields(
    b: Behavior,
    search_type: bool,
    entries: set[str],
    problems: list[str],
) -> set[str]:
    """校验单个 B# 的字段齐全、非空与 `计划依据` 引用，返回引用的条目集合。"""
    for name in REQUIRED_FIELDS:
        field_vals = b.field_lines(name)
        if not field_vals:
            if not (search_type and name in SEARCH_EXEMPT_FIELDS):
                problems.append(f"{b.id}: 缺少字段 `{name}`")
        elif name in ("验证入口", "当前失败原因"):
            head_val = field_vals[0].partition(":")[2].strip()
            tail_val = " ".join(line.strip() for line in field_vals[1:])
            if not head_val and not tail_val:
                problems.append(f"{b.id}: `{name}` 不能为空")
    for name in ("执行命令",) if search_type else ("检查位置", "执行命令"):
        if b.field_lines(name) and b.field(name) is None:
            problems.append(f"{b.id}: `{name}` 的值要紧跟冒号写在一对反引号里")
    basis_lines = b.field_lines("计划依据")
    basis = " ".join(basis_lines).replace("`", "")
    cited = {title for title in entries if f"§{title.replace('`', '')}" in basis}
    if basis_lines and not cited:
        problems.append(f"{b.id}: 计划依据不是 plan.md 里的 `###` 标题")
    return cited


def _check_prep_and_extras(
    b: Behavior,
    idx: int,
    active_pos: dict[str, int],
    cited: set[str],
    architect_triggers: dict[str, set[str]],
    problems: list[str],
) -> set[str]:
    """校验 `[契约]`/`[前置]` 的 `首次消费`、`先读` 上限与行号禁令、`附加检查` 触发项。"""
    first_line = b.text.splitlines()[0]
    is_contract = (
        bool(re.search(r"(?:^|[\s,，/])契约(?:$|[\s,，/])", b.tags))
        or "[契约]" in first_line
    )
    is_prep_only = (
        bool(re.search(r"(?:^|[\s,，/])前置(?:$|[\s,，/])", b.tags))
        or "[前置]" in first_line
    )
    consume_lines = b.field_lines("首次消费")
    if (is_contract or is_prep_only) and not consume_lines:
        problems.append(f"{b.id}: `[契约]`/`[前置]` B# 缺少 `首次消费: B#`")
    elif consume_lines:
        targets = re.findall(r"\bB\d+\b", " ".join(consume_lines))
        if not targets:
            problems.append(f"{b.id}: `首次消费` 需写明后续真实存在的 `B#`")
        else:
            for target in targets:
                if target not in active_pos:
                    problems.append(f"{b.id}: `首次消费` 指向的 `{target}` 不存在")
                elif active_pos[target] <= idx:
                    problems.append(f"{b.id}: 首次消费 `{target}` 必须在 {b.id} 之后")

    read_lines = b.field_lines("先读")
    read_text = " ".join(read_lines)
    read_count = sum(len(FILE_TOKEN.findall(line)) for line in read_lines) or len(
        re.findall(r"`([^`]+)`", read_text)
    )
    if read_count > MAX_READ_FIRST:
        problems.append(
            f"{b.id}: `先读` 有 {read_count} 项，超出 {MAX_READ_FIRST} 项上限"
        )
    if re.search(
        r"(?:\.\w+|::[\w.]+):L?\d+\b|第\s*\d+(?:\s*[–\-~—]\s*\d+)?\s*行",
        read_text,
    ):
        problems.append(
            f"{b.id}: `先读` 禁止使用 `:数字` 或行号锚点，请改用 `文件::符号` 或锚点文本"
        )

    extra_triggers: set[str] = set()
    if is_prep_only:
        architect_triggers["kinds"].add("cross_pkg")
        architect_triggers["entries"] |= cited
    if is_contract:
        architect_triggers["kinds"].add("boundary")
        architect_triggers["entries"] |= cited
    for line in b.text.splitlines():
        extra_match = re.match(
            r"^\s*-\s*附加检查(?:\s*[（(]([^）)]*)[）)])?\s*:(.*)$", line
        )
        if not extra_match:
            continue
        tags_raw = (extra_match.group(1) or "").strip()
        body = extra_match.group(2).strip()
        parts = [
            part.strip() for part in re.split(r"[、,，]+", tags_raw) if part.strip()
        ]
        if not parts or any(part not in ALLOWED_EXTRA_TRIGGERS for part in parts):
            problems.append(
                f"{b.id}: `附加检查` 必须带合法触发项标签（共享代码/跨模块公开接口/安全权限/持久化/共享样式）"
            )
        else:
            extra_triggers.update(parts)
            if "跨模块公开接口" in parts:
                architect_triggers["kinds"].update(("cross_pkg", "boundary"))
                architect_triggers["entries"] |= cited
            if "持久化" in parts:
                architect_triggers["kinds"].add("boundary")
                architect_triggers["entries"] |= cited
        if not body:
            problems.append(f"{b.id}: `附加检查` 内容不能为空")
    return extra_triggers


def _lint_plan_sections(
    plan_text: str, active_pos: dict[str, int], problems: list[str]
) -> None:
    """校验 `plan.md` 的 `接缝` 与 `§最终检查` `验收场景`（含行内与缩进子列表）引用真实存在的 `B#`。"""
    lines = plan_text.splitlines()
    current_section = ""
    idx = 0
    while idx < len(lines):
        line = lines[idx]
        if line.startswith("## "):
            current_section = line[3:].strip()
            idx += 1
            continue
        seam_match = re.match(r"^\s*(?:-\s*)?接缝\s*[：:](.*)$", line)
        if seam_match:
            body = seam_match.group(1).strip()
            if not body:
                problems.append("plan.md: `接缝` 不能为空")
            else:
                for bid in re.findall(r"\bB\d+\b", body):
                    if bid not in active_pos:
                        problems.append(f"plan.md 接缝引用的 `{bid}` 不存在")
        if current_section == "最终检查":
            scene_match = re.match(r"^\s*(?:-\s*)?验收场景\s*[：:](.*)$", line)
            if scene_match:
                scene_indent = len(line) - len(line.lstrip())
                inline_body = scene_match.group(1).strip()
                sub_lines: list[str] = []
                look = idx + 1
                while look < len(lines):
                    nxt = lines[look]
                    if nxt.startswith("## "):
                        break
                    if nxt.strip():
                        nxt_indent = len(nxt) - len(nxt.lstrip())
                        if nxt_indent <= scene_indent:
                            break
                        sub_lines.append(nxt)
                    look += 1
                bullet_items = [
                    re.sub(r"^(?:[-*]|\d+\.)\s*", "", item.strip())
                    for item in sub_lines
                    if re.match(r"^\s*(?:[-*]|\d+\.)\s*", item)
                ]
                if inline_body and bullet_items:
                    _validate_scenario_text(inline_body, active_pos, problems)
                    for item in bullet_items:
                        _validate_scenario_text(item, active_pos, problems)
                elif bullet_items:
                    for item in bullet_items:
                        _validate_scenario_text(item, active_pos, problems)
                elif inline_body or sub_lines:
                    combined = " ".join(
                        [inline_body, *(s.strip() for s in sub_lines)]
                    ).strip()
                    _validate_scenario_text(combined, active_pos, problems)
                else:
                    _validate_scenario_text("", active_pos, problems)
                idx = look
                continue
        idx += 1


def _validate_scenario_text(
    body: str, active_pos: dict[str, int], problems: list[str]
) -> None:
    if not body:
        problems.append("plan.md §最终检查: `验收场景` 不能为空")
        return
    bids = re.findall(r"\bB\d+\b", body)
    if not bids and "仅人工" not in body:
        problems.append("plan.md §最终检查: `验收场景` 必须标注 `B#` 或「仅人工」")
    for bid in bids:
        if bid not in active_pos:
            problems.append(f"plan.md §最终检查: 验收场景引用的 `{bid}` 不存在")


def _lint_tier_and_placeholders(
    tasks_text: str,
    plan_text: str,
    behavior_count: int,
    extra_triggers: set[str],
    problems: list[str],
) -> str:
    """校验 `**档位**` 一致性、`holdout/` 禁漏与模板占位符残留，返回档位标签。"""
    tier = "未标注"
    tier_match = re.search(r"^\*\*档位\*\*[：:]\s*([^\s（(]+)", tasks_text, re.M)
    if tier_match:
        raw_tier = tier_match.group(1)
        if not raw_tier.startswith("["):
            if raw_tier not in ("轻档", "全档"):
                problems.append(
                    f"tasks.md `**档位**` 必须是「轻档」或「全档」，当前为 `{raw_tier}`"
                )
            else:
                tier = raw_tier
                if tier == "轻档":
                    if behavior_count > 8:
                        problems.append(
                            f"tasks.md `**档位**` 标为轻档，但有 {behavior_count} 个 B#（上限 8）"
                        )
                    if extra_triggers & FULL_TIER_TRIGGERS:
                        matched = "、".join(sorted(extra_triggers & FULL_TIER_TRIGGERS))
                        problems.append(
                            f"tasks.md `**档位**` 标为轻档，但 `附加检查` 命中了 {matched}"
                        )
                    if re.search(r"依赖方向[：:]", plan_text):
                        problems.append(
                            "tasks.md `**档位**` 标为轻档，但 plan.md 含 `依赖方向`（请改为全档）"
                        )
    if re.search(r"\bholdout/", tasks_text):
        problems.append(
            "tasks.md 禁止提到 `holdout/`（留出测试只放在 plan.md §最终检查）"
        )
    for label, text in (("plan.md", plan_text), ("tasks.md", tasks_text)):
        for token in TEMPLATE_PLACEHOLDERS:
            if token in text:
                problems.append(f"{label}: 存在未清除的模板占位符 `{token}`")
    return tier


def _lint_light_final_checks(
    plan_text: str, behaviors: list[Behavior], problems: list[str]
) -> None:
    """校验轻档 `plan.md §最终检查` 不含全仓重检查且 `mypy` 覆盖测试文件。"""
    section_lines: list[str] = []
    in_final = False
    for line in plan_text.splitlines():
        if line.startswith("## "):
            if in_final:
                break
            in_final = line[3:].strip() == "最终检查"
            continue
        if in_final:
            section_lines.append(line)
    if not section_lines:
        return

    py_test_files = sorted(
        f for b in behaviors for f in b.files("检查位置") if f.endswith(".py")
    )
    mypy_targets: list[str] = []
    saw_mypy = False
    for line in section_lines:
        stripped = line.strip()
        if not stripped or re.match(r"^(?:-\s*)?验收场景\s*[：:]", stripped):
            continue
        if not stripped.startswith("- "):
            continue
        cmd_part = stripped[2:].split("->", 1)[0].strip()
        spans = re.findall(r"`([^`]+)`", cmd_part)
        cmds = spans if spans else [cmd_part]
        for cmd in cmds:
            if re.search(r"\bpre-commit\s+run\b[^\n]*--all-files\b", cmd):
                problems.append(
                    "plan.md §最终检查: 轻档禁止写入全仓 `pre-commit run --all-files`"
                )
            for seg in re.split(r"(?:&&|\|\||;|\||与)", cmd):
                pytest_targets = _extract_cmd_targets(seg, "pytest")
                if pytest_targets is not None and (
                    not pytest_targets
                    or any(
                        tgt.rstrip("/") in ("tests", "tests/unit")
                        for tgt in pytest_targets
                    )
                ):
                    problems.append(
                        "plan.md §最终检查: 轻档禁止写入全量 `pytest tests/unit/`，请改为具体测试文件或子路径"
                    )
                mypy_seg_targets = _extract_cmd_targets(seg, "mypy")
                if mypy_seg_targets is not None:
                    saw_mypy = True
                    if not mypy_seg_targets:
                        problems.append(
                            "plan.md §最终检查: 轻档禁止写入整库裸 `mypy`，请指定改动文件及测试文件"
                        )
                    else:
                        mypy_targets.extend(mypy_seg_targets)

    if saw_mypy and mypy_targets and py_test_files:
        missing = [
            tf
            for tf in py_test_files
            if not any(
                same_file({tf}, {tgt}) or tf.startswith(tgt.rstrip("/") + "/")
                for tgt in mypy_targets
            )
        ]
        if missing:
            joined = "、".join(f"`{name}`" for name in missing)
            problems.append(
                f"plan.md §最终检查: 轻档 `mypy` 漏掉测试文件 {joined}，请一并纳入"
            )


def _extract_cmd_targets(seg: str, tool: str) -> list[str] | None:
    """提取命令片段中 `tool`（如 mypy/pytest）之后的路径参数；未含该工具时返回 None。"""
    tokens = seg.split()
    idx = next(
        (i for i, tok in enumerate(tokens) if tok == tool or tok.endswith("/" + tool)),
        None,
    )
    if idx is None:
        return None
    value_flags = {
        "-n",
        "-k",
        "-m",
        "--dist",
        "--config-file",
        "-c",
        "--python-version",
        "--follow-imports",
        "--cache-dir",
        "-p",
        "--package",
    }
    targets: list[str] = []
    skip_next = False
    for tok in tokens[idx + 1 :]:
        if skip_next:
            skip_next = False
            continue
        if tok in value_flags:
            skip_next = True
            continue
        if tok.startswith("-"):
            continue
        targets.append(tok.strip("\"'"))
    return targets


def _build_parser() -> argparse.ArgumentParser:
    """构建顶层与子命令参数解析器。"""
    parser = argparse.ArgumentParser(
        prog="plan_tasks.py",
        description="规划集（plan.md / tasks.md）的初始化、确定性校验、审核提示词与轮次管理。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_init = sub.add_parser("init", help="初始化 plan.md / tasks.md / state.md 骨架")
    p_init.add_argument("plan_dir", type=Path, help="规划目录路径")
    p_init.add_argument("--topic", default=None, help="计划主题（默认取目录名）")
    p_init.add_argument("--reviewer", default="子代理", help="Ponytail 审核者")
    p_init.add_argument("--executor", default="主代理", help="执行者")
    p_init.add_argument(
        "--model", default="规划模型（当前会话主代理）", help="规划模型名"
    )
    p_init.add_argument(
        "--force", action="store_true", help="覆盖已存在的 plan/tasks/state"
    )

    p_next = sub.add_parser("next", help="查看当前未完成 B# 与 Ponytail 审核到期状态")
    p_next.add_argument("plan_dir", type=Path, help="规划目录路径")

    p_round = sub.add_parser("round", help="计算本轮可并行执行的 B# 批次")
    p_round.add_argument("plan_dir", type=Path, help="规划目录路径")

    p_merge = sub.add_parser("merge", help="将独立工作树的改动并回主工作树")
    p_merge.add_argument("plan_dir", type=Path, help="规划目录路径")
    p_merge.add_argument("rest", nargs="*", help="<工作树> <基准> <B#>...")

    p_lint = sub.add_parser("lint", help="校验规划集字段、覆盖、档位与引用")
    p_lint.add_argument("plan_dir", type=Path, help="规划目录路径")

    p_review = sub.add_parser(
        "review-prompt", help="按档位与触发条件生成预填充计划审核提示词"
    )
    p_review.add_argument("plan_dir", type=Path, help="规划目录路径")
    p_review.add_argument("--repo-root", default=".", help="仓库根目录路径（默认 .）")
    return parser


def _run_init(plan_dir: Path, parsed: argparse.Namespace) -> int:
    """从同级 templates/ 初始化规划目录的 plan.md、tasks.md 与 state.md 骨架。"""
    topic = parsed.topic or plan_dir.name or plan_dir.resolve().name
    dir_prefix = f"{plan_dir.as_posix().rstrip('/')}/"
    templates_dir = Path(__file__).resolve().parent.parent / "templates"

    plan_text = _strip_init_plan_banners(
        _strip_frontmatter(
            (templates_dir / "PLAN-TEMPLATE.zh.md").read_text(encoding="utf-8")
        )
    )
    plan_text = plan_text.replace("todo/<YYYY-MM-DD>/<topic>/", dir_prefix).replace(
        "[主题]", topic
    )

    tasks_text = _strip_init_tasks_banners(
        _strip_frontmatter(
            (templates_dir / "TASKS-TEMPLATE.zh.md").read_text(encoding="utf-8")
        )
    )
    tasks_text = (
        tasks_text.replace("todo/<YYYY-MM-DD>/<topic>/", dir_prefix)
        .replace("[主题]", topic)
        .replace("[子代理 / 跨模型 / 主代理]", parsed.reviewer)
        .replace("[子代理 / 主代理]", parsed.executor)
        .replace("[主代理模型名]", parsed.model)
    )

    state_text = (templates_dir / "STATE-TEMPLATE.zh.md").read_text(encoding="utf-8")
    state_text = state_text.replace(
        "Current: 编写计划", "Current: 第 1 步 探索"
    ).replace(
        "Next Action: <一项可执行动作>",
        "Next Action: 确认 spec.md 并定位相关代码",
    )

    plan_dir.mkdir(parents=True, exist_ok=True)
    written: list[str] = []
    skipped: list[str] = []
    for filename, content in (
        ("plan.md", plan_text),
        ("tasks.md", tasks_text),
        ("state.md", state_text),
    ):
        target = plan_dir / filename
        if target.exists() and not parsed.force:
            skipped.append(filename)
            continue
        target.write_text(content, encoding="utf-8")
        written.append(filename)

    if (plan_dir / "spec.md").exists():
        skipped.append("spec.md")

    print(f"init: {plan_dir.as_posix()}")
    if written:
        print(f"写入: {', '.join(written)}")
    if skipped:
        print(f"跳过: {', '.join(skipped)}")
    return 0


def _run_review_prompt(plan_dir: Path, repo_root: str) -> int:
    """按档位与 architect 触发条件生成已填充的计划审核提示词。"""
    report = _analyze_plan(plan_dir)
    if report.problems:
        for problem in report.problems:
            print(problem)
        print(report.summary_line)
        print(report.lint_line)
        return 1
    if report.tier not in ("轻档", "全档"):
        print("tasks.md: 缺少有效的 `**档位**`（轻档 或 全档）")
        return 1

    prompt_doc = (
        Path(__file__).resolve().parent.parent / "plan-document-reviewer-prompt.md"
    ).read_text(encoding="utf-8")
    plan_dir_posix = plan_dir.as_posix().rstrip("/")
    spec_path = f"{plan_dir_posix}/spec.md"
    plan_path = f"{plan_dir_posix}/plan.md"
    tasks_path = f"{plan_dir_posix}/tasks.md"
    lint_result = f"{report.summary_line} | {report.lint_line}"
    existing_files, planned_new_files = _partition_repo_files(
        report.unique_files, repo_root
    )

    sections: list[tuple[str, str]] = [
        (
            "[执行者探针] model=执行模型（默认 sonnet）",
            _render_probe_prompt(
                prompt_doc,
                tier=report.tier,
                repo_root=repo_root,
                spec_path=spec_path,
                plan_path=plan_path,
                tasks_path=tasks_path,
                lint_result=lint_result,
                existing_files=existing_files,
                planned_new_files=planned_new_files,
                unique_files_count=len(report.unique_files),
                behavior_count=len(report.behaviors),
            ),
        )
    ]
    if report.tier == "全档":
        sections.append(
            (
                "[critic] model=规划模型（原生 critic）",
                _render_native_prompt(
                    prompt_doc,
                    role="critic",
                    repo_root=repo_root,
                    spec_path=spec_path,
                    plan_path=plan_path,
                    tasks_path=tasks_path,
                    lint_result=lint_result,
                    trigger_desc="全档",
                    budget=6,
                    constraints="仅读三份规划文件全文，严格 0 次仓库读取",
                ),
            )
        )
        if report.architect_reasons:
            k_entries = report.architect_entries
            reasons_text = "、".join(report.architect_reasons)
            sections.append(
                (
                    "[architect] model=规划模型（原生 architect）",
                    _render_native_prompt(
                        prompt_doc,
                        role="architect",
                        repo_root=repo_root,
                        spec_path=spec_path,
                        plan_path=plan_path,
                        tasks_path=tasks_path,
                        lint_result=lint_result,
                        trigger_desc=f"{reasons_text}；涉及条目 K={k_entries}",
                        budget=min(20, 6 + 2 * k_entries),
                        constraints="仅读触发条目点名文件与对应文档，不重做逐 B# 仓库核对",
                    ),
                )
            )

    print(report.summary_line)
    print(
        f"dispatch: {', '.join(title.split(']', 1)[0].lstrip('[') for title, _ in sections)}"
    )
    for title, body in sections:
        print(f"\n=== {title} ===")
        print(body)
    return 0


@dataclass
class _LintReport:
    problems: list[str]
    behaviors: list[Behavior]
    tier: str
    unique_files: list[str]
    architect_reasons: list[str]
    architect_entries: int
    summary_line: str
    lint_line: str


def _analyze_plan(plan_dir: Path) -> _LintReport:
    """解析并校验规划集，返回问题列表、档位、唯一文件与 architect 触发信息。"""
    tasks_text = (plan_dir / "tasks.md").read_text(encoding="utf-8")
    plan_text = (plan_dir / "plan.md").read_text(encoding="utf-8")
    all_behaviors = parse_behaviors(tasks_text)
    problems: list[str] = []
    seen_ids: set[str] = set()
    for b in all_behaviors:
        if b.id in seen_ids:
            problems.append(f"{b.id}: B# 编号重复")
        seen_ids.add(b.id)
    behaviors = [b for b in all_behaviors if "已由" not in b.text.splitlines()[0]]
    active_pos = {b.id: idx for idx, b in enumerate(behaviors)}
    entries_by_section = plan_entries(plan_text)
    entries = {title for _section, title in entries_by_section}
    referenced: set[str] = set()
    extra_triggers: set[str] = set()
    architect_triggers: dict[str, set[str]] = {"kinds": set(), "entries": set()}
    names: set[str] = set()
    files: set[str] = set()
    tracked = git("ls-files", "-co", "--exclude-standard").splitlines()

    covered = set(re.findall(r"\bAC\d+\b", " ".join(b.tags for b in behaviors)))
    for missing in sorted(set(re.findall(r"\bAC\d+\b", plan_text)) - covered):
        problems.append(f"{missing}: plan.md 里有，但没有 B# 覆盖")

    for idx, b in enumerate(behaviors):
        search_type = not b.field_lines("检查位置")
        cited = _check_required_fields(b, search_type, entries, problems)
        referenced |= cited
        if "```" in b.text:
            problems.append(f"{b.id}: B# 里不写代码块，测试由执行者按 `用例` 写")
        if len(b.text) > MAX_BEHAVIOR_CHARS:
            problems.append(
                f"{b.id}: {len(b.text)} 字，超出 {MAX_BEHAVIOR_CHARS} 字上限；"
                "契约移到 plan.md 条目，实现细节留给执行者"
            )
        cases = sum("→" in line for line in b.field_lines("用例"))
        if cases > MAX_CASES:
            problems.append(f"{b.id}: {cases} 条用例超出 {MAX_CASES} 条上限，拆开 B#")
        if not search_type and b.field_lines("用例") and not cases:
            problems.append(f"{b.id}: `用例` 每条写成「输入 → 期望」")
        extra_triggers |= _check_prep_and_extras(
            b, idx, active_pos, cited, architect_triggers, problems
        )
        for line in b.field_lines("先读"):
            for file_name, symbol in PATH_REF.findall(line):
                if "/" not in file_name:
                    continue
                found = locate(file_name, tracked)
                if not found:
                    if not same_file({file_name}, files):
                        problems.append(
                            f"{b.id}: 先读 `{file_name}` 不存在，也没有更早的 B# 创建它"
                        )
                elif (
                    symbol
                    and not any(has_symbol(path, symbol) for path in found)
                    and symbol.rsplit(".", 1)[-1] not in names
                ):
                    problems.append(
                        f"{b.id}: 先读 `{file_name}::{symbol}` 在文件里找不到该符号"
                    )
        modify = b.field_lines("需要修改")
        for line in modify:
            line_refs = [
                file_name
                for file_name, _symbol in PATH_REF.findall(line)
                if file_name not in PLANNING_FILES and _looks_like_file_path(file_name)
            ]
            creates_non_test_file = any(
                not _is_test_file(file_name)
                and not locate(file_name, tracked)
                and not same_file({file_name}, files)
                and any(marker in line for marker in ("新建", "移至", "重命名为"))
                for file_name in line_refs
            )
            explicit_prod_file_op = bool(
                re.search(
                    r"(?:新建生产文件|新建文件|新建模块(?![级函方法常量类])|移至|重命名为|移动文件|跨包移动)",
                    line,
                )
            ) and (not line_refs or any(not _is_test_file(f) for f in line_refs))
            if creates_non_test_file or explicit_prod_file_op:
                architect_triggers["kinds"].add("new_or_moved")
                architect_triggers["entries"] |= cited
        created = files | {
            token
            for line in modify
            if any(marker in line for marker in ("新建", "移至", "重命名为"))
            for token in FILE_TOKEN.findall(line)
            if _looks_like_file_path(token)
        }
        for line in modify:
            for file_name, _symbol in PATH_REF.findall(line):
                if (
                    "/" in file_name
                    and not locate(file_name, tracked)
                    and not same_file({file_name}, created)
                    and not any(
                        marker in line for marker in ("新建", "移至", "重命名为")
                    )
                ):
                    problems.append(
                        f"{b.id}: 需要修改 `{file_name}` 不存在，也没有更早的 B# 创建它；"
                        "由本 B# 新建时在该行写明「新建」"
                    )
        names |= b.declared_names()
        files |= b.files("检查位置", "需要修改")

    for (section, title), body in entries_by_section.items():
        limit = MAX_FIX_ENTRY_CHARS if section == "执行中修正" else MAX_PLAN_ENTRY_CHARS
        if len(body) > limit:
            problems.append(
                f"plan.md §{title}: {len(body)} 字，超出 {limit} 字上限；"
                "只留调用方看得到的契约和选定做法"
            )
        if section == "准备怎么做" and title not in referenced:
            problems.append(
                f"plan.md §{title}: 没有 B# 的 `计划依据` 指向它，删除或补 B#"
            )

    _lint_plan_sections(plan_text, active_pos, problems)
    tier = _lint_tier_and_placeholders(
        tasks_text, plan_text, len(behaviors), extra_triggers, problems
    )
    if tier == "轻档":
        _lint_light_final_checks(plan_text, behaviors, problems)
    unique_files = sorted(
        set().union(*(b.files("先读", "检查位置", "需要修改") for b in behaviors))
    )
    changed_files = sorted(
        set().union(*(b.files("检查位置", "需要修改") for b in behaviors))
    )
    architect_reasons, architect_entries = _architect_trigger_info(
        plan_text, entries_by_section, architect_triggers
    )
    architect_summary = (
        "否(无)"
        if not architect_reasons
        else f"是({'、'.join(architect_reasons)};涉及条目={architect_entries})"
    )
    unique_problems = list(dict.fromkeys(problems))
    summary_line = (
        f"summary: {len(behaviors)} 个 B# | 档位={tier} | "
        f"唯一仓库文件={len(unique_files)} | architect触发={architect_summary} | "
        f"改动文件={len(changed_files)}"
    )
    lint_line = f"lint: {len(behaviors)} 个 B#，{len(unique_problems)} 个问题"
    return _LintReport(
        problems=unique_problems,
        behaviors=behaviors,
        tier=tier,
        unique_files=unique_files,
        architect_reasons=architect_reasons,
        architect_entries=architect_entries,
        summary_line=summary_line,
        lint_line=lint_line,
    )


def _strip_frontmatter(text: str) -> str:
    """移除模板开头的 YAML frontmatter。"""
    if text.startswith("---\n"):
        parts = text.split("---\n", 2)
        if len(parts) == 3:
            return parts[2].lstrip("\n")
    return text


def _strip_init_plan_banners(text: str) -> str:
    """剥离 plan 模板中的纯提示性横幅与空修正节。"""
    lines = [line for line in text.splitlines() if "交付前删尽方括号占位符" not in line]
    cleaned = "\n".join(lines).lstrip("\n")
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    marker = "\n## 执行中修正"
    if marker in cleaned:
        cleaned = cleaned.split(marker, 1)[0].rstrip() + "\n"
    return cleaned


def _strip_init_tasks_banners(text: str) -> str:
    """剥离 tasks 模板中的纯提示性横幅与未分阶段示例块。"""
    lines = [line for line in text.splitlines() if "分阶段才加 `## 阶段" not in line]
    cleaned = "\n".join(lines)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    marker = "\n### [阶段验收；未分阶段时删]"
    if marker in cleaned:
        cleaned = cleaned.split(marker, 1)[0].rstrip() + "\n"
    return cleaned


def _partition_repo_files(
    unique_files: list[str], repo_root: str
) -> tuple[list[str], list[str]]:
    """将去重仓库文件分为已存在文件与计划新建文件。"""
    root_path = Path(repo_root)
    if (root_path / ".git").exists():
        tracked = git(
            "ls-files", "-co", "--exclude-standard", cwd=root_path
        ).splitlines()
    else:
        tracked = git("ls-files", "-co", "--exclude-standard").splitlines()
    existing: list[str] = []
    planned_new: list[str] = []
    for file_name in unique_files:
        if (root_path.is_dir() and (root_path / file_name).is_file()) or locate(
            file_name, tracked
        ):
            existing.append(file_name)
        else:
            planned_new.append(file_name)
    return existing, planned_new


def _looks_like_file_path(token: str) -> bool:
    """区分真实文件路径与带点符号名（如 `mod.fn`）。"""
    return "/" in token or Path(token).suffix.lower() in FILE_EXTENSIONS


def _is_test_file(file_name: str) -> bool:
    """判断路径是否指向测试文件。"""
    normalized = file_name.replace("\\", "/").strip("/")
    parts = [part for part in normalized.split("/") if part]
    if not parts:
        return False
    if any(part in ("tests", "test", "__tests__") for part in parts[:-1]):
        return True
    name = parts[-1]
    stem = name.rsplit(".", 1)[0]
    return name.startswith("test_") or stem.endswith(("_test", ".test", ".spec"))


def _render_probe_prompt(
    prompt_doc: str,
    *,
    tier: str,
    repo_root: str,
    spec_path: str,
    plan_path: str,
    tasks_path: str,
    lint_result: str,
    existing_files: list[str],
    planned_new_files: list[str],
    unique_files_count: int,
    behavior_count: int,
) -> str:
    """填充执行者探针审核提示词（内嵌去重待核实仓库文件清单）。"""
    template = _extract_prompt_block(prompt_doc, "## 执行者探针模板")
    cap = 20 if tier == "轻档" else 36
    budget = min(cap, 6 + unique_files_count + behavior_count)
    spec_value = spec_path if tier == "轻档" else "NONE"
    existing_text = "、".join(f"`{file}`" for file in existing_files) or "无"
    new_text = "、".join(f"`{file}`" for file in planned_new_files) or "无"
    repo_files_block = (
        f"- 已有仓库文件（第 1 步直接并发读齐）：{existing_text}\n"
        f"- 计划新建文件（尚未落盘，勿尝试读取）：{new_text}"
    )
    return (
        template.replace("[轻档 | 全档]", tier)
        .replace("[REPO_ROOT]", repo_root)
        .replace("[轻档填 SPEC_FILE_PATH；全档填 NONE（无需读）]", spec_value)
        .replace("[PLAN_FILE_PATH]", plan_path)
        .replace("[TASKS_FILE_PATH]", tasks_path)
        .replace("[PT lint summary 行与输出]", lint_result)
        .replace("[REPO_FILES_LIST]", repo_files_block)
        .replace(
            "[min(36, 6 + 唯一仓库文件数 + B# 数)] 次工具调用（轻档不超过 20）",
            f"{budget} 次工具调用",
        )
    )


def _render_native_prompt(
    prompt_doc: str,
    *,
    role: str,
    repo_root: str,
    spec_path: str,
    plan_path: str,
    tasks_path: str,
    lint_result: str,
    trigger_desc: str,
    budget: int,
    constraints: str,
) -> str:
    """填充原生 critic 或 architect 审核提示词。"""
    template = _extract_prompt_block(prompt_doc, "## 原生通道派发模板")
    lens = _extract_prompt_block(prompt_doc, f"### {role} 检查方向")
    if role == "architect":
        lens = lens.replace("<TASKS_FILE_PATH>", tasks_path)
    return (
        template.replace("[critic|architect]", role)
        .replace("[REPO_ROOT]", repo_root)
        .replace("[SPEC_FILE_PATH]", spec_path)
        .replace("[PLAN_FILE_PATH]", plan_path)
        .replace("[TASKS_FILE_PATH]", tasks_path)
        .replace("[仅 architect 填触发项与 K；critic 填「全档」]", trigger_desc)
        .replace("[PT lint summary 行与输出及已跑搜索结果]", lint_result)
        .replace("[N]", str(budget))
        .replace("[ROLE-REQUIRED CONSTRAINTS]", constraints)
        .replace("[INSERT EXACTLY ONE ROLE LENS]", lens)
    )


def _extract_prompt_block(doc_text: str, heading_prefix: str) -> str:
    """提取指定标题后第一个 fenced text 代码块正文。"""
    in_section = False
    in_fence = False
    block: list[str] = []
    for line in doc_text.splitlines():
        if not in_section:
            if line.startswith(heading_prefix):
                in_section = True
            continue
        if not in_fence:
            if line.strip().startswith("```"):
                in_fence = True
            continue
        if line.strip() == "```":
            return "\n".join(block)
        block.append(line)
    raise SystemExit(
        f"plan-document-reviewer-prompt.md 缺少 `{heading_prefix}` 的提示词代码块"
    )


def _architect_trigger_info(
    plan_text: str,
    entries_by_section: dict[tuple[str, str], str],
    triggers: dict[str, set[str]],
) -> tuple[list[str], int]:
    """汇总 architect 确定性触发原因列表与涉及 `§准备怎么做` 条目数。"""
    module_shape_re = re.compile(
        r"module shape|seam placement|testing interface|dependency strategy|依赖策略|测试接口",
        re.I,
    )
    dep_dir_re = re.compile(r"依赖方向[：:]")
    has_module_shape = bool(module_shape_re.search(plan_text))
    has_dep_dir = bool(dep_dir_re.search(plan_text))
    involved_entries = set(triggers["entries"])
    for (section, title), body in entries_by_section.items():
        if section == "准备怎么做" and (
            module_shape_re.search(body) or dep_dir_re.search(body)
        ):
            involved_entries.add(title)
    reasons: list[str] = []
    if has_module_shape:
        reasons.append("module shape")
    if "new_or_moved" in triggers["kinds"] or has_dep_dir:
        reasons.append("新建或移动文件")
    if "cross_pkg" in triggers["kinds"] or has_dep_dir:
        reasons.append("新跨包import")
    if "boundary" in triggers["kinds"]:
        reasons.append("跨进程或序列化边界")
    if not reasons:
        return [], 0
    return reasons, max(1, len(involved_entries))


def _architect_trigger_summary(
    plan_text: str,
    entries_by_section: dict[tuple[str, str], str],
    triggers: dict[str, set[str]],
) -> str:
    """格式化 architect 确定性触发摘要文本。"""
    reasons, k_entries = _architect_trigger_info(
        plan_text, entries_by_section, triggers
    )
    if not reasons:
        return "否(无)"
    return f"是({'、'.join(reasons)};涉及条目={k_entries})"


if __name__ == "__main__":
    sys.exit(main(sys.argv))
