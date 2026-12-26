// HDS 教师工作台：从 index.js 抽出的constants模块
export const WB_RUNTIME_PACKAGES = [
  { module: 'docx', spec: 'python-docx' },
  { module: 'openpyxl', spec: 'openpyxl' },
  { module: 'pptx', spec: 'python-pptx' },
  { module: 'lxml', spec: 'lxml' },
  { module: 'PIL', spec: 'Pillow' },
  { module: 'numpy', spec: 'numpy' },
  { module: 'fitz', spec: 'PyMuPDF' },
  { module: 'requests', spec: 'requests' },
  { module: 'rapidocr_onnxruntime', spec: 'rapidocr_onnxruntime' },
];

export const TEACHER_AVATAR_GROUPS = [['chinese','语文'],['math','数学'],['english','英语'],['physics','物理'],['chemistry','化学'],['biology','生物'],['geography','地理'],['music','音乐'],['art','美术'],['pe','体育'],['morality','道德与法治'],['history','历史'],['science','科学'],['it','信息科技'],['labor','劳动'],['practice','综合实践']];

export const SHEETS_JOB = { running: false, startedAt: 0, finishedAt: 0, examGuid: '', examName: '', classId: '', className: '', subject: '', total: 0, done: 0, files: [], failed: [], error: '' };

export const WB_SUBJECT_ALIASES = { '道法': '道德与法治', '思想品德': '道德与法治', '思想政治': '政治', '思政': '政治', '外语': '英语', '英文': '英语', '生物与地理': '生物', '信息': '信息技术', '信息技术教育': '信息技术', '劳作': '劳动', '通用技术': '通用技术' };

export const WB_COMMON_SUBJECTS = ['语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理', '道德与法治', '科学', '信息技术', '体育', '音乐', '美术', '心理'];

export const PALETTE = ['#4C7DF0', '#12A594', '#E0733B', '#8B5CF6', '#D64557', '#2E9E5B', '#B58900', '#0E8FB8'];

export const WB_CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

export const WB_LESSON_TEMPLATE_SHA256 = 'b7a32456b35fd174acf1f84e4817a8cad8d785916d542d909730f406faee7393';

export const WB_LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'];

export const WB_INSTALL_COUNTER_KEY = 'H-LOVE-C/hds-teacher-workbench-users-v1';

export const WB_INSTALL_COUNTER_BASE = 'https://abacus.jasoncameron.dev';

export const UPDATE_REPO = 'H-LOVE-C/hds-teacher-workbench';

export const CUSTOM_AVATAR_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export const WB_PREP_SEEDS = {
  '25-1': { standards: '依据《义务教育数学课程标准（2022年版）》，理解一元二次方程的概念，能把方程化为一般形式 ax²+bx+c=0（a≠0），发展模型观念。', keyPoints: ['理解一元二次方程的概念及一般形式，识别二次项、一次项系数和常数项', '会判断方程是否为一元二次方程，注意二次项系数 a≠0'], difficulties: ['从实际问题中抽象等量关系并列出方程', '含参数方程中二次项系数不为 0 的隐含条件'], examples: [{ title: '教材典型例题', problem: '把 3x(x−1)=5(x+2) 化成一元二次方程的一般形式，并写出二次项系数、一次项系数和常数项。', method: '去括号得 3x²−3x=5x+10，移项、合并同类项得 3x²−8x−10=0。二次项系数为 3，一次项系数为 −8，常数项为 −10。' }], examPoints: ['高频：判断一元二次方程、化一般式、指出各项系数', '常见易错：忽略二次项系数不为 0，或符号写错'], summary: '认识一元二次方程是本章的起点：先认清“一元”“二次”“整式方程”三个关键词。' },
  '26-1': { standards: '依据《义务教育数学课程标准（2022年版）》，理解二次函数的概念，能结合具体情境分析变量之间的关系。', keyPoints: ['理解二次函数的定义：y=ax²+bx+c（a≠0）', '会判断函数是否为二次函数，能由实际问题列出二次函数关系式'], difficulties: ['从实际情境中确定自变量、因变量及变化关系', '由关系式判断二次函数并指出对应系数'], examples: [{ title: '典型例题', problem: '若 y=(m−2)x²+3x−1 是二次函数，求 m 的取值范围。', method: '二次项系数不为 0，所以 m−2≠0，即 m≠2。' }], examPoints: ['高频：判断二次函数、求参数范围', '常考：根据数量关系列二次函数解析式'], summary: '抓住二次函数的“次数为 2、二次项系数不为 0”两个条件。' },
  '28-1': { standards: '依据《义务教育数学课程标准（2022年版）》，通过具体实例认识平面图形关于旋转中心的旋转，探索旋转的基本性质，发展几何直观与推理能力。', keyPoints: ['认识旋转的三要素：旋转中心、旋转角、对应点', '掌握旋转的性质：对应点到旋转中心的距离相等，对应点与旋转中心连线的夹角等于旋转角，旋转前后的图形全等'], difficulties: ['在复杂图形中准确识别旋转中心、旋转角与对应点', '运用旋转的性质进行推理证明和作图，体会旋转变换思想'], examples: [{ title: '典型例题', problem: '△ABC 绕点 O 旋转得到 △A′B′C′，若 ∠AOA′=60°，OA=3，求 OA′ 的长及旋转角。', method: '由旋转的性质，OA′=OA=3；对应点 A、A′ 与旋转中心 O 的连线夹角 ∠AOA′=60°，所以旋转角为 60°。旋转前后的图形全等，对应线段相等、对应角相等。' }], examPoints: ['高频：旋转的性质、旋转作图与对应关系', '常考：利用旋转构造全等、求角度或线段长'], summary: '转一转：先找旋转中心，再定旋转角，用全等关系解题。' }
};
