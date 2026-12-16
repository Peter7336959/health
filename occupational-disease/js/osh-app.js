/**
 * ============================================================================
 * 職病學習頁面互動 (osh-app.js)
 * ----------------------------------------------------------------------------
 * 同一支檔案同時服務兩個頁面：
 *   1. cases.qmd      — 案例學習庫（篩選、排序、原生 dialog 詳情）
 *   2. guidelines.qmd — 認定指引速查（關鍵字、類別、展開收合）
 * 個別頁面只會載入需要的資料檔，初始化時以 DOM 是否存在來判斷要啟動哪個功能。
 * 所有使用者輸入輸出皆經過 escapeHtml，避免把資料直接拼接進 innerHTML。
 * ========================================================================== */

(function () {
  "use strict";

  /* ------------------------------------------------------------------------
   * 共用工具
   * ---------------------------------------------------------------------- */
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function foldText(value) {
    return String(value ?? "").toLowerCase().trim();
  }

  function init() {
    initCaseLibrary();
    initGuidelineLookup();
  }

  /* ========================================================================
   * 一、案例學習庫
   * ====================================================================== */
  function initCaseLibrary() {
    const grid = document.getElementById("cases-grid");
    if (!grid) return;

    const cases = Array.isArray(window.CASES_DATA) ? window.CASES_DATA : [];
    const guidelines = Array.isArray(window.GUIDELINES_DATA) ? window.GUIDELINES_DATA : [];
    const guidelineMap = new Map(guidelines.map((item) => [item.id, item]));

    const searchInput = document.getElementById("case-search");
    const hazardSelect = document.getElementById("filter-hazard");
    const outcomeSelect = document.getElementById("filter-outcome");
    const sortSelect = document.getElementById("sort-year");
    const resetButton = document.getElementById("btn-reset-filters");
    const emptyBox = document.getElementById("case-empty");
    const countText = document.getElementById("case-visible-count");
    const modal = document.getElementById("osh-case-modal");
    const modalClose = document.getElementById("osh-modal-close");

    const state = {
      query: "",
      hazard: "ALL",
      outcome: "ALL",
      sort: "desc"
    };

    // 統計卡：案例總數與對應指引數，讓使用者一眼知道資料規模。
    setText("[data-osh-case-stat='total']", String(cases.length));
    setText("[data-osh-case-stat='guidelines']", String(guidelines.length));

    // 危害類別選項由資料動態產生，避免日後新增類別時漏掉選項。
    const hazards = [...new Set(cases.map((item) => item.hazardCategory).filter(Boolean))];
    hazards.forEach((hazard) => {
      const option = document.createElement("option");
      option.value = hazard;
      option.textContent = hazard;
      hazardSelect.appendChild(option);
    });

    function getFilteredCases() {
      const keyword = foldText(state.query);
      return cases
        .filter((item) => {
          if (state.hazard !== "ALL" && item.hazardCategory !== state.hazard) return false;
          if (state.outcome !== "ALL" && item.outcome !== state.outcome) return false;
          if (!keyword) return true;

          const guideline = guidelineMap.get(item.guidelineId);
          const searchable = [
            item.title,
            item.occupation,
            item.hazardCategory,
            item.outcomeLabel,
            item.summary,
            item.expertCommentary?.verdictReason,
            guideline?.title
          ]
            .join(" ")
            .toLowerCase();
          return searchable.includes(keyword);
        })
        .sort((a, b) => (state.sort === "asc" ? a.year - b.year : b.year - a.year));
    }

    function renderCases() {
      const filtered = getFilteredCases();
      const isFiltered =
        state.query.trim() !== "" || state.hazard !== "ALL" || state.outcome !== "ALL";

      resetButton.hidden = !isFiltered;
      setText("[data-osh-case-stat='visible']", String(filtered.length));
      countText.textContent = `顯示 ${filtered.length} 則案例`;
      emptyBox.hidden = filtered.length !== 0;
      grid.hidden = filtered.length === 0;

      if (!filtered.length) {
        grid.innerHTML = "";
        return;
      }

      grid.innerHTML = filtered.map(renderCaseCard).join("");
    }

    function renderCaseCard(item) {
      const guideline = guidelineMap.get(item.guidelineId);
      const guidelineTitle = guideline ? guideline.title : "對應認定參考指引";
      return `
        <article class="osh-case-card" tabindex="0" role="button"
          data-case-id="${escapeHtml(item.id)}"
          aria-label="查看案例：${escapeHtml(item.title)}">
          <div class="osh-case-card__badges">
            <span class="osh-badge osh-badge--year">${escapeHtml(item.year)} 年（民國 ${escapeHtml(item.rocYear)} 年）</span>
            <span class="osh-badge osh-badge--hazard">${escapeHtml(item.hazardCategory)}</span>
            <span class="osh-badge ${item.outcome === "成立" ? "osh-badge--success" : "osh-badge--danger"}">
              ${escapeHtml(item.outcomeLabel)}
            </span>
          </div>
          <h3 class="osh-case-card__title">${escapeHtml(item.title)}</h3>
          <p class="osh-case-card__occupation">${escapeHtml(item.occupation)}</p>
          <p class="osh-case-card__summary">${escapeHtml(item.summary)}</p>
          <p class="osh-case-card__guideline"><strong>對應指引</strong>${escapeHtml(guidelineTitle)}</p>
          <span class="osh-case-card__more">檢視五大原則與專家評論 <span aria-hidden="true">→</span></span>
        </article>
      `;
    }

    /**
     * 開啟案例詳情。使用原生 <dialog> 的 showModal()，
     * 可自動處理背景 inert、焦點循環與 Esc 關閉。
     */
    function openCase(caseId) {
      const item = cases.find((entry) => entry.id === caseId);
      if (!item || !modal) return;

      const guideline = guidelineMap.get(item.guidelineId);

      setText("#osh-modal-year", `${item.year} 年（民國 ${item.rocYear} 年）`);
      setText("#osh-modal-hazard", item.hazardCategory);
      setText("#osh-modal-outcome", item.outcomeLabel);
      setText("#osh-modal-title", item.title);
      setText("#osh-modal-occupation", `職業別與年資：${item.occupation}`);
      setText("#osh-modal-summary", item.summary);

      setText("#osh-modal-disease", item.fivePrinciples?.diseaseEvidence || "");
      setText("#osh-modal-exposure", item.fivePrinciples?.exposureEvidence || "");
      setText("#osh-modal-temporality", item.fivePrinciples?.temporality || "");
      setText("#osh-modal-literature", item.fivePrinciples?.literatureConsistency || "");
      setText("#osh-modal-other", item.fivePrinciples?.otherFactors || "");

      setText("#osh-modal-verdict", item.expertCommentary?.verdictReason || "");
      setText("#osh-modal-advice", item.expertCommentary?.practicalAdvice || "");
      setHtmlList(
        "#osh-modal-points",
        Array.isArray(item.expertCommentary?.keyPoints) ? item.expertCommentary.keyPoints : []
      );

      const outcomeBadge = document.getElementById("osh-modal-outcome");
      if (outcomeBadge) {
        outcomeBadge.className = `osh-badge ${
          item.outcome === "成立" ? "osh-badge--success" : "osh-badge--danger"
        }`;
      }

      if (guideline) {
        setText("#osh-modal-guideline-title", guideline.title);
        setText("#osh-modal-g-organs", guideline.targetOrgans || "");
        setText("#osh-modal-g-exposures", guideline.industriesAndExposures || "");
        setHtmlList("#osh-modal-g-major", guideline.majorCriteria || []);
        setHtmlList("#osh-modal-g-minor", guideline.minorCriteria || []);

        const guidelineLink = document.getElementById("osh-modal-guideline-link");
        if (guidelineLink) {
          guidelineLink.href = guideline.officialUrl || "#";
          guidelineLink.hidden = !guideline.officialUrl;
        }
      } else {
        setText("#osh-modal-guideline-title", "目前沒有對應的指引摘要");
        setText("#osh-modal-g-organs", "—");
        setText("#osh-modal-g-exposures", "—");
        setHtmlList("#osh-modal-g-major", []);
        setHtmlList("#osh-modal-g-minor", []);
        const guidelineLink = document.getElementById("osh-modal-guideline-link");
        if (guidelineLink) guidelineLink.hidden = true;
      }

      const caseLink = document.getElementById("osh-modal-case-link");
      if (caseLink) {
        caseLink.href = item.casePdfUrl || "#";
        caseLink.hidden = !item.casePdfUrl;
      }

      modal.showModal();
      document.body.classList.add("osh-no-scroll");
    }

    function closeCase() {
      if (modal && modal.open) modal.close();
      document.body.classList.remove("osh-no-scroll");
    }

    // ---- 事件綁定 ----
    searchInput.addEventListener("input", (event) => {
      state.query = event.target.value;
      renderCases();
    });

    hazardSelect.addEventListener("change", (event) => {
      state.hazard = event.target.value;
      renderCases();
    });

    outcomeSelect.addEventListener("change", (event) => {
      state.outcome = event.target.value;
      renderCases();
    });

    sortSelect.addEventListener("change", (event) => {
      state.sort = event.target.value;
      renderCases();
    });

    resetButton.addEventListener("click", () => {
      state.query = "";
      state.hazard = "ALL";
      state.outcome = "ALL";
      state.sort = "desc";
      searchInput.value = "";
      hazardSelect.value = "ALL";
      outcomeSelect.value = "ALL";
      sortSelect.value = "desc";
      renderCases();
      searchInput.focus();
    });

    // 卡片點擊與鍵盤操作（Enter / Space）都能開啟詳情。
    grid.addEventListener("click", (event) => {
      const card = event.target.closest("[data-case-id]");
      if (card) openCase(card.dataset.caseId);
    });

    grid.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const card = event.target.closest("[data-case-id]");
      if (!card) return;
      event.preventDefault();
      openCase(card.dataset.caseId);
    });

    if (modalClose) modalClose.addEventListener("click", closeCase);

    if (modal) {
      // 點擊 dialog 背景（事件目標為 dialog 本身）時關閉。
      modal.addEventListener("click", (event) => {
        if (event.target === modal) closeCase();
      });
      // 按 Esc 關閉時，<dialog> 會觸發 close；在這裡清除捲動鎖定。
      modal.addEventListener("close", () => {
        document.body.classList.remove("osh-no-scroll");
      });
    }

    renderCases();
  }

  /* ========================================================================
   * 二、認定指引速查
   * ====================================================================== */
  function initGuidelineLookup() {
    const list = document.getElementById("guidelines-list");
    if (!list) return;

    const guidelines = Array.isArray(window.GUIDELINES_DATA) ? window.GUIDELINES_DATA : [];
    const searchInput = document.getElementById("guideline-search");
    const chipsWrap = document.getElementById("guideline-chips");
    const toggleAllButton = document.getElementById("btn-toggle-all");
    const emptyBox = document.getElementById("guideline-empty");
    const countText = document.getElementById("guideline-visible-count");

    const preferredOrder = ["人因性危害", "化學性危害", "物理性危害", "生物性危害", "社會心理性危害"];
    const categories = [
      ...preferredOrder.filter((category) => guidelines.some((item) => item.category === category)),
      ...new Set(
        guidelines
          .map((item) => item.category)
          .filter((category) => category && !preferredOrder.includes(category))
      )
    ];

    const state = {
      query: "",
      category: "ALL"
    };

    function renderChips() {
      const options = [{ value: "ALL", label: "全部指引" }].concat(
        categories.map((category) => ({ value: category, label: category }))
      );
      chipsWrap.innerHTML = options
        .map(
          (option) => `
          <button type="button" class="osh-chip ${state.category === option.value ? "is-active" : ""}"
            data-gcat="${escapeHtml(option.value)}" aria-pressed="${state.category === option.value}">
            ${escapeHtml(option.label)}
          </button>`
        )
        .join("");
    }

    function getFilteredGuidelines() {
      const keyword = foldText(state.query);
      return guidelines.filter((item) => {
        if (state.category !== "ALL" && item.category !== state.category) return false;
        if (!keyword) return true;
        const searchable = [
          item.title,
          item.category,
          item.targetOrgans,
          item.industriesAndExposures,
          ...(item.majorCriteria || []),
          ...(item.minorCriteria || [])
        ]
          .join(" ")
          .toLowerCase();
        return searchable.includes(keyword);
      });
    }

    function renderGuidelines({ keepOpen = false } = {}) {
      const filtered = getFilteredGuidelines();
      const filteredCategories = [...new Set(filtered.map((item) => item.category))];
      const wasAllOpen =
        keepOpen &&
        filtered.length > 0 &&
        filtered.every((item) => list.querySelector(`[data-guideline-id="${cssEscape(item.id)}"]`)?.open);

      countText.textContent = `顯示 ${filtered.length} 項指引`;
      emptyBox.hidden = filtered.length !== 0;
      list.hidden = filtered.length === 0;

      if (!filtered.length) {
        list.innerHTML = "";
        updateToggleButton();
        return;
      }

      list.innerHTML = filtered.map((item) => renderGuidelineCard(item, wasAllOpen || false)).join("");
      updateToggleButton();
    }

    function renderGuidelineCard(item, open) {
      return `
        <details class="osh-guideline" data-guideline-id="${escapeHtml(item.id)}" ${open ? "open" : ""}>
          <summary class="osh-guideline__summary">
            <span class="osh-guideline__summary-main">
              <span class="osh-badge osh-badge--hazard">${escapeHtml(item.category)}</span>
              <span class="osh-guideline__title">${escapeHtml(item.title)}</span>
            </span>
            <span class="osh-guideline__chevron" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
            </span>
          </summary>
          <div class="osh-guideline__body">
            <div class="osh-guideline__meta-grid">
              <div class="osh-guideline__field">
                <h4>主要危害目標器官</h4>
                <p>${escapeHtml(item.targetOrgans)}</p>
              </div>
              <div class="osh-guideline__field">
                <h4>常見行業與暴露來源</h4>
                <p>${escapeHtml(item.industriesAndExposures)}</p>
              </div>
            </div>
            <div class="osh-guideline__criteria">
              <div class="osh-guideline__field">
                <h4>主要判定基準</h4>
                <ul class="osh-list">
                  ${(item.majorCriteria || []).map((criterion) => `<li>${escapeHtml(criterion)}</li>`).join("")}
                </ul>
              </div>
              <div class="osh-guideline__field">
                <h4>次要／輔助判定基準</h4>
                <ul class="osh-list">
                  ${(item.minorCriteria || []).map((criterion) => `<li>${escapeHtml(criterion)}</li>`).join("")}
                </ul>
              </div>
            </div>
            <div class="osh-guideline__foot">
              <a class="osh-btn osh-btn--ghost osh-btn--sm" href="${escapeHtml(item.officialUrl)}"
                target="_blank" rel="noopener noreferrer">開啟職安署官網參考指引 <span aria-hidden="true">↗</span></a>
            </div>
          </div>
        </details>
      `;
    }

    function updateToggleButton() {
      if (!toggleAllButton) return;
      const details = [...list.querySelectorAll("details.osh-guideline")];
      const allOpen = details.length > 0 && details.every((detail) => detail.open);
      toggleAllButton.textContent = allOpen ? "收合全部" : "展開全部";
      toggleAllButton.setAttribute("aria-pressed", String(allOpen));
    }

    // ---- 事件綁定 ----
    searchInput.addEventListener("input", (event) => {
      state.query = event.target.value;
      renderGuidelines({ keepOpen: true });
    });

    chipsWrap.addEventListener("click", (event) => {
      const chip = event.target.closest("[data-gcat]");
      if (!chip) return;
      state.category = chip.dataset.gcat;
      renderChips();
      renderGuidelines({ keepOpen: true });
    });

    if (toggleAllButton) {
      toggleAllButton.addEventListener("click", () => {
        const details = [...list.querySelectorAll("details.osh-guideline")];
        const allOpen = details.length > 0 && details.every((detail) => detail.open);
        details.forEach((detail) => {
          detail.open = !allOpen;
        });
        updateToggleButton();
      });
    }

    // <details> 的 toggle 事件不會冒泡，使用捕獲階段監聽以更新「展開全部」文字。
    list.addEventListener(
      "toggle",
      () => {
        updateToggleButton();
      },
      true
    );

    renderChips();
    renderGuidelines();
  }

  /* ------------------------------------------------------------------------
   * 小工具：設定文字、清單、CSS 選擇器跳脫
   * ---------------------------------------------------------------------- */
  function setText(selector, value) {
    const target = document.querySelector(selector);
    if (target) target.textContent = value;
  }

  function setHtmlList(selector, items) {
    const target = document.querySelector(selector);
    if (!target) return;
    target.innerHTML = items.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === "function") return window.CSS.escape(value);
    return String(value).replace(/["\\]/g, "\\$&");
  }

  // 腳本使用 include-after-body 載入，DOM 已就緒；仍保留 readyState 判斷以利日後調整。
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
