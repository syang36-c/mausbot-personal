// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import vm from "node:vm";
import { extractArticle } from "../extensions/kb-clipper/src/extract.ts";
import { buildClip, clipRequest, pairedToken, pairRequest, sendClip, type ClipBody } from "../extensions/kb-clipper/src/send.ts";

function page(body: string, title = "如何选天幕 - 知乎") {
  // happy-dom keeps a selection across document.write: a test's selection must not reach the next page.
  document.getSelection()?.removeAllRanges();
  document.open();
  document.write(`<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`);
  document.close();
  return document;
}
const filler = "<p>先看面积。</p><p>再看防水系数，雨天露营时帐篷顶的防水等级决定了会不会漏水，也决定了天幕能不能撑过一整夜。</p><p>最后看重量与收纳尺寸，背负徒步时这一项最容易被忽略。</p>";

it("extracts the article with its title and absolute image urls, without navigation or footer", () => {
  const doc = page(`<nav>首页导航栏发现</nav><article><h1>如何选天幕</h1>${filler}<img src="/pic/a.png"></article><footer>页脚版权声明</footer>`);
  const clip = extractArticle(doc, "https://www.zhihu.com/question/1")!;
  expect(clip.title).toContain("如何选天幕");
  expect(clip.markdown).toContain("先看面积。");
  expect(clip.markdown).toContain("https://www.zhihu.com/pic/a.png");
  expect(clip.markdown).not.toContain("首页导航栏");
  expect(clip.markdown).not.toContain("页脚版权");
  expect(clip.imageUrls).toEqual(["https://www.zhihu.com/pic/a.png"]);
});

it("returns null when the page has no readable article", () => {
  expect(extractArticle(page("<div></div>"), "https://www.zhihu.com/question/1")).toBeNull();
});

it("takes a lazy-loaded image from data-actualsrc instead of the data: placeholder", () => {
  const placeholder = "data:image/svg+xml;utf8,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%3E%3C/svg%3E";
  const doc = page(`<article><h1>如何选天幕</h1>${filler}<img src="${placeholder}" data-actualsrc="https://picx.zhimg.com/v2-a_b.jpg"></article>`);
  const clip = extractArticle(doc, "https://zhuanlan.zhihu.com/p/1")!;
  expect(clip.imageUrls).toEqual(["https://picx.zhimg.com/v2-a_b.jpg"]);
  expect(clip.markdown).not.toContain("data:image");
});

const image = (type: string, size: number) => new Response(new Uint8Array(size), { headers: { "content-type": type } });

it("fetches at most the first 12 images and keeps only whole, small ones as bytes", async () => {
  const urls = Array.from({ length: 13 }, (_, i) => `https://pic.example.com/${i}.png`);
  const asked: string[] = [];
  const body = await buildClip({ url: "https://www.zhihu.com/p/1", title: "t", markdown: "m", imageUrls: urls }, async (url) => {
    asked.push(url);
    if (url.endsWith("/1.png")) return image("image/png", 2 * 1024 * 1024 + 1);
    if (url.endsWith("/2.png")) throw new Error("offline");
    if (url.endsWith("/3.png")) return new Response("no", { status: 404, headers: { "content-type": "image/png" } });
    return image("image/png", 4);
  });
  expect(asked).toEqual(urls.slice(0, 12));
  expect(body.images.map((i) => i.url)).toEqual(urls.slice(0, 12).filter((_, i) => ![1, 2, 3].includes(i)));
  expect(body.images[0]).toMatchObject({ type: "image/png", dataBase64: "AAAAAA==" });
  expect(body).toMatchObject({ url: "https://www.zhihu.com/p/1", title: "t", markdown: "m" });
  expect(body.id).toMatch(/^[\w-]{1,64}$/);
});

