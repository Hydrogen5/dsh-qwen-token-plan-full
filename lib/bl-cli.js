/**
 * 额度数据源：百炼官方 CLI（`bl`），取代控制台 Cookie 网关。
 *
 * 为什么换掉（2026-12-08）：
 *   旧实现直连 `cs-data.qianwenai.com/data/api.json`，需要浏览器控制台 Cookie
 *   （BAILIAN_CONSOLE_COOKIE）。Cookie 约 24h 过期，过期后只能拉起 Chrome 打开
 *   百炼控制台登录页人工收割 —— 这是「Chrome 里莫名出现百炼页面」的全部来源。
 *   `bl` 自己管理凭据（`bl auth login` 一次，长期有效），不需要浏览器、不需要
 *   Cookie、不需要 CDP 桥。
 *
 * 职责边界（重要）：
 *   本模块**只**负责读额度。模型调用走 API Key（`sk-sp-`），Harness 权益 MCP
 *   走按量付费 Key（`sk-`），两者都不经过这里，因此本模块换成 bl 不影响它们。
 *
 * 数据映射：
 *   `bl usage token-plan`          → per1MonthPercentage / per1MonthResetTime
 *   `bl token-plan harness-quota`  → 每项权益的 totalQuota / availableQuota
 *
 * 与旧实现的差异（必须知道，否则会误判）：
 *   1. **没有 specCode**。bl 不暴露套餐档位，所以这里返回 specCode: ""，
 *      让 budget 走它原有的降级分支，而不是编一个 "standard" 出来。
 *   2. **没有「服务自带免费额度」（第一层）**。旧实现的 fetchServiceQuotas 走
 *      OpenAPI 的 ListBailianFreetier + DescribeFqInstance，bl 没有等价命令
 *      （`bl usage free` 是**模型**级额度，不是 harness 工具额度，口径不同，
 *      不能冒充）。因此本版不提供该层，面板只显示 Token Plan 附赠权益。
 *   3. **权益未下发时返回空数组**。账号没有 harness 权益（或尚未接入）时，
 *      bl 全部返回 status=issuing 且没有 totalQuota/availableQuota 字段。
 *      此时必须返回空列表而不是造一份假配额 —— 否则预算机制会拿内置配额表
 *      减去本地计数，编出与账号实际无关的"剩余额度"，到某个虚构阈值就误伤工具。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** 默认二进制名；可用配置 blBin 覆盖。 */
const DEFAULT_BIN = "bl";
/** 单次调用超时：bl 是网络 CLI，正常 1s 内返回。 */
const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * 取 stdout 里第一个完整 JSON 文档。
 *
 * bl 的 stdout 可能是「JSON 主体 + 换行 + warning JSON」（例如
 * `{"warning":{"message":"Update available: ..."}}`），也可能是纯 JSON。
 * 逐字符扫描并跟踪括号深度与字符串状态，深度归零即文档结束；这样既能
 * 容忍尾部垃圾，也不会被字符串里的括号骗到。
 *
 * @param {string} text
 * @returns {object}
 */
export function parseFirstJson(text) {
  const s = String(text ?? "");
  const start = s.indexOf("{");
  if (start < 0) throw new Error("bl 输出中没有 JSON");
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < s.length; i += 1) {
    const ch = s[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(s.slice(start, i + 1));
    }
  }
  throw new Error("bl 输出的 JSON 不完整");
}

/**
 * 执行一条 bl 子命令并解析 JSON。
 *
 * @param {string[]} args
 * @param {{bin?: string, timeoutMs?: number}} [options]
 * @returns {Promise<object>}
 */
