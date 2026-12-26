// HDS 教师工作台：从 index.js 抽出的student-columns模块
export const STUDENT_INFO_COLUMNS = [
  { key: '_no', label: '序号', width: 6 },
  { key: 'rollStatus', label: '学籍', width: 12, aliases: ['学籍状态', '学籍情况', '学籍类型', '学籍类别', '学生学籍', '学籍所在学校'] },
  { key: 'name', label: '学生姓名', width: 12, aliases: ['姓名', '学生', '学生名字', '名字', '学生名称'] },
  { key: 'gender', label: '性别', width: 7, aliases: ['学生性别'] },
  { key: 'idCard', label: '身份证号码', width: 21, aliases: ['身份证号', '身份证', '公民身份号码', '公民身份证号码', '公民身份证号', '居民身份证号码', '居民身份证号', '身份证件号码', '身份证件号', '证件号码', '学生身份证号', '学生身份证号码'] },
  { key: 'birthDate', label: '出生日期', width: 12, aliases: ['出生年月', '出生年月日', '生日', '出生时间'] },
  { key: 'age', label: '年龄', width: 7, aliases: ['周岁', '学生年龄'] },
  { key: 'boarding', label: '是否住宿', width: 10, aliases: ['住宿', '住宿情况', '是否住宿生', '是否住校', '住校', '住校情况', '是否寄宿', '寄宿', '寄宿情况', '住宿方式'] },
  { key: 'smallTable', label: '小饭桌', width: 9, aliases: ['是否小饭桌', '是否住小饭桌', '住小饭桌', '小饭桌情况', '是否吃小饭桌', '是否在小饭桌', '是否入托'] },
  { key: 'leftBehind', label: '留守儿童', width: 10, aliases: ['是否留守儿童', '是否留守', '留守', '留守情况', '留守学生', '是否留守学生'] },
  { key: 'guardian', label: '监护人', width: 11, aliases: ['监护人姓名', '法定监护人', '监护人名字'] },
  { key: 'relation', label: '与学生关系', width: 11, aliases: ['关系', '和学生关系', '与学生关系（称谓）', '监护人关系', '称谓', '与学生关系', '监护关系', '亲属关系', '关系称谓'] },
  { key: 'guardianPhone', label: '联系方式', width: 15, aliases: ['联系电话', '监护人联系方式', '监护人手机号', '监护人手机', '监护人手机号码', '监护人电话', '监护人号码', '手机号', '电话', '手机', '联系方式（监护人）', '主要联系电话', '第一联系人电话'] },
  { key: 'migrant', label: '随迁子女', width: 10, aliases: ['是否随迁子女', '是否随迁', '随迁', '随迁情况', '随迁子女情况', '是否随迁学生'] },
  { key: 'economic', label: '经济困难', width: 14, aliases: ['家庭经济困难', '经济困难情况', '家庭经济困难情况', '是否经济困难', '家庭经济状况', '经济状况', '困难情况', '困难类型', '困难类别', '是否困难'] },
  { key: 'familySituation', label: '家庭情况', width: 20, wide: true, aliases: ['家庭基本情况', '家庭状况', '家庭情况说明', '家庭成员情况', '家庭简介'] },
  { key: 'address', label: '家庭地址', width: 22, wide: true, aliases: ['家庭住址', '住址', '地址', '现住址', '家庭详细地址', '详细地址', '户籍地址', '户籍所在地', '联系地址', '通讯地址', '家庭所在地'] },
  { key: 'father', label: '父亲姓名', width: 11, aliases: ['父亲', '父', '爸爸', '父亲名字', '父亲姓名', '爸爸姓名'] },
  { key: 'fatherPhone', label: '父亲电话', width: 14, aliases: ['父亲电话', '父亲手机', '父亲手机号', '父亲手机号码', '父亲联系电话', '父亲联系方式', '父亲号码', '爸爸电话', '爸爸手机', '爸爸手机号', '爸爸联系电话'] },
  { key: 'fatherIdCard', label: '父亲身份证号码', width: 21, aliases: ['父亲身份证号', '父亲身份证', '父亲身份证件号码', '父亲身份证件号', '父亲证件号码'] },
  { key: 'mother', label: '母亲姓名', width: 11, aliases: ['母亲', '母', '妈妈', '母亲名字', '目前亲姓名', '母亲姓名', '妈妈姓名'] },
  { key: 'motherPhone', label: '母亲电话', width: 14, aliases: ['母亲电话', '母亲手机', '母亲手机号', '母亲手机号码', '母亲联系电话', '母亲联系方式', '母亲号码', '妈妈电话', '妈妈手机', '妈妈手机号', '妈妈联系电话'] },
  { key: 'motherIdCard', label: '母亲身份证号码', width: 21, aliases: ['母亲身份证号', '母亲身份证', '母亲身份证件号码', '母亲身份证件号', '母亲证件号码', '家长身份证号码', '家长身份证号'] },
  { key: 'parentContact', label: '家长联系电话', width: 15, aliases: ['家长联系电话', '家长电话', '家长手机', '家长手机号', '家长手机号码', '家长联系方式', '家长号码', '家长联系电话（备用）', '备用联系电话', '紧急联系电话'] },
  { key: 'cardHolder', label: '账户名', width: 12, aliases: ['持卡人', '开户名', '户名', '银行卡户名', '账户名', '账户名称', '开户人', '开户人姓名', '户主姓名'] },
  { key: 'bankCard', label: '账号', width: 21, aliases: ['银行卡账号', '银行卡号', '银行卡号码', '银行账号', '银行帐号', '银行账户', '储蓄卡号', '借记卡号', '卡号', '账号/卡号'] },
];