it("encodes image bytes where the extension runs, without Node's Buffer", async () => {
  vi.stubGlobal("Buffer", undefined);
  try {
    const bytes = new Uint8Array(200_000).map((_, i) => i % 251);
    const body = await buildClip({ url: "https://a.example/p", title: "t", markdown: "m", imageUrls: ["https://a.example/a.png", "https://a.example/b.png"] },
      async (url) => url.endsWith("a.png") ? image("image/png", 4) : new Response(bytes, { headers: { "content-type": "image/png" } }));
    expect(body.images.map((i) => i.dataBase64.length)).toEqual([8, 266_668]);
    expect(body.images[0].dataBase64).toBe("AAAAAA==");
    expect(Uint8Array.from(atob(body.images[1].dataBase64), (c) => c.charCodeAt(0))).toEqual(bytes);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("sends the bearer and the same id again when a send is retried", async () => {
  const body = await buildClip({ url: "https://a.example/p", title: "t", markdown: "m", imageUrls: [] }, async () => image("image/png", 1));
  const seen: RequestInit[] = [];
  const response = await sendClip(async (_url, init) => {
    seen.push(init!);
    if (seen.length === 1) throw new Error("reset");
    return new Response("{}", { status: 202 });
  }, "http://127.0.0.1:8799", "omb_sess_x", body);
  expect(response.status).toBe(202);
  expect(seen).toHaveLength(2);
  for (const init of seen) {
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer omb_sess_x");
    expect(JSON.parse(init.body as string).id).toBe(body.id);
  }
});

it("refuses a server that is not this computer before any code or token is built, and an empty token", () => {
  const body: ClipBody = { id: "a", url: "https://a.example/p", title: "", markdown: "m", images: [] };
  for (const server of ["http://192.168.1.5:8799", "https://example.com", "http://127.0.0.1.evil.com", "http://evil.com@127.0.0.1.evil.com"]) {
    expect(() => pairRequest(server, "ABC")).toThrow();
    expect(() => clipRequest(server, "omb_sess_x", body)).toThrow();
  }
  expect(() => clipRequest("http://localhost:8799", "", body)).toThrow();
  expect(pairRequest("http://localhost:8799", "ABC")).toMatchObject({ url: "http://localhost:8799/api/auth/pair" });
});

it("reads the extension manifest", () => {
  const manifest = JSON.parse(readFileSync(join(process.cwd(), "extensions/kb-clipper/manifest.json"), "utf8"));
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.permissions).toEqual(["activeTab", "scripting", "storage"]);
  expect(manifest.host_permissions).toEqual(["http://127.0.0.1/*", "http://localhost/*", "https://*/*"]);
  expect(manifest.commands.clip.suggested_key.default).toBe("Alt+Shift+K");
});

it("resolves images against the document's real base, not the page address", () => {
  document.open();
  document.write(`<!doctype html><html><head><base href="https://media.example/assets/"><title>t</title></head><body><article><h1>如何选天幕</h1>${filler}<img src="x.png"></article></body></html>`);
  document.close();
  expect(extractArticle(document, "https://a.example/p/1")!.imageUrls).toEqual(["https://media.example/assets/x.png"]);
});

it("attaches only PNG, JPEG, GIF and WebP, skips an oversize content-length without reading, and survives a stuck image", async () => {
  const urls = ["avif", "svg", "big", "stuck", "png"].map((n) => `https://pic.example.com/${n}`);
  const big = new Response(new Uint8Array(4), { headers: { "content-type": "image/png", "content-length": String(2 * 1024 * 1024 + 1) } });
  const read = vi.spyOn(big, "arrayBuffer");
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort());
  try {
    const body = await buildClip({ url: "https://a.example/p", title: "t", markdown: "m", imageUrls: urls }, async (url, init) => {
      if (url.endsWith("avif")) return image("image/avif", 4);
      if (url.endsWith("svg")) return image("image/svg+xml", 4);
      if (url.endsWith("big")) return big;
      if (url.endsWith("stuck")) return new Promise<Response>((_, reject) => init!.signal!.aborted ? reject(new Error("timeout")) : init!.signal!.addEventListener("abort", () => reject(new Error("timeout"))));
      return image("image/png", 4);
    });
    expect(body.images.map((i) => i.url)).toEqual([urls[4]]);
    expect(read).not.toHaveBeenCalled();
    expect(timeout).toHaveBeenCalledWith(15_000);
  } finally {
    timeout.mockRestore();
  }
});

it("takes a responsive image from its srcset, and the one the reader's page shows", () => {
  const doc = page(`<article><h1>如何选天幕</h1>${filler}<img srcset="/illustration.png 1x, /illustration-hd.png 2x" alt="流程图"><picture><source srcset="/shown.webp" type="image/webp"><img src="/fallback.png" alt="图二"></picture></article>`);
  Object.defineProperty(doc.querySelectorAll("img")[1], "currentSrc", { value: "https://www.zhihu.com/shown.webp" });
  expect(extractArticle(doc, "https://www.zhihu.com/question/1")!.imageUrls).toEqual(["https://www.zhihu.com/illustration-hd.png", "https://www.zhihu.com/shown.webp"]);
});

it("keeps a data table as a Markdown table, with an empty cell in its column", () => {
  const doc = page(`<article><h1>如何选天幕</h1>${filler}<table><thead><tr><th>型号</th><th>价格</th></tr></thead><tbody><tr><td>A</td><td>19</td></tr><tr><td></td><td>28</td></tr></tbody></table></article>`);
  const markdown = extractArticle(doc, "https://www.zhihu.com/question/1")!.markdown;
  expect(markdown).toMatch(/\|\s*型号\s*\|\s*价格\s*\|\n\|\s*-+\s*\|\s*-+\s*\|/);
  expect(markdown).toMatch(/\|\s*A\s*\|\s*19\s*\|/);
  expect(markdown).toMatch(/\|\s*\|\s*28\s*\|/);
});

const F3 = "`".repeat(3);
const F4 = "`".repeat(4);

it("saves a code block as a fenced block with its language, keeping # comments as they are", () => {
  const github = "https://github.com/a/b";
  const highlighted = extractArticle(page(`<article><h1>装</h1>${filler}<div class="highlight highlight-source-python notranslate"><pre><span class="pl-c"># 安装依赖</span>\npip install x</pre></div>${filler}</article>`), github)!.markdown;
  expect(highlighted).toContain(F3 + "python\n# 安装依赖\npip install x\n" + F3);
  expect(highlighted).not.toContain("\\# 安装依赖");
  const fenced = extractArticle(page(`<article><h1>装</h1>${filler}<pre>a\n${F3}\nb</pre>${filler}</article>`), github)!.markdown;
  expect(fenced).toContain(F4 + "\na\n" + F3 + "\nb\n" + F4);
  const lang = extractArticle(page(`<article><h1>装</h1>${filler}<pre><code class="language-ts">let x = 1;</code></pre>${filler}</article>`), github)!.markdown;
  expect(lang).toContain(F3 + "ts\nlet x = 1;\n" + F3);
  const sample = extractArticle(page(`<article><h1>装</h1>${filler}<div class="highlight highlight-text-md"><pre># 标题</pre></div>${filler}</article>`), github)!.markdown;
  expect(sample).toContain(F3 + "md\n# 标题\n" + F3);
});

it("drops the empty anchor icon beside a heading but keeps text links and image links", () => {
  const github = "https://github.com/a/b";
  const heading = `<div class="markdown-heading"><h2 class="heading-element">Install</h2><a id="user-content-install" class="anchor" aria-label="Permalink: Install" href="#install"><svg><path d="M1"></path></svg></a></div>`;
  const markdown = extractArticle(page(`<article><h1>装</h1>${filler}${heading}<p>见<a href="#install">上文</a>，<a href="/x.png"><img src="/x.png" alt="图"></a></p>${filler}</article>`), github)!.markdown;
  expect(markdown).toContain("## Install");
  expect(markdown).not.toContain("[](https://github.com/a/b#install)");
  expect(markdown).toContain("[上文](https://github.com/a/b#install)");
  expect(markdown).toContain("[![图](https://github.com/x.png)](https://github.com/x.png)");
});

describe("selection", () => {
  const picked = (collapse = false) => {
    const doc = page(`<article><h1>如何选天幕</h1>${filler}<div id="pick"><p>第二个回答 <a href="/x">链接</a></p><ul><li>甲</li></ul><img src="/pic/b.png"></div></article>`);
    const range = doc.createRange();
    range.selectNodeContents(doc.getElementById("pick")!);
    if (collapse) range.collapse(true);
    doc.getSelection()!.removeAllRanges();
    doc.getSelection()!.addRange(range);
    return extractArticle(doc, "https://www.zhihu.com/question/1")!;
  };

  it("saves only the selected part, under the page's title", () => {
    const clip = picked();
    expect(clip.title).toBe("如何选天幕 - 知乎");
    expect(clip.markdown).toContain("第二个回答 [链接](https://www.zhihu.com/x)");
    expect(clip.markdown).toContain("甲");
    expect(clip.markdown).not.toContain("先看面积。");
    expect(clip.imageUrls).toEqual(["https://www.zhihu.com/pic/b.png"]);
  });

  it("keeps a few lines picked inside a code block as a fenced block with its language", () => {
    const firstTwoLines = (block: string) => {
      const doc = page(`<article><h1>用法</h1>${filler}${block}${filler}</article>`);
      const text = doc.getElementById("code")!.firstChild!;
      const range = doc.createRange();
      range.setStart(text, 0);
      range.setEnd(text, "const a = 1;\nconst b = 2;".length);
      doc.getSelection()!.removeAllRanges();
      doc.getSelection()!.addRange(range);
      return extractArticle(doc, "https://github.com/a/b")!.markdown;
    };
    const lines = "const a = 1;\nconst b = 2;\n  return a;";
    expect(firstTwoLines(`<div class="highlight highlight-source-js"><pre id="code">${lines}</pre></div>`)).toBe(F3 + "js\nconst a = 1;\nconst b = 2;\n" + F3);
    expect(firstTwoLines(`<pre><code id="code" class="language-ts">${lines}</code></pre>`)).toBe(F3 + "ts\nconst a = 1;\nconst b = 2;\n" + F3);
  });

  it("keeps a picked image the page shows from its srcset", () => {
    const doc = page(`<article><h1>如何选天幕</h1>${filler}<div id="pick"><p>第二个回答</p><img srcset="/s.png 1x, /l.png 2x" src="data:image/gif;base64,R0lGOD"></div></article>`);
    const range = doc.createRange();
    range.selectNodeContents(doc.getElementById("pick")!);
    doc.getSelection()!.removeAllRanges();
    doc.getSelection()!.addRange(range);
    expect(extractArticle(doc, "https://www.zhihu.com/question/1")!.imageUrls).toEqual(["https://www.zhihu.com/l.png"]);
  });

  it("saves the whole article when the selection is collapsed", () => {
    const clip = picked(true);
    expect(clip.markdown).toContain("先看面积。");
    expect(clip.markdown).toContain("第二个回答");
  });
});

describe("WeChat article", () => {
  const wechat = "https://mp.weixin.qq.com/s/abc";
  const shell = (content: string) => `<div id="js_article"><h1 id="activity-name"> 公众号标题 </h1><span id="js_name">某公众号</span><span id="js_author_name">张三</span><em id="publish_time">2026年12月1日</em><div id="js_content" style="visibility: hidden; opacity: 0;">${content}</div></div><div id="js_pc_qr_code">微信扫一扫关注该公众号</div>`;

  it("takes the hidden #js_content as the body, with the account line on top", () => {
    const clip = extractArticle(page(shell(`${filler}<img data-src="https://mmbiz.qpic.cn/a/640?wx_fmt=png">`)), wechat)!;
    expect(clip.title).toBe("公众号标题");
    expect(clip.markdown.startsWith("公众号：某公众号 · 作者：张三 · 2026年12月1日\n\n先看面积。")).toBe(true);
    expect(clip.markdown).not.toContain("扫一扫");
    expect(clip.imageUrls).toEqual(["https://mmbiz.qpic.cn/a/640?wx_fmt=png"]);
  });

  it("drops script and style and makes relative links absolute", () => {
    const markdown = extractArticle(page(shell(`<script>track()</script><style>.a{color:red}</style>${filler}<p><a href="/s?__biz=1">往期</a></p>`)), wechat)!.markdown;
    expect(markdown).not.toContain("track()");
    expect(markdown).not.toContain("color:red");
    expect(markdown).toContain("[往期](https://mp.weixin.qq.com/s?__biz=1)");
    const script = extractArticle(page(shell(`${filler}<p><a href="javascript:;">小程序链接</a></p>`)), wechat)!.markdown;
    expect(script).toContain("小程序链接");
    expect(script).not.toContain("javascript:");
  });

  it("keeps every line of a code snippet, one <code> per line, with its data-lang and no line numbers", () => {
    const snippet = `<section class="code-snippet__fix code-snippet__js"><ul class="code-snippet__line-index code-snippet__js"><li></li><li></li></ul><pre class="code-snippet__js" data-lang="python"><code><span class="code-snippet_outer">import os</span></code><code><span class="code-snippet_outer">print(1)</span></code></pre></section>`;
    const markdown = extractArticle(page(shell(`${filler}${snippet}`)), wechat)!.markdown;
    expect(markdown).toContain(F3 + "python\nimport os\nprint(1)\n" + F3);
    expect(markdown).not.toContain("*   ");
  });

  it("leaves a text placeholder for video, voice, profile card, music and mini program", () => {
    const media = `${filler}<iframe class="video_iframe rich_pages" data-src="https://v.qq.com/x"></iframe><mpvoice name="第一集"></mpvoice><mp-common-profile data-nickname="某号"></mp-common-profile><qqmusic></qqmusic><mp-weapp></mp-weapp>`;
    const markdown = extractArticle(page(shell(media)), wechat)!.markdown;
    for (const text of ["【视频】", "【语音：第一集】", "【公众号名片：某号】", "【音乐】", "【小程序】"]) expect(markdown).toContain(text);
  });

  it("adds no placeholder for an iframe on an ordinary page", () => {
    const markdown = extractArticle(page(`<article><h1>如何选天幕</h1>${filler}<iframe src="https://www.youtube.com/embed/x"></iframe>${filler}</article>`), "https://example.com/p")!.markdown;
    expect(markdown).not.toContain("【视频】");
    expect(markdown).toContain("先看面积。");
  });

  it("falls back to Readability when #js_content has no text", () => {
    const markdown = extractArticle(page(shell("  ") + `<article><h1>别处</h1>${filler}</article>`), wechat)!.markdown;
    expect(markdown.startsWith("公众号：")).toBe(false);
    expect(markdown).toContain("先看面积。");
  });
});

it("stops reading an image without a length once it passes 2 MiB", async () => {
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({ pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(1024 * 1024)); if (pulled === 6) controller.close(); } });
  const body = await buildClip({ url: "https://a.example/p", title: "t", markdown: "m", imageUrls: ["https://pic.example.com/big"] }, async () => new Response(stream, { headers: { "content-type": "image/png" } }));
  expect(body.images).toEqual([]);
  expect(pulled).toBeLessThan(6);
});

