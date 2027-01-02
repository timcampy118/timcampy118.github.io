const PROXY_URL = "https://malapi.johns84912.workers.dev";
const TENRAI_API = "https://api.tenrai.org/v1";
const MIN_QUERY_LENGTH = 2;
const DEBOUNCE_MS = 300;
const MAX_SUGGESTIONS = 8;
const BOARD_API = `${PROXY_URL}/board`;
const TENRAI_COOLDOWN_MS = 1000;
//CONST
const LAYOUT_KEYS = {
    '3x3': 'board_3x3',
    'grid': 'board_grid',
    'custom': 'board_custom'
};
const ACTIVE_LAYOUT_KEY = 'activeLayout';
const STATES = ["", "green", "orange", "red", "white"];
//GLOBAL VARIABLES
let tenraiLastRequestAt = 0;
let tenraiBackoffUntil = 0;
let boardData = { layout: 'custom', title: '', years: [] };
let progress = [];
const searchCache = new Map();
let boardLanguageMode = 'romanji'
let catalogType = 'anime';
let showYear = true;
let showImage = true;

function resolveTitle(anime, lang) {
    if (!anime) return '';
    if (typeof anime === 'string') return anime;
    if (lang === 'english') return anime.titleEn || anime.title || '';
    if (lang === 'japanese') return anime.titleJp || anime.title || '';
    return anime.title || anime.titleEn || anime.titleJp || '';
}
function isStaticLayout() {
    return boardData.layout === '3x3' || boardData.layout === 'grid';
}
function getAnimeData(titleData) {
    if (titleData && typeof titleData === 'object') {
        return {
            title: titleData.title || '',
            titleEn: titleData.titleEn || '',
            titleJp: titleData.titleJp || '',
            image: titleData.image || '',
            year: titleData.year || '',
            mal_id: titleData.mal_id || null,
            type: titleData.type || 'anime'
        };
    }
    return { title: titleData || '', titleEn: '', titleJp: '', image: '', year: '', mal_id: null, type: 'anime' };
}
function hasAnime(titleData) {
    return Boolean(resolveTitle(getAnimeData(titleData), 'romanji'));
}
function getCellIndex(cell) {
    if (cell.dataset.s !== undefined) return { type: 'static', index: Number(cell.dataset.s) };
    return { type: 'custom', y: Number(cell.dataset.y), t: Number(cell.dataset.t) };
}
function getCellValue(cell) {
    const index = getCellIndex(cell);
    return index.type === 'static'
        ? boardData.slots[index.index]
    : boardData.years[index.y].titles[index.t];
}
function setCellValue(cell, value) {
    const index = getCellIndex(cell);
    if (index.type === 'static') boardData.slots[index.index] = value;
    else boardData.years[index.y].titles[index.t] = value;
}
const boardTitleInput = document.getElementById('boardTitleInput');
const viewonlyTitleDisplay = document.getElementById('viewonlyTitleDisplay');
boardTitleInput.addEventListener('input', () => {
    boardData.title = boardTitleInput.value;
    saveBoardState();
});
boardTitleInput.addEventListener('blur', () => { saveBoardState(); });
function syncTitleToUI() {
    boardTitleInput.value = boardData.title || '';
    viewonlyTitleDisplay.value = boardData.title || '';
}
const builderLanguageSelect = document.getElementById('builderLanguageSelect');
const viewonlyLanguageSelect = document.getElementById('viewonlyLanguageSelect');
builderLanguageSelect.addEventListener('change', () => {
    boardLanguageMode = builderLanguageSelect.value;
    renderBuilder();
});
viewonlyLanguageSelect.addEventListener('change', () => {
    boardLanguageMode = viewonlyLanguageSelect.value;
    renderViewOnlyScreen();
});
function syncLanguageToUI() {
    builderLanguageSelect.value = boardLanguageMode;
    viewonlyLanguageSelect.value = boardLanguageMode;
    const csvSelect = document.getElementById('languageSelect');
    if (csvSelect) csvSelect.value = boardLanguageMode;
    csvLanguageMode = boardLanguageMode;
}

//Navigation
function showScreen(name) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(`screen-${name}`).classList.add('active');
}
document.querySelectorAll('.menu-card').forEach(card => {
    card.addEventListener('click', () => {
        const action = card.dataset.action;
        if (action === 'create-3x3') openBoard('3x3');
        else if (action === 'create-grid') openBoard('grid');
        else if (action === 'create-custom') openBoard('custom');
        else if (action === 'csv-checklist') startCsvChecklist('anime');
        else if (action === 'csv-manga-checklist') startCsvChecklist('manga');
        else if (action === 'create-template') generateTemplateBuilder();
    });
});
document.querySelectorAll('.catalog-toggle-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        catalogType = btn.dataset.type;
        document.querySelectorAll('.catalog-toggle-btn').forEach(b => {
            b.classList.toggle('active', b === btn);
        });
        showToast(`Searching ${catalogType}`);
    });
});
document.querySelectorAll('.display-toggle-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const flag = btn.dataset.flag;
        const value = btn.dataset.value === 'on';

        if (flag === 'showYear') showYear = value;
        else if (flag === 'showImage') showImage = value;

        const group = btn.closest('.display-toggle');
        group.querySelectorAll('.display-toggle-btn').forEach(b => {
            b.classList.toggle('active', b === btn);
        });

        localStorage.setItem('displayShowYear', showYear ? '1' : '0');
        localStorage.setItem('displayShowImage', showImage ? '1' : '0');

        if (document.getElementById('screen-builder').classList.contains('active')) {
            renderBuilder();
        } else if (document.getElementById('screen-viewonly').classList.contains('active')) {
            renderViewOnlyScreen();
        }
    });
});

(function restoreDisplayToggles() {
    const y = localStorage.getItem('displayShowYear');
    const i = localStorage.getItem('displayShowImage');
    if (y !== null) showYear = y === '1';
    if (i !== null) showImage = i === '1';

    document.querySelectorAll('.display-toggle-btn').forEach(btn => {
        const flag = btn.dataset.flag;
        const value = btn.dataset.value === 'on';
        const current = flag === 'showYear' ? showYear : showImage;
        btn.classList.toggle('active', value === current);
    });
})();
//MAKE BOARDS
function openBoard(layout) {
    const stored = loadLayoutFromStorage(layout);

    if (stored && stored.board) {
        boardData = stored.board;
        progress = stored.progress || buildEmptyProgress(boardData);
        ensureProgressShape();
    } else {
        if (layout === '3x3') {
            boardData = { layout: '3x3', title: '', slots: new Array(9).fill('') };
            progress = new Array(9).fill(0);
        } else if (layout === 'grid') {
            boardData = { layout: 'grid', rows: 4, cols: 4, title: '', slots: new Array(16).fill('') };
            progress = new Array(16).fill(0);
        } else {
            boardData = { layout: 'custom', title: '', years: [] };
            progress = [];
        }
    }

    localStorage.setItem(ACTIVE_LAYOUT_KEY, layout);

    if (boardData.layout === '3x3' || boardData.layout === 'custom') {
        document.getElementById('builderTitle').textContent =
            boardData.layout === '3x3'
            ? '3×3 Board — 9 slots'
        : 'Custom board — Best of Years';
        document.getElementById('builderFormRow').style.display = boardData.layout === 'custom' ? '' : 'none';
        document.getElementById('gridFormRow').style.display = 'none';
        document.getElementById('createPanel').style.display = boardData.layout === '3x3' ? 'none' : 'block';
    } else {
        document.getElementById('builderTitle').textContent =
            `${boardData.rows}×${boardData.cols} grid — ${boardData.rows * boardData.cols} slots`;
        document.getElementById('builderFormRow').style.display = 'none';
        document.getElementById('gridFormRow').style.display = '';
        document.getElementById('createPanel').style.display = 'block';
    }

    syncTitleToUI();
    renderBuilder();
    saveBoardState();
    showScreen('builder');
}
document.getElementById('backToMenuBtn').addEventListener('click', () => {
    saveBoardState();
    showScreen('menu');
});
const createStartYear = document.getElementById('createStartYear');
const createEndYear = document.getElementById('createEndYear');
const createOptionsPerYear = document.getElementById('createOptionsPerYear');
const builderContainer = document.getElementById('builderContainer');
document.getElementById('generateBuilderBtn').addEventListener('click', generateCustomBuilder);
document.getElementById('generateGridBtn').addEventListener('click', generateGridBuilder);
function generateGridBuilder() {
    const rows = parseInt(document.getElementById('createGridRows').value);
    const cols = parseInt(document.getElementById('createGridCols').value);

    if (isNaN(rows) || isNaN(cols)) { showToast('Please fill in rows and columns'); return; }
    if (rows < 1 || rows > 20 || cols < 1 || cols > 20) {
        showToast('Rows and columns must be between 1 and 20');
        return;
    }

    const total = rows * cols;
    const hasExisting = boardData.layout === 'grid' &&
          boardData.slots && boardData.slots.some(hasAnime);
    if (hasExisting && !confirm('This will replace your current grid. Continue?')) return;

    const existingTitle = boardData.title || '';
    boardData = {
        layout: 'grid',
        rows,
        cols,
        title: existingTitle,
        slots: new Array(total).fill('')
    };
    progress = new Array(total).fill(0);

    localStorage.setItem(ACTIVE_LAYOUT_KEY, 'grid');
    syncTitleToUI();
    renderBuilder();
    saveBoardState();
    showToast(`Generated ${rows}×${cols} grid (${total} slots)`);
}
function generateCustomBuilder() {
    const start = parseInt(createStartYear.value);
    const end = parseInt(createEndYear.value);
    const perYear = parseInt(createOptionsPerYear.value);

    if (isNaN(start) || isNaN(end) || isNaN(perYear)) { showToast('Please fill in all fields'); return; }
    if (start < 1900 || end > 2030) {showToast('Please add valid years'); return; }
    if ( (end-start) * perYear > 1200) {showToast('Too many boxes, please choose less, your browser will die'); return;}
    if (start > end) { showToast('Start year must be <= end year'); return; }
    if (perYear < 1 || perYear > 50) { showToast('Options per year must be 1-50'); return; }

    const hasExisting = boardData.years && boardData.years.length > 0 &&
          boardData.years.some(r => r.titles.some(hasAnime));
    if (hasExisting && !confirm('This will replace your current board. Continue?')) return;

    const existingTitle = boardData.title || '';
    boardData = { layout: 'custom', title: existingTitle, years: [] };
    for (let y = start; y <= end; y++) {
        boardData.years.push({ year: y, titles: new Array(perYear).fill('') });
    }
    progress = buildEmptyProgress(boardData);

    localStorage.setItem(ACTIVE_LAYOUT_KEY, 'custom');
    syncTitleToUI();
    renderBuilder();
    saveBoardState();
    showToast(`Generated ${boardData.years.length} years × ${perYear} slots`);
}

