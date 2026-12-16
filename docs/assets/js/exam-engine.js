/**
 * ============================================================================
 * 模擬測驗引擎 (exam-engine.js)
 * ----------------------------------------------------------------------------
 * 設計目標：
 *   1. 職病頁與健檢頁共用同一套純 JavaScript 測驗引擎，不依賴任何框架。
 *   2. 題庫由頁面載入的 window.OSH_BANKS 或 window.HC_BANKS 提供。
 *   3. 支援：題庫選擇、測驗／練習模式、題數與順序設定、多選題、
 *      逐題即時回饋、成績分析、題庫搜尋、錯題本、localStorage 保存。
 *
 * 使用方式：
 *   <div data-exam-engine></div>
 *   <script src=".../osh-banks.js"></script>   <!-- 或 hc-banks.js -->
 *   <script src=".../exam-engine.js"></script>
 *
 * 資料格式（由 scripts/build-question-banks.mjs 產生）：
 *   bank = { id, title, shortTitle, description, source, questions: [...] }
 *   question = { id, originalId, category?, reference?, stem, options,
 *                answers: [0-based indexes], explanation? }
 * ============================================================================
 */

(function () {
  "use strict";

  /* ------------------------------------------------------------------------
   * 常數
   * ---------------------------------------------------------------------- */
  const STORAGE_WRONG = "health_learning_wrong_v1";
  const STORAGE_STATS = "health_learning_stats_v1";
  const BROWSER_PAGE_SIZE = 60;

  const root = document.querySelector("[data-exam-engine]");
  if (!root) return;

  // 每個頁面只會載入其中一個題庫全域變數；同時保留 EXAM_BANKS 作為擴充入口。
  const banks = Array.isArray(window.EXAM_BANKS)
    ? window.EXAM_BANKS
    : Array.isArray(window.OSH_BANKS)
      ? window.OSH_BANKS
      : Array.isArray(window.HC_BANKS)
        ? window.HC_BANKS
        : [];

  if (!banks.length) {
    root.innerHTML = '<p class="exam-empty">目前沒有可用的題庫資料。</p>';
    return;
  }

  const bankMap = new Map(banks.map((bank) => [bank.id, bank]));

  /* ------------------------------------------------------------------------
   * 小工具
   * ---------------------------------------------------------------------- */
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function shuffle(list) {
    const result = list.slice();
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  function getBank(bankId) {
    return bankMap.get(bankId) || null;
  }

  function questionKey(bank, question) {
    return `${bank.id}::${question.id}`;
  }

  function sameAnswerSet(a, b) {
    const left = [...new Set(a)].sort((x, y) => x - y);
    const right = [...new Set(b)].sort((x, y) => x - y);
    return left.length === right.length && left.every((value, index) => value === right[index]);
  }

  function formatDateTime(timestamp) {
    if (!timestamp) return "—";
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return "—";
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
      date.getHours()
    )}:${pad(date.getMinutes())}`;
  }

  function formatAnswerList(question, indexes) {
    if (!indexes || !indexes.length) return "未作答";
    return indexes
      .slice()
      .sort((a, b) => a - b)
      .map((index) => `${index + 1}. ${question.options[index] ?? ""}`)
      .join("；");
  }

  /* ------------------------------------------------------------------------
   * localStorage：錯題本與學習統計
   * ---------------------------------------------------------------------- */
  function readStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      // 無痕模式或空間不足時仍可操作，只是不跨頁保存。
    }
  }

  function loadWrongBook() {
    return readStorage(STORAGE_WRONG, {});
  }

  function saveWrongBook(book) {
    writeStorage(STORAGE_WRONG, book);
  }

  function loadStats() {
    const stats = readStorage(STORAGE_STATS, {});
    if (!stats.banks || typeof stats.banks !== "object") stats.banks = {};
    return stats;
  }

  function saveStats(stats) {
    writeStorage(STORAGE_STATS, stats);
  }

  /** 回傳目前頁面載入題庫的錯題（跨頁的其他題庫錯題不會顯示） */
  function getWrongItems() {
    const book = loadWrongBook();
    const loadedIds = new Set(banks.map((bank) => bank.id));
    return Object.entries(book)
      .map(([key, entry]) => {
        if (!entry || !loadedIds.has(entry.bankId)) return null;
        const bank = getBank(entry.bankId);
        const question = bank ? bank.questions.find((q) => q.id === entry.questionId) : null;
        if (!bank || !question) return null;
        return { key, entry, bank, question };
      })
      .filter(Boolean)
      .sort((a, b) => (b.entry.lastWrongAt || 0) - (a.entry.lastWrongAt || 0));
  }

  function addWrong(bank, question, userAnswers) {
    const book = loadWrongBook();
    const key = questionKey(bank, question);
    const previous = book[key] || {};
    book[key] = {
      bankId: bank.id,
      questionId: question.id,
      wrongCount: (previous.wrongCount || 0) + 1,
      lastWrongAt: Date.now(),
      lastAnswer: Array.isArray(userAnswers) ? userAnswers.slice() : []
    };
    saveWrongBook(book);
    notifyChanged();
  }

  function removeWrong(key) {
    const book = loadWrongBook();
    if (!(key in book)) return;
    delete book[key];
    saveWrongBook(book);
    notifyChanged();
  }

  function clearLoadedWrongBook() {
    const book = loadWrongBook();
    const loadedIds = new Set(banks.map((bank) => bank.id));
    Object.keys(book).forEach((key) => {
      if (book[key] && loadedIds.has(book[key].bankId)) delete book[key];
    });
    saveWrongBook(book);
    notifyChanged();
  }

  function getBankStats(bankId) {
    const stats = loadStats();
    return stats.banks[bankId] || null;
  }

  /** 目前載入題庫的統計總和（用於頁面儀表板） */
  function getLoadedStats() {
    const stats = loadStats();
    const result = { attempts: 0, answered: 0, correct: 0, bestScore: 0 };
    banks.forEach((bank) => {
      const item = stats.banks[bank.id];
      if (!item) return;
      result.attempts += item.attempts || 0;
      result.answered += item.answered || 0;
      result.correct += item.correct || 0;
      result.bestScore = Math.max(result.bestScore, item.bestScore || 0);
    });
    return result;
  }

  function recordStats(questionResults, total, correct) {
    const stats = loadStats();
    stats.attempts = (stats.attempts || 0) + 1;
    stats.answered = (stats.answered || 0) + total;
    stats.correct = (stats.correct || 0) + correct;

    // 逐題庫累計，讓不同題庫能各自顯示最佳成績。
    const byBank = new Map();
    questionResults.forEach((item) => {
      const current = byBank.get(item.bank.id) || { total: 0, correct: 0 };
      current.total += 1;
      if (item.correct) current.correct += 1;
      byBank.set(item.bank.id, current);
    });

    byBank.forEach((counts, bankId) => {
      const existing = stats.banks[bankId] || {};
      const score = counts.total ? Math.round((counts.correct / counts.total) * 100) : 0;
      stats.banks[bankId] = {
        attempts: (existing.attempts || 0) + 1,
        answered: (existing.answered || 0) + counts.total,
        correct: (existing.correct || 0) + counts.correct,
        bestScore: Math.max(existing.bestScore || 0, score),
        lastScore: score,
        lastAt: Date.now()
      };
    });

    saveStats(stats);
  }

  function notifyChanged() {
    // 錯題或統計變動時，同步更新頁面上的錯題數字與導覽狀態。
    if (screens.home) updateNavState();
    document.dispatchEvent(
      new CustomEvent("exam:changed", {
        detail: { wrongCount: getWrongItems().length, stats: getLoadedStats() }
      })
    );
  }

  /* ------------------------------------------------------------------------
   * 狀態
   * ---------------------------------------------------------------------- */
  const state = {
    screen: "home",
    config: {
      bankId: banks[0].id,
      mode: "exam", // exam | practice
      count: "10", // 10 | 20 | all
      order: "random", // random | sequential
      category: "ALL"
    },
    quiz: null,
    result: null,
    browser: { query: "", bankId: "ALL", limit: BROWSER_PAGE_SIZE }
  };

  let screens = {};

  /* ------------------------------------------------------------------------
   * 頁面骨架
   * ---------------------------------------------------------------------- */
  function buildShell() {
    root.innerHTML = `
      <div class="exam-app">
        <div class="exam-subnav-wrap" data-exam-subnav-wrap>
          <nav class="exam-subnav" aria-label="模擬測驗功能">
            <button type="button" class="exam-subnav-btn" data-exam-nav="home">測驗大廳</button>
            <button type="button" class="exam-subnav-btn" data-exam-nav="browser">題庫瀏覽</button>
            <button type="button" class="exam-subnav-btn" data-exam-nav="wrong">
              錯題本 <span class="exam-nav-badge" data-exam-wrong-badge>0</span>
            </button>
          </nav>
        </div>
        <div class="exam-screen" data-exam-screen="home"></div>
        <div class="exam-screen hidden" data-exam-screen="runner"></div>
        <div class="exam-screen hidden" data-exam-screen="result"></div>
        <div class="exam-screen hidden" data-exam-screen="browser"></div>
        <div class="exam-screen hidden" data-exam-screen="wrong"></div>
      </div>
    `;

    screens = {};
    root.querySelectorAll("[data-exam-screen]").forEach((el) => {
      screens[el.dataset.examScreen] = el;
    });
  }

  function showScreen(name, options = {}) {
    state.screen = name;
    Object.entries(screens).forEach(([key, el]) => {
      el.classList.toggle("hidden", key !== name);
    });

    const hideNav = name === "runner" || name === "result";
    root.querySelector("[data-exam-subnav-wrap]").classList.toggle("hidden", hideNav);
    updateNavState();

    if (name === "home") renderHome();
    else if (name === "browser") renderBrowser();
    else if (name === "wrong") renderWrong();
    else if (name === "runner") renderRunner();
    else if (name === "result") renderResult();

    if (options.scroll) scrollToExam();
  }

  function updateNavState() {
    root.querySelectorAll("[data-exam-nav]").forEach((btn) => {
      const active = btn.dataset.examNav === state.screen;
      btn.classList.toggle("active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    const badge = root.querySelector("[data-exam-wrong-badge]");
    if (badge) {
      const count = getWrongItems().length;
      badge.textContent = count;
      badge.classList.toggle("is-empty", count === 0);
    }
  }

  function scrollToExam() {
    root.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ------------------------------------------------------------------------
   * 大廳：題庫卡片與測驗設定
   * ---------------------------------------------------------------------- */
  function categoriesOf(bank) {
    return [...new Set(bank.questions.map((q) => q.category).filter(Boolean))];
  }

  function getPool(bank, category) {
    if (!bank) return [];
    return bank.questions.filter((q) => category === "ALL" || q.category === category);
  }

  function getCountOptions(poolSize) {
    const options = [];
    if (poolSize <= 10) return [{ value: "all", label: `全部（${poolSize} 題）` }];
    options.push({ value: "10", label: "10 題" });
    if (poolSize > 20) options.push({ value: "20", label: "20 題" });
    options.push({ value: "all", label: `全部（${poolSize} 題）` });
    return options;
  }

  function normalizeConfig() {
    const bank = getBank(state.config.bankId) || banks[0];
    state.config.bankId = bank.id;
    const categories = categoriesOf(bank);
    if (state.config.category !== "ALL" && !categories.includes(state.config.category)) {
      state.config.category = "ALL";
    }
    const pool = getPool(bank, state.config.category);
    const options = getCountOptions(pool.length);
    if (!options.some((option) => option.value === state.config.count)) {
      state.config.count = options[0]?.value || "all";
    }
  }

  function modeLabel(mode) {
    return mode === "practice" ? "練習模式" : "測驗模式";
  }

  function orderLabel(order) {
    return order === "sequential" ? "依題庫順序" : "隨機出題";
  }

  function renderHome() {
    normalizeConfig();
    const bank = getBank(state.config.bankId);
    const pool = getPool(bank, state.config.category);
    const countOptions = getCountOptions(pool.length);
    const categories = categoriesOf(bank);
    const loadedStats = getLoadedStats();
    const wrongCount = getWrongItems().length;

    screens.home.innerHTML = `
      <section class="exam-stats" aria-label="學習儀表板">
        <div class="exam-stat">
          <span class="exam-stat-label">題庫數</span>
          <strong>${banks.length}</strong>
          <span class="exam-stat-sub">本頁收錄</span>
        </div>
        <div class="exam-stat">
          <span class="exam-stat-label">總題數</span>
          <strong>${banks.reduce((sum, b) => sum + b.questions.length, 0)}</strong>
          <span class="exam-stat-sub">可自由選題練習</span>
        </div>
        <div class="exam-stat exam-stat-warn">
          <span class="exam-stat-label">待複習錯題</span>
          <strong>${wrongCount}</strong>
          <span class="exam-stat-sub">保存在本機瀏覽器</span>
        </div>
        <div class="exam-stat exam-stat-accent">
          <span class="exam-stat-label">完成測驗</span>
          <strong>${loadedStats.attempts}</strong>
          <span class="exam-stat-sub">最佳 ${loadedStats.bestScore} 分</span>
        </div>
      </section>

      <section class="exam-section" aria-labelledby="exam-bank-heading">
        <div class="exam-section-head">
          <div>
            <p class="exam-eyebrow">STEP 01</p>
            <h2 id="exam-bank-heading">選擇練習題庫</h2>
            <p>點選一個題庫，再往下設定測驗模式與題數。</p>
          </div>
        </div>
        <div class="exam-bank-grid" role="group" aria-label="題庫選擇">
          ${banks.map((item) => renderBankCard(item)).join("")}
        </div>
      </section>

      <section class="exam-panel" aria-labelledby="exam-setting-heading">
        <div class="exam-panel-head">
          <div>
            <p class="exam-eyebrow">STEP 02</p>
            <h2 id="exam-setting-heading">測驗設定</h2>
            <p>${escapeHtml(bank.title)}：${escapeHtml(bank.description || "")}</p>
          </div>
          <span class="exam-tag exam-tag-primary">${pool.length} 題</span>
        </div>

        <div class="exam-setting-grid">
          <fieldset class="exam-fieldset">
            <legend>作答模式</legend>
            <div class="exam-segmented">
              <button type="button" class="exam-seg-btn ${
                state.config.mode === "exam" ? "active" : ""
              }" data-exam-action="set-mode" data-mode="exam" aria-pressed="${
                state.config.mode === "exam"
              }">測驗模式</button>
              <button type="button" class="exam-seg-btn ${
                state.config.mode === "practice" ? "active" : ""
              }" data-exam-action="set-mode" data-mode="practice" aria-pressed="${
                state.config.mode === "practice"
              }">練習模式</button>
            </div>
            <p class="exam-help">${
              state.config.mode === "exam"
                ? "作答完一次交卷，交卷後才顯示答案與分數。"
                : "每題按「確認答案」立即看到對錯與解析。"
            }</p>
          </fieldset>

          <label class="exam-field">
            <span>題數</span>
            <select data-exam-setting="count">
              ${countOptions
                .map(
                  (option) =>
                    `<option value="${option.value}" ${
                      option.value === state.config.count ? "selected" : ""
                    }>${option.label}</option>`
                )
                .join("")}
            </select>
          </label>

          <label class="exam-field">
            <span>出題順序</span>
            <select data-exam-setting="order">
              <option value="random" ${state.config.order === "random" ? "selected" : ""}>隨機出題</option>
              <option value="sequential" ${state.config.order === "sequential" ? "selected" : ""}>依題庫順序</option>
            </select>
          </label>

          ${
            categories.length > 1
              ? `<label class="exam-field">
                  <span>主題篩選</span>
                  <select data-exam-setting="category">
                    <option value="ALL" ${state.config.category === "ALL" ? "selected" : ""}>全部主題</option>
                    ${categories
                      .map(
                        (category) =>
                          `<option value="${escapeHtml(category)}" ${
                            state.config.category === category ? "selected" : ""
                          }>${escapeHtml(category)}</option>`
                      )
                      .join("")}
                  </select>
                </label>`
              : ""
          }
        </div>

        <div class="exam-start-row">
          <button type="button" class="exam-btn exam-btn-primary exam-btn-lg" data-exam-action="start">
            ${state.config.mode === "practice" ? "開始練習" : "開始測驗"}
          </button>
          <p class="exam-hint">
            目前設定：${modeLabel(state.config.mode)}、${orderLabel(state.config.order)}、${
              state.config.count === "all" ? `全部 ${pool.length} 題` : `${state.config.count} 題`
            }。
          </p>
        </div>
      </section>
    `;
  }

  function renderBankCard(bank) {
    const selected = bank.id === state.config.bankId;
    const stats = getBankStats(bank.id);
    const wrongCount = getWrongItems().filter((item) => item.bank.id === bank.id).length;
    return `
      <button type="button" class="exam-bank-card ${selected ? "selected" : ""}" data-exam-action="select-bank"
        data-bank-id="${escapeHtml(bank.id)}" aria-pressed="${selected}">
        <span class="exam-bank-card-top">
          <span class="exam-bank-title">${escapeHtml(bank.title)}</span>
          <span class="exam-bank-check" aria-hidden="true">✓</span>
        </span>
        <span class="exam-bank-desc">${escapeHtml(bank.description || "")}</span>
        <span class="exam-bank-meta">
          <span>${bank.questions.length} 題</span>
          <span>${stats ? `最佳 ${stats.bestScore} 分` : "尚未測驗"}</span>
          ${wrongCount ? `<span class="exam-bank-wrong">錯題 ${wrongCount}</span>` : ""}
        </span>
      </button>
    `;
  }

  /* ------------------------------------------------------------------------
   * 測驗進行中
   * ---------------------------------------------------------------------- */
  function startQuizFromConfig() {
    normalizeConfig();
    const bank = getBank(state.config.bankId);
    if (!bank) return;
    const pool = getPool(bank, state.config.category);
    if (!pool.length) {
      alert("目前篩選條件沒有可用題目，請調整設定。");
      return;
    }

    const ordered = state.config.order === "random" ? shuffle(pool) : pool.slice();
    const size =
      state.config.count === "all"
        ? ordered.length
        : Math.min(Number.parseInt(state.config.count, 10) || ordered.length, ordered.length);

    state.quiz = {
      isWrongReview: false,
      bankId: bank.id,
      mode: state.config.mode,
      order: state.config.order,
      count: state.config.count,
      category: state.config.category,
      questions: ordered.slice(0, size).map((question) => ({ bank, question })),
      answers: {},
      checked: {},
      startedAt: Date.now()
    };
    state.result = null;
    showScreen("runner", { scroll: true });
  }

  function startWrongReview() {
    const items = getWrongItems();
    if (!items.length) {
      alert("目前沒有錯題。作答錯誤的題目會自動收錄到錯題本。");
      showScreen("wrong");
      return;
    }

    state.quiz = {
      isWrongReview: true,
      bankId: null,
      mode: "practice",
      order: "random",
      count: "all",
      category: "ALL",
      questions: shuffle(items).map((item) => ({ bank: item.bank, question: item.question })),
      answers: {},
      checked: {},
      startedAt: Date.now()
    };
    state.result = null;
    showScreen("runner", { scroll: true });
  }

  function quizTitle() {
    const quiz = state.quiz;
    if (!quiz) return "";
    if (quiz.isWrongReview) return `錯題複習（${quiz.questions.length} 題）`;
    const bank = getBank(quiz.bankId);
    return `${bank ? bank.title : "模擬測驗"}${
      quiz.category && quiz.category !== "ALL" ? `｜${quiz.category}` : ""
    }`;
  }

  function renderRunner() {
    const quiz = state.quiz;
    if (!quiz) return;
    const multiCount = quiz.questions.filter((item) => item.question.answers.length > 1).length;

    screens.runner.innerHTML = `
      <div class="exam-runner-head">
        <div>
          <p class="exam-eyebrow">${quiz.isWrongReview ? "REVIEW" : quiz.mode.toUpperCase()}</p>
          <h2>${escapeHtml(quizTitle())}</h2>
        </div>
        <button type="button" class="exam-btn exam-btn-outline exam-btn-sm" data-exam-action="quit">返回大廳</button>
      </div>

      <div class="exam-notice">
        ${
          quiz.mode === "practice"
            ? "練習模式：每題選好後按「確認答案」，系統會立刻顯示對錯與解析。"
            : "測驗模式：全部作答完畢後一次交卷；交卷前不會顯示答案。"
        }
        ${multiCount ? `本卷有 <strong>${multiCount}</strong> 題多選題，請選出所有正確選項。` : ""}
      </div>

      <div class="exam-progress-row">
        <span data-exam-progress-text></span>
        <div class="exam-progress" role="progressbar" aria-label="作答進度" aria-valuemin="0" aria-valuemax="100"
          aria-valuenow="0" data-exam-progress-bar>
          <span data-exam-progress-fill></span>
        </div>
      </div>

      <div class="exam-question-list">
        ${quiz.questions.map((item, index) => renderQuestion(item, index)).join("")}
      </div>

      <div class="exam-submit-bar">
        <p class="exam-hint" data-exam-submit-hint></p>
        <button type="button" class="exam-btn exam-btn-primary exam-btn-lg" data-exam-action="finish">
          ${quiz.mode === "practice" ? "查看練習結果" : "交卷並查看結果"}
        </button>
      </div>
    `;
    updateRunnerProgress();
  }

  function renderQuestion(item, index) {
    const { bank, question } = item;
    const key = questionKey(bank, question);
    const isMulti = question.answers.length > 1;
    const isPractice = state.quiz.mode === "practice";

    return `
      <article class="exam-question" data-qkey="${escapeHtml(key)}">
        <div class="exam-question-head">
          <span class="exam-q-number">第 ${index + 1} 題</span>
          ${question.category ? `<span class="exam-tag exam-tag-soft">${escapeHtml(question.category)}</span>` : ""}
          ${isMulti ? `<span class="exam-tag exam-tag-multi">多選題</span>` : ""}
          <span class="exam-q-bank">${escapeHtml(bank.shortTitle || bank.title)}</span>
        </div>
        <h3 class="exam-question-stem">${escapeHtml(question.stem)}</h3>
        ${question.reference ? `<p class="exam-reference">${escapeHtml(question.reference)}</p>` : ""}
        <div class="exam-options" role="${isMulti ? "group" : "radiogroup"}" aria-label="第 ${index + 1} 題選項">
          ${question.options
            .map(
              (option, optionIndex) => `
                <label class="exam-option" data-option-index="${optionIndex}">
                  <input type="${isMulti ? "checkbox" : "radio"}" name="${escapeHtml(key)}_option"
                    value="${optionIndex}" />
                  <span class="exam-option-key">${optionIndex + 1}</span>
                  <span class="exam-option-text">${escapeHtml(option)}</span>
                </label>
              `
            )
            .join("")}
        </div>
        ${
          isPractice
            ? `<div class="exam-question-actions">
                <button type="button" class="exam-btn exam-btn-primary exam-btn-sm" data-exam-action="check" disabled>
                  確認答案
                </button>
                <span class="exam-inline-hint">請先選擇選項</span>
              </div>`
            : ""
        }
        <div class="exam-feedback hidden" data-exam-feedback></div>
      </article>
    `;
  }

  function answeredCount() {
    if (!state.quiz) return 0;
    if (state.quiz.mode === "practice") return Object.keys(state.quiz.checked).length;
    return Object.values(state.quiz.answers).filter((answers) => answers && answers.length).length;
  }

  function updateRunnerProgress() {
    const quiz = state.quiz;
    if (!quiz) return;
    const total = quiz.questions.length;
    const answered = answeredCount();
    const percent = total ? Math.round((answered / total) * 100) : 0;
    const text = screens.runner.querySelector("[data-exam-progress-text]");
    const bar = screens.runner.querySelector("[data-exam-progress-bar]");
    const fill = screens.runner.querySelector("[data-exam-progress-fill]");
    const hint = screens.runner.querySelector("[data-exam-submit-hint]");
    const finish = screens.runner.querySelector('[data-exam-action="finish"]');

    if (text) {
      text.textContent =
        quiz.mode === "practice"
          ? `已確認 ${answered} / ${total} 題`
          : `已作答 ${answered} / ${total} 題`;
    }
    if (bar) bar.setAttribute("aria-valuenow", String(percent));
    if (fill) fill.style.width = `${percent}%`;

    if (hint) {
      if (quiz.mode === "practice") {
        const remaining = total - answered;
        hint.textContent = remaining
          ? `尚有 ${remaining} 題尚未確認，全部完成後即可查看結果。`
          : "所有題目都已確認，現在可以查看練習結果。";
      } else {
        const remaining = total - answered;
        hint.textContent = remaining
          ? `尚有 ${remaining} 題未作答；交卷時未作答題目將以答錯計分。`
          : "所有題目都已作答，可以交卷了。";
      }
    }
    if (finish) finish.disabled = quiz.mode === "practice" && answered < total;
  }

  function checkQuestion(button) {
    const quiz = state.quiz;
    if (!quiz) return;
    const article = button.closest(".exam-question");
    if (!article) return;
    const key = article.dataset.qkey;
    const item = quiz.questions.find((entry) => questionKey(entry.bank, entry.question) === key);
    if (!item) return;
    const answers = quiz.answers[key] || [];
    if (!answers.length) return;

    const isCorrect = sameAnswerSet(answers, item.question.answers);
    quiz.checked[key] = { correct: isCorrect, userAnswers: answers.slice() };

    // 練習模式即時收錄錯題；錯題複習中答對則自動移出，形成精熟機制。
    if (isCorrect) {
      if (quiz.isWrongReview) removeWrong(key);
    } else {
      addWrong(item.bank, item.question, answers);
    }

    article.classList.add("is-checked");
    article.querySelectorAll(".exam-option").forEach((label) => {
      const input = label.querySelector("input");
      const optionIndex = Number(label.dataset.optionIndex);
      const isAnswer = item.question.answers.includes(optionIndex);
      const isSelected = input.checked;
      input.disabled = true;
      if (isAnswer) label.classList.add("is-correct");
      if (isSelected && !isAnswer) label.classList.add("is-wrong");
      if (isSelected) label.classList.add("is-selected");
    });

    const actions = article.querySelector(".exam-question-actions");
    if (actions) actions.classList.add("hidden");
    const feedback = article.querySelector("[data-exam-feedback]");
    feedback.classList.remove("hidden");
    feedback.classList.add(isCorrect ? "is-correct" : "is-wrong");
    feedback.innerHTML = `
      <strong>${isCorrect ? "答對了！" : "答錯了，已收錄至錯題本。"}</strong>
      <p>您選了：${escapeHtml(formatAnswerList(item.question, answers))}</p>
      <p>正確答案：${escapeHtml(formatAnswerList(item.question, item.question.answers))}</p>
      ${
        item.question.explanation
          ? `<div class="exam-explanation"><strong>解析：</strong>${escapeHtml(
              item.question.explanation
            )}</div>`
          : ""
      }
    `;
    updateRunnerProgress();
  }

  /* ------------------------------------------------------------------------
   * 交卷與成績
   * ---------------------------------------------------------------------- */
  function finishQuiz() {
    const quiz = state.quiz;
    if (!quiz) return;

    const total = quiz.questions.length;
    const checked = quiz.mode === "practice" ? Object.keys(quiz.checked).length : 0;

    if (quiz.mode === "practice" && checked < total) {
      alert("仍有題目尚未確認，請全部完成後再查看結果。");
      return;
    }
    if (quiz.mode === "exam") {
      const unanswered = total - answeredCount();
      if (unanswered > 0 && !confirm(`尚有 ${unanswered} 題未作答，確定要交卷嗎？未作答將以答錯計分。`)) {
        return;
      }
    }

    const questionResults = quiz.questions.map((item) => {
      const key = questionKey(item.bank, item.question);
      const answers = quiz.answers[key] || [];
      return {
        bank: item.bank,
        question: item.question,
        userAnswers: answers.slice(),
        correct: sameAnswerSet(answers, item.question.answers)
      };
    });
    const correctCount = questionResults.filter((item) => item.correct).length;

    // 測驗模式的正確答案在交卷前不公開，錯題於此統一收錄。
    // 練習模式已於逐題確認時即時收錄，不重複累加次數。
    if (quiz.mode === "exam") {
      questionResults
        .filter((item) => !item.correct)
        .forEach((item) => addWrong(item.bank, item.question, item.userAnswers));
    }

    recordStats(questionResults, total, correctCount);
    notifyChanged();

    state.result = {
      isWrongReview: quiz.isWrongReview,
      mode: quiz.mode,
      total,
      correct: correctCount,
      wrong: total - correctCount,
      score: total ? Math.round((correctCount / total) * 100) : 0,
      items: questionResults,
      config: {
        bankId: quiz.bankId,
        mode: quiz.mode,
        count: quiz.count,
        order: quiz.order,
        category: quiz.category,
        isWrongReview: quiz.isWrongReview
      },
      finishedAt: Date.now()
    };
    showScreen("result", { scroll: true });
  }

  function resultMessage(score) {
    if (score === 100) return "全部答對！已充分掌握這個題庫的重點。";
    if (score >= 80) return "表現良好，建議再看一次下方的錯題解析，把細節補齊。";
    if (score >= 60) return "已達基本門檻，針對錯題回到題庫瀏覽或指引速查再複習。";
    return "還有進步空間，系統已把錯題收進錯題本，建議立即複習。";
  }

  function renderResult() {
    const result = state.result;
    if (!result) return;
    const hasWrong = result.wrong > 0;
    const remainingWrong = getWrongItems().length;

    screens.result.innerHTML = `
      <div class="exam-result-card">
        <div class="exam-score-ring" style="--exam-score:${result.score}%" aria-hidden="true">
          <div class="exam-score-ring-inner">
            <strong>${result.score}</strong>
            <span>分</span>
          </div>
        </div>
        <div class="exam-result-summary">
          <p class="exam-eyebrow">${result.mode === "practice" ? "PRACTICE COMPLETE" : "EXAM COMPLETE"}</p>
          <h2>${result.isWrongReview ? "錯題複習完成" : "測驗完成"}</h2>
          <p>${resultMessage(result.score)}</p>
          <div class="exam-result-pills">
            <span class="exam-tag exam-tag-success">答對 ${result.correct} 題</span>
            <span class="exam-tag exam-tag-danger">答錯 ${result.wrong} 題</span>
            <span class="exam-tag">共 ${result.total} 題</span>
          </div>
          ${
            result.isWrongReview
              ? `<p class="exam-note">本次練習中答對的錯題已自動移出錯題本。</p>`
              : ""
          }
        </div>
      </div>

      <div class="exam-result-actions">
        ${
          // 錯題複習若已把錯題清空，就不再提供「再練一次錯題」，避免點擊後才跳出沒有錯題的提示。
          result.isWrongReview && remainingWrong === 0
            ? ""
            : `<button type="button" class="exam-btn exam-btn-primary" data-exam-action="retry">
                ${result.isWrongReview ? "再練一次錯題" : "再測一次"}
              </button>`
        }
        ${
          !result.isWrongReview && remainingWrong > 0
            ? `<button type="button" class="exam-btn exam-btn-warn" data-exam-action="review-wrong">立即複習錯題（${remainingWrong}）</button>`
            : ""
        }
        ${
          result.isWrongReview
            ? `<button type="button" class="exam-btn exam-btn-outline" data-exam-action="back-wrong">返回錯題本</button>`
            : `<button type="button" class="exam-btn exam-btn-outline" data-exam-action="back-home">返回測驗大廳</button>`
        }
      </div>

      <section class="exam-result-list" aria-labelledby="exam-result-heading">
        <div class="exam-section-head">
          <div>
            <h2 id="exam-result-heading">逐題檢討</h2>
            <p>${hasWrong ? "紅色標示的題目是本次答錯的題目。" : "太棒了，本次沒有答錯的題目。"}</p>
          </div>
        </div>
        ${result.items
          .map((item, index) => renderResultItem(item, index))
          .join("")}
      </section>
    `;
  }

  function renderResultItem(item, index) {
    const isCorrect = item.correct;
    return `
      <article class="exam-result-item ${isCorrect ? "is-correct" : "is-wrong"}">
        <div class="exam-result-item-head">
          <span class="exam-q-number">第 ${index + 1} 題</span>
          <span class="exam-tag exam-tag-soft">${escapeHtml(item.bank.shortTitle || item.bank.title)}</span>
          ${item.question.answers.length > 1 ? '<span class="exam-tag exam-tag-multi">多選題</span>' : ""}
          <span class="exam-tag ${isCorrect ? "exam-tag-success" : "exam-tag-danger"}">
            ${isCorrect ? "答對" : "答錯"}
          </span>
        </div>
        <h3 class="exam-result-stem">${escapeHtml(item.question.stem)}</h3>
        <p class="exam-result-line"><strong>您的作答：</strong>${escapeHtml(
          formatAnswerList(item.question, item.userAnswers)
        )}</p>
        <p class="exam-result-line exam-result-correct"><strong>正確答案：</strong>${escapeHtml(
          formatAnswerList(item.question, item.question.answers)
        )}</p>
        ${
          item.question.explanation
            ? `<div class="exam-explanation"><strong>解析：</strong>${escapeHtml(
                item.question.explanation
              )}</div>`
            : ""
        }
      </article>
    `;
  }

  /* ------------------------------------------------------------------------
   * 題庫瀏覽
   * ---------------------------------------------------------------------- */
  function renderBrowser() {
    screens.browser.innerHTML = `
      <div class="exam-section-head">
        <div>
          <p class="exam-eyebrow">QUIZ BANK</p>
          <h2>題庫瀏覽</h2>
          <p>搜尋題目、查看選項與正確答案；適合考前快速複習。</p>
        </div>
      </div>
      <div class="exam-browser-tools">
        <label class="exam-search">
          <span class="sr-only">搜尋題庫</span>
          <input type="search" data-exam-browser-search placeholder="輸入關鍵字，例如：血壓、噪音、配工..."
            value="${escapeHtml(state.browser.query)}" />
        </label>
        <label class="exam-field exam-field-inline">
          <span>題庫</span>
          <select data-exam-browser-bank>
            <option value="ALL" ${state.browser.bankId === "ALL" ? "selected" : ""}>全部題庫</option>
            ${banks
              .map(
                (bank) =>
                  `<option value="${escapeHtml(bank.id)}" ${
                    state.browser.bankId === bank.id ? "selected" : ""
                  }>${escapeHtml(bank.shortTitle || bank.title)}</option>`
              )
              .join("")}
          </select>
        </label>
      </div>
      <p class="exam-browser-count" data-exam-browser-count aria-live="polite"></p>
      <div class="exam-browser-list" data-exam-browser-list></div>
    `;
    renderBrowserList();
  }

  function getBrowserMatches() {
    const query = state.browser.query.trim().toLowerCase();
    const bankFilter = state.browser.bankId;
    const matches = [];

    banks.forEach((bank) => {
      if (bankFilter !== "ALL" && bank.id !== bankFilter) return;
      bank.questions.forEach((question) => {
        const haystack = [
          bank.title,
          bank.shortTitle || "",
          question.stem,
          question.category || "",
          question.reference || "",
          ...question.options
        ]
          .join(" ")
          .toLowerCase();
        if (!query || haystack.includes(query)) matches.push({ bank, question });
      });
    });
    return matches;
  }

  function renderBrowserList() {
    const list = screens.browser.querySelector("[data-exam-browser-list]");
    const count = screens.browser.querySelector("[data-exam-browser-count]");
    if (!list || !count) return;
    const matches = getBrowserMatches();
    const visible = matches.slice(0, state.browser.limit);

    count.textContent =
      matches.length === 0
        ? "找不到符合關鍵字的題目，請換個關鍵字試試。"
        : `符合 ${matches.length} 題，目前顯示前 ${visible.length} 題。`;

    list.innerHTML = visible.length
      ? visible.map((item) => renderBrowserItem(item)).join("")
      : '<div class="exam-empty">沒有符合條件的題目。</div>';

    if (matches.length > visible.length) {
      const remaining = matches.length - visible.length;
      list.insertAdjacentHTML(
        "beforeend",
        `<div class="exam-more-wrap">
          <button type="button" class="exam-btn exam-btn-outline" data-exam-action="browser-more">
            顯示更多（還有 ${remaining} 題）
          </button>
        </div>`
      );
    }
  }

  function renderBrowserItem({ bank, question }) {
    return `
      <article class="exam-browser-item">
        <div class="exam-browser-item-head">
          <span class="exam-tag exam-tag-soft">${escapeHtml(bank.shortTitle || bank.title)}</span>
          <span class="exam-q-number">原題號 ${escapeHtml(question.originalId || "—")}</span>
          ${question.category ? `<span class="exam-tag">${escapeHtml(question.category)}</span>` : ""}
          ${question.answers.length > 1 ? '<span class="exam-tag exam-tag-multi">多選題</span>' : ""}
        </div>
        <h3 class="exam-browser-stem">${escapeHtml(question.stem)}</h3>
        <ol class="exam-browser-options">
          ${question.options
            .map(
              (option, index) =>
                `<li class="${question.answers.includes(index) ? "is-correct" : ""}">
                  <span class="exam-browser-option-key">${index + 1}</span>
                  <span>${escapeHtml(option)}</span>
                  ${question.answers.includes(index) ? '<span class="exam-answer-mark">正確</span>' : ""}
                </li>`
            )
            .join("")}
        </ol>
        ${question.reference ? `<p class="exam-reference">${escapeHtml(question.reference)}</p>` : ""}
        ${
          question.explanation
            ? `<div class="exam-explanation"><strong>解析：</strong>${escapeHtml(
                question.explanation
              )}</div>`
            : ""
        }
      </article>
    `;
  }

  /* ------------------------------------------------------------------------
   * 錯題本
   * ---------------------------------------------------------------------- */
  function renderWrong() {
    const items = getWrongItems();
    screens.wrong.innerHTML = `
      <div class="exam-section-head">
        <div>
          <p class="exam-eyebrow">WRONG BOOK</p>
          <h2>錯題本</h2>
          <p>答錯的題目會自動收錄；在錯題複習中答對，系統會自動移出。</p>
        </div>
        <div class="exam-wrong-actions">
          <button type="button" class="exam-btn exam-btn-primary" data-exam-action="start-wrong" ${
            items.length ? "" : "disabled"
          }>複習全部錯題（${items.length}）</button>
          <button type="button" class="exam-btn exam-btn-outline exam-btn-sm" data-exam-action="clear-wrong" ${
            items.length ? "" : "disabled"
          }>清空錯題本</button>
        </div>
      </div>
      ${
        items.length
          ? `<div class="exam-wrong-list">${items.map((item) => renderWrongItem(item)).join("")}</div>`
          : `<div class="exam-empty exam-empty-large">
              <strong>目前沒有錯題</strong>
              <p>到測驗大廳作答，答錯的題目就會出現在這裡。</p>
            </div>`
      }
    `;
  }

  function renderWrongItem({ key, entry, bank, question }) {
    return `
      <article class="exam-wrong-item">
        <div class="exam-wrong-item-head">
          <span class="exam-tag exam-tag-soft">${escapeHtml(bank.shortTitle || bank.title)}</span>
          <span class="exam-q-number">原題號 ${escapeHtml(question.originalId || "—")}</span>
          ${question.answers.length > 1 ? '<span class="exam-tag exam-tag-multi">多選題</span>' : ""}
          <span class="exam-wrong-count">答錯 ${entry.wrongCount || 1} 次</span>
          <span class="exam-wrong-date">${escapeHtml(formatDateTime(entry.lastWrongAt))}</span>
        </div>
        <h3 class="exam-wrong-stem">${escapeHtml(question.stem)}</h3>
        <p class="exam-result-line"><strong>上次作答：</strong>${escapeHtml(
          formatAnswerList(question, entry.lastAnswer || [])
        )}</p>
        <p class="exam-result-line exam-result-correct"><strong>正確答案：</strong>${escapeHtml(
          formatAnswerList(question, question.answers)
        )}</p>
        <div class="exam-wrong-item-actions">
          <button type="button" class="exam-btn exam-btn-outline exam-btn-sm" data-exam-action="remove-wrong"
            data-key="${escapeHtml(key)}">移除這題</button>
        </div>
      </article>
    `;
  }

  /* ------------------------------------------------------------------------
   * 事件
   * ---------------------------------------------------------------------- */
  function handleClick(event) {
    const navButton = event.target.closest("[data-exam-nav]");
    if (navButton) {
      const target = navButton.dataset.examNav;
      if (state.screen === "runner" || state.screen === "result") return;
      showScreen(target);
      return;
    }

    const actionEl = event.target.closest("[data-exam-action]");
    if (!actionEl || actionEl.disabled) return;
    const action = actionEl.dataset.examAction;

    if (action === "select-bank") {
      state.config.bankId = actionEl.dataset.bankId;
      state.config.category = "ALL";
      normalizeConfig();
      renderHome();
    } else if (action === "set-mode") {
      state.config.mode = actionEl.dataset.mode;
      renderHome();
    } else if (action === "start") {
      startQuizFromConfig();
    } else if (action === "check") {
      checkQuestion(actionEl);
    } else if (action === "finish") {
      finishQuiz();
    } else if (action === "quit") {
      if (state.quiz && Object.keys(state.quiz.answers).length) {
        if (!confirm("離開後本次作答不會計分，確定返回測驗大廳嗎？")) return;
      }
      state.quiz = null;
      showScreen("home");
    } else if (action === "retry") {
      const config = state.result?.config;
      if (!config) return;
      if (config.isWrongReview) startWrongReview();
      else startQuizFromConfig();
    } else if (action === "review-wrong") {
      startWrongReview();
    } else if (action === "back-home") {
      state.quiz = null;
      state.result = null;
      showScreen("home");
    } else if (action === "back-wrong") {
      state.quiz = null;
      state.result = null;
      showScreen("wrong");
    } else if (action === "start-wrong") {
      startWrongReview();
    } else if (action === "remove-wrong") {
      removeWrong(actionEl.dataset.key);
      renderWrong();
    } else if (action === "clear-wrong") {
      if (!confirm("確定要清空本頁題庫的錯題本嗎？此動作無法復原。")) return;
      clearLoadedWrongBook();
      renderWrong();
    } else if (action === "browser-more") {
      state.browser.limit += BROWSER_PAGE_SIZE;
      renderBrowserList();
    }
  }

  function handleChange(event) {
    const target = event.target;

    // 測驗選項：單選直接覆蓋，多選切換後排序保存。
    if (
      target.matches('input[type="radio"], input[type="checkbox"]') &&
      target.closest(".exam-question") &&
      state.quiz
    ) {
      const article = target.closest(".exam-question");
      const key = article.dataset.qkey;
      const label = target.closest(".exam-option");
      const optionIndex = Number(label.dataset.optionIndex);

      if (target.type === "radio") {
        state.quiz.answers[key] = [optionIndex];
      } else {
        const current = new Set(state.quiz.answers[key] || []);
        if (target.checked) current.add(optionIndex);
        else current.delete(optionIndex);
        state.quiz.answers[key] = [...current].sort((a, b) => a - b);
      }

      article.querySelectorAll(".exam-option").forEach((optionLabel) => {
        optionLabel.classList.toggle("is-selected", optionLabel.querySelector("input").checked);
      });
      const checkButton = article.querySelector('[data-exam-action="check"]');
      if (checkButton) checkButton.disabled = !(state.quiz.answers[key] || []).length;
      const inlineHint = article.querySelector(".exam-inline-hint");
      if (inlineHint) {
        inlineHint.textContent = (state.quiz.answers[key] || []).length
          ? "可以確認答案了"
          : "請先選擇選項";
      }
      updateRunnerProgress();
      return;
    }

    // 大廳設定
    const setting = target.closest("[data-exam-setting]");
    if (setting) {
      const name = setting.dataset.examSetting;
      state.config[name] = setting.value;
      if (name === "category") {
        normalizeConfig();
        renderHome();
      }
      return;
    }

    // 題庫瀏覽的題庫篩選
    if (target.matches("[data-exam-browser-bank]")) {
      state.browser.bankId = target.value;
      state.browser.limit = BROWSER_PAGE_SIZE;
      renderBrowserList();
    }
  }

  function handleInput(event) {
    if (!event.target.matches("[data-exam-browser-search]")) return;
    state.browser.query = event.target.value;
    state.browser.limit = BROWSER_PAGE_SIZE;
    renderBrowserList();
  }

  /* ------------------------------------------------------------------------
   * 啟動
   * ---------------------------------------------------------------------- */
  function init() {
    // 支援網址參數：quiz.html?bank=hc-115&mode=practice
    // 方便從各學習總覽卡片或外部教材直接開啟指定題庫。
    const params = new URLSearchParams(window.location.search);
    const requestedBank = params.get("bank");
    if (requestedBank && bankMap.has(requestedBank)) {
      state.config.bankId = requestedBank;
    }
    const requestedMode = params.get("mode");
    if (requestedMode === "exam" || requestedMode === "practice") {
      state.config.mode = requestedMode;
    }

    buildShell();
    root.addEventListener("click", handleClick);
    root.addEventListener("change", handleChange);
    root.addEventListener("input", handleInput);
    showScreen("home");
  }

  init();
})();
