# 開發工具鏈

> 從 CLAUDE.md 拆出的細節。跨元件的規則（色彩 token、RWD、日期格式、手動同步清單）仍以 CLAUDE.md 為準。

**開發工具鏈**：
- **ESLint**（flat config，`eslint.config.js`）：`eslint-plugin-vue` + `@vue/eslint-config-typescript`，`npm run lint` 檢查程式碼品質（未使用變數、type 錯誤等）
- **Prettier**（`.prettierrc.json`）：有分號、單引號、printWidth 100，`endOfLine: auto`（維持檔案原本的換行字元：Windows 上 `core.autocrlf=true`，工作目錄是 CRLF、repo 是 LF，不設的話 Prettier 預設要求 LF，整個專案都會被報格式錯誤），`npm run format` 格式化；透過 `@vue/eslint-config-prettier` 關掉與 ESLint 衝突的樣式規則，兩者分工不重疊
- **Stylelint**（`stylelint.config.js`）：檢查 `.css`／`.scss`／`.vue` 的 `<style>`，`npm run lint:style` 檢查並自動修復。設定組合：
  - `stylelint-config-standard-scss`：SCSS 通用規則（顏色函式寫法、空行、重複屬性等）
  - `stylelint-config-recommended-vue/scss`（搭配 `postcss-html`）：讓 Stylelint 讀得懂 `.vue` 裡的 `<style>`
  - `stylelint-config-recess-order`：**屬性排序**，依「定位 → 盒模型 → 文字 → 外觀」分組排列，可自動修正
  - 自訂覆寫：`selector-class-pattern` 改成允許 **BEM**（`block__element--modifier`，各段 kebab-case），這是專案既有的 class 命名慣例；`media-feature-range-notation: 'prefix'` 維持 `@media (min-width: 768px)` 寫法（預設會改成 `(width >= 768px)`），跟下方「RWD 斷點」的慣例一致
  - Stylelint 16 起已移除所有排版類規則，排版全交給 Prettier，兩者不會互相打架
- **VS Code 存檔自動整理**（`.vscode/settings.json`，有進版控；`.vscode/extensions.json` 推薦安裝 Prettier、Stylelint 擴充套件）：存檔時先跑 Stylelint 自動修復（含屬性重排，`source.fixAll.stylelint`），再用 Prettier 排版（`editor.formatOnSave`）。關掉 VS Code 內建的 CSS/SCSS 檢查，避免跟 Stylelint 重複報錯；Markdown 不在存檔時自動排版（避免 CLAUDE.md 這類文件被大量重排）
- **`.editorconfig`**：管編輯器層級的基本排版（縮排、換行符、結尾換行等）
- **建置拆檔**：`vite.config.ts` 的 `build.rolldownOptions.output.codeSplitting.groups` 把第三方套件拆成 `vendor-vue`／`vendor-naive-ui`／`vendor-naive-ui-deps`／`vendor-sortable`／`vendor-exceljs`，避免單一檔案超過 500 kB 的建置警告，套件沒升級時檔名不變、瀏覽器可沿用快取。Vite 8 底層是 Rolldown，`manualChunks` 已棄用，要用 `codeSplitting`；群組預設會把相依一起收進去，所以用 `priority` 讓 Vue、Naive UI 的相依套件先被各自的群組認領。新增大型套件時記得看 build 輸出的檔案大小
  - `vendor-exceljs`（ExcelJS，匯出 Excel 用）約 930 kB，是套件本身預先打包好的單一檔案，拆不開，所以 build 仍會出現超過 500 kB 的警告；它只在按「匯出」時用動態 `import()` 載入，不在 `index.html` 的預載清單裡，一般瀏覽不會下載
