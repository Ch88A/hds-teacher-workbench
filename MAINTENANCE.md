# 我的教学工作台 · 维护与备份

> 最近一次维护：2026-12-24（v2.4.6：修复自动更新卸载旧版后插件消失；改为下载完成后等用户确认，再自动重启安装）

## 一、备份（出问题可以回滚）

### 1. 本次优化前的完整备份（手动，最稳）
- 文件：`D:\DeepSeek_workspace\_备份_工作台优化前_20261217-2038.zip`（598.4 MB，2386 个条目）
- 内容：`my-workbench/` 全部代码 + `teaching/my-workbench/` 全部数据（含 analysis、uploads、retest、data.json、cheers.json 等）
- SHA256：`82D834C73462AC2663B0409DFDE9C86685BA45D6F1FCB4F8283AEB75BC7DB708`
- 记录：`backups/workbench-manual-backup.json`
- **恢复方法**：完全退出 DSH → 在 `D:\DeepSeek_workspace` 执行
  `tar -xf _备份_工作台优化前_20261217-2038.zip -C D:\DeepSeek_workspace`
  （会覆盖同名文件；建议先把当前 `my-workbench` 改名留底）→ 重新打开 DSH。
- 已验证：压缩包关键文件（client.js / index.js / data.json / cheers.json / qitian.mjs）解压后 SHA256 与备份前一致。

### 2. 每月自检自动备份（轻量）
- 位置：`backups/workbench-selfcheck/workbench-<时间>.zip`（约 20 MB；代码 + data.json、cheers.json、retest、deliverables、topics、variants、crops-lib、skills、course-table 等关键数据）
- 不含：`analysis/`、`uploads/` 等大目录（完整回滚用上面的手动完整备份）
- 保留最近 6 份，自动清理更早的；清单：`backups/workbench-selfcheck/manifest.json`

## 二、每月自检与更新

- 脚本：`my-workbench/selfcheck.mjs`（在 `D:\DeepSeek_workspace` 执行 `node my-workbench/selfcheck.mjs`）
- 流程：先自动备份 → 语法检查（client.js / index.js / qitian.mjs / selfcheck.mjs）→ JSON 数据检查 → 路由重复/关键接口检查 → ESLint no-undef / 重复键检查 → 临时文件提醒 → 写报告
- 报告：`teaching/my-workbench/maintenance/latest.md` 和 `selfcheck-<时间>.json`
- 可选参数：`--no-backup`（只体检、不备份）
- 已创建每月定时任务：**「工作台每月自检与更新」**，每月 1 日 09:00（Asia/Shanghai），首次 2027-01-01 09:00，独立新会话执行；任务 id：`schedule-26bfd44d-5118-4654-8c74-1690e027e804`
- 手动随时可跑；结果不通过时退出码为 1，按报告处理即可。

## 三、2026-12-17 这一轮做了什么

### 修复的运行期错误（会白屏/吞错/失效）
- **CompareView 多班对比**：补回缺失的七天网络登录状态（loginOpen/lt/lp/remember/loginBusy）、考试选择状态（examModal/qExams/qLoading）、`doLogin`、`loadQExams`；删除永远为 false 的旧弹窗分支。之前点「多班对比」会直接白屏。
- **AVATARS**：补回 6 个头像 id（cat/bear/fox/panda/rabbit/penguin），首次引导和「个人资料」不再崩。
- **ScoreAnalysisView 的 pFail**：恢复 busy 分析时 `pFail` 未定义导致 4 秒轮询空转；已在分支内正确计算。
- **后端 root/save 作用域**：把 `root()` / `save()` 从 registerRoutes 内部提到 apply 作用域；修复开机恢复、四率表自动导入、`runSkillChain`、`saveRec`、`findGlobalVariant` 引用未定义变量的问题。
- **appendFileSync 未导入**：补上，错误日志不再静默丢失。
- **cropsAutoRan 未定义**：删除引用它的无效重复块（自动裁切结果已在更早位置写回 crops-lib）。
- **RESET-TIMETABLE.flag / RESET-ANALYSIS.flag**：这两个旧的一次性清空标记仍在磁盘上；修复 root/save 后重启会被真正执行，**已在本轮删除两者及对应的启动清空代码**（备份里有旧状态），避免重启误清空分析/错题数据。
- **cheer 归档路径**：从 `<工作区>/cheers.json` 修正为 `teaching/my-workbench/cheers.json`，重启后不会丢历史归档。
- **cheer 黑名单误杀**：把「累/败/弃/断/苦」等单字改为词级负向词，`积累`、`不断努力`、`永不言弃`、`苦尽甘来` 等不再被误拒。
- **天气失败态**：区分 wx-loading / wx-error，刷新失败时能看到错误提示，不再被 CSS 隐藏。
- **toast 定时器**：新 toast 出现时清掉旧定时器，不会被上一条提前清掉。

### 性能 / 逻辑优化
- **/api/cheer**：外网请求从固定 10 路减到 6 路（UAPI 励志/成长各 1、Hitokoto 1、金山词霸近 3 天各 1）；超时覆盖到响应体读取；归档写盘并发更安全；时间/请求都更省。
- **/api/analysis/weak-topics**：增加进程内缓存（错题库签名 + diagnosis.json mtime/size），数据没变时直接返回。
- **/api/class/insight**：`_insight_dump.json` 比 xlsx/docx 新时直接复用，不再每次请求重跑 Python。
- **/api/data**：`reminderInfoFor` 复用已读到的 data，少读一次 data.json。
- **前端 syncData**：先比较数据签名，内容没变不 setData；focus/visibility 双事件 1.5 秒合流；首屏不再和首页同步并发重复请求；注释与实际 15 秒对齐。
- **首页课程表**：每次回到工作台重新拉 `course/data`（HomeView 常驻导致旧课表不更新的问题）；CT 课程为空时不再覆盖 data.timetable。
- **HomeView 鼓励语**：切回窗口时才换句（隐藏页面不再联网/换句）；鼠标悬停薄弱点的 setTip 阈值 7px→14px，减少无谓重渲染。
- **RunningBadge**：除 onboarding 外，主界面也能看到后台分析进行中角标。
- **CSS 清理**：删掉 87 行已无引用的旧天气 hover/旧图标/旧动画/幽灵按钮样式；CSS_VER → `2026-12-17-home-v16`。

### 删除的死代码
- 前端（约 76 KB / 1290 行，从 543.9 KB / 6971 行降到 467.7 KB / 5681 行）：weatherIcon、CourseView、ClassSettings、ScoreImport、DropZone、DeliverablesPanel、DeliverablesView、paletteOf、editCell、cutSel、pasteSel、exportJSON、setTeacher、bandOfScore、TimetableImport、TimetableImportV2、ManualWizard、WeeklyGrid、PaperViewer、CourseHome、fmtDate、copySel、delSel、bandList、HOURS、fromMins、classNo、week/today 常量、未用 useMemo import 等。
- 后端（约 46 KB / 500 行，从 440.2 KB / 7111 行降到 394.0 KB / 6611 行）：classNoOf、parseTimetableFile、runPyA、deckNormalize、analysisPrompt、syncReminderToWorkbench、normalizeTimetable、toastPy、parseSheetJson、csvToRows、parsePastedTimetable、parseOcrGrid、deckStr、clsGrade、splitCells、mergeV、classifyCell、deckPretty，以及 DAY_NO / DAY_NAMES / SUBJECT_WORDS / AI_DECK_PY / DECK_* / SUP / GEN_RETEST_PY 等未用常量。
- 删除 `my-workbench/_sttest.mjs`（410 KB 旧测试快照；完整备份里有）。
- 清理 `_tools` 临时脚本，仅保留 ESLint 自检工具（约 12 MB）。
- 全套未声明变量检查：ESLint no-undef **0 error**；语法检查通过。

### 还没动 / 已知限制
- 成绩分析 Python 链（`runPy`）仍是同步执行，长分析会阻塞后端事件循环；彻底异步化需要较大改造，未在本轮冒险实施。
- 11–14 合并计分题仍按合并题整体统计（前端已有「按合并题统计」说明）。
- 鼓励语依赖第三方公开接口（UAPI / Hitokoto / 金山词霸），限流/断网时回退到往期归档或内置 16 句。


## 四、2026-12-17 首页布局微调
- 教学备忘从右栏大卡缩为底部小卡（第一格）：标题 + 输入框 + ＋按钮 + 空状态/前 2 条未完成备忘；超出显示“还有 N 条”。
- 班级学情从底部第一卡移到右栏“今日课程”下方（原教学备忘位置），展示每个班的名称、人数、最近一次考试与时间，点击进入该班学情；
- 底部三卡顺序：教学备忘 → 班级错题库 → 座位表；localStorage 旧顺序里的 class 会自动迁移为 todo。
- 输入框/按钮不再触发卡片拖拽与键盘空格拦截；CSS_VER → home-v17。


## 五、2026-12-17 顶部横幅压缩与融合
- 天气与欢迎区共用一个连续纵向渐变（深青绿 → 青绿 → 浅薄荷），去掉原天气横幅的独立底色和底部分隔线，过渡自然、不再像两张硬拼的横条。
- 顶部两张横幅整体压缩约 35–40%：天气图标/字号/胶囊/事实条内边距收紧；欢迎标题 20→18px、欢迎区按钮 33→29px、51 人卡 33→27px，间距同步收紧。
- 天气事实胶囊改为深色玻璃底（rgba(7,54,58,.24)），即使换行落在渐变浅区也保持白字对比度。
- CSS_VER → home-v18。


## 六、2026-12-17 最薄弱浮窗跟随鼠标修复
- 原因：浮窗用 position:fixed + 视口坐标，但外层页面入场动画/变换让 fixed 以变换容器为包含块，坐标被带偏到右上角并可能被窗口裁切。
- 修复：浮窗改为 .wb-home 内 position:absolute，用鼠标视口坐标减去 home/滚动容器实际位置换算；浮窗给在鼠标右下 16px，靠近右边/下边界自动翻到左侧/上方，并夹在 .wb 可见面板范围内。
- 浮窗跟随 transition 0.17s→0.05s；宽度 320px；CSS_VER → home-v19。


## 七、2026-12-17 首屏空数据崩溃修复
- 现象：打开工作台出现「工作台出错了 / Cannot read properties of null (reading 'analyses') at RunningBadge」。
- 原因：全局任务角标 RunningBadge 在首屏 data 还是 null 时被渲染，直接读 data.analyses。
- 修复：RunningBadge 内改为 ((data && data.analyses) || [])，主界面渲染改为 data ? h(RunningBadge, ...) : null；自检脚本新增此保护检查。
- 用无头 Edge + React 18 + 真实 client.js 做了首屏冒烟：hasHome=true、无错误、无崩溃提示（smoke 通过）。CSS_VER 仍为 home-v19。


## 八、2026-12-17 顶部搜索/刷新按钮移走
- 删除首页顶栏右上角的「搜索」「刷新」两个按钮（太靠顶部、占位）：刷新本身有 15 秒自动同步 + 聚焦/返回首页同步 + 天气自带刷新，冗余；相关 refSpin 状态与 4 条旧 CSS 一起删除。
- 「搜索」移到左侧导航「功能」第一项「🔍 搜索」，点击打开原来的搜索弹窗（搜班级、学生、考试名），顶栏只保留头像与姓名。
- CSS_VER 仍为 home-v19（本轮只删/移 JSX 与旧 CSS，刷新即可；必要时 Ctrl+F5）。


## 九、2026-12-17 整页上移与顶部再压缩
- 页面：.wb 顶部 padding 14→8px；顶栏头像 34→30px、标题 16→15px、下边距 9→6px；home 各处 gap 12/10→8px；内容整体上移约 25–35px。
- 顶栏右上「搜索/刷新」按钮移除：搜索移到左栏功能第一项，刷新删除（自动同步+天气自带刷新）。
- 天气条纹改精简：去掉「更新于」文字（放到刷新按钮 title）；事实文案缩短（今天/明天不再重复降水、风速单位紧凑、紫外线最高值简写、日出日落简写等），在 1248px 宽实测一条排完（原两行）。
- 欢迎区：标题 18→17px、按钮 29→27px、51 人卡 25px/内边距再收、上下 padding 再减。
- 实测（真实客户端 + React18 + 你的数据，1512×1120）：hero 高 173px（原约 300+px），全部事实一条、顶栏只剩头像+姓名、侧栏有搜索、无 JS 报错、无白屏。
- 额外修复：PanelApp 里两处 useEffect 原本放在「未完成资料」onboarding 早退之后；data 从 null 加载到 done=false 的资料时 hook 数量变化会报 Rendered fewer hooks。已把两个 effect 提到早退之前（无条件执行）。CSS_VER → home-v20。


## 十、2026-12-17 横幅整条上移到页面最顶（与头像齐平）
- 原首页顶栏（头像+霍老师+年级）已移除；老师头像/姓名/年级·学科并入左侧栏顶部（点击仍打开个人资料）。
- 整个横幅（天气+欢迎区）上移到页面内容最顶端，不再被顶栏压住；页面顶部 padding 6px，横幅顶边 15px、老师头像顶边 15px，实测完全齐平。
- 顶部整体比原版上移约 55–72px，首屏多露出一整行内容；CSS_VER → home-v21。
- 无头 Edge + React 18 真实客户端冒烟：errors=[]、hasHome=true、hasHead=false、hero.top=15、avatar.top=15、hero 高 173、宽 1252。


