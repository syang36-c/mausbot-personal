import { expect, it } from "vitest";

import { best_effort_todo_words } from "./todo-words.ts";

it.each([["记一下买药", "买药"], ["帮我记明天交表", "明天交表"], ["提醒我 3 点开会", "3 点开会"], ["帮我记一下：交房租", "交房租"], ["帮我记上海出差", "上海出差"], ["帮我记个人所得税申报", "个人所得税申报"], ["帮我记下个月交房租", "下个月交房租"], ["帮我记上午开会", "上午开会"]])("drops the asking words of %s", (said, words) => {
  expect(best_effort_todo_words(said)).toBe(words);
});

it.each(["记住我喜欢喝茶", "提醒我", "", "帮我记账", "提醒我们组开会", "帮我记录一下实验", "记得带伞", "，记一下", "记下周三开会"])("keeps %j as said", (said) => {
  expect(best_effort_todo_words(said)).toBe(said);
});