export async function runBl(args, options = {}) {
  const bin = options.bin || DEFAULT_BIN;
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  try {
    const { stdout } = await execFileAsync(bin, [...args, "--output", "json"], {
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    try {
      return parseFirstJson(stdout);
    } catch (parseError) {
      // 退出码 0 但输出不是 JSON：多半版本不匹配或命令拼错，暴露首段输出。
      const head = String(stdout ?? "").trim().slice(0, 160);
      throw new Error(`bl 输出无法解析为 JSON（${parseError.message}）：${head || "(空)"}`);
    }
  } catch (error) {
    // 上面包装过的解析错误直接上抛，别被下面的分类逻辑覆盖。
    if (error?.message?.startsWith("bl 输出无法解析")) throw error;
    // execFile 失败分三种：命令不存在（ENOENT）、超时（killed/timedOut）、非零退出。
    if (error?.code === "ENOENT") {
      throw new Error(`bl CLI 未找到（${bin}）。请安装 bailian-cli，或用 blBin 配置指定路径。`);
    }
    if (error?.killed || error?.signal || error?.timedOut) {
      throw new Error(`bl 命令超时（${Math.round(timeout / 1000)}s）：${args.join(" ")}`);
    }
    const stderr = String(error?.stderr ?? "").trim();
    let reason = stderr;
    // bl 的错误也是 JSON：{"error":{"code":N,"message":"..."}}
    try {
      const parsed = parseFirstJson(stderr);
      if (parsed?.error?.message) reason = parsed.error.message;
    } catch { /* stderr 不是 JSON，用原文 */ }
    throw new Error(reason || `bl 命令失败（exit ${error?.code ?? "?"}）：${args.join(" ")}`);
  }
}

/**
 * 拉取套餐用量与重置时间。
 *
 * 返回结构与旧 gateway.fetchTierInfo 兼容，便于 index.js 少改：
 *   { specCode, quota, usage: { per1MonthPercentage, per1MonthResetTime },
 *     subscription: { remainingDays?, endTime? }, fetchedAt }
 *
 * specCode 恒为 ""：bl 不暴露档位。budget 拿到空 specCode 会退回内置配额表，
 * 这是原有降级路径，不是新引入的问题。
 *
 * @param {{bin?: string}} [options]
 */
export async function fetchTierInfo(options = {}) {
  const usage = await runBl(["usage", "token-plan"], options);
  const percentage = Number(usage?.per1MonthPercentage);
  if (!Number.isFinite(percentage)) {
    throw new Error("bl usage token-plan 未返回 per1MonthPercentage（套餐可能未生效）");
  }
  const resetTime = Number(usage?.per1MonthResetTime) || 0;
  return {
    specCode: "",
    quota: {},
    usage: {
      per1MonthPercentage: percentage,
      per1MonthResetTime: resetTime,
    },
    subscription: resetTime > 0 ? { endTime: resetTime } : {},
    fetchedAt: Date.now(),
  };
}

/** bl 的 planCode → 本插件的权益键；只映射有配额语义的项。 */
const BL_PLAN_TO_KEY = Object.freeze({
  tokenplan_harnesstool_search_pro: "search_pro",
  tokenplan_harnesstool_vertical_search: "vertical_search",
  tokenplan_harnesstool_webfetch: "webfetch",
  tokenplan_mcp_codeinterpreter: "code_interpreter",
  tokenplan_harnesstool_tts: "tts",
  tokenplan_harnesstool_asr: "asr",
  tokenplan_harnesstool_image_generation: "image_generation",
});

/**
 * 拉取 7 项 Harness 权益的剩余/周期配额。
 *
 * 返回 [{ key, unit, available, total }]。未下发配额的项目被跳过
 * （见文件头第 3 条：绝不用内置表补假数字）。
 *
 * @param {{bin?: string}} [options]
 */
export async function fetchEquityInfo(options = {}) {
  const payload = await runBl(["token-plan", "harness-quota"], options);
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const out = [];
  for (const item of items) {
    const key = BL_PLAN_TO_KEY[String(item?.planCode ?? "")];
    if (!key) continue;
    const available = Number(item?.availableQuota);
    const total = Number(item?.totalQuota);
    // 未下发（status=issuing）时这两个字段不存在 → NaN → 跳过。
    if (!Number.isFinite(available) || !Number.isFinite(total) || total <= 0) continue;
    out.push({
      key,
      unit: String(item?.quotaUnit ?? ""),
      available: Math.max(0, Math.round(available)),
      total: Math.round(total),
    });
  }
  return out;
}