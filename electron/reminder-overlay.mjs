import { addTalkPanel } from "./talk-panel.mjs";

/** A click already on its way when the overlay appears must not answer it unread. */
export const SETTLE_MS = 800;
// Navigations this window never makes: main reads the pressed button from the address and stops it, so the page needs no script.
const ANSWERS = "https://reminder.invalid/";
const LOAD_LIMIT_MS = 5_000, REOPENS = 3, REOPEN_WINDOW_MS = 10 * 60_000;

const escaped = (text) => String(text).replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
const PRIMARY = ["done", "backfill"], DELAYS = ["snooze10", "snooze60", "tomorrow", "skip"];
const BUSY = { saving: "native.todo.saving", slow: "native.todo.slow", failed: "native.todo.failed", rejected: "native.todo.rejected" };

/** Once the keyboard is on the popup, Esc works and the way to get there is no news. */
const FOCUSED = ".esc{display:inline!important}.hint{visibility:hidden}";
const HOTKEY = "Control+Alt+R";

/**
 * The page of everything ringing: one, several, hidden, missed, or the question after a restore.
 * `allowed` is filled with the addresses it offers: nothing else is an answer.
 */
function todoPage({ rows, hideContent, older, halted }, { t, language, revealed, hotkey, allowed }) {
  const one = rows.length === 1, hidden = hideContent && !revealed;
  let landed = false;
  const link = (action, key, label, { className = "", land = false, suffix = "" } = {}) => {
    const path = `todo/${action}/${encodeURIComponent(key)}`;
    allowed.set(path, [action, key]);
    const focus = land && !landed;
    landed ||= focus;
    return `<a class="${className} ${action}"${focus ? " autofocus" : ""} draggable="false" href="${ANSWERS}${path}">${escaped(label)}${suffix}</a>`;
  };
  const esc = `<span class="esc"> Esc</span>`;
  const keyHint = `<span class="hint">${hotkey ? escaped(t("native.todo.keyboard")) : ""}</span>`;
  const dialog = (name, body) => page(`<main role="alertdialog" aria-label="${escaped(name)}" class="${rows.length > 1 && !hidden ? "many" : "one"}">${body}</main>`);
  const older_ = older && !hidden ? `<div class="older">${escaped(t("native.todo.older", { count: older }))} ${link("todos", "", t("native.todo.openTodo"), { className: "quiet" })}</div>` : "";

  if (!rows.length && !halted) {
    const title = t("native.todo.olderOnly", { count: older });
    return dialog(title, `<h2>${escaped(title)}</h2><nav class="answers">${link("todos", "", t("native.todo.openTodo"), { className: "main" })}</nav><footer><span></span>${keyHint}${link("all-close", "", t("native.todo.dismiss"), { className: "quiet", land: true, suffix: esc })}</footer>`);
  }
  if (!rows.length) {
    const at = new Date(halted.backupAt);
    const day = `${new Intl.DateTimeFormat(language(), { weekday: "short" }).format(at)} ${at.getMonth() + 1}/${at.getDate()}`;
    const title = t("native.todo.halted", { count: halted.count });
    return dialog(title, `<h2>${escaped(title)}</h2><p class="wrap">${escaped(t("native.todo.haltedFrom", { day }))}</p><nav class="answers">${link("enable", "", t("native.todo.enable"), { className: "main" })}</nav><footer><span></span>${keyHint}${link("later", "", t("native.todo.later"), { className: "quiet", land: true, suffix: esc })}</footer>`);
  }
  if (hidden) {
    const title = t(one ? "native.todo.hiddenOne" : "native.todo.hiddenMany", { count: rows.length });
    const later = rows.flatMap((row) => row.buttons).find((button) => button.action === "snooze10");
    return dialog(title, `<h2>${escaped(title)}</h2><div class="answers"><nav>${later ? link("all-snooze", "", one ? later.label : t("native.todo.snoozeAll"), { land: true }) : ""}</nav><nav class="first">${link("reveal", "", t("native.todo.reveal"), { className: "main" })}</nav></div><footer><span></span>${keyHint}${link("all-close", "", one ? t("native.todo.dismiss") : t("native.todo.closeAll", { count: rows.length }), { className: "quiet", land: true, suffix: esc })}</footer>`);
  }

  const piece = (part) => {
    const text = part.code ? `<code>${escaped(part.text)}</code>` : part.strong ? `<b>${escaped(part.text)}</b>` : escaped(part.text);
    if (!part.href) return text;
    const path = `link/${allowed.size}`, bare = /^https?:\/\//.test(part.text);
    allowed.set(path, ["link", part.href]);
    return `<a class="web${bare ? " site" : ""}" draggable="false" title="${escaped(part.href)}" href="${ANSWERS}${path}">${bare ? escaped(part.text.replace(/^https?:\/\/(www\.)?|\/$/g, "")) : text}</a>`;
  };
  /** One line: its opening "what it is:" stands beside it, and the dot before a bare address goes with the address. */
  const lineOf = (parts, className = "") => {
    const label = parts[0] && !parts[0].href && !parts[0].code ? /^\s*([^：:。，,\n]{2,12})(?:：|: )\s*/.exec(parts[0].text) : null;
    const body = (label ? [{ ...parts[0], text: parts[0].text.slice(label[0].length) }, ...parts.slice(1)] : parts)
      .map((part, at, all) => piece(/^https?:\/\//.test(all[at + 1]?.text ?? "") ? { ...part, text: part.text.replace(/\s*·\s*$/, "") } : part)).join("");
    return `<div class="row">${label ? `<h4><span>${escaped(label[1])}</span></h4>` : ""}<div class="text${label ? "" : ` plain ${className}`}">${body}</div></div>`;
  };
  const linesOf = (parts) => parts.reduce((lines, part) => {
    part.text.split("\n").forEach((text, at) => { if (at) lines.push([]); if (text) lines.at(-1).push({ ...part, text }); });
    return lines;
  }, [[]]).filter((line) => line.some((part) => part.text.trim()));
  const blockOf = ({ kind, parts }) => kind === "code" ? `<div class="row"><pre class="plain">${parts.map(piece).join("")}</pre></div>` : linesOf(parts).map((line) => lineOf(line, kind === "item" ? "item" : "")).join("");
  /** "1. What: the rest" in its three parts. */
  const headOf = (parts) => {
    const text = parts.map((part) => part.text).join("").trim(), [, no = "", words] = /^(?:(\d{1,2})[.、]\s*)?(.+)$/s.exec(text) ?? [null, "", text];
    const [, name, rest = ""] = /^(.{2,40}?)(?:：|: )\s*(.+)$/s.exec(words) ?? [null, words];
    return { no, name, rest };
  };
  /** A report, one article per heading. What it says after the last one is about all of them. */
  const written = (blocks) => {
    const heads = [], articles = [""], count = blocks.filter((block) => block.kind === "heading").length;
    const closes = count > 1 && blocks.at(-1).kind === "text" && blocks.at(-2).kind !== "heading";
    for (const block of closes ? blocks.slice(0, -1) : blocks) {
      if (block.kind !== "heading") { articles[articles.length - 1] += blockOf(block); continue; }
      const head = headOf(block.parts);
      if (heads.length) articles.push("");
      heads.push(head);
      articles[articles.length - 1] += `<div class="row head"><div class="num" aria-hidden="true">${head.no}</div><h3>${escaped(head.name)}${head.rest ? `<small>${escaped(head.rest)}</small>` : ""}</h3></div>`;
    }
    return { heads, body: articles.map((article) => `<article>${article}</article>`).join(""), closing: closes ? blocks.at(-1).parts.map(piece).join("") : "" };
  };
  /** One report has the screen to itself: its cover and headings on the left, the one picked on the right. */
  const sheet = (item) => {
    const { heads, body, closing } = written(item.report), [, kind, title] = /^(\p{Script=Han}{2})[：:]\s*(.+)$/su.exec(item.title) ?? [null, "", item.title];
    const listed = heads.length > 1;
    landed = listed;
    const list = listed ? `<ol>${heads.map(({ no, name, rest }, at) => `<li><input type="radio" name="item" id="i${at}"${at ? "" : " checked autofocus"}><label for="i${at}"><b>${no}</b><span><strong>${escaped(name)}</strong>${escaped(rest)}</span></label></li>`).join("")}</ol>` : "";
    const picked = listed ? `<style>${heads.map((_, at) => `main:has(#i${at}:checked) article:nth-of-type(${at + 1})`).join()}{display:block}</style>` : "<style>article{display:block}</style>";
    const of = (action, className = "") => item.buttons.filter((button) => button.action === action).map((button) => link(action, item.key, button.label, { className, land: action === "snooze10" || action === "close", suffix: action === "close" ? esc : "" })).join("");
    const answers = BUSY[item.status]
      ? `<div role="status">${escaped(t(BUSY[item.status]))}</div>${item.status === "failed" ? link("retry", item.key, t("native.todo.retry"), { className: "main" }) : ""}${link("dismiss", item.key, t("native.todo.dismiss"), { land: true })}`
      : `${item.missed ? "" : link("open", item.key, t(item.open.threadId ? "native.reminder.open" : "native.todo.openTodo"), { className: "main" })}${PRIMARY.map((action) => of(action, "finish")).join("")}<span class="later">${DELAYS.map((action) => of(action)).join("")}</span>${of("close")}`;
    return page(`${picked}<main role="alertdialog" aria-label="${escaped(item.title)}"${listed ? ' class="listed"' : ""}><section class="cover"><h2>${kind ? `<span class="kind">${escaped(kind)}</span>` : ""}<span class="title">${escaped(title)}</span></h2>${list}<div class="foot">${closing ? `<p>${closing}</p>` : ""}${item.step ? `<p>${escaped(item.step)}</p>` : ""}${older_}<div class="clock"><time>${escaped(item.when)}</time>${keyHint}</div></div></section><section class="page"><div class="read">${body}</div><nav>${answers}</nav></section></main>`, SHEET);
  };
  const report = (blocks) => {
    const { body, closing } = written(blocks);
    return `<div class="report">${body}${closing ? `<p>${closing}</p>` : ""}</div>`;
  };
  const row = (item) => {
    const head = `<time>${escaped(item.when)}</time><h2 title="${escaped(item.title)}">${escaped(item.title)}</h2>${item.step ? `<p>${escaped(item.step)}</p>` : ""}`;
    if (BUSY[item.status]) {
      return `<section>${head}<div class="status" role="status">${escaped(t(BUSY[item.status]))}</div><nav>${item.status === "failed" ? link("retry", item.key, t("native.todo.retry")) : ""}${link("dismiss", item.key, t("native.todo.dismiss"), { land: true })}</nav></section>`;
    }
    const of = (actions, options) => item.buttons.filter((button) => actions.includes(button.action)).map((button) => link(button.action, item.key, button.label, typeof options === "function" ? options(button) : options)).join("");
    // A message to read or answer is what this one is about: opening it comes first.
    const toRead = one && !item.missed && Boolean(item.open.messageId);
    const openLink = item.missed ? "" : link("open", item.key, t(item.open.threadId ? "native.reminder.open" : "native.todo.openTodo"), { className: toRead ? "main" : "quiet" });
    const delays = (actions) => of(actions, (button) => ({ land: button.action === "snooze10" }));
    if (one) {
      return `<section>${head}<div class="answers"><nav>${toRead ? of(PRIMARY) : ""}${delays(DELAYS)}</nav><nav class="first">${toRead ? openLink : of(PRIMARY, { className: "main" })}</nav></div><footer>${toRead ? "<span></span>" : openLink}${keyHint}${of(["close"], { className: "quiet", land: true, suffix: esc })}</footer></section>`;
    }
    const later = of(DELAYS);
    return `<section>${head}<nav>${openLink}${later ? `<input type="checkbox" aria-label="${escaped(t("native.todo.more"))}">` : ""}${of(PRIMARY, { className: "main" })}${item.missed || item.leftover ? of(["close"]) : ""}</nav>${later ? `<nav class="later">${later}</nav>` : ""}${item.report?.length ? report(item.report) : ""}</section>`;
  };
  if (one && rows[0].report?.length) return sheet(rows[0]);
  if (one) return dialog(rows[0].title, row(rows[0]) + older_);
  const title = t(rows.every((item) => item.late) ? "native.todo.away" : "native.todo.many", { count: rows.length });
  const snoozable = rows.some((item) => item.buttons.some((button) => button.action === "snooze10"));
  return dialog(title, `<h1>${escaped(title)}</h1>${rows.map(row).join("")}${older_}<footer>${snoozable ? link("all-snooze", "", t("native.todo.snoozeAll"), { className: "quiet", land: true }) : "<span></span>"}${keyHint}${link("all-close", "", t("native.todo.closeAll", { count: rows.length }), { className: "quiet", land: true, suffix: esc })}</footer>`);
}

const CARD = `*{box-sizing:border-box}
:root{--card:#161616;--ink:#fcfcfc;--ink2:#b4b4b4;--fill:#ffffff12;--hover:#ffffff26;--edge:#ffffff24;--focus:#4a9eff}
@media(prefers-color-scheme:light){:root{--card:#ffffff;--ink:#0d0d0d;--ink2:#555555;--fill:#00000012;--hover:#00000021;--edge:#0000001a;--focus:#0b62c4}}
body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#000000a6;font:15px system-ui,"Microsoft YaHei UI",sans-serif;color:var(--ink);user-select:none;overflow:hidden;animation:dim .16s ease-out}
main{width:min(720px,92vw);max-height:92vh;overflow-y:auto;padding:36px 48px 20px;border-radius:14px;border:1px solid var(--edge);background:var(--card);text-align:center;animation:rise .24s cubic-bezier(.22,1,.36,1)}
h1{margin:0 0 16px;font-size:15px;font-weight:500;color:var(--ink2)}
time{display:block;font-size:24px;line-height:32px;font-weight:500;color:var(--ink2);font-variant-numeric:tabular-nums}
h2{margin:12px 0 0;font-size:40px;line-height:48px;font-weight:600;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow-wrap:anywhere}
p{margin:8px 0 0;font-size:18px;line-height:26px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.report{flex-basis:100%;margin:4px 0 12px;padding:16px 20px;border-radius:14px;background:var(--fill);font-size:15px;line-height:26px;overflow-wrap:anywhere;user-select:text}
article+article{margin-top:18px;padding-top:18px;border-top:1px solid var(--edge)}.num{display:none}
h3{margin:0;font-size:17px;line-height:26px;font-weight:650}h3 small{display:block;font-size:15px;font-weight:400;color:var(--ink2)}
.row+.row{margin-top:8px}h4{margin:0;font-size:14px;line-height:24px;font-weight:650;color:var(--ink2)}
.item::before{content:"";float:left;width:5px;height:5px;margin:11px 9px 0 0;border-radius:9px;background:var(--ink2)}
.report code,.report pre{font:.9em Consolas,monospace}.report pre{margin:0;white-space:pre-wrap}.report p{white-space:normal;font-size:inherit}
a.web{display:inline;min-height:0;padding:0;border-radius:2px;background:none;text-decoration:underline;text-underline-offset:4px;white-space:normal}a.site{display:block}
.answers{display:flex;flex-direction:column;align-items:center;margin-top:40px}.first{order:-1}
nav{display:flex;justify-content:center;gap:8px;flex-wrap:wrap}.first+*,.answers nav:not(.first){margin-top:16px}
a{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border-radius:999px;text-decoration:none;color:var(--ink);background:var(--fill)}
a:hover{background:var(--hover)}a:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
a.main{min-height:56px;min-width:220px;font-size:17px;font-weight:600;color:var(--card);background:var(--ink)}a.main:hover{opacity:.9}
a.quiet{min-height:32px;padding:0 8px;font-size:13px;background:none;color:var(--ink2)}
footer{display:flex;justify-content:space-between;align-items:center;margin-top:32px;font-size:13px;color:var(--ink2)}footer:empty{display:none}
.status{margin:40px 0 16px}.wrap{white-space:normal}.older{margin-top:12px;font-size:13px;color:var(--ink2)}
.many>section{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:56px;padding:8px 0;text-align:left}
.many time{width:48px;font-size:14px;line-height:28px}.many h2{flex:1;min-width:160px;margin:0;font-size:20px;line-height:28px;-webkit-line-clamp:2}.many>section>p{display:none}
.many nav{flex-wrap:nowrap;align-items:center}.many nav a{min-height:36px;min-width:0;padding:0 12px;font-size:13px;font-weight:400;white-space:nowrap}.many nav a.main{padding:0 16px;color:var(--ink);background:var(--fill)}
.many input{appearance:none;display:grid;place-items:center;width:36px;height:36px;margin:0;border-radius:999px;cursor:pointer;color:var(--ink2)}.many input::before{content:"⋯";font-size:18px}.many input:hover,.many input:checked{background:var(--fill)}.many input:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.many .later{display:none;flex-basis:100%;justify-content:flex-end}.many>section:has(input:checked) .later{display:flex}
.many .status{margin:0}.many section footer{margin:0}
main:has(h1){padding:32px 32px 20px}h1{text-align:left}main:has(h1)>footer{position:sticky;bottom:-20px;margin:16px -8px -20px;padding:16px 0 20px;background:var(--card)}
.esc{display:none;margin-left:6px}
@keyframes dim{from{opacity:0}}@keyframes rise{from{transform:translateY(12px) scale(.98)}}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}`;

const SHEET = `*{box-sizing:border-box;margin:0;padding:0}
:root{color-scheme:light dark;--field:#d5f23a;--ink:#15190a;--page:#fdfefb;--text:#22261a;--soft:#585e4a;--head:#10130a;--mark:#d5f23a;--line:#e3e7d6;--song:Georgia,"Noto Serif SC","Noto Serif CJK SC",SimSun,serif;--hei:"Segoe UI Variable Text","Microsoft YaHei UI","Noto Sans CJK SC",sans-serif;--kai:KaiTi,"Noto Serif CJK SC",serif}
@media(prefers-color-scheme:dark){:root{--field:#c4e12c;--page:#14170f;--text:#dde1d0;--soft:#a6ac93;--head:#f3f6e8;--line:#30352a}}
body{display:grid;place-items:center;height:100vh;overflow:hidden;background:#080a03a6;font-family:var(--hei);color:var(--text);user-select:none}
::selection{background:var(--ink);color:var(--field)}a{color:inherit}:focus-visible{outline:3px solid var(--head);outline-offset:2px}
main{width:min(1640px,100vw - 56px);height:min(940px,100vh - 48px);display:grid;grid-template-columns:clamp(360px,36%,580px) minmax(0,1fr);background:var(--page);border-radius:6px;overflow:hidden;box-shadow:0 30px 80px -20px #000000a6}
.cover{display:flex;flex-direction:column;min-height:0;padding:36px 0 22px 36px;background:var(--field);color:var(--ink);--head:var(--ink)}
h2{flex:1;display:flex;flex-direction:column;gap:32px;margin-left:-12px;padding:0 32px 0 12px;min-height:0;overflow:hidden}
.kind{flex:none;margin-left:-6px;font:700 clamp(100px,11vw,176px)/1 var(--song);letter-spacing:.02em}
.title{font:700 clamp(30px,3.2vw,50px)/1.32 var(--song);word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance;line-break:strict}
.listed h2{flex:none;flex-direction:row;gap:24px}.listed .kind{writing-mode:vertical-rl;font-size:clamp(72px,13vh,128px)}.listed .title{padding-top:4px;font-size:clamp(21px,2.3vw,38px);line-height:1.4}
ol{flex:1;min-height:0;margin-top:clamp(16px,4vh,40px);overflow:auto;list-style:none;scrollbar-width:thin;scrollbar-color:#15190a59 transparent}
li{position:relative}input{position:absolute;opacity:0;width:1px;height:1px}
label{display:grid;grid-template-columns:40px 1fr;align-items:baseline;padding:clamp(7px,1.25vh,14px) 24px clamp(7px,1.25vh,14px) 14px;border-radius:6px 0 0 6px;cursor:pointer;font-size:16px;line-height:1.45}ol{margin-left:-14px}
label b{font:italic 400 30px/1 Georgia,serif}label strong{display:block;font-size:17px}
label:hover{background:#ffffff66}input:checked+label{background:var(--page);color:var(--text)}input:focus-visible+label b{text-decoration:underline 3px;text-underline-offset:5px}
.foot{padding:12px 32px 0 0;font:400 18px/1.6 var(--kai);text-wrap:balance}.older{font-size:15px}
.clock{display:flex;align-items:baseline;gap:14px;margin-top:8px;font:13px var(--hei)}.clock time{font:300 34px/1 Bahnschrift,var(--hei);font-variant-numeric:tabular-nums}
.page{display:flex;flex-direction:column;min-width:0;min-height:0;container-type:inline-size}.read{position:relative;flex:1;min-height:0}
@property --fade{syntax:"<length>";inherits:false;initial-value:0px}
article{display:none;position:absolute;inset:0;overflow:auto;padding:44px clamp(28px,5cqi,72px) 32px clamp(20px,3cqi,44px);user-select:text;scrollbar-width:thin;scrollbar-color:var(--line) transparent;mask-image:linear-gradient(#000 calc(100% - var(--fade)),transparent);animation:more linear;animation-timeline:scroll(self)}
@keyframes more{0%,92%{--fade:56px}100%{--fade:0px}}
.row{display:grid;grid-template-columns:clamp(116px,16cqi,168px) minmax(0,42rem);column-gap:clamp(16px,2.5cqi,32px)}.row+.row{margin-top:clamp(20px,3.4vh,36px)}.row.head{margin-bottom:34px}.plain{grid-column:2}
.num{justify-self:end;padding-right:6px;font:italic 400 clamp(92px,15cqi,168px)/.82 Georgia,serif;font-variant-numeric:lining-nums;color:var(--head)}
h3{color:var(--head);font:700 clamp(30px,4.6cqi,52px)/1.22 var(--song);text-wrap:balance}h3 small{display:block;margin-top:12px;font:300 clamp(20px,2.5cqi,27px)/1.45 var(--hei);color:var(--text)}
h4{justify-self:end;padding-top:2px;text-align:right;font:400 23px/1.5 var(--kai);color:var(--head)}h4 span{padding:0 3px;background:linear-gradient(transparent 62%,var(--mark) 62%)}
@media(prefers-color-scheme:dark){h4 span{background:none;color:var(--mark)}}
.text{font-size:clamp(17px,2.05cqi,20px);line-height:1.85;text-wrap:pretty;overflow-wrap:anywhere}
.item::before{content:"";float:left;width:8px;height:8px;margin:.75em 12px 0 0;background:var(--mark);outline:1px solid var(--head)}
code,pre{font:.92em "Cascadia Mono",Consolas,monospace}pre{white-space:pre-wrap;line-height:1.6}
.web{text-decoration:underline 3px var(--mark);text-underline-offset:5px}.site{display:block;width:fit-content;margin-top:10px;font-size:16px;color:var(--soft)}.web:hover{color:var(--head)}
nav{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;padding:14px clamp(20px,3cqi,44px);border-top:1px solid var(--line)}
nav a{display:inline-flex;align-items:center;height:42px;padding:0 14px;border:1px solid transparent;border-radius:4px;font-size:16px;text-decoration:none;white-space:nowrap}nav a:hover{background:var(--line)}
nav a.main{height:48px;padding:0 30px;font-size:18px;font-weight:700;background:var(--head);color:var(--page)}nav a.main:hover{background:var(--mark);color:var(--ink);border-color:var(--ink)}
nav a.finish{padding:0 22px;font-weight:700;border-color:var(--head)}.later{display:flex;margin-left:auto}nav .close{color:var(--soft)}[role=status]{margin-right:auto}.esc{display:none;margin-left:6px}
@container(max-width:760px){article{padding-top:28px}.row{grid-template-columns:64px minmax(0,1fr);column-gap:16px}.num{font-size:80px}.row:not(.head){display:block}h4{float:left;margin-right:12px;padding:0;text-align:left;font-size:20px;line-height:1.55}.row+.row{margin-top:18px}.row.head{margin-bottom:22px}.text{line-height:1.75}nav{gap:6px;padding:12px 16px}nav a{padding:0 9px}nav a.main{padding:0 18px}nav a.finish{padding:0 14px}}
@media(max-height:720px){main{height:calc(100vh - 24px);width:calc(100vw - 32px)}.cover{padding:18px 0 12px 26px}.listed .kind{font-size:52px}.listed .title{font-size:21px}ol{margin-top:10px}label{grid-template-columns:30px 1fr;padding:4px 10px 4px 12px;line-height:1.35}label b{font-size:26px}.foot{padding-top:8px;font-size:16px;line-height:1.45}.clock{margin-top:4px}.clock time{font-size:24px}}
@media(prefers-reduced-motion:no-preference){body{animation:dim .16s ease-out}.num{animation:rise .55s cubic-bezier(.16,1,.3,1)}h3{animation:wipe .6s cubic-bezier(.16,1,.3,1)}}
@keyframes dim{from{opacity:0}}@keyframes rise{from{translate:0 28px;opacity:.2}}@keyframes wipe{from{clip-path:inset(0 70% 0 0);translate:-14px 0}to{clip-path:inset(-4px)}}`;

const page = (body, css = CARD) => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escaped("MausBot")}</title><style>${css}</style>${body}`)}`;

/**
 * What is ringing, over the whole screen the person is at, above every other app, whether or not this app's own window is
 * open. It takes no focus, so what they are typing elsewhere goes on, and stays until they answer.
 * Only a button or Esc answers: a popup that fails opens again, and one that keeps failing goes to `view.gaveUp()`.
 */
export function createReminderOverlay({ BrowserWindow, screen, t, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, shortcuts, language = () => undefined, openLink = () => {} }) {
  const allowed = new Map();
  let failures = [];
  let win = null, loading = null, view = null, loads = 0, shape = "", painted = "", shownAt = Infinity, revealed = false, hotkey = false, placed = "", watching = false;
  const bounds = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
  /** Lays the window out again where the person is now: not a failure, and nothing sounds. */
  const replace = () => {
    if (!win) return;
    takeDown();
    next();
  };

  /** Forgotten before it is destroyed, so its own `closed` is not another failure. */
  const takeDown = () => {
    const target = win;
    win = null;
    clearTimer(loading);
    if (hotkey) shortcuts.unregister(HOTKEY);
    hotkey = false;
    if (target && !target.isDestroyed()) target.destroy();
  };

  const fail = (target) => {
    if (win !== target) return;
    takeDown();
    failures = [...failures.filter((at) => now() - at < REOPEN_WINDOW_MS), now()];
    if (failures.length > REOPENS) { view.gaveUp(); view = null; }
    next();
  };

  const address = () => {
    allowed.clear();
    return todoPage(view, { t, language, revealed, hotkey, allowed });
  };

  /** Keys reach the popup only once asked for: it never takes the focus by itself. */
  function takeKey() {
    if (hotkey || !shortcuts) return;
    hotkey = shortcuts.register(HOTKEY, () => win?.focus());
  }

  function load(target, url) {
    const ticket = ++loads;
    painted = url;
    clearTimer(loading);
    loading = setTimer(() => fail(target), LOAD_LIMIT_MS);
    // A load a later one replaced is refused by Electron; only the latest one's refusal is a failure.
    target.loadURL(url).catch(() => { if (ticket === loads) fail(target); });
  }

  function next() {
    if (win || !view) return;
    // Electron's `screen` cannot be touched before the app is ready, so it is watched from the first popup on.
    if (!watching) for (const event of ["display-removed", "display-metrics-changed"]) screen.on?.(event, replace);
    watching = true;
    const at = bounds();
    placed = JSON.stringify(at);
    const target = new BrowserWindow({
      ...at,
      frame: false, transparent: true, backgroundColor: "#00000000", hasShadow: false, skipTaskbar: true, show: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      // Electron/macOS: lets a click on an inactive window reach the page.
      acceptFirstMouse: true,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    win = target;
    addTalkPanel(target);
    target.setAlwaysOnTop(true, "screen-saver");
    shownAt = Infinity;
    let visible = false, focused = false;
    const settled = () => win === target && now() - shownAt >= SETTLE_MS;
    const contents = target.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (!settled()) return;
      const answer = url.startsWith(ANSWERS) && allowed.get(url.slice(ANSWERS.length));
      if (!answer) return;
      if (answer[0] === "link") {
        // The browser comes up over the popup, which is still there behind it.
        target.setAlwaysOnTop(false);
        return openLink(answer[1]);
      }
      if (answer[0] !== "reveal") return view.act(...answer);
      revealed = true;
      shownAt = Infinity;
      load(target, address());
    });
    contents.on("before-input-event", (_event, input) => {
      if (input.type !== "keyDown" || input.key !== "Escape" || !settled()) return;
      view.act(view.halted ? "later" : "all-close", "");
    });
    contents.on("render-process-gone", () => fail(target));
    target.on("closed", () => fail(target));
    target.on("focus", () => { focused = true; void contents.insertCSS(FOCUSED); });
    contents.on("did-finish-load", () => {
      if (win !== target) return;
      clearTimer(loading);
      if (shownAt === Infinity) shownAt = now();
      if (!visible) { visible = true; target.showInactive(); }
      if (focused) void contents.insertCSS(FOCUSED);
      view?.drawn(view.rows.map((row) => row.key));
    });
    takeKey();
    load(target, address());
  }

  return {
    /** Everything ringing now, or null. A change of what is listed waits out a click again. */
    sync(nextView) {
      const before = view;
      view = nextView;
      if (!view) {
        if (!before) return;
        takeDown();
        revealed = false;
        return;
      }
      const listed = JSON.stringify([view.rows.map((row) => [row.key, row.attempt]), Boolean(view.halted), view.older > 0]);
      const relisted = !before || listed !== shape;
      if (relisted) shownAt = Infinity;
      shape = listed;
      if (!win) return next();
      const rangAgain = before?.rows.some((old) => view.rows.some((row) => row.key === old.key && row.attempt > old.attempt));
      if (rangAgain && JSON.stringify(bounds()) !== placed) return replace();
      takeKey();
      if (relisted) win.setAlwaysOnTop(true, "screen-saver");
      const url = address();
      // The same words still load again: only a finished load starts the settle time.
      if (relisted || url !== painted) load(win, url);
    },
    close() {
      view = null;
      takeDown();
    },
  };
}