//MOVE GRID
function getCellPosition(cell, mode) {
    if (mode === 'static') {
        return {
            type: 'static',
            index: parseInt(cell.dataset.s)
        };
    }

    return {
        type: 'custom',
        y: parseInt(cell.dataset.y),
        t: parseInt(cell.dataset.t)
    };
}
function getCellData(position) {
    if (position.type === 'static') {
        return boardData.slots[position.index];
    }

    return boardData.years[position.y].titles[position.t];
}
function setCellData(position, value) {
    if (position.type === 'static') {
        boardData.slots[position.index] = value;
    } else {
        boardData.years[position.y].titles[position.t] = value;
    }
}
function swapCellData(from, to) {
    const fromData = getCellData(from);
    const toData = getCellData(to);

    setCellData(from, toData);
    setCellData(to, fromData);

    if (Array.isArray(progress)) {
        if (from.type === 'static' && to.type === 'static') {
            [progress[from.index], progress[to.index]] =
                [progress[to.index], progress[from.index]];
        }
    }
}
function setupBuilderDragDrop(cell, mode) {
    let dragStartX = 0;
    let dragStartY = 0;
    let isDragging = false;
    let dragPointerId = null;
    let dragSource = null;

    const DRAG_THRESHOLD = 8;

    cell.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        if (
            e.target.closest('input, button, .cell-suggestions, .builder-cell-actions')
        ) {
            return;
        }

        dragStartX = e.clientX;
        dragStartY = e.clientY;
        dragPointerId = e.pointerId;
        dragSource = getCellPosition(cell, mode);
        isDragging = false;

        cell.setPointerCapture(e.pointerId);
    });

    cell.addEventListener('pointermove', (e) => {
        if (dragPointerId !== e.pointerId || !dragSource) return;

        const dx = e.clientX - dragStartX;
        const dy = e.clientY - dragStartY;

        if (!isDragging) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;

            isDragging = true;
            cell.classList.add('dragging');
            document.body.classList.add('builder-dragging');
        }

        const target = document.elementFromPoint(e.clientX, e.clientY);
        const targetCell = target?.closest('.builder-cell');

        builderContainer
            .querySelectorAll('.builder-cell.drag-over')
            .forEach(c => c.classList.remove('drag-over'));

        if (targetCell && targetCell !== cell) {
            targetCell.classList.add('drag-over');
        }
    });

    cell.addEventListener('pointerup', (e) => {
        if (dragPointerId !== e.pointerId) return;

        const wasDragging = isDragging;

        if (isDragging) {
            const target = document.elementFromPoint(e.clientX, e.clientY);
            const targetCell = target?.closest('.builder-cell');

            if (targetCell && targetCell !== cell) {
                const from = dragSource;
                const to = getCellPosition(targetCell, mode);

                swapCellData(from, to);

                saveBoardState();
                renderBuilder();
            }
        }

        const pointerId = dragPointerId;

        isDragging = false;
        dragPointerId = null;
        dragSource = null;

        cell.classList.remove('dragging');

        builderContainer
            .querySelectorAll('.builder-cell.drag-over')
            .forEach(c => c.classList.remove('drag-over'));

        document.body.classList.remove('builder-dragging');

        try {
            if (cell.hasPointerCapture(pointerId)) {
                cell.releasePointerCapture(pointerId);
            }
        } catch {}

        if (wasDragging) {
            cell._ignoreNextClick = true;
            setTimeout(() => {
                cell._ignoreNextClick = false;
            }, 50);
        }
    });

    cell.addEventListener('pointercancel', () => {
        isDragging = false;
        dragPointerId = null;
        dragSource = null;

        cell.classList.remove('dragging');

        builderContainer
            .querySelectorAll('.builder-cell.drag-over')
            .forEach(c => c.classList.remove('drag-over'));

        document.body.classList.remove('builder-dragging');
    });
}
//RENDER
function renderBuilder() {
    if (isStaticLayout()) renderStaticBuilder();
    else renderCustomBuilder();
}
function renderStaticBuilder() {
    let cols, maxWidth, label;
    if (boardData.layout === '3x3') {
        cols = 3;
        maxWidth = 700;
        label = '3×3 Board';
    } else {
        cols = boardData.cols;
        maxWidth = Math.max(600, cols * 180);
        label = `${boardData.rows}×${boardData.cols} Grid`;
    }

    let html = `<div class="builder-section">
    <div class="builder-year-header capture-hide">
      <span class="builder-year-title">${label}</span>
      <span style="color:#666; font-size:0.8rem;">${boardData.slots.length} slots</span>
    </div>
    <div class="builder-grid" style="grid-template-columns:repeat(${cols}, 1fr); max-width:${maxWidth}px; margin:0 auto;">`;

    boardData.slots.forEach((titleData, i) => {
        html += renderBuilderCell(titleData, { 'data-s': i }, `Slot ${i + 1}`);
    });

    html += `</div></div>
    <div class="builder-hint no-capture">Click any slot to search and pick an anime. Hold Ctrl and hover for a larger preview.</div>`;
    builderContainer.innerHTML = html;

    builderContainer.querySelectorAll('.builder-cell').forEach(cell => {
        attachBuilderCellHandlers(cell, 'static');
        setupBuilderDragDrop(cell, 'static');
    });
}
function renderCustomBuilder() {
    if (!boardData.years || boardData.years.length === 0) {
        builderContainer.innerHTML = '<div class="no-results no-capture">Fill in the form above and click <strong>Generate Board</strong>.</div>';
        return;
    }
    let html = '';
    boardData.years.forEach((yearRow, yIdx) => {
        html += `<div class="builder-section">
        <div class="builder-year-header capture-hide">
          <span class="builder-year-title">${yearRow.year}</span>
          <span style="color:#666; font-size:0.8rem;">${yearRow.titles.length} slots</span>
        </div>
        <div class="builder-grid">`;
        yearRow.titles.forEach((titleData, tIdx) => {
            html += renderBuilderCell(titleData, { 'data-y': yIdx, 'data-t': tIdx }, `Slot ${tIdx + 1}`);
        });
        html += `</div></div>`;
    });
    html += `<div class="builder-hint no-capture">Click any slot to search and pick an anime. Hold Ctrl and hover for a larger preview.</div>`;
    builderContainer.innerHTML = html;

    builderContainer.querySelectorAll('.builder-cell').forEach(cell => {
        attachBuilderCellHandlers(cell, 'custom');
        setupBuilderDragDrop(cell, 'custom');
    });
}
function renderBuilderCell(titleData, dataset, slotLabel) {
    const data = getAnimeData(titleData);
    const displayTitle = resolveTitle(data, boardLanguageMode);
    const { image, year } = data;
    const hasEntry = Boolean(data.title);

    const coverHtml = (showImage && image)
    ? `<img class="cover" src="${escapeHtml(image)}" alt="" loading="lazy" data-fullsize="${escapeHtml(image)}" onerror="this.style.display='none'" />`
    : (showImage ? `<div class="placeholder-cover">?</div>` : '');

    const actionsHtml = hasEntry
    ? `<div class="builder-cell-actions">
         <button class="builder-cell-action-btn" type="button" title="Change image" data-action="change-image">🖼️</button>
         <button class="builder-cell-action-btn clear-btn" type="button" title="Clear slot" data-action="clear-slot">✕</button>
       </div>`
    : '';

    const dataAttrs = Object.entries(dataset).map(([k, v]) => `${k}="${v}"`).join(' ');

    return `<div class="builder-cell card-base" ${dataAttrs}>
    <div class="builder-cell-slot capture-hide">${slotLabel}</div>
    ${actionsHtml}
    ${coverHtml}
    <div class="anime-title">${displayTitle ? escapeHtml(displayTitle) : `<span style="color:#555;font-style:italic;">Empty slot</span>`}</div>
    ${showYear && year ? `<div class="anime-meta">${escapeHtml(String(year))}</div>` : ''}
    <input type="text" class="builder-cell-input"
           ${dataAttrs}
           value="${escapeHtml(resolveTitle(data, 'romanji'))}"
           placeholder="Click to search or type..." />
    <div class="cell-suggestions" ${dataAttrs}></div>
  </div>`;
}
function attachBuilderCellHandlers(cell, mode) {
    const input = cell.querySelector('.builder-cell-input');
    const suggestionsEl = cell.querySelector('.cell-suggestions');
    let cellDebounce = null;

    cell.addEventListener('mousedown', (e) => {
        if (cell._ignoreNextClick) {
            cell._ignoreNextClick = false;
            return;
        }
        const actionBtn = e.target.closest('.builder-cell-action-btn');
        if (actionBtn) {
            e.stopPropagation();
            e.preventDefault();
            const action = actionBtn.dataset.action;
            if (action === 'clear-slot') {
                setCellValue(cell, '');

                const cover = cell.querySelector('.cover, .placeholder-cover');
                if (cover) {
                    const ph = document.createElement('div');
                    ph.className = 'placeholder-cover';
                    ph.textContent = '?';
                    cover.replaceWith(ph);
                }
                const titleEl = cell.querySelector('.anime-title');
                if (titleEl) {
                    titleEl.innerHTML = '<span style="color:#555;font-style:italic;">Empty slot</span>';
                }
                const meta = cell.querySelector('.anime-meta');
                if (meta) meta.remove();

                if (input) {
                    input.value = '';
                    input.classList.remove('active');
                }

                const actions = cell.querySelector('.builder-cell-actions');
                if (actions) actions.remove();

                saveBoardState();
                return;
            } else if (action === 'change-image') {
                openImagePicker(cell);
            }
            return;
        }

        if (e.target.closest('input, .cell-suggestions')) return;
        if (input.classList.contains('active')) return;
        e.preventDefault();
        activateCell(cell, input, mode);
    });

    input.addEventListener('input', () => {
        const query = input.value.trim();
        const titleEl = cell.querySelector('.anime-title');
        if (titleEl) {
            titleEl.innerHTML = query
                ? escapeHtml(query)
            : '<span style="color:#555;font-style:italic;">Empty slot</span>';
        }
        clearTimeout(cellDebounce);
        if (query.length < MIN_QUERY_LENGTH) { closeSuggestions(suggestionsEl); return; }
        cellDebounce = setTimeout(() => {
            runCellSearch(query, suggestionsEl, mode, input, cell);
        }, DEBOUNCE_MS);
    });

    input.addEventListener('blur', () => {
        setTimeout(() => {
            commitTypedTitle(cell, input);
            saveBoardState();
        }, 200);
    });

    input.addEventListener('focus', () => {
        const query = input.value.trim();
        if (query.length >= MIN_QUERY_LENGTH) {
            const cached = searchCache.get(query.toLowerCase());
            if (cached) renderSuggestions(cached, suggestionsEl, mode, input, cell);
        }
    });
}