it("sends a clip again under the id it was first sent with", async () => {
  const body = await buildClip({ url: "https://a.example/p", title: "t", markdown: "m", imageUrls: [] }, fetch, "0b4ad5b8-5a43-4c4f-8f2d-3a1d8f3e1c11");
  expect(body.id).toBe("0b4ad5b8-5a43-4c4f-8f2d-3a1d8f3e1c11");
  const { init } = clipRequest("http://127.0.0.1:8799", "omb_sess_x", body);
  expect(init.signal).toBeInstanceOf(AbortSignal);
});

it("keeps a pairing only when its code was an admin one, which may clip", () => {
  expect(pairedToken({ token: "omb_sess_a", session: { scopes: ["admin", "client"] } })).toBe("omb_sess_a");
  expect(() => pairedToken({ token: "omb_sess_c", session: { scopes: ["client"] } })).toThrow("admin");
  expect(() => pairedToken({ session: { scopes: ["admin"] } })).toThrow();
});

it("never follows a redirect while pairing or uploading", () => {
  const body: ClipBody = { id: "a", url: "https://a.example/p", title: "", markdown: "m", images: [] };
  expect(pairRequest("http://127.0.0.1:8799", "ABC").init.redirect).toBe("error");
  expect(clipRequest("http://127.0.0.1:8799", "omb_sess_x", body).init.redirect).toBe("error");
});

