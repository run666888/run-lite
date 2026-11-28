// 会话事件总线：一个会话只有一串事件，谁来发起回合都一样。
//
// 以前桌面端只有在「自己发消息」时才能收到 SSE（POST /sessions/:id/messages 的响应就是
// 那条流），QQ 通道发起的回合 emit 是个空函数，所以 QQ 那边在跑的时候桌面一条事件都收
// 不到，刷新页面才看得到新消息。这里把 emit 统一改成 publish，桌面再用
// GET /sessions/:id/stream 长连接订阅，两端就看到了同一份过程。

const streams = new Map();

// 订阅某个会话的事件；返回退订函数（连接断了记得调，不然会一直往里写）。
export function subscribe(sessionId, listener) {
  const id = String(sessionId ?? "");
  if (!id || typeof listener !== "function") return () => {};
  let set = streams.get(id);
  if (!set) {
    set = new Set();
    streams.set(id, set);
  }
  set.add(listener);
  return () => {
    const current = streams.get(id);
    if (!current) return;
    current.delete(listener);
    if (!current.size) streams.delete(id);
  };
}

// 广播一条事件。单个订阅者抛错不影响其他人，也不该把回合弄挂。
export function publish(sessionId, event, data) {
  const set = streams.get(String(sessionId ?? ""));
  if (!set || !set.size) return;
  for (const listener of [...set]) {
    try {
      listener(event, data);
    } catch {
      // 连接坏了，退订由它自己的 close 处理。
    }
  }
}

// 有没有人在听：QQ 回合只在有人盯着时才值得多推几帧（目前只用于调试/统计）。
export function watchers(sessionId) {
  return streams.get(String(sessionId ?? ""))?.size ?? 0;
}

export function clearAll() {
  streams.clear();
}