//Image Picker
const imagePickerModal = document.getElementById('imagePickerModal');
const imagePickerTitle = document.getElementById('imagePickerTitle');
const imageCoversList = document.getElementById('imageCoversList');
const imageUrlInput = document.getElementById('imageUrlInput');
const imageUrlPreview = document.getElementById('imageUrlPreview');
const imageUrlApply = document.getElementById('imageUrlApply');

let imagePickerTargetCell = null;
let tenraiPicLastRequestAt = 0;
const TENRAI_PIC_COOLDOWN_MS = 1000;

document.querySelectorAll('.modal-tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.modal-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.modal-panel').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(`panel-${tab.dataset.tab}`).classList.add('active');
    });
});
document.getElementById('imagePickerClose').addEventListener('click', closeImagePicker);
imagePickerModal.addEventListener('click', (e) => {
    if (e.target === imagePickerModal) closeImagePicker();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && imagePickerModal.classList.contains('visible')) closeImagePicker();
});
imageUrlInput.addEventListener('input', () => {
    const url = imageUrlInput.value.trim();
    if (!url) {
        imageUrlPreview.innerHTML = 'Preview will appear here';
        return;
    }
    imageUrlPreview.innerHTML = `<img src="${escapeHtml(url)}" alt="" onerror="this.parentElement.innerHTML='<span>Could not load that image</span>'" />`;
});
imageUrlApply.addEventListener('click', () => {
    const url = imageUrlInput.value.trim();
    if (!url) { showToast('Please enter a URL'); return; }
    applyNewImage(url);
});
async function openImagePicker(cell) {
    const data = getAnimeData(getCellValue(cell));
    if (!data.mal_id) {
        showToast('No MAL ID for this entry — use the URL tab');
    }

    imagePickerTargetCell = cell;
    imagePickerTitle.textContent = `Change image for: ${data.title || 'Untitled'}`;

    document.querySelectorAll('.modal-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.modal-panel').forEach(p => p.classList.remove('active'));
    document.querySelector('.modal-tab[data-tab="covers"]').classList.add('active');
    document.getElementById('panel-covers').classList.add('active');

    imageUrlInput.value = '';
    imageUrlPreview.innerHTML = 'Preview will appear here';

    imagePickerModal.classList.add('visible');

    imageCoversList.innerHTML = '<div class="image-panel-loading" style="grid-column:1/-1;">Loading covers...</div>';
    if (!data.mal_id) {
        imageCoversList.innerHTML = '<div class="image-panel-empty" style="grid-column:1/-1;">No MAL ID available. Use the "Paste URL" tab.</div>';
        return;
    }

    try {
        const covers = await fetchAnimePictures(data.mal_id, data.type || 'anime');
        renderCoverChoices(covers);
    } catch (err) {
        console.error('Failed to load covers:', err);
        imageCoversList.innerHTML = '<div class="image-panel-empty" style="grid-column:1/-1;">Could not load covers. Use the "Paste URL" tab.</div>';
    }
}
async function fetchAnimePictures(malId, type = 'anime') {
    const now = Date.now();
    const sinceLast = now - tenraiPicLastRequestAt;
    if (sinceLast < TENRAI_PIC_COOLDOWN_MS) {
        await new Promise(r => setTimeout(r, TENRAI_PIC_COOLDOWN_MS - sinceLast));
    }
    tenraiPicLastRequestAt = Date.now();
    const response = await fetch(`${TENRAI_API}/${type}/${malId}/pictures`);
    if (response.status === 429) {
        const retryAfter = response.headers.get('Retry-After');
        const seconds = retryAfter ? parseInt(retryAfter, 10) : 5;
        throw new Error(`Rate limited — retry in ${seconds}s`);
    }
    if (!response.ok) throw new Error(`Tenrai returned ${response.status}`);

    const data = await response.json();
    const pictures = Array.isArray(data.data) ? data.data : [];

    return pictures.map(p => ({
        url: p.jpg?.large_image_url
        || p.webp?.large_image_url
        || p.jpg?.image_url
        || p.webp?.image_url
        || '',
        thumb: p.jpg?.small_image_url
        || p.webp?.small_image_url
        || p.jpg?.image_url
        || ''
    })).filter(p => p.url);
}
function renderCoverChoices(covers) {
    if (!covers.length) {
        imageCoversList.innerHTML = '<div class="image-panel-empty" style="grid-column:1/-1;">No alternate covers found.</div>';
        return;
    }

    imageCoversList.innerHTML = covers.map((c, idx) => `
    <div class="image-choice" data-idx="${idx}" title="Use this cover">
      <img src="${escapeHtml(c.url)}" alt="" loading="lazy" onerror="this.style.opacity=0.3" />
    </div>
  `).join('');

    imageCoversList.querySelectorAll('.image-choice').forEach(el => {
        el.addEventListener('click', () => {
            const idx = parseInt(el.dataset.idx);
            applyNewImage(covers[idx].url);
        });
    });
}
function applyNewImage(url) {
    if (!imagePickerTargetCell) return;
    const cell = imagePickerTargetCell;
    const existing = getCellValue(cell);

    if (typeof existing !== 'object' || existing === null) {
        showToast('This slot has no anime to update');
        closeImagePicker();
        return;
    }

    existing.image = url;
    setCellValue(cell, existing);

    const cover = cell.querySelector('.cover, .placeholder-cover');
    if (cover) {
        const newImg = document.createElement('img');
        newImg.className = 'cover';
        newImg.src = url;
        newImg.alt = '';
        newImg.loading = 'lazy';
        newImg.dataset.fullsize = url;
        newImg.onerror = function() { this.style.display = 'none'; };
        cover.replaceWith(newImg);
    }

    saveBoardState();
    closeImagePicker();
    showToast('Image updated');
}
function closeImagePicker() {
    imagePickerModal.classList.remove('visible');
    imagePickerTargetCell = null;
}
function activateCell(cell, input) {
    const existing = getCellValue(cell);
    input.placeholder = (existing && typeof existing === 'object')
        ? 'Search to replace...'
    : 'Click to search or type...';
    input.classList.add('active');
    requestAnimationFrame(() => {
        input.focus();
        input.select();
    });
}
function commitTypedTitle(cell, input) {
    const value = input.value.trim();
    const existing = getCellValue(cell);
    if (typeof existing === 'object' && existing !== null) {
        input.classList.remove('active');
        input.value = '';
        return;
    }
    setCellValue(cell, value);
    input.classList.remove('active');
    input.value = '';
}
async function runCellSearch(query, suggestionsEl, mode, input, cell) {
    const normalized = `${catalogType}:${query.toLowerCase()}`;
    if (searchCache.has(normalized)) {
        renderSuggestions(searchCache.get(normalized), suggestionsEl, mode, input, cell);
        return;
    }
    suggestionsEl.innerHTML = '<div class="loading">Searching...</div>';
    positionSuggestions(suggestionsEl, cell);
    suggestionsEl.classList.add('open');
    try {
        const results = await searchCatalog(query, catalogType);
        searchCache.set(normalized, results);
        renderSuggestions(results, suggestionsEl, mode, input, cell);
    } catch (err) {
        console.error('Search failed:', err);
        suggestionsEl.innerHTML = '<div class="empty">Search failed. Try again.</div>';
        positionSuggestions(suggestionsEl, cell);
    }
}
//Search goes off screen otherwise
function positionSuggestions(suggestionsEl, cell) {
    const rect = cell.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const spaceBelow = viewportH - rect.bottom - 20;
    const spaceAbove = rect.top - 20;
    const useAbove = spaceBelow < 260 && spaceAbove > spaceBelow;
    suggestionsEl.classList.remove('above', 'below');
    if (useAbove) {
        suggestionsEl.classList.add('above');
        suggestionsEl.style.maxHeight = Math.min(400, Math.max(120, spaceAbove - 10)) + 'px';
    } else {
        suggestionsEl.classList.add('below');
        suggestionsEl.style.maxHeight = Math.min(400, Math.max(120, spaceBelow - 10)) + 'px';
    }
}