- **`npm audit`**：CI 與部署都跑 `npm audit --omit=dev --audit-level=high`，只看正式站會用到的套件，有 high 以上的漏洞時失敗（見下方「CI 與 Dependabot」）。間接相依的漏洞用 `package.json` 的 `overrides` 鎖到修正版：`glob`、`minimatch`（`editorconfig` 底下）、`uuid`（`exceljs` 底下）、`domutils`（`postcss-html` → `htmlparser2` 底下，dev only，2026-12-28 加），2026-12-07 清零；2027-01-01 把 `glob` 下限調到 `^15.0.20`、`minimatch` 調到 `^11.0.31`（新的 GHSA），`ws`（`happy-dom` 底下）、`@isaacs/nonrecursive-glob-match`（`minimatch` 底下）用 `npm update` 就能升到修正版，不用 override。另外 `"sass": "$sass"` 不是修漏洞：vite 的 optional peer 只宣告 `sass@^1.70.0`，升到 sass 2 後一般的 `npm install` 會 ERESOLVE，用這個 override 讓 peer 也吃根目錄的版本；vite 的 peer 範圍支援 sass 2 後就移除。前端打包的是 exceljs 自己預先打包好的 `dist/exceljs.min.js`（裡面的 uuid 不受 `overrides` 影響，但只用 v4，不在漏洞範圍）。exceljs、`@vue/test-utils` 更新後不再需要時就移除對應的 override。`npm audit fix --force` 會把套件降版，不要執行
- **CSP（Content-Security-Policy）**：`vite-plugins/production-html.ts` 在正式建置時把 CSP 寫進 `index.html` 的 `<meta>`（GitHub Pages 不能設 HTTP header），只放行清單裡的來源：Google 登入、Google 字型、Apps Script（含轉址的 `script.googleusercontent.com`）、台灣行事曆（jsDelivr 只放行那個 repo 的路徑）。`script-src` 沒有 `unsafe-inline`／`unsafe-eval`；`style-src` 有 `unsafe-inline`，因為 Naive UI 執行時會插入 `<style>`。`npm run dev` 不套用，所以**新增外部資源要同步改 `CSP_DIRECTIVES`**，並用正式建置確認沒有被擋。同一個 plugin 也把 `GITHUB_SHA` 寫成 `<meta name="app-commit">`，給冒煙測試確認新版上線了沒（本機建置沒有）
- **防嵌入**：`<meta>` 的 CSP 不支援 `frame-ancestors`，所以由 `src/utils/embed-guard.ts` 判斷，正式版被別的網頁用 iframe 嵌入時不掛載畫面，只顯示說明與開新分頁的連結。只在正式版作用，本機開發在編輯器的預覽窗格裡照常使用
- **固定埠號**（使用者決定，2026-10-13）：`npm run dev` 固定用 **5310**（`vite.config.ts` 的 `server.port`＋`strictPort: true`），e2e（`playwright.config.ts`）用 **5320**。Google 登入的「已授權的 JavaScript 來源」要協定、網域、埠號完全一樣、不支援萬用字元；Vite 預設 5173 被別的專案佔用時會自動換成 5174、5175…，登入就會出現「已封鎖存取權：授權錯誤」。所以每個專案固定一個埠號，在 Google Cloud Console（API 和服務 → 憑證 → OAuth 用戶端 → 已授權的 JavaScript 來源）登記一次 `http://localhost:5310`；`strictPort` 讓埠號被佔用時直接報錯，不會偷偷換掉。選號避開常見工具的預設埠號（3000、4173、4200、5000／7000（Mac AirPlay）、5173～5179（Vite）、6006、8000、8080 等）；其他專案可以照這個方式各挑一個（例如 5330、5340）
- **路徑別名**：`@/` 對應 `src/`（`vite.config.ts` 的 `resolve.alias` + `tsconfig.app.json` 的 `paths` 都要同步設定），避免元件一多之後出現 `../../../components/xxx` 這種難維護的相對路徑
- **Node 版本**：鎖定 `>=24.15.0`（`.nvmrc`、`package.json` 的 `engines`），並用 `.npmrc` 的 `engine-strict=true` 讓版本不符時直接擋下 `npm install`，避免換機器開發版本不一致
- **套件管理工具**：僅使用 npm（`package.json` 的 `packageManager` 欄位已鎖定），不要混用 yarn/pnpm，避免 lockfile 衝突
- **樣式語言**：採用 **SCSS**，元件的 `<style>` 一律加 `lang="scss"`（`<style scoped lang="scss">`），需要安裝 `sass` 作為 devDependency
- **UI 元件庫**：以自訂元件為主，僅在「可搜尋下拉選單／多選標籤／日期選擇」這類自己刻成本高的互動元件才用 **Naive UI**（目前用到 `NSelect`、`NDatePicker`、`NTooltip`（文字刪節的全文提示）、`NDropdown`（右上角「工具」下拉選單））。主題色透過 `App.vue` 的 `<n-config-provider :theme-overrides>` 對齊 `tokens.scss` 的色階（見 CLAUDE.md 的「色彩 token」）；同一個 `n-config-provider` 也帶入 `zhTW`/`dateZhTW` 兩個 locale（`:locale`/`:date-locale`），讓 Naive UI 元件顯示繁體中文。`NDatePicker` 的 `:first-day-of-week="6"` 讓月曆以星期日為一週第一天——這個 prop 的數值語意不直觀，**不是** date-fns 的 `getDay()`（星期日＝0）對應值：實測 naive-ui 內部排陣列的演算法後，`firstDayOfWeek=6` 才會排出「日一二三四五六」，`zhTW` locale 預設的 `firstDayOfWeek: 0` 反而是「一二三四五六日」（星期一開頭），所以這裡要明確覆寫、不能依賴 locale 預設值。其餘元件維持手刻 + CSS token，不整套套用 Naive UI 的視覺風格
- **拖曳排序**：用 `vue-draggable-plus`（SortableJS 的 Vue 3 包裝）做表格資料列的拖曳，只用在「項次調整」，見 [work-item-table.md](ui/work-item-table.md)

