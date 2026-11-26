# Output Conventions

Use these rules only when the user does not provide an explicit output path or filename.

## Path

1. Find the repository root with `git rev-parse --show-toplevel`.
2. If there is no Git repository, use the current working directory.
3. If `<root>/todo/` exists, write to `<root>/todo/<YYYY-MM-DD>/`.
4. If `<root>/todo/` does not exist, create `<root>/todo/<YYYY-MM-DD>/`.

## Date

- Use the runtime current date.
- Do not hard-code an old date from an example document.
- Use `YYYY-MM-DD` in the folder and filename.

## Language And Filename

- Match the user's requested language.
- When the user writes in Chinese or gives no language preference, use a Chinese filename, title, and Mermaid labels.
- When the user explicitly requests another language, use that language for the filename, title, and Mermaid labels.
- Prefer descriptive names, for example `知识库RAG流程说明-2026-06-15.md`.
- Include a sanitized path token only when it improves clarity.

## Title

- Use a title that names the reader-facing capability first and the inspected path second when possible.
- Example for a Chinese request: `# 知识库如何把上传文件变成可检索内容（\`src/knowledge\`）`.