function renderSuggestions(results, suggestionsEl, mode, input, cell) {
    if (!results.length) {
        suggestionsEl.innerHTML = '<div class="empty">No matches found</div>';
        positionSuggestions(suggestionsEl, cell);
        suggestionsEl.classList.add('open');
        return;
    }
    suggestionsEl.innerHTML = results.map((anime, idx) => `
      <div class="cell-suggestion-item" data-idx="${idx}">
        ${anime.image ? `<img src="${escapeHtml(anime.image)}" alt="" loading="lazy" onerror="this.style.opacity=0.3" />` : '<div style="width:28px;height:38px;background:#2a2a2a;border-radius:4px;flex-shrink:0;"></div>'}
        <div class="cell-suggestion-text">
          <div class="cell-suggestion-title">${escapeHtml(anime.title)}</div>
          <div class="cell-suggestion-meta">${anime.year || ''}</div>
        </div>
      </div>
    `).join('');
    positionSuggestions(suggestionsEl, cell);
    suggestionsEl.classList.add('open');

    suggestionsEl.querySelectorAll('.cell-suggestion-item').forEach(item => {
        item.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const idx = parseInt(item.dataset.idx);
            const picked = results[idx];
            const entry = {
                title: picked.title,
                titleEn: picked.titleEn || '',
                titleJp: picked.titleJp || '',
                image: picked.image,
                year: picked.year,
                mal_id: picked.mal_id,
                type: picked.type || 'anime'
            };
            setCellValue(cell, entry);
            updateCellVisual(cell, entry);

            input.value = '';
            input.classList.remove('active');

            closeSuggestions(suggestionsEl);
            saveBoardState();
        });
    });
}
function updateCellVisual(cell, entry) {
    const displayTitle = resolveTitle(entry, boardLanguageMode);
    const titleEl = cell.querySelector('.anime-title');

    if (titleEl) titleEl.textContent = displayTitle || '';

    const existingCover = cell.querySelector('.cover, .placeholder-cover');
    if (showImage && entry.image) {
        const newImg = document.createElement('img');
        newImg.className = 'cover';
        newImg.src = entry.image;
        newImg.alt = '';
        newImg.loading = 'lazy';
        newImg.dataset.fullsize = entry.image;
        newImg.onerror = function() { this.style.display = 'none'; };
        if (existingCover) existingCover.replaceWith(newImg);
        else if (titleEl) cell.insertBefore(newImg, titleEl);
    } else if (!showImage && existingCover) {
        existingCover.remove();
    }

    const existingMeta = cell.querySelector('.anime-meta');
    if (showYear && entry.year) {
        if (existingMeta) existingMeta.textContent = entry.year;
        else {
            const m = document.createElement('div');
            m.className = 'anime-meta';
            m.textContent = entry.year;
            if (titleEl && titleEl.nextSibling) cell.insertBefore(m, titleEl.nextSibling);
            else cell.appendChild(m);
        }
    } else if (!showYear && existingMeta) {
        existingMeta.remove();
    }

    if (!cell.querySelector('.builder-cell-actions')) {
        const actions = document.createElement('div');
        actions.className = 'builder-cell-actions';
        actions.innerHTML = `
      <button class="builder-cell-action-btn" type="button" title="Change image" data-action="change-image">🖼️</button>
      <button class="builder-cell-action-btn clear-btn" type="button" title="Clear slot" data-action="clear-slot">✕</button>
    `;
        const slotLabel = cell.querySelector('.builder-cell-slot');
        if (slotLabel) slotLabel.after(actions);
        else cell.prepend(actions);
    }
}
function closeSuggestions(el) {
    if (el) { el.classList.remove('open'); el.innerHTML = ''; }
}
document.addEventListener('click', (e) => {
    if (e.target.closest('.builder-cell')) return;
    document.querySelectorAll('.cell-suggestions.open').forEach(closeSuggestions);
    document.querySelectorAll('.builder-cell-input').forEach(input => {
        if (input.classList.contains('active')) {
            const cell = input.closest('.builder-cell');
            commitTypedTitle(cell, input);
            saveBoardState();
        }
    });
});
window.addEventListener('resize', () => {
    document.querySelectorAll('.cell-suggestions.open').forEach(el => {
        const cell = el.closest('.builder-cell');
        if (cell) positionSuggestions(el, cell);
    });
});

//SEARCHING
async function searchCatalog(query, type) {
    //Hotfix because apparently MAL api search SUCKS, plz fix
    return await searchTenrai(query, type);
    /*if (query.length < 3) {
        return await searchTenrai(query, type);
    }
    const malPath = type === 'manga' ? 'manga' : 'anime';
    try {
        const response = await fetch(
            `${PROXY_URL}/${malPath}?q=${encodeURIComponent(query)}&limit=${MAX_SUGGESTIONS}&fields=id,title,alternative_titles,main_picture,start_date`
        );
        if (response.ok) {
            const data = await response.json();
            return data.data.map(item => ({
                title: item.node.title,
                titleEn: item.node.alternative_titles?.en || '',
                titleJp: item.node.alternative_titles?.ja || '',
                year: item.node.start_date ? new Date(item.node.start_date).getFullYear() : null,
                image: item.node.main_picture?.large || item.node.main_picture?.medium || "",
                mal_id: item.node.id,
                type
            }));
        }
        console.warn(`MAL proxy returned ${response.status} for ${type}. Falling back to Tenrai.`);
    } catch (err) {
        console.warn(`MAL proxy fetch failed for ${type}. Falling back to Tenrai.`, err);
    }
    return await searchTenrai(query, type);*/
}
async function waitForTenraiSlot() {
    const now = Date.now();
    if (tenraiBackoffUntil > now) {
        await new Promise(r => setTimeout(r, tenraiBackoffUntil - now));
    }
    const sinceLast = Date.now() - tenraiLastRequestAt;
    if (sinceLast < TENRAI_COOLDOWN_MS) {
        await new Promise(r => setTimeout(r, TENRAI_COOLDOWN_MS - sinceLast));
    }
    tenraiLastRequestAt = Date.now();
}
async function searchTenrai(query, type) {
    await waitForTenraiSlot();
    const endpoint = type;
    console.log(endpoint)
    console.log(type)
    try {
        const response = await fetch(
            `${TENRAI_API}/${endpoint}?q=${encodeURIComponent(query)}&limit=${MAX_SUGGESTIONS}`
        );
        if (response.status === 429) {
            const retryAfter = response.headers.get('Retry-After');
            let backoffMs = 5000;
            if (retryAfter) {
                const seconds = parseInt(retryAfter, 10);
                if (!isNaN(seconds)) backoffMs = seconds * 1000;
            }
            tenraiBackoffUntil = Date.now() + backoffMs;
            throw new Error(`Tenrai rate limit — retry in ${Math.ceil(backoffMs / 1000)}s`);
        }
        if (!response.ok) throw new Error(`Tenrai API returned ${response.status}`);
        const data = await response.json();
        return data.data.map(item => ({
            title: type === 'characters' ? item.name : item.title,
            titleEn: type === 'characters' ? '' : item.title_english || '',
            titleJp: type === 'characters' ? item.name_kanji || '' : item.title_japanese || '',
            year: type === 'characters' ? null
                : item.year
                    || item.aired?.prop?.from?.year
                    || item.published?.prop?.from?.year
                    || null,
            image: item.images?.jpg?.large_image_url
                || item.images?.jpg?.image_url
                || '',
            mal_id: item.mal_id,
            type
        }));
    } catch (err) {
        console.error(`Tenrai ${type} search failed:`, err);
        throw err;
    }
}

//GENERATE LINK
document.getElementById('shareLinkBtn').addEventListener('click', async () => {
    if (!boardHasContent()) { showToast('Create a board first'); return; }
    showToast('Uploading board...');
    try {
        const payload = { board: boardData, progress };
        const response = await fetch(BOARD_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!response.ok) {
            const errBody = await response.text();
            throw new Error(`Upload failed (${response.status}): ${errBody}`);
        }
        const { id } = await response.json();
        if (!id) throw new Error('Server did not return an ID');
        const shareUrl = `${location.origin}${location.pathname}#id=${id}`;
        const copied = await copyToClipboard(shareUrl);
        if (copied) showToast(`Share link copied!`);
        else prompt('Copy this share link:', shareUrl);
    } catch (err) {
        console.error('Failed to create share link:', err);
        showToast('Failed to upload board: ' + err.message);
    }
});
function boardHasContent() {
    if (isStaticLayout()) return boardData.slots.some(hasAnime);
    return (boardData.years || []).some(row => row.titles.some(hasAnime));
}
async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
        try { await navigator.clipboard.writeText(text); return true; } catch (err) {}
    }
    try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        const success = document.execCommand('copy');
        document.body.removeChild(textarea);
        return success;
    } catch (err) { return false; }
}