## CI 與 Dependabot

- **`.github/workflows/ci.yml`**：push 任何分支（`dependabot/**` 除外）與對 `dev`／`main` 開 PR 時執行；同一個分支連續 push 時，新的會取消還沒跑完的舊的（`concurrency`）。`permissions: contents: read`，不使用 secret、不使用 `pull_request_target`
  - `check` job：`npm ci` 後依序跑 ESLint、Stylelint、`npm run test:run`、`vue-tsc -b` 與 `vite build --base=/Progress/`（`VITE_*` 給假值）、`npm audit --omit=dev --audit-level=high`、actionlint。各步驟用 `if: always()` 互不依賴，最後在 Summary 列出全部結果
  - `secrets` job：gitleaks 掃描程式碼與完整 git 歷史（`fetch-depth: 0`、`--redact`）。誤判時把 log 中的 Fingerprint 加進 `.gitleaksignore`，不要關掉整條規則
  - `e2e` job：`npx playwright install --with-deps chromium` 後跑 `npm run test:e2e`（mobile／tablet／desktop 三個 Chromium 專案，同本機；Safari／WebKit 的 `npm run test:e2e:safari` 不在 CI 跑）。用 MSW 假後端、不連外、不用 secret；失敗才上傳 `playwright-report/`、`test-results/` 當 artifact（保留 7 天）
  - `dependency-review` job：只在 PR 觸發（`if: github.event_name == 'pull_request'`），用 GitHub 官方的 `actions/dependency-review-action`（`actions/*`，用標籤即可）比對這次 PR 新增／變更的相依套件，有 high 以上的已知漏洞就擋下（`fail-on-severity: high`），失敗時在 PR 留摘要（`comment-summary-in-pr: on-failure`，故此 job 多給 `pull-requests: write`）。push 事件沒有 base／head 可比，故跳過；公開 repo 免費、不用 secret
  - actionlint、gitleaks 從官方 release 下載固定版本，並用 release 的 checksums 驗證 sha256；升級版本時兩個值一起改
  - Prettier 檢查尚未加入（`src/pages/HomeView.vue` 目前沒通過 `prettier --check`）