export const STUDENT_OVERVIEW_COLUMNS = [
  {
    "key": "_no",
    "label": "序号",
    "group": "学生",
    "width": 6
  },
  {
    "key": "name",
    "label": "姓名",
    "group": "学生",
    "width": 12
  },
  {
    "key": "gender",
    "label": "性别",
    "group": "基本信息",
    "width": 8
  },
  {
    "key": "birthDate",
    "label": "出生日期",
    "group": "基本信息",
    "width": 13
  },
  {
    "key": "idCard",
    "label": "身份证号",
    "group": "基本信息",
    "width": 23
  },
  {
    "key": "leftBehind",
    "label": "是否留守儿童",
    "group": "基本信息",
    "width": 15
  },
  {
    "key": "rollStatus",
    "label": "学籍",
    "group": "学籍信息",
    "width": 10
  },
  {
    "key": "rollNo",
    "label": "学籍号",
    "group": "学籍信息",
    "width": 22
  },
  {
    "key": "boarding",
    "label": "是否住宿",
    "group": "住宿情况",
    "width": 12
  },
  {
    "key": "smallTable",
    "label": "是否住小饭桌",
    "group": "住宿情况",
    "width": 15
  },
  {
    "key": "smallTableName",
    "label": "小饭桌名称",
    "group": "住宿情况",
    "width": 16
  },
  {
    "key": "smallTableAddress",
    "label": "小饭桌地址",
    "group": "住宿情况",
    "width": 26,
    "wide": true
  },
  {
    "key": "smallTableFloor",
    "label": "住宿楼层",
    "group": "住宿情况",
    "width": 12
  },
  {
    "key": "address",
    "label": "家庭地址",
    "group": "家庭与监护",
    "width": 26,
    "wide": true
  },
  {
    "key": "familySituation",
    "label": "家庭情况",
    "group": "家庭与监护",
    "width": 24,
    "wide": true
  },
  {
    "key": "father",
    "label": "父亲",
    "group": "家庭与监护",
    "width": 10
  },
  {
    "key": "fatherPhone",
    "label": "父亲电话",
    "group": "家庭与监护",
    "width": 16
  },
  {
    "key": "fatherIdCard",
    "label": "父亲身份证号",
    "group": "家庭与监护",
    "width": 23
  },
  {
    "key": "mother",
    "label": "母亲",
    "group": "家庭与监护",
    "width": 10
  },
  {
    "key": "motherPhone",
    "label": "母亲电话",
    "group": "家庭与监护",
    "width": 16
  },
  {
    "key": "motherIdCard",
    "label": "母亲身份证号",
    "group": "家庭与监护",
    "width": 23
  },
  {
    "key": "guardian",
    "label": "监护人",
    "group": "家庭与监护",
    "width": 11
  },
  {
    "key": "guardianPhone",
    "label": "监护人手机号",
    "group": "家庭与监护",
    "width": 18
  },
  {
    "key": "cardHolder",
    "label": "持卡人",
    "group": "银行卡",
    "width": 11
  },
  {
    "key": "bankCard",
    "label": "银行卡账号",
    "group": "银行卡",
    "width": 23
  },
  {
    "key": "note",
    "label": "备注",
    "group": "其他",
    "width": 24,
    "wide": true
  },
  {
    "key": "_progress",
    "label": "建档进度",
    "group": "填写情况",
    "width": 12
  }
];

export const STUDENT_PROFILE_LABELS = {
  rollStatus: '学籍', rollNo: '学籍号', idCard: '身份证号码', gender: '性别', leftBehind: '留守儿童', boarding: '是否住宿', smallTable: '小饭桌',
  smallTableName: '小饭桌名称', smallTableAddress: '小饭桌地址', smallTableFloor: '住宿楼层', address: '家庭地址',
  guardian: '监护人', guardianPhone: '联系方式', father: '父亲姓名', fatherPhone: '父亲电话', fatherIdCard: '父亲身份证号码', mother: '母亲姓名',
  motherPhone: '母亲电话', motherIdCard: '母亲身份证号码', familySituation: '家庭情况', cardHolder: '账户名', bankCard: '账号',
  birthDate: '出生日期', note: '备注', relation: '与学生关系', migrant: '随迁子女', economic: '经济困难', parentContact: '家长联系电话', age: '年龄',
};

export const STUDENT_PROFILE_LIMITS = {
  rollStatus: 40, rollNo: 40, idCard: 18, gender: 8, leftBehind: 8, boarding: 8, smallTable: 8, smallTableName: 60,
  smallTableAddress: 200, smallTableFloor: 40, address: 200, guardian: 40, guardianPhone: 40,
  father: 40, fatherPhone: 40, fatherIdCard: 18, mother: 40, motherPhone: 40, motherIdCard: 18, familySituation: 500, cardHolder: 50,
  bankCard: 40, birthDate: 10, note: 500, relation: 40, migrant: 8, economic: 200, parentContact: 40, age: 3,
};

export const STUDENT_PROFILE_CORE_FIELDS = ['gender', 'idCard', 'leftBehind', 'rollStatus', 'rollNo', 'boarding', 'smallTable', 'address', 'familySituation', 'father', 'fatherPhone', 'fatherIdCard', 'mother', 'motherPhone', 'motherIdCard', 'guardian', 'guardianPhone', 'cardHolder', 'bankCard', 'relation', 'migrant', 'economic', 'parentContact'];

export const STUDENT_PHONE_FIELDS = ['guardianPhone', 'fatherPhone', 'motherPhone', 'parentContact'];

export const STUDENT_SMALLTABLE_FIELDS = ['smallTableName', 'smallTableAddress', 'smallTableFloor'];

export const STUDENT_PROFILE_EXTRA_FIELDS = ['birthDate', 'note', 'age'];
