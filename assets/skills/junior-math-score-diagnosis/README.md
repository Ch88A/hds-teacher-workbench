# 初中数学成绩分析与错题库（DSH 技能）

一套给初中数学老师用的「考后流水线」：读成绩 → 出 Word/Excel/PPT 质量分析 → 建错题库 → 按知识点或考试组卷 → 自动上传学校 NAS。

## 能做什么

| 场景 | 产物 |
|---|---|
| 单个班考后诊断 | Word 报告（分数段配色）+ Excel（每人卷面、点开即看的个人练习）+ 每人一份练习 |
| 整年级/多年级质量分析 | Word（10 章）、Excel（5 表）、PPT（13 页，套学校模板） |
| 错题库 | 按「年级得分率 ≤65%」收录题图（保留原题版式与图形），带索引、错题册、答案页 |
| 组卷 | 按知识点 / 按考试 / 按题号，A4 卷面、答案页可附 |
| 归档 | 自动上传到飞牛 NAS 的「学校错题库」 |
| 多次考试 | 快照对比（进退步、班级排名变化），不自动对比，先问 |

## 安装

**Windows（推荐）**

```powershell
# 解压后进入 junior-math-score-diagnosis 目录
.\install.ps1                 # 装到当前目录 .agents\skills\
.\install.ps1 -Target user    # 装到用户级 %USERPROFILE%\.dsh\skills\
```

**macOS / Linux**

```bash
./install.sh            # 默认装到 ~/.dsh/skills
```

脚本会：复制技能 → 装依赖（python-docx / openpyxl / python-pptx / lxml / Pillow / PyMuPDF）→ 提示验证命令。

**手动安装**：把整个目录放到 `~/.agents/skills/`（项目级）或 `~/.dsh/skills/`（用户级）即可，重启会话后技能列表会出现 `junior-math-score-diagnosis`。

## 三步上手

### 1. 成绩 → 质量分析

```powershell
python scripts/build_grade_report.py --data-dir data --out-dir 输出 --prefix 质量分析 --save-history history
```
- `data/` 放每个年级一份 `scores-<年级>.json`（由 `load_qitian.py` 解析七天网络原始分报告，或 `load_scores.py` 读 Excel 生成）。
- 产出 `质量分析-七八九3年级.docx / .xlsx / .pptx`。
- `--save-history` 存快照，下次分析前用 `snapshot.py --find` 找上一次，先问「要不要对比」。

### 2. 原卷 + 成绩 → 错题库

按 `references/error-bank.md` 的目录约定与坐标格式操作：扫描卷 200dpi 渲染 → 标尺定位 → `crop_config.json` 写坐标 → 切图 → 入库。阈值默认 **65%**，跨考试累积。

### 3. 组卷

```powershell
python scripts/make_paper.py --bank 错题库 --by-topic 全等三角形 --out 重组卷.docx --with-answers
python scripts/make_paper.py --bank 错题库 --by-exam 第一次月考 --grade 八年级 --out 重做卷.docx
python scripts/make_paper.py --bank 错题库 --ids 八年级:Q13 八年级:Q18 --out 小卷.docx
```
- 卷面 A4：标题、班级/姓名/得分栏、按选择/填空/解答分组、连续编号并注明「原卷 X 年级第 N 题」，解答题留 3 行答题线。
- `--with-answers` 卷末附答案页。

## 自动上传到学校 NAS

`build_bank.py` 完成后自动调用 `upload_bank.py` 上传到 `学校错题库/`；跳过加 `--no-upload`。

- 未登录时依次取凭据：`--user/--pass` → 环境变量 `NAS_USER/NAS_PASS` → `scripts/.nas_credentials.json` → **提示输入账号密码**。
- 退出码：0 成功、2 需要登录、3 账号或密码错误。
- 只新增/覆盖，不删除；可反复重跑。按考试分目录加 `--exam 2026秋第二次月考`。

```powershell
python scripts/upload_bank.py --bank 错题库 --user 账号 --pass 密码
node scripts/nas_upload.mjs --src 上传目录 --dry-run   # 只演练不上传
```

> 上传用 Edge/Chrome 无头浏览器 + CDP；需要 Node.js 18+。凭据文件是明文，建议用完删除。

## 常用脚本

| 脚本 | 用途 |
|---|---|
| `load_qitian.py` / `load_scores.py` | 解析成绩，生成 scores-*.json |
| `build_grade_report.py` | 多年级 Word/Excel/PPT 质量分析 |
| `build_report.py` / `diagnose.py` | 单班诊断 |
| `exam_quality.py` | 难度、区分度、信度、易中难 |
| `snapshot.py` / `compare_report.py` | 快照与两次考试对比 |
| `make_paper.py` | 按知识点/考试/题号组卷 |
| `upload_bank.py` / `nas_upload.mjs` | 上传错题库到 NAS |
| `log_evolution.py` / `evolve.py` | 技能自检与进化记录 |

## 口径与规矩

- 及格 60%、优秀 80%、低分 40%（150 分制：90 / 120 / 60）。
- 「失分过半」= 班级得分率 ≤50%；错题库 = **年级得分率 ≤65%**，两者不混用。
- 报告只到年级/班级/题目三层，不出现学生姓名与个人排名；对比只说进步/持平/退步人数。
- 分层编班的年级先同层比、再看增值。
- 颜色：表头深青 `#007A8F`、预警砖红 `#B42318`、正文近黑；红只标异常。

## 目录

```
junior-math-score-diagnosis/
├── SKILL.md                # 技能主文档（步骤 0.5–8）
├── README.md
├── requirements.txt
├── install.ps1 / install.sh
├── assets/                 # 学校 PPT 模板、卷面映射示例
├── references/             # 正式分析框架、诊断规则、错题库、知识图谱、进化日志
└── scripts/                # 全部脚本
```

## 常见问题

- **没有 seven-day 报告？** 用 `load_scores.py` 读 Excel（姓名、班级、各题得分）。
- **PPT 想换模板？** `--template 新模板.pptx`；不用模板加 `--no-template`。
- **题图缺图/缺行？** 改 `crop_config.json` 里该题的 `y`（150dpi 半页坐标），重跑切图；跨页题用 `parts`。
- **上传提示需要登录？** 给 `--user/--pass` 或手动登录一次浏览器复用会话。

## 版本

当前 `0.17.0`。改动记录见 `references/evolution-log.md`。
