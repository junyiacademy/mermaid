# Mermaid Canvas 整體改善研究

- 研究日期：2026-08-15
- 研究範圍：`feat/professional-ui` 目前工作目錄；`HEAD` 為 `59f1e19`
- 目標：找出已有具體成本、能降低下一次修改與使用成本的改善
- 風險等級：Medium（純前端、無後端資料，但互動狀態與部署流程仍會直接影響所有使用者）

> 實作狀態（2026-08-16）：本文列出的 CI、package metadata、鍵盤註記、行動裝置畫布、檢視狀態、分享、render transaction 與外部字型改善均已完成；以下數據與行號保留為改動前的研究證據。Bundle／同步渲染仍維持量測後再處理的非目標。

## 結論

下一輪不需要換框架，也不需要再加功能清單。最值得做的是補齊五個已存在的合約落差：

1. **部署前沒有執行現有測試，而且部署仍使用已 EOL 的 Node.js 20。**
2. **行動裝置無法平移或縮放預覽，和「Infinite canvas」「Mobile responsive」的公開承諾不一致。**
3. **每次重新渲染會重設使用者的視角與 Notes 狀態。**
4. **節點註解只能用滑鼠或觸控開啟，鍵盤使用者無法操作。**
5. **已知的分享失敗與 GitHub 匯出需求仍未完成；現行 main 只解決其中一部分。**

這五項都能沿用瀏覽器原生能力與現有程式，不需要新增套件。另外，`package.json` 的 ISC 與專案 MIT 授權不一致，應在下一次發布前用一行修正。

## 現況與資料流

目前的核心合約可以整理成：

```text
Mermaid source + theme + render mode
  -> parseDiagramSource()
  -> diagramCode + notes + annotations
  -> beautiful-mermaid
  -> SVG 或 ASCII + Notes DOM + annotation badges
```