//PNG
const CAPTURE_MIN_WIDTH = 1600;
function waitForImages(container) {
    const imgs = Array.from(container.querySelectorAll('img'));
    if (imgs.length === 0) return Promise.resolve();
    return Promise.all(imgs.map(img => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise(resolve => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
            setTimeout(resolve, 4000);
        });
    }));
}
async function captureElement(element) {
    const width = Math.ceil(element.scrollWidth || element.offsetWidth);
    const height = Math.ceil(element.scrollHeight || element.offsetHeight);
    return html2canvas(element, {
        backgroundColor: '#121212',
        scale: 2,
        useCORS: true,
        allowTaint: true,
        logging: false,
        width: width,
        height: height,
        x: 0,
        y: 0
    });
}
function downloadCanvas(canvas, filename) {
    const link = document.createElement('a');
    link.download = filename;
    link.href = canvas.toDataURL('image/png');
    link.click();
}
async function captureAsPng() {
    if (typeof html2canvas === 'undefined') {
        showToast('html2canvas not loaded');
        return; }
    document.activeElement?.blur();

    let width;
    if (boardData.layout === '3x3') {
        width = 700;
    } else if (boardData.layout === 'grid') {
        const cols = boardData.cols || 1;
        width = Math.max(600, cols * 180);
    } else {
        const maxSlots = Math.max(...(boardData.years || []).map(r => r.titles.length),1);
        width = 180 * (maxSlots + 1);
    }

    const captureArea = document.getElementById('captureArea');
    captureArea.style.width = `${width}px`;
    captureArea.style.padding = '0';
    captureArea.style.margin = '0';
    const statsContainer = document.querySelector('.counter-sticky');
    const stats = statsContainer
        ? {
            watched: document.getElementById('statWatchedVO')?.textContent || '0',
            partial: document.getElementById('statPartialVO')?.textContent || '0',
            dropped: document.getElementById('statDroppedVO')?.textContent || '0',
            planned: document.getElementById('statPlannedVO')?.textContent || '0',
            total: document.getElementById('statTotalVO')?.textContent || '0'
        } : null;
    captureArea.innerHTML = buildCaptureMarkup(width, stats);

    showToast('Generating PNG...');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await waitForImages(captureArea);
    await new Promise(r => setTimeout(r, 120));

    try {
        const canvas = await captureElement(captureArea);
        const safeTitle = (boardData.title || 'anime-board')
        .replace(/[^a-z0-9\-_ ]/gi, '')
        .trim()
        .replace(/\s+/g, '_')
        .slice(0, 40) || 'anime-board';
        downloadCanvas(canvas, `${safeTitle}.png`);
        showToast('PNG saved!');
    } catch (err) {
        console.error('PNG capture failed:', err);
        showToast('Failed to save PNG: ' + err.message);
    } finally {
        captureArea.innerHTML = '';
        captureArea.style.width = '';
        captureArea.style.padding = '';
        captureArea.style.margin = '';
    }
}
function buildCaptureMarkup(captureWidth, stats) {
    const title = boardData.title || '';
    let html = `<div style="width:${captureWidth}px; box-sizing:border-box;">`;
    if (title) {
        html += `<h1 style="text-align:center; font-size:1.6rem; font-weight:600; margin:0 0 24px 0; color:#fff;">${escapeHtml(title)}</h1>`;
    }
    if (stats) {
        html += `
            <div class="counter-sticky" style="
                text-align:center;
                margin:0 0 20px 0;
                color:#fff;
                font-size:0.9rem;
            ">
                <span class="watched-label">Watched</span> :
                <span>${escapeHtml(stats.watched)}</span> |
                Partial:
                <span>${escapeHtml(stats.partial)}</span> |
                Dropped:
                <span>${escapeHtml(stats.dropped)}</span> |
                Planned:
                <span>${escapeHtml(stats.planned)}</span> |
                Total:
                <span>${escapeHtml(stats.total)}</span>
            </div>
        `;
    }
    if (isStaticLayout()) {
        const cols = boardData.layout === '3x3' ? 3 : boardData.cols;
        const maxW = boardData.layout === '3x3' ? 700 : Math.max(600, cols * 180);
        html += `<div style="display:grid; grid-template-columns:repeat(${cols}, 1fr); gap:12px; width:${maxW}px; margin:0 auto;">`;
        boardData.slots.forEach((titleData, i) => {
            html += renderCaptureCard(titleData,progress[i] || 0);
        });
        html += `</div>`;

    } else {
        const maxSlots = Math.max(...boardData.years.map(r => r.titles.length),1);
        boardData.years.forEach((yearRow, yIdx) => {
            const rowProgress = progress[yIdx] || [];
            const allGreen = yearRow.titles.length > 0 &&
                yearRow.titles.every((_, i) => (rowProgress[i] || 0) === 1);
            const labelBg = allGreen ? '#4caf50' : '#333';

            html += `<div style=" display:grid; grid-template-columns:1fr repeat(${maxSlots}, 1fr); gap:6px; margin-bottom:6px;">`;
            html += `<div style=" background:${labelBg}; border-radius:4px; padding:10px; text-align:center; font-weight:bold; font-size:0.85rem; display:flex; align-items:center; justify-content:center;">${yearRow.year}</div>`;
            yearRow.titles.forEach((titleData, tIdx) => {
                html += renderCaptureCard(titleData, rowProgress[tIdx] || 0);
            });
            for (let i = yearRow.titles.length; i < maxSlots; i++) {
                html += `<div></div>`;
            }
            html += `</div>`;
        });
    }
    html += `
        <div class="csv-description" style="
            margin-top:20px;
            text-align:center;
        ">
            This grid is generated using data from
            <a href="https://myanimelist.net/" target="_blank">MyAnimeList</a>
            on
            <a href="https://timcampy118.github.io" target="_blank">Timcampy118.github.io</a>
        </div>
    `;

    html += `</div>`;

    return html;
}
function renderCaptureCard(titleData, stateIdx) {
    const data = getAnimeData(titleData);
    const displayTitle = resolveTitle(data, boardLanguageMode);
    const { image, year } = data;
    const stateClass = STATES[stateIdx] || '';
    const bgMap = { green: '#2e7d32', orange: '#b85e00', red: '#a12b2b', white: '#e0e0e0', '': '#202020' };
    const borderMap = { green: '#4caf50', orange: '#ff9800', red: '#f44336', white: '#ffffff', '': 'transparent' };
    const textColor = stateClass === 'white' ? '#111' : '#fff';
    const metaColor = stateClass === 'white' ? '#333' : '#aaa';

    const imgHtml = (showImage && image)
    ? `<img src="${escapeHtml(image)}" alt="" crossorigin="anonymous" style="width:80px;height:110px;object-fit:cover;border-radius:8px;margin-bottom:8px;background:#2a2a2a;" />`
    : '';

    const minHeight = showImage ? 150 : 60;

    return `
    <div style="background:${bgMap[stateClass]}; border:2px solid ${borderMap[stateClass]}; border-radius:12px; padding:12px 10px; display:flex; flex-direction:column; align-items:center; text-align:center; box-shadow:0 2px 6px rgba(0,0,0,0.4); min-height:${minHeight}px; justify-content:flex-start;">
      ${imgHtml}
      ${displayTitle ? `<div style="font-size:0.85rem;font-weight:500;line-height:1.3;color:${textColor};word-break:break-word;">${escapeHtml(displayTitle)}</div>` : `<div style="color:#555;font-style:italic;font-size:0.85rem;">Empty slot</div>`}
      ${showYear && year ? `<div style="font-size:0.7rem;color:${metaColor};margin-top:4px;">${escapeHtml(String(year))}</div>` : ''}
    </div>
  `;
}
document.getElementById('savePngBtn').addEventListener('click', captureAsPng);
document.getElementById('savePngViewOnlyBtn').addEventListener('click', captureAsPng);

//Share and Load
async function checkForSharedBoard() {
    if (!location.hash || !location.hash.startsWith('#id=')) return false;
    const blobId = location.hash.slice('#id='.length).trim();
    if (!blobId) return false;

    showScreen('viewonly');
    document.getElementById('viewonlyContainer').innerHTML =
        '<div class="loading-overlay">Loading shared board...</div>';

    try {
        const response = await fetch(`${BOARD_API}/${blobId}`, { headers: { 'Accept': 'application/json' } });
        if (!response.ok) {
            if (response.status === 404) throw new Error('This shared board no longer exists.');
            throw new Error(`Server returned ${response.status}`);
        }
        const data = await response.json();
        let sharedBoard, sharedProgress;
        if (Array.isArray(data)) {
            sharedBoard = { layout: 'custom', title: '', years: data };
            sharedProgress = null;
        } else if (data && data.board) {
            sharedBoard = data.board;
            sharedProgress = data.progress || null;
        } else {
            throw new Error('Invalid board format');
        }
        boardData = sharedBoard;
        progress = sharedProgress || buildEmptyProgress(boardData);
        syncTitleToUI();
        syncLanguageToUI();
        renderViewOnlyScreen();
        return true;
    } catch (err) {
        console.error('Failed to load shared board:', err);
        document.getElementById('viewonlyContainer').innerHTML =
            `<div class="no-results">Could not load shared board.<br><small style="color:#666">${escapeHtml(err.message)}</small></div>`;
        return true;
    }
}
function buildEmptyProgress(data) {
    if (data.layout === '3x3') return new Array(data.slots.length).fill(0);
    if (data.layout === 'grid') return new Array(data.slots.length).fill(0);
    return (data.years || []).map(r => new Array(r.titles.length).fill(0));
}

function ensureProgressShape() {
    if (isStaticLayout()) {
        if (!Array.isArray(progress) || progress.length !== boardData.slots.length) {
            progress = new Array(boardData.slots.length).fill(0);
        }
    } else {
        if (!Array.isArray(progress) || progress.length !== (boardData.years || []).length) {
            progress = (boardData.years || []).map(r => new Array(r.titles.length).fill(0));
        }
    }
}

//Load Link
function renderViewOnlyScreen() {
    if (isStaticLayout()) renderStaticViewOnly();
    else renderCustomViewOnly();
}

