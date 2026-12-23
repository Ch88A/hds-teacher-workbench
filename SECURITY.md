# 工作台安全加固说明（2026-12-18）

> 结论先说：这次把工作台的**核心结构化数据与凭据**从“明文 JSON”升级为 AES-256-GCM 加密金库，并修掉了几类可被利用的接口越界/跨站问题；也做了隔离攻击回归。没有任何系统能保证“绝不被攻破”，下方也写清仍然需要你注意的边界。

## 一、现在保护了什么

| 内容 | 位置 | 现在如何保护 |
| --- | --- | --- |
| 班级名单、学生个人信息（学籍、身份证号、住宿、小饭桌、监护人/父母联系方式、家庭情况、银行卡账号等）、考试成绩、错题库、备忘、分析记录、教师资料、提醒配置、七天网络/AI 凭据 | `teaching/my-workbench/data.json` | 每次落盘用 AES-256-GCM 加密，随机 IV，认证标签校验完整性 |
| 课程表与课程表提醒令牌 | `teaching/course-table/data.json` | 同一金库加密；课程表旧 `.bak` 也改为加密备份 |
| 自动迁移备份 | `teaching/my-workbench/backups/vault/*.enc.json` | 仍为同密钥密文，不留明文副本 |
| 页面/API 中的凭据 | `/my-workbench/api/data`、`reminder/save` | 不回显明文，只返回 `hasToken` / `hasPass` / `hasKey` 等“是否已保存”标志 |

加密密钥由 `node:crypto` 随机生成 256 位，仅以 **Windows DPAPI 当前用户**密文保存在 `teaching/my-workbench/.vault-key.json`。换一个 Windows 用户或把明文文件拷走，拿不到这个密钥；直接改密文字节会被 GCM 认证标签发现并拒绝读取（fail closed）。

**修复/加固的主要问题**

- 明文落盘的学生名单、分数、备忘、SendKey、邮箱授权码、七天网络密码、AI Key 改为密文存储。
- API 不再把上述凭据原样返回浏览器；提醒设置输入框不再显示已保存的 SendKey（之前的截图、响应、浏览器内存都可能看到）。
- 文件下载/打开/定位/分析取消等接口原来用 `startsWith` 前缀判断，`teaching_evil` 等同名前缀兄弟目录可能逃逸；现改为 `path.resolve + path.relative + realpath` 的严格目录边界判断。
- 上传接口的 `analysisId` / `kind` 可带 `../` 写入任意目录；现只允许安全目录名/类型，文件只落在 `uploads` 内。
- 请求围栏补强：强制 Host 是回环地址（缺失/外站拒绝）、校验 Origin 与 Host、`Sec-Fetch-Site` 只允许同源或 `none`；POST 必须是 `application/json`（415 拒绝简单跨站提交）；JSON/文件响应加 `nosniff`、`no-referrer`、同源资源策略与 `no-store`。
- 读取到被篡改的密文时立即报安全校验失败，不用旧缓存、不覆盖原数据。

## 二、备份 / 恢复必须知道的事

1. **主密钥文件不能丢**：`teaching/my-workbench/.vault-key.json`。它只能由当前 Windows 用户解密；丢失后无法恢复 `data.json`。请不要把主密钥发给任何人。
2. 备份请在同一 Windows 账号下，至少一起保存：`teaching/my-workbench/data.json`、`teaching/my-workbench/.vault-key.json`、`teaching/course-table/data.json`。最好把整个 `teaching` 目录在关闭 DSH 后打包。
3. 自动备份在 `teaching/my-workbench/backups/vault/` 与课程表备份目录，使用同一密钥；它们不是带独立口令的离线保险。跨电脑恢复通常无法解密；请保留原电脑/原 Windows 用户配置，或者以后另行做口令派生密钥的离线备份。
4. 旧版生成的**明文备份 zip**（工作区根目录下的历史备份、或你手动复制的旧 `data.json`）不会自动改写；它们仍可能含学生名单/成绩。含隐私的旧备份请加密保存或删除。
5. 不要手改 `data.json`：现在它是密文信封，手改会被认证标签拒绝；请用界面/`wb_*` 工具读取和写入。

## 三、主动攻击验证

隔离测试：`node test/security-hardening.mjs`（只在 `test/_ws_security` 的合成数据上运行，不碰真实学生数据，结束自动清理）。覆盖：

- 明文迁移为密文、真实字段仍可解密读取；
- 篡改密文/跨文件替换密文被拒绝且不泄露数据；
- `/api/data` 响应不含任何测试凭据；
- Host、Origin、Sec-Fetch-Site、Content-Type 四类恶意请求被拒；
- 同名前缀目录路径越界下载/reveal/open/删除被拒；上传 `../` 路径穿越被清洗；
- 合法下载和正常保存路径仍可用。

原有提醒回归：`node test/memo-reminder.mjs`，覆盖加密落盘、凭据脱敏、留空保留密钥、提醒内容/时机。

验证结果见同目录 `test/security-hardening.last.txt` 与 `test/memo-reminder.last.txt`（只含 PASS/FAIL 标签与合成测试数据路径）。

## 四、仍然要守住的边界（未完成事项，不能宣称零漏洞）

- **附件与分析产物仍未做应用层加密**：`uploads/`、`analysis/`、`retest/`、`deliverables/` 下的上传原卷、成绩表、Word/Excel/PDF/PPT 等仍以普通文件存放（约 650MB，含大量学生信息）。它们受 Windows 账户文件权限保护，但复制文件即可读取；需要时可再给你做“附件加密 + 按需解密”，或开启 BitLocker/受控共享。
- 同理，旧版明文备份 zip（见上）不在此次改写范围内。
- DSH 自己的会话历史、聊天截图、附件缓存和模型上下文也不在工作台金库加密范围内；不要在聊天里粘贴密钥截图/明文成绩表。
- DPAPI 保护的是“其他 Windows 用户/拷贝文件离线查看”，**不是**同账号恶意程序、管理员/系统级木马、键盘记录、内存转储、已解锁的桌面或共享登录会话。请保持 Windows 更新、开启锁屏、不要把电脑账号或 DSH 访问地址/会话交给不可信的人。
- 工作台外层仍依赖 DSH 的登录认证（实测无登录态访问本地 API 返回 401）。不要关闭 DSH 登录或把端口/远程访问暴露到公网；本次没有改 DSH 的系统权限、网络设置或防火墙。
- 本次没有第三方独立渗透测试或安全认证；如果要对外网/多人提供，请做专门评审。

## 五、这次有意没有做的事

- 未删除任何旧文件/旧备份——避免数据丢失，残余范围已列在上方。
- 未上传任何真实数据到云端或第三方测试服务，隔离测试用合成数据。
- 未改 DSH 的系统权限、账户密码、远程访问/网络设置。