const memory = () => {
  const kept: Record<string, unknown> = {};
  return {
    get: async (key: string) => (key in kept ? { [key]: kept[key] } : {}),
    set: async (items: Record<string, unknown>) => { Object.assign(kept, items); },
    remove: async (key: string) => { delete kept[key]; },
  };
};

describe("built extension", () => {
  beforeAll(() => {
    execFileSync("node", ["scripts/build-kb-clipper.mjs"]);
  });

  it("clips from both the toolbar icon and the clip command, using the page address the content script recorded", async () => {
    const listeners: Record<string, (...args: any[]) => unknown> = {};
    const sent: any[] = [];
    const signals: unknown[] = [];
    const article = { title: "t", markdown: "m", imageUrls: ["https://pic.example.com/a"], url: "https://real.example/p" };
    const chrome = {
      commands: { onCommand: { addListener: (fn: any) => (listeners.command = fn) } },
      action: { onClicked: { addListener: (fn: any) => (listeners.click = fn) }, setBadgeBackgroundColor() {}, setBadgeText() {}, setTitle() {} },
      storage: { local: { get: async () => ({ server: "http://127.0.0.1:8799", token: "omb_sess_x" }) }, session: memory() },
      scripting: { executeScript: async (opts: any) => (opts.func ? [{ result: article }] : []) },
    };
    const code = readFileSync(join(process.cwd(), "extensions/kb-clipper/dist/background.js"), "utf8");
    vm.runInNewContext(code, { chrome, setTimeout: () => 0, crypto, btoa, URL, AbortSignal, fetch: async (url: string, init: RequestInit) => {
      if (url.startsWith("https://pic.example.com/")) return (signals.push(init.signal), new Response(new Uint8Array(4), { headers: { "content-type": "Image/PNG; charset=binary" } }));
      sent.push(JSON.parse(init.body as string));
      return new Response("{}", { status: 202 });
    } });
    expect(Object.keys(listeners).sort()).toEqual(["click", "command"]);
    const tab = { id: 1, url: "https://tab.example/other" };
    await listeners.click(tab);
    await listeners.command("clip", tab);
    await listeners.command("other", tab);
    expect(sent.map((s) => s.url)).toEqual(["https://real.example/p", "https://real.example/p"]);
    expect(signals.length).toBe(2);
    expect(signals.every(Boolean)).toBe(true);
    expect(sent[0].images).toHaveLength(1);
  });

  const run = (local: Record<string, string>, send: (init: RequestInit, url: string) => Promise<Response>, imageUrls: string[] = [], found = true) => {
    const listeners: Record<string, (...args: any[]) => unknown> = {};
    const titles: string[] = [];
    const badges: string[] = [];
    const injected: unknown[] = [];
    const article = !found ? null : { title: "t", markdown: "m", imageUrls, url: "https://real.example/p" };
    const chrome = {
      commands: { onCommand: { addListener: (fn: any) => (listeners.command = fn) } },
      action: { onClicked: { addListener: (fn: any) => (listeners.click = fn) }, setBadgeBackgroundColor() {}, setBadgeText: ({ text }: { text: string }) => badges.push(text), setTitle: ({ title }: { title: string }) => titles.push(title) },
      storage: { local: { get: async () => local }, session: memory() },
      scripting: { executeScript: async (opts: any) => (injected.push(opts), opts.func ? [{ result: article }] : []) },
    };
    vm.runInNewContext(readFileSync(join(process.cwd(), "extensions/kb-clipper/dist/background.js"), "utf8"), { chrome, setTimeout: () => 0, crypto, btoa, URL, AbortSignal, fetch: (url: string, init: RequestInit) => send(init, url) });
    return { clip: () => listeners.click({ id: 1, url: "https://real.example/p" }), titles, badges, injected };
  };

  it("says in the icon's title how many of the page's images were saved with it", async () => {
    const saved = async (imageUrls: string[]) => {
      const t = run({ server: "http://127.0.0.1:8799", token: "omb_sess_x" }, async (_init, url) => {
        if (url.endsWith("/bad")) throw new Error("down");
        if (url.startsWith("https://pic.example.com/")) return new Response(new Uint8Array(4), { headers: { "content-type": "image/png" } });
        return new Response("{}", { status: 202 });
      }, imageUrls);
      await t.clip();
      return t.titles.at(-1);
    };
    expect(await saved(["https://pic.example.com/a", "https://pic.example.com/b", "https://pic.example.com/bad"])).toBe("Saved with 2 of 3 images");
    expect(await saved([])).toBe("Saved");
  });

  it("sends a clip whose answer never came under the same id, and a new clip under a new one", async () => {
    const ids: string[] = [];
    let answer = false;
    const t = run({ server: "http://127.0.0.1:8799", token: "omb_sess_x" }, async (init) => {
      ids.push(JSON.parse(init.body as string).id);
      if (!answer) throw new Error("The operation timed out");
      return new Response("{}", { status: 202 });
    });
    await t.clip();
    answer = true;
    await t.clip();
    await t.clip();
    expect(ids).toHaveLength(4);
    expect(new Set(ids.slice(0, 3)).size).toBe(1);
    expect(ids[3]).not.toBe(ids[0]);
  });

  it("tells the user to select the part to save when no article was found", async () => {
    let posts = 0;
    const t = run({ server: "http://127.0.0.1:8799", token: "omb_sess_x" }, async () => (posts++, new Response("{}", { status: 202 })), [], false);
    await t.clip();
    expect(t.titles.at(-1)).toBe("No article found here. Select the part to save, then click again");
    expect(t.badges.at(-1)).toBe("?");
    expect(posts).toBe(0);
  });

  it("asks for pairing before reading the page, and puts the desktop's reason in the icon's title", async () => {
    const unpaired = run({ server: "http://127.0.0.1:8799" }, async () => new Response("{}", { status: 202 }));
    await unpaired.clip();
    expect(unpaired.injected).toEqual([]);
    expect(unpaired.titles.at(-1)).toContain("options");
    const refused = run({ server: "http://127.0.0.1:8799", token: "omb_sess_x" }, async () => new Response(JSON.stringify({ error: "There is no knowledge base yet" }), { status: 404 }));
    await refused.clip();
    expect(refused.titles.at(-1)).toContain("There is no knowledge base yet");
  });

  // One article with one image; the image fetch hangs until `release()`, so a clip stays in flight.
  const gated = (clipStatus = 202) => {
    const listeners: Record<string, (...args: any[]) => unknown> = {};
    const badges: string[] = [];
    const titles: string[] = [];
    const timers: (() => void)[] = [];
    const filesInjected: unknown[] = [];
    let posts = 0;
    let release!: () => void;
    let gate!: Promise<void>;
    const hold = () => (gate = new Promise<void>((resolve) => (release = resolve)));
    hold();
    const article = { title: "t", markdown: "m", imageUrls: ["https://pic.example.com/a"], url: "https://real.example/p" };
    const chrome = {
      commands: { onCommand: { addListener: (fn: any) => (listeners.command = fn) } },
      action: { onClicked: { addListener: (fn: any) => (listeners.click = fn) }, setBadgeBackgroundColor() {}, setBadgeText: ({ text }: { text: string }) => badges.push(text), setTitle: ({ title }: { title: string }) => titles.push(title) },
      storage: { local: { get: async () => ({ server: "http://127.0.0.1:8799", token: "omb_sess_x" }) }, session: memory() },
      scripting: { executeScript: async (opts: any) => (opts.files && filesInjected.push(opts), opts.func ? [{ result: article }] : []) },
    };
    vm.runInNewContext(readFileSync(join(process.cwd(), "extensions/kb-clipper/dist/background.js"), "utf8"), {
      chrome, setTimeout: (fn: () => void) => timers.push(fn), crypto, btoa, URL, AbortSignal,
      fetch: async (url: string) => {
        if (url.startsWith("https://pic.example.com/")) {
          await gate;
          return new Response(new Uint8Array(4), { headers: { "content-type": "image/png" } });
        }
        posts++;
        return new Response("{}", { status: clipStatus });
      },
    });
    return {
      click: (id: number) => listeners.click({ id, url: "https://tab.example/" + id }),
      command: (name: string, id: number) => listeners.command(name, { id, url: "https://tab.example/" + id }),
      badges, titles, timers, filesInjected, hold, release: () => release(), posts: () => posts,
    };
  };

  it("shows Saving… at once and ignores a repeated click on a tab whose clip is still in flight", async () => {
    const t = gated();
    const first = t.click(1);
    expect(t.badges).toEqual(["…"]);
    expect(t.titles.at(-1)).toBe("Saving…");
    const repeats = [t.command("clip", 1), t.click(1)];
    t.release();
    await Promise.all([first, ...repeats]);
    expect(t.filesInjected).toHaveLength(1);
    expect(t.posts()).toBe(1);
    expect(t.badges.at(-1)).toBe("OK");
  });

  it("clips two different tabs at the same time", async () => {
    const t = gated();
    const both = [t.click(1), t.click(2)];
    t.release();
    await Promise.all(both);
    expect(t.posts()).toBe(2);
  });

  it("releases the tab's lock once a clip has failed", async () => {
    const t = gated(500);
    t.release();
    await t.click(1);
    expect(t.posts()).toBe(2);
    await t.click(1);
    expect(t.filesInjected).toHaveLength(2);
  });

  it("lets an old result's clear timer wipe only its own state, never a newer Saving…", async () => {
    const t = gated();
    t.release();
    await t.click(1);
    expect(t.badges.at(-1)).toBe("OK");
    const clearOld = t.timers[0];
    t.hold();
    const second = t.click(1);
    clearOld();
    expect(t.badges.at(-1)).toBe("…");
    t.release();
    await second;
  });

  it("clears the badge when the timer fires and nothing newer has been clipped", async () => {
    const t = gated();
    t.release();
    await t.click(1);
    t.timers[0]();
    expect(t.badges.at(-1)).toBe("");
  });

  it("records location.href with the article in the content script", () => {
    const code = readFileSync(join(process.cwd(), "extensions/kb-clipper/dist/content.js"), "utf8");
    (window as any).happyDOM.setURL("https://real.example/p?x=1");
    page(`<article><h1>如何选天幕</h1>${filler}</article>`);
    // oxlint-disable-next-line no-eval -- runs the built content script in the page's global scope, as Chrome injects it
    (0, eval)(code);
    expect((globalThis as any).__kbArticle.url).toBe("https://real.example/p?x=1");
  });
});