function renderStaticViewOnly() {
    let cols, maxWidth;
    if (boardData.layout === '3x3') {
        cols = 3; maxWidth = 700;
    } else {
        cols = boardData.cols;
        maxWidth = Math.max(600, cols * 180);
    }

    let html = `<div class="static-grid-section" style="max-width:${maxWidth + 60}px;">
  <div class="grid-row" style="grid-template-columns:repeat(${cols}, 1fr);">`;

    boardData.slots.forEach((titleData, i) => {
        const data = getAnimeData(titleData);
        const displayTitle = resolveTitle(data, boardLanguageMode);
        const { image, year } = data;
        const stateClass = STATES[progress[i] || 0] || '';

        html += `<div class="anime-card card-base viewonly ${stateClass}" data-s="${i}">
      ${showImage && image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy" data-fullsize="${escapeHtml(image)}" onerror="this.style.display='none'" />` : ''}
      ${displayTitle ? `<div class="anime-title">${escapeHtml(displayTitle)}</div>` : '<div class="empty-placeholder">Empty slot</div>'}
      ${showYear && year ? `<div class="anime-meta">${escapeHtml(String(year))}</div>` : ''}
    </div>`;
    });

    html += '</div></div>';
    document.getElementById('viewonlyContainer').innerHTML = html;
    updateStatsForViewOnly();
}

function renderCustomViewOnly() {
    if (!boardData.years || boardData.years.length === 0) {
        document.getElementById('viewonlyContainer').innerHTML = '<div class="no-results">This board is empty.</div>';
        updateStatsForViewOnly();
        return;
    }

    const maxSlots = Math.max(...boardData.years.map(r => r.titles.length));

    let html = '';
    boardData.years.forEach((yearRow, yIdx) => {
        const rowProgress = progress[yIdx] || [];
        const allGreen = yearRow.titles.length > 0 &&
              yearRow.titles.every((_, i) => (rowProgress[i] || 0) === 1);
        const labelStyle = allGreen ? 'background-color:#4caf50;' : '';

        html += `<div class="viewonly-csv-grid" style="grid-template-columns:1fr repeat(${maxSlots}, 1fr);">`;
        html += `<div class="viewonly-csv-label" style="${labelStyle}">${yearRow.year}</div>`;

        yearRow.titles.forEach((titleData, tIdx) => {
            const data = getAnimeData(titleData);
            const displayTitle = resolveTitle(data, boardLanguageMode);
            const { image } = data;
            const stateClass = STATES[rowProgress[tIdx] || 0] || '';

            html += `<div class="viewonly-csv-cell ${stateClass}" data-y="${yIdx}" data-t="${tIdx}">`;
            if (showImage && image) {
                html += `<img src="${escapeHtml(image)}" alt="" loading="lazy" data-fullsize="${escapeHtml(image)}" onerror="this.style.display='none'" />`;
            }
            if (displayTitle) {
                html += `<span>${escapeHtml(displayTitle)}</span>`;
            } else if (!(showImage && image)) {
                html += `<span style="color:#555;font-style:italic;">Empty</span>`;
            }
            html += `</div>`;
        });

        for (let i = yearRow.titles.length; i < maxSlots; i++) {
            html += `<div class="viewonly-csv-cell" style="opacity:0.3;cursor:default;"></div>`;
        }

        html += `</div>`;
    });

    document.getElementById('viewonlyContainer').innerHTML = html;
    updateStatsForViewOnly();
}

document.getElementById('viewonlyContainer').addEventListener('click', (e) => {
    const csvCell = e.target.closest('.viewonly-csv-cell');
    if (csvCell && csvCell.dataset.y !== undefined) {
        const y = Number(csvCell.dataset.y);
        const t = Number(csvCell.dataset.t);
        progress[y][t] = (progress[y][t] + 1) % STATES.length;
        renderViewOnlyScreen();
        return;
    }
    const card = e.target.closest('.anime-card.viewonly');
    if (card && card.dataset.s !== undefined) {
        const i = Number(card.dataset.s);
        progress[i] = (progress[i] + 1) % STATES.length;
        renderViewOnlyScreen();
    }
});

function updateStatsForViewOnly() {
    let watched = 0, partial = 0, dropped = 0, planned = 0, total = 0;
    if (isStaticLayout()) {
        progress.forEach(state => {
            total++;
            if (state === 1) watched++; else if (state === 2) partial++;
            else if (state === 3) dropped++; else if (state === 4) planned++;
        });
    } else {
        progress.forEach(row => {
            (row || []).forEach(state => {
                total++;
                if (state === 1) watched++; else if (state === 2) partial++;
                else if (state === 3) dropped++; else if (state === 4) planned++;
            });
        });
    }
    document.getElementById('statWatchedVO').textContent = watched;
    document.getElementById('statPartialVO').textContent = partial;
    document.getElementById('statDroppedVO').textContent = dropped;
    document.getElementById('statPlannedVO').textContent = planned;
    document.getElementById('statTotalVO').textContent = total;
}

document.getElementById('makeOwnCopyBtn').addEventListener('click', () => {
    if (!confirm('Copy this board to your local builder? You can then edit the anime selections.')) return;
    const copy = JSON.parse(JSON.stringify(boardData));
    boardData = copy;
    progress = buildEmptyProgress(boardData);

    const layoutKey = boardData.layout === '3x3' ? '3x3'
    : boardData.layout === '4x4' ? '4x4'
    : 'custom';
    localStorage.setItem(ACTIVE_LAYOUT_KEY, layoutKey);

    history.replaceState(null, '', location.pathname + location.search);

    if (isStaticLayout()) {
        document.getElementById('createPanel').style.display = 'none';
        document.getElementById('builderTitle').textContent = `${boardData.layout.replace('x','×')} board — ${boardData.slots.length} slots`;
    } else {
        document.getElementById('createPanel').style.display = 'block';
        document.getElementById('builderTitle').textContent = 'Custom board — Best of Years';
    }
    syncTitleToUI();
    renderBuilder();
    saveBoardState();
    showScreen('builder');
    showToast('Board copied — now fill it in!');
});

document.getElementById('clearBuilderBtn').addEventListener('click', () => {
    if (!confirm('Clear the entire board?')) return;
    if (isStaticLayout()) {
        boardData.slots = new Array(boardData.slots.length).fill('');
        progress = buildEmptyProgress(boardData);
    } else {
        boardData.years = [];
        progress = buildEmptyProgress(boardData);
    }
    renderBuilder();
    saveBoardState();
    showToast('Board cleared');
});

document.getElementById('exportBuilderBtn').addEventListener('click', () => {
    downloadJSON({ board: boardData, progress }, 'anime_board.json');
});

document.getElementById('importBuilderBtn').addEventListener('click', () => {
    document.getElementById('importBuilderFile').click();
});
document.getElementById('importBuilderFile').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        try {
            const data = JSON.parse(ev.target.result);
            let importedBoard = null, importedProgress = null;
            if (data && data.board) {
                importedBoard = data.board;
                importedProgress = data.progress || null;
            } else if (Array.isArray(data)) {
                importedBoard = { layout: 'custom', title: '', years: data };
            } else {
                showToast('Invalid board file'); e.target.value = ''; return;
            }
            if (!importedBoard.title) importedBoard.title = '';
            if (importedBoard.layout === '3x3') {
                if (!Array.isArray(importedBoard.slots)) throw new Error('Invalid 3x3 board');
            } else if (importedBoard.layout === 'grid') {
                if (!Array.isArray(importedBoard.slots)) throw new Error('Invalid grid board');
                if (typeof importedBoard.rows !== 'number' || typeof importedBoard.cols !== 'number') {
                    const total = importedBoard.slots.length;
                    const sqrt = Math.round(Math.sqrt(total));
                    if (sqrt * sqrt === total) {
                        importedBoard.rows = sqrt;
                        importedBoard.cols = sqrt;
                    } else {
                        throw new Error('Grid board is missing rows/cols');
                    }
                }
            } else {
                if (!Array.isArray(importedBoard.years)) throw new Error('Invalid custom board');
            }
            boardData = importedBoard;
            progress = importedProgress || buildEmptyProgress(boardData);

            const layoutKey = boardData.layout === '3x3' ? '3x3'
            : boardData.layout === '4x4' ? '4x4'
            : 'custom';
            localStorage.setItem(ACTIVE_LAYOUT_KEY, layoutKey);

            if (isStaticLayout()) {
                document.getElementById('createPanel').style.display = 'none';
                document.getElementById('builderTitle').textContent = `${boardData.layout.replace('x','×')} board — ${boardData.slots.length} slots`;
            } else {
                document.getElementById('createPanel').style.display = 'block';
                document.getElementById('builderTitle').textContent = 'Custom board — Best of Years';
            }
            syncTitleToUI();
            renderBuilder();
            saveBoardState();
            showScreen('builder');
            showToast('Board imported');
        } catch (err) {
            console.error(err);
            showToast('Failed to parse file: ' + err.message);
        }
        e.target.value = '';
    };
    reader.readAsText(file);
});

function saveBoardState() {
    if (!boardData || !boardData.layout) return;

    const layout = boardData.layout === '3x3' ? '3x3'
    : boardData.layout === 'grid' ? 'grid'
    : 'custom';
    const key = LAYOUT_KEYS[layout];
    try {
        localStorage.setItem(key, JSON.stringify({
            board: boardData,
            progress: progress,
            savedAt: Date.now()
        }));
        localStorage.setItem(ACTIVE_LAYOUT_KEY, layout);
    } catch (e) {
        console.error('Failed to save board state:', e);
    }
}

function loadLayoutFromStorage(layout) {
    try {
        const raw = localStorage.getItem(LAYOUT_KEYS[layout]);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.board) return null;
        return parsed;
    } catch (e) {
        console.error('Failed to load layout from storage:', e);
        return null;
    }
}
//Messy cleanup because I changed this like five times. To be removed later
function loadFromLocalStorage() {
    let activeLayout = localStorage.getItem(ACTIVE_LAYOUT_KEY);
    try {
        const legacyBoard = localStorage.getItem('animeBoard');
        const legacyProgress = localStorage.getItem('animeProgress');
        if (legacyBoard && !activeLayout) {
            const parsedBoard = JSON.parse(legacyBoard);
            if (parsedBoard && parsedBoard.layout) {
                const layout = parsedBoard.layout === '3x3' ? '3x3'
                : parsedBoard.layout === '4x4' ? '4x4'
                : 'custom';
                const parsedProgress = legacyProgress ? JSON.parse(legacyProgress) : buildEmptyProgress(parsedBoard);
                localStorage.setItem(LAYOUT_KEYS[layout], JSON.stringify({
                    board: parsedBoard,
                    progress: parsedProgress,
                    savedAt: Date.now()
                }));
                localStorage.setItem(ACTIVE_LAYOUT_KEY, layout);
                activeLayout = layout;
                localStorage.removeItem('animeBoard');
                localStorage.removeItem('animeProgress');
            }
        }
    } catch (e) {
        console.warn('Legacy migration failed:', e);
    }

    if (!activeLayout) {
        return null;
    }

    const stored = loadLayoutFromStorage(activeLayout);
    if (!stored) return null;

    boardData = stored.board;
    progress = stored.progress || buildEmptyProgress(boardData);
    ensureProgressShape();

    if (isStaticLayout()) {
        document.getElementById('createPanel').style.display = 'none';
        document.getElementById('builderTitle').textContent =
            `${boardData.layout.replace('x','×')} board — ${boardData.slots.length} slots`;
    } else {
        document.getElementById('createPanel').style.display = 'block';
        document.getElementById('builderTitle').textContent = 'Custom board — Best of Years';
    }
    syncTitleToUI();
    renderBuilder();
    return boardData;
}

function downloadJSON(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

function showToast(msg) {
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2500);
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

(function setupCtrlHoverEnlarge() {
    const popup = document.getElementById('imagePopup');
    const popupImg = document.getElementById('imagePopupImg');
    let ctrlHeld = false;

    function setCtrlHeld(held) {
        if (ctrlHeld === held) return;
        ctrlHeld = held;
        document.body.classList.toggle('ctrl-held', held);
        if (!held) popup.style.display = 'none';
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Control' || e.key === 'Meta') setCtrlHeld(true);
    });
    document.addEventListener('keyup', (e) => {
        if (e.key === 'Control' || e.key === 'Meta') setCtrlHeld(false);
    });
    window.addEventListener('blur', () => setCtrlHeld(false));

    function findImg(target) {
        return target.querySelector('img');
    }

    document.addEventListener('mousemove', (e) => {
        if (popup.style.display === 'block') {
            const padding = 16;
            let x = e.clientX + padding;
            let y = e.clientY + padding;
            const rect = popup.getBoundingClientRect();
            if (x + rect.width > window.innerWidth) x = e.clientX - rect.width - padding;
            if (y + rect.height > window.innerHeight) y = e.clientY - rect.height - padding;
            popup.style.left = x + 'px';
            popup.style.top = y + 'px';
        }
    });

    document.addEventListener('mouseover', (e) => {
        if (!ctrlHeld) return;
        const cell = e.target.closest('.builder-cell, .anime-card, .csv-cell, .viewonly-csv-cell');
        if (!cell) return;
        const img = findImg(cell);
        if (!img) return;
        const src = img.dataset.fullsize || img.src;
        if (!src) return;
        popupImg.src = src;
        popup.style.display = 'block';
    });

    document.addEventListener('mouseout', (e) => {
        const cell = e.target.closest('.builder-cell, .anime-card, .csv-cell, .viewonly-csv-cell');
        if (!cell) return;
        const related = e.relatedTarget;
        if (related && cell.contains(related)) return;
        popup.style.display = 'none';
    });

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Control' && e.key !== 'Meta') return;
        const hovered = document.querySelector('.builder-cell:hover, .anime-card:hover, .csv-cell:hover, .viewonly-csv-cell:hover');
        if (!hovered) return;
        const img = findImg(hovered);
        if (!img) return;
        const src = img.dataset.fullsize || img.src;
        if (!src) return;
        popupImg.src = src;
        popup.style.display = 'block';
    });
})();

//Original checklist code
const CHECKLIST_CONFIG = {
    anime: {
        yearMin: 1963,
        yearMax: 2026,
        defaultStart: 2000,
        filePrefix: 'anime',
        title: 'Anime Checklist 1963-2026'
    },
    manga: {
        yearMin: 1946,
        yearMax: 2026,
        defaultStart: 2000,
        filePrefix: 'manga',
        title: 'Manga Checklist 1946-2026'
    }
};
let csvCatalogType = 'anime';
let csvLanguageMode = 'romanji';
let csvDataSource = 'popularity';
let csvSelectedTypes = new Set();
let typeFilterInitialized = false;
let csvTypesInitialized = false;
let csvAvailableTypes = new Set();
let csvShowImages = true;
let csvRawData = [];

async function startCsvChecklist(type = 'anime') {
    
    
    csvCatalogType = type;
    csvTypesInitialized = false;
    csvSelectedTypes = new Set();
    csvStateFilter = 'all';
    
    populateTypeFilterCheckboxes();
    const config = CHECKLIST_CONFIG[csvCatalogType];
    document.getElementById('filterDropdown').value = 'all';
    if(csvCatalogType==='anime'){
        document.getElementById('typeFilterLabel').classList.add('hidden');
    }else{
        document.getElementById('typeFilterLabel').classList.remove('hidden');
    }

    csvStartYear = config.defaultStart;
    csvEndYear = config.yearMax;

    document.getElementById('csvTitle').textContent = config.title;
    showScreen('csv');

    syncDataSourceButtons();

    const label = type === 'manga' ? 'Read' : 'Watched';

    document.querySelectorAll('.watched-label').forEach(element => {
        element.textContent = element.tagName === 'OPTION'
            ? `Show ${label}`
            : label;
    });

    const startSelect = document.getElementById('startYearSelect');

    if (!startSelect.options.length || startSelect.dataset.type !== type) {
        populateCsvYearDropdowns();
    }

    syncLanguageToUI();

    initTypeFilterDropdown();
    await refreshCsvGrid();
}

document.getElementById('csvBackToMenuBtn').addEventListener('click', () => {
    showScreen('menu');
});

function handleImageToggle() {
    csvShowImages = document.getElementById('imageToggle').value === 'on';
    refreshCsvGrid();
}

function handleLanguageChange() {
    csvLanguageMode = document.getElementById('languageSelect').value;
    boardLanguageMode = csvLanguageMode;
    refreshCsvGrid();
}

function initTypeFilterDropdown() {
    if (typeFilterInitialized) {
        return;
    }

    const toggle = document.getElementById('typeFilterToggle');
    const dropdown = document.getElementById('typeFilterDropdown');
    const selectAll = document.getElementById('typeFilterSelectAll');
    const clearAll = document.getElementById('typeFilterClearAll');

    if (!toggle || !dropdown) {
        return;
    }

    typeFilterInitialized = true;

    toggle.addEventListener('click', (event) => {
        event.stopPropagation();

        if (csvCatalogType !== 'manga') {
            return;
        }

        dropdown.classList.toggle('hidden');
    });

    dropdown.addEventListener('click', (event) => {
        event.stopPropagation();
    });

    document.addEventListener('click', (event) => {
        if (!dropdown.contains(event.target) && event.target !== toggle) {
            dropdown.classList.add('hidden');
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            dropdown.classList.add('hidden');
        }
    });

    selectAll?.addEventListener('click', () => {
        csvSelectedTypes = new Set(csvAvailableTypes);
        csvTypesInitialized = true;

        populateTypeFilterCheckboxes();
        updateTypeFilterLabel(
            document.getElementById('typeFilterLabel'),
            [...csvAvailableTypes]
        );
        renderCsvGrid();
    });

    clearAll?.addEventListener('click', () => {
        csvSelectedTypes = new Set();
        csvTypesInitialized = true;

        populateTypeFilterCheckboxes();
        updateTypeFilterLabel(
            document.getElementById('typeFilterLabel'),
            [...csvAvailableTypes]
        );
        renderCsvGrid();
    });
}
function populateCsvYearDropdowns() {
    const config = CHECKLIST_CONFIG[csvCatalogType];
    const startSelect = document.getElementById('startYearSelect');
    const endSelect = document.getElementById('endYearSelect');

    startSelect.replaceChildren();
    endSelect.replaceChildren();
    startSelect.dataset.type = csvCatalogType;

    for (let y = config.yearMin; y <= config.yearMax; y++) {
        startSelect.appendChild(new Option(y, y));
        endSelect.appendChild(new Option(y, y));
    }
    startSelect.value = config.defaultStart;
    endSelect.value = config.yearMax;
}

function parseCsvLine(line) {
    const parts = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') inQuotes = !inQuotes;
        else if (char === ',' && !inQuotes) { parts.push(current); current = ''; }
        else current += char;
    }
    parts.push(current);
    return parts.map(s => s.trim());
}

function getCsvTitle(show) {
    switch (csvLanguageMode) {
        case 'english':
            return show.en?.trim() || show.ro;
        case 'japanese':
            return show.jp?.trim() || show.ro;
        default:
            return show.ro;
    }
}

function setCsvCellState(cell, state) {
    const current = Number(cell.dataset.state) || 0;
    if (STATES[current]) cell.classList.remove(STATES[current]);
    if (STATES[state]) cell.classList.add(STATES[state]);
    cell.dataset.state = state;
}

async function refreshCsvGrid() {
    await buildCsvGrid();
    if (csvCatalogType === 'manga') {
        populateTypeFilterCheckboxes();
    }
}

function setDataSource(source) {
    csvDataSource = source;
    document.getElementById('togglePopularity').style.backgroundColor = source === 'popularity' ? '#4caf50' : '#2c2c2c';
    document.getElementById('toggleScore').style.backgroundColor = source === 'score' ? '#4caf50' : '#2c2c2c';
    refreshCsvGrid();
}

function handleYearRangeChange() {
    const start = parseInt(document.getElementById('startYearSelect').value);
    const end = parseInt(document.getElementById('endYearSelect').value);
    if (start > end) { alert('Start year must be <= end year.'); return; }
    refreshCsvGrid();
}

function formatTypeLabel(type) {
    if (!type) return type;

    return type
        .split('_')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
}

async function fetchCsv(year) {
    const config = CHECKLIST_CONFIG[csvCatalogType];
    const path = csvDataSource === 'popularity'
        ? `output/${config.filePrefix}_popularity_${year}.csv`
        : `output/${config.filePrefix}_score_${year}.csv`;
    try {
        const response = await fetch(path);
        if (!response.ok) return [];
        const text = await response.text();
        const lines = text.trim().split('\n');
        const headers = parseCsvLine(lines[0]);
        const jpIndex = headers.indexOf("title_japanese");
        const enIndex = headers.indexOf("title_english");
        const roIndex = headers.indexOf("title");
        const imgIndex = headers.indexOf("image_url");
        const typeIndex = headers.indexOf("type");
        return lines.slice(1).map(line => {
            const parsed = parseCsvLine(line);
            return {
                en: parsed[enIndex],
                jp: parsed[jpIndex],
                ro: parsed[roIndex],
                img: parsed[imgIndex],
                type: typeIndex >= 0 ? (parsed[typeIndex] || 'Unknown') : 'Unknown'
            };
        });
    } catch (e) {
        console.error(`Failed to fetch CSV for ${year}:`, e);
        return [];
    }
}

async function buildCsvGrid() {
    const startYear = parseInt(document.getElementById('startYearSelect').value);
    const endYear = parseInt(document.getElementById('endYearSelect').value);

    const years = Array.from(
        { length: endYear - startYear + 1 },
        (_, i) => startYear + i
    );

    const results = await Promise.all(
        years.map(year => fetchCsv(year))
    );

    csvRawData = years.map((year, i) => ({
        year,
        entries: results[i] || []
    }));

    csvAvailableTypes = new Set();

    if (csvCatalogType === 'manga') {
    csvRawData.forEach(row => {
        row.entries.forEach(entry => {
            if (entry?.type) {
                csvAvailableTypes.add(entry.type);
            }
        });
    });

    if (!csvTypesInitialized) {
        csvSelectedTypes = new Set(csvAvailableTypes);
        csvTypesInitialized = true;
    } else {
        csvSelectedTypes = new Set(
            [...csvSelectedTypes].filter(type => csvAvailableTypes.has(type))
        );
    }

    populateTypeFilterCheckboxes();
} else {
    csvSelectedTypes = new Set();
}

    renderCsvGrid();
}

function renderCsvGrid() {
    const allTypesSelected = csvSelectedTypes.size === csvAvailableTypes.size;
    const typeFilterActive = !allTypesSelected && csvSelectedTypes.size > 0;
    const container = document.getElementById('csvContainer');
    container.replaceChildren();

    const stateFilter = csvStateFilter || 'all';

    csvRawData.forEach(({ year, entries }) => {
        let filtered = entries;
        if (typeFilterActive) {
            filtered = filtered.filter(e => csvSelectedTypes.has(e.type));
        }

        if (stateFilter !== 'all') {
            filtered = filtered.filter(e => {
                const savedState = getSavedStateFor(year, e);
                return STATES[savedState] === stateFilter;
            });
        }

        filtered = filtered.slice(0, 12);


        const row = document.createElement('div');
        row.className = 'csv-grid';
        row.dataset.year = year;

        const label = document.createElement('div');
        label.className = 'csv-year-label';
        label.textContent = year;
        row.appendChild(label);

        for (let i = 0; i < 12; i++) {
            const cell = document.createElement('div');
            cell.className = 'csv-cell';
            const show = filtered[i];
            const displayTitle = show ? getCsvTitle(show) : '';
            const showType = show?.type ? formatTypeLabel(show.type) : 'Unknown';
            
            if (!show) {
                cell.textContent = `#${i + 1}`;
                cell.dataset.state = '0';
                cell.dataset.type = '';
            } else {
                cell.dataset.type = showType;
                cell.dataset.state = String(getSavedStateFor(year, show));

                const s = STATES[Number(cell.dataset.state)];
                if (s) cell.classList.add(s);

                if (csvShowImages && show.img) {
                    cell.innerHTML = `
                        <div style="display:flex;flex-direction:column;align-items:center;">
                          <img src="${escapeHtml(show.img)}" alt="cover" data-fullsize="${escapeHtml(show.img)}" style="width:48px;height:68px;object-fit:cover;border-radius:4px;margin-bottom:4px;" />
                          <span>${escapeHtml(displayTitle || '')}</span>
                          ${csvCatalogType === 'manga' ? `<span style="font-size:0.65rem;color:#888;margin-top:2px;">${escapeHtml(showType)}</span>` : ''}
                        </div>`;
                } else {
                    cell.textContent = displayTitle || '';
                }
            }

            cell.addEventListener('click', () => {
                const next = (Number(cell.dataset.state) + 1) % STATES.length;
                setCsvCellState(cell, next);
                if (show) saveStateFor(year, show, next);
                updateCsvCounter();
            });

            row.appendChild(cell);
        }

        container.appendChild(row);
    });

    updateCsvCounter();
}