## 十一、2026-12-17 更名为「HDS教师工作台」
- 用户可见名称统一改为「HDS教师工作台」：DSH 侧栏入口名称、关于弹窗标题、首页标题兜底、侧栏资料兜底、后端工具说明/卡片标题、Windows 提醒通知的应用名、package.json 描述、cordis.patch.yml 注释。
- 技术标识不变：插件 id/包名 my-workbench、接口路径 /my-workbench/api/*、工具名 wb_*、数据目录 teaching/my-workbench/、localStorage mywb.*；旧数据无需迁移。CSS_VER 仍为 home-v21。


## 十二、2026-12-17 课程表页面紧凑化（一屏看全）
- CourseTablePanel 内联样式整体收紧：外边距 18/22→8/12；标题 19→16px；按钮 13→12px、内边距 6×14→4×9；表头 padding 10×8→5×6、字号 12.5→11.5；单元格 minHeight 58→50、padding 6×8→4×4、圆角 8→6；表格 borderSpacing 4→2、字号 12.5→12；时间列宽 96→80；节次/时间/班级/科目/备注字号同步收小（10/11.5/12/10.5/9.5）。
- 实测（真实客户端 + React 18 + 当前 course-table/data.json，1512×1120）：9 节课全显示，表格高 484px（top 65 / bottom 549），末行 bottom 547；.wb scrollHeight=clientHeight=1025，无滚动条即可看全。
- 只改前端 CourseTablePanel 内联样式；CSS_VER 仍为 home-v21，刷新即可。


## 十三、2026-12-17 课程表再放大 + 多班对比自动同步 + 登录弹窗修复
- 课程表（CourseTablePanel）：上一版缩得过小，按用户「显示再大一点」放大一档但保持一屏：cell minHeight 50→60、padding 4→6、字号 12/10.5→13/11.5、班级 12→13.5、时间列 80→94、表头 11.5→12.5、页面 padding 8/12→12/16、标题 16→18。实测 1512×1120：9 行、表格底 658、末行高 57，wb.scrollHeight=clientHeight=1025，仍无滚动。
- 多班对比自动同步：后端新增 syncExamsFromAnalyses(data)：遍历 data.analyses 里 status=done 且 scores/diagnosis 有成绩的记录，生成/更新 data.exams（班级按 classId 或班级名匹配，考试按 normExamKey 归一化后匹配；同班同场只保留一条，已存在则覆盖学生/分数，不重复记录）。在 syncAnalysisDeliverables（分析完成时）与 GET /api/data（老分析自动补齐）调用；dedupeExams 与 wb_exam_save 也改为归一化去重（不会重复 push）。
- 前端 CompareView：挂载即 reload；考试下拉列出本地考试并按最近分析时间倒序，默认最近一次；成绩来自成绩分析时显示「成绩来自成绩分析 · 自动同步，同一场考试不重复记录」；不再自动弹七天登录（只有点「同步本年级成绩/选择考试」才按需登录）；空状态提示改为先做分析自动同步；rows 也纳入只来自成绩分析的班级。
- 登录弹窗修复（用户截图）：Modal 用 ReactDOM.createPortal 挂到 document.body（若 require('react-dom') 不可用则回退），fixed 不再受页面入场 transform 容器影响；实测 modalBg 覆盖全视口 1482×1025、弹窗居中（395–654），不再顶部裁切；补回 portal 内表单白底样式。
- CSS_VER → 2026-12-17-home-v22。后端改动需完全退出 DSH 重开；前端 Ctrl+F5。


## 十四、2026-12-18 整年级期中联考质量分析三件套交付
- 交付：2026-11期中分析\质量分析报告-20261217\ 下 Word（30页/40表，A4横向，严格五章+说明）、Excel（3表：班级汇总26行、试题明细60行、临界生名单532行）、PPT（38页，16:9套华时模板，字号≥11pt，临界生按班7页+完整名单13页）。
- 数据来自已存在的 2026-11 期中联考 scores-七/八/九年级.json（无整年级月考数据，不重算分数）；无上次成绩不做进退步、源数据无教师写「未标注」；临界生 80–100/110–130 共 532；教师/无对比均如实披露。
- 独立 verifier 复算 reference.json，builder compare DIFF 0、逐生校验 1370/1370、机检 FAILS 0；Lead 最终核验见报告目录 _qa\LEAD_FINAL_AUDIT.md 与 _build\BUILD_REPORT.md。


## 十五、2026-12-18 天气栏紧凑化（刷新右上角、事实一条）
- 用户反馈截图：刷新按钮被挤到单独一行、气压/日出日落掉到第二行。
- 改法：.wb-wx-bar 加 position:relative + padding-right（宽屏62/≤1320px 32）；.wb-wx-upd 绝对定位 right:0 top:0，刷新按钮挪到天气栏右上角；≤1320px 只显示 ↻ 图标（title 保留更新时间与「立即刷新天气」），宽屏保留「↻ 刷新」。
- 紧凑：未来两小时→「后2时」；今天/明天 °C→° 且去掉间隔点；日出日落→日出/落；小时胶囊/节庆胶囊/事实胶囊字号与内边距减小；事实 gap 2px、padding 1px 4px、字号 9.5px。
- 实测 1207 与 1512 宽：hero 高 172，刷新 24×22 位于右上角，facts 10 项全部一行（factRows=1），不与小时胶囊重叠，无 JS 错误；CSS_VER → home-v23。


## 十六、2026-12-18 多班对比页加整年级质量分析报告产物入口（打开/下载 PPT、Word、Excel）
- 后端：新增 GET /my-workbench/api/grade-reports：扫描 root 与 2026-11期中分析 下以「质量分析报告」开头的目录，返回其中 .pptx/.docx/.xlsx（标题/路径/大小/时间/kind）；/api/file 与 /api/open 允许放行报告目录内文件（isGradeReportPath 白名单，仍拒绝其他越界路径）。
- 前端 CompareView：打开页面时拉取 grade-reports；按考试名里的「期中/月考」匹配报告，如果匹配就在页头下方显示一条「整年级质量分析报告 · 已生成」卡片：
  - ▶ 打开 PPT（postRaw open → WPS/系统默认程序）
  - ⬇ 下载 PPT（saveFile → /api/file?download=1）
  - 打开 Word / 下载 Word / 下载 Excel
  当前「2026.11.26九年级期中考试」匹配到 2026年11月七八九年级期中联考三件套；选「2026.10.9九年级第一次月考」无报告时显示提示，不显示错配按钮。
- 冒烟：真实客户端 + 当前 8 班数据，1207/1512 宽均显示卡片与 5 个按钮；点「▶ 打开 PPT」发 POST open；点「⬇ 下载 PPT」触发 file 下载成功 toast；切月考后按钮消失并出现提示；无 JS 错误。
- 后端改动需完全退出 DSH 重开；前端 Ctrl+F5。CSS_VER 仍为 home-v23。


## 十七、2026-12-22 新增「学生信息」功能（v2.0.2）
- 页面：左侧导航新增「学生信息」；按班级展示名单，支持搜姓名、按全部/待填写/已填写筛选、切换学生和班级。
- 字段：性别、学号、出生日期、监护人、联系电话、家庭住址、备注（7 项白名单）。顶部实时显示已填进度；未保存修改可重置；清空资料需二次确认；全部字段清空后保存会移除该生档案。
- 数据：`data.json` 新增 `studentProfiles` 数组，按「班级 id + 姓名」唯一；后端 `POST /my-workbench/api/student/save` 做字段白名单、长度、日期/电话和名单校验；资料随主数据 AES-256-GCM 密文落盘，不新增明文文件。
- 生命周期：班级改名时档案班名同步；删班级时级联清理该班档案；切换/筛选不会丢未保存表单（按学生+档案更新时间挂载编辑区）。
- 快捷入口：全局搜索命中学生后直接打开其「学生信息」并选中。
- 工具/提示：新增 `wb_student_get`（按班/姓名查）与 `wb_student_save`（只改传入字段，空串清空），共 9 个工具；系统提示词同步补充。
- 版本：package.json 2.0.2；后端 HOST_VERSION 1.9.14 / BUILD_TAG student-info-1；CSS_VER 2026-12-22-student-v41。
- 回归：`node test/student-info.mjs`（隔离夹具、DPAPI 模拟 preload）全部通过——含校验失败、7 项保存回读、部分更新、清空、搜索/统计、工具、班级改名/删除级联、重启后回读、CSRF/内容类型围栏；ESLint no-undef/重复键 0 error。测试命令：`node --import ./my-workbench/test/student-info-preload.mjs my-workbench/test/student-info.mjs`（需把 MY_WORKBENCH_LICENSE_DIR 指向临时测试授权目录；preload 只用于测试进程的 DPAPI 模拟，不进入发行包）。
- 实测：DSH 现有页面已热更新可见新导航与新学生信息页（当前真实名单 51/45 人）；输入学号后按钮变为可保存，重置恢复；点击另一学生详情切换正常。由于后台 old 1.9.13 未重载，保存返回提示「保存失败，请完全退出 DSH 重启后再试」，未写入任何测试资料。**需完全退出 DSH 重开，待 `data.hostVersion` 为 1.9.14 后学生信息保存生效。**
- 未把新功能做成新插件页/替代面板；保持原 my-workbench 包与原有数据路径。


## 十八、2026-12-22 学生信息升级：学籍 / 住宿 / 监护人 / 银行卡 + 增删改查（v2.1.0）
- 字段扩展：学籍 `rollStatus`、学籍号 `rollNo`、身份证号 `idCard`（18 位含校验位，X 自动大写）、性别、是否住宿 `boarding`、是否住小饭桌 `smallTable`、小饭桌名称/地址/住宿楼层、家庭地址、监护人、监护人手机号、父亲/父亲电话、母亲/母亲电话、家庭情况、持卡人、银行卡账号；保留学号、出生日期、备注。旧 `phone` 自动映射为 `guardianPhone`，老 7 字段记录可读。
- 小饭桌：选择「是」弹出小饭桌信息弹窗，必须填写名称、地址、住宿楼层；主表单显示摘要并可再修改；改选「否/未填写」自动清空明细。核心进度 16 项，住小饭桌时 19 项。
- 增删改查：新增 `POST /student/create`（仅加名单，同班重名 409）、`POST /student/delete`（移出名单、删档案、清空座位表占位，历史成绩保留）；`POST /student/save` 负责新增/修改资料；搜索支持姓名、学籍号、学号、身份证号、监护人/父母姓名与电话，筛选有全部/待完善/已完善/住宿/小饭桌。全局搜索也支持这些字段。
- 界面：页面改为独立工作区头部 + 5 项 KPI + 左右双栏；右侧档案头、进度条、删除入口；表单分 5 组（学籍信息 / 住宿与家庭 / 监护人与联系电话 / 银行卡 / 其他补充），右栏内部滚动、底部固定保存栏；新增/删除/小饭桌三个弹窗；移动端单列堆叠。
- 修复（联调发现）：更新检查无响应时原「正在检查最新版本…」会一直挡住工作台；前端新增 5.5 秒兜底放行（`update/status?force=1` 失败/超时不再锁死）。
- 工具：`wb_student_get` / `wb_student_save` 同步扩展全部新字段、进度与提示词；`phone` 继续作为 `guardianPhone` 的兼容别名。工具总数仍为 9，路由 88 条。
- 版本：package.json `hds-teacher-workbench` 2.1.0；HOST_VERSION 1.9.19 / BUILD_TAG student-info-2；CSS_VER 2026-12-22-student-v43。
- 验证：`test/student-info.mjs` 50 项全部 PASS（增删改查、同班重名、跨站/内容类型围栏、18 位身份证校验位、银行卡/电话/小饭桌校验、19 项档案、改否清空明细、旧 phone 别名、清空资料、删除清座位、班级改名/删除级联、重启密文回读）。ESLint no-undef/重复键 0 error。React 服务端渲染主学生页/无班级空态通过。
- 实时 UI 实测：经现有 DSH 页面热更新确认新版学生页渲染（KPI、5 分组字段、固定底部保存栏、字号/间距正常）；「新增学生」弹窗打开正常、空姓名前端校验正常，取消后恢复。当前 DSH 后台仍载入旧 HOST_VERSION 1.9.18，新增/删除/保存接口需**完全退出 DSH 重开**载入 1.9.19 后才生效；实时测试未保存或删除任何真实学生资料。
- 发布：`release/v2.1.0/hds-teacher-workbench-2.1.0.tgz`（含发行说明与 SHA256），并同步发行源码到 `release/github-repo`。


## 十九、2026-12-23 修复「填了学籍点保存却提示已清空」：前后台版本错配保护（v2.1.1）
- 根因：界面已热更新为新版（v43），但 DSH 后台仍停留在 1.9.18（未完全退出重开，`.last-apply.json` 仍是 12-22 22:20 的 hostVersion 1.9.18）。旧后台不认识 `rollStatus` 等新字段，把只填新字段的表单当成空表单，返回 `removed:true`；新前端据此弹出「已清空 梁子傲 的个人资料（仍在班级名单中）」。这不是新后台把新字段吞掉，而是旧后台误判空表单；当时该生没有已存档案，未发现真实档案被删。
- 前端保护：`/api/data` 新增 `studentApiVersion: 2`；学生页据此判断后台能力。旧后台时不发送 student/create|save|delete 请求，保存/新增/删除按钮禁用，并在页面顶部与表单内显示黄色「后台尚未重启…保存、删除已锁定，不会改动任何学生资料」横幅。仍可浏览、筛选、编辑草稿（草稿不会保存）。
- 后端保护：`saveStudentProfileInData` 的空表单分支必须在 `body.clear === true` 时才移除档案；普通未确认保存返回 400 `EMPTY_FORM`，保留原档案。AI 工具 `wb_student_save` 内部传 `clear:true`，仍保留「传入空字符串全部清空」的原有工具语义；面板的「清空资料」二次确认发送 `clear:true`。
- 前端清空确认：若用户手动清空所有字段后点「保存资料」，前端会切到「清空资料」二次确认，不会直接发空表单；只有确认后才带 `clear:true` 提交。
- 版本：package.json 2.1.1；HOST_VERSION 1.9.20 / BUILD_TAG student-info-3；CSS_VER 2026-12-23-student-v44。
- 回归：`student-info.mjs` 53 项 PASS（新增 API v2 标识、未确认空保存 400 且不误删、clear=true 才移除、工具清空仍可用）；ESLint 0 error；SSR 新增旧后台门禁断言（显示后台未重启横幅、禁用保存）通过。
- 重要：当前这套 DSH 仍在运行 1.9.18 进程，要启用新后台必须**完全退出 DSH 应用后再启动**；重新打开面板只会热更新前端保护，新后台接口仍要重启 DSH 才能载入。
- 发布：`release/v2.1.1/hds-teacher-workbench-2.1.1.tgz`。

## 二十、2026-12-23 修复插件页面报错：客户端模块注册 ID 不匹配（v2.1.2）
- 现象：更新到 v2.1.1 后，DSH「插件」页横幅报错 `client-modules: could not load "hds-teacher-workbench": plugins/?hds-teacher-workbench/client.js&rev=...: loaded without registering "hds-teacher-workbench" via __ModuleLoader__.load`，工作台面板打不开；宿主插件本身仍在运行。
- 根因：DSH 0.3.0-rc.4 的 `dsh-client-modules` 按**包清单的 name** 作为浏览器模块 ID（缓存里是 `hds-teacher-workbench`），而 `client.js` 第 8 行注册的 `id` 仍是旧的依赖别名 `my-workbench`。`__ModuleLoader__.load({id, factory})` 把工厂登记在 `my-workbench` 名下，宿主按 `hds-teacher-workbench` 找不到工厂，于是报「loaded without registering」。
- 修复：`my-workbench/client.js` 的 `window.__ModuleLoader__.load({ id: 'hds-teacher-workbench', ... })` 与 package.json 的 name 对齐；只改注册 ID 一处，其余 API 路由（`my-workbench/api/`）、样式/日志前缀与依赖别名都不动。旧文件备份：`backup/client.js.before-module-id-fix-20261223.js`。
- 验证：改完后 DSH 页面热更新立即载入工作台（无需重启 DSH）；截图确认侧栏「HDS教师工作台」和首页、学生信息页均可正常渲染。用 vm 沙箱执行改后的 client.js，确认注册到的 `id === 'hds-teacher-workbench'` 且 `factory` 为函数；`node --check` 语法通过。
- 版本：package.json 2.1.2（仅补丁版本号，HOST_VERSION 1.9.20 / BUILD_TAG student-info-3 / CSS_VER 2026-12-23-student-v44 不变）；README 当前版本号同步为 2.1.2。
- 发布：`release/v2.1.2/hds-teacher-workbench-2.1.2.tgz`（SHA256 见同目录 SHA256SUMS.txt）；`release/github-repo` 的 client.js / package.json / README.md 同步。

## 二十一、2026-12-23 学生信息总览 + Excel 导出（v2.2.0）
- 入口：学生信息页的班级按钮条，最后一个班级按钮（如 九（7）班）后面新增「▦ 学生信息总览」按钮；点击时读取当前选中的班级状态 `cid`（即当前蓝色选中的班级按钮），用该班名单 + 档案打开整班总览。
- 总览页：标题 + 班级徽标 + 5 个汇总指标（班级人数 / 已建档 / 资料齐全 / 住宿 / 小饭桌）+ 搜索框（姓名、学籍号、身份证号、电话、地址、备注等全部字段）+ 筛选（全部 / 待完善 / 已完善 / 住宿 / 小饭桌）+ 25 列全字段表格（序号、姓名、学籍信息、住宿情况、家庭与监护、银行卡、其他、建档进度）。冻结前两列与表头、操作列固定在右；缺项显示「—」，住宿/小饭桌/进度用彩色胶囊标签。
- 增删改查：点姓名或「编辑」打开学生档案表单（复用 `StudentProfileEditor`，新增可选的 `onSaved` 回调，保存后自动 reload 回总览）；「新增学生」沿用 `StudentAddDialog` 并自动打开新档案编辑；「删除」沿用二次确认并保留历史成绩。
- 实时同步：PanelApp 的 actions 新增 `syncNow`（复用 `syncData`）；总览打开时立即同步，随后每 4 秒静默同步一次，窗口 focus 时也同步；新增/删除/保存后立即 `actions.reload()`。
- 导出：新增 POST `/my-workbench/api/student/export`（沿用现有 CSRF/JSON 保护），用 openpyxl 生成 `teaching/my-workbench/exports/学生信息总览-<班级>-<时间戳>.xlsx`：合并大标题 + 统计副标题 + 7 组彩色分组表头 + 25 列 + 冻结 C5 + 自动筛选 A4:Y<末行> + 性别/住宿/小饭桌下拉选项 + 列宽/换行 + 交替底色 + 页脚（写明修改 Excel 不会自动回写工作台）。文本列 `number_format='@'`，保护身份证/银行卡不被转成数字丢前导 0。导出后 `recordDeliverable` 登记，前端用现有 `/file` 路由加 `a[download]` 下载。
- 页头按钮：总览右上有「⭳ 下载 Excel」「用 WPS 打开」「＋ 新增学生」；「用 WPS 打开」走现有 `/open` → `openWithWps`（导出成功后可以直接在 WPS 里编辑）。
- 版本：package.json 2.2.0；HOST_VERSION 1.9.21 / BUILD_TAG student-overview-1 / STUDENT_API_VERSION 3 / 前端 STU_API_VERSION 3（旧后台会显示「后台尚未重启」并锁定总览的新增、删除、下载和保存；要完全退出 DSH 重开才载入新后台）；CSS_VER 2026-12-23-student-overview-v45；路由 88→89。
- 回归：`student-info.mjs` ALL PASS（已把 API v3 断言更新）；`student-info-ssr.mjs` ALL PASS（新增：总览入口按钮在九（7）班之后、总览全字段渲染、旧后台锁定提示）；新增 `student-overview.mjs` ALL PASS（API v3、导出文件真实存在、25 列、分组表头、张三完整/李四部分/王五未建档、统计副标题、C5 冻结、A4:Y7 筛选、3 个下拉选项、银行卡文本格式、空班/不存在班、交付物登记、二次导出反映最新修改）；ESLint no-undef / no-dupe-keys 0 error；无头 Edge 交互验证：入口位于班级 chips 之后 → 打开总览 → 搜「刘程尊」只剩 1 行 → 待完善 6 人 → 住宿 3 人 → 编辑弹窗回填「刘父」→ 新增弹窗 → 导出请求 → 下载/最近导出 → 返回 → 4 秒同步 3 次，无页面错误；另外用 LibreOffice 渲染导出的 xlsx 检查过表头与列宽（无截断）。
- 重要：新后台需要完全退出 DSH 再重新打开（只刷新页面不行）。重开后进入 学生信息 → 选中要看的班级 → 点该班按钮后面（九（7）班之后）的「学生信息总览」。
- 发布：`release/v2.2.0/hds-teacher-workbench-2.2.0.tgz`。

## 二十二、2026-12-23 学生信息总览 v2.3.0：入口按钮并排 + 字段级筛选
- 并排入口：把「▦ 学生信息总览」按钮从 classbar 的兄弟节点移进 `.wb-stu-classbar`（与班级按钮同一 flex 行），中间加 1px 细竖分隔 `.wb-sov-entrysep`；样式从虚线描边改为浅青实边圆角胶囊（与班级 chip 同高 32px），悬停仍变实心青色。窄屏由 classbar 的 flex-wrap 自动换行，桌面宽屏与 六(6)/九(7) 同排。
- 字段筛选栏（总览页新增第二行 `.wb-sov-fieldbar`，`data-wb-ov-fieldbar`）：性别（全部/男/女/未填 → `data-wb-ov-fx=gender`）；出生日期区间（两个 `type=date` 起止输入，互相约束 min/max → `birthFrom`/`birthTo`，空日期在筛区间时被排除）；身份证（全部/已填写/未填写 → `idState`）+ 身份证号片段（`idQuery`，输入自动转大写，不区分 x/X）；学籍（全部/在籍/借读/休学/未填写 → `rollStatus`，选项会自动并入数据里出现过的其他学籍值）。
- 组合关系：字段筛选、关键词搜索、原有状态筛选（全部/待完善/已完善/住宿/小饭桌）是 **AND** 叠加；`fxCount` 只统计字段条件数，「已选 X 项」徽标 +「清空字段筛选」；工具栏的清除改为「重置筛选」`data-wb-ov-clear`，会同时清空关键词、状态、字段筛选。新增学生成功回调也清空字段筛选避免新档案被隐藏。
- 交互/视觉：`.wb-sov-fieldbar` 采用紧凑 inline 控件（select / date / text 30px 高，圆角 8，统一 focus 青色光圈），窄屏 flex-wrap；表格 `max-height` 因新增筛选行从 `100vh-326px` 调为 `100vh-372px`；`CSS_VER` → `2026-12-23-student-overview-v46`。
- 版本：package.json 2.3.0；HOST_VERSION 1.9.21 / BUILD_TAG student-overview-1 / STUDENT_API_VERSION 3 不变（本版是前端 UI/筛选增强，未改后台接口）；README「当前版本」改 2.3.0。
- 回归：`student-info-ssr.mjs` ALL PASS（追加断言：总览按钮确在 `wb-stu-classbar` 内并与 chips 同排、字段筛选 6 个控件均渲染）；`student-overview.mjs` ALL PASS；`student-info.mjs` ALL PASS；ESLint no-undef / no-dupe-keys 0 error；无头 Edge 用真实 client.js + React 交互：入口在 classbar 内且与最后一个班级 chip 同一 top 行、gap 24px；性别=女 → 2 人；出生>=2012-01-01 → 2 人；出生<=2011-12-31 → 1 人；身份证已填 → 1 人、未填 → 6 人；号码含 1002X → 1 人；学籍=借读 → 1 人；男+身份证已填 → 仅梁子傲；已选 2 项徽标/清空字段筛选/搜索+性别+待完善 AND/重置筛选全部恢复 7 人；导出仍请求成功；4 秒同步正常；页面 errors=0。另以 1560 宽 headless 截图确认主页面入口与总览筛选行排版。
- 上架更新：`release/v2.3.0/hds-teacher-workbench-2.3.0.tgz` + RELEASE_NOTES + SHA256SUMS；同步 `release/github-repo` 的 client.js / package.json / README.md；`release/marketplace-listing.json` 升到 2.3.0 并更新 releaseAsset / releaseSha256。





## 插件市场稳定安装链接（每次发版都要做）

- 插件市场条目 `awesome-dsh-plugin/awesome-dsh-plugin` 的 `data/plugins/Ch88A__hds-teacher-workbench.yml` 指向 `https://github.com/Ch88A/hds-teacher-workbench/releases/latest/download/hds-teacher-workbench.tgz`。
- 因此每个新 Release 除版本化附件 `hds-teacher-workbench-X.Y.Z.tgz` 外，还要把同一份 tgz 用**不带版本号的固定名 `hds-teacher-workbench.tgz`** 再作为一个附件上传。`latest/download` 只解析 latest，不会替换文件名；漏上传这个别名会让市场下载链接 404。
- 市场条目描述/版本有变化时，向 awesome-dsh-plugin 仓库提交只改我们这一条 YAML 的 PR；合并后站点自动重建，之后市场每次打开都读取最新目录。不要手改生成的 README。


## 二十三、2026-12-23 课表导入早读时间颠倒、首页不更新（v2.3.1）
- 现象：课程表页红字「第 1 节结束时间必须晚于开始时间」，同时首页「今日课程」一直显示「还没有课程表」，点页面右上角「刷新」也没用；截图里早读一行显示 `08:00 – 07:50`。
- 根因 1（保存被拦截）：导入时早读的起止时间变成了 08:00–07:50（起止颠倒）。`save()` 在写盘前校验 `toMin(end) > toMin(start)` 失败就 `return`，所以既没写 `course/save`、也没 dispatch `wb-course-table-updated`、也没 `actions.reload()`——首页当然拿不到新课表。原 `timeRx` 只认单一横线，`ocrTableRowsFromWords` 也没有纠正颠倒时间。
- 根因 2（刷新按钮只管天气）：首页 `refreshWeather` 只调 `loadWeather(true)`，不会重新拉 `course/data`；HomeView 只在 visitKey 变化或 `wb-course-table-updated` 事件时更新课表，所以点了「刷新」仍无变化。
- 修复 A（导入）：`applyImport` 的 timeRx 改为支持多横线/至/到/全角冒号及空格；新增 `readRange` 无横线时也能从两个时间识别；若 `end<start` 且差 ≤4 小时自动交换（早读 08:00-07:50 → 07:50-08:00），导入提示「已自动纠正 N 处起止颠倒的时间」；`ocrTableRowsFromWords` 同样纠正颠倒并输出 `HH:MM~HH:MM`。
- 修复 B（保存/加载自愈）：`save()` 写入前对 `end<start`（差 ≤4h）的节次自动交换并继续保存（不再卡死）；报错改显示节次标签（如「早读的结束时间必须晚于开始时间」）；加载 `course/data` 时也会先纠正旧数据并提示点保存。
- 修复 C（新建课表向导）：原向导只问上午/下午/晚上节数和每节时长，默认 8:00/13:30/18:30 开始，没有早读入口，用户只能把早读算成第1节，导致全部节次错位。现在向导新增「有早读」勾选 + 早读开始/结束时间（默认 07:50–08:00）+ 上午/下午/晚上首节开始时间可改；生成时早读单独 `label:'早读'`，其余显式按连续序号 `第1节...第N节`（不把早读算进去）。
- 修复 D（首页同步）：HomeView 新增 `reloadCt()`；挂载/切回首页立即拉 `course/data`，并每 15 秒、窗口 focus/visibilitychange 时也同步；原 `wb-course-table-updated` 事件立即更新仍保留；右上角「刷新」按钮标题改为「立即刷新天气并同步今日课程」，点击时 Promise.all 加载天气 + `reloadCt()` + `actions.syncNow()`。
- 版本：package.json 2.3.1；HOST_VERSION 1.9.22（后台 OCR 行还原改动）/ BUILD_TAG course-time-fix-1 / STUDENT_API_VERSION 3；CSS_VER 仍 2026-12-23-student-overview-v46（本次没改 CSS）。
- 回归：`timetable-import-fixes.mjs` 扩展并 ALL PASS（新增：08:00-07:50→07:50-08:00 且后续仍第1节 08:00、提示自动纠正 1 处、多横线/无横线/全角冒号、OCR 坐标还原颠倒早读、后续标签不串位）；无头 Edge 实测真 `CourseTablePanel`：向导出现「上午第1节开始/下午…/晚上…」「有早读」勾选后出现早读开始/结束，时间默认 08:00,13:30,18:30,07:50,08:00，点生成课表→点保存成功的 periods 为 `早读 07:50-08:00 | 第1节 08:00-08:45 | 第2节 08:55-09:40 ...`，首页 reload 被调用；另测旧数据里 08:00-07:50 加载即自动纠正并显示提示、保存成功。无头 HomeView：挂载空状态→派发 `wb-course-table-updated` 立即显示今日 2 节；重置后再点 `.wb-wx-refresh` 同步课表成功（fetch 计数 +1）；focus 事件也会重拉课表。ESLint no-undef/no-dupe = 0 error。
- 上架更新：`release/v2.3.1/hds-teacher-workbench-2.3.1.tgz` + 同内容固定别名 `hds-teacher-workbench.tgz`（市场 latest/download 用）+ RELEASE_NOTES + SHA256SUMS；同步 github-repo 的 client.js / index.js / package.json / README.md；marketplace-listing.json 升 2.3.1 并改 releaseAsset/releaseSha256。
- 重要：本次 index.js 改了（OCR 早读时间），必须完全退出 DSH 再打开，后台才会变成 1.9.22 并带上这次修复。

## 二十四、2026-12-23 学生信息加留守儿童/父母身份证号、删除学号、重排字段顺序（v2.4.0）
- 新字段：`leftBehind` 是否留守儿童（是/否/留空，核心字段）、`fatherIdCard` 父亲身份证号、`motherIdCard` 母亲身份证号（18 位居民身份证号含校验位；允许填「无」表示没有，前后空格会去，x 自动大写）。三者进入后台 `STUDENT_PROFILE_CORE_FIELDS`、limits/labels、`cleanStoredStudentFields`、`buildStudentProfileFields` 校验、`studentProfileBrief`、`wb_student_get/save` 工具描述与 save 的 JSON Schema；前端 `STU_CORE_FIELDS`、表单/总览搜索、总览表、导出 Excel 全部同步。
- 删除学号：前后端字段/标签/limits/textKeys/搜索/表单/工具 schema/导出列全部移除 `studentNo` 学号；旧数据如果带 studentNo，读盘时 `cleanStoredStudentFields` 丢弃（`STU_FIELDS` 不含它）；传入 studentNo 被忽略、不落盘、不计进度；SSR 断言 `data-wb-stu-field="studentNo"` 不存在。
- 字段重排（按用户要求）：学生详情表单新顺序为 **学生基本信息（第一项只读「学生姓名」，其后性别 → 出生日期 → 身份证号 → 是否留守儿童）→ 学籍信息（学籍/学籍号）→ 住宿情况 → 家庭情况 → 父亲信息（父亲/父亲电话/父亲身份证号）→ 母亲信息（母亲/母亲电话/母亲身份证号）→ 监护人信息 → 银行卡信息 → 其他补充（备注）**。学生总览表与导出 Excel 同步为 27 列：序号,姓名,性别,出生日期,身份证号,是否留守儿童,学籍,学籍号,是否住宿,是否住小饭桌,小饭桌名称,小饭桌地址,住宿楼层,家庭地址,家庭情况,父亲,父亲电话,父亲身份证号,母亲,母亲电话,母亲身份证号,监护人,监护人手机号,持卡人,银行卡账号,备注,建档进度。分组表头新增「基本信息」；excel 颜色新增该组；freeze 仍在 C5，autoFilter A4:AA<last>。
- 筛选（按反馈改为列头集成）：不再有单独「字段筛选」栏（移除 JSX `.wb-sov-fieldbar`、相关 CSS 及旧的 `data-wb-ov-fx`/birthFrom/birthTo/idQuery 状态）。改为在总览表头相应列直接放 `<select class="wb-sov-hsel">`（`data-wb-ov-hfilter`）：性别、出生日期（按年份，含未填）、身份证号（已填写/未填写）、是否留守儿童、学籍、是否住宿、是否住小饭桌；选中项用「列名：选项」显示，激活时表头淡青高亮，点工具栏「重置筛选」可清除。顶层状态筛选只见 全部/待完善/已完善（住宿/小饭桌移到对应的列头）。所有列头筛选、关键词、状态筛选仍 AND 叠加；`fx` 改为 7 个字段(fxCount=非空项数量)。搜索 hayOf 加入 leftBehind、fatherIdCard、motherIdCard，去掉 studentNo。左侧列表留守显示紫色「留守」小标签，总览布尔列用紫色 care 胶囊。CSS_VER → 2026-12-23-student-overview-v48；宽度调整（性别84/出生日期122/留守儿童130/学籍92/住宿108/小饭桌132）以容纳 select。
- 进度口径：核心字段 16→19（gender,idCard,leftBehind,rollStatus,rollNo,boarding,smallTable,address,familySituation,father,fatherPhone,fatherIdCard,mother,motherPhone,motherIdCard,guardian,guardianPhone,cardHolder,bankCard）；住小饭桌总项 19→22。旧档案会暂时从「资料齐全」变「待完善」，补填留守儿童/父母身份证号（没有填「无」）后恢复齐全。
- 版本：package.json 2.4.0；HOST_VERSION 1.9.23 / BUILD_TAG student-fields-1；STUDENT_API_VERSION 3→4、前端 STU_API_VERSION 3→4（旧后台会提示后台尚未重启并锁保存，需要完全退出 DSH 重开）；CSS_VER 2026-12-23-student-overview-v48。
- 回归：`student-info.mjs` ALL PASS（更新为 v4、19 核心/22 含小饭桌；新增：留守儿童枚举/父母身份证校验位拒绝、有效父母身份证号回读、学号传入被忽略且不落盘、无身份证填「无」可保存）；`student-overview.mjs` ALL PASS（27 列、分组/表头顺序、A4:AA7、4 组下拉含留守儿童、父母身份证号写入、进度 5/19、3/19）；`student-info-ssr.mjs` ALL PASS（含字段顺序断言 姓名→性别→出生日期→身份证号→留守儿童→学籍→学籍号、学号不存在、7 个列头筛选 select 存在、旧的 wb-sov-fieldbar/data-wb-ov-fx 已不存在）；`timetable-import-fixes.mjs` ALL PASS；ESLint no-undef/no-dupe 0 error；真实 Node `--check` 通过。
- 上架更新：`release/v2.4.0/hds-teacher-workbench-2.4.0.tgz` + 固定别名 `hds-teacher-workbench.tgz` + RELEASE_NOTES + SHA256SUMS；同步 github-repo 的 client.js / index.js / package.json / README.md；marketplace-listing.json 升 2.4.0 并更新 releaseAsset/releaseSha256。
- 重要：本次 index.js 改了学生字段/校验/导出，必须完全退出 DSH 重开才会载入 1.9.23；重启后旧档案会显示待完善，补填三项新字段即可。

## 二十五、2026-12-23 表头筛选文字颜色统一 + 列头筛选版（v2.4.1）
- 用户反馈：表头里可筛选列（select，如 是否留守儿童/学籍）字体颜色偏黑，与普通列（学籍号）的 #3d5a60 不一致；要求字体颜色一致，并把新版同步上架（含插件市场）。
- 根因：全局样式 ".wb input, .wb select, .wb textarea { background: #fff !important; color: #1f2329 !important; }" 的 specificity 高于 .wb-sov-hsel，导致我们给表头 select 设的 color #3d5a60、transparent 背景以及 .on 状态被覆盖。预览像素采样确认 select 文字为 #1F2329、普通列名是 #3d5A60。
- 修复：把四个 hsel 规则改为 ".wb .wb-sov-hsel..."，给 color/background 加 !important（base 透明/#3d5a60，hover/on 用浅青背景与边框）；.on 不再改字色，所以任何状态表头文字颜色都与普通列名同为 #3d5a60。CSS_VER v48→v49；客户端 v2.4.1，HOST_VERSION 仍 1.9.23，后台无改动。
- 额外整理：上一轮已删除独立 wb-sov-fieldbar 与 data-wb-ov-fx（birthFrom/birthTo/idQuery 状态）；列头 select 分别为 gender、birthDate→fx.birthYear、idCard→fx.idState、leftBehind、rollStatus、boarding、smallTable；总览顶栏只保留 全部/待完善/已完善。是否住宿列宽 90→108、是否住小饭桌 124→132，避免表头文字被裁切。
- 回归：真实 Node --check、ESLint 0 error、student-info-ssr ALL PASS（含 7 个 data-wb-ov-hfilter、无 fieldbar 断言）。
- 上架（2026-12-23 实际完成）：GitHub 主分支提交 `4668290d75f18474223c06a61f0c6b7290468f7a`（更新 client.js / index.js / package.json / README.md，main 已见「Release v2.4.1: 学生信息字段调整、表头直接筛选与颜色统一」）；GitHub Release `v2.4.1` 已发布并标记 Latest，附件 `hds-teacher-workbench-2.4.1.tgz` 与 `hds-teacher-workbench.tgz` 均已上传，大小 3,563,427，digest sha256=63818ab4b5a18f4c2ae1d0e82c9f5704f35622ff47a050c80ab40bd6d0f7dcc7（与本地发行包一致）。
- 插件市场（已提交 PR，等待官方审核/合并）：PR #25681 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/25681 （标题 Update HDS teacher workbench listing for v2.4.1；open/mergeable，CI 两个检查（Submission gate、check）均 success，等待维护者合并）。PR 只改 `data/plugins/Ch88A__hds-teacher-workbench.yml`：tarball 改到 `releases/latest/download/hds-teacher-workbench.tgz`，中英文描述改成当前字段（留守儿童/父母身份证号/表头筛选）。base=awesome-dsh-plugin:main，head=Ch88A:awesome-dsh-plugin:patch-2，commit dd9c9f0。合并前市场仍会读旧 v2.0.1。
- 以后自动更新：新增 `.github/workflows/sync-release-alias.yml`（commit 557f7e7，GitHub Actions workflow id 464844338，状态 active）。触发 `release: [published]` 或手动 `workflow_dispatch`（input `tag`）：用内置 GITHUB_TOKEN `contents: write`，下载该 tag 的 `hds-teacher-workbench-<version>.tgz`（若缺失则用该 tag 源码 `npm pack`），复制为固定别名 `hds-teacher-workbench.tgz`，`gh release upload --clobber` 上传。已手动 dispatch v2.4.1 验证：https://github.com/Ch88A/hds-teacher-workbench/actions/runs/51233064885 → conclusion success，alias digest 仍 63818ab4…dcc7。市场 YAML 合并后使用 latest/download 固定别名，所以以后发布新 Release 时该 workflow 自动上架别名，市场下载会跟随 latest，无需再手动改列表；若功能描述变化仍需提 PR（可复用 release/awesome-entry.yml）。
- 已知状态：GitHub 源码 / Release v2.4.1 / PR #25681 已提交；marketplace PR 需官方审核合并后，市场才会真正下载新版。自动别名 workflow 已实测。

## 二十六、2026-12-23 课程表编辑必须按回车、保存后首页仍显示旧课程表（v2.4.2）
- 用户反馈（截图）：在编辑模式改了周一下午第5节的班级下拉（九（6）→九（7），科目仍为数学），直接点「保存」提示「已保存 14:35，首页今日课程已同步」，但编辑框仍然开着；再点首页右上角刷新仍显示旧课程表（周三第6节仍是「三 (1)班」）。实际去盘上核对：课程表存储文件 mtime 14:36:14，26 门课中没有任何 九（7） 的课（只有周一 p5/p6 的 九（6）数学）；首页的 ctData 确实是这份旧数据。
- 根因：`editing` 里的格子改动只有 `onKeyDown Enter` 或科目输入框 `onBlur` 才调 `commitEdit` 进 draft；班级下拉没有 onBlur。点「保存」的 handler 直接调用 `save()`，后者只读 `draftRef.current`（旧草稿），不包含 `editing`。因此「保存」写盘的是旧课表，却照样设置绿色成功消息；首页刷新读到的也是那份旧数据。
- 修复 A（保存自动确认当前格子）：`save()` 最前面若 `editingRef.current` 有值则先 `commitEdit(editingRef.current)` 再读 draft 落盘；`commitEdit(override)` 返回更新后的 draft，并在更新 `editing` 的同时清 `editingRef`。
- 修复 B（同步 ref）：`setD` 改为从 `draftRef.current` 取 base，算完 next 先写回 `draftRef.current` 再 setDraft(next)，并 return next。这样同一轮事件里（比如失焦时 setPeriodTime 后马上点击保存）也能看到刚改的值，不再等下一次 render。
- 修复 C（失焦自动确认）：给编辑格子的外层 div 加 onBlur（relatedTarget 仍在格子内则不提交，例如从班级下拉切到科目输入）；去掉科目输入自己的 onBlur。现在点格子外面/切走也会提交，不需要按回车；回车和 Esc 逻辑保留。
- 修复 D（提示）：编辑模式提示改成「改完直接点保存会自动确认当前格子」。
- 实测（无头 Edge 加载真实 patched client.js 的 CourseTablePanel + 真数据副本）：改周一 p5 班级下拉 九（6）→九（7）后不按回车、不 blur，直接 click 保存；POST course/save 的 draft 里该课为 className 九（7）/subject 数学；wb-course-table-updated detail 也是 九（7）；保存后 select 消失并显示已保存。另实测 HomeView：把 server 的周三 p6 改成「刷新验证班·新科目」后只点右上角 .wb-wx-refresh，今日课程行由 6 条旧变为含「刷新验证班 · 新科目」，确认刷新按钮/ reloadCt 本身没问题；旧问题实际是保存没写进新数据。
- 注意：用户截图里那一格 九（7）/数学 的那次「已保存」并未落盘，升级后需重新改一次再点保存。
- 版本：package.json 2.4.2；HOST_VERSION 1.9.23 未改、BUILD_TAG student-fields-1、CSS_VER 2026-12-23-student-overview-v49 未改；仅 client.js 改动。
- 回归：真实 Node --check、ESLint 0 error、timetable-import-fixes ALL PASS、student-info-ssr ALL PASS；无头 Edge 两条交互实测均 PASS。
- 发布（已实际完成）：GitHub main 提交 `6350a42ed7fe86ba9408d0030795c56e3e404070`（client.js/package.json/README.md，2.4.2）；Release v2.4.2 已发布 Latest https://github.com/Ch88A/hds-teacher-workbench/releases/tag/v2.4.2 ，两个附件 digest 均为 sha256 a87cd1c10bed7a8f10c150eba97e6024050cd111b23580fff2ebfc8183eeb5a2（3563656 字节）。
- 自动发布链实测：release 事件自动跑 run 51270752170 success，因当时只有别名且版本包没上传，它用 npm pack 生成了 3560734 字节的别名（digest ec890…）。随后在 edit release 页上传本地 v2.4.2 版本包，再手动 workflow_dispatch v2.4.2 (run 51271306320 success)，它下载版本包复制覆盖别名，最终两个附件同为本地 sha a87cd1c…。这说明自动别名 workflow 在版本包已上传的常规流程下能保持完全相同；若不先传版本包，会 fallback 成 npm pack（体积略小，建议照常先上传版本包）。
- PR #25681（改 latest 别名）仍待官方合并；合并后 v2.4.2 自动成为市场最新版。

## 二十七、2026-12-23 新用户首次用七天网络分析：答题卡“获取了”但生成交付物没有，且个人练习 traceback（v2.4.3）
- 用户截图：全新下载 2.4.2 后，登录七天网络，显示「已从七天网络取到答题卡 45/45 人（考试：2026.11.26九年级期中考试）」；分析进度 1找报表✓ / 2解析小题得分表✓ / 3逐人逐题诊断✓ / 4建错题库 + 每人练习 ✗ Traceback（build_student_practice.py line 329 -> line 256 KeyError: 'topic'）/ 5生成 Word / Excel ✓ / 6生成同构变式 ✗ 缺变式（第2题…第23题）/ 7同步✓（错题库 0 题）。页面说答题卡已取到，但结果区/生成交付物里没有答题卡。左上角旧标签 v1.9.15 / rebuild-4 是 client.js 写死的假版本号（不是实际安装版本）。
- 根因1（新用户必中）：`build_student_practice.py` 的 `--banks` 旧为 required，而 index.js 在没有 bank-spec 文件时把 `diagnosis.json` 塞进 `--banks`；脚本 `banks[spec["topic"]] = spec` 于是 KeyError 'topic'。旧用户因为历史分析目录残留过 bank-spec 文件，不会触发；新用户错题库 0 题，bank-spec 为空，必触发。已用真数据复现：line 256 KeyError: 'topic'。
- 根因2（答题卡没进结果区）：答题卡有被下载并嵌入 Excel（本地真数据验过：Excel 内「答题卡」表 45 张图、45 个学生子目录），但 (a) `saveRec` 把提交的所有文件都强写成 kind:'report'；(b) `/analysis/latest` 不返回答题卡，`wbRecRes` 只拷贝 id/dir 等元数据；(c) 结果区仅有 Word/Excel/在文件夹打开/每人练习按钮，没有答题卡入口。因此用户看到「已取到 45/45」却在生成交付物里找不到答题卡。
- 根因3（首次用纯分数+答题卡无原卷却算失败）：没有原卷时本来就无法裁错题、建错题库、生同构变式与个人练习；旧流程仍无条件调 build_student_practice，失败则把 overall 判 false，并在页面顶部显示「分析失败」。
- 修复：
  1) build_student_practice.py：`--banks` 改 optional default []；load 时忽略没有 topic/sections 的文件（避免旧调用把 diagnosis.json 当题库）；无题库时只打印说明。
  2) index.js：bankArgs 为空时不再传 --banks（不把 diagnosis.json 当题库）；无原卷时跳过变式与补弱练习两个大块，practice 状态 'skip'，variants 状态 'skip'；allOk=okRep && (weakOk || !paperFiles.length)；response practiceOk 同样为 weakOk || practiceOptional；report 详情加「含答题卡 N 张」。
  3) saveRec 保留 file.kind（allF 对象，原路径/名字/kind），并兼容旧字符串；最终调用 saveRec(..., allF,...)，a.answerCount=sheetCount。
  4) /analysis/latest 的 analysis 加 answerCount：优先从 dir/sheets 下学生子目录数计数（旧记录也能算，不依赖旧 fields 的 kind）；wbRecRes 带入 answerCount，sig 也含 answerCount 以让旧本地缓存刷新。
  5) 分析结果按钮新增「查看答题卡（N 张）」，使用 openPath(dir + '\sheets', true) 打开答题卡文件夹；步骤详情「报告与 Excel 已生成（含答题卡 N 张）」。
  6) 步骤渲染支持 'skip' 显示「跳过（原因）」；成功消息会带上跳过原因；替换 header 写死的 v1.9.15 / rebuild-4 为 data.version + 后台 hostVersion。
- 测试：无 --banks 用真实 45 人 diagnosis/originals/variants 跑：✅ 生成 45 份个人练习；旧式 --banks diagnosis.json 只警告并继续生成 45 份；缺 variants 时退出码 2 且给出「有失分题缺原题或变式，已停止生成…」而非 traceback。无头 Edge 加载真实 ScoreAnalysisView：answerCount=45 时出现「查看答题卡（45 张）」按钮并 click→reveal sheets 路径，步骤 skip 显示「跳过」，报告详情含答题卡，页面显示动态 v2.4.3 · 后台 v1.9.23，没有“分析失败/Traceback”。Node --check + ESLint 0 error。
- 影响/说明：新用户第一次只登录七天网络（自动下载答题卡）+ 上传原始分报告、不上传原卷时：报告/Excel（已嵌入答题卡）成功、页面显示分析完成；错题库、变式、个人练习标为跳过；之后补传原卷重跑即可生成。旧数据已做过分析仍可看到答题卡按钮（由 sheets 目录实时计数）。
- 发布（已实际完成）：GitHub main 两次提交，最终 SHA `09243ba81899dc29148b3318331efb5a3408a6a4`（1) client.js/index.js/package.json/README.md：3956830359f2582fcc21abaa065fd960415fcd7a；2) assets/skills/junior-math-score-diagnosis/scripts/build_student_practice.py：09243ba…）。Release v2.4.3 为 Latest：https://github.com/Ch88A/hds-teacher-workbench/releases/tag/v2.4.3 ，附件 hds-teacher-workbench-2.4.3.tgz 与 hds-teacher-workbench.tgz 最终同为 3587857 字节、sha256 c4ab4bb6c626c90757e73829fed7a05c97ccf739c01ee3cb6e00afbcd9557f78。
- v2.4.3 自动别名链：release 事件 run 51301610195 success（当时先只有 npm pack 的别名）；edit release 上传本地版本包后 workflow_dispatch v2.4.3 run 51302391262 success，将版本包复制覆盖别名 → 两个附件 digest 相同（同 v2.4.2 的做法）。PR #25681（marketplace latest 别名）截至本轮仍 open / mergeable clean（CI 已 success）；需维护者合并后市场才自动拉 v2.4.3。
- v2.4.3 回归补充：新增 test/first-use-analysis-fixes.mjs（按 WB_PYTHON 跑 build_student_practice 的无题库/误传 diagnosis.json 两项 + 源码守门）。运行结果：ALL PASS first-use-analysis-fixes；timetable-import-fixes ALL PASS；student-info-ssr ALL PASS；Node --check 0；ESLint 0 error。另用真 45 人样例跑 build_student_practice --banks 省略 → 45 份 docx；旧式 --banks diagnosis.json → 警告忽略 + 45 份；空 variants → exit 2 清晰消息。无头 Edge ScoreAnalysisView：answerCount=45 → “查看答题卡（45 张）”按钮可见、点击 reveal sheets 路径、skip 显示跳过、报含答题卡 45 张、动态 v2.4.3/后台 1.9.23。

## 二十八、2026-12-23 课程表刷新仍旧 + 导入早读/周日不准（本地已修改，待用户确认后才升版上传）
- 用户反馈新版课表已保存，但主界面点刷新仍偶尔显示旧课程表；同时导入时有人有早读时间不准、具体节次错，有周日课程没显示。
- 本地核对：当前 `teaching/course-table/data.json` 的已保存课表就是截图那一版（weekdays [1..6]，9 行含晚自习，21 门课）；无头 Edge 用这份真实数据渲染 HomeView 正常显示今天星期三 3 节（10:05、15:30、16:20）。所以不是没保存。新增防竞态：HomeView 的 reloadCt 用 ctSeqRef 序号，事件保存广播会作废在途旧响应，只有最新请求可 setCtData（旧响应不能把新课表盖回旧）；refreshWeather 即使 wxBusy 也照常 reloadCt，不再因为天气在刷而丢掉这次刷新。无头 Edge 竞态复现（先发旧请求→广播保存新表→旧响应迟到）：新课表保持，点刷新也保持；修复前旧响应会盖回。
- 导入逻辑加固（Client）：OCR 有 `cols` 竖线网格时，`ocrTableRowsFromWords` 校验表头并在漏识别时按相邻已识别星期推断补列；人工缺星期日的测试能补出周日并把周日课程挂到 weekday7；实际 6 天表头不被乱加。表头识别接受“曰”OCR 误字；PDF OCR 分支表头正则允许“周一 12-21”这类日期后缀，并支持 9+ 节。
- 导入确认的校验：解析到节次时间不完整/非法（小时分超范围）就**不再用旧节次/08:00 猜**，直接提示到「识别结果确认」文本框补 HH:MM-HH:MM；早读时间不早于第一节也提示核对（防误把早读排到第一节后）。早读缺时间时不再套旧值。导入成功消息增加「上课日：周一…周日（N天）；正课N节（上午M、下午A、晚上…），早读N行/未发现早读，晚自习N行（不计正课）/未发现晚自习」；若没有周日列会提示。确认区说明推荐格式。
- 回归：node --check、ESLint 0 error、test/timetable-import-fixes.mjs ALL PASS（原有17条 + 周日网格补列/早读缺时间阻断/早读不早于第一节/摘要统计）；student-info-ssr PASS；无头 Edge 竞态 PASS、真实数据 HomeView PASS。
- 状态：**未升版、未打包、未上传 GitHub/Release**（按用户要求先改后等同意）。本地版本仍 2.4.3；同意后建议升 2.4.4 发布。

## 二十九、2026-12-23 更新门改为「下载最新版」一键下载/进度/自动安装/自动刷新（本地待批准，未上传）
- 要求：把「打开更新页面，下载新版」改名「下载最新版」；点击不跳转，页内显示下载进度；下载完自动安装、自动刷新后台。并遵守：以后先本地修改，经用户同意才上传。
- 前台 UpdateBlockPage：原 <a> 换成 button；轮询新接口 update/auto/status（600ms）；显示 checking→downloading（进度条、已下载/总 MB、百分比）→installing→done；done 且 latest 匹配时 sessionStorage 防循环后 1.2s 调 location.reload()；错误时给原 GitHub release 链接兜底；有 restart-required 提示。
- 后端：wbFetchLatestUpdate 的 Release 状态增加 assets（name/size/url/digest，只收 github.com 的下载链接）；新增 GET /api/update/auto/status 与 POST /api/update/auto（加入 licenseExempt），状态写 .auto-update.json，wbAutoRead 每次先读盘（热重载后新模块也能读旧模块的 done）。
- 下载：服务端 fetch 版本化资产（优先 hds-teacher-workbench-<latest>.tgz），ReadableStream getReader 分块累计 downloaded/total/percent，10分钟超时；校验 Content-Length、本地 SHA-256 与 GitHub asset.digest 一致、>50KB；保存到 teaching/my-workbench/updates/。
- 自动安装：用 ctx 的 pluginManager 服务 —— listBundles({}) 找到当前 bundle（按 rows.moduleName==='hds-teacher-workbench' 或 name==='hds-teacher-workbench'；本地 dev 的 alias 名是 my-workbench 也能找到），保存旧 source；removeBundle(name) → installBundle(downloadedFile,{requestId, expected:{name:'hds-teacher-workbench',version:latest}})；成功 done；若带 HMR 自动 reload；失败且已 remove 则尝试用旧 source 自动恢复。若 DSH 返回 restart-required，显示手动重开提示。HMR 内部会用新文件重新载入插件（见 dsh-hmr README）。
- 验证：新增 test/auto-update.mjs（隔离假 GitHub+假 fetch 慢速流+假 pluginManager）：强制状态 outdated → POST start 立即返回 → 轮询看到 downloading/installing → done；SHA 一致、进度 100、remove my-workbench → install tgz 带 expected → 持久 .auto-update.json 是 done。ALL PASS。
- 无头 Edge 测试 UpdateBlockPage：初始按钮名叫「下载最新版」、页面无外链主按钮；click 后出现「正在确认最新版本…」；模拟 1000000/3587857 字节显示 28%、进度条 28%、0.95/3.42 MB；installing 文本；done 文本；预设 sessionStorage 防 reload 循环。全部 PASS。
- 注意：截图里当前 v2.4.2 的更新门来自旧代码，不可能显示这个新按钮；必须先手动装一次包含该功能的下一版，之后的更新才能页内一键自动升级。本地未升版未打包未上传（仍 v2.4.3），等用户同意。
- 未验证项：真实 pluginManager.removeBundle → installBundle → HMR reload 没有在当前正在用的 profile 上执行（避免破坏正在使用的安装）；后端用相同接口的 mock 验证了编排/字段/回滚调用，须发版后在测试者上实跑一次。风险：remove 后 install 失败已尝试恢复旧 source；restore 也失败则旧插件暂时不可用。HMR 关闭的 profile removeBundle 可能返回 stop-profile，此时前端提示错误。

### 下载速度优化（同属待批准版本，未升版/未上传）
- 背景：官方 GitHub release 直连在大陆/当前网络极慢。本机实测官方直连 20s 只收到 832,575 / 3,587,857 字节（≈40KB/s）；gh-proxy.com 转发整包 3.11s（curl，约1.15MB/s），Node fetch 约1.96s。4路 Range 并行反而 8.8s（代理限速），不采用。
- 实现：wbAutoSources(asset.url) 返回 [{https://gh-proxy.com/<official url>, '国内加速线路'}, {official url, 'GitHub 官方线路'}]；优先镜像，镜像 HTTP 非200/连接错/30s未走完自动回退官方。任何线路都用 GitHub API 的 asset.digest 做 SHA-256 全量校验（防镜像换包），下载状态写 route 字段，UI 标题显示线路。若 updates 目录已有该版本 tgz 且 size/digest 全对，直接本地缓存跳过下载进入安装（安装失败重试不再重下）。
- 注意：gh-proxy.com 是第三方公共 GitHub 下载加速镜像，仅传公开 release URL，不含用户数据；完整性依赖官方 API digest。若镜像不可用立即回退官方（慢但可用）。
- 未动包体：3.59MB tgz 中 2.51MB 是 lesson-template.docx（docx 内 PNG 已是 stored）；后续可考虑模板按需下载或增量更新，但这次未做以免破坏模板功能。
- test/auto-update.mjs 更新：新增「首选国内加速线路（只走 mirror）」「mirror 502 时自动回退官方并 done」「缓存的 tgz 命中后 fetches=0」。全部 ALL PASS；ESLint 0；其它回归此前也 PASS。

## 三十、2026-12-23 v2.4.4（用户同意“1-10 全部按你的做”后发布）
- 版本：package.json 2.4.4（README 同步）；HOST_VERSION 仍 1.9.23；安装包 `hds-teacher-workbench-2.4.4.tgz` / 别名 `hds-teacher-workbench.tgz`：975,784 字节，sha256 `23d41ebb73bbf1c740daeb0833b3d237dfaf07524494394dcda3e28e7c626b43`（v2.4.3 为 3,587,857 字节）。tar 内容确认不含 lesson-template.docx、__pycache__、test。
- 课表预检确认（#3）：新增 inspectImportRows，导入确认区实时显示上课日、正课（上午/下午/晚上）、早读、晚自习；缺少时间或早读不早于第一节时置 blocked，禁用「确认无误，覆盖当前课表」并用红字提示；applyImport 仍做最终硬校验。缺星期列按钮（#5）：addImportDay(w) 在最后一个星期列后插新列，所有行同步扩容；周日/周六等缺哪天都能补；修复了插列时多出空列的问题。回归新增 4 条（预检统计、缺时间阻断、早读倒置阻断、补周日列）。
- 未保存提醒（#4）：CourseTablePanel 用 periods/courses/weekdays/reminder/title/termStart 比较 draft 与已保存 data 得 dirty；dirty 时标题旁显示「有未保存的修改」、beforeunload 提示、并写入模块级 WB_TIMETABLE_DIRTY。PanelApp 把原 setView 改名 setViewRaw 并包一层 setView：从 course 页离开时 dirty 且 window.confirm 不同意就不切页。所有既有 setView 调用自动经过 wrapper；仅课程表视图启动时生效。
- 教材/安全：删除 www.moe.gov.cn 的明文 HTTP 试探（实测 HTML 不含任何出版社名，永远取不到版本，却被市场静态扫描标为「有连接没有加密」）；教材版本直接返回 12 个内置常用版本，可手填，UI 加载文案同步。仓库源码已无 moe.gov.cn，也没有外部明文 HTTP URL（其余只是本地 URL 解析 base）。
- 微信文案（#7）：核实 Server酱 SendKey 实际有后端 course/push 和调度调用，不是废功能；删除「微信公众号推送…暂不可用」矛盾红字，改成「Server酱 SendKey 可用，由第三方转发到微信，没填只发桌面通知」。
- 模板按需下载（#6）：package.json files 移除 lesson-template.docx（github-repo 仍保留供 raw 下载）；新增 wbEnsureLessonTemplate(root)：优先工作区 `teaching/my-workbench/lesson-template.docx`，再插件目录残留（旧版兼容），否则依次抓 `https://gh-proxy.com/https://raw.githubusercontent.com/Ch88A/hds-teacher-workbench/v<PLUGIN_VERSION>/lesson-template.docx` 和官方 raw；必须 2,632,070 字节且 SHA-256=b7a3…7393 才写临时文件再原子替换。ai-fill 默认模板改 await 它；并发用 Map promise 去重。新增 test/lesson-template-lazy.mjs（临时移走插件模板，fake fetch 正确尺寸：mirror URL、缓存命中、坏包 SHA 拒绝全 PASS）。
- 缓存清理（#8）：wbAutoPruneDownloads(dir, keepName) 在安装成功（包括缓存命中）后仅保留当前版本 `hds-teacher-workbench-*.tgz`；auto-update 测试先放 hds-teacher-workbench-0.0.1.tgz，完成后确认被删。
- 去开发机路径（#9）：findPylibs 和 runPy 的 pys 去掉 D:\DeepSeek_workspace\pylibs 兜底；SKILL_SCRIPTS 的旧 D:/DeepSeek_workspace/... 兜底改为 WB_PLUGIN_DIR/assets/skills/junior-math-score-diagnosis/scripts（新用户实际可用）。index.js 中 DeepSeek_workspace 字样为 0。
- HMR 不可用（#10）：UpdateBlockPage 在 restart-required 时不再把按钮显示成可点的「下载最新版」（原来会重复下载/安装）；按钮禁用并显示「等待重启 DSH」，进度区写明「完全退出（不是只刷新页面/只关工作台）→ 重新打开」，备注同步；后端 message 也更新。不会伪装成自动重启成功。
- 发布流程：先同步 release/github-repo 四个改动文件（index.js、client.js、package.json、README.md；保留 lesson-template.docx 在 repo 供 raw 下载），本地产物在 release/v2.4.4/（RELEASE_NOTES.md、SHA256SUMS.txt、版本包、别名包）。市场截图里还是 v2.0.4：awesome-dsh-plugin PR #25681 仍 open/未合并，合并前市场展示旧版本；截图里的「运行时执行拼出来的代码」静态标签来自随包的 nas_upload.mjs 的 page.eval（可选 NAS 上传 skill 的 Edge CDP 自动化），核心 index/client 无 eval/new Function；这属于能力标签不是已证实风险。静态扫描提示不阻断安装。
- 测试：node --check / ESLint 0；auto-update（包括首选 mirror、502 回退、缓存复用、清理旧 tgz）、timetable-import-fixes（新增 4 条）、first-use-analysis-fixes、lesson-template-lazy 全部 ALL PASS；update-gate 修正测试硬编码 currentVersion='2.1.0' 为读取 package.json 后 ALL PASS；student-info-ssr、security-hardening、flow-fixes、memo-reminder、variant-fast-path ALL PASS；student-overview 需 WB_TEST_PYTHON 才 ALL PASS。旧 smoke/skill 测试因工具数/接口数断言过旧且需旧 root 参数，与本次无关，未改。
- 已发布（2026-12-23）：GitHub main `dc08fa165c5d6ed855d53b71c5861f49e71d0dd4`（四个文件一次性上传）。Release v2.4.4：https://github.com/Ch88A/hds-teacher-workbench/releases/tag/v2.4.4 （release id 494414330；published 10:40:50Z）。先上传版本包，release 事件自动运行 `Release marketplace alias` run 51311943560 success；最终两个附件 hds-teacher-workbench-2.4.4.tgz / hds-teacher-workbench.tgz 同为 975,784 字节、sha256 23d41ebb…c626b43。第一次在发布页同时选两个 tgz 时别名上传报 "Something went really wrong" 且 Publish 超时/Edge 崩溃；清空重填并只上传版本包、先保存草稿再发布成功，遗漏的别名由既有 workflow 自动生成。最终最新 release=v2.4.4。
- 真实自动更新链验证尝试（未完成，勿当成通过）：在真实 DSH 窗口进入 HDS 教师工作台，确实看到新更新门「当前版本 v2.4.3 已过旧，最新 v2.4.4」「下载最新版」（18:42:42 检查时间），说明新前端更新门已加载。点击下载后 30s 内未看到结果；随后检查工作区没有 teaching/my-workbench/.auto-update.json，也没有 updates 目录；.update-check.json mtime 更新到 18:44:03，但不代表自动安装发生。当前运行中的 DSH 仍可能是旧后台模块（没有新增 /api/update/auto 路由），所以真实 removeBundle→installBundle→HMR 仍未验证。下一步：完全重启 DSH 让后台加载 2.4.4 后，再用下一个版本实际验证。当前 DSH 窗口已回到会话页，Edge 上传窗口已关闭。

## 三十一、2026-12-23 清空真实用户数据并实跑新用户激活/首次设置（本地实测）
- 用户要求「清除用户所有信息…模拟新用户登录…之前存储文件删除，实操一次」。本次为不可逆清空，没有保留备份。
- 已删除：`D:\DeepSeek_workspace\teaching`（3074 文件，927MB；含 my-workbench、course-table、旧 .workbench、两份教学文档目录）、`backups`（9 文件 203MB）、3 个旧备份 zip（_备份_实测前 433MB、_备份_工作台优化前 598MB、_成绩分析备份 1877MB）、根目录旧数据集 2026-11期中分析 / 2026秋九年级期中-* 三份 / 七天网络导出 / 补传10个文件 / out、以及 `C:\Users\87954\.my-workbench`（license.json）。workspace 里的源码、release、技能与上述范围外其他资料没有动。
- 用 DSH DevTools Console 清掉 localStorage 11 个工作台键（mywb.nav、mywb.anim、mywb.profile.v1、mywb.bankSeen、ct.fired、ct.sctKey、wb.analysis.last、wb.shuoti.files、wb.shuoti.stem、wb.shuoti.sent、wb.analysisJob 等）及 mywb.* sessionStorage。未清 DSH 会话、DSH 登录凭据、其他插件数据。
- 刷新后真实界面显示「激活工作台 / 尚未激活。请输入授权密钥。」（机器码 MW-6A7D-030E-364F-661C）→ 用本地创始人脚本发一张 3 天期测试授权（holder 新用户测试，plan trial-test，授权号 lic_9545c6ee，到期 2026-12-26）并激活 → 进入「先认识一下」首次设置 → 头像默认数学男 → 姓名 测试老师、九年级、数学、教材人教版、学校留空 → 点 +创建班级：九（1）班 + 测试学生甲/乙/丙（3 名占位学生）→ 滚到底点确定 → 成功进入工作台空数据首页（今日课程提示还没有课程表、最近分析0条、班级学情1个班3名学生，显示「资料已保存…」提示）→ 刷新后仍保持已登录/已设置状态。
- 实测发现并本地修复：输入框提示「如 王老师」，但首页问候、保存 toast、侧栏把姓名一律再加“ 老师”，输入“测试老师”时显示“测试老师 老师”。在 client.js 新增 wbTeacherLabel(name)（已含“老师/教师”后缀则不重复，空值返回老师），替换 3 处拼接；F5 后首页实际显示「晚上好，测试老师」和侧栏「测试老师」。此补丁只在本地，未上传；GitHub v2.4.4 仍为旧显示。待下一版（2.4.5）或用户同意后上传。
- 当前状态：真实用户数据已清除；工作区 teaching/my-workbench 由新用户流程重新创建，仅含合成的测试老师/九（1）班/3 名测试学生、3天测试授权和重新生成的技能缓存等。旧授权已随清空删除，不可恢复。

## 三十二、2026-12-23 新用户「导入课表」崩溃（本地已修，未上传）
- 现象（用户截图）：点「导入课表」后工作台出错，React error #310（rendered more hooks than during previous render / 渲染时 Hook 数量变化）；栈指向 CourseTablePanel 的 useEffect（当时编译后的 4097 行）。
- 根因：31 节给「未保存修改」加的两个 useEffect 放在了 CourseTablePanel 的早退之后（`if (data === undefined) return loading`、`if (data === null && !draft) return 新建向导`）。第一次 render 是 data undefined 的早退，不执行这两个 hook；异步加载 / 导入完成后再 render 才执行，Hook 数量不同，React 抛 #310。
- 修复1（Hook 顺序）：把 timetableDirty 计算和两个 useEffect 移到所有条件 return 之前（data 未加载时 dirty=false 照常调用），原位置只保留 const d / 表体。静态检查：Component 内 hookPos<early data===undefined<data===null 分支。
- 顺带发现的同路径第二堵：新用户没有课表时，data=null、draft=null；从「新建课程表」的「从文件导入」读到 CSV 后只 setImportRows，早退分支仍返回向导，识别结果和预检界面不出现（v2.4.4 原代码也没真正把首张课表导入走通）。现在 handleImport 在 setImportRows 前调用 ensureImportDraft()：draft 为空则先给空草稿 {weekdays:[1..5], periods:[], courses:[]} 并进入编辑；applyImport 不再因 dd.periods 为 null 崩。另外 draft 有值而 data 尚未落盘时 timetableDirty 直接为 true，首次生成/导入的未保存草稿也会提示。
- 实测（合成新用户 测试老师 / 九（1）班 / 3 占位学生）：F5 → 工作台 → 首页「导入课程表 →」→ 新建课程表页正常显示（不再 #310）→ 从文件导入 _tmp_timetable_import.csv（7 行）→ 出现识别结果文本框、预检「上课日 7 天；正课4节（上午4、下午0）；早读1行；晚自习1行（不计正课）」与确认按钮 → 点确认 → 生成 32 门课，7 天列/6 行节次正确 → 保存（提示已保存 19:22，首页今日课程已同步）→ 回到工作台首页，今日课程显示 4 节（07:10 早读、08:00、08:50 已上，18:30 正在上课），无崩溃、无未保存标记。临时 CSV 已删除。
- 状态：两个修复只在本地 client.js；**v2.4.4 已发布代码仍含 #310 段后 Hook 缺陷**，需要经用户同意后升 2.4.5 上传；此前 v2.4.4 的 release 内容不包含这个补丁。
## 三十三、2026-12-24 v2.4.5 自动更新后插件消失 → 下载完成只提示，用户确认后再重启安装

- 现场：v2.4.5 的「下载最新版」下载完成后，旧流程在同一进程里直接 `pluginManager.removeBundle('my-workbench')` 再 `installBundle(tgz)`。removeBundle 的 HMR 重载先把旧插件卸掉；尚未完成 install 时工作台入口消失（配置里 bundle / dependency 也被移除）。本机用于开发的 profile 是 `my-workbench: link:D:/DeepSeek_workspace/my-workbench`，pnpm remove 还清掉了被链接的源码目录；随后从 `release/github-repo` 恢复 v2.4.5 源码并把 profile 的 my-workbench 依赖/bundle 选择补回，HMR 后入口恢复。`.auto-update.json` 残留 `state:'installing'` 是旧流程被打断的证据。
- 用户要求的新体验：点下载 → 只下载并显示进度 → 显示「下载已完成」→ 显示「是否自动重启 DSH 进行安装」→ 用户点击确认后 DSH 自动重启安装并刷新显示。不再下载完就自动卸载旧版。
- 新流程（本地 v2.4.6）：`wbAutoUpdateRun` 下载校验成功后只写 `state:'downloaded'`（message 下载已完成），缓存命中同样直接到 downloaded，不调用任何插件管理器；新增 `POST /my-workbench/api/update/auto/restart`（在 licenseExempt 中），仅当 state=downloaded 且文件存在、SHA-256 与下载记录一致时才接受。前端 UpdateBlockPage 在 downloaded 状态显示「下载已完成」与「是否自动重启 DSH 进行安装？」，只有用户点「自动重启 DSH 并安装」才 POST；另有「暂不安装」，旧版继续运行。
- 确认后（新文件 `restart-helper.mjs`，已加入 package.json files）：后端把 tgz/version/profile/DSH 运行时路径交给独立 Electron-as-Node 助手（detached + unref），先让 HTTP 响应回到界面，约 1.4s 后结束 DSH main/host；等所有 DeepSeek Harness 进程退出后，助手才用 DSH 自己的 `runCli({ manageDesktopProfile: true, packageManager })` 走 `dsh plugin --profile desktop add <tgz>`（普通 CLI 会以“desktop profile 由 Electron 独占”拒绝，已实测；必须传 manageDesktopProfile 与托管 pnpm）。CLI 自动把新 bundle 写进 profile 的 bundles；助手补删旧别名选择，确认安装版本，写 done/error 状态，然后重新启动 DSH 原 exe。若安装失败，旧版未卸载，下一次启动仍能通过旧的 UpdateBlockPage 显示错误并重试。
- 兼容：旧 v2.4.5 旧代码本身仍会在下载后自动 remove，所以这次修复必须先手动装一次 v2.4.6（或更新）；从这个版本起后续更新才走“下载完成 → 确认 → 自动重启安装”。
- 回归：`test/update-restart-flow.mjs` 13 项全部 PASS（下载只到 downloaded、不出现 installing 或 remove/install 调用、SHA 门、页文案与按钮、助手走管理通道）；`test/restart-flow-behavior.mjs` 8 项 ALL PASS（真实 `wbAutoUpdateRun` + stub GitHub 慢流 → downloaded/下载已完成/100%/sha/文件存在/未宣称安装完成；非 Desktop 环境下 restart 被安全拒绝，不误杀）；`test/update-gate.mjs` ALL PASS；node --check（index/client/helper）PASS。
- 隔离实测：把 v2.4.5 tgz 装到临时 DSH_HOME；直接 `dsh plugin ...` 因 desktop 归 Electron 管被拒，改用 `runCli({manageDesktopProfile:true, packageManager})` 成功（version 2.4.5，profile bundle 自动出现）；临时目录与测试 wrapper 已删除。**另：失败自动更新还导致 teaching/my-workbench 的 .vault-key.json 不见了**（data.json/course-table/data.json 还在但读不了）。主密钥是首次保存时随机生成并由本机 Windows DPAPI 封装的，不能从机器码或授权密钥推导，回收站也没有副本；因此保留原文件为 data.unreadable-20261224.json 后用空数据重建。授权文件（C:/Users/87954/.my-workbench/license.json）仍在；F5 后工作台恢复显示（可用、0 班/0 学生，旧合成测试班级数据没能解密）。这一步是恢复被更新损坏的数据，不是修复流程回归。
- 状态：v2.4.6 已于 2026-12-24 发布（main 852781f6f54b；Release 495500197；2.4.6 tgz 976,984 B，SHA-256 ed05c9a0a2ca68924ea49d0ddf5dcd779ab7eff85849719ea24e7c59ee1a6288）。

## 三十四、2026-12-24 v2.4.6 重启安装失败、重启没窗口 → v2.4.7 修复

- 用户实点 v2.4.6「自动重启 DSH 并安装」后：DSH 被关闭，但等了约 2 分钟没有自己打开；手动打开后侧栏无 HDS 教师工作台，插件页显示 hds-teacher-workbench「异常/包不可用」、my-workbench「未运行/包不可用」。
- 日志证据：`.auto-update.restart.log`：02:03:28 helper 启动，02:03:33「all DSH processes exited: true」，02:03:33 开始 run DSH plugin add，02:05:40 退出 1（dsh plugin add failed with exit 1），随后「relaunch requested」；`.auto-update.json` state=error。Profile package.json 在 02:03:36 被 pnpm 改过，多了 `hds-teacher-workbench:file:...2.4.6.tgz`，同时 `my-workbench:link:...` 的源码目录再次只剩 test/__pycache__；bundles 仍只有 my-workbench，没有 hds-teacher-workbench。
- 根因 1（重启不出窗口）：helper 本身是用 `ELECTRON_RUN_AS_NODE=1` 的 Electron-as-Node 启动的；最后 `spawn(job.exe, [])` 原样继承了该 env，于是所谓重启只是在跑 Node，没启动 DSH 桌面。**修复：重新启动前复制 env 并 `delete relaunchEnv.ELECTRON_RUN_AS_NODE`，再 spawn 原 exe；log 记 pid。**
- 根因 2（安装失败并删源码）：本机开发 profile 的旧包名是 `my-workbench`，依赖是 `link:D:/DeepSeek_workspace/my-workbench`。helper 用 DSH CLI `plugin add` 新 tgz（包名 hds-teacher-workbench）时，pnpm 先处理同名/链接冲突，2 分钟后退出 1；离开的 node_modules 两个链接都仍指向已空源码目录。**修复：runCli 前如果 job.bundleName !== 'hds-teacher-workbench'（旧别名），先只把旧别名的依赖条目和 bundle 选择从 profile 删除、记下 readlink 目标、`unlinkSync` 只删 node_modules 的 junction（不删源码），并清掉无依赖的孤儿 canonical 链接；随后 dsh plugin add。成功后 CLI 写入 canonical 依赖和启用选择，源码完整保留。失败时写回原始 package.json/pnpm-lock 快照并重建原 junction，旧版还能继续启动。**
- 恢复现场：release/github-repo 已是 v2.4.6，复制回 my-workbench；profile 去掉坏掉的 canonical 重复依赖，保留 my-workbench link，刷新插件页并关/开 my-workbench 开关（UI 走正常 setup/load）→ 侧栏和 wb_* 工具恢复。未动数据。
- 验证：新 `test/update-restart-flow.mjs` 增加 3 条静态守门（重开前 delete ELECTRON_RUN_AS_NODE；别名只 unlink junction + 保留源码；失败写回 manifest/lock/重连 junction）全部 PASS；在临时 DSH_HOME + 模拟 profile 中实跑修正后的 helper（simulate=true 跳过杀进程/重启）：alias my-workbench link → canonical 2.4.6 成功，源码保留、state done；再构造版本不匹配失败，manifest 与原 junction 完整还原、state error，源码仍在。旧 update-gate / behavior 测试再跑通过；ESLint 0；node --check 0。
- 状态：本地 v2.4.7，等上传/发布（v2.4.6 已发布且带上述缺陷）。


## 三十五、2026-12-24 v2.4.8 首次必建班级、任教班过滤、多班对比老师与生成报告
- 课表导入识别预检改为「提醒不拦路」：逐条列出缺时间的实际行号和内容；确认按钮在只有提醒时可点，并提供「跳过 N 个问题行，导入其余」（只跳过时间不完整的行，连续重排节次，不瞎补时间）。
- 首次设置必须至少创建 1 个任教班级，否则不能保存进入工作台。
- 个人资料「任教班级」默认只显示用户创建/勾选的任教班；成绩分析自动带入的班级折叠在「显示成绩导入的其他班级」中。
- 多班对比移除顶部考试下拉框；保留「选择考试」「导入四率表」和「同步成绩」。
- 成绩包内含四率表时，自动从当前学科的表里读取「任课教师」，在对比表的班级后显示；修复四率解析器的转义错误以及 normalize 丢 class.teacher/fourrateSeen 的持久化问题。
- 多班对比恢复「生成质量分析报告 PPT」按钮：使用整年级小题得分表生成 Word / Excel / PPT，输出后可打开或下载。

- v2.4.8 已发布（2026-12-24 05:08:33Z）：GitHub main `a3b88d052be7b17564fa0f7f96633d30df0c4ad6`（源码提交 26402e9 + 脚本提交 a3b88d0）；Release id 495649571，Latest；版本包 990200 字节，sha256 b6988c2f…ce9a9。自动别名 workflow run 51515033475 success，两个附件 digest 一致。
- 市场：既有 PR #25681 已由 fkysly 于 2026-12-23 合并（merge commit 4be87538…），市场条目改为 latest/download 固定别名。实测市场安装链接下载的 tgz sha256 与 v2.4.8 一致；官方市场页 README 文字快照的 2.4.1 只是页面缓存滞后，安装包已自动跟到最新。


## 三十六、2026-12-24 v2.4.9 错题重组后台生成不锁页面、新装侧栏入口清单修复
- 错题重组改为服务端后台任务：`analysis/retest` 立刻返回 jobId，Python 排版与 PowerShell 导出 PDF 全部异步子进程；新增 `analysis/retest/status` 轮询。移除全屏 PageFlip 遮罩；提交后弹窗关闭，原页面/其它页面都能继续点，任务完成后 reload 数据并用 toast 通知，失败会报原因。
- 每次完成重读最新 data 后再追加 retestPapers，避免覆盖后台使用期间的新修改；同一分钟多个任务的输出目录加随机后缀防碰撞。
- 新装侧栏不显示：package.json 的 dsh.client 缺少 `immediately: true`，不是 stage-one 预加载 row，全新安装后客户端 factory 不会在首屏启动（开发环境 HMR 掩盖了此问题）。已按当前 DSH UI 插件模板补上。

- 课程表左侧节次：编辑模式可把节次名称改成任意文字（如「第2节」「晚自习」）；删除一节后立即按开始时间排序、重排 index，并把自动编号「第N节」连续重编，早读/晚自习等自定义名称保留。

## 三十七、2026-12-24 v2.5.0 成绩分析多学科支持（按七天账号考试学科）

### 根因
- 成绩分析整条链路把「数学」写死：`qitian-sheets` 取分/取答题卡 `km:'数学'`、`analysis/items` 的 `km`、`analysis/rebuild-run` 找报表 `--subject 数学`、`load_qitian.py` 默认 150 满分配套、`build_report.py` 标题/页脚/校排名列固定数学、`build_grade_report.py` 标题与 150 阈值固定数学；多班对比按考试名归组不区分学科，同名不同学科会混/覆盖。
- 实测 7 天网页 `fx/User/Info` 只返回姓名、学校、角色，没有任教学科字段；考试列表每场 `PublishKms` 是全校已发布学科（不是该教师个人学科）。
- 进一步实测教师 App 接口 `https://teacherapi.7net.cc/api/User/GetUserInfo`（先用同账号密码 AES 登录 `/api/User/Login` 拿 token）返回 `data.teaching.subject`（本机账号=数学）、`gradeName`（九年级）、教材版本、学校；已在 `qitian.mjs` 新增 `fetchQitianTeacherProfile`。该接口无任教班级名单，故班级仍由所选考试/上传包确定。

### 修复
- 新增 `wbNormSubject` / `wbExamSubjects` / `wbResolveSubject`：用户明确选择 > 上次选择 > 7天教师账号任教学科（若本次考试发布）> 教师资料学科（若本次考试发布）> 考试发布学科 > 资料学科 > 数学；所有入口校验所选学科在本次考试 `PublishKms` 内，并给出可选列表。
- 登录/考试列表/状态接口会取并保存 `qitian.teachingSubject/teachingGrade/teachingTextbook/teachingSchool`；成绩分析界面首次默认用账号任教学科，考前可在「本次分析学科」手动选择英语/物理等；旧账号在首次读取考试列表时自动补取。
- 分析主界面增加「本次分析学科」下拉：选择考试后自动读取该场 `PublishKms` 并在列表中展示；下载答题卡、补小题得分、提交分析、恢复结果全部带 `subject`。`qitian-sheets` 按学科取分/取答题卡、按学科命名答题卡、缓存按学科隔离；`analysis/items` 按学科取小题统计。
- `analysis/rebuild-inner`：从成绩包文件名自动识别实际学科（`find_class_reports --list-classes`），用户选择的学科不在包里时提示可选学科而不是错配；找报表/解析分数都传 `--subject`；报告输出 `{学科}成绩诊断报告.docx` / `{学科}成绩诊断数据.xlsx`；`analysis-meta.json` 记录 subject/docx/xlsx 供恢复和同步。
- 同名考试不同学科在 `analyses`、`data.exams`、多班对比分组中按 subject 隔离，互不覆盖；`/analysis/latest` 接收 subject，切学科恢复不会串。
- 多班对比页新增「对比学科」选择，导入考试弹窗可选导入学科；`compare/sync` 校验学科、按 `PublishKms` 解析、从试卷题目分值合计确定满分（取不到才 150），自动同步也保留 subject/full。
- 脚本：`load_qitian.py` `--full-score` 默认改为自动按各题分值合计（英语120/物理等不再误报 120 vs 150）；`diagnose.py` 非数学使用中性归因/建议，无考点表时按「第N题」逐题诊断；`build_report.py` 标题/页脚/校排名列/班级解析/对比口径按 subject 动态，及格/优秀/高优阈值用真实满分（英语120→72/96/108）；`build_grade_report.py` 标题/汇报人/满分/阈值/PPT 表格按 subject 和真实满分动态，并修复小样本偏度/峰度为 None 时 PPT 崩溃。
- 非数学学科阶段性边界：本次支持成绩统计+逐题诊断 Word/Excel 与整年级报告；数学专属的错题库、同构变式、补弱练习、重测卷对非数学学科跳过并如实说明。

### 验证
- 静态回归 `test/multi-subject.mjs` ALL PASS；`node --check`、ESLint 0。
- 真实英语成绩包（2026109 九年级第一次月考，九7班，45人，71题，满分120）经隔离宿主 `/analysis/rebuild-run`：英语学科识别、报表定位、成绩解析、诊断、Word/Excel 生成（`英语成绩诊断报告.docx`/`英语成绩诊断数据.xlsx`）、自动同步 `exams.subject=英语 full=120`、按数学查询不串记录、非数学跳过数学练习，全部 PASS（`test/multi-subject-e2e.mjs`）。
- 真实英语 Word/Excel：标题/页脚为英语，无「数学」，阈值 72/96/108，无 150 误报警告；数学对照仍保留 90/120/135 与原数学文案。
- 真实整年级英语报告（Word/Excel/PPT）生成成功：标题「初中英语质量分析」，满分 120、阈值 72，无数学字样。


## 三十八、2026-12-24 v2.5.1 安装/启动即准备运行环境 + 成绩分析全后台无新会话

### 根因
- `ensureBundledSkills` 原先只在目标目录不存在时复制一次：工作区已有旧技能时，插件升级后的新脚本永不生效（英语多学科脚本可能仍是旧版）。
- 运行依赖靠第一功能触发才装：`ensureRapidOcrLibs` 只装 rapidocr 且同步阻塞，PyMuPDF（`fitz`）不在其安装列表；`lesson-template.docx` 未打入 npm 包（首次教案才从 GitHub 下载）；其它 Python 包也未统一自检。
- 成绩分析仍保留多条 `handoff(ctx,...)` → `sessionController.create()/prompt()` 路径：数学变式直接模型失败会回退开新会话；旧的 `qitian/import`、`runSkillChain` 考点标注也会开新会话，导致会话列表出现新对话并可能触发权限/追问。

### 修复
- 新 `wbRunBootstrapInner/wbStartBootstrap/wbEnsureRuntimeReady`：插件每次 apply（安装/更新/启动）后 800ms 起在后台自动执行，不阻塞、不弹窗：
  1. `ensureBundledSkills` 改为逐文件 SHA-256 增量同步（含新增/修改脚本），旧工作区立即拿到最新多学科脚本；
  2. `lesson-template.docx` 重新纳入 package.json files（2.6MB，SHA 校验通过），并预置；缺包时仍回退原有下载；
  3. 用当前 DSH Python 探测 `docx/openpyxl/pptx/lxml/PIL/numpy/fitz/requests/rapidocr_onnxruntime`，缺哪个就 `pip install --target <工作区>/pylibs` 装哪个，默认源失败自动试清华镜像；状态写 `.runtime-status.json`。
- `publicData.runtime` 与 `GET /api/runtime/status` 暴露状态；前端安装后顶部显示「首次安装：后台正在自动准备运行环境」进度条，轮询到 ready/error 后刷新并提示一次；不会调用任何会话/审批。
- `analysis/rebuild-run` 在后台任务开头 `await wbEnsureRuntimeReady(root())`：若安装后后台依赖未完成，先等它，仍不阻塞页面、不新开会话。
- 彻底移除成绩分析路径自动开会话：
  - `launchVariants`/`ensureVariants` 只走无头 `llm.stream` 直接生成变式；无可用模型则 skip 并提示，缺漏则 fail 保留已生成内容；不再 `startVariantPart` / session fallback；
  - 旧 `qitian/import` 直接返回停用提示（不会开新对话；UI 已不调用它）；
  - 旧 `runSkillChain` 考点标注 handoff 删除；
  - `handoff` 函数保留但不被任何功能调用；系统提示词也删除「会开新会话」描述。
- `ensureRapidOcrLibs` 的同步兜底升级为同时安装 `rapidocr_onnxruntime` + `PyMuPDF`，并避开启动后台安装期间的并发写。
- 版本 2.5.1；skill VERSION 0.27.2；README 增补「自动环境准备」说明。

### 验证
- `node --check index.js/client.js/qitian.mjs`、ESLint 0。
- 代码级 `await handoff(` 调用 0 个；`startVariantPart` 与 session fallback 已删除；`qitian/import` 与旧 topic handoff 不再创建会话。
- 新 `test/bootstrap-and-headless.mjs`：在带真实 pylibs 的隔离工作区 apply 插件后 runtime 自动到 ready、技能被增量同步（旧脚本被覆盖）、模板预置成功、不调用 sessionController.create/prompt；真实英语成绩包 e2e 仍通过（不依赖 session）；现有 flow/timetable/retest/multi-subject 回归全部通过。


## 三十九、2026-12-24 v2.5.2 新班级答题卡预览丢失修复、错题库彻底删除、诊断表排版

### 根因
- v2.5.0 为了多学科同一天不重名，把答题卡命名改为 `sheet-<学科>-<姓名>.jpg`；但 `runRebuildInner` 把图片整理到 `sheets/<学号>_<姓名>/p01.jpg` 时仍按旧名解析，得到的是 `sheets/数学-薛昭懿`。`build_report.py` 只认 `^\d+_`，于是 45 张答题卡缩略图/查看原图全部不匹配（页面显示「已取到答题卡 45/45」但预览/原图空白）。
- 同时整理答题卡时用的 `globalThis.__wbStuMap` 是跨分析全局缓存：上午九（6）班写入后，新班九（7）班复用旧映射，新班姓名查不到学号。
- 错题库删除此前只 `data.errorBank.filter` 掉一条记录，没有删 `错题库/.../题目/第N题.json/.png` 与 index.json/index.md；之后自动同步重新扫描文件时会把题目加回来。另外 `actions.mutate` 在服务端 `ok:false` 时仍提示成功并关闭弹窗，导致用户以为点了没删掉。
- 诊断总表 14 列在常见窗口宽度下按旧算法宽约 1205px，超过容器 ~1090px，右侧「查看原图」被挤到横向滚动外；答题卡缩略图 maxHeight 190px 行高过大；表头 `\n` 让列名多行。

### 修复
- `runRebuildInner` 答题卡整理：新增 `stuMap0` 按本次 `diagnosis.json` 现算学生名→学号（不再用全局缓存）；从下载名剥离 `sheet-` 和 `学科-` 前缀（兼容旧 `sheet-姓名.jpg`）；再生成 `sheets/<学号>_<姓名>/p01.jpg`；同一目录重跑前先清空旧 `sheets`。
- 历史坏数据自愈：`wbRepairAnswerSheetDirs` 将 `sheets` 下 `学科-姓名` 幂等改名 `学号_姓名`；`wbRebuildReportForDir` 重跑 `build_report.py`（带学校排名、练习清单、上次对比、答题卡目录）并删除旧的 `_insight_dump.json`；`wbRepairAllAnswerSheets` 在启动自检时自动扫描修复；`/api/class/insight` 与 `/api/analysis/file` 读取前也调用兜底。本机旧分析已修复 45 人并重建，Excel 现有 45 张缩略图、90 个超链接（预览+原图）。
- 错题库删除：新增 `wbDeleteBankCardFiles`，删除题目 JSON、同目录题目 PNG、错题库内的相关图片，并更新该考试 `index.json`（items/count）与 `index.md`；`bank/delete` 返回真实 ok/removed/filesDeleted/indexUpdated，并在删除后重建总索引；前端 await 结果、失败明确报错不关闭弹窗、成功提示「卡片记录与题库文件已清理」。删除文件后自动同步不再能扫描到该题，已删题不会复活。
- 诊断总表排版：列宽改为按列用途紧凑计算（姓名/学情/数字/答题卡预览 88/查看原图 68/长文本 155/Word 58），常见容器 1090px 下总宽约 1088px 一屏显示；表头换行合并（查看原图去掉辅助文字）；单元格内边距略紧；缩略图 maxHeight 190→96px，行高更紧凑。
- 版本 2.5.2；README 更新版本号与错题删除说明。

### 验证
- 真实旧分析 `20261224-1520-九年级7班`：45 个 `sheets/学号_姓名` 全部转换；重建后的 `数学成绩诊断数据.xlsx` 答题卡表 45 张图、诊断总表 45 张缩略图 + 90 个超链接，D 列嵌入图、E 列查看原图；重新生成的 `_insight_dump.json` images=45、links=90。
- 新增 `test/sheet-repair-and-bank-delete.mjs` ALL PASS：旧目录→学号_姓名 修复与幂等；错题删除移除记录、JSON、PNG、index.json/index.md，重新拉 data 不复活，重复删除明确失败，无会话创建。
- 新增/原有回归全通过（bootstrap/headless、flow-fixes、timetable、retest、multi-subject、period-edit），ESLint 0。


## 四十、2026-12-24 v2.5.3 去除同步时间徽标、班级命名统一、整年级报告只做本年级、PPT 学校模板化

### 用户反馈
- 班级学情顶部「已自动同步 · 09:02」时间不对，要求去掉。
- 用户创建的班级与最近分析/报告显示不一：既有「九（6）」，又有「九年级7班」，报告里又写成「九8班」，要求统一或强制统一命名格式。
- 整年级质量报告只分析用户所在年级，不跨年级、不混其他年级分析。
- 整年级报告 PPT 改用用户提供的学校模板图（校徽+底部彩色条+右下日期/学校/汇报人），调整布局和视觉。

### 实现
- 已自动同步：删掉报告头部与个人练习头部的「已自动同步 · 时:分」徽标；保留数据自动刷新与「无需手动刷新」说明，不改分析记录时间。
- 班级命名：新增 `wbCanonicalClassName`，把「九年级7班 / 九(7) / 九7班 / 九（7） / 初一九班」等统一成「九（7）班」（小学/初中年级简称，高中「高一（2）班」）；`classes/save` 强制该格式，不合格式给出明确提示；等同写法已存在则拒绝重复创建，绝不覆盖原班名单。新增 `wbNormalizeAllClassNames` 幂等迁移：所有旧班名→规范名，按 classId/className 同步 analyses、exams、errorBank、studentProfiles、retestPapers、analysisRunning、analysisSync、profile.classes 与课程表；`/api/data` 与启动 bootstrap 自动执行。本机 8 个班已全部迁到「九（1）班…九（8）班」，旧「九（6）」→「九（6）班」。
- 整年级报告只做本年级：新增 `wbResolveUserGrade`：显式年级/班级 → profile.grade → 任教班级（仅同一年级时）→ 考试名 → 全部班级（仅同一年级时），否则拒绝；`grade-reports/generate` 在 prepare 的 `--grades`、scoreFiles 过滤、builder 的 `--grades` 三处都限制；前端一并发送 profile.grade 与所选学科/考试。报告脚本去掉「三个年级」「七/八/九年级」「七年级偏易…八年级、九年级」等硬编码，改为数据驱动。
- 报告班级名统一：build_grade_report.py 增加 `pretty_class`，把数据里的「九年级8班 / 九8班」统一成「九（8）班」；Word/Excel/PPT 一致；历史快照同样处理。
- 学校背景 PPT：新增技能 assets `grade-report-bg.png`（用户提供原图，960×540）与 `grade-report-bg-content.png`（同款背景，擦掉只属于封面的右下日期/学校/汇报人，正文页用）；由 `_add_school_bg` 铺满每页（封面原图）。标题右移到 2.62in 避开左上校徽；页码移到右上角；去掉顶部色条；页面结构：单年级总览改为 6 张 KPI 卡（参考人数/均分/及格率/优秀率/低分率/最高最低）+ 三率横向条形图 + 年级画像；分数段改为单年级 5 段柱图；无上次数据时不再生成空的「与上次对比」页；试卷质量页按数据行数收紧上下位置；修正「全年」→「全年级」。封面主标题只显示考试名避免换行压副标题，副标题含「数学质量分析」。
- 实际重新生成两份整年级报告（2026.10.9 第一次月考、2026.11.26 期中），输出新文件名 `质量分析报告-九年级.*`，PPT 13 页、每页 1 张背景；全文无七/八年级、无「三个年级」、无旧班名；班级统一「九（8）班」。渲染检查封面、总览、分数段、试卷质量、各班对比、教学建议页；修复了初版标题压校徽、封面标题换行、空对比页、分数段单柱过大等问题。

### 验证
- 新增 `test/naming-grade-ppt.mjs` ALL PASS：命名解析、等价重复拒绝不覆盖名单、非规范名拒绝、真实 8 班迁移、单年级解析/跨年级不乱猜、无同步徽标、背景资源与脚本、单年级三处过滤、无多年级硬编码、无新会话。
- 更新 `flow-fixes.mjs` / `student-info.mjs` / `student-overview.mjs` 期望为规范班名后通过；bootstrap、sheet-repair/bank-delete、retest、multi-subject 等回归继续通过；ESLint 通过。


## 四十一、2026-12-24 v2.5.4 工具层同步兼容统一班名

- v2.5.3 强制规范班名后，`wb_save_class`/`wb_exam_save`/`wb_bank_save`/`wb_save_timetable`/`wb_add_lesson` 等工具若仍收到「九(7)班」旧写法会找不到规范班 `九（7）班`。新增 `wbFindClassByName`（精确名→规范名→sameClass→包含匹配），以上工具全部改用；`wb_save_class` 也强制规范班名并拒绝不合格式名称。
- 旧写法仍能调用工具操作正确班级；新测试 `naming-grade-ppt.mjs` 增加工具兼容断言，全部通过；ESLint 通过。
- 版本 2.5.4。


## 四十二、2026-12-24 v2.6.0 新用户英语分析失败修复 + 英语专家级产物

### 根因（新用户英语成绩分析：重复要原卷、分析没有结果/无产物）
- runRebuildInner 的 paperFiles = isMathSubject ? ... : [] 之后还有 if (!paperFiles.length) for (allP) if (pdf|docx) paperFiles.push(x)：英语用户已经把原卷/答案 PDF 喂进来时，反而被重新当作数学原卷，进入 ensureRapidOcrLibs → pdf_split/pdf_ocr_split → build_error_bank → variants → build_student_practice 数学流水线。
- 英语没有原题卡/数学变式，weakOk 不成立，而 practiceOptional = !paperFiles.length 因为 paperFiles 非空变成 false；allOk = okRep && (weakOk || practiceOptional) 失败 → 分析记录 failed；即使报告已写出也被判失败。
- normalize() 丢掉了 analysisRunning.subject 与 lastAnalysisError：英语后台任务运行时 /analysis/latest?subject=英语 识别不到 running；随即 fallback 目录扫描不按学科，把该班旧的数学分析当英语结果返回；客户端等 8 轮后显示“分析没有产生结果（可能被中断或出错）”，真实错误永远看不到。
- 主拖拽区 upload() 把所有文件都用 kind:'report' 上传，advanceMat 又只看 files[].kind === 'paper'/'answer'，所以即使用户已传原卷/答案，仍会弹“有没有原卷/答案”两次框；非数学还无条件问这两个可选项。
- 首次安装时 runRebuildInner 等全部依赖（含 PyMuPDF/rapidocr 重包）装完才开始，安装慢时英语报告被拖住，页面只看到 PyMuPDF 安装横幅和失败。

### 修复
- 数学原卷/裁题/错题库/变式/补弱练习严格只在 isMathSubject 内运行；非数学 paperFiles 永远为空，不再因附带 PDF 触发数学流水线。
- normalize 保留 analysisRunning.subject 与 lastAnalysisError（含 subject/steps）；/analysis/latest 的目录兜底按 analysis-meta.json / scores.json 学科过滤；本次错误时间晚于旧分析时优先返回真实错误；rebuild-run 错误记录带 subject。
- 上传自动分类：服务端与前端 guessUploadKind 识别原卷/答案 PDF（xlsx/zip 永远 report；zip 解出的 PDF 也分类）；主拖拽区已传的原卷/答案直接进入 files；英语等非数学点「开始分析」直接开跑，不再问可选的“有没有原卷/答案”；成功后清空附加材料。
- 运行效率：新增 wbEnsureCoreAnalysisReady，只等 Word/Excel/图片核心库（docx/openpyxl/PIL/lxml）；OCR/PDF 重包后台继续装；仅数学在裁题前等全量 runtime。bootstrap 每装好一个包就从 missing 移除；wbEnsureRuntimeReady 对同进程已结束的失败不再无限重试。
- 英语专家分析（新增 english_expert.py）：按 120 分常见结构识别 8 个板块（听力理解 1–15、听力填空 16–20、单项选择 21–35、完形填空 36–55、阅读理解 56–72、任务型阅读 73–75、词汇运用 76–80、书面表达 81），计算每板块班均/得分率/零分/失分/优先级/重点题；为失分最重板块生成高频考点 + 本班证据 + 专项训练；4 周提分行动；按高优/优秀/及格/待提升分层；逐生薄弱板块与下一步；有原卷 PDF 文本时补试卷高频复现词与书面表达题面。
- 英语题号→板块映射另写 english_topics.json，重跑 diagnose 后学生薄弱知识点/失分题从“第N题”变为“听力填空/书面表达”等英语板块；build_report.py 在英语报告追加「八、英语学科专家提分建议」（板块表、高频考点表、四周行动、分层名单、复现词），Excel 追加 6 张英语专项表；数学报告不变。

### 验证
- 新增 test/english-flow-fixes.mjs ALL PASS：主拖拽区 PDF 自动归 paper/answer、xlsx 不误判、前端分类/非数学免问/成功后清空、英语查询不被旧数学冒充、真实失败原因可见、analysisRunning.subject 持久化。
- test/multi-subject-e2e.mjs 已扩展为附带原卷+答案 PDF 的真实英语成绩包：之前会进数学流水线失败；修复后英语 8 板块、18 条高频考点、45 人分层/下一步、4 周行动全部生成，步骤 reports:done,scores:done,diagnose:done,english:done,practice:skip,report:done,variants:skip,sync:done 无失败，报告有效。
- 英语报告渲染检查：Word 13 页，末尾专家页板块表/高频考点表/四周行动/分层建议均未溢出版面；Excel 表含 诊断总表、学情变化说明、小题得分矩阵、知识点得分率、班级统计、英语板块得分、英语高频考点、英语分层提升、英语学生提升、英语四周行动。
- 全回归：english-flow-fixes、multi-subject-e2e、naming-grade-ppt、bootstrap-and-headless、flow-fixes、student-info、sheet-repair-and-bank-delete、retest-background、multi-subject、timetable 全部通过；ESLint 0、Python compile 0。
- 版本 2.6.0；技能版本 0.29.0。


## 四十三、2026-12-24 v2.7.0 本地开发版（未上传、未发布）多学科专家分析 + 所有者私有运营面板

> 重要：上一轮 v2.6.0 未先征得所有者同意就上传了源码/Release 并更新了市场元数据。自本轮起，任何打包上传、Release、市场信息更新都必须先得到所有者明确同意；本版只做本地代码与本地验证，未执行任何上传/发布。

### 多学科专家分析（语文/英语/物理/化学/道法/历史）
- 新增通用 subject_expert.py：按学科配置生成板块（语文：积累与运用、阅读与鉴赏、古诗文阅读、写作；物理：基础填空、单项选择、实验探究、综合计算；化学：单项选择、填空与简答、实验探究、化学计算；道法：单项选择、情境简答、材料分析、实践探究；历史：单项选择、识图与列举、材料解析、探究与综合；英语保持 8 板块）。
- 每个板块输出班均、得分率、零分、合计失分、优先级、重点题、专项训练；失分最重板块生成高频考点+本班证据+训练动作；4 周提分行动；高优/优秀/及格/待提升分层；逐生薄弱板块、主要失分题、下一步。
- subject_topics.json 回灌 diagnose，学生薄弱点/失分题显示为学科板块；build_report 自动读取 subject_expert.json，Word 追加「八、<学科>学科专家提分建议」，Excel 追加 <学科>板块得分/高频考点/分层提升/学生提升/四周行动（英语另有高频词）。数学报告与数学流程不变；英语兼容别名 english_expert.json / english_expert.py（改为通用脚本的兼容入口）。
- 通用兜底：未配置的学科（如生物/地理）自动按“选择题/非选择题”两组生成专家建议；仍会生成通用 Word/Excel。
- runRebuildInner 对所有非数学学科调用 subject_expert.py，并用 subject_topics.json 重跑 diagnose；不再只对英语生效。

### 多学科成绩正确性修复
- load_qitian.py 的题号正则由「一.(数字)」扩展为「一.(数字[.数字...][-数字])」：修复语文 1.1/1.2/15.1/15.2/17.1/17.2、化学 16.1/16.2、道法 14.1/15.2/16.3/17.3、历史 17.1/18.1/19.1 等小问解析失败；修复前语文只识别 12 项合计 48 分、化学 34/43、政治 30/80、历史 36/70；修复后分别 24 项/150、18 项/43、23 项/80、25 项/70。物理 5 组「1-2…9-10」合并计分按块保留，合计 70。
- runRebuildInner 分析目录名由 YYYYMMDD-HHMM-班级 改为 YYYYMMDD-HHMMSS-班级：同一分钟内连续分析语文/物理/化学/道法/历史不再落进同一个目录互相覆盖（此前会出现物理读到语文 scores、满分 150、只剩 2 个板块的串数据）。旧目录解析仍兼容。
- 说明：政治在专家页/Excel 中按用户常用名“道法”显示；记录学科仍沿用成绩包实际名称“政治”（或道德与法治）。道法/政治/思想品德等别名共用同一套道法配置。

### 所有者私有运营面板（仅所有者本机显示）
- 本机用户目录 .my-workbench-owner.json（{owner:true,name:...}，不随包分发）为所有者标记；publicData 只在该文件存在时下发 ownerMode:true。首页 HomeView 仅 ownerMode 时请求并渲染「平台运营 · OWNER · 仅所有者可见」卡片；普通用户无入口，/api/owner/stats 返回 403，拿不到数据。
- 已安装用户：每个工作区首次启动向公开计数器（abacus.jasoncameron.dev，key Ch88A/hds-teacher-workbench-installs-v1）发 1 次匿名 hit，写入 teaching/my-workbench/.install-id，升级不重复计数；不发送姓名/学校/学生/成绩等个人数据；HDS_NO_INSTALL_STATS=1 可关闭；测试隔离区不发送。
- 下载数：/api/owner/stats 拉取 GitHub Releases，版本包下载统计 hds-teacher-workbench-<版本>.tgz（含早期 my-workbench-<版本>.tgz），固定别名 hds-teacher-workbench.tgz / my-workbench.tgz 另计；含升级/重复/自动化，不等同独立用户；页面同时显示当前版本下载。
- 诚实限制：匿名计数器是第三方公开计数器，卡片的可见性只对普通用户隐藏，懂技术的人若知道 key 仍可从服务方查到原始计数，不能承诺“绝对无法获取”；如要严格私有，需要所有者自建受鉴权后端。GitHub 下载数本身也是公开 API。README 已写明口径。

### 验证
- 新增 test/all-subjects-e2e.mjs：用真实成绩包（语文/物理/化学/政治/历史），同时附带原卷/答案 PDF，走完整后台分析；5 个学科全部通过：满分分别 150/70/43/80/70，板块 4/4/4/4/4，高频考点 18/17/18/17/16，知识点改为学科板块，步骤无失败，无新开会话。
- 英语 E2E（multi-subject-e2e）与 english-flow-fixes 继续通过；owner-stats 测试通过（普通用户 ownerMode=false、/api/owner/stats 403；所有者可读取统计与口径说明）；naming-grade-ppt / bootstrap / flow-fixes / sheet-repair / retest / multi-subject / timetable 回归通过；ESLint 0、Python compile 0。
- 本版 v2.7.0、技能 0.30.0 为本地待发布；**未执行 pack-to-GitHub、Release、市场元数据更新**，待所有者明确同意后再发布。


## 四十四、2026-12-24 v2.8.0 本地开发版（未上传、未发布）：隐私优先整改 + 全学科同类型变式/补弱练习 + 数学专家

> 仍未上传、未发布、未改市场。v2.7.0 只在本地存在过；因含第三方匿名计数心跳，已作废，待发布版本改为隐私优先的 v2.8.0。

### 隐私优先整改（重要）
- 彻底移除 v2.7.0 的第三方安装计数心跳：删除 wbInstallHeartbeat、abacus 计数器、.install-id、HDS_NO_INSTALL_STATS 相关逻辑；客户端启动后不发送任何安装/使用统计，不记录安装 ID。旧本地 .install-id 已删除。
- 所有者运营面板不再显示“已安装用户”数字，改为明确显示“独立安装用户（未采集）· 隐私优先”；只显示 GitHub Releases 下载次数（版本包与固定别名分别统计，下载≠独立用户）。GitHub 下载数由所有者本机服务端读取，普通用户无面板且 /api/owner/stats 仍 403。
- 同类型变式生成只调用当前教师账号配置的模型；提示词仅含学科、考试名、板块/题号/分值/得分率、原卷文字（若有）与考点，不发送班级名、学生姓名、学号、个人成绩、家长/教师信息。变式、专家分析、补弱练习的生成与保存均在本机；无第三方统计请求。
- 如果以后要统计独立安装用户，必须另建所有者自有的、带鉴权的统计服务，并在客户端明示告知、取得用户同意后才能启用；本版没有该功能。不能把“装了计数器”说成“绝对无法获取”。
- README 所有者面板/隐私说明已同步更新；owner-stats 测试已改为断言 installStatsEnabled=false、installs=null、代码无 abacus/wbInstallHeartbeat/.install-id。

### 全学科同类型变式 + 学生补弱练习
- 新增 index.js：subjectVariantUnits / wbSubjectVariantPrompt / wbDirectSubjectVariantPart / launchSubjectVariants / ensureSubjectVariants。按本班失分最重学科板块（最多 8 个；英语 8 板块可全覆盖），后台直接调用当前账号 LLM（不新开会话、不询问），每个板块生成 1 组同类型题组（材料+2–3 小题/选择题/写作/听力朗读稿等，自洽、不抄原题），存 subject_variants.json；失败/无模型时跳过变式，不影响报告。
- 新增 subject_practice.py：生成 practice/同类型变式题组-教师版.docx（含答案与解析）、同类型变式练习-学生版.docx、practice/个人练习/补弱练习-<姓名>.docx（按每人最薄弱最多 2 个板块组卷，含本次薄弱板块及得分率）、practice/manifest.json。英语/语文/物理/化学/道法/历史全部适用；通用学科也适用。
- 分析记录新增 variantDoc 字段，normalize 与 /analysis/latest 保留；前端在结果区增加“打开同类型变式题（教师版）”按钮，上传说明更新为全学科含专家分析与同类型变式/补弱练习；每人练习目录对非数学也有内容。
- 步骤：非数学 variants 变为“生成同类型变式”；practice 为“同类型变式题 + 分层练习”（done/skip/fail 如实标记）；无模型或无失分板块时跳过，不阻塞报告。数学仍原流程。

### 数学专家（回答“数学要不要专家”）
- 结论：需要，但数学的专家价值应落在“题型—模型—易错—规范”上；本轮已加轻量数学专家建议：按选择题/填空题/解答题三板块，输出班均、得分率、零分、失分、重点题、同类型考点、训练动作、四周行动/分层/逐生下一步；Word 数学报告增加“八、数学学科专家提分建议”，Excel 增加数学板块得分/高频考点/分层提升/学生提升/四周行动。
- 数学原错题库、同构变式、补弱练习、重测卷全部保留；数学专家不重写原知识点、不进入非数学变式题组流程。
- 后续可继续做“数学命题意图/压轴模型/易错清单”更深的专家版；本轮先保证各学科同级的专家建议与变式能力。

### 验证
- all-subjects-e2e 扩展为 6 学科（语文/英语/物理/化学/政治/历史）+ mock LLM：真实成绩包、带原卷/答案 PDF；全部通过：专家 + 同类型变式 done + 教师版/学生版文件 + 每人补弱练习 45 份 + variantDoc 路径 + 无新会话；英语 8 板块可生成（模型调用 12 次，包含多组）。英语 E2E/english-flow/owner-stats/naming/flow 等通过；数学真实数据直接验证专家三板块（选择 40 分、填空 20 分、解答 90 分）并生成报告第八部分。最终以实际回归结果为准。


## 四十五、2026-12-24 v2.9.0 本地开发版（未上传、未发布）：非数学错题库 + 同类型变式重测卷（同步）

> 仍未上传、未发布、未改市场。隐私策略沿用 v2.8.0：无安装心跳/无第三方统计；本版未新增任何客户端上报。

### 非数学学科错题库
- 新增 scripts/build_subject_bank.py：在学科专家分析/重诊断之后，按班级得分率 ≤0.70（与数学班级错题库同口径）生成 错题库/题目/第X题.json + index.json/index.md；字段：题号、板块 topic、题型、满分、class_rate、avg、失分学生（含 got/lost/姓名/总分，最多20条）、lost_students、lost_points_total、text_kind='info'、text（准确说明：题号/板块/题型/满分/得分率/零分/失分合计；明确“非数学未做原卷裁图，题干请对照原卷”，不伪造题干或图片）。
- syncAnalysisDeliverables 扩展：错题库按“班级+考试+学科”覆盖，不串科；非数学无错题时清空本学科本场旧错题库；记录新增 subject / textKind；errorBank normalize 保留。数学错题库逻辑不变。
- /api/data 自愈条件只针对数学（数学记录缺 image/dir 才重同步）；修复非数学 image 为空被反复自愈清空错题库的问题。
- 错题库页面：按 examName|subject 分组，同场考试多学科分别显示；非数学卡片显示“学科错题 · 见详情”，无裁图不再显示破图；详情显示题目信息（题号/板块/题型/得分率/失分学生），不冒充原卷题干。
- 删除错题库记录仍走 bank/delete（删卡文件+重建索引）；下次同场分析会重新同步。

### 非数学重测卷
- 新增 scripts/build_subject_retest.py：按错题库所选考试 → 用 subject_expert 的板块/题号映射到 subject_variants.json 的同类型变式题组 → 生成 Word 重测卷（题组卷，不含答案；含对应原题号/板块/满分；每题组一页留答题空白），写 paper_info.json（count/totalScore/pages/groups）。
- /api/analysis/retest 支持 examKeys（examName|subject）：数学仍走原 build_retest_paper.py（原卷裁图 A3 两栏）；非数学走 build_subject_retest.py；同一次只允许一个学科，混合勾选明确拒绝“请选择同一学科的考试...”，避免串科。旧 examNames 参数仍兼容（按数学）。
- retestPapers 增加 subject/kind 并在 normalize 保留；错题库页重组列表显示学科；重测卷记录与旧版删除/查看/下载逻辑兼容；同时导出 PDF（COM，失败不影响 Word）。
- 错题库入口/一键重测会按 examName|subject 分组预选；年级/班级均适用。

### 验证
- all-subjects-e2e 扩展：6 学科真实成绩包 + mock LLM + 原卷/答案 PDF；每个学科验证：
  - 错题库自动同步（语文8、英语7、物理1、化学2、政治2、历史2；累计22题，按学科隔离）；
  - 错题卡含 subject/textKind=info/image空/板块/得分率/失分学生（students=20 上限）；
  - 重测卷 job 成功：语文3组/139分、英语6组/109分、物理1组/14分、化学2组/21分、政治1组/22分、历史2组/52分；kind=subject、学科正确、文件存在；
  - 混合学科勾选被拒绝；全程无新会话。
- retest-background / owner-stats / multi-subject-e2e / english-flow-fixes / variant-fast-path 回归通过；ESLint 0、Python compile 0。
- 说明：非数学重测卷使用同类型变式题组（不是原题裁图）；若某场考试模型不可用导致变式未生成，重测会明确报缺变式，不编造题目。数学重测卷行为未变。
- 本版 v2.9.0、技能 0.32.0 仍为本地待批准包；**未执行上传/发布/市场更新**，等所有者明确同意。


## 四十六、2026-12-24 v2.9.0 正式发布记录（所有者已同意发布）

- 所有者明确同意“发布，都是最新版”后执行：GitHub 源码提交 main 最终为 8b113953adb5f0b513b2afd1ff64cfc3e1565cfd（top-level 8008cf7 + VERSION 5ebfbef + scripts 8b113953）；13 个变更/新增文件 blob 与本地镜像逐一校验一致。
- GitHub Release v2.9.0 已发布：release id 496016806，Latest；两个附件 hds-teacher-workbench-2.9.0.tgz 与固定别名 hds-teacher-workbench.tgz 均 3,682,292 字节、SHA-256 d915e0d5bd514570ea210b88ddc9186f4096046f9839ed9b23c7b8e8a069c6db（API digest 一致）。
- Release marketplace alias 工作流 run 51574967162（event=release）completed success；市场固定 latest 别名自动指向 v2.9.0。
- marketplace-listing.json、awesome-entry.yml、SHA256SUMS.txt 已更新到 v2.9.0（版本/大小/SHA/Release URL/commit/run）。
- 官方市场条目 Ch88A__hds-teacher-workbench.yml 使用 releases/latest/download/hds-teacher-workbench.tgz 固定别名，安装包已是 v2.9.0；条目文字介绍仍是旧快照，后续可另提 PR 更新。
- 未撤回旧 v2.6.0：保留为历史版本，Latest 已切到 v2.9.0；所有版本均可下载；“都是最新版”指最新安装/最新市场别名/最新 Release 均为 v2.9.0。
- 隐私策略不变：无安装心跳、无第三方统计、无安装 ID；v2.9.0 包中 README 的“本地开发版”措辞是打包当时状态，仓库 README 已更正为已发布 Latest。


## 四十七、2026-12-24 v2.9.1 紧急修复：所有者首页空数据导致工作台报错

- 现象：所有者本机打开工作台首页报错 TypeError: Cannot read properties of null (reading 'note')，HomeView ownerCard 在 ownerStats 尚未返回（初始为 null）时直接访问 ownerStats.note。
- 修复：client.js 改为 (ownerStats && ownerStats.note) || 默认说明；普通用户不渲染 ownerMode 卡片不受影响；其余 ownerStats 字段原本已有 ownerStats 判断。
- 版本 2.9.1；技能 0.32.1；仅前端空值修复，无功能/数据结构变更，兼容 v2.9.0 数据。
- 同时清理旧 GitHub Releases，只保留最新 v2.9.1（见后续记录）。


## 四十八、2026-12-24 v2.9.1 发布与旧 Release 清理记录

- v2.9.1 已发布 Latest：release id 496061147；附件 hds-teacher-workbench-2.9.1.tgz 与 hds-teacher-workbench.tgz 均 3,682,319 字节、SHA-256 0ced92af22e51bb350ec03ac2411bffc9a7281ff4ec4e707e0682c501a2f2adc；release commit ee14290f4082f6cdbe6cc811edb2f76ffe3c5ec3。
- 旧 GitHub Releases 已全部删除（v2.0.0–v2.9.0 及一个旧 draft/untagged 条目），现在 Releases 列表只剩 v2.9.1。旧 git tags 仍保留（不是 Release，不影响 Latest/市场/安装）；如需连 tags 一并清理需另行用 git/API 删除。
- 市场元数据 marketplace-listing.json / SHA256SUMS.txt 更新到 v2.9.1；官方条目 latest 固定别名自动指向 v2.9.1。
- 本机 desktop profile 已用本地 v2.9.1 tgz 安装（teaching/my-workbench/updates/hds-teacher-workbench-2.9.1.tgz），profile node_modules 中 client.js 已确认包含 ownerStats 空值修复；正在运行的 DSH 窗口仍加载旧 v2.9.0 直到完全退出重启（刷新页面不够）；重启后首页正常、更新门禁解除。


## 四十九、2026-12-24 v2.10.0 首页精简 + 侧栏所有者入口 + 匿名安装计数 + 对外介绍精简

- 首页不再渲染大块「平台运营」卡片；改为左侧导航栏「运营」小按钮（仅 ownerMode 本机显示），点击打开紧凑弹窗「平台运营（仅所有者）」查看使用用户/下载数；普通用户无按钮、无弹窗、接口 403。
- 匿名安装计数重新启用（仅所有者需要）：每个工作区首次启动向计数器 hit 1 次，成功后写 teaching/my-workbench/.install-id；升级/重启不重复；不携带姓名/学校/学生/成绩/安装 ID 等任何载荷；测试隔离区跳过；HDS_NO_INSTALL_STATS=1 可关闭。仅所有者 /api/owner/stats 返回 installs；其他用户无 UI、接口 403；对外介绍/发布说明不提及该统计。
- 对外介绍精简：README 顶部与主要功能精简为短介绍（不再展开内部实现）；移除公开 README 的「所有者私有运营面板」章节；package.json/marketplace-listing/awesome-entry 描述改为精简干练版本，不暴露专家/变式/运营等内部细节。发布说明不提及安装计数/所有者入口。
- 版本 2.10.0；技能 0.33.0。


## 五十、2026-12-24 v2.10.0 发布记录与市场介绍更新

- v2.10.0 已发布 Latest：release id 496086893；附件 hds-teacher-workbench-2.10.0.tgz / hds-teacher-workbench.tgz 均 3,679,631 字节、SHA-256 c31fa93728dffc3a42b889aad071afb942cdb3e78814500fd38ff9baa93dffd9；main 提交 b26ef50c7ab5c663ac207f5be55ff78756f31d45（另含 6049004 文档/版本提交）；别名工作流 51585239356 success。
- 旧 v2.9.1 Release 已删除，只剩 v2.10.0；公开 Release 说明只写界面/体验优化，不提及所有者入口、安装计数等内部信息。
- marketplace-listing.json 与 awesome-entry.yml 的简介改为精简版本（不展开多学科专家/变式/运营/计数等细节）；README 顶部/主要功能精简，并移除公开的“所有者私有运营面板”章节。
- 本机 desktop profile 安装 v2.10.0；匿名安装计数第一次在所有者工作区触发时会计 1；其它用户界面无运营按钮、/api/owner/stats 403。
- 备注：GitHub 仓库顶层误生成 VERSION 文件、嵌套 VERSION 远端仍显示 0.32.0（包内 VERSION 为 0.33.0）；不影响安装功能，后续可清理。

- 官方市场简介 PR 已提交：#26198（awesome-dsh-plugin/awesome-dsh-plugin），仅修改 description en/zh 两行；等待维护者审核。


## 五十一、2026-12-25 v2.11.0 全学科成绩分析材料流程对齐数学

- 根因：client.js start() 在已有答题卡/小题得分时对 subjectPick !== '数学' 直接 runNow，只有数学进入 advanceMat 询问原卷/答案；服务端 paperFiles 只在 isMathSubject 计算，非数学上传原卷也被忽略；answer 只传给 subject_expert 而脚本未消费。
- 前端：所有学科统一 material wizard：答题卡（已从七天网络取到/上传的显示并确认，可重传/不带）→ 原卷 → 答案；全部可跳过，上传新答题卡替换旧卡；所有学科不再因非数学跳过。
- 服务端：paperFiles 全学科；非数学有原卷走同一套 pdf_split/OCR 题位 → crop_questions → build_error_bank 原卷裁图错题库（11/11 crop image，无 info 混入）；无原卷（或未产出裁图卡）才回退 subject info 错题库。非数学保留 subject_variants/教师版/学生版/45 份逐人补弱练习/学科重测卷；不进数学 build_student_practice/ensureVariants/auto_crops 路径。sync/normalize 保留 answer/analysis/answerSource。
- 答案：subject_expert.py 支持 PDF/docx/txt 答案 → answer_text.txt、学科相关性守卫、answer_key；Word 增加参考答案要点，Excel 增加“参考答案” sheet，crop 错题卡写 answer/analysis；纯图片答案不 OCR、答案相关性偏保守；数学答案对非数学全部拒绝。
- 测试：english-flow-fixes ALL PASS；英语无原卷回退专项：26 项功能全 PASS（仅单科 LLM 调用次数断言按全量 5 次而失败，单科 4 次）；english-paper-crop 最后完整跑 38 PASS/1 FAIL（唯一 FAIL 为同步 answer 字段），已修 normalize 映射并单测通过；数学回归未重跑（分支仅门控，math 原逻辑保留）；六门全量未重跑。
- 已知限制：真实英语原卷未验证（合成 3 页 81 题文本层卷实测 11/11 crop）；扫描版英语依赖 pdf_ocr_split 仅识别 1–30 题，建议优先上传文字版 PDF；复杂排版文本层坐标可能需调优。
- 版本 2.11.0；技能 0.34.0。

- v2.11.0 已发布 Latest：release id 496922389；release commit 1d94996；asset 3,684,038 字节 / SHA-256 f5944697a0f88b1e00c6cf8b973e9b174c46e51f518de7a4f1c8368331d27275；alias 工作流 51723453484 success；旧 v2.10.0 Release 已删，仅保留 v2.11.0。


## 五十二、2026-12-25 v2.12.0-local.1 本地预览（未发布，按用户要求先不发布）

- 成绩分析：取消“有没有答题卡”步骤/弹窗；答题卡继续由七天网络自动下载；所有学科仅依次询问原卷、答案。
- 学生信息页重做为 26 列名册（序号/学籍/学生姓名/性别/身份证号码/出生日期/年龄/是否住宿/小饭桌/留守儿童/监护人/与学生关系/联系方式/随迁子女/经济困难/家庭情况/家庭地址/父亲姓名/父亲电话/父亲身份证号码/母亲姓名/母亲电话/母亲身份证号码/家长联系电话/账户名/账号）；“目前亲姓名”“家长身份证号码”按笔误规范为母亲姓名/母亲身份证号码。旧“学生信息总览”可直接进入同一名册（保留返回入口）；主页面内置班级切换、导入表格、下载标准模板、下载 Excel、WPS 打开、新增学生、编辑/删除。
- 学生档案新增字段：relation、migrant、economic、parentContact（核心），age（可派生/导入，不计核心）；STUDENT_API_VERSION=5；标签更新；小饭桌=是 时名称/地址/楼层改为选填（保留字段）。
- 导入：POST /student/import/preview | /commit，GET/POST /student/import/template；scripts/student_info.py（openpyxl，.xlsx/.xlsm/.csv；.xls 提示另存为 .xlsx）；智能识别表头/标题行/别名/空格/乱序/CSV；严格校验（身份证校验位、出生日期与身份证一致、年龄、电话、是否项、银行账号、父母身份证、重名、空姓名、覆盖提醒、缺失学生）；预览弹窗列出问题，可下载模板/重选/忽略问题直接导入（有效字段写入、问题字段跳过、缺失学生新增）；导出 26 列 + 填写说明 sheet + 5 组下拉。
- 测试：student-import-flow ALL PASS；student-import ALL PASS；student-info ALL PASS；student-overview ALL PASS；student-info-ssr ALL PASS；english-flow-fixes ALL PASS；ESLint/node --check/py_compile 通过。
- 本地预览包 release/v2.12.0-local-preview/hds-teacher-workbench-2.12.0-local.1.tgz（3,697,669 字节，SHA-256 c602e24ca38eb92644371fd8c8020f87af56ecfe39713e13041e79c019dcab9e）；已安装到 desktop profile；未提交 GitHub / 未发 Release / 未改市场元数据。


## 五十三、2026-12-25 v2.12.0-local.2 本地预览（未发布）

- 学生信息表头显示不全：加宽所有带筛选下拉的列（学籍86/性别74/出生日期116/是否住宿104/小饭桌96/留守儿童100等），下拉内边距收紧，第二列 sticky 偏移同步 46px。
- 各班对比：移除「选择考试」「导入四率表」按钮；「同步成绩」改调本地 compare/sync（扫描上传成绩包，不再登录七天）；元信息显示“来自已上传的成绩压缩包”；行内老师优先取当前考试/学科 exam.teacher。
- 后端 compare-sync：本地成绩包导入整年级同学科全部班级（真实包英语 8 班/389 人/满分120；九1均分55.01、九7 99.01、年级67.07；缺失班虚拟 classId；重复同步不重复）；四率表解析全学科教师映射 teacherBySubject/teacherByClass，不再要求班级存在；英语 8 班老师：张诗琦/张诗琦/刘彭/王偌彤/王瑞娟/王瑞娟/王偌彤/王安静。测试 compare-upload-sync 32项 ALL PASS。
- 非数学原卷裁图：pdf_split/pdf_ocr_split/auto_crops 支持 1–120 题、1/2/4 栏动态、合并题号、col_x0/col_x1；crop_questions 按栏不跨栏；分析主流程所有学科启用 auto_crops；build_error_bank 把合并题原卷裁图分给展开后的每个小题卡（此前 16-20 合并块导致卡片无图）；错题库 11/11 真实 crop + answer。
- 逐人练习：subject_practice.py 新增“一、原题重做”，嵌入每人失分原题裁图（q9/q16-20 等；无图 OCR/提示），后接同类型变式；教师版/学生版/manifest 兼容。
- 测试：english-paper-crop.mjs ALL PASS（含 11/11 crop、16 卡 image 字段、45 份补练、重测卷）；english-crops-multicol 39 PASS（横版4栏120题/竖版2栏72题/扫描4栏120题、Q9补齐、跨栏、原题重做）；compare-upload-sync ALL PASS；english-flow-fixes、student-info-ssr ALL PASS；ESLint/node --check/py_compile 通过。
- 已知：真实用户英语原卷无法取得，使用合成多栏卷/真实成绩包验证；旧分析目录不会自动回填，需要重新分析；低质扫描仍可能漏题号，优先文字版 PDF。
- 本地预览包 release/v2.12.0-local.2-preview/hds-teacher-workbench-2.12.0-local.2.tgz（3,707,826 字节，SHA-256 67127232aa1425af692687a3e40c2a5ee7aeed60df4da1a1cc321fba105530e4）；已安装 desktop profile；未发布 GitHub/市场。


## 五十四、2026-12-25 v2.12.0 正式发布记录

- 学生信息 26 列名册正式发布：字段扩展/标签、导入表格与标准模板、留空问题字段提示、忽略导入、缺失学生新增、表头列宽修复。
- 非数学原卷裁图升级：1–120 题、1/2/4 栏动态、合并题、按栏裁切；错题库 11/11 crop（含 16-20 合并题拆分）；逐人补练新增原题重做；英语 E2E ALL PASS。
- 各班对比：移除选择考试/导入四率表按钮；同步成绩改为读上传成绩包（英语 8 班/389 人）；四率表全学科教师映射（8 班老师全部显示）；新增 KPI 概览、距年级均分列、名次徽标、老师标签、分层与提分建议等更具体的学情分析，排版优化；compare-upload-sync 32项 ALL PASS。
- 本地预览 v2.12.0-local.2 已测试；正式版本 2.12.0 / 技能 0.35.0。

- v2.12.0 已发布 Latest：release id 496988789；release commit 5491102；附件 3,710,141 字节 / SHA-256 d8edf3f2df23eaa25c2d4a58fb0afaf3fdba4b6d57bd46820d1e41aa784b81d7；alias 工作流 51735375967 success；旧 v2.11.0 Release 已删，仅保留 v2.12.0。


## 五十五、2026-12-25 v2.12.1 发布记录（答题卡全量嵌入 + 原卷转正/裁题彻底修复）

- 答题卡：qitian-sheets 下载文件名改为 `sheet-<学科>-<学号>-<姓名>.jpg`（学号保证唯一，避免同名/同序号并发覆盖），并写 sheet-manifest JSON；分析端按清单→学号→姓名→包含关系匹配（不再盲截姓名末尾数字）；uploads 兜底补全所有 sheet 文件。真实英语 45 张测试：sheets 45 个目录、answerCount=45、Excel 答题卡页 45 张图片且 0 个“未找到答题卡”、Word 附录也嵌入 45 张缩略图（新增 add_answer_preview_docx；Word 之前完全没有答题卡图）。旧版已下载的答题卡请重新下载一次。
- 原卷裁题根因：crop_mask.py 仍按固定左右半栏重新裁图，把 auto_crops 的 col 边界覆盖掉（crop 只有半页宽、题干被截）；新版 crop_mask 使用 fit_box/col 边界，只擦明确别题题号行，不再按低质量 OCR “上方有文字”擦本题首行；crop_questions 按相邻题位夹上下边界（fit_box），不外扩到下一题/上一题；crop_qa 改用 fit_box，并对裁图单独 OCR 复核题号。
- 旋转：新增 orient_pdf.py，对扫描/图片原卷 OCR 0/90/180/270 四向打分后自动转正（90°→270°）；新增 images_to_pdf.py 把 JPG/PNG 原卷（EXIF 转正）整理成 PDF；分析流程对原卷先做转正。照片/扫描不转正导致 Q34/Q43/Q45 竖条侧字的根因已修。
- 分栏：auto_crops 增加墨迹竖向空白沟（投影）分栏，替代不可靠的 OCR x0 kmeans；旋转后 4 栏边界实测正确（原 OCR 聚类把第1栏切成 398px 导致题干右侧截断）。
- 非数学每次重算 auto_crops，不沿用旧版 crops-lib 缓存；1–120 题、合并题号（16-20,41-45,73-75,76-80）覆盖校验。
- 新测试：english-rotated-scan.mjs ALL PASS（90°旋转扫描→自动转正 3 页 270°，OCR 转正后 1–120 全覆盖，Q9 654px 满栏、Q34 711px 满栏）；english-paper-crop.mjs ALL PASS（45 张答题卡 Word+Excel 嵌入、错题 crop 11/11、原题练习）；english-crops-multicol.mjs ALL PASS（39+ 项，ink 分栏后 q31 583/q9 534 等仍通过）；compare-upload-sync、english-flow-fixes、student-info-ssr、ESLint、node --check、py_compile 通过。
- 版本：插件 2.12.1 / 技能 0.35.1。

- v2.12.1 已发布 Latest：release id 497092517；release commit 4f87235ea571986a80b987caeaba2958b0780d17；附件 3,715,385 字节 / SHA-256 e84e36fb24a16639814d5ce768e08de72d139840d8f00145d4e5b3ae77c78fb2；alias 工作流 51753017962 success；旧 v2.12.0 Release 已删，仅保留 v2.12.1；本机已安装 2.12.1。


## 五十六、2026-12-25 v2.12.2 发布记录（学生信息多表导入准确率 / 列显隐 / 两种下载 / 隐私加密）

- 学生信息导入：读取工作簿全部工作表（Sheet1 地址电话 + Sheet2 学籍/身份证/性别等），按姓名合并（重名按序号保留，空姓名保留报 NAME_REQUIRED）；同义/同类型表头模糊匹配（去掉括号备注/空格/的，含包含关系 + 角色/号码防误配）；同一字段可来自多个同义列（学生姓名/姓名、身份证号码/身份证号、安徽学籍号/学籍号），逐行取非空；rollNo 隐藏字段支持；学籍任意填写不再限制为在籍/借读/休学。真实九（1）班文件 51 人全部识别（Sheet1 50 + Sheet2 独有 1），狄欣怡/薛美洁字段齐全。
- 出生日期：导入预览、学生保存、normalize 三处均从 18 位身份证第 7–14 位自动取得 birthDate 并派生 age；原表日期与身份证不一致时改为按身份证更正并给 BIRTHDATE_CORRECTED 警告（不再丢身份证）；没有身份证才用表格日期/年龄。
- 学生信息总览：新增「显示列」26 个勾选框（默认全部勾选；取消即隐藏该列，动态 sticky 前两列；恢复全部列按钮）；不写 localStorage；切班/重新进入自动恢复全部列。
- 下载弹窗两种选择：「1. 下载全部学生信息」= 全班全部学生 × 全部 26 列（不受搜索/筛选/勾选影响）；「2. 只下载当前页面信息」= 当前筛选显示的学生 × 当前勾选显示的列。后端 student/export 支持 scope=current + columns + studentNames；隐藏列不写入任何 sheet；无勾选列拒绝；不把不在名单的学生导出。修复导出填充 200 空行导致“当前页面”多出空行的问题（只有模板预铺空白行）。测试真实文件 2 人×3 列（性别/身份证/家庭地址）严格 3 列 2 行，姓名/父母/账号/家长电话不出现。
- 隐私：学生信息导入原表上传后立即写 AES-256-GCM 金库密文（.wbvault，AAD=student-import）；解析仅短暂解密到 imports 临时文件，finally 删除；导出临时明细 JSON 生成后立即删除；启动迁移旧版明文 student-import-*.xlsx/csv 到密文并删除明文。data.json / 课程表继续使用 AES-256-GCM + 随机 IV + auth tag + Windows DPAPI currentuser 包裹密钥；安全测试全通过。明确：用户主动导出的 Excel 是为了 WPS/Excel 打开的本地明文交付件，不上传、不对外发布；如要导出件也加密归档需另行设计打开流程。
- 测试：student-multisheet-export ALL PASS（真实双表 51 人合并、出生日期/年龄派生、学籍华时/邵营自由填写、导入原表密文且无明文临时文件、2人×3列导出严格无隐藏列）；student-import/flow/overview/ssr、security-hardening、ESLint、node --check、py_compile 全通过；compare/english 回归沿用上一版。
- 版本：插件 2.12.2 / 技能 0.35.2。

### v2.12.2 布局修订（2026-12-25，待用户批准发布）
- 表头内嵌显示勾选框（每列表头文字/下拉后一个 checkbox），移除顶部「显示列」整排；隐藏后工具栏显示「恢复隐藏的 N 列」，重新进入/切班恢复全部。
- 横向滚动固定列改为 序号+学籍+学生姓名（之前固定的是前两个可见列，导致滑动时学生姓名被滚走）；性别/身份证/出生日期/地址可滚动隐藏；宽列已为勾选框加宽。
- 下载弹窗精简为两项（全部学生信息 / 只下载当前页面信息）+ 简短人数/列数 + 取消；移除长列清单与冗长说明；选项按钮使用平台字体、浅色卡片 inline 样式。
- CSS_VER v49→v50（旧版热更新残留旧样式是灰底/字体不一致的根因）。
- 测试：student-info-ssr 新增表头内 26 勾选/无顶部条/固定列检查并通过；ESLint/node --check；v2.12.2 重新打包（待批准发布）。
- 重新打包 v2.12.2：3722078 字节，SHA-256 3c6bbf6a2484e18631ec3acb35b910d4a99214ba500f761295bdaea7bf554002（本地预览覆盖旧包；未发布）。

### v2.12.3 本地预览（待批准发布）
- 同版本 2.12.2 已安装无法覆盖，故升 2.12.3：仅包含表头内勾选、固定 序号/学籍/学生姓名 滚动列、下载弹窗精简与 CSS_VER v50 布局修订；后端/导入/加密逻辑同 2.12.2。


### v2.12.4 本地预览（待批准发布）
- 中考说题不再强制要求用户在设置里手填 AI Key：shuotiAiGenerate 传入 ctx，优先使用 DSH 当前选用的对话模型（wbVariantDirectRoute → wbStreamVariantText，maxTokens 24000，180s）；无 DSH 路由时才回退旧的手填 API Key。无可用路由时提示「当前 DSH 没有可用的对话模型，请在 DSH 里选好模型（不需要填写 AI Key）」。
- 测试 shuoti-keyless-ai.mjs：无 ai.key、mock DSH 当前模型 → llmCalled=1、② 模型写说题稿 done、不再报 AI Key、18 页 scaffold 成功出 pptx；ALL PASS（需 WB_TEST_PYTHON/PYTHONPATH）。
- 版本插件 2.12.4 / 技能 0.35.4；仍为本地预览，未推 GitHub / 未创建 Release。

### v2.12.5 本地预览（待批准发布）
- 修复截图「② 模型写说题稿 | 模型返回未完成：error」：DSH 当前对话模型输出上限常见 8192，上一版传 maxTokens=24000 被 provider 拒绝。现改为 8000（与旧 API 路径一致）；wbStreamVariantText 的未完成错误会附带 finish 详情。
- shuoti-keyless-ai 测试新增 maxTokens≤8192 断言，mock 调用一次、18 页 pptx 交付 ALL PASS。


### v2.12.6 本地预览（待批准发布）
- 中考说题逻辑重写：参考用户《中考数学锐角三角函数真题研究——霍东升.pptx》的五大板块（课标与考点→考情分析→真题深度解读→常考模型与变式→易错与备考）；22 页正文 + 5 分节页 + 封面/目录/致谢 = 30 页。
- 提示词重写为“真题研究型”：应用题/单一问题不再硬套三问；涵盖原题呈现、条件解码、命题意图、核心模型、常规法、方程法、一题多解对比、规范评分、条件/情境变式、模型家族、易错、分层作业、板书、备考行动；真实性底线禁止编年份题号。
- 两段式生成（p1-11 含封面字段 / p12-22 只 pages）各 11 页，每段 maxTokens 8000；DSH 当前模型的 TRANSPORT 等失败自动重试 3 次（1.2s/2.4s 退避），仍失败再回退手填 API Key（若有）。
- shuoti_ai_deck.py 的分节页标题对齐参考专题（课标与考点/考情分析/真题深度解读/常考模型与变式/易错与备考）。
- 已按上传的 2025 安徽中考第19题（两楼之间悬挂彩带）生成参考版 30 页 PPTX：说题-2025安徽中考仰角俯角真题研究-两楼彩带.pptx（551 KB，30 页，3 张表，30 页备注，溢出自检 0）。原始题图已裁掉解题文字，仅保留题面与图；页面/桌面各一份。
- 测试 shuoti-keyless-ai.mjs：mock DSH 模型首次 TRANSPORT 失败 → 自动重试成功；两段生成 22 页；生成 pptx；ALL PASS。

### v2.12.7 本地预览（待批准发布）
- 中考说题支持所有学科（语文/数学/英语/物理/化学/道德与法治/历史/地理/生物/自动识别）：wbDetectShuotiSubject 按文本关键词+英文词比例推断，或前端下拉手动指定；API 返回 subject。
- wbShuotiRefPrompt 完全学科通用化：去掉上一版写死的仰角俯角/AE/AD/23.8 等数学专属页；按本学科术语（语文文本/文体/评分要点，英语语篇/语境/语法，物理化学实验证据，道法历史史料论证）描述22页蓝图；对非数学明确禁止套数学术语。
- 前端 ShuotiView 增加「学科」下拉（auto/语文/数学/英语/物理/化学/道法/历史/地理/生物），并随 shuoti/ai 提交；localStorage 记住上次选择。
- 测试：shuoti-keyless-ai 英语/语文/物理自动识别 + 两段生成 + TRANSPORT 首次失败重试成功 + 22页pptx --- ALL PASS。

- v2.12.7 已获用户明确同意并发布 Latest：release id 497257263；release commit ad1699d8da；release 工作流 51778382330 success；附件 3,725,851 字节 / SHA-256 f20ec6aba571a9d8c945c6e252c7b9563a56e8e5c1eaed74ef38fac4f8e7cc4c；旧 v2.12.1 Release 已删，仅保留 v2.12.7。


### v2.12.8 本地预览（待批准发布）
- 修复真实英语卷错题卡仍“暂无截图/只裁半截”：auto_crops 新增 --expect（index 从 scores.json 计分题号展开得到全部应有题号，合并题号也展开传入）；新增期望题号后处理：中部缺锚点按邻近题号比例插值/墨迹分段，卷尾漏锚点（如 81 题）按墨迹或等分补出；即使 OCR 完全漏题号仍生成 crop。
- 分栏优先按「题号锚点 x 聚类」而不是墨迹竖线：避免数学/英语真实卷中的答题框、空白造成假分栏把一栏切成碎片；每道题 crop 的 x 范围再按本题 y 区间内实际 OCR 文本框扩边（最左-12、最右+12），不再被过窄栏边界截掉（修复 screenshot 中 34/43/45/61 只显示半句的现象）。
- 仍保留 --expected 处理后处理前只在 scores 可用时启用；旧调用无 --expect 行为兼容（multicol/rotated 回归通过）。
- 实际复现测试：把 4 栏 120 题扫描卷的 Q34/Q120 题号涂掉后，auto_crops --expect 1..120 → crops 116 keys（41-45 合并）、Q34 702×188、Q120 701×106 仍产出；整份 english-paper-crop E2E 11/11 crop、45/45 答题卡 Word+Excel、ALL PASS。
- 修复个人学情 tab 自动跳回「诊断总表」：班级学情数据自动刷新 effect 不再 setSheet(0)，只有切换班级/analysisId 才 reset；刷新只 setIns。新增独立 useEffect 在 class/analysis 变更时重置 sheet/pTab/搜索/排序/缩放。ESLint+node check+student-info-ssr+shuoti-keyless-ai 通过。

### v2.12.9 本地预览（待批准发布）
- 新增「一键备课」页面（侧栏 prep）：薄弱击破 + 电子备课。
  1) 薄弱击破：读取班级学情最近分析 weakTopics，展示薄弱点与得分率；生成学科网检索词/链接（同步练习作业 / 微课 / 教学视频），浏览器新窗口打开沿用教师已登录会员账号（工作台不保存账号密码、不抓取付费资源）；本地错题数量可跳错题库；复制检索词/薄弱清单。
  2) 电子备课：按个人资料 grade/subject/textbook + classes 自动匹配。已接入国家中小学智慧教育平台官方教材（人教·数学·九年级）上下册：上册 937a48c1...（2024修订）6章41项、下册 ab188631...（2013审定/平台当前版本）4章30项；目录与页码按官方电子教材目录页 OCR + 官方元数据核对（上下册 offset+7）；prep-catalog.json 随包。官方 refresh 会重新拉 details 元数据核验更新时间/页数并提示变化。教材页用官方公开 CDN 页图（非整本复制/下载/传播）；上一页/下一页。
  3) 教研卡：POST prep/lesson，首屏 25.1 用已核对 seed（免等待）；其他课节用 DSH 当前模型（wbStreamVariantText 45s, 1800 tokens）生成 standards/keyPoints/difficulties/examples/examPoints/summary JSON；校验后写 prep_cache.json；失败或无模型显示通用 fallback + 重试按钮。
  4) 教学视频：右侧深色粘性小窗，默认搜索「课节名 教学示范课 优质课」；prep/videos 走 B站公开搜索 API 返回 8 条；点击 iframe 小窗播放；一键全屏（Fullscreen API）；另有全网 Bing 视频搜索、B站搜索、学科网优质课、在B站打开链接。
  5) 视觉：新增 prep CSS（CSS_VER v51），响应式三栏（目录/课本+教研卡/视频），<=1230 两栏、<=860 单栏。
- 测试：prep/catalog GET found=true profile HDS 九年级数学人教；册/章/项 6/41 + 4/30；prep/lesson 25-1 seed，25-2 无模型 fallback；prep/videos 7 条；prep/catalog refresh verify.ok true changed false；PrepView SSR 初始渲染 PASS；ESLint/node --check 0。

### v2.12.10 本地预览（待批准发布）
- 修复一键备课学科网 404：旧 https://www.zxxk.com/search/?kw= 改为真实验证过的 https://search.zxxk.com/doc/?kw=（真实 Edge 搜索「九年级 数学 二次函数与判别式 同步练习 作业」返回资料搜索列表、50538 结果）。薄弱击破三处 + 视频区「学科网找优质课」全部替换。
- 重构电子备课 UI：顶部新增全宽「电子教材目录」：上册/下册切换 + 章节大标签 + 课节大卡片（不再默认折叠，43 项/课时可点）；点击课节滚动到下方课本并更新页图/教研卡。电子课本大图浏览（原列宽 560px 缩略 → 占满中央栏 width:100%），上一页/下一页、起始页、页码。
- 版面改为：目录全宽 → 下方两栏（左侧大课本，右侧 sticky「教研卡 / 教学视频」tab，默认教研卡＝新课标/重点/难点/经典例题/高频考点；视频在第二 tab 保留 iframe 播放+一键全屏）。<=1100 叠为单栏。CSS_VER v52。
- jsdom 交互回归：prep/catalog 加载 → 薄弱击破看到 2 个薄弱点/找练习按钮 → 切电子备课看到目录 6 章 tabs/6 项 → 切第二十六章 7 项 → 点 26.1 页图 src 变 image/37.jpg、教研卡变 26.1 → 切教学视频 → 站内搜 GET prep/videos → 点结果出现 B站 iframe 和「一键全屏」。全部通过；ESLint/node --check 0。

### v2.12.11 本地预览（待批准发布）
- 纠正 28-1 seed 内容错误：原误写为锐角三角函数（旧目录编号沿用导致），现改为 28.1 图形的旋转（旋转三要素、旋转性质、旋转中心/旋转角/对应点、作图与证明）；已通过 API 返回验证。prep_cache.json 当前不存在，无旧错误缓存需清。
- 电子备课再次重构为「阅读器优先」：
  - 常驻大目录移除，改为工具栏「📚 电子教材目录」弹出大尺寸目录弹窗：册次+章节大标签+课节卡片（6 章/41 项与 4 章/30 项），点课节立即关闭目录并翻页；点击章节仅切换课节列表。
  - 教材阅读器：顶部工具栏（目录、上一页、页码、下一页、本节起始页、缩小、缩放百分比、放大、适合宽度、全屏阅读、宽屏/展开教研卡）；阅读区独立滚动，页图按阅读区宽度显示（100% 宽、可放大到 220% 横向滚动）；键盘 ←/→ 可翻页；全屏阅读用 Fullscreen API。
  - 右侧 sticky 教研卡/教学视频 tab（默认教研卡；可「宽屏阅读」隐藏右侧以扩大页面，再展开）；旧目录占满屏问题解决。
  - 消除顶栏按钮换行混乱：readerbar 弹性布局；页码只在两处清晰显示；截图问题（上一页/下一页错位）修复。CSS_VER v53。
- jsdom 交互回归：初始无目录弹窗、reader 图 image/9.jpg；点电子教材目录→modal 6 tabs/6 tiles；切第二十六章→7 tiles；点 26.1→modal 关闭、页图 image/37.jpg、教研卡刷新；A+→pagesheet width 110%；宽屏阅读→side 0/展开按钮；教学视频→站内搜→点结果→iframe 出现 + 一键全屏。全部 PASS；ESLint/node --check 0。
- 说明：电子教材目录仍按官方核对（人教·数学·九年级，上册/下册）。其他教材版本未收录时仍显示明确提示。

### v2.12.12 本地预览（待批准发布）
- 重新设计薄弱击破页（用户截图嫌丑）：去掉右侧巨大橙色「本次薄弱击破」摘要栏和每卡重复长段说明；改为顶部白色班级条 + 浅青渐变标题/3个统计小卡；下方两列白色紧凑弱点卡（排名/标题/得分率/进度条/一行四个按钮/底部省略检索词+复制小按钮）；底部一条浅色工作流程+复制清单/去电子备课。统一青绿主色、橙色仅用于得分率；卡片圆角/描边/悬浮动效统一；<=900 单列。CSS_VER v54。
- jsdom 回归：薄弱击破显示「薄弱击破 · 本次优先」、找练习作业、学科网检索词、6 卡/3 统计；切电子备课 reader仍显示 image/9.jpg。node --check + ESLint 通过。

### v2.12.13 本地预览（待批准发布）
- 压缩一键备课顶部：删除大渐变 hero 与长说明段落，改为单行白底 topbar：←返回 + ⚡一键备课 + 个人资料 meta + 两个 tab 同行；tab 只保留「① 薄弱击破」「② 电子备课」，细节放 title。原顶部占约 300px→约 50px，首屏多留给内容。CSS_VER v55。
- 运行 ESLint/node --check/student-info-ssr 通过。薄弱/阅读器逻辑未变。

### v2.12.14 本地预览（待批准发布）
- 用户反馈 v2.12.13 压缩后白顶栏「不好看，还不如之前」：保留单行紧凑，但恢复青绿渐变视觉（#0A4C58→#0F6F78→#19A39A），白色标题/浅色 meta，顶部 tab 玻璃透明 + 选中白底，返回按钮玻璃描边；仍保持约 60px 高、没有 hero 大段说明。CSS_VER v56。
- node --check + ESLint 通过。

### v2.12.15 本地预览（待批准发布）
- 解决新用户点击课节出现 TRANSPORT 与「通用框架·可重试」：新增 prep-briefs.json，随包内置全部 71 个官方目录课节的教研卡（25 个核心课节精写：25.1/25.2/25.3/26.1–26.4/27.1–27.3/28.1–28.2/29.1–29.3/30.1–30.3 与九下 26.1–26.2/27.1–27.3/28.1–28.2/29.1–29.3；其余阅读/活动/小结/复习为按章节内容生成的基础导读）。prep/lesson 优先返回 source=builtin，无需模型；已测 71/71 全返回 builtin，无 TRANSPORT。
- 智能模型路径保留但仅作后备：2 次自动重试（30s），失败时提示改为「本次 AI 详细建议未返回完整内容，已先显示本节基础导读；点重新生成会再试一次」，不再把 DeepSeek transport 原始 JSON 刷在教研卡里。UI 把内置卡标成「精备教研卡」。
- 修复学科网检索词不带学科/教材版本：PrepView 新增 profTag（年级+学科+教材版本，自动把“人教”规范成“人教版”）；薄弱击破的找练习/找微课/教学视频；电子备课视频默认检索词与「学科网找优质课」查询都加入 profTag + 当前册次（上册/下册）+课节。示例：九年级 数学 人教版 上册 旋转对称图形 优质课 视频。
- 新增 prep-briefs.json 进 package files；ESLint/node --check 通过。

### v2.12.16 本地预览（待批准发布）
- 继续优化薄弱击破视觉：删除「WEAK-POINT FIRST」大 hero 与顶部说明；改为紧凑标题行（🎯薄弱击破+班级考试说明+三个小统计胶囊）后直接卡片；底部说明合并为一行。
- 卡片简化：去掉「优先击破」badge 与重复描述，仅保留主题+优先提示；本地错题改为标题下的小内联链接（不再占按钮位）；操作按钮缩为三个（找练习/找微课/教学视频），同一行不换行；卡片等高 flex、索引/得分/进度条对齐。
- CSS_VER v57；node --check/ESLint 通过。保留 v2.12.15 的 71 课节内置教研卡和学科+版本检索词。

### v2.12.17 本地预览（待批准发布）——全量官方索引阶段 1
- 新增 prep-book-index.json：从国家中小学智慧教育平台全量 metadata shards 提取的 757 本小学/初中电子教材索引（小学476、初中281；含 语文/数学/英语/物理/化学/生物学/道德与法治/历史/地理/科学/体育与健康/音乐/美术/信息技术等，含版本/年级/册次/教材ID/图片基址/更新时间）。
- /api/prep/catalog 未命中原数学目录时：按 settings.profile 的 stage(由grade推导)/subject/grade/textbook 自动匹配官方索引（支持 初一到初三、道法→道德与法治、生物→生物学、人教在语文道法历史自动映射统编版等）；同册同名去重选最新 updateTime；按需拉取 details 取 pages、pagesBase、updateTime；返回 tocUnverified=true 的 volumes，chapters 为占位「整本教材（逐页阅读）」item kind=full。
- 未核验目录显示真实待核验状态（不冒充精备目录），阅读器可逐页看官方教材页（当前 pageOffset=0）；教研卡请求跳过 full 占位，UI 显示「目录核验中，先逐页阅读」；不产生 TRANSPORT。已确认匹配：语文七年级统编上下册、英语七年级人教上下册（去重）、数学三年级人教上下册、物理八年级人教上下册、历史九年级统编上下册、化学九年级人教上下册、道法九年级、地理八年级、生物七年级。
- 尚未完成（下一阶段）：全量教材的目录 OCR 核验/章节名、按课节教研卡；后台定时刷新索引（当前 refresh 仅核对已匹配 details）；不要把此阶段称全学科全量已支持。
- 测试：动态匹配 probe 9 组全部 found；node --check/ESLint 通过。

### v2.12.18 本地预览（待批准发布）——全量索引后台刷新阶段 1b
- 新增 wbPrepRefreshBookIndex：启动 5 秒后检查一次，之后每 24 小时检查国家平台 data_version；如 module_version 变化自动下载 4 个分片、按同一规则重建小学/初中电子教材索引并更新内存缓存；同样版本只比版本号、不下载。
- prep-book-index.json sourceVersion 对齐官方 module_version 1779292744；已验证 refresh 返回 changed:false version 1779292744 count 757。新增 POST /api/prep/index/refresh 备用。
- 仍未完成：逐本 TOC OCR 核验（目录仍是待核验整本占位）、按课节全学科教研卡、全量版本逐项 E2E。

### v2.12.19 本地预览（待批准发布）——高需求目录 OCR 核验 + 基础教研卡
- OCR 69 本高需求（小学语数英 + 初中九科，版本按约定）后完成目录结构化：prep-toc.json = 69 本 / 455 chapters / 1540 items（含空 chapter 补合成 item）；prep-briefs.json 增加 1540 item 的学科基础导读（按语文/数学/英语/物理/化学/生物学/道德与法治/历史/地理 9 套模板），合计 1611 条 briefs。
- 校验：所有 chapter/item page 正整数、章节页递增、课节页不递减、≤ 官方总页数（用 details pagesize 核对）；0 issues。pageOffset 来自 details ebook_mapping front_page（0 的书用 OCR 首页匹配回填；英语三册+10）。
- backend：wbPrepReadTocs；wbPrepBuildDynamicCatalog 对匹配到 toc 的书使用真实 chapters（tocVerified=true），没有 toc 的书仍「待核验/整本」。/api/prep/lesson 对 toc item 返回 source=basic 的学科基础导读（不调用模型、无 TRANSPORT）。UI 将 basic 标注「学科基础导读」。
- 已知缺口（不能宣称 100% 全量）：小学英语人教版在官方平台索引中未找到（0 本）；69本目录是 OCR+子代理核对的自动结构化，物理八上/八下/全与历史七下有若干 OCR 缺页码的章/节被跳过；其他版本/年级仍需后续按需 OCR。
- 验证：动态匹配 语文七、数学三、英语七/八、物理八、历史九等返回 tocStatus=verified 与 chapters；全部 1540 toc item 均有 brief；ESLint/node --check 0。

### v2.12.20 本地预览（待批准发布）——课节教研卡后台精写
- /api/prep/lesson 对 toc 条目先返回学科基础导读（即时，不阻塞）；后台自动用 DSH 当前模型按 grade/subject/chapter/title 生成精写教研卡（standards/keyPoints/difficulties/examples/examPoints/summary，45s/1600 tokens、自动重试由 wbStreamVariantText 控制），成功写 teaching/my-workbench/prep-briefs-deep.json；下次点击返回 source=ai-deep，UI 标「AI 精写教研卡」。失败/无模型时仍显示基础导读，不出现 TRANSPORT。
- 所有 69 本 1540 个 toc item 已有基础导读；深度卡不是一次性预生成，而是随点击后台累积。尚未做全量批量精写。
- 注意：这算「继续做深」的持续机制，不宣称 1540 条全已精写。

- v2.12.20 经用户明确同意发布 GitHub Latest：Release ID 497883881；main commit eb001c4fbc；release workflow 51872972366 success；附件 3,893,143 字节 / SHA-256 1c214f3dc2c51dde73995c6e7a99e592e546a573902a003f22862d7d3a84a2b7；旧 v2.12.7 Release 已删除，只剩 v2.12.20。

### v2.12.21 本地预览（待批准发布）
- 修复本地自定义版无法收到官方更新：新增 package.json.hdsOfficialVersion 官方基线；updatePublicState/auto-update 的 outdated 以 PLUGIN_OFFICIAL_VERSION 比较，不再以可被用户改高的 PLUGIN_VERSION 判断。若用户本地把版本号改得比官方 Latest 高，官方新出更新（> hdsOfficialVersion）仍会提示并允许下载。返回字段增加 officialBaseVersion/customBuild。
- 重启安装前自动备份当前已安装插件目录到 teaching/my-workbench/updates/before-official-update/before-v<新版>-<时间>/，保存用户自定义修改副本；随后用官方 tgz 覆盖安装。
- 说明：备份不会自动合并回新版核心文件；仅防丢失。若要长期自定义，应放独立 overlay/自定义文件，不修改官方核心。

- v2.12.21 经用户明确同意发布 GitHub Latest：Release ID 497891495；附件 SHA-256 511c3c74b13bb0cadc0596d0b706081e7b00f631d7296ec88a506d9db92491f7；旧 v2.12.20 release 已删除，只剩 v2.12.21；本次修复官方基线版本判断与更新前备份。

### v2.12.22 本地预览（待批准发布）
- 新增全局「我有话说」悬浮按钮与弹窗：可编辑多行文本、2000 字上限、自动保存草稿到 localStorage、自动显示授权机器码/版本/任教学科；动画：浮动呼吸、弹跳入场、按钮 hover/press。
- 留言渠道：点「去 GitHub 发给开发者」打开预填 title=[我有话说] <机器码> + body（机器码、版本、任教信息、时间、留言）的 GitHub Issues 新建页面（需 GitHub 账号）；或复制留言。issue 公开，含机器码与任教信息（不含学生数据）。
- 新增 GET /api/feedback/last?machine=：按机器码搜索 GitHub Issues 并读取评论，弹窗显示「开发者回复」（Ch88A 评论高亮为开发者回复）；刷新按钮；提示公开留言。开发者回复 GitHub Issue 评论后用户刷新可见。
- 已知限制：当前旧的自定义版（未装 v2.12.21/22）无法远程强制收到此版本；需一次性手动重装官方 tgz；装到 2.12.21+ 后官方基线更新检查才生效（官方基线=2.12.22）。

### v2.12.23 本地预览（待批准发布）
- 「我有话说」从右下角悬浮按钮移入左侧「设置」导航组（个人资料下方、关于上方），不再遮挡内容/占右下角空间。保留弹窗动画、草稿自动保存、机器码自动识别、GitHub issue 提交与开发者回复查看；FeedbackWidget 改为受控 open/onClose，由 PanelApp feedbackOpen 状态控制。

### v2.12.24 本地预览（待批准发布）——官方完整性校验，禁止自定义修改
- 新增 integrity.json：发布包里所有官方文件 SHA-256 清单（version 2.12.24）。
- 服务端 wbIntegrityCheck() 启动时校验；任意清单文件被改动/缺失/版本不一致 → 所有业务 API 返回 403（仅允许 /api/data 返回阻断信息、/api/update/*、/api/license/*）；/api/data 返回 integrityBlocked + integrity details。
- 客户端 PanelApp 增加「检测到非官方修改」阻断页（不改代码只能用官方版）：显示被修改/缺失文件、版本，只提供打开官方 Release 与复制校验信息；正常数据仍在本地，重装不丢失。
- 说明：这是本地部署的 SHA-256 完整性闸（防普通改文件/改版本号）；管理员可改验证代码本身，无法做到密码学上的绝对防篡改；如需更强需要将核心/授权放服务端或签名清单+私钥托管。

### v2.12.25 本地预览（待批准发布）
- 修复完整性清单在 pnpm 安装后误报：pnpm 会去掉 package.json 末尾换行；wbIntegrityCheck 对 package.json 统一 trimEnd 后哈希（其余文件原始字节）。重新生成 integrity.json（version 2.12.25）并全量安装核对。

### v2.13.0 本地预览（待批准发布）
- 加密备份恢复：新增 /api/backup/export|restore|scan|legacy-seal；口令 scrypt (N=16384) + AES-256-GCM；可跨电脑恢复；恢复前自动保存 pre-restore 密文；旧版明文 zip 扫描/加密清理。新增侧栏「设置→备份恢复」交互界面与 30 天备份提醒（localStorage）。
- 无障碍：Modal 增加 role=dialog/aria-modal、Tab 焦点陷阱、滚动锁定、关闭焦点恢复；FeedbackWidget 同样焦点陷阱；全局 focus-visible 样式。
- 我有话说隐私：默认匿名，不附任教信息与称呼；可选署名/是否附任教信息；机器码/版本保留。
- 安全：DOCX 预览再经 DOMParser 白名单清洗后才 dangerouslySetInnerHTML；README 修正模板/版本说明并注明可在 Windows 开启 BitLocker。
- 发布管线：package.json scripts.test/check；新增 test/run-regression.mjs、scripts/release-check.mjs、.github/workflows/regression.yml（静态 release-check）。
- 一键备课：4 本部分 OCR 书标 coverage=partial + coverageNote，并在电子教材来源行提示。

### v2.13.1 本地预览（待批准发布）
- README 新增旧版/自定义修改版升级指引（手动覆盖官方 tgz 一次）；关于弹窗增加一句提示。
- 尝试 Windows EFS 对测试目录启用文件加密：本机测试卷返回「不支持加密」，未启用 EFS；附件逐文件 AES-GCM 仍未完成。

### v2.13.2 本地预览（待批准发布）
- restart-helper 退出顺序改为先 SIGTERM 主进程，最多等 2.5s，仍存活才 SIGKILL；宿主同样先温和终止。配合更新前 confirm / 未保存课程表拦截。完整自动回滚仍未实现。

### v2.13.3 本地预览（待批准发布）——后端模块拆分起步
- 从 index.js 抽出 3 个独立 ESM 模块：backup-crypto.mjs（scrypt+AES-GCM 备份信封）、integrity.mjs（官方文件 SHA-256 校验）、feedback.mjs（GitHub Issue 按机器码查询与开发者回复）。index.js 通过 import 调用；路由行为不变。
- package.json files 加入 3 个新模块；index.js 行数减少；client.js 尚未拆分（受 window.__ModuleLoader__ 单文件加载方式约束，需要构建/加载器方案）。

### v2.13.4 本地预览（待批准发布）——大规模模块拆分：常量/脚本/学生字段
- 用 acorn AST 精确搬出 40 个纯常量声明到 3 个模块：python-scripts.mjs（18 个内嵌 Python/PowerShell 脚本字符串）、student-columns.mjs（学生信息/总览列定义与字段集）、constants.mjs（学科别名、运行时包、调色板等）。
- index.js 行数约 10746→10398（去掉 348 行）；导入引用不变；无逻辑改动。
- 此前已拆：backup-crypto.mjs / integrity.mjs / feedback.mjs。client.js 仍未拆；涉及 window.__ModuleLoader__ 单入口，需构建步骤。

### v2.13.5 本地预览（待批准发布）——client.js 首个 chunk 拆分
- 从 client.js 拆出 FeedbackWidget → client.feedback.js、BackupPanel → client.backup.js；两者用 window.__ModuleLoader__.load({id,chunk,factory}) 注册，入口通过 require.async 动态加载；删除原内联函数。
- 入口新增 wbLoadClientChunk 与 chunkComps 状态；点击「我有话说」「备份恢复」时加载，失败 toast 提示。
- package.files 增加两个 chunk；release-check 扫描 client*.js 做语法检查。其余视图/CSS 仍待拆分。

### v2.13.6 本地预览（待批准发布）——CSS + PrepView client chunks
- 把约 242KB 的 CSS 常量抽到 client.styles.js chunk；ensureStyle 改为等待 chunk 后用 WB_STYLE_CSS/WB_STYLE_VER 注入；apply 时 wbLoadClientChunk('styles')。
- 把 PrepView（约 34KB）抽到 client.prep.js chunk；view.name===prep 时懒加载，未加载显示 PencilSkeleton，失败 toast。
- client.js 字符数约 706KB→474KB。

### v2.13.7 本地预览（待批准发布）
- 真实验收发现：FeedbackWidget/BackupPanel chunk 返回导出名为 FeedbackWidget/BackupPanel，但 openLazy 用 key（feedback/backup）取 m[comp] 得到 undefined，弹窗不出现。改为显式 exportName 参数映射。PrepView 用 m.PrepView 正常。
- 已通过真机验证 PrepView chunk 可加载；修复后将重测两个弹窗 chunk。

### v2.13.8 本地预览（待批准发布）
- 我有话说改为本机主机收件箱：POST /api/feedback/send 加密写入 teaching/my-workbench/feedback.json（vault）；GET feedback/last 按机器码返回最近留言+主机回复；GET feedback/inbox、POST feedback/reply 仅 wbIsOwner 主机可用。FeedbackWidget 主按钮「📨 发送给主机」，不再 GitHub；主机收件箱在弹窗内可查看/回复（ownerMode）。
- publicData 增 pluginVersion；反馈弹窗版本 chip 改用 pluginVersion（不再显示 hostVersion v1.9.23）。
- CSS 新增 1250px 断点让 wb-home-2col 与 homegrid-2 单列、wb-col min-width:0，CSS_VER v61；针对 900px 窄窗布局溢出。

### v2.13.9 本地预览（待批准发布）
- 「我有话说」文案去主机化：主机收件箱→反馈收件箱；主机回复→开发者回复；发送给主机→发送给开发者；相关提示/失败信息/API 403 原因同步改名。

### v2.13.10 本地预览（待批准发布）
- 教学视频 iframe 加 sandbox（allow-scripts allow-same-origin allow-presentation，不含 top-navigation/popups）+ onLoad 检测内部跳转并还原视频地址；移除「在B站打开/全网搜视频/B站搜视频/学科网找优质课」外跳按钮，仅保留站内搜与全屏；提示倍速/清晰度在播放器内选择。
- B 站嵌入 URL 增 isOutside=true&autoplay=1&high_quality=1&qn=80&as_wide=1&danmaku=0。

### v2.13.11 本地预览（待批准发布）
- 修复 v2.13.10 的 onLoad 跳转还原守卫导致点内嵌播放器倍速/清晰度菜单就触发 load 重置、暂停、菜单点不了的问题：移除 onLoad 重置和 iframe ref；保留 sandbox（allow-scripts allow-same-origin allow-presentation，无 top-navigation/无 popups）阻止跳出网页。
- iframe allow 增加 encrypted-media；保持高清晰参数 isOutside/autoplay/high_quality/qn=80/as_wide/danmaku=0。

### v2.13.12 本地预览（待批准发布）——提醒不及时/重复/方式改进
- 课程提醒：由“lead 恰好等于 advance 的那一分钟”改为“上课前 0..advance 分钟窗口内一次”，错过的整分钟也能补到；key 改为 日期+课程id+开始时间，持久化到 settings.reminder.sent，跨重启/重复轮询有效。
- 备忘提醒：由 mins===memoTime 改为“当天到点后仍可补发一次”，key=日期+memoTime；成功后写 sent.alerts 数组（仅最近20条）。
- 提醒设置保存不再清空 sentToday/lastMorningBrief/lastMemoReminder（保留持久 sent），避免更改设置后重复提醒；早报增加持久 sent key。
- 发送成功才标记已发；发送失败会允许下一 tick 重试（不再先 set 再忽略结果）。
- 提醒方式：系统 Toast/Balloon 成功时补播放 SystemSounds Exclamation 声音；成功发送同时写 reminder.alerts，客户端同步数据后弹 15 秒页内 toast，避免只依赖 Windows 弹窗。

### v2.13.13 本地预览（待批准发布）
- 一键备课顶栏两个模式标签改为「① 电子备课」在前（默认打开）、「② 薄弱击破」在后；tab 状态初值 book。
- 增强顶栏 tabs 显眼度：字号14、加粗800、padding 8x18；默认半透明白描边、选中白底深青字+阴影；窄屏 wb-prep-tabstop 占满一行均分。CSS_VER v62。

### v2.13.14 本地预览（待批准发布）
- 更新下载：开发主机快速路径 —— 点击更新前查 teaching/my-workbench/updates/local-release/hds-teacher-workbench-<latest>.tgz，size/SHA256 与 GitHub asset 一致时直接标记 downloaded（route=本地发布包），不下载。
- 线上下载更短超时：gh-proxy 20s、GitHub 官方 60s（原 30s/9分钟），无响应也不会挂 9 分钟；总超时仍 10 分钟。

### v2.13.15 本地预览（待批准发布）
- 课程表内嵌提醒设置加「确认」「取消」：打开时快照 reminder；取消恢复 snapshot + ct.sctKey 并关闭，确认 await save() 成功后关闭；save() 改为返回 true/false。
- 课程表提醒设置面板按整体青色主题重排（渐变底、边框、字体、按钮、focus 样式）；改说明文案（后端提醒、DSH 关闭不即时、重新打开当天补发）。
- 删除 CourseTablePanel 旧的客户端 30 秒 Notification/course-push 提醒循环（与后端 startReminderLoop 重复来源）；移除 setFired 状态。

### v2.13.16 本地预览（待批准发布）
- 修复一键备课黑屏：v2.13.13 把默认 tab 改 book 后，catData 刚加载但 useEffect 尚未 setBookId 时 selVol=null，render 直接读 selVol.pages 抛 TypeError。加 `else if (!selVol)` 占位分支（正在打开电子教材…/暂无可用册次），由 effect 自动选首册后再显示阅读器。

### v2.13.17 本地预览（待批准发布）
- 新增 Windows 任务计划闹钟：wbSyncCourseAlarms 按周课表和提前分钟生成每周任务（前缀 HDSWorkbench-CourseAlarm-，去重按 weekday+HHMM 合并），移除旧任务后重建；course/save、reminder/save 和启动 3.5s 后自动同步。生成 alarm-toast.ps1（Windows Toast +提示音，失败退 MessageBox）与任务 payload 在 teaching/my-workbench/updates/alarms；不唤醒睡眠电脑。
- 测试工作区跳过真实任务（HDS_TEST_ALARMS=1 可强制）。

### v2.13.18 本地预览（待批准发布）
- 一键备课顶栏重排：←返回 → [①电子备课][②薄弱击破] → ⚡ 一键备课 → 分隔线 → 教师资料；两个 tab 移到标题左边，默认电子备课。CSS_VER v63，加 tabstop-left 间距和 900 以下均分换行。

### v2.13.19 本地预览（待批准发布）
- 电子教材阅读高清优化：默认 zoom 120%（原100），A+ 上限300%（原220），新增「高清」标记和「🔍 高清大图」按钮（150% + 收起右侧栏），教材图片可双击在100%/160%间切换，img loading=eager/decoding=async；CSS加入 image-rendering high-quality/-webkit-optimize-contrast。公开官方页图实测1303×1842（较官方696×983配额大）。CSS_VER v64。

### v2.13.20 本地预览（待批准发布）
- 改善提醒声音：新增 wbAlarmWavBuffer 生成 1.8s 两音提示 WAV（880/1175Hz×3）；系统通知 sendReminder 的 Toast 加 `<audio src=ms-winsoundevent:Notification.Looping.Alarm loop=true>`+duration long，并在 toast 后 SoundPlayer.PlaySync 自定义 WAV，失败再 SystemSounds/Beep。
- Task Scheduler alarm-toast.ps1 同样写入 alarm.wav 并用 SoundPlayer.PlaySync，Toast 加循环闹铃音频。
- sendReminder 新增 forceSystem 参数；新增 POST /api/reminder/alarm-test；课程表「发送测试通知」从浏览器静音 Notification 改为调用该接口，走真实系统闹钟音+通知路径。

### v2.13.21 本地预览（待批准发布）
- 电子教材阅读工具栏重排为两行：第一行 目录 / 上一页 / 页码 / 下一页 / 全屏阅读；第二行 本节起始 / A− / 百分比 / 高清 / A+ / 适合宽度 / 高清大图 / 宽屏阅读。CSS v65 加 barline 组、内边距收窄、窄屏紧凑。

### v2.13.22 本地预览（待批准发布）
- 一键备课阅读工具栏精简（v2.13.21 实机截图仍换行成 4 行）：目录→📚 教材目录；页码→「9 / 186」；全屏→⛶ 全屏；本节起始→节首 p9；适合宽度→适宽；去掉独立高清 chip；高清大图/宽屏保留。首行目录+翻页+全屏；次行缩放+适宽+高清大图+宽屏。内边距4x7、字号11.5、gap5。CSS_VER v66。

### v2.13.23 本地预览（待批准发布）
- 实机 v2.13.22 看到默认120%教材右侧被横向裁切（正文显示不完整），默认 zoom 改回100%（适合宽度），仍保留高清源图、A+到300%、高清大图150%+收侧栏、双击160%。

### v2.13.24 本地预览（待批准发布）
- 提醒新增可爱童声播报：edge-tts zh-CN-XiaoyiNeural，rate +8%、pitch +12Hz；voice-say.ps1（python -m edge_tts -> MP3 -> WPF MediaPlayer），无结果回退系统中文 SAPI；语音内容中文时间化（上午八点十分…你有…课…/另外今天还有N件待办…）。
- sendReminder 第4参 voiceText；系统渠道 toast+wav 后调用 voice-say.ps1；课程 tick 传入 wbVoiceCourse + wbVoiceMemo（开启备忘时合并）；备忘 tick 单独用亲切童声；/reminder/test、/alarm-test 也带语音文案。
- wbSyncCourseAlarms 的 Task Scheduler payload 加 voiceText（课程+备忘），写 voice-say.ps1，alarm-toast.ps1 响铃后调用；memo 文本/语音也加入定时任务正文。work/ pylibs 已安装 edge-tts。

### v2.13.25 本地预览（待批准发布）
- 修复 v2.13.24 童声未生效：Windows PowerShell 从 Rust/Electron 子进程里用 & 调原生 python 不产出，改用 .NET ProcessStartInfo 启动 python；新增 voice-tts.py 用 edge_tts.Communicate 写 MP3，仍失败回退 SAPI 中文语音。
- wbWriteVoiceSayScript 现在同时写 voice-say.ps1 + voice-tts.py。

### v2.13.26 本地预览（待批准发布）
- 童声音调提高：edge-tts zh-CN-XiaoyiNeural pitch 从 +12Hz 提高到 +30Hz（rate +8% 不变）。

### v2.13.27 本地预览（待批准发布）
- 童声音调再提高：pitch +30Hz → +50Hz（rate +8% 不变）。

### v2.13.28 本地预览（待批准发布）
- 成绩分析按实际满分：class/insight 不再写死满分150/及格90/优秀120；用 diagnosis.exam.full_score 与 pass_line/good_line，并按满分比例生成分数段标签。
- 新用户无 Python 自动安装：wbEnsurePortablePython 从 python.org 下载 3.12.10 embeddable，修正 _pth，下载 PyPI pip wheel 解压到 Lib\site-packages，再走既有依赖安装；pythonCandidates 增加 <工作区>/runtime/python/python.exe。
- 政治等主观题按 14.1/14.2 计分时：wbCropExpectedNos 取父题号 14–17；build_error_bank 将父题裁图挂到第14.1题.json等小问卡。

### v2.13.29 本地预览（待批准发布）
- 视频搜索改精准：客户端传 grade/subject/textbook/volume/lesson；查询词变短「七年级 数学 上册 有理数 教学视频」；服务端校验学科别名、年级/学段（拒绝六年级/其他年级/小学等错配），按考点/书名匹配排序；最多两次短查询，结果缓存按上下文区分。
- 头像重制为 17 学科×男/女=34 张 WebP（新增 道德与法治/历史/科学/书法/劳动/信息科技/心理健康），覆盖小学初中全部学科；defaultTeacherAvatar 映射别名；头像选择器自动显示 34 个。

### v2.13.30 本地预览（待批准发布）
- 视频搜索重修：B 站长词查询会返回营销/对外汉语等错误结果或 HTML。客户端默认查询改为紧凑「年级+学科+册别+课节 教学视频」；服务端最多尝试 4 条短查询：年级+学科（上册）、年级+学科 教学视频、初一/初二/初三别名、册别+课节；均按学科+年级严格过滤，零结果给明确提示。

### v2.13.31 本地预览（待批准发布）
- 头像全部重绘为更可爱 Q 版：大眼高光、腮红、小嘴；女生双丸子头+蝴蝶结/花发卡，男生蓬松短发；去掉眼镜，圆脸、粉嫩浅色背景。34张学科×男女。

### v2.13.32 本地预览（待批准发布）
- 成绩分析各报告彻底按真实满分：build_grade_report 的临界生区间(85-90/115-120/55-60)、分数段120/105/90/60、各标题和说明均按 FULL 等比例计算（政治80→及格48/优秀64；临界45.3–47.9等）；build_report Word/Excel 颜色图例也按 full 缩放，不再固定130/120/110/90。

### v2.13.33 本地预览（待批准发布）
- 按参考提示继续升级头像：每个学科加入专属道具（语文书本/数学圆规三角尺/英语单词本/物理灯泡/化学烧瓶/生物放大镜/地理地球仪/音乐音符/美术调色盘/体育篮球/道法天平/历史卷轴/科学原子/书法毛笔/劳动盆栽/信息电脑/心理爱心）；衣服与主色对应；女生四种发型轮换（短发、高马尾、丸子头、双辫）、男生四种（碎发、侧分、刺猬、运动发带）；保留Q版大眼腮红与学科徽章。

### v2.13.34 本地预览（待批准发布）
- 我有话说：时间从 UTC 切片改为本地时区格式化（09:09Z→17:09）；去掉匿名/署名两勾选框，新留言服务端强制带当前资料姓名/学段/学科/教材，旧匿名记录保持；用户留言与开发者回复均加20枚表情选择器。
- 开发者 ownerMode 页面独享「开发者·用户留言」收件箱：统计卡片（全部/待回复/已回复/今日）、筛选、搜索、列表+详情分栏、署名/机器码/时间、历史回复、内嵌表情回复框；普通用户页面保持原样。
- 头像显示区：侧栏头像28→44px（折叠26→38），强制正圆clip-path/object-fit cover/圆角与描边；头像选择器38→44px。

### v2.13.35 本地预览（待批准发布）
- 修复开发者收件箱样式未生效：新 CSS 已写入但 CSS_VER 仍是旧值导致浏览器沿用旧样式；将 CSS_VER 升到 2026-12-26-feedback-dev-inbox-v67，刷新后统计卡/筛选/搜索/分栏/回复框/表情/大头像样式全部生效。

### v2.13.36 本地预览（待批准发布）
- 开发者留言页布局：由 flex（在窄桌面自动换行堆叠）改 grid 两栏 300px + minmax(0,1fr)，并调低堆叠断点到700px；卡片宽1000/高780，列表和详情各自滚动、细滚动条；修复照片中列表与详情上下堆叠。CSS_VER v68。

### v2.13.37 本地预览（待批准发布）
- 头像改为用户提供的「学科头像-透明底PNG-32枚.zip」：16学科×男/女共32枚，原1536 PNG缩到512 RGBA（透明底、优化后合计8.8MB）；包含新增综合实践；移除旧自绘webp素材/书法心理健康独立头像，书法暂映射语文、心理健康暂映射道法兜底；groups 16 → 32 PNG，内嵌接口 image/png，URL加 &v=png32-20261226 破缓存，CSS_VER v69，avatar-img 背景 transparent，小学初中学科选项加综合实践。

### v2.13.38 本地预览（待批准发布）
- 我有话说聊天表情从20扩到7组140枚（常用/笑脸/手势/爱心/学习/自然/庆祝），分类标签+可滚动面板，用户留言与开发者回复共用；CSS_VER v70。

### v2.13.39 本地预览（待批准发布）
- 修复44px侧栏头像与下方「功能」标题重叠：移除「功能」分组标题，nav-head 底部间距6→12px，nav-profile min-height:44px；CSS_VER v71。

### v2.13.40 本地预览（待批准发布）
- 彻底修复侧栏头像重叠：nav-head 加内联 marginBottom:10px（即使旧 CSS chunk 缓存也会留出间距）；CSS padding 回 6 + margin 10 = 16px，CSS_VER v72。

### v2.13.41 本地预览（待批准发布）
- 找到头像重叠真因：侧栏是纵向 flex 且总内容高于视口，nav-head 默认 flex-shrink:1，被压到约28px，44px头像溢出到搜索项。nav-head 内联 flex:0 0 auto + minHeight:44px；CSS min-height 44、align center、flex none；nav-group flex none。CSS_VER v73。

### v2.13.42 本地预览（待批准发布）
- 修复点后面几个导航（教案工坊/中考说题/设置项等）页面停在中间：去掉按key恢复旧滚动位置，所有view.name/classId切换后40ms内 scrollTo top；navItem点击立即重置 .wb 主滚动、navRef侧栏滚动与 scrollMem，同一按钮重复点击也回顶。

### v2.13.43 本地预览（待批准发布）
- 开发者留言后台按客服聊天参考重构：4个等宽白色统计卡、36px统一控件（分段Tab/搜索/刷新）、带头像的留言卡片列表（姓名/时间/学段学科/摘要/已回复或待回复标签）、右栏会话头部+用户ID/会话ID、左白右青聊天气泡、底部固定输入框（Ctrl+Enter发送）、表情按钮、细滚动条。CSS_VER v74。

### v2.13.44 本地预览（待批准发布）
- 开发者留言后台缩小用户区域：modal宽1060→960、高820→760、左列表栏310→260；头像列表38→32/消息30→27/详情42→38；卡片padding/间距收紧；用户气泡最大宽84%→72%、开发者78%；CSS_VER v75。

### v2.13.45 本地预览（待批准发布）
- 第二轮缩小开发者聊天后台：modal 960→800宽/760→680高；列表列260→220；头像32/27/38→30/25/32；详情人名15→13.5、状态/会话ID/时间/气泡/输入框/发送按钮都同步缩小，抬头间距压缩；CSS_VER v76。

### v2.13.46 本地预览（待批准发布）
- 第三轮显著缩小开发者留言后台：modal 800→640宽/680→600高；user list 220→180；头像30/25/32→28/23/28；标题18→16、统计数24→20、控件34→30、人名13.5→13、气泡12→11.5、回复框56→50、发送按钮30→28；整体padding收紧。CSS_VER v77。

### v2.13.47 本地预览（待批准发布）
- 开发者留言后台增加删除对话：详情头部「🗑 删除」→ 行内确认「删除这条对话？删除后无法恢复」→确认删除；owner-only POST /my-workbench/api/feedback/delete 从加密 feedback.json 移除该thread并返回 remaining；UI 清草稿、刷新收件箱自动选下一条。测试增加删除后inbox/last验证。CSS_VER v78。

### v2.13.48 本地预览（待批准发布）
- 开发者留言后台改 QQ 式：全局标题改成 💬 用户留言；左侧窄栏搜索+刷新图标+小分段tab+4个迷你统计+扁平会话列表（选中淡青左竖条）；右侧聊天区头/气泡/底部无边框输入区；开发者回复右侧加「我」头像；保留删除与确认、表情、Ctrl+Enter。CSS_VER v79。

### v2.13.49 本地预览（待批准发布）
- 修复新用户中考说题 TRANSPORT 失败：DSH 默认模型有 reasoning 时降为 low、重试降低 maxTokens 至5000；全量两段失败后改用精简提示重试；仍失败自动生成 22 页本地全学科基础版（OCR原题图+学科术语框架，不再直接报错）。返回 fallback 标志，客户端提示可稍后重试 AI 完整版。
- 全学科输出：shuoti_ai_deck.py 中封面/结尾硬编码「初中数学 · 中考说题」改为读取 spec.subject，如「初中英语 · 中考说题」；书名兜底也按学科。所有9科同样使用。

### v2.13.50 本地预览（待批准发布）
- 官方防篡改升级：integrity.mjs 除SHA-256外验证 integrity.json 的 Ed25519 官方签名（公钥内置，私钥仅存 D:\DeepSeek_workspace\_signing_keys 不发布）；新增 extra 检测，官方插件目录出现未经授权的新文件即暂停；block 页明确禁止本地改架构/增加功能并列出被改/缺失/新增；package.json files 纳入 integrity.sig；release-check 调 checkOfficialIntegrity 验证签名+清单+extra；README补官方完整性保护说明。清理了误入清单的 __pycache__。

### v2.13.51 本地预览（待批准发布）
- 非数学学科按学科特点重做（数学不动）：错题库准入策略—英语只收单选/词汇（不收阅读/完形单个选项）；语文只收积累运用；物理基础/单选；化学选择/填空；道法/历史/地理/生物选择题；原卷裁剪错题库与无纸回退库统一过滤；个人练习原题重做只取可独立成题项，阅读/完形/实验/计算/材料/写作转入完整情境专项训练。
- 学科提分训练 prompt 按9科专家视角重写：英语完整语篇+全套小题/语法微专题/写作，语文完整文本+阅读古诗文+写作，物理化学完整实验与规范计算，道法历史材料论证，地理生物图文探究；不再机械沿用数学同类型变式；文档改称学科提分专项训练（文件名兼容）。
- 已重新签名 integrity.json/integrity.sig。

### v2.13.52 本地预览（待批准发布）
- 修改后的工作台也保留官方更新通道：新增 IntegrityBlockedPage，完整性暂停页显示改/缺/增清单，并可直接「下载官方最新版并修复」→显示进度→确认自动重启安装；保留重新检查更新、打开官方发布页、复制校验信息。
- `/api/update/auto` 在 body.force 或 wbIntegrityCheck 失败时允许 `wbAutoUpdateRun(forceOfficial=true)` 即使版本号不旧也重下并重装官方签名包，修复后工作台恢复。更新/状态接口仍在 integrity allow-list。

### v2.13.53 本地预览
- 修正 update/auto 兼容性：不读取请求体，完整性失败时自动 forceOfficial（避免破坏既有自动更新调用/测试）；静态更新测试 typo 修正。

### v2.13.54 本地预览
- 更新下载源优先国内镜像：gh-proxy.com → ghfast.top → ghproxy.net → GitHub 官方线路；前3路各20秒超时、官方60秒，失败自动下一路并SHA-256验证。

### v2.13.55 本地预览（待批准发布）
- 电子课本目录全学科重构：官方 detail 的 ebook_mapping + national_lesson trees 生成官方目录（353 本可用），合并/补齐旧 OCR 69 本；prep-toc=361本书，2346章，10177个可点击条目，0重复ID，所有page在1..pages内。9个初中学科标准版上/下册全部有真实目录。
- 为新增条目自动生成 9206 条学科基础导读（prep-briefs 总 10817），点击不等待模型，不产生 TRANSPORT；旧ID能按 title+page 唯一匹配的保留复用。
- 前端：册次按钮/章节标签/课节卡片点击即 selectItem → 关闭弹窗+跳到对应页（不二次点击）；说明文案更新。
- /api/prep/catalog 一律先走动态官方索引（不再先命中旧数学固定目录），pages 缺失用 toc.pages 回退。
- 强制教材版本：Onboarding/ProfileEditor submit校验+按钮disabled；server /profile/save 拒绝空教材版本并给出原因；done但缺教材版本的老用户也会回注册表单补填。
- 新测试待写：9学科catalog目录覆盖、one-click handler、profile缺版本拒绝。

### v2.13.56 本地预览
- 更正 README 覆盖数字（353 official + OCR union = 361 有目录；2346章/10177条目）；新增 test/textbook-all-subjects.mjs：9学科人教版/统编版上下册全部动态 catalog 验证、10177 页范围0坏点、空教材版本被 server 拒绝、one-click handlers 通过（SUMMARY subjects=9 chapters=123 items=565 fail=0）。

### v2.13.57 本地预览
- 修复官方目录节点ID跨书碰撞（118项，共用同一ebook tree导致item id相同，briefs可能串书）：所有官方新章节/课节ID加book uuid前缀，prep-briefs同步重键；复核全局chapter+item ID无重复、0页码越界、0缺brief、361本书/2346章/10177条。
- 教材版本必填校验、9学科catalog测试仍通过。

### v2.13.58 本地预览
- 强制教材版本补充：done但缺教材版本的旧资料进入不可退出的补填表单（hardTextbook=true隐藏退出）；新注册提交仍必须教材版本非空；server端空版本拒绝不变。

### v2.13.59 本地预览（待批准发布）
- GitHub 账户改名 Ch88A → H-LOVE-C：更新 UPDATE_REPO、官方 release/更新检查/下载源 URL、反馈 Issues API、package repository/homepage/bugs、客户端兜底链接、安装计数 key 和相关测试基准。GitHub 旧链会自动重定向，但新版本不再依赖旧名。
- 新仓库路径 H-LOVE-C/hds-teacher-workbench；旧仓库链接实测 200 重定向到新全名。

- 修复当前页直接更新：暂停页主按钮 POST update/auto?force=1（即使 WB_INTEGRITY_CACHE 误为 ok 也强制重下官方最新包）；旧的 done 状态不再禁用按钮、不再显示“无需更新”假完成，改为“重新下载官方最新版并修复”。

### v2.13.60 本地预览（待批准发布）
- 更新下载时限按用户要求调整：国内镜像不设总时长；只有连续60秒没有任何字节进度才中止当前线路并切换下一路（gh-proxy.com → ghfast.top → ghproxy.net → GitHub官方线路），持续有进度就下载到完。移除原10分钟全局限制和2/6万毫秒总时限；每个chunk重置watchdog。

### v2.13.61 本地预览
- 镜像卡住自动切换加固：无进度看门狗由60s改30s；到点同时 `reader.cancel()` + `AbortController.abort()`，并用 stalledThisTry 标志确保即使 cancel 让 read 返回 done 也进入下一线路而不是「不完整」报错。持续有字节进度就不触发，不设总时长。

### v2.13.62 本地预览（待批准发布）
- 修复改名后运营面板「使用用户 0」：匿名安装计数 key 不能跟着 GitHub 改名换（新 key 空 404），WB_INSTALL_COUNTER_KEY 回退旧 key Ch88A/hds-teacher-workbench-users-v1（旧值4）。已把新 key 临时补计数到4，当前 v2.13.61 面板刷新即显示4；后续版本直接读旧 key。GitHub 下载数来自改名后同仓库 releases，26 即真实累计（v2.13.61 3 + v2.13.60 8 + v2.13.59 8 + v2.13.27 3 + 其他历史）。

### v2.13.63 本地预览（待批准发布）
- 电子课本翻页实时同步课时（全学科）：useEffect 监听 bookId/bookPage/itemId，按印刷页(bookPage-pageOffset)取目录 items 中 page ≤ printed 的最大起始页课节；同页多课时保留当前选中项。自动 setItemId/setDirCh/openCh，不改 bookPage。
- 教研卡 useEffect 依 itemId 重新取 prep/lesson；教学视频自动跟随：itemId 或 sideTab=video 时按当前课时 vq 自动 searchVideos(qNow)，用 videoSearchSeq/useRef 防旧请求回写，取消 videosLoad 早退；进入视频标签即补搜。已验证数学9上 p12→25.2 降次，p18→25.3，p26→小结；全361本页扫描 9636 次课时切换。
