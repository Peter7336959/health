# 職安健檢學習網（health）

以 [Quarto](https://quarto.org) 建置的靜態學習網站，整合職業病鑑定案例、認定參考指引、職安衛法規與健檢護理班模擬試題，供健檢醫護、職業衛生護理與職安衛人員自主學習及參訓模擬考試使用。

網站輸出在 `_site/`，入口為 `_site/index.html`；所有互動功能都是瀏覽器端 HTML、CSS、JavaScript，不需要後端或帳號。

## 兩大學習功能

| 功能 | 內容 |
| --- | --- |
| 職病學習與測驗 | 25 則職業病鑑定案例、12 項認定參考指引、4 個題庫共 315 題 |
| 健檢醫護班模擬考試 | 115 健檢護理班 80 題（含 5 題多選）、勞工健康服務與健康檢查法規 100 題 |

共同測驗功能：

- 測驗模式（交卷後顯示答案）與練習模式（每題立即回饋與解析）
- 題數（10／20／全部）、出題順序（隨機／依序）與主題篩選
- 題庫瀏覽與關鍵字搜尋
- 錯題本：答錯自動收錄、複習答對後自動移出
- 作答統計與最佳成績，儲存在瀏覽器 `localStorage`

## 目錄結構

```text
.
├── _quarto.yml                  # Quarto 網站設定（網站、導覽列、兩個側邊欄、佈景）
├── index.qmd                    # 首頁
├── assets/
│   ├── css/site.css             # 共用版面樣式
│   ├── css/exam-engine.css      # 測驗引擎樣式
│   ├── js/exam-engine.js        # 共用測驗引擎
│   └── img/                     # logo 與 favicon
├── occupational-disease/        # 職病學習與測驗
│   ├── index.qmd
│   ├── cases.qmd
│   ├── guidelines.qmd
│   ├── quiz.qmd
│   ├── css/osh.css
│   └── js/osh-app.js、osh-banks.js、data-cases.js、data-guidelines.js
├── health-checkup/              # 健檢醫護班模擬考試
│   ├── index.qmd
│   ├── quiz.qmd
│   ├── css/hc.css
│   └── js/hc-banks.js
├── scripts/build-question-banks.mjs   # CSV → 靜態題庫 JS
└── _site/                       # Quarto 渲染輸出（網站成品）
```

根目錄的 `職病學習與測驗系統.html`、`115review.*`、`index.Rhtml` 為舊版檔案；原本的舊版健檢護理班首頁已移至 `legacy/index.html`，保留作為歷史資料，不參與新網站渲染。

## 建置與預覽

需要安裝 Quarto（本專案以 1.10.x 測試）。

```bash
quarto preview     # 啟動本機預覽，修改 .qmd 後會自動重新渲染
quarto render      # 產生 _site/ 靜態網站
```

若不想啟動 Quarto 預覽，也可以直接用瀏覽器開啟 `_site/index.html`，或把 `_site/` 部署到任何靜態網站空間。

## 更新題庫資料

`occupational-disease/js/osh-banks.js` 與 `health-checkup/js/hc-banks.js` 是由腳本產生的檔案，請勿直接手改。修改根目錄的模擬試題 CSV 或 `js/data-quiz.js`（職病指引精選 35 題的原始資料）後，執行：

```bash
node scripts/build-question-banks.mjs
```

產生的題庫資料格式：

```js
{
  id, originalId, stem,
  options: ["選項一", "選項二", "選項三", "選項四"],
  answers: [0],            // 0-based；多選題例如 [0, 2]
  category?, reference?, explanation?
}
```

CSV 需包含 `項次`、`題目`、`選項`、`正確答案` 欄位；選項格式為 `(1)文字 (2)文字 ...`，答案可為 `1` 或 `(1,3)`。若新增題庫，請在腳本中補上對應的 `readCsvBank(...)` 設定。

## 資料保存與隱私

- `health_learning_stats_v1`：作答次數、最佳成績等統計
- `health_learning_wrong_v1`：錯題本
- Quarto 另會使用瀏覽器儲存少量介面狀態（例如側邊欄／分頁設定）

上述資料只存在目前瀏覽器，不會上傳或跨裝置同步。公用電腦使用完畢建議清除瀏覽器網站資料。

## 內容聲明

本站題目與指引供學習與參訓模擬使用；實際職業病認定與法規適用，仍應以勞動部職業安全衛生署公告及最新法規版本為準。