function makeEntryKey(entry) {
    return entry.ro?.trim() || entry.en?.trim() || entry.jp?.trim() || '';
}

function getStateStore() {
    const key = `animeGridState_${csvCatalogType}_${csvDataSource}`;
    return JSON.parse(localStorage.getItem(key) || '{}');
}

function setStateStore(store) {
    const key = `animeGridState_${csvCatalogType}_${csvDataSource}`;
    localStorage.setItem(key, JSON.stringify(store));
}

function getSavedStateFor(year, entry) {
    const store = getStateStore();
    return Number(store?.[year]?.[makeEntryKey(entry)] ?? 0);
}

function saveStateFor(year, entry, state) {
    const store = getStateStore();
    if (!store[year]) store[year] = {};
    store[year][makeEntryKey(entry)] = state;
    setStateStore(store);
}

function populateTypeFilterCheckboxes() {
    
    const wrap = document.getElementById('typeFilterWrap');

    if (csvCatalogType !== 'manga') {
        wrap?.classList.add('hidden');
        return;
    }
    
    const container = document.getElementById('typeFilterCheckboxes');

    if (!container) {
        return;
    }

    container.innerHTML = '';

    const types = [...csvAvailableTypes].sort();

    if (types.length === 0) {
        wrap?.classList.add('hidden');
        return;
    }

    wrap?.classList.remove('hidden');

    if (!csvSelectedTypes || csvSelectedTypes.size === 0) {
        csvSelectedTypes = new Set(types);
    }

    types.forEach(type => {
        const label = document.createElement('label');
        label.className = 'type-filter-option';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = type;
        checkbox.checked = csvSelectedTypes.has(type);

        checkbox.addEventListener('change', () => {
            if (checkbox.checked) {
                csvSelectedTypes.add(type);
            } else {
                csvSelectedTypes.delete(type);
            }

            updateTypeFilterLabel(
                document.getElementById('typeFilterLabel'),
                types
            );

            renderCsvGrid();
        });

        label.appendChild(checkbox);
        label.appendChild(document.createTextNode(` ${formatTypeLabel(type)}`));

        container.appendChild(label);
    });

    updateTypeFilterLabel(
        document.getElementById('typeFilterLabel'),
        types
    );
}

