// 一轮里模型可以同时交出好几个工具。只读的查看、搜索、读取可以一起发；
// 会改文件、会等用户、会改会话状态的，仍然一个接一个。

export const PARALLEL_READS = new Set([
  "list_dir",
  "read_file",
  "search_text",
  "glob",
  "grep",
  "web_fetch",
  "web_search",
  "search_context",
  "acp_status",
  "get_goal",
]);

export function toolWaves(calls, parallel) {
  const waves = [];
  let batch = [];
  const flush = () => {
    if (batch.length === 0) return;
    waves.push(batch);
    batch = [];
  };
  for (const call of calls) {
    if (parallel(call)) batch.push(call);
    else {
      flush();
      waves.push([call]);
    }
  }
  flush();
  return waves;
}
