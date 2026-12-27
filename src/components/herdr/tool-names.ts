/** What the terminal programs call their tools, in words. */
const TOOL_NAMES = new Map<string, string>(Object.entries({
  Bash: "终端命令", BashOutput: "终端命令", exec: "终端命令", exec_command: "终端命令", shell: "终端命令", REPL: "运行脚本",
  Read: "读取文件", Edit: "修改文件", MultiEdit: "修改文件", NotebookEdit: "修改文件", apply_patch: "修改文件", Write: "写入文件",
  Grep: "代码搜索", Glob: "查找文件", WebSearch: "网页检索", web_search_call: "网页检索", WebFetch: "读取网页", ToolSearch: "查找工具", describeTool: "查找工具",
  Poll: "等待结果", wait: "等待结果", wait_agent: "等待结果", TaskStop: "停止任务", TodoWrite: "更新步骤", update_plan: "更新步骤",
  Agent: "子代理", Task: "子代理", spawn_agent: "子代理", SendMessage: "智能体通信", ListAgents: "智能体通信", followup_task: "智能体通信",
  Skill: "使用技能", AskUserQuestion: "向你提问", CronCreate: "定时任务", CronDelete: "定时任务", CronList: "定时任务", PushNotification: "发送通知",
  search_web: "网页检索", read_file: "读取文件", view_file: "读取文件", view_file_outline: "文件大纲", view_code_item: "查看符号",
  edit_file: "修改文件", multi_edit: "修改文件", write_file: "写入文件", run_command: "终端命令", grep_search: "代码搜索", code_search: "代码搜索",
  find_by_name: "查找文件", list_dir: "浏览目录", exit_plan_mode: "退出规划", enter_plan_mode: "进入规划", manage_task: "后台任务", schedule: "定时任务",
  run_workflow: "运行工作流", list_resources: "列出资源", read_resource: "读取资源", list_plugin_accounts: "插件账号",
  define_subagent: "定义子代理", invoke_subagent: "子代理", send_message: "智能体通信", swarm: "蜂群协作", swarm_wait: "等待消息",
  post_message: "看板消息", read_board: "读取看板", search_marketplace: "插件检索", ask_question: "向你提问", subagent: "子代理汇报",
}));

export function toolLabel(rawName: string): string {
  const name = rawName.trim();
  const [, app, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return app && tool ? `${app} · ${tool.replaceAll("_", " ")}` : TOOL_NAMES.get(name) ?? name;
}