function updateTypeFilterLabel(labelEl, allTypes) {
    if (!labelEl) return;
    const total = allTypes.length;
    const selected = csvSelectedTypes.size;

    if (selected === total) labelEl.textContent = 'All types';
    else if (selected === 0) labelEl.textContent = 'No types';
    else if (selected === 1) labelEl.textContent = [...csvSelectedTypes][0];
    else labelEl.textContent = `${selected} types`;
}

function filterState(filter) {
    csvStateFilter = filter;
    renderCsvGrid();
}

function clearCsvBoard() {
    if (!confirm('Clear all CSV checklist progress for the current data source?')) return;
    document.querySelectorAll(".csv-cell").forEach(cell => {
        setCsvCellState(cell, 0);
    });
    localStorage.removeItem(`animeGridState_${csvCatalogType}_${csvDataSource}`);
    document.querySelectorAll(".csv-year-label").forEach(label => {
        label.style.backgroundColor = "#333";
    });
    updateCsvCounter();
}
function syncDataSourceButtons() {
    document.getElementById('togglePopularity').style.backgroundColor =
        csvDataSource === 'popularity' ? '#4caf50' : '#2c2c2c';

    document.getElementById('toggleScore').style.backgroundColor =
        csvDataSource === 'score' ? '#4caf50' : '#2c2c2c';
}
function updateCsvCounter() {
    const cells = document.querySelectorAll(".csv-cell");
    let watched = 0, partial = 0, dropped = 0, planned = 0, total = 0;
    cells.forEach(cell => {
        if (!cell.dataset.type) return;
        const state = cell.dataset.state;
        total++;
        if (state === "1") watched++;
        else if (state === "2") partial++;
        else if (state === "3") dropped++;
        else if (state === "4") planned++;
    });
    document.getElementById("countWatched").textContent = watched;
    document.getElementById("countPartial").textContent = partial;
    document.getElementById("countDropped").textContent = dropped;
    document.getElementById("countPlanned").textContent = planned;
    document.getElementById("countTotal").textContent = total;

    document.querySelectorAll(".csv-grid").forEach(row => {
        const cells = row.querySelectorAll(".csv-cell");
        const populated = Array.from(cells).filter(c => c.dataset.type);
        const label = row.querySelector(".csv-year-label");
        const allGreen = populated.length > 0 && populated.every(c => c.dataset.state === "1");
        label.style.backgroundColor = allGreen ? "#4caf50" : "#333";
    });
}

async function captureCsvGrid() {
    if (typeof html2canvas === 'undefined') { showToast('html2canvas not loaded'); return; }
    document.activeElement?.blur();

    const captureArea = document.getElementById('captureArea');
    captureArea.style.width = CAPTURE_MIN_WIDTH + 'px';

    const counter = document.querySelector('.counter-sticky-checklist').outerHTML;
    const grid = document.getElementById('csvContainer').innerHTML;

    const titleElement = document.getElementById('csvTitle');
    const startYear = document.getElementById('startYearSelect')?.value;
    const endYear = document.getElementById('endYearSelect')?.value;

    let title = titleElement?.textContent.trim() || '';

    if (startYear && endYear) {
        title = title.replace(/\b\d{4}\s*-\s*\d{4}\b/, `${startYear}-${endYear}`);
    }

    captureArea.innerHTML = `
        <div style="padding:20px; background:#121212;">
            <h1 style="
                text-align:center;
                font-size:1.6rem;
                font-weight:600;
                margin:0 0 16px 0;
                color:#fff;
            ">${escapeHtml(title)}</h1>

            ${counter}

            <div style="margin-top:16px;">
                ${grid}
            </div>

            <div class="csv-description" style="
                margin-top:20px;
                text-align:center;
            ">
                This list is generated using data from
                <a href="https://myanimelist.net/" target="_blank">MyAnimeList</a>
                on
                <a href="https://timcampy118.github.io" target="_blank">Timcampy118.github.io</a>
            </div>
        </div>
    `;
    showToast('Generating PNG...');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await waitForImages(captureArea);
    await new Promise(r => setTimeout(r, 120));

    try {
        const canvas = await captureElement(captureArea);
        downloadCanvas(canvas, 'anime_checklist.png');
        showToast('PNG saved!');
    } catch (err) {
        console.error('PNG capture failed:', err);
        showToast('Failed to save PNG: ' + err.message);
    } finally {
        captureArea.innerHTML = '';
        captureArea.style.width = '';
    }
}
(async () => {
    const loaded = await checkForSharedBoard();
    if (!loaded) {
        loadFromLocalStorage();
        syncLanguageToUI();
        showScreen('menu');
    }
})();