- **`.github/workflows/codeql.yml`**：CodeQL 程式碼資安掃描（`javascript-typescript`、`build-mode: none`）。push／PR 到 `dev`／`main`，以及每週五 01:00（Asia/Taipei，`cron: '0 17 * * 4'`）排程；結果在 GitHub 的 Security 頁籤。`github/codeql-action` 固定完整 commit SHA。公開 repo 免費，不用 secret（私有 repo 需付費的 Code Security，那種情況才要加 `if: visibility == 'public'` 略過；本 repo 公開，不需要）
- **`.github/workflows/deploy.yml`**：push `main` 或手動執行。`build` job 做跟 CI 相同的檢查（含 `npm audit`），用正式的 `VITE_*`（Actions Variables）建置後上傳 Pages artifact；`deploy` job 用 `actions/deploy-pages` 部署（只有這個 job 有 `pages: write`、`id-token: write`）。`smoke` job 在部署後跑冒煙測試（`npm run test:smoke`，見 [testing.md](testing.md)），失敗時 workflow 變紅，但新版已經上線，要人工判斷是否回滾。Settings → Pages → Source 要設成「GitHub Actions」
  - **smoke 失敗推 LINE**（選配）：`smoke` job 失敗時用 LINE Messaging API 推一則通知（重用後端那組 token）。需在 repo 的 **Settings → Secrets and variables → Actions → Secrets** 設 `LINE_CHANNEL_ACCESS_TOKEN`、`LINE_USER_ID`；沒設時該步驟略過、不影響部署（GitHub 本來就會寄失敗信）。放在 `deploy.yml`（只在 push `main`／手動觸發、不吃 fork PR）而非 `ci.yml`，所以用 secret 不會被 fork PR 取得，不違反「`ci.yml` 不使用 secret」。token 只透過 env 傳入、不寫進 log
- **`.github/workflows/zap-scan.yml`**：每月對**正式站**做 OWASP ZAP **被動**掃描——只送固定的唯讀請求（`.github/zap/plan.yaml` 的 `requestor`，不帶登入、後端一律回 `UNAUTHORIZED`，不會寫入），再分析回應（安全標頭、CORS、錯誤訊息洩漏等）；不爬網站、不做主動攻擊。兩個目標：**Apps Script API**（`vars.VITE_APPS_SCRIPT_URL`，公開值，執行時才替換進 plan 的 `__TARGET_URL__`，不寫進 repo）與**前端 GitHub Pages**（`https://swzx00.github.io/Progress/`，本就公開）。ZAP 用官方 docker image 固定版本＋digest。第一次用 `workflow_dispatch` 手動觸發，之後每月 2 日 04:37（Asia/Taipei，`cron: '37 20 1 * *'`）排程。報告一律上傳 artifact（保留 90 天）；有新的中／高風險才讓 job 變紅並推 LINE（重用 `deploy.yml` 那組 secret）。
  - **接受規則按「`pluginid` ＋主機」比對**（`.github/zap/accepted-alerts.json`，每筆 `{ id, hosts, name, reason }`）：`hosts` 限定該筆只在這些主機成立。Google 基礎設施（`script.google.com`／`script.googleusercontent.com`）回應的 CSP（`10055`）、CORS（`10098`）標頭不可控，已按主機接受；**同一條規則若出現在我們自家網域（Pages）仍會照常示警**，不被一起消音。誤判或可接受的風險就新增一筆（帶 `hosts`）
  - 前端 CSP 以 `<meta>` 送出（GitHub Pages 不能設 HTTP header），ZAP 可能回報「CSP header 未設定」，屬平台限制；評估後若接受，加一筆 `hosts: ["swzx00.github.io"]` 並在 `reason` 註明
  - 只在 push `main`／schedule／手動觸發、不吃 fork PR，用 secret 不違反「`ci.yml` 不使用 secret」
- **`.github/dependabot.yml`**：npm 與 GitHub Actions 每週五 01:00（Asia/Taipei）檢查，PR 開到 `dev`。npm 的 minor／patch 合併成一個 PR（最多同時 5 個 PR），Actions 全部合併成一個 PR。`typescript`（跟著 vue-tsc 支援的範圍）、`@types/node`（跟著 Node 24）的主版本不自動升級
- **Actions 版本**：`actions/*` 用主版號標籤（例如 `actions/checkout@v7`），第三方 Actions 一律固定完整 commit SHA 並註解版本號
