# client.js 拆分设计（DSH Web 客户端）

## 1. 结论

不把 `client.js` 改成 ESM `import`。DSH 已经提供同包 chunk 加载机制，入口可以继续使用 `window.__ModuleLoader__.load(...)`，视图拆成 `client.<name>.js` chunk，通过 `require.async("./client.<name>.js")` 懒加载。

## 2. 当前加载方式（已确认）

- `package.json` 的 `dsh.client` 声明 `platform: "web"`、`immediately: true`，入口是 `client.js`。
- 入口文件形如 `window.__ModuleLoader__.load({ id, factory(require) { ... return { inject, apply } } })`。
- factory 内所有视图共享同一闭包：`React`、`h`、`API`、`PanelApp`、CSS、状态变量。这是不能直接拆 ESM 的根本原因。
- DSH client-modules 的行为：同包 chunk 可登记 `chunk: "client.xxx.js"`、`deps` 和 `factory(require)`；`require.async("./client.xxx.js")` 按需下载并注册 chunk。宿主以与入口同一 revision/缓存的路径提供 chunk；HMR 也按同一套 revision 替换。

## 3. 目标结构

```
src/client/
  entry.js                 # 仍然产出 client.js，只做 panel 注册
  core.js                  # React helpers、h、API、Modal、Toast、Avatar、通用小件
  state.js                 # WB_ANIM / WB_LAST_CLICK / WB_TIMETABLE_DIRTY 等共享可变状态
  views/
    home.js
    prep.js
    shuoti.js
    lesson.js
    analysis.js
    student.js
    course.js
    seat.js
    bank.js
    compare.js
    class.js
  style/
    base.js
    prep.js
    ...
```

打包后：`client.js`（入口）+ `client.core.js` + `client.prep.js` + ...。包根只多出若干 `client.*.js` 文件；`package.json files` 要显式加入（或 `files` 中保留匹配规则）。

## 4. 模块 API 约定

每个视图 chunk 只导出组件和本视图私有 helper，不读写 PanelApp 的私有 state，统一走 props：

```
// client.prep.js
window.__ModuleLoader__.load({
  id: "hds-teacher-workbench",
  chunk: "client.prep.js",
  deps: ["client.core.js"],
  factory(require) {
    const core = require("./client.core.js");
    function PrepView(props) { ... }
    return { PrepView };
  },
});
```

入口侧：

```
const viewLoaders = {
  prep: () => require.async("./client.prep.js"),
  shuoti: () => require.async("./client.shuoti.js"),
  ...
};
```

`PanelApp` 的 `renderView` 不直接写 `h(PrepView)`，而是 `h(AsyncView, { loader: viewLoaders.prep, props })`：
- 首次切到该视图才调用 loader；
- 加载期间显示现有骨架/轻量 loading；
- loader 失败时显示「该模块加载失败，点击重试」，不白屏；
- 加载成功后缓存 Promise/component，切换页面不重复下载；
- 已打开视图沿用现有 `alive` 缓存语义：已加载 chunk 不会卸载。

也可以使用 `React.lazy + Suspense`，但手动 `AsyncView` 更容易做失败重试和 load 记录。

## 5. 共享状态与依赖方向

唯一允许的依赖方向：`视图 chunk → core.js / state.js`，core 不反向引用视图。

- `React`、`ReactDOM`、`h`、`useState`、`useEffect`、`useCallback`、`useRef`：放 core，并用 `module.exports` 暴露；
- `API`、`appUrl`、通用请求 helper、`Modal`、`Toast`、`Avatar`、`PanelBoundary`、`RunningBadge`：放 core；
- `WB_ANIM`、`WB_LAST_CLICK`、`WB_TIMETABLE_DIRTY`：从每个 factory 闭包变量改成 `client.state.js` 的共享对象；
- `PanelApp` 留 entry（或 core），只负责数据、选中的 view、toast、全局 modal，不包含具体视图逻辑；
- 不把 `PrepView` 等大组件挂在 core 上，否则失去拆分意义。

## 6. CSS 拆分

当前大数组 `CSS` 先留在 entry（低风险），下一阶段再拆：
- `client.style.base.js`：token、布局、通用按钮、Modal、Toast；
- `client.style.prep.js`：PrepView 专属；
- 每个 chunk 自带 `ensureStyleChunk()`，以 className 前缀做隔离；
- 保持现有 `CSS_VER`/`data-ver`，但按 chunk 独立版本号，避免 HMR 时新旧样式混杂。

第一阶段不要把 CSS 异步加载，否则首屏闪烁；可以随 core 同步 preload。

## 7. 实施顺序

1. **Entry 化**：复制当前 `client.js` 为 `client.core.js`/临时主体，创建薄 `client.js`，不改任何业务代码；验证 `inject`/`apply`/Sidebar 入口正常。
2. **先拆低风险叶子**：`FeedbackWidget` + `feedback` 相关（约只有一屏弹窗）→ `BackupPanel` → 普通小组件；每次仅改一个 chunk，保留原组件名导出。
3. **再拆大视图**：`PrepView` → `ShuotiView` → `ScoreAnalysisView` / `ClassLearnView` → `StudentInfoView` → 其他；每次拆完核对：首屏仍可用、切页、刷新、HMR。
4. **CSS/常量**：`API`、style、小 constants 到 core/style；最后清理旧 monolith。
5. **构建自动化**：新增 `scripts/build-client.mjs`（若无 tsdown 构建）或采用 DSH 官方 tsdown 配置；把 chunk 文件名和语法写入 `release-check.mjs`；integrity 清单随包自动纳入所有 chunk。

## 8. 构建方式（两条路）

### A. 官方 DSH 构建（推荐，长期）
把客户端源码改为 `src/client/*.ts`/`.js`，视图使用 `import("./views/prep.js")` 动态 import；DSH 的 tsdown 构建会编译成 `require.async("./client.<name>.js")` 并生成 chunk 登记。这个方案要接入 TypeScript/tsdown 构建链，工作量更大但 HMR、deps、revision 最稳。

### B. 手写 chunk（本轮快速落地可用）
不引入打包器：chunk 文件直接写成上面的 `window.__ModuleLoader__.load({ id, chunk, factory(require), deps })` 格式；entry 使用 `require.async("./client.xxx.js")`。必须先在目标 DSH 版本验证 chunk URL、deps、HMR revision 行为。

## 9. 验证清单

- `node --check` 所有 `client*.js`；entry 的 factory 只注册一次，重复注册检查；
- 首次打开工作台、打开每个视图、来回切页；
- chunk 请求失败（断网/删文件）有重试，不白屏；
- 刷新页面/HMR 后旧 chunk 不残留、CSS 不重复；
- `window.__ModuleLoader__` 注册后 `inject/apply` 行为和现在一致；
- `release-check` 检查所有 chunk 语法 + integrity 全部文件；
- 5 组既有回归全部通过；
- 记录构建前后 entry 大小、首次加载字节数、各 chunk 大小。

## 10. 回退方案

每个阶段保留可回退的 `client.legacy.js`（当前 773KB 单文件）或 git tag；如果 chunk loader 在 rc.4/旧版环境不可用，入口检测 `require.async` 不存在时直接走 legacy 单文件注册。确认目标 DSH 版本支持后再删除 legacy。
