# DSH 安装助手（dsh-install-helper）

给 DSH（DeepSeek Harness）装插件用的小助手。挂一个工具：**`dsh_install_helper`**。

> 非官方社区插件，与 DeepSeek 官方无隶属关系。MIT。

## 为什么有它

DSH 0.3.0-rc.4 上 `plugin_manager` 的 `install_bundle` 常常在 enable 这一步报：

```
HMR transactions cannot be nested
```

这时**包其实已经装好了**（`dependencies` 里有了），只是没被登记进 `dsh.profile.bundles`，所以没启起来。
把包名补进 `package.json` 的 `dsh.profile.bundles` 数组，文件监听就会重载、插件就活了。

这个插件把这一步自动化，并顺手带上了备份、体检、回滚和「自愈」。

## 安装

DSH 的「插件」页 → 添加插件 → 选这个目录（或者让 Agent 用 `plugin_manager` 的 `install_bundle`，传这个目录的绝对路径）。

**第一次可能要手动当一下医生**：如果装完一直没出现、日志说 `HMR transactions cannot be nested`——看 `<profile>/package.json`，`dependencies` 里已经有它了、但 `dsh.profile.bundles` 没有的话，把 `"@local/dsh-install-helper"` 加进那个数组，存盘，等几秒。之后就不用再管了：它会自己治。

## 工具 `dsh_install_helper`

| action | 参数 | 做什么 |
|---|---|---|
| `status` | — | 体检：列出 `dsh.profile.bundles`、「装了却没登记」的漂移、suppressed 名单、最近备份、实时 `listBundles` |
| `install` | `spec`（包名，可带 `@版本`；或本地目录路径） | 备份 profile → `pluginManager.installBundle(spec)` → 若撞 HMR 嵌套错（或 `already-installed` 但没登记），自动把包补登进 `dsh.profile.bundles` → 等 ~6 秒重载 → 回报 |
| `repair` | — | 把「依赖里有、bundles 里没有」的真实 bundle 包补登进 bundles |
| `rollback` | `name` | 从 `dsh.profile.bundles` 摘掉该包（依赖还在），并记入 suppressed 名单 |

## 自愈（自动）

插件一启动就每 4 秒看一眼 profile：只要发现「依赖里有、`dsh.profile.bundles` 里没有」、而且它真的是 bundle（`node_modules/<包>/package.json` 里有 `dsh.bundle.patch`）→ 等一个 tick 确认不是安装还在走 → 自动补登进 bundles → 文件监听重载。

所以用户点「安装」失败（包里已经装上了）之后，最多十来秒，插件会自己冒出来——不用叫人。

`rollback` 摘掉的包记在 `<profile>/.install-helper-suppressed.json` 里，自愈不会再把它加回去；再 `install` / `repair` 时名单会清掉。

自愈记录：`<profile>/.install-helper-log.jsonl`。

## 备份

每次 install / repair / rollback 前，都会把 `package.json`、`cordis.patch.yml`、`pnpm-lock.yaml` 备份到：

```
<profileDir>/.install-helper-backups/<时间戳>/
```

`profileDir` 取环境变量 `DSH_PROFILE_DIR`；没有的话用 `~/.dsh/profiles/desktop`。也可以用行配置 `profileDir` 覆盖。

## 限制

- 只绕过上面那个已知的 HMR 嵌套错；别的错误原样回报。
- `rollback` 只摘 bundles，不删依赖（彻底卸载用 `plugin_manager remove_bundle`）。
- 装完是否真的能用，还要看工具/页面有没有出现。
- 在 Windows + DSH 0.3.0-rc.4 上实测过。

## 安全

- 纯本地：不联网、不读密钥、不收集数据。
- 只改写你的 DSH profile 里的 `package.json` 等文件；改前有备份。
- 详情与报告方式见 [SECURITY.md](SECURITY.md)。

---

## English (short)

`dsh-install-helper` is an unofficial community plugin for DeepSeek Harness (tested on 0.3.0-rc.4, Windows).

On that version `plugin_manager.install_bundle` often fails at the enable step with `HMR transactions cannot be nested` — the package is installed (in `dependencies`) but never registered in `dsh.profile.bundles`. This plugin's tool, `dsh_install_helper`, works around it:

- `status` — list bundles, drift, suppressed, backups, live bundles
- `install` (`spec`) — back up the profile, call `pluginManager.installBundle`, and on the HMR-nested error register the package in `dsh.profile.bundles` and wait for the watcher to reload
- `repair` — register installed-but-unregistered bundle packages
- `rollback` (`name`) — remove a name from `dsh.profile.bundles` (adds it to the suppressed list)

It also self-heals: every 4 seconds it looks for dependencies that are real bundles (`dsh.bundle.patch` in their `package.json`) but missing from `dsh.profile.bundles`, and registers them automatically.

Requires DSH `^0.3.0-rc.4`. MIT.
