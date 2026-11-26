const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 RUN-LITE/1.0";

function decodeEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&ensp;/gi, " ")
    .replace(/&emsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function htmlToText(html) {
  const cleaned = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(cleaned)
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function request(url, ms = 18_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent": UA,
        accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.6",
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseBing(html, count) {
  const blocks = String(html).split(/<li class="b_algo"/i).slice(1);
  const results = [];
  for (const block of blocks) {
    if (results.length >= count) break;
    const title = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!title) continue;
    const url = decodeEntities(title[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    const heading = htmlToText(title[2]).slice(0, 160);
    const snippet = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    results.push({
      title: heading || url,
      url,
      snippet: snippet ? htmlToText(snippet[1]).slice(0, 300) : "",
    });
  }
  return results;
}

function parseDuckDuckGo(html, count) {
  const results = [];
  const blocks = String(html).split(/<div class="result results_links/i).slice(1);
  for (const block of blocks) {
    if (results.length >= count) break;
    const link = block.match(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    let url = decodeEntities(link[1]);
    const wrapped = url.match(/[?&]uddg=([^&]+)/i);
    if (wrapped) url = decodeURIComponent(wrapped[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    const snippet = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i);
    results.push({
      title: htmlToText(link[2]).slice(0, 160) || url,
      url,
      snippet: snippet ? htmlToText(snippet[1]).slice(0, 300) : "",
    });
  }
  return results;
}

export const webTools = [
  {
    id: "web_fetch",
    name: "读取网页",
    description: "抓取一个 http(s) 网址，把正文转成文本带回对话。适合读文档、看接口返回。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "完整网址，以 http:// 或 https:// 开头。" },
      },
      required: ["url"],
    },
    planLabel: "读取网页",
    preview(args) {
      const url = String(args.url ?? "").trim();
      if (!/^https?:\/\//i.test(url)) throw new Error("网址需要以 http 或 https 开头。");
      return url.slice(0, 100);
    },
    async run(args) {
      const url = String(args.url ?? "").trim();
      if (!/^https?:\/\//i.test(url)) throw new Error("网址需要以 http 或 https 开头。");
      let response;
      try {
        response = await request(url);
      } catch (error) {
        const reason = error?.name === "AbortError" ? "超时" : "网络不通";
        throw new Error(`${reason}，没有打开这个网页：${url}`);
      }
      if (!response.ok) throw new Error(`网页返回 ${response.status}，没有内容可读。`);
      const type = response.headers.get("content-type") || "";
      const body = await response.text();
      const text = /html/i.test(type) ? htmlToText(body) : body.trim();
      const clipped = text.length > 30_000 ? `${text.slice(0, 30_000)}\n…（后面省略）` : text;
      const spoken = text.length > 2500 ? `${text.slice(0, 2500)}\n…` : text;
      const host = new URL(url).host;
      return {
        summary: `${host} · ${text.length} 字`,
        context: `工具「读取网页」的结果：${url}\n${clipped}`,
        speech: `${url}\n\n${spoken || "这个网页没有正文。"}`,
        detail: clipped.slice(0, 4000),
      };
    },
  },
  {
    id: "web_search",
    name: "网页搜索",
    description: "用 Bing 搜索网页（DuckDuckGo 备用），返回标题、网址和摘要。想知道最新消息、找文档或确认事实时用。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "搜索词，具体一点更好。" },
        count: { type: "number", description: "要几条结果，1 到 10，默认 6。" },
      },
      required: ["query"],
    },
    planLabel: "网页搜索",
    preview(args) {
      const query = String(args.query ?? "").trim();
      if (query.length < 2) throw new Error("搜索词至少 2 个字符。");
      return query.slice(0, 80);
    },
    async run(args) {
      const query = String(args.query ?? "").trim().slice(0, 200);
      if (query.length < 2) throw new Error("搜索词至少 2 个字符。");
      const count = Math.min(Math.max(Number(args.count) || 6, 1), 10);
      const attempts = [
        ["Bing", `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-Hans&count=${count}`, parseBing],
        ["DuckDuckGo", `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, parseDuckDuckGo],
      ];
      for (const [engine, url, parse] of attempts) {
        try {
          const response = await request(url, 15_000);
          if (!response.ok) continue;
          const results = parse(await response.text(), count);
          if (results.length === 0) continue;
          const lines = results.map(
            (item, index) => `${index + 1}. ${item.title}\n   ${item.url}${item.snippet ? `\n   ${item.snippet}` : ""}`,
          );
          return {
            summary: `${results.length} 条 · ${query.slice(0, 24)}`,
            context: `工具「网页搜索」的结果（${engine}）：${query}\n\n${lines.join("\n\n")}`,
            speech: `关于「${query}」，找到这几条：\n\n${lines.join("\n\n")}`,
            detail: lines.join("\n\n").slice(0, 4000),
          };
        } catch {
          // 换下一个引擎
        }
      }
      throw new Error("搜索没有成功：网络不可达，或搜索引擎没有返回结果。");
    },
  },
];
