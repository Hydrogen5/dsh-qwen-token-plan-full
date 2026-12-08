/**
 * 配额与权益常量表（纯静态数据，零 IO、零网络）。
 *
 * 原 gateway.js 同时承担「常量表」和「控制台 Cookie 网关取数」两件事。
 * 2026-12-08 取数改走 bl CLI（见 bl-cli.js）后，本文件只保留常量。
 *
 * 保留这些常量（而非一并删除）的原因：
 *   - BUILTIN_TIER_QUOTA / ENTITLEMENT_QUOTAS / TOOL_TO_EQUITY 是 budget.js
 *     的降级依据，离线时也要能算出兜底配额；
 *   - SERVICE_QUOTA_TYPES 是「服务自带免费额度」的映射表，属纯声明，
 *     供面板与测试使用（该层数据暂由 bl 之外的方式提供）。
 */

/** 等级配额表内置快照（2026-11-03 抓自 quota-config，单位 Credits）。网关不可达时的兜底。 */
export const BUILTIN_TIER_QUOTA = Object.freeze({
  lite: Object.freeze({ five_hour: 700, monthly: 11500 }),
  essential: Object.freeze({ five_hour: 1800, monthly: 25500 }),
  standard: Object.freeze({ five_hour: 3000, monthly: 45000 }),
  pro: Object.freeze({ five_hour: 12000, monthly: 180000 }),
});

/**
 * 每项 Harness 权益一个计费周期的官方配额（2026-11-03 定价页「Harness 权益」表）。
 * 剩余额度 = 配额 − 本地记录的返回/调用次数（额度耗尽即停用该权益工具）。
 */
export const ENTITLEMENT_QUOTAS = Object.freeze({
  search_pro: Object.freeze({ unit: "次", standard: 100, pro: 500 }),
  vertical_search: Object.freeze({ unit: "次", standard: 100, pro: 500 }),
  webfetch: Object.freeze({ unit: "次", standard: 1000, pro: 5000 }),
  code_interpreter: Object.freeze({ unit: "次", standard: 100, pro: 500 }),
  tts: Object.freeze({ unit: "字符", standard: 10000, pro: 10000 }),
  asr: Object.freeze({ unit: "秒", standard: 18000, pro: 18000 }),
  image_generation: Object.freeze({ unit: "张", standard: 20, pro: 50 }),
});

/** 服务端工具类型（含 SSE 的 *_call 形式）/ 媒体工具 → 权益键。 */
export const TOOL_TO_EQUITY = Object.freeze({
  web_search: "search_pro",
  web_search_call: "search_pro",
  web_search_image: "vertical_search",
  web_search_image_call: "vertical_search",
  image_search: "vertical_search",
  image_search_call: "vertical_search",
  web_extractor: "webfetch",
  web_extractor_call: "webfetch",
  code_interpreter: "code_interpreter",
  code_interpreter_call: "code_interpreter",
  image_generation: "image_generation",
  // 权益键本身也作为合法输入：MCP 通道（lib/mcp-equity.js 的 guard）按权益键记账，
  // 七项一视同仁。tts/asr 尤其关键——它们没有对应的服务端内置工具类型，只能走这条路；
  // 缺了映射会让 record 查不到 key 而静默丢弃，面板永远显示 0。
  search_pro: "search_pro",
  vertical_search: "vertical_search",
  webfetch: "webfetch",
  tts: "tts",
  asr: "asr",
});

export const EQUITY_TYPES = Object.freeze({
  tokenplan_harnesstool_search_pro: { key: "search_pro", unit: "次" },
  tokenplan_harnesstool_vertical_search: { key: "vertical_search", unit: "次" },
  tokenplan_harnesstool_webfetch: { key: "webfetch", unit: "次" },
  tokenplan_mcp_codeinterpreter: { key: "code_interpreter", unit: "次" },
  tokenplan_harnesstool_tts: { key: "tts", unit: "字符" },
  tokenplan_harnesstool_asr: { key: "asr", unit: "秒" },
  tokenplan_harnesstool_image_generation: { key: "image_generation", unit: "张" },
});

export const SERVICE_QUOTA_TYPES = Object.freeze({
  tool_search_pro_count: { key: "search_pro", unit: "次" },
  tool_vertical_search_count: { key: "vertical_search", unit: "次" },
  tool_web_fetch_count: { key: "webfetch", unit: "次" },
  mcp_call_count_mode: { key: "code_interpreter", unit: "次" },
  mcp_input_chars_mode: { key: "tts", unit: "字符" },
  mcp_asr_mode: { key: "asr", unit: "秒" },
  mcp_image_mode: { key: "image_generation", unit: "张" },
  // 视频在 Token Plan 侧无独立权益实例（第二层没有它），但服务自带额度里有 10 秒试用。
  // 面板视频行此前只能显示「✓ 包含」，接上这一层后能显示真实试用余量。
  mcp_video_mode: { key: "video_generation", unit: "秒" },
});

/** 服务自带免费额度所属商品码（「阿里云百炼自研工具」，2026-11-23 从控制台前端 bundle 挖出）。 */
export const SERVICE_QUOTA_COMMODITY = "sfm_plugin_public_cn";
