# 安全说明（SECURITY）

- 本插件**纯本地**：不联网、不读环境变量里的密钥、不使用任何 API key / token、不收集数据。
- 它只读写你的 DSH profile 目录里的文件：`package.json`（`dsh.profile.bundles`）、备份目录 `.install-helper-backups/`、`.install-helper-suppressed.json`、`.install-helper-log.jsonl`；安装包走 DSH 自带的 `pluginManager` 服务。
- 它会把「依赖里有、bundles 里没有」的真实 bundle 包自动补登进 `dsh.profile.bundles`（自愈）。`rollback` 摘掉的包会进 suppressed 名单，自愈不再碰它。
- 建议：profile 和这份仓库里都别放密钥。
- **请不要**在 issue / PR 里贴密钥、token、账号密码或带登录信息的截图。万一贴了：立刻删掉，并去对应平台吊销 / 轮换。
- 普通问题直接开 issue；涉及安全漏洞请不要公开细节，先私信作者（GitHub: @orca-not-a-whale）。
