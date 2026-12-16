#!/usr/bin/env node
/**
 * ============================================================================
 * 題庫建置腳本：將 CSV 與既有指引題庫轉換為統一的靜態 JS 資料格式
 * ----------------------------------------------------------------------------
 * 使用方式（在專案根目錄）：
 *   node scripts/build-question-banks.mjs
 *
 * 為什麼需要本腳本？
 *   - 原始試題為 CSV（部分題目為多選），且欄位格式與舊測驗引擎不同。
 *   - 網站是純靜態 HTML/CSS/JS，不希望瀏覽器每次載入才解析 CSV。
 *   - 建置後產生 occupational-disease/js/osh-banks.js 與
 *     health-checkup/js/hc-banks.js，前端共享同一套 exam-engine.js。
 *
 * 資料格式：
 *   window.OSH_BANKS / window.HC_BANKS = [{
 *     id, title, shortTitle, description, source,
 *     questions: [{ id, originalId, category?, reference?, stem,
 *                   options: [字串...], answers: [0-based 索引...],
 *                   explanation? }]
 *   }]
 * ============================================================================
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/* --------------------------------------------------------------------------
 * CSV 解析：支援 UTF-8 BOM、雙引號、欄位內逗號與換行
 * -------------------------------------------------------------------------- */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/** 解析選項欄位：(1)文字 (2)文字 ...；回傳不含編號的選項陣列 */
function parseOptions(raw) {
  const text = String(raw || "").trim();
  const matches = [...text.matchAll(/\((\d)\)\s*([\s\S]*?)(?=\s*\(\d\)\s*|$)/g)];
  return matches.map((m) => m[2].trim()).filter(Boolean);
}

/** 解析正確答案：支援 "1"、"(1,3)"、"1、3"；轉為 0-based 索引陣列 */
function parseAnswers(raw, optionCount) {
  const rawText = String(raw || "").trim();
  const indexes = [...rawText.matchAll(/\d+/g)].map((m) => Number(m[0]) - 1);
  const unique = [...new Set(indexes)].sort((a, b) => a - b);
  if (!unique.length) throw new Error(`無法解析正確答案：${rawText}`);
  for (const i of unique) {
    if (i < 0 || i >= optionCount) {
      throw new Error(`正確答案索引 ${i + 1} 超出選項數量 ${optionCount}：${rawText}`);
    }
  }
  return unique;
}

/* --------------------------------------------------------------------------
 * 讀取 CSV 並轉成統一題目格式
 * -------------------------------------------------------------------------- */
function readCsvBank(file, { id, title, shortTitle, description }) {
  const full = path.join(ROOT, file);
  const rows = parseCsv(fs.readFileSync(full, "utf8"));
  const header = rows.shift().map((h) => h.replace(/^\uFEFF/, "").trim());
  const col = (name) => header.indexOf(name);
  const iNo = col("項次");
  const iStem = col("題目");
  const iOpts = col("選項");
  const iAns = col("正確答案");
  if ([iNo, iStem, iOpts, iAns].some((i) => i < 0)) {
    throw new Error(`CSV 欄位不符：${file}（${header.join(",")}）`);
  }

  const questions = rows.map((r, idx) => {
    const options = parseOptions(r[iOpts]);
    const answers = parseAnswers(r[iAns], options.length);
    const no = (r[iNo] || String(idx + 1)).trim();
    return {
      id: `${id}-${String(no).padStart(3, "0")}`,
      originalId: no,
      stem: r[iStem].trim(),
      options,
      answers
    };
  });

  return {
    id,
    title,
    shortTitle,
    description,
    source: file,
    questionCount: questions.length,
    questions
  };
}

/* --------------------------------------------------------------------------
 * 讀取既有 window.QUIZ_DATA（35 題指引精選）
 * -------------------------------------------------------------------------- */
function readGuideBank() {
  const sourcePath = path.join(ROOT, "js", "data-quiz.js");
  const code = fs.readFileSync(sourcePath, "utf8");
  const sandbox = {};
  // data-quiz.js 僅執行 window.QUIZ_DATA = [...]，以函式參數提供 window 物件即可。
  new Function("window", code)(sandbox);
  const quizData = sandbox.QUIZ_DATA;
  if (!Array.isArray(quizData) || !quizData.length) {
    throw new Error("js/data-quiz.js 未載入 QUIZ_DATA");
  }

  const questions = quizData.map((q) => {
    const answers = Array.isArray(q.answers)
      ? q.answers
      : Number.isInteger(q.answerIndex)
        ? [q.answerIndex]
        : null;
    if (!answers || !answers.length) throw new Error(`題目 ${q.id} 缺少答案`);
    return {
      id: q.id,
      originalId: q.id,
      category: q.category,
      reference: q.guidelineRef,
      stem: q.stem,
      options: q.options,
      answers,
      explanation: q.explanation || ""
    };
  });

  return {
    id: "osh-guide",
    title: "職業病認定指引精選",
    shortTitle: "指引精選",
    description: "以職安署職業病認定參考指引為核心的 35 題精選測驗，涵蓋五大危害類別。",
    source: "js/data-quiz.js（既有指引題庫）",
    questionCount: questions.length,
    questions
  };
}

