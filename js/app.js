/**
 * ============================================================================
 * 職業病認定與案例學習測驗系統 - 核心互動邏輯 (app.js)
 * ----------------------------------------------------------------------------
 * 設計者：何明信 老師（職安衛技師／成大環醫所／資深勞檢員）
 * 功能模組：
 *   1. 頁籤切換與全域統計更新
 *   2. 案例學習庫（關鍵字搜尋、危害類別、鑑定結果篩選、年度升降序排列、Modal 詳情）
 *   3. 職業病認定參考指引速查（五大危害分類篩選）
 *   4. 模擬測驗引擎（5 題一組、即時顯示參考解答、交卷計分、localStorage 錯題記錄與複習）
 * ============================================================================
 */

(function () {
  "use strict";

  // --------------------------------------------------------------------------
  // 常數與應用程式狀態
  // --------------------------------------------------------------------------
  const STORAGE_WRONG_KEY = "osh_exam_wrong_ids_v1";
  const QUIZ_SET_SIZE = 5;

  const state = {
    activeView: "cases",
    // 案例篩選狀態
    caseSearch: "",
    caseHazard: "ALL",
    caseOutcome: "ALL",
    caseSort: "desc", // "desc" = 降序 (2025->2020), "asc" = 升序 (2020->2025)
    // 指引篩選狀態
    guidelineCategory: "ALL",
    // 測驗狀態
    quizMode: "random", // "random" | "category" | "wrong"
    quizCategory: "人因性危害",
    currentQuestions: [],
    userAnswers: {}, // { questionId: selectedIndex }
    wrongIds: loadWrongIds()
  };

  // 建立指引 ID -> 指引物件之快速查詢表
  const guidelineMap = {};
  (window.GUIDELINES_DATA || []).forEach((g) => {
    guidelineMap[g.id] = g;
  });

  // --------------------------------------------------------------------------
  // 工具函式 (Utilities)
  // --------------------------------------------------------------------------

  /** 從 localStorage 讀取錯題 ID 清單 */
  function loadWrongIds() {
    try {
      const raw = localStorage.getItem(STORAGE_WRONG_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  /** 將錯題 ID 清單寫入 localStorage */
  function saveWrongIds(ids) {
    state.wrongIds = Array.from(new Set(ids));
    try {
      localStorage.setItem(STORAGE_WRONG_KEY, JSON.stringify(state.wrongIds));
    } catch (e) {
      // 忽略無痕模式或儲存空間限制錯誤
    }
    updateStatsUI();
  }

  /** Fisher-Yates 洗牌演算法 */
  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  /** HTML 跳脫防 XSS */
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // --------------------------------------------------------------------------
  // 初始化與統計數字更新
  // --------------------------------------------------------------------------
  function updateStatsUI() {
    const cases = window.CASES_DATA || [];
    const guidelines = window.GUIDELINES_DATA || [];
    const quiz = window.QUIZ_DATA || [];
    const wrongCount = state.wrongIds.length;

    document.getElementById("stat-total-cases").textContent = cases.length;
    document.getElementById("stat-total-guidelines").textContent = guidelines.length;
    document.getElementById("stat-total-quiz").textContent = quiz.length;
    document.getElementById("stat-wrong-count").textContent = wrongCount;

    // 更新導覽列錯題徽章
    const navBadge = document.getElementById("nav-wrong-badge");
    if (wrongCount > 0) {
      navBadge.textContent = wrongCount;
      navBadge.classList.remove("hidden");
    } else {
      navBadge.classList.add("hidden");
    }

    // 更新測驗大廳錯題卡片狀態
    const wrongDesc = document.getElementById("wrong-bank-desc");
    const btnStartWrong = document.getElementById("btn-start-wrong");
    const btnClearWrong = document.getElementById("btn-clear-wrong");

    if (wrongCount > 0) {
      wrongDesc.innerHTML = `目前錯題庫共有 <strong>${wrongCount}</strong> 題。答錯的題目會自動保存於此，答對後可選擇移出錯題庫。`;
      btnStartWrong.disabled = false;
      btnClearWrong.classList.remove("hidden");
    } else {
      wrongDesc.innerHTML = "目前錯題庫共有 <strong>0</strong> 題。當您在測驗中答錯題目時，系統會自動收錄至此供下次複習。";
      btnStartWrong.disabled = true;
      btnClearWrong.classList.add("hidden");
    }
  }

  // --------------------------------------------------------------------------
  // 導覽視圖切換
  // --------------------------------------------------------------------------
  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `view-${viewName}`);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // --------------------------------------------------------------------------
  // 視圖一：案例學習庫渲染與 Modal
  // --------------------------------------------------------------------------
  function getFilteredCases() {
    const cases = (window.CASES_DATA || []).slice();
    const q = state.caseSearch.trim().toLowerCase();

    const filtered = cases.filter((c) => {
      if (state.caseHazard !== "ALL" && c.hazardCategory !== state.caseHazard) {
        return false;
      }
      if (state.caseOutcome !== "ALL" && c.outcome !== state.caseOutcome) {
        return false;
      }
      if (q) {
        const gTitle = guidelineMap[c.guidelineId]?.title || "";
        const haystack = [
          c.title,
          c.occupation,
          c.hazardCategory,
          c.outcomeLabel,
          c.summary,
          c.expertCommentary?.verdictReason,
          gTitle
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    // 依年度升序或降序排列
    filtered.sort((a, b) => {
      return state.caseSort === "asc" ? a.year - b.year : b.year - a.year;
    });

    return filtered;
  }

  function renderCases() {
    const grid = document.getElementById("cases-grid");
    const visibleCountEl = document.getElementById("case-visible-count");
    const resetBtn = document.getElementById("btn-reset-filters");

    const filtered = getFilteredCases();
    visibleCountEl.textContent = filtered.length;

    const hasFilter =
      state.caseSearch.trim() !== "" ||
      state.caseHazard !== "ALL" ||
      state.caseOutcome !== "ALL";
    resetBtn.classList.toggle("hidden", !hasFilter);

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <p>找不到符合條件的鑑定案例，請嘗試調整關鍵字或重設篩選條件。</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = filtered
      .map((c) => {
        const outcomeClass = c.outcome === "成立" ? "pill-success" : "pill-danger";
        const guideline = guidelineMap[c.guidelineId];
        const gName = guideline ? guideline.title : "職業病認定參考指引";

        return `
          <article class="case-card" tabindex="0" data-case-id="${escapeHtml(c.id)}" aria-label="檢視案例：${escapeHtml(c.title)}">
            <div>
              <div class="case-card-top">
                <span class="pill pill-year">${c.year} 年（${c.rocYear}年）</span>
                <span class="pill pill-hazard">${escapeHtml(c.hazardCategory)}</span>
                <span class="pill ${outcomeClass}">${escapeHtml(c.outcomeLabel)}</span>
              </div>
              <h3 class="case-card-title" style="margin-top:10px;">${escapeHtml(c.title)}</h3>
              <p class="case-card-occ">👤 ${escapeHtml(c.occupation)}</p>
              <p class="case-card-summary">${escapeHtml(c.summary)}</p>
            </div>

            <div>
              <div class="case-card-guideline" style="margin-bottom:10px;">
                <strong>對應指引：</strong>${escapeHtml(gName)}
              </div>
              <div class="case-card-footer">
                <span class="card-readmore">檢視五大原則與專家評論 →</span>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  /** 開啟案例詳情 Modal */
  function openCaseModal(caseId) {
    const item = (window.CASES_DATA || []).find((c) => c.id === caseId);
    if (!item) return;

    const guideline = guidelineMap[item.guidelineId];
    const outcomeEl = document.getElementById("modal-case-outcome");

    document.getElementById("modal-case-year").textContent = `${item.year} 年（民國 ${item.rocYear} 年）`;
    document.getElementById("modal-case-hazard").textContent = item.hazardCategory;
    outcomeEl.textContent = item.outcomeLabel;
    outcomeEl.className = `pill ${item.outcome === "成立" ? "pill-success" : "pill-danger"}`;

    document.getElementById("modal-case-title").textContent = item.title;
    document.getElementById("modal-case-occupation").textContent = `職業別與年資：${item.occupation}`;
    document.getElementById("modal-case-summary").textContent = item.summary;

    // 職業病診斷五大原則
    document.getElementById("modal-p-disease").textContent = item.fivePrinciples.diseaseEvidence;
    document.getElementById("modal-p-exposure").textContent = item.fivePrinciples.exposureEvidence;
    document.getElementById("modal-p-temporality").textContent = item.fivePrinciples.temporality;
    document.getElementById("modal-p-literature").textContent = item.fivePrinciples.literatureConsistency;
    document.getElementById("modal-p-other").textContent = item.fivePrinciples.otherFactors;

    // 職業醫學與職業衛生專家評論
    document.getElementById("modal-expert-reason").textContent = item.expertCommentary.verdictReason;
    document.getElementById("modal-expert-points").innerHTML = item.expertCommentary.keyPoints
      .map((pt) => `<li>${escapeHtml(pt)}</li>`)
      .join("");
    document.getElementById("modal-expert-advice").textContent = item.expertCommentary.practicalAdvice;

    // 對應認定參考指引摘要
    if (guideline) {
      document.getElementById("modal-guideline-title").textContent = guideline.title;
      document.getElementById("modal-g-organs").textContent = guideline.targetOrgans;
      document.getElementById("modal-g-exposures").textContent = guideline.industriesAndExposures;
      document.getElementById("modal-g-major").innerHTML = guideline.majorCriteria
        .map((m) => `<li>${escapeHtml(m)}</li>`)
        .join("");
      document.getElementById("modal-g-minor").innerHTML = guideline.minorCriteria
        .map((m) => `<li>${escapeHtml(m)}</li>`)
        .join("");
      document.getElementById("modal-guideline-pdf-link").href = guideline.officialUrl;
    }

    document.getElementById("modal-case-pdf-link").href = item.casePdfUrl;
    document.getElementById("case-modal").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeCaseModal() {
    document.getElementById("case-modal").classList.add("hidden");
    document.body.style.overflow = "";
  }

  // --------------------------------------------------------------------------
  // 視圖二：認定參考指引速查
  // --------------------------------------------------------------------------
  function renderGuidelines() {
    const container = document.getElementById("guidelines-list");
    const list = (window.GUIDELINES_DATA || []).filter((g) => {
      return state.guidelineCategory === "ALL" || g.category === state.guidelineCategory;
    });

    container.innerHTML = list
      .map(
        (g) => `
      <article class="guideline-card">
        <div>
          <span class="pill pill-hazard" style="margin-bottom:8px;">${escapeHtml(g.category)}</span>
          <h3>${escapeHtml(g.title)}</h3>
        </div>

        <div>
          <div class="g-field-label">🎯 主要危害目標器官</div>
          <p style="font-size:0.9rem;color:var(--text-muted);margin-bottom:8px;">${escapeHtml(g.targetOrgans)}</p>

          <div class="g-field-label">🏭 常見行業與暴露來源</div>
          <p style="font-size:0.9rem;color:var(--text-muted);margin-bottom:8px;">${escapeHtml(g.industriesAndExposures)}</p>

          <div class="g-field-label">📌 主要判定基準</div>
          <ul class="g-list" style="margin-bottom:8px;">
            ${g.majorCriteria.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}
          </ul>

          <div class="g-field-label">🔍 次要／輔助判定基準</div>
          <ul class="g-list">
            ${g.minorCriteria.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}
          </ul>
        </div>

        <div class="guideline-card-footer">
          <a href="${escapeHtml(g.officialUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm">
            ↗ 開啟職安署官網參考指引
          </a>
        </div>
      </article>
    `
      )
      .join("");
  }

  // --------------------------------------------------------------------------
  // 視圖三：模擬測驗引擎（5 題一組 + 錯題複習）
  // --------------------------------------------------------------------------
  function startQuiz(mode, category) {
    const allQuiz = window.QUIZ_DATA || [];
    let pool = [];
    let modeLabel = "";

    if (mode === "random") {
      pool = shuffleArray(allQuiz).slice(0, QUIZ_SET_SIZE);
      modeLabel = "綜合隨機測驗（5 題）";
    } else if (mode === "category") {
      const catPool = allQuiz.filter((q) => q.category === category);
      pool = shuffleArray(catPool).slice(0, QUIZ_SET_SIZE);
      modeLabel = `專項測驗：${category}`;
    } else if (mode === "wrong") {
      const wrongPool = allQuiz.filter((q) => state.wrongIds.includes(q.id));
      pool = shuffleArray(wrongPool).slice(0, QUIZ_SET_SIZE);
      modeLabel = `錯題複習模式（本次 ${pool.length} 題）`;
    }

    if (pool.length === 0) {
      alert("目前沒有可用的題目，請嘗試其他測驗模式。");
      return;
    }

    state.quizMode = mode;
    if (category) state.quizCategory = category;
    state.currentQuestions = pool;
    state.userAnswers = {};

    // 切換測驗畫面至作答區
    document.getElementById("quiz-lobby").classList.add("hidden");
    document.getElementById("quiz-result").classList.add("hidden");
    document.getElementById("quiz-runner").classList.remove("hidden");

    document.getElementById("quiz-mode-badge").textContent = modeLabel;
    updateQuizProgress();
    renderQuizQuestions();
  }

  function updateQuizProgress() {
    const total = state.currentQuestions.length;
    const answered = Object.keys(state.userAnswers).length;
    document.getElementById("quiz-progress-text").textContent = `已作答 ${answered} / ${total} 題`;
  }

  function renderQuizQuestions() {
    const container = document.getElementById("quiz-questions-container");
    const labels = ["A", "B", "C", "D"];

    container.innerHTML = state.currentQuestions
      .map((q, idx) => {
        const optionsHtml = q.options
          .map(
            (opt, oIdx) => `
          <label class="option-label" data-qid="${escapeHtml(q.id)}" data-oidx="${oIdx}">
            <input type="radio" name="quiz_${escapeHtml(q.id)}" value="${oIdx}" />
            <span><strong>${labels[oIdx]}.</strong> ${escapeHtml(opt)}</span>
          </label>
        `
          )
          .join("");

        return `
          <div class="question-card" data-qid="${escapeHtml(q.id)}">
            <div class="question-meta">
              <span class="question-num">第 ${idx + 1} 題</span>
              <span class="pill pill-hazard">${escapeHtml(q.category)}</span>
              <span class="pill pill-year">${escapeHtml(q.guidelineRef)}</span>
            </div>
            <p class="question-stem">${escapeHtml(q.stem)}</p>

            <div class="options-list">${optionsHtml}</div>

            <div class="question-tools">
              <button type="button" class="btn btn-outline btn-sm btn-toggle-ref" data-qid="${escapeHtml(q.id)}">
                💡 顯示參考解答
              </button>
            </div>

            <div id="ref-box-${escapeHtml(q.id)}" class="answer-reveal-box hidden">
              <strong>參考解答：選項 ${labels[q.answerIndex]}</strong>
              <p style="margin:6px 0 0;">${escapeHtml(q.explanation)}</p>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function submitQuiz() {
    const total = state.currentQuestions.length;
    const answered = Object.keys(state.userAnswers).length;

    if (answered < total) {
      const proceed = confirm(`您尚有 ${total - answered} 題未作答，確定要直接交卷嗎？（未作答題目將計為答錯並加入錯題庫）`);
      if (!proceed) return;
    }

    const labels = ["A", "B", "C", "D"];
    let correctCount = 0;
    const newlyWrongIds = [];
    const breakdownHtml = [];

    state.currentQuestions.forEach((q, idx) => {
      const selected = state.userAnswers[q.id];
      const isCorrect = selected === q.answerIndex;
      if (isCorrect) {
        correctCount += 1;
      } else {
        newlyWrongIds.push(q.id);
      }

      const userChoiceText =
        selected !== undefined
          ? `${labels[selected]}. ${escapeHtml(q.options[selected])}`
          : "（未作答）";
      const correctText = `${labels[q.answerIndex]}. ${escapeHtml(q.options[q.answerIndex])}`;

      // 若目前為「錯題複習模式」且該題答對，提供一鍵移出錯題庫按鈕
      const removeBtnHtml =
        state.quizMode === "wrong" && isCorrect && state.wrongIds.includes(q.id)
          ? `<button type="button" class="btn btn-outline btn-sm btn-remove-wrong" data-qid="${escapeHtml(q.id)}">✓ 已精熟，移出錯題庫</button>`
          : "";

      breakdownHtml.push(`
        <div class="breakdown-item ${isCorrect ? "is-correct" : "is-wrong"}">
          <div class="breakdown-head">
            <div>
              <strong>第 ${idx + 1} 題</strong>
              <span class="pill ${isCorrect ? "pill-success" : "pill-danger"}" style="margin-left:6px;">
                ${isCorrect ? "答對" : "答錯（已收錄錯題庫）"}
              </span>
            </div>
            ${removeBtnHtml}
          </div>
          <p style="font-weight:700;margin-bottom:8px;">${escapeHtml(q.stem)}</p>
          <p style="font-size:0.9rem;margin-bottom:4px;">您的作答：${userChoiceText}</p>
          <p style="font-size:0.9rem;color:var(--success);font-weight:700;margin-bottom:6px;">參考解答：${correctText}</p>
          <p style="font-size:0.89rem;color:var(--text-muted);margin-bottom:0;"><strong>解析：</strong>${escapeHtml(q.explanation)}</p>
        </div>
      `);
    });

    // 將新答錯題目合併寫入 localStorage
    if (newlyWrongIds.length > 0) {
      saveWrongIds([...state.wrongIds, ...newlyWrongIds]);
    }

    const score = Math.round((correctCount / total) * 100);
    const wrongCount = total - correctCount;

    document.getElementById("result-score-num").textContent = score;
    document.getElementById("result-correct-pill").textContent = `答對 ${correctCount} 題`;
    document.getElementById("result-wrong-pill").textContent = `答錯 ${wrongCount} 題`;

    let msg = "";
    if (score === 100) {
      msg = "表現優異！您已充分掌握本組職業病認定基準與鑑定關鍵。";
    } else if (score >= 80) {
      msg = "成績良好！建議檢視下方錯題解析，鞏固細節基準。";
    } else if (score >= 60) {
      msg = "已達及格門檻，建議針對錯題返回「認定指引速查」再行複習。";
    } else {
      msg = "尚須加強！系統已將錯誤題目自動儲存至「錯題複習庫」，建議立即複習。";
    }
    document.getElementById("result-feedback-msg").textContent = msg;
    document.getElementById("result-breakdown").innerHTML = breakdownHtml.join("");

    // 若錯題庫有題目，顯示「立即複習錯題」按鈕
    const goWrongBtn = document.getElementById("btn-go-wrong-review");
    goWrongBtn.classList.toggle("hidden", state.wrongIds.length === 0);

    document.getElementById("quiz-runner").classList.add("hidden");
    document.getElementById("quiz-result").classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showQuizLobby() {
    document.getElementById("quiz-runner").classList.add("hidden");
    document.getElementById("quiz-result").classList.add("hidden");
    document.getElementById("quiz-lobby").classList.remove("hidden");
    updateStatsUI();
  }

  // --------------------------------------------------------------------------
  // 事件繫結 (Event Listeners)
  // --------------------------------------------------------------------------
  function bindEvents() {
    // 頂部導覽切換
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // 案例篩選與排序
    document.getElementById("case-search").addEventListener("input", (e) => {
      state.caseSearch = e.target.value;
      renderCases();
    });
    document.getElementById("filter-hazard").addEventListener("change", (e) => {
      state.caseHazard = e.target.value;
      renderCases();
    });
    document.getElementById("filter-outcome").addEventListener("change", (e) => {
      state.caseOutcome = e.target.value;
      renderCases();
    });
    document.getElementById("sort-year").addEventListener("change", (e) => {
      state.caseSort = e.target.value;
      renderCases();
    });
    document.getElementById("btn-reset-filters").addEventListener("click", () => {
      state.caseSearch = "";
      state.caseHazard = "ALL";
      state.caseOutcome = "ALL";
      document.getElementById("case-search").value = "";
      document.getElementById("filter-hazard").value = "ALL";
      document.getElementById("filter-outcome").value = "ALL";
      renderCases();
    });

    // 點擊案例卡片開啟 Modal（事件委派）
    const casesGrid = document.getElementById("cases-grid");
    casesGrid.addEventListener("click", (e) => {
      const card = e.target.closest(".case-card");
      if (card) openCaseModal(card.dataset.caseId);
    });
    casesGrid.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        const card = e.target.closest(".case-card");
        if (card) {
          e.preventDefault();
          openCaseModal(card.dataset.caseId);
        }
      }
    });

    // 關閉 Modal
    document.getElementById("btn-close-modal").addEventListener("click", closeCaseModal);
    document.getElementById("case-modal").addEventListener("click", (e) => {
      if (e.target.id === "case-modal") closeCaseModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeCaseModal();
    });

    // 認定指引類別按鈕列
    document.querySelectorAll(".chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.guidelineCategory = btn.dataset.gcat;
        document.querySelectorAll(".chip-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        renderGuidelines();
      });
    });

    // 測驗啟動按鈕
    document.getElementById("btn-start-random").addEventListener("click", () => {
      startQuiz("random");
    });
    document.getElementById("btn-start-category").addEventListener("click", () => {
      const cat = document.getElementById("quiz-category-select").value;
      startQuiz("category", cat);
    });
    document.getElementById("btn-start-wrong").addEventListener("click", () => {
      startQuiz("wrong");
    });
    document.getElementById("btn-clear-wrong").addEventListener("click", () => {
      if (confirm("確定要清空所有已記錄的錯題嗎？")) {
        saveWrongIds([]);
      }
    });

    // 測驗作答區事件委派（選項選取 & 顯示參考解答）
    const quizContainer = document.getElementById("quiz-questions-container");
    quizContainer.addEventListener("change", (e) => {
      if (e.target.type === "radio") {
        const label = e.target.closest(".option-label");
        const qid = label.dataset.qid;
        const oidx = parseInt(label.dataset.oidx, 10);
        state.userAnswers[qid] = oidx;

        // 更新同題選項高亮狀態
        const card = label.closest(".question-card");
        card.querySelectorAll(".option-label").forEach((lb) => lb.classList.remove("selected"));
        label.classList.add("selected");

        updateQuizProgress();
      }
    });

    quizContainer.addEventListener("click", (e) => {
      const refBtn = e.target.closest(".btn-toggle-ref");
      if (refBtn) {
        const qid = refBtn.dataset.qid;
        const box = document.getElementById(`ref-box-${qid}`);
        const isHidden = box.classList.toggle("hidden");
        refBtn.textContent = isHidden ? "💡 顯示參考解答" : "🙈 隱藏參考解答";
      }
    });

    // 交卷與返回大廳
    document.getElementById("btn-submit-quiz").addEventListener("click", submitQuiz);
    document.getElementById("btn-quit-quiz").addEventListener("click", showQuizLobby);
    document.getElementById("btn-back-lobby").addEventListener("click", showQuizLobby);
    document.getElementById("btn-retry-same-mode").addEventListener("click", () => {
      startQuiz(state.quizMode, state.quizCategory);
    });
    document.getElementById("btn-go-wrong-review").addEventListener("click", () => {
      startQuiz("wrong");
    });

    // 錯題複習模式中移出已精熟錯題
    document.getElementById("result-breakdown").addEventListener("click", (e) => {
      const rmBtn = e.target.closest(".btn-remove-wrong");
      if (rmBtn) {
        const qid = rmBtn.dataset.qid;
        saveWrongIds(state.wrongIds.filter((id) => id !== qid));
        rmBtn.textContent = "✓ 已移出錯題庫";
        rmBtn.disabled = true;
      }
    });
  }

  // --------------------------------------------------------------------------
  // 啟動初始化
  // --------------------------------------------------------------------------
  document.addEventListener("DOMContentLoaded", () => {
    updateStatsUI();
    renderCases();
    renderGuidelines();
    bindEvents();
  });
})();