來源文字是唯一的持久狀態；每次輸入經過 300 ms debounce 後重新渲染，並用 pako 壓縮後寫入 URL hash。其他副作用包含 DOM 更新、預覽 `transform`、剪貼簿與 SVG 下載。[渲染與輸入流程](../src/main.js#L266-L318) [分享狀態](../src/share-state.js)

這裡應維持一個重要不變量：**內容重新計算不應任意覆寫使用者控制的檢視狀態**。目前 `render()` 每次成功都呼叫 `centerDiagram()`，而 `displayNotes()` 每次都呼叫 `setNotesCollapsed(false)`，因此平移、縮放、Notes 收合與自訂高度都會被下一次輸入或換主題重設。[Notes 更新](../src/main.js#L250-L259) [視角重設](../src/main.js#L571-L580)

## 已驗證證據

### 本機檢查

- `npm test`：11 tests、11 pass、0 fail。
- `npm run build`：成功；主要 JavaScript 為 **1,675.24 kB，gzip 512.20 kB**，超過 Vite 預設 500 kB 警告門檻。Vite 說明此門檻以未壓縮大小判斷，因為 JavaScript 大小與執行時間有關。[Vite build.chunkSizeWarningLimit](https://vite.dev/config/build-options.html#build-chunksizewarninglimit)
- 安裝的 `elk.bundled.js` 約 1.61 MB，與 `beautiful-mermaid` 原始碼註記的約 1.6 MB 一致；它是主要體積來源，而非目前 UI 程式。[beautiful-mermaid ELK source](https://github.com/lukilabs/beautiful-mermaid/blob/main/src/elk-instance.ts)
- 在本機 Node.js 24.14.1 暖機後做單次同步渲染，約 201／501／1001 個節點分別花 73／106／186 ms。這是開發機量測，不代表真實使用者裝置，但足以確認大型圖會在主執行緒形成可感知停頓。
- 安裝的 `beautiful-mermaid@1.1.3` 中，`renderMermaidSVGAsync()` 只是回傳同步 `renderMermaidSVG()` 的結果；改用 async API 不會把計算移出主執行緒。上游也明確說明 ELK 版渲染是同步執行。[beautiful-mermaid renderer source](https://github.com/lukilabs/beautiful-mermaid/blob/main/src/index.ts) [beautiful-mermaid 官方文件](https://github.com/lukilabs/beautiful-mermaid#quick-start)

### 瀏覽器實測

- 在 1280×720 平移後，preview transform 由初始 `translate(262px, 68px)` 變成 `translate(162px, -32px)`；切換 theme 後立即回到初始 transform，確認視角重設不是只靠讀碼推測。
- 在 390×844，preview 為 `overflow: hidden`、`touch-action: auto`。本輪瀏覽器工具無法產生真實 touch pointer，因此「單指無法平移」仍需以真機或可模擬 touch 的裝置做最後驗收；原始碼則已確認沒有任何 touch move 更新 `panX`／`panY` 的路徑。
- 實際產生的節點是 `<g>`，`tabIndex` 為 `-1`，沒有 `role` 或 accessible name，確認鍵盤無法進入節點註解流程。
- 頁面資產清單實際觀察到 `https://fonts.googleapis.com/...` stylesheet request；這來自 SVG 內的 `@import`，不是本專案 CSS。[beautiful-mermaid font import](https://github.com/lukilabs/beautiful-mermaid/blob/v1.1.3/src/theme.ts#L240-L242)

### 原始碼證據

- README 同時承諾可拖曳平移、滾輪縮放與 mobile responsive。[README 功能清單](../README.md#L9-L18)
- 平移只有 `mousedown`／`mousemove`／`mouseup`；縮放只有 `wheel`。[桌面預覽互動](../src/main.js#L583-L644)
- 觸控處理只判斷短按節點，沒有更新 `panX`、`panY` 或 `zoom`；預覽又設定 `overflow: hidden`，超出可視區的內容無法靠一般捲動看到。[觸控節點操作](../src/main.js#L699-L731) [預覽樣式](../src/style.css#L397-L415)
- 節點註解入口只存在於滑鼠放開與觸控放開處理；渲染後的 SVG 節點沒有被加上 `tabindex`、互動角色或鍵盤事件。[節點滑鼠入口](../src/main.js#L601-L625) [節點觸控入口](../src/main.js#L710-L731)
- 渲染失敗會直接 `preview.replaceChildren()`，上一張有效預覽消失；而 Notes 與 `currentAnnotations` 已在 `try` 之前提交，內容狀態並非一次成功後才更新。[錯誤處理](../src/main.js#L275-L306)
- GitHub Pages 工作流程在 `npm ci` 後直接 build、上傳並部署，沒有執行現有 `npm test`；`deploy` 正確依賴 `build`，所以在 build job 補測試即可形成部署閘門。[部署工作流程](../.github/workflows/deploy.yml#L17-L40)
- `package.json` 宣告 ISC，但 `LICENSE` 與 README 都是 MIT；同時存在不存在的 `main: index.js`、空白 metadata，且只在開發／建置使用的 Vite 放在 production dependencies。[package.json](../package.json#L1-L20) [LICENSE](../LICENSE) [README License](../README.md#license)
- 公開 Issue #1 記錄過「分享連結看起來空白」與 GitHub comment 匯出的實際使用痛點。現行 main 已讓 decode／render error 可見並保留可解碼的 editor source，但 Copy Link 仍未先驗證，也還沒有 metadata-free GitHub Markdown 匯出。[Issue #1](https://github.com/junyiacademy/mermaid/issues/1)
- `codex/fix-issue-1` 已有一份可參考的實驗，但它從 `63d2570` 分叉，早於 `share-state.js`／`diagram-source.js` 重構；直接 merge 會重新引入重複的 `src/source.js`。[實驗 commit](https://github.com/junyiacademy/mermaid/commit/7d8d74969f5a6f0cf960547ae85aa618e3b29351)

## 改善優先級

### P0：下一次部署前完成

#### 1. 讓測試真的阻止錯誤版本上線，並更新 CI runtime

**真實成本**

現有 11 個測試保護分享網址相容性、Unicode、Notes 與 annotation metadata，但部署流程完全不執行它們。任何 main push 只要 build 成功就可能直接上線。此外 Node.js 官方已將 v20 列為 EOL，不再提供安全修補；官方建議 production 使用受支援的 LTS。[Node.js release status](https://nodejs.org/en/about/previous-releases) [Node.js EOL 影響](https://nodejs.org/en/about/eol)

**最小方案**

- 在 `npm ci` 後、`npm run build` 前加 `npm test`。
- `node-version` 改為 24 LTS；Vite 7 支援 Node 22.12 以上，Node 24 符合條件。[Vite Node 相容性](https://vite.dev/guide/#scaffolding-your-first-vite-project)
- `actions/upload-pages-artifact` 與 `actions/deploy-pages` 都改用目前穩定的 v5；後者已切到 Node 24 runtime。這是移除 EOL runtime，不是為追版號而全面更新 action。[upload-pages-artifact v5](https://github.com/actions/upload-pages-artifact/releases/tag/v5.0.0) [deploy-pages v5](https://github.com/actions/deploy-pages/releases/tag/v5.0.0)

**風險與驗收**

- 風險：Low；只改交付流程。
- 驗收：`npm test && npm run build` 通過；工作流程 log 顯示 test 在 artifact upload 之前；任一步失敗時 deploy job 不執行。

#### 2. 讓授權 metadata 與專案合約一致

**真實成本**

`package.json` 宣告 ISC，但根目錄 `LICENSE` 與 README 都明確宣告 MIT。機器讀取的 package metadata 與人類文件對同一份程式給出不同授權，會增加再利用與稽核成本。

**最小方案**

- 只把 `license` 改為 `MIT`；其他 package hygiene 不和授權修正綁在一起。

**風險與驗收**

- 風險：Low；不影響 runtime。
- 驗收：`package.json`、`LICENSE`、README 三處都是 MIT，`npm test && npm run build` 不變。

#### 3. 補齊節點註解的鍵盤合約

**真實成本**

註解是既有主要功能，但鍵盤使用者無法選到任何節點。WCAG 2.2 2.1.1 要求所有功能可由鍵盤操作，並把只有 pointing-device handler 的情況列為常見失敗。[WCAG 2.2 Keyboard](https://www.w3.org/WAI/WCAG22/Understanding/keyboard) WAI 的 button pattern 也要求 Enter 與 Space 都可啟動。[WAI Button Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/button/)

**最小方案**

- 渲染成功後，替 `.node`、`.subgraph` 加 `tabindex="0"`、`role="button"` 與包含節點名稱的 accessible name。
- 在 `preview` 使用一個 delegated `keydown`，Enter／Space 沿用既有 `showPopover()`。
- 增加 `:focus-visible` 樣式與明確的 Cancel 按鈕；取消、儲存或刪除後，焦點回到開啟註解的節點。
- 先採每個節點可 Tab 的簡單方案；只有大型圖實際出現 Tab 次數過多時，才改成 roving tabindex。

**風險與驗收**

- 風險：Low；節點每次重繪會被替換，必須在每次成功渲染後重新套用語意。
- 驗收：只用 Tab、Shift+Tab、Enter、Space、Escape 可以新增、修改、刪除註解，關閉後焦點位置合理；滑鼠與觸控行為不變。

#### 4. 讓行動裝置能看完整張圖

**真實成本**

在手機上，大圖超出預覽邊界後無法平移或縮放，直接破壞閱讀任務。這不是額外功能，而是補上 README 已宣告的能力。

**最小方案**

- 用 Pointer Events 合併目前 mouse/touch 的單指平移與點擊判斷，避免繼續維護兩份狀態機。Pointer Events 是跨滑鼠、筆與觸控的統一輸入模型。[MDN Pointer Events](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events)
- 加三個可由觸控與鍵盤操作的原生按鈕：縮小、Fit、放大。Fit 沿用現有置中量測，再以面板／內容尺寸算出不大於 100% 的適合倍率。先不自行實作 pinch gesture；按鈕已能完整提供縮放，且比額外多指狀態機容易驗證。
- 若自訂單指平移需要設定 `touch-action: none`，只能套在預覽面板，並保留明確縮放控制。MDN 特別警告整頁禁用 touch zoom 會影響低視力使用者。[MDN touch-action](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/touch-action)

**風險與驗收**

- 風險：Medium；需要同時守住「短按開註解」與「拖曳平移」的閾值。
- 驗收：390 px 寬的真實觸控或裝置模擬器上，單指可平移、按鈕可縮放與 Fit、短按仍可開註解；桌面滑鼠、滾輪與鍵盤控制不回歸。

### P1：接著處理的編輯體驗

#### 5. 把內容狀態與檢視狀態分開

**真實成本**

使用者一邊看大圖一邊修改文字時，每次輸入都會回到 100% 並重新置中；收合或調整過的 Notes 也會自動展開並失去高度。使用者必須反覆做同一件事。

**最小方案**

- `render()` 只更新內容，不主動置中；首次載入、切換 SVG/ASCII 或按 Fit 時才呼叫新的 `fitDiagram()`。現有 `centerDiagram()` 的量測流程可直接改成 Fit，不需要第二套 layout。
- `displayNotes()` 只處理內容與顯示／隱藏；只有 Notes 從不存在變成存在時才決定初始展開狀態，不覆寫後續的收合與高度。
- 不新增通用 store；目前的 `panX`、`panY`、`zoom` 與 panel class 已足夠。

**風險與驗收**

- 風險：Low；圖形尺寸大幅改變後可能不在視窗中央，由 Fit 按鈕提供明確恢復方式。
- 驗收：平移、縮放、收合 Notes、調整 Notes 高度後繼續輸入或換 theme，狀態都維持；按 Fit 才重新置中。

#### 6. 完成已知的分享 Interface

**真實成本**

分享是此工具的主要輸出，Issue #1 已有真實失敗案例。現行 main 已把 decode 與 render 失敗顯示出來，但使用者仍可能複製一條無法渲染的連結，也無法直接取得移除 viewer metadata 的 GitHub Mermaid／Markdown。

**最小方案**

- Copy Link 前沿用同一條 `parseDiagramSource()` + SVG render 路徑驗證；失敗就顯示既有 error，不寫剪貼簿。
- 在 `diagram-source.js` 增加 GitHub Markdown serializer：Notes 轉一般 Markdown、移除 `%% @ann`，只把 `diagramCode` 放進 Mermaid fenced block，並留下輸出邊界測試。
- 可保留舊 branch 的需求與測試案例，但不 merge 它的 `src/source.js` 或舊版 `main.js`。

**風險與驗收**

- 風險：Low；只增加既有資料流的輸出 Adapter。
- 驗收：有效 source 可複製 link；無效 source 不寫剪貼簿且錯誤可見；含 Notes／annotations 的 source 可輸出 GitHub 可渲染的 Markdown。

### P2：有條件再做

#### 7. 語法錯誤時是否保留上一張有效預覽

**真實成本**

即時編輯過程會短暫出現不完整語法；保留上一張圖可能降低跳動，但也可能讓使用者把過期圖誤認成目前 source。現行 main 已會顯示實際 parser error，所以這不是阻擋項目，應先確認編輯時的真實困擾再做。

**最小方案**

- 先在 detached container 產生候選 SVG／ASCII；成功後才一次提交 preview、Notes 與 `currentAnnotations`。
- 若確認要保留，失敗時必須顯示「目前顯示上一個有效版本」與實際 parser error。
- 空白 source 仍明確清空，避免把「使用者刪除內容」誤認成錯誤恢復。

**風險與驗收**

- 風險：Low；畫面內容會暫時落後於 editor，錯誤訊息必須說清楚。
- 驗收：有效圖 → 製造語法錯誤 → 上一圖仍在且 error 可讀 → 修正後立即更新；annotation 不會寫到錯誤版本的節點狀態。

### P2：低風險維護

#### 8. 整理 package metadata，而不是增加工具

**最小方案**

- 加 `"private": true`，避免這個 GitHub Pages app 被誤發佈到 npm；npm 官方文件保證 private package 會拒絕 publish。[npm package.json private](https://docs.npmjs.com/cli/configuring-npm/package-json/#private)
- 移除不存在的 `main` 與空白 `author`／`keywords`，補一行 description。
- Vite 移到 `devDependencies`；npm 官方建議 test harness、transpiler 與建置工具不要放 production dependencies。[npm dependencies 與 devDependencies](https://docs.npmjs.com/cli/configuring-npm/package-json/#dependencies)

驗收為 `npm ci && npm test && npm run build`；功能輸出不應改變。

#### 9. 依賴升級要拆開驗證，不以「最新版」本身當理由

截至研究日，npm registry 顯示 pako 最新為 3.0.1、Vite 最新為 8.2.1；目前分別為 2.1.0、7.3.1。[pako npm](https://www.npmjs.com/package/pako) [Vite npm](https://www.npmjs.com/package/vite)

- pako 是分享網址資料格式的一部分，major upgrade 要以現有 round-trip、Unicode、舊 Base64 相容測試驗證，不能和 UI 改動混在一起。
- Vite 只負責開發與建置；目前 build 可成功。除非要解決已知問題或安全公告，不需為追版號立刻升 major。
- `beautiful-mermaid` 是渲染核心，也應獨立升級並用各 diagram type 做視覺回歸。

#### 10. 釐清外部字型是否符合產品邊界

`beautiful-mermaid` 產生的 SVG 會 `@import` Google Fonts；本機瀏覽器也實際發出該 stylesheet request。這表示頁面不是完全零外部請求，下載的 SVG 離線時也只能退回 system font。

- 若產品要求「不連第三方」或下載檔必須完全 self-contained，優先向上游提供停用／內嵌字型的選項；不要先 fork renderer。
- 若沒有這項要求，記錄此邊界即可，不為了純粹消除 request 寫脆弱的 SVG regex。

### P3：先量測，現在不要做

#### Bundle 與同步渲染

目前 bundle 警告是真的，但 `beautiful-mermaid` 預設 SVG 路徑立即需要 ELK；把同一份程式切成 manual chunks 不會自動減少總下載量，切換到它的 async API也不會讓出主執行緒。因此現在不建議：

- 調高 `chunkSizeWarningLimit` 來消音；
- 為了拆 bundle 複製或 fork renderer；
- 沒有真實裝置數據就先加 Web Worker；
- 為一個 smoke test 立即導入完整 E2E 工具鏈。

先用部署後的真實手機與慢速網路確認首次互動時間；若大型圖已造成可重現卡頓，再優先向上游要求可分離的 diagram entry points 或真正 worker-based renderer。這會在正確的依賴邊界解決問題，而不是把上游內部複製進本專案。

## 建議執行順序

1. `chore`: 部署加入 `npm test`、Node 24、Pages actions v5。
2. `chore`: 只修正 MIT 授權 metadata。
3. `fix`: 節點鍵盤操作與焦點返回。
4. `fix`: Pointer Events 平移 + 原生 Zoom/Fit 控制。
5. `fix`: 保留 view／Notes 狀態。
6. `fix`: 完成 Issue #1 的分享驗證與 GitHub Markdown 匯出。
7. `chore`: 其餘 package hygiene；依賴 major upgrade 各自獨立。

每一步都能獨立回復、獨立驗收，也不需要先引入新的框架或抽象層。

## 非目標

- 不加入後端、帳號、即時協作、AI 產圖或雲端儲存。
- 不更換 `beautiful-mermaid`、Vite 或現有 URL share contract。
- 不新增全域狀態管理、元件框架、lint/format 工具或完整 E2E 平台。
- 不因 bundle warning 單獨 fork 依賴或調高警告門檻。
- 不把視覺偏好當成阻擋上線的品質問題。

## 整體驗收矩陣

| 邊界 | 驗收 |
| --- | --- |
| 純資料 | `npm test` 11/11，分享網址新舊格式、Unicode、Notes、annotations 不回歸 |
| 建置 | `npm run build` 成功；記錄 JS/gzip 大小，不放寬警告門檻 |
| 桌面 | 1280×720，滑鼠 pan、wheel zoom、Fit、SVG/ASCII、light/dark |
| 行動裝置 | 390×844，單指 pan、Zoom/Fit、短按 annotation、面板收合 |
| 鍵盤 | Tab 可達節點，Enter/Space 開啟，Escape 關閉並回焦，focus ring 可見 |
| 分享 | 無效 source 不複製連結；GitHub export 移除 viewer metadata；錯誤可由輔助科技讀出 |
| 交付 | CI 先 test 再 build；失敗不 upload、不 deploy；runtime 為受支援 LTS |

整理：isacl AI Agent
