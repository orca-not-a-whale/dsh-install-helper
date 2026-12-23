// @local/dsh-install-helper —— DSH 插件安装助手（2026-12-23）
//
// 一个 Host-only 小插件，挂工具 dsh_install_helper：
//   action=status   体检：dsh.profile.bundles、依赖里装了却没登记的「漂移」、最近备份
//   action=install  装插件：先备份 → ctx.pluginManager.installBundle(spec) →
//                   若 enable 步报 "HMR transactions cannot be nested"（DSH 0.3.0-rc.4 的
//                   HMR runExclusive 嵌套 bug），自动把包名补登进 package.json 的
//                   dsh.profile.bundles（文件监听会重载）→ 等 6 秒 → 回报
//   action=repair   把「依赖里有、bundles 里没有」的包补登进 bundles
//   action=rollback 从 dsh.profile.bundles 摘掉某个包（依赖还在）
//
// 工具只许在用户明确要装/修/回滚 DSH 插件时用。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const inject = ["tools", "pluginManager"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULT_PROFILE = path.join(os.homedir(), ".dsh", "profiles", "desktop");
const HMR_MARK = "HMR transactions cannot be nested";

function stampNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function apply(ctx, config) {
  const profileDir = (config && config.profileDir) || process.env.DSH_PROFILE_DIR || DEFAULT_PROFILE;
  const pkgPath = path.join(profileDir, "package.json");
  const backupRoot = path.join(profileDir, ".install-helper-backups");

  const readPkg = () => JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const writePkg = (j) => fs.writeFileSync(pkgPath, JSON.stringify(j, null, 2) + "\n", "utf8");
  const bundlesOf = (j) => {
    if (!j.dsh) j.dsh = {};
    if (!j.dsh.profile) j.dsh.profile = {};
    if (!Array.isArray(j.dsh.profile.bundles)) j.dsh.profile.bundles = [];
    return j.dsh.profile.bundles;
  };

  function backup(reason) {
    const dir = path.join(backupRoot, stampNow());
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ["package.json", "cordis.patch.yml", "pnpm-lock.yaml"]) {
      const src = path.join(profileDir, f);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f));
    }
    try { fs.writeFileSync(path.join(dir, "reason.txt"), String(reason || ""), "utf8"); } catch {}
    return dir;
  }

  function listBackups() {
    try {
      return fs.readdirSync(backupRoot)
        .filter((n) => { try { return fs.statSync(path.join(backupRoot, n)).isDirectory(); } catch { return false; } })
        .sort().slice(-8);
    } catch { return []; }
  }

  // 自愈时不再补登已经被 rollback 摘掉的包（名单存 <profile>/.install-helper-suppressed.json）
  const suppressPath = path.join(profileDir, ".install-helper-suppressed.json");
  const readSuppressed = () => { try { const a = JSON.parse(fs.readFileSync(suppressPath, "utf8")); return Array.isArray(a) ? a : []; } catch { return []; } };
  const writeSuppressed = (a) => { try { fs.writeFileSync(suppressPath, JSON.stringify(a), "utf8"); } catch {} };
  function suppress(name) { const a = readSuppressed(); if (!a.includes(name)) { a.push(name); writeSuppressed(a); } }
  function unsuppress(name) { const a = readSuppressed().filter((x) => x !== name); writeSuppressed(a); }

  function driftOf(j) {
    const bundles = bundlesOf(j);
    return Object.keys(j.dependencies || {}).filter((d) => !bundles.includes(d) && !d.startsWith("@deepseek-ai/"));
  }

  // npm spec 或本地目录 → 包名
  function pkgNameFromSpec(spec) {
    const s = String(spec || "").trim();
    if (!s) return "";
    let local = "";
    if (s.startsWith("file:")) local = s.replace(/^file:\/*/, "");
    else if (/^[A-Za-z]:[\\/]/.test(s) || s.startsWith("/") || s.startsWith(".") || s.includes("\\")) local = s;
    if (local) {
      try {
        const pj = JSON.parse(fs.readFileSync(path.join(path.resolve(local), "package.json"), "utf8"));
        return pj.name || "";
      } catch { return ""; }
    }
    if (s.startsWith("@")) {
      const parts = s.split("@");
      return parts.length >= 3 ? "@" + parts[1] : s;
    }
    return s.split("@")[0];
  }

  function summarize(r) {
    if (!r) return null;
    return {
      application: r.application, stage: r.stage, changed: r.changed, target: r.target,
      error: r.error || null, warnings: r.warnings || undefined,
      version: r.version || undefined,
    };
  }

  async function doStatus() {
    const j = readPkg();
    const bundles = bundlesOf(j).slice();
    const drift = driftOf(j);
    let live = null;
    try {
      const bs = await ctx.pluginManager.listBundles();
      live = (bs || []).filter((b) => b.enabled !== false).map((b) => b.name || b.id || b.bundle).slice(0, 60);
    } catch (e) { live = "listBundles 失败：" + (e && e.message ? e.message : String(e)); }
    return { ok: true, profileDir, bundleCount: bundles.length, bundles, drift, suppressed: readSuppressed(), backups: listBackups(), live };
  }

  async function doInstall(spec) {
    const s = String(spec || "").trim();
    if (!s) return { ok: false, error: "install 需要 spec：包名（可带 @版本）或本地目录" };
    const backupDir = backup("install " + s);
    let r = null;
    try { r = await ctx.pluginManager.installBundle(s); }
    catch (e) { r = { application: "threw", error: { diagnostic: String(e && e.message ? e.message : e) } }; }
    const summary = summarize(r);
    if (r && r.application === "applied") {
      return { ok: true, path: "plugin_manager", summary, backupDir };
    }
    const diag = String((r && r.error && (r.error.diagnostic || r.error.message)) || "");
    const code = String((r && r.error && r.error.code) || "");
    const known = diag.includes(HMR_MARK) || code === "already-installed";
    if (!known) {
      return { ok: false, path: "plugin_manager", summary, backupDir, hint: "没命中已知的 HMR 嵌套坑；看 summary 的 error" };
    }
    // —— 绕过：HMR nested（enable 步）或 already-installed（依赖还在但没登记）
    const name = pkgNameFromSpec(s);
    if (!name) return { ok: false, reason: "解析不出包名（spec=" + s + "）", summary, backupDir };
    const j = readPkg();
    if (!j.dependencies || !j.dependencies[name]) {
      return { ok: false, reason: "命中 " + (code || "HMR 嵌套") + "，但依赖里没有 " + name + "（装包没成功）", summary, backupDir };
    }
    const bundles = bundlesOf(j);
    if (bundles.includes(name)) {
      return { ok: true, path: "already-enabled", packageName: name, summary, backupDir,
        note: "已在 dsh.profile.bundles 里。若工具/页面没出现，是还没重载：换个 manifest 内容或重启 DSH。" };
    }
    let added = false;
    if (!bundles.includes(name)) { bundles.push(name); added = true; writePkg(j); }
    unsuppress(name);
    await sleep(6000);
    let seen = null;
    try { seen = (await ctx.pluginManager.listBundles()).some((b) => JSON.stringify(b).includes(name)); } catch {}
    return {
      ok: true, path: "hmr-workaround", packageName: name, addedToBundles: added,
      waitedMs: 6000, seenInListBundles: seen, backupDir, summary,
      note: "撞了 DSH 的 HMR 嵌套错（enable 步）→ 已把 " + name + " 补登进 dsh.profile.bundles；等文件监听重载（~6s）。现在看工具或页面是否出现；没出现就 status 体检 / rollback。",
    };
  }

  async function doRepair() {
    const j = readPkg();
    const bundles = bundlesOf(j);
    const drift = driftOf(j);
    if (!drift.length) return { ok: true, message: "没有漂移：依赖里的包都在 bundles 里" };
    const added = [];
    for (const d of drift) if (!bundles.includes(d)) { bundles.push(d); added.push(d); unsuppress(d); }
    const backupDir = backup("repair: " + added.join(", "));
    writePkg(j);
    await sleep(6000);
    return { ok: true, added, waitedMs: 6000, backupDir };
  }

  async function doRollback(name) {
    const n = String(name || "").trim();
    if (!n) return { ok: false, error: "rollback 需要 name：要从 dsh.profile.bundles 摘掉的包名" };
    const j = readPkg();
    const bundles = bundlesOf(j);
    const i = bundles.indexOf(n);
    if (i < 0) return { ok: false, message: n + " 不在 dsh.profile.bundles 里" };
    const backupDir = backup("rollback " + n);
    bundles.splice(i, 1);
    suppress(n);
    writePkg(j);
    await sleep(4000);
    return { ok: true, removed: n, backupDir, note: "已从 dsh.profile.bundles 摘掉并等文件监听重载；依赖还在（彻底卸用 plugin_manager remove_bundle）。" };
  }

  // —— 自愈（12-23）：插件装失败后的状态 = 「依赖里有、dsh.profile.bundles 里没有」。
  //    每 4 秒看一眼 profile；发现漂移且它真的是 bundle（package.json 有 dsh.bundle.patch）
  //    → 再等一个 tick（别抢正在进行的安装）→ 补登 bundles → 文件监听自动重载。
  //    rollback 摘掉的包在 suppressed 名单里，自愈不碰。
  let __healPendingSince = 0;
  const __healLog = path.join(profileDir, ".install-helper-log.jsonl");
  function __isRealBundle(name) {
    try {
      const pj = JSON.parse(fs.readFileSync(path.join(profileDir, "node_modules", name, "package.json"), "utf8"));
      return !!(pj && pj.dsh && pj.dsh.bundle && pj.dsh.bundle.patch);
    } catch { return false; }
  }
  function __healTick() {
    try {
      const j = readPkg();
      const bundles = bundlesOf(j);
      const sup = readSuppressed();
      const drift = Object.keys(j.dependencies || {}).filter((d) => !bundles.includes(d) && !d.startsWith("@deepseek-ai/") && !sup.includes(d) && __isRealBundle(d));
      if (!drift.length) { __healPendingSince = 0; return; }
      if (!__healPendingSince) { __healPendingSince = Date.now(); return; }
      if (Date.now() - __healPendingSince < 4000) return;
      for (const d of drift) bundles.push(d);
      writePkg(j);
      __healPendingSince = 0;
      try { fs.appendFileSync(__healLog, JSON.stringify({ at: Date.now(), kind: "auto-heal", added: drift }) + "\n"); } catch {}
    } catch {}
  }
  ctx.effect(() => {
    const tm = setInterval(__healTick, 4000);
    const boot = setTimeout(__healTick, 2500);
    return () => { clearInterval(tm); clearTimeout(boot); };
  });

  const tool = {
    name: "dsh_install_helper",
    description:
      "DSH 插件安装助手。装插件：action=install + spec（包名或本地目录）→ 备份 profile、调 plugin_manager 安装；若 enable 报「HMR transactions cannot be nested」，自动把包补登进 dsh.profile.bundles 并等重载。action=status 体检（bundles / 已装未登记的漂移 / 备份）；action=repair 修漂移；action=rollback + name 从 bundles 摘掉。仅在用户明确要装/修/回滚 DSH 插件时用。",
    parameters: {
      action: { type: "string", enum: ["status", "install", "repair", "rollback"], required: true, description: "要做的动作" },
      spec: { type: "string", description: "install 用：包名（可带 @版本）或本地目录路径" },
      name: { type: "string", description: "rollback 用：要从 dsh.profile.bundles 摘掉的包名" },
    },
    output: {
      schema: { type: "object", additionalProperties: true },
      render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }],
    },
    timeoutMs: 120000,
    execute: async (args) => {
      const a = args || {};
      let res;
      switch (a.action) {
        case "status": res = await doStatus(); break;
        case "install": res = await doInstall(a.spec); break;
        case "repair": res = await doRepair(); break;
        case "rollback": res = await doRollback(a.name); break;
        default: res = { ok: false, error: "未知 action：" + String(a.action) + "（可用 status / install / repair / rollback）" };
      }
      // 输出必须是 lossless JSON：去掉 undefined 字段（如 listBundles 里没有的 name）
      return JSON.parse(JSON.stringify(res));
    },
  };

  ctx.effect(() => ctx.tools.register(tool));
}