/* --------------------------------------------------------------------------
 * 組裝兩個功能各自的題庫，並輸出 JS
 * -------------------------------------------------------------------------- */
const guideBank = readGuideBank();

const oshBanks = [
  guideBank,
  readCsvBank("職業醫學與職業病認定模擬試題A.csv", {
    id: "osh-med-a",
    title: "職業醫學與職業病認定 A",
    shortTitle: "職醫認定 A",
    description: "職業醫學與職業病認定模擬試題 A，共 80 題單選題。"
  }),
  readCsvBank("職業醫學與職業病認定模擬試題B.csv", {
    id: "osh-med-b",
    title: "職業醫學與職業病認定 B",
    shortTitle: "職醫認定 B",
    description: "職業醫學與職業病認定模擬試題 B，共 80 題單選題。"
  }),
  readCsvBank("職業衛生法規模擬試題 (120題).csv", {
    id: "osh-osh-law",
    title: "職業衛生法規",
    shortTitle: "職衛法規",
    description: "職業衛生法規模擬試題，共 120 題單選題。"
  })
];

const hcBanks = [
  readCsvBank("115健檢護理班模擬考題資料表.csv", {
    id: "hc-115",
    title: "115 健檢護理班模擬考題",
    shortTitle: "115 健檢護理班",
    description: "115 年度健檢護理班模擬考題，共 80 題，其中 5 題為多選題。"
  }),
  readCsvBank("勞工健康服務與檢康檢查等法規模擬試題 (100題).csv", {
    id: "hc-health-law",
    title: "勞工健康服務與健康檢查法規",
    shortTitle: "勞健法規",
    description: "勞工健康服務與健康檢查等法規模擬試題，共 100 題單選題。"
  })
];

/* 驗證：題庫 id、題目 id 不可重複；選項數至少 2；答案索引合法 */
function validate(banks, label) {
  const bankIds = new Set();
  const questionIds = new Set();
  let total = 0;
  let multi = 0;
  for (const bank of banks) {
    if (bankIds.has(bank.id)) throw new Error(`${label} 題庫 id 重複：${bank.id}`);
    bankIds.add(bank.id);
    for (const q of bank.questions) {
      const key = `${bank.id}:${q.id}`;
      if (questionIds.has(key)) throw new Error(`${label} 題目 id 重複：${key}`);
      questionIds.add(key);
      if (q.options.length < 2) throw new Error(`${label} 題目選項不足：${key}`);
      for (const a of q.answers) {
        if (a < 0 || a >= q.options.length) throw new Error(`${label} 答案索引越界：${key}`);
      }
      if (q.answers.length > 1) multi += 1;
      total += 1;
    }
  }
  console.log(`${label}：${banks.length} 個題庫、${total} 題（多選 ${multi} 題）`);
  return total;
}

validate(oshBanks, "職病題庫");
validate(hcBanks, "健檢題庫");

/* 輸出檔頭加上註解，方便日後直接檢視資料來源 */
function writeBankFile(outputRelative, globalName, banks) {
  const output = path.join(ROOT, outputRelative);
  const banner = `/**
 * ============================================================================
 * ${globalName}：由 scripts/build-question-banks.mjs 自動產生，請勿手動編輯。
 * 資料來源：專案根目錄的模擬試題 CSV 與 js/data-quiz.js。
 * 重新產生方式：node scripts/build-question-banks.mjs
 * ============================================================================
 */
`;
  const body = `window.${globalName} = ${JSON.stringify(banks, null, 2)};\n`;
  fs.writeFileSync(output, banner + body, "utf8");
  console.log(`已寫入 ${outputRelative}`);
}

writeBankFile("occupational-disease/js/osh-banks.js", "OSH_BANKS", oshBanks);
writeBankFile("health-checkup/js/hc-banks.js", "HC_BANKS", hcBanks);
