// ==UserScript==
// @name         Copy Enabler + Gemini Test Highlighter
// @namespace    http://tampermonkey.net
// @version      4.0
// @description  Копирование, окно настроек (Alt+Q), выбор модели/рассуждений/скорости, скрытый авто-режим с миганием на 1 сек (Alt+S)
// @match        *://*/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      generativelanguage.googleapis.com
// ==/UserScript==

(() => {
    'use strict';

    // ===== Настройки Google AI Studio =====

    // Вставьте API-ключ из Google AI Studio (https://aistudio.google.com/apikey)
    const API_KEY = 'ВСТАВЬТЕ_КЛЮЧ_ИЗ_AISTUDIO';

    // Модели: от самой умной до самой простой/быстрой
    const MODELS = [
        { id: 'gemini-helium',         label: 'Gemini Helium',         tag: '★★★★★', levels: ['minimal', 'low', 'medium', 'high', 'xhigh'] },
        { id: 'gemini-4-hydrogen',     label: 'Gemini 4 Hydrogen',     tag: '★★★★☆', levels: ['low', 'medium', 'high', 'xhigh'] },
        { id: 'gemini-3.8-flash',      label: 'Gemini 3.8 Flash',      tag: '★★★☆☆', levels: ['minimal', 'low', 'medium', 'high'] },
        { id: 'gemini-3.6-flash',      label: 'Gemini 3.6 Flash',      tag: '★★☆☆☆', levels: ['minimal', 'low', 'medium', 'high'] },
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', tag: '★☆☆☆☆', levels: ['minimal', 'low', 'medium', 'high'] }
    ];

    // Уровни рассуждений (thinkingLevel)
    const THINKING_LEVELS = [
        { id: 'minimal', label: 'Minimal (мгновенно)' },
        { id: 'low',     label: 'Low (быстро)' },
        { id: 'medium',  label: 'Medium (баланс)' },
        { id: 'high',    label: 'High (глубоко)' },
        { id: 'xhigh',   label: 'XHigh (максимум)' }
    ];

    // Режимы скорости API
    const SPEED_MODES = [
        { id: 'turbo',    label: '⚡ Турбо (SSE)' },
        { id: 'standard', label: '🛡 Стандарт (GM)' }
    ];

    const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
    const DEFAULT_THINKING = 'minimal';
    const DEFAULT_SPEED = 'turbo';

    const MODEL_KEY = 'tm_gemini_model';
    const THINKING_KEY = 'tm_gemini_thinking';
    const SPEED_KEY = 'tm_gemini_speed';
    const STEALTH_SESSION_KEY = 'tm_gemini_stealth_mode';

    function loadSetting(key, fallback, allowed) {
        try {
            const saved = typeof GM_getValue === 'function'
                ? GM_getValue(key, fallback)
                : localStorage.getItem(key);
            if (allowed.some(item => item.id === saved)) return saved;
        } catch (_) {}
        return fallback;
    }

    function saveSetting(key, value) {
        try {
            if (typeof GM_setValue === 'function') {
                GM_setValue(key, value);
            } else {
                localStorage.setItem(key, value);
            }
        } catch (_) {}
    }

    function loadStealthState() {
        try {
            return sessionStorage.getItem(STEALTH_SESSION_KEY) === '1';
        } catch (_) {
            return false;
        }
    }

    function saveStealthState(enabled) {
        try {
            if (enabled) sessionStorage.setItem(STEALTH_SESSION_KEY, '1');
            else sessionStorage.removeItem(STEALTH_SESSION_KEY);
        } catch (_) {}
    }

    let selectedModel = loadSetting(MODEL_KEY, DEFAULT_MODEL, MODELS);
    let selectedThinking = loadSetting(THINKING_KEY, DEFAULT_THINKING, THINKING_LEVELS);
    let selectedSpeed = loadSetting(SPEED_KEY, DEFAULT_SPEED, SPEED_MODES);
    let stealthMode = loadStealthState();

    // Прогрев TCP/TLS соединения к Google AI Studio
    let preconnected = false;
    function warmConnection() {
        if (preconnected || !document.head) return;
        preconnected = true;
        const link = document.createElement('link');
        link.rel = 'preconnect';
        link.href = 'https://generativelanguage.googleapis.com';
        link.crossOrigin = 'anonymous';
        document.head.appendChild(link);
    }

    // ===== Часть 1: выделение, копирование и стили подсветки =====

    const STYLE_ID = 'universal-copy-enabler';
    const HIGHLIGHT_STYLE_ID = 'universal-copy-enabler-hl';
    const HIGHLIGHT_NAME = 'tm-answer-highlight';
    const STEALTH_HIGHLIGHT_NAME = 'tm-stealth-highlight';
    const COPY_CSS_DOC = `
        html, body, body *, body *::before, body *::after {
            -webkit-user-select: text !important;
            -moz-user-select: text !important;
            user-select: text !important;
            -webkit-touch-callout: default !important;
        }
    `;
    const COPY_CSS_SHADOW = `
        :host, *, *::before, *::after {
            -webkit-user-select: text !important;
            -moz-user-select: text !important;
            user-select: text !important;
            -webkit-touch-callout: default !important;
        }
    `;
    const HIGHLIGHT_CSS = `
        ::highlight(${HIGHLIGHT_NAME}) {
            background-color: rgba(34, 197, 94, 0.36);
            text-decoration: underline solid 2px #16a34a;
        }
        [data-tm-answer="1"] {
            background-color: rgba(34, 197, 94, 0.30) !important;
            outline: 2px solid #16a34a !important;
            border-radius: 4px !important;
        }
        ::highlight(${STEALTH_HIGHLIGHT_NAME}) {
            background-color: rgba(34, 197, 94, 0.22);
            text-decoration: underline dotted 1.5px rgba(22, 163, 74, 0.72);
        }
        [data-tm-stealth="1"] {
            background-color: rgba(34, 197, 94, 0.22) !important;
            border-radius: 3px !important;
        }
    `;
    const observed = new WeakSet();

    function injectStyleTag(root, id, cssText) {
        const target = root === document ? (document.head || document.documentElement) : root;
        if (!target) return;
        const existing = root.getElementById?.(id);
        if (existing) {
            if (root === document && document.head && existing.parentNode !== document.head) {
                document.head.appendChild(existing);
            }
            return;
        }
        const style = document.createElement('style');
        style.id = id;
        style.textContent = cssText;
        target.appendChild(style);
    }

    function injectCSS(root) {
        if (!root) return;
        injectStyleTag(root, STYLE_ID, root === document ? COPY_CSS_DOC : COPY_CSS_SHADOW);
        injectStyleTag(root, HIGHLIGHT_STYLE_ID, HIGHLIGHT_CSS);
    }

    function restoreElement(el) {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
        try {
            if (el.dataset?.tmHelperBox === '1') return;
            el.style?.setProperty('user-select', 'text', 'important');
            el.style?.setProperty('-webkit-user-select', 'text', 'important');
            for (const prop of ['oncopy', 'oncut', 'oncontextmenu', 'onselectstart']) {
                if (el[prop]) el[prop] = null;
            }
            if (el.shadowRoot) restoreTree(el.shadowRoot);
        } catch (_) {}
    }

    function restoreTree(root) {
        injectCSS(root);
        observe(root);
        root.querySelectorAll('*').forEach(restoreElement);
    }

    function observe(root) {
        if (!root || observed.has(root)) return;
        observed.add(root);
        new MutationObserver(records => {
            for (const record of records) {
                for (const node of record.addedNodes) {
                    if (node.nodeType !== Node.ELEMENT_NODE) continue;
                    restoreElement(node);
                    node.querySelectorAll('*').forEach(restoreElement);
                }
            }
        }).observe(root, { childList: true, subtree: true });
    }

    function restorePage() {
        injectCSS(document);
        observe(document.documentElement);
        for (const prop of ['oncopy', 'oncut', 'oncontextmenu', 'onselectstart']) {
            try {
                if (document[prop]) document[prop] = null;
            } catch (_) {}
        }
        if (document.documentElement) restoreElement(document.documentElement);
        document.querySelectorAll('*').forEach(restoreElement);
        if (stealthMode) warmConnection();
    }

    for (const name of ['copy', 'cut', 'paste', 'contextmenu', 'selectstart']) {
        window.addEventListener(name, e => e.stopImmediatePropagation(), true);
    }

    // ===== Часть 2: поиск и подсветка ответа (обычная + скрытое мигание 1 сек) =====

    const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
    const BLOCK_TAGS = new Set([
        'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BUTTON', 'DD', 'DETAILS', 'DIALOG',
        'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM',
        'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP', 'HR', 'LABEL',
        'LI', 'MAIN', 'NAV', 'OL', 'OPTION', 'P', 'PRE', 'SECTION', 'SUMMARY',
        'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL'
    ]);

    const fallbackHighlighted = new Set();
    const fallbackStealth = new Set();
    let blinkTimers = [];
    let hasHighlight = false;

    function clearBlinkTimers() {
        for (const id of blinkTimers) clearTimeout(id);
        blinkTimers = [];
    }

    function clearStealthVisual() {
        try {
            if (typeof CSS !== 'undefined' && CSS.highlights) {
                CSS.highlights.delete(STEALTH_HIGHLIGHT_NAME);
            }
        } catch (_) {}
        for (const el of fallbackStealth) {
            if (el?.isConnected) el.removeAttribute('data-tm-stealth');
        }
        fallbackStealth.clear();
    }

    function clearHighlights() {
        clearBlinkTimers();
        clearStealthVisual();
        hasHighlight = false;
        try {
            if (typeof CSS !== 'undefined' && CSS.highlights) {
                CSS.highlights.delete(HIGHLIGHT_NAME);
            }
        } catch (_) {}

        for (const el of fallbackHighlighted) {
            if (el?.isConnected) el.removeAttribute('data-tm-answer');
        }
        fallbackHighlighted.clear();
    }

    function normalizeChar(ch) {
        if (ch === 'ё' || ch === 'Ё') return 'е';
        if (ch === '«' || ch === '»' || ch === '“' || ch === '”') return '"';
        if (ch === '’' || ch === '‘') return "'";
        if (ch === '—' || ch === '–' || ch === '−') return '-';
        return ch.toLowerCase();
    }

    function normalizeString(str) {
        let out = '';
        let prevSpace = true;
        for (let i = 0; i < str.length; i++) {
            const ch = str[i];
            if (/\s|\u00A0/.test(ch)) {
                if (!prevSpace) {
                    out += ' ';
                    prevSpace = true;
                }
            } else {
                out += normalizeChar(ch);
                prevSpace = false;
            }
        }
        return out.trim();
    }

    function getBlockKey(node, stopRoot) {
        let el = node.parentElement;
        while (el && el !== stopRoot) {
            if (BLOCK_TAGS.has(el.tagName)) return el;
            el = el.parentElement;
        }
        return stopRoot;
    }

    function buildTextIndex(ranges) {
        const normChars = [];
        const charMap = [];
        let prevSpace = true;
        let lastBlockKey = null;

        const pushNewline = () => {
            if (normChars.length === 0) return;
            if (normChars[normChars.length - 1] === ' ') {
                normChars[normChars.length - 1] = '\n';
                charMap[charMap.length - 1] = null;
            } else if (normChars[normChars.length - 1] !== '\n') {
                normChars.push('\n');
                charMap.push(null);
            }
            prevSpace = true;
        };

        const appendTextNode = (node, start, end, stopRoot) => {
            const val = node.nodeValue || '';
            const sliceStart = Math.max(0, start);
            const sliceEnd = Math.min(val.length, end);
            if (sliceStart >= sliceEnd) return;

            const blockKey = getBlockKey(node, stopRoot);
            if (lastBlockKey !== null && blockKey !== lastBlockKey) {
                pushNewline();
            }
            lastBlockKey = blockKey;

            const parent = node.parentElement;
            let preserveNewline = false;
            if (parent && typeof getComputedStyle === 'function') {
                try {
                    preserveNewline = /\bpre/.test(getComputedStyle(parent)?.whiteSpace || '');
                } catch (_) {}
            }

            for (let i = sliceStart; i < sliceEnd; i++) {
                const ch = val[i];
                if (preserveNewline && ch === '\n') {
                    pushNewline();
                    continue;
                }
                if (/\s|\u00A0/.test(ch)) {
                    if (!prevSpace) {
                        normChars.push(' ');
                        charMap.push(null);
                        prevSpace = true;
                    }
                } else {
                    const norm = normalizeChar(ch);
                    for (let k = 0; k < norm.length; k++) {
                        normChars.push(norm[k]);
                        charMap.push({ node, offset: i });
                    }
                    prevSpace = false;
                }
            }
        };

        for (const range of ranges) {
            if (!range || range.collapsed || !range.startContainer?.isConnected || !range.endContainer?.isConnected) continue;
            const root = range.commonAncestorContainer;

            if (root.nodeType === Node.TEXT_NODE) {
                appendTextNode(root, range.startOffset, range.endOffset, root.parentElement || document.body);
                pushNewline();
                continue;
            }

            const walker = document.createTreeWalker(
                root,
                NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
                {
                    acceptNode(node) {
                        if (node.nodeType === Node.ELEMENT_NODE) {
                            if (SKIP_TAGS.has(node.tagName) || node.dataset?.tmHelperBox === '1' || node.hidden) {
                                return NodeFilter.FILTER_REJECT;
                            }
                            return node.tagName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
                        }
                        return NodeFilter.FILTER_ACCEPT;
                    }
                }
            );

            let cur;
            while ((cur = walker.nextNode())) {
                if (cur.nodeType === Node.ELEMENT_NODE) {
                    if (cur.tagName === 'BR') pushNewline();
                    continue;
                }
                let intersects = false;
                try {
                    intersects = range.intersectsNode(cur);
                } catch (_) {
                    intersects = false;
                }
                if (!intersects) continue;

                const start = cur === range.startContainer ? range.startOffset : 0;
                const end = cur === range.endContainer ? range.endOffset : cur.nodeValue.length;
                appendTextNode(cur, start, end, root);
            }
            pushNewline();
        }

        while (normChars.length && (normChars[normChars.length - 1] === ' ' || normChars[normChars.length - 1] === '\n')) {
            normChars.pop();
            charMap.pop();
        }

        return { text: normChars.join(''), charMap };
    }

    function isWordChar(ch) {
        return Boolean(ch) && /[\p{L}\p{N}_]/u.test(ch);
    }

    function findBestOccurrence(normText, target, usedSpans) {
        if (!target) return null;
        let best = null;
        let from = 0;

        while (true) {
            const pos = normText.indexOf(target, from);
            if (pos === -1) break;
            from = pos + 1;

            const end = pos + target.length;
            if (usedSpans.some(s => pos < s.end && end > s.start)) continue;

            const before = pos > 0 ? normText[pos - 1] : '\n';
            const after = end < normText.length ? normText[end] : '\n';
            const lineStart = before === '\n';
            const lineEnd = after === '\n';

            const lastNl = normText.lastIndexOf('\n', pos - 1);
            const linePrefix = normText.slice(lastNl + 1, pos);
            const afterOptionMarker = /^([a-zа-я0-9]{1,3}[).:\-]|[-•*])\s*$/i.test(linePrefix);

            let score = 0;
            if (lineStart && lineEnd) {
                score += 100;
            } else if (afterOptionMarker && lineEnd) {
                score += 90;
            } else if (lineStart || lineEnd) {
                score += 40;
            }

            const wbLeft = !isWordChar(before);
            const wbRight = !isWordChar(after);
            if (wbLeft && wbRight) {
                score += 30;
            } else if (!wbLeft && !wbRight) {
                score -= 50;
            }

            score += (pos / Math.max(1, normText.length)) * 10;

            if (score >= 0 && (!best || score > best.score)) {
                best = { start: pos, end, score };
            }
        }

        return best;
    }

    function cleanCandidateLine(line) {
        return line
            .trim()
            .replace(/^[*_`]+|[*_`]+$/g, '')
            .replace(/^["'«»“”]+|["'«»“”]+$/g, '')
            .trim();
    }

    function findMatchedRanges(answerText, ranges) {
        if (!answerText || !ranges?.length) return [];
        const index = buildTextIndex(ranges);
        if (!index.text) return [];

        const lines = answerText
            .split(/\r?\n/)
            .map(cleanCandidateLine)
            .filter(Boolean);

        const usedSpans = [];
        const matchedRanges = [];

        for (const rawLine of lines) {
            const candidates = [normalizeString(rawLine)];
            const stripped = normalizeString(rawLine.replace(/^([a-zа-я0-9]{1,3}[).:\-]|[-•*])\s+/i, ''));
            if (stripped && stripped !== candidates[0]) candidates.push(stripped);

            let match = null;
            for (const candidate of candidates) {
                match = findBestOccurrence(index.text, candidate, usedSpans);
                if (match) break;
            }
            if (!match) continue;

            let startPoint = null;
            for (let i = match.start; i < match.end; i++) {
                if (index.charMap[i]) {
                    startPoint = index.charMap[i];
                    break;
                }
            }
            let endPoint = null;
            for (let i = match.end - 1; i >= match.start; i--) {
                if (index.charMap[i]) {
                    endPoint = index.charMap[i];
                    break;
                }
            }
            if (!startPoint || !endPoint) continue;

            try {
                const r = document.createRange();
                r.setStart(startPoint.node, startPoint.offset);
                r.setEnd(endPoint.node, endPoint.offset + 1);
                matchedRanges.push(r);
                usedSpans.push({ start: match.start, end: match.end });
            } catch (_) {}
        }

        return matchedRanges;
    }

    function applyPermanentHighlight(answerText, ranges) {
        clearHighlights();
        const matchedRanges = findMatchedRanges(answerText, ranges);
        if (matchedRanges.length === 0) return 0;

        let applied = false;
        if (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined') {
            try {
                CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...matchedRanges));
                applied = true;
            } catch (_) {
                applied = false;
            }
        }

        if (!applied) {
            for (const r of matchedRanges) {
                const el = r.startContainer.nodeType === Node.ELEMENT_NODE
                    ? r.startContainer
                    : r.startContainer.parentElement;
                if (el) {
                    el.setAttribute('data-tm-answer', '1');
                    fallbackHighlighted.add(el);
                }
            }
        }

        hasHighlight = true;
        return matchedRanges.length;
    }

    // Незаметное мигание правильного ответа ровно 1 секунду (3 мягких пульса)
    function blinkStealthHighlight(matchedRanges) {
        clearHighlights();
        if (!matchedRanges || matchedRanges.length === 0) return 0;

        const useCssHighlight = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
        let highlightObj = null;
        if (useCssHighlight) {
            try {
                highlightObj = new Highlight(...matchedRanges);
            } catch (_) {
                highlightObj = null;
            }
        }

        const setPulse = on => {
            if (highlightObj) {
                try {
                    if (on) CSS.highlights.set(STEALTH_HIGHLIGHT_NAME, highlightObj);
                    else CSS.highlights.delete(STEALTH_HIGHLIGHT_NAME);
                    return;
                } catch (_) {
                    highlightObj = null;
                }
            }
            for (const r of matchedRanges) {
                const el = r.startContainer.nodeType === Node.ELEMENT_NODE
                    ? r.startContainer
                    : r.startContainer.parentElement;
                if (!el?.isConnected) continue;
                if (on) {
                    el.setAttribute('data-tm-stealth', '1');
                    fallbackStealth.add(el);
                } else {
                    el.removeAttribute('data-tm-stealth');
                }
            }
            if (!on) fallbackStealth.clear();
        };

        hasHighlight = true;
        setPulse(true);
        const steps = [
            { at: 180,  on: false },
            { at: 340,  on: true  },
            { at: 520,  on: false },
            { at: 680,  on: true  },
            { at: 1000, on: false }
        ];

        for (const step of steps) {
            const id = setTimeout(() => {
                if (!stealthMode) {
                    clearHighlights();
                    return;
                }
                setPulse(step.on);
                if (step.at === 1000) {
                    hasHighlight = false;
                    clearBlinkTimers();
                }
            }, step.at);
            blinkTimers.push(id);
        }

        return matchedRanges.length;
    }

    // ===== Часть 3: UI в Shadow DOM =====

    const UI_CSS = `
        :host {
            all: initial;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Inter, sans-serif;
            color: #f3f4f6;
        }
        * {
            box-sizing: border-box;
        }
        @keyframes tmPopIn {
            from { opacity: 0; transform: translateY(8px) scale(0.98); }
            to   { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes tmPulse {
            0%, 80%, 100% { opacity: 0.25; transform: scale(0.8); }
            40% { opacity: 1; transform: scale(1); }
        }
        .panel {
            width: 396px;
            max-width: calc(100vw - 24px);
            background: rgba(16, 18, 25, 0.94);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border: 1px solid rgba(255, 255, 255, 0.11);
            border-radius: 14px;
            box-shadow: 0 18px 44px rgba(0, 0, 0, 0.44), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
            overflow: hidden;
            animation: tmPopIn 0.16s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 9px 10px 9px 12px;
            background: linear-gradient(180deg, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.02));
            border-bottom: 1px solid rgba(255, 255, 255, 0.08);
            cursor: grab;
            user-select: none;
            touch-action: none;
        }
        .header:active {
            cursor: grabbing;
        }
        .title-wrap {
            display: flex;
            align-items: center;
            gap: 7px;
            font-size: 12.5px;
            font-weight: 600;
            color: #e5e7eb;
        }
        .dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            flex-shrink: 0;
            background: linear-gradient(135deg, #60a5fa, #34d399);
            box-shadow: 0 0 10px rgba(52, 211, 153, 0.55);
        }
        .header-right {
            display: flex;
            align-items: center;
            gap: 6px;
        }
        .stealth-pill {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            border-radius: 999px;
            padding: 3px 9px;
            font-size: 11px;
            font-weight: 600;
            font-family: inherit;
            cursor: pointer;
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.06);
            color: #9ca3af;
            transition: background-color 0.15s, color 0.15s, border-color 0.15s, box-shadow 0.15s;
        }
        .stealth-pill:hover {
            background: rgba(255, 255, 255, 0.12);
            color: #e5e7eb;
        }
        .stealth-pill .s-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: #6b7280;
        }
        .stealth-pill.is-on {
            background: rgba(34, 197, 94, 0.16);
            border-color: rgba(34, 197, 94, 0.42);
            color: #4ade80;
            box-shadow: 0 0 12px rgba(34, 197, 94, 0.18);
        }
        .stealth-pill.is-on .s-dot {
            background: #4ade80;
            box-shadow: 0 0 6px #4ade80;
        }
        .icon-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border: none;
            background: transparent;
            color: #9ca3af;
            border-radius: 7px;
            cursor: pointer;
            padding: 4px 7px;
            font-size: 13px;
            line-height: 1;
            transition: background-color 0.15s, color 0.15s;
        }
        .icon-btn:hover {
            background: rgba(255, 255, 255, 0.1);
            color: #fff;
        }
        .settings {
            display: flex;
            flex-direction: column;
            gap: 8px;
            padding: 10px 12px;
            border-bottom: 1px solid rgba(255, 255, 255, 0.07);
            background: rgba(255, 255, 255, 0.02);
            user-select: none;
        }
        .settings-row {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 8px;
        }
        .field {
            display: flex;
            flex-direction: column;
            gap: 3px;
            min-width: 0;
        }
        .field-label {
            font-size: 10px;
            font-weight: 600;
            letter-spacing: 0.04em;
            text-transform: uppercase;
            color: #9ca3af;
        }
        .select {
            appearance: none;
            -webkit-appearance: none;
            width: 100%;
            background: rgba(255, 255, 255, 0.07)
                url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='11' height='11' viewBox='0 0 24 24' fill='none' stroke='%239ca3af' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")
                no-repeat right 8px center;
            color: #f3f4f6;
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 8px;
            padding: 5px 24px 5px 9px;
            font-size: 12px;
            font-weight: 500;
            font-family: inherit;
            cursor: pointer;
            outline: none;
            transition: border-color 0.15s, background-color 0.15s;
        }
        .select:hover, .select:focus {
            border-color: rgba(96, 165, 250, 0.6);
            background-color: rgba(255, 255, 255, 0.11);
        }
        .select option {
            background: #161821;
            color: #f3f4f6;
        }
        .clamp-note {
            font-size: 10.5px;
            color: #fbbf24;
            margin-top: -2px;
        }
        .clamp-note:empty {
            display: none;
        }
        .body {
            padding: 12px 14px;
            max-height: 210px;
            overflow-y: auto;
            font-size: 13.5px;
            line-height: 1.5;
            color: #f3f4f6;
            white-space: pre-wrap;
            word-break: break-word;
            user-select: text;
        }
        .body::-webkit-scrollbar {
            width: 6px;
        }
        .body::-webkit-scrollbar-thumb {
            background: rgba(255, 255, 255, 0.18);
            border-radius: 999px;
        }
        .body.is-error {
            color: #fca5a5;
            background: rgba(239, 68, 68, 0.08);
            font-size: 12.5px;
        }
        .idle-hint {
            color: #9ca3af;
            font-size: 12.5px;
            line-height: 1.45;
        }
        .idle-preview {
            margin-top: 8px;
            padding: 7px 9px;
            border-radius: 8px;
            background: rgba(96, 165, 250, 0.09);
            border: 1px solid rgba(96, 165, 250, 0.22);
            color: #dbeafe;
            font-size: 12px;
            line-height: 1.4;
            max-height: 56px;
            overflow: hidden;
        }
        .loader {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            color: #9ca3af;
            font-size: 13px;
        }
        .dots {
            display: inline-flex;
            gap: 4px;
        }
        .dots span {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: #60a5fa;
            animation: tmPulse 1.2s infinite ease-in-out;
        }
        .dots span:nth-child(2) { animation-delay: 0.16s; background: #38bdf8; }
        .dots span:nth-child(3) { animation-delay: 0.32s; background: #34d399; }
        .actions {
            display: flex;
            align-items: center;
            gap: 6px;
            padding: 9px 12px;
            border-top: 1px solid rgba(255, 255, 255, 0.07);
            background: rgba(0, 0, 0, 0.18);
            user-select: none;
        }
        .ask-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            border: none;
            border-radius: 9px;
            padding: 6px 12px;
            font-size: 12px;
            font-weight: 600;
            font-family: inherit;
            cursor: pointer;
            color: #0b1117;
            background: linear-gradient(135deg, #60a5fa, #34d399);
            box-shadow: 0 4px 14px rgba(52, 211, 153, 0.25);
            transition: transform 0.12s, filter 0.15s;
            white-space: nowrap;
        }
        .ask-btn:hover:not(.is-empty) {
            filter: brightness(1.08);
        }
        .ask-btn:active:not(.is-empty) {
            transform: scale(0.98);
        }
        .ask-btn.is-empty {
            background: rgba(255, 255, 255, 0.08);
            color: #9ca3af;
            box-shadow: none;
        }
        .ask-kbd {
            font-size: 10px;
            font-weight: 600;
            padding: 1px 5px;
            border-radius: 5px;
            background: rgba(0, 0, 0, 0.18);
            color: inherit;
        }
        .badge {
            display: inline-flex;
            align-items: center;
            padding: 3px 7px;
            border-radius: 999px;
            font-weight: 600;
            font-size: 11px;
            background: rgba(34, 197, 94, 0.16);
            color: #4ade80;
            border: 1px solid rgba(34, 197, 94, 0.28);
            white-space: nowrap;
        }
        .badge:empty {
            display: none;
        }
        .right-group {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-left: auto;
        }
        .sub-btn {
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.05);
            color: #d1d5db;
            border-radius: 7px;
            padding: 4px 8px;
            font-size: 11px;
            font-family: inherit;
            cursor: pointer;
            white-space: nowrap;
            transition: background-color 0.15s, color 0.15s, border-color 0.15s;
        }
        .sub-btn:hover {
            background: rgba(255, 255, 255, 0.12);
            color: #fff;
            border-color: rgba(255, 255, 255, 0.22);
        }
        .sub-btn[hidden] {
            display: none;
        }
        .kbd-hint {
            font-size: 10.5px;
            color: #6b7280;
            white-space: nowrap;
        }
    `;

    let boxHost, bodyEl, badgeEl, copyBtn, askBtn, modelSelect, thinkingSelect, speedSelect, stealthPill, stealthPillText, clampNoteEl;
    let lastAnswerText = '';
    let uiMode = 'idle'; // 'idle' | 'loading' | 'answer' | 'error'

    function getModelMeta(modelId) {
        return MODELS.find(m => m.id === modelId) || MODELS[0];
    }

    function resolveThinkingLevel(modelId, wanted) {
        const meta = getModelMeta(modelId);
        if (meta.levels.includes(wanted)) return { effective: wanted, clamped: false };
        if (wanted === 'minimal') return { effective: meta.levels[0], clamped: true };
        return { effective: meta.levels[meta.levels.length - 1], clamped: true };
    }

    function updateClampNote() {
        if (!clampNoteEl) return;
        const { effective, clamped } = resolveThinkingLevel(selectedModel, selectedThinking);
        clampNoteEl.textContent = clamped
            ? `Для ${getModelMeta(selectedModel).label} автоматически используется уровень «${effective}».`
            : '';
    }

    function syncStealthUI() {
        if (stealthPill) {
            stealthPill.classList.toggle('is-on', stealthMode);
            stealthPillText.textContent = stealthMode ? 'Скрытый (Alt+S): ВКЛ' : 'Скрытый (Alt+S): ВЫКЛ';
        }
        if (uiMode === 'idle' && boxHost?.isConnected && boxHost.style.display !== 'none') {
            renderIdle(getPageSelection().text);
        }
    }

    function isInsideBox(target) {
        if (!boxHost || !target) return false;
        try {
            return boxHost.contains(target);
        } catch (_) {
            return false;
        }
    }

    function getPageSelection() {
        const sel = window.getSelection?.();
        if (!sel || sel.rangeCount === 0) return { text: '', ranges: [] };
        if (isInsideBox(sel.anchorNode) || isInsideBox(sel.focusNode)) {
            return { text: '', ranges: [] };
        }
        const text = sel.toString().trim();
        if (!text) return { text: '', ranges: [] };

        const ranges = [];
        for (let i = 0; i < sel.rangeCount; i++) {
            ranges.push(sel.getRangeAt(i).cloneRange());
        }
        return { text, ranges };
    }

    function refreshSelectionUI() {
        if (!boxHost?.isConnected || boxHost.style.display === 'none') return;
        const { text } = getPageSelection();
        if (askBtn) askBtn.classList.toggle('is-empty', !text);
        if (uiMode === 'idle') renderIdle(text);
    }

    function renderIdle(selectedText = '') {
        uiMode = 'idle';
        lastAnswerText = '';
        bodyEl.classList.remove('is-error');
        bodyEl.textContent = '';

        const hint = document.createElement('div');
        hint.className = 'idle-hint';
        if (stealthMode) {
            hint.textContent =
                'Скрытый режим АКТИВЕН: просто закройте окно (Alt+Q) и выделяйте вопрос с вариантами — правильный ответ сам мигнёт на 1 сек. Выключить — Alt+S.';
        } else if (selectedText) {
            hint.textContent = 'Текст выделен. Нажмите «✦ Найти» или Alt+W:';
        } else {
            hint.textContent = 'Выделите вопрос с вариантами ответа и нажмите «✦ Найти» или Alt+W.';
        }
        bodyEl.appendChild(hint);

        if (selectedText && !stealthMode) {
            const preview = document.createElement('div');
            preview.className = 'idle-preview';
            const clean = selectedText.replace(/\s+/g, ' ');
            preview.textContent = clean.length > 140 ? clean.slice(0, 140) + '…' : clean;
            bodyEl.appendChild(preview);
        }

        badgeEl.textContent = '';
        copyBtn.hidden = true;
    }

    function ensureBox() {
        if (boxHost?.isConnected) return true;
        const container = document.body || document.documentElement;
        if (!container) return false;

        boxHost = document.createElement('div');
        boxHost.dataset.tmHelperBox = '1';
        Object.assign(boxHost.style, {
            position: 'fixed',
            bottom: '18px',
            right: '18px',
            zIndex: '2147483647',
            display: 'none'
        });

        const shadow = boxHost.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = UI_CSS;

        const panel = document.createElement('div');
        panel.className = 'panel';

        // Шапка
        const header = document.createElement('div');
        header.className = 'header';

        const titleWrap = document.createElement('div');
        titleWrap.className = 'title-wrap';
        const dot = document.createElement('span');
        dot.className = 'dot';
        const titleText = document.createElement('span');
        titleText.textContent = 'Gemini Помощник';
        titleWrap.append(dot, titleText);

        const headerRight = document.createElement('div');
        headerRight.className = 'header-right';

        stealthPill = document.createElement('button');
        stealthPill.type = 'button';
        stealthPill.className = 'stealth-pill';
        stealthPill.title = 'Переключить скрытый авто-режим (Alt+S)';
        const sDot = document.createElement('span');
        sDot.className = 's-dot';
        stealthPillText = document.createElement('span');
        stealthPill.append(sDot, stealthPillText);
        stealthPill.addEventListener('mousedown', e => e.preventDefault());
        stealthPill.addEventListener('click', () => setStealthMode(!stealthMode));

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'icon-btn';
        closeBtn.textContent = '✕';
        closeBtn.title = 'Скрыть окно и подсветку (Alt+Q)';
        closeBtn.addEventListener('mousedown', e => e.preventDefault());
        closeBtn.addEventListener('click', hideBoxOnly);

        headerRight.append(stealthPill, closeBtn);
        header.append(titleWrap, headerRight);

        let shiftX = 0, shiftY = 0;
        header.addEventListener('pointerdown', e => {
            if (e.button !== 0 || (e.target instanceof Element && e.target.closest('button'))) return;
            e.preventDefault();
            const rect = boxHost.getBoundingClientRect();
            shiftX = e.clientX - rect.left;
            shiftY = e.clientY - rect.top;
            try { header.setPointerCapture(e.pointerId); } catch (_) {}
        });
        header.addEventListener('pointermove', e => {
            if (!header.hasPointerCapture(e.pointerId)) return;
            const x = Math.max(8, Math.min(e.clientX - shiftX, window.innerWidth - boxHost.offsetWidth - 8));
            const y = Math.max(8, Math.min(e.clientY - shiftY, window.innerHeight - boxHost.offsetHeight - 8));
            Object.assign(boxHost.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
        });

        // Панель настроек: Модель, Уровень рассуждений, Скорость API
        const settings = document.createElement('div');
        settings.className = 'settings';

        const modelField = document.createElement('div');
        modelField.className = 'field';
        const modelLabel = document.createElement('span');
        modelLabel.className = 'field-label';
        modelLabel.textContent = 'Модель (от умной к простой)';
        modelSelect = document.createElement('select');
        modelSelect.className = 'select';
        for (const m of MODELS) {
            const opt = document.createElement('option');
            opt.value = m.id;
            opt.textContent = `${m.label}  ${m.tag}`;
            if (m.id === selectedModel) opt.selected = true;
            modelSelect.appendChild(opt);
        }
        modelSelect.addEventListener('change', () => {
            selectedModel = modelSelect.value;
            saveSetting(MODEL_KEY, selectedModel);
            updateClampNote();
            if (!isBoxHidden && current && uiMode !== 'idle') {
                search(current, currentRanges, { silent: false });
            }
        });
        modelField.append(modelLabel, modelSelect);

        const settingsRow = document.createElement('div');
        settingsRow.className = 'settings-row';

        const thinkField = document.createElement('div');
        thinkField.className = 'field';
        const thinkLabel = document.createElement('span');
        thinkLabel.className = 'field-label';
        thinkLabel.textContent = 'Уровень рассуждений';
        thinkingSelect = document.createElement('select');
        thinkingSelect.className = 'select';
        for (const t of THINKING_LEVELS) {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.label;
            if (t.id === selectedThinking) opt.selected = true;
            thinkingSelect.appendChild(opt);
        }
        thinkingSelect.addEventListener('change', () => {
            selectedThinking = thinkingSelect.value;
            saveSetting(THINKING_KEY, selectedThinking);
            updateClampNote();
            if (!isBoxHidden && current && uiMode !== 'idle') {
                search(current, currentRanges, { silent: false });
            }
        });
        thinkField.append(thinkLabel, thinkingSelect);

        const speedField = document.createElement('div');
        speedField.className = 'field';
        const speedLabel = document.createElement('span');
        speedLabel.className = 'field-label';
        speedLabel.textContent = 'Скорость API';
        speedSelect = document.createElement('select');
        speedSelect.className = 'select';
        for (const s of SPEED_MODES) {
            const opt = document.createElement('option');
            opt.value = s.id;
            opt.textContent = s.label;
            if (s.id === selectedSpeed) opt.selected = true;
            speedSelect.appendChild(opt);
        }
        speedSelect.addEventListener('change', () => {
            selectedSpeed = speedSelect.value;
            saveSetting(SPEED_KEY, selectedSpeed);
        });
        speedField.append(speedLabel, speedSelect);

        settingsRow.append(thinkField, speedField);

        clampNoteEl = document.createElement('div');
        clampNoteEl.className = 'clamp-note';

        settings.append(modelField, settingsRow, clampNoteEl);

        // Тело ответа
        bodyEl = document.createElement('div');
        bodyEl.className = 'body';

        // Нижняя панель действий
        const actions = document.createElement('div');
        actions.className = 'actions';

        askBtn = document.createElement('button');
        askBtn.type = 'button';
        askBtn.className = 'ask-btn is-empty';
        askBtn.title = 'Отправить выделенный текст вручную (Alt+W)';

        const askLabel = document.createElement('span');
        askLabel.textContent = '✦ Найти';
        const askKbd = document.createElement('span');
        askKbd.className = 'ask-kbd';
        askKbd.textContent = 'Alt+W';
        askBtn.append(askLabel, askKbd);

        askBtn.addEventListener('mousedown', e => e.preventDefault());
        askBtn.addEventListener('pointerdown', e => e.preventDefault());
        askBtn.addEventListener('click', triggerManualSearch);

        badgeEl = document.createElement('span');
        badgeEl.className = 'badge';

        const rightGroup = document.createElement('div');
        rightGroup.className = 'right-group';

        copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'sub-btn';
        copyBtn.textContent = 'Копир.';
        copyBtn.hidden = true;
        copyBtn.addEventListener('mousedown', e => e.preventDefault());
        copyBtn.addEventListener('click', async () => {
            if (!lastAnswerText) return;
            try {
                await navigator.clipboard.writeText(lastAnswerText);
                copyBtn.textContent = '✓';
                setTimeout(() => {
                    if (copyBtn) copyBtn.textContent = 'Копир.';
                }, 1200);
            } catch (_) {}
        });

        const kbdHint = document.createElement('span');
        kbdHint.className = 'kbd-hint';
        kbdHint.textContent = 'Alt+Q — скрыть';

        rightGroup.append(badgeEl, copyBtn, kbdHint);
        actions.append(askBtn, rightGroup);

        panel.append(header, settings, bodyEl, actions);
        shadow.append(style, panel);
        container.appendChild(boxHost);

        updateClampNote();
        syncStealthUI();
        return true;
    }

    // ===== Часть 4: быстрые запросы к Google AI Studio =====

    const INSTRUCTIONS =
        'Если в тексте есть варианты ответа, выведи ТОЛЬКО правильный вариант (или несколько — каждый с новой строки) ' +
        'ДОСЛОВНО, как в тексте, без нумерации от себя, пояснений и markdown. ' +
        'Не придумывай вариантов. Если вариантов нет, дай короткий точный ответ.';

    const answers = new Map(); // `${model}::${thinking}::${query}` -> готовый ответ
    let current = '';
    let currentRanges = [];
    let isBoxHidden = true;
    let activeRequestId = 0;
    let activeAbortController = null;
    let activeGmRequest = null;

    function abortInFlight() {
        if (activeAbortController) {
            try { activeAbortController.abort(); } catch (_) {}
            activeAbortController = null;
        }
        if (activeGmRequest) {
            try { activeGmRequest.abort?.(); } catch (_) {}
            activeGmRequest = null;
        }
    }

    function openBox() {
        warmConnection();
        if (!ensureBox()) return;
        modelSelect.value = selectedModel;
        thinkingSelect.value = selectedThinking;
        speedSelect.value = selectedSpeed;
        updateClampNote();
        syncStealthUI();

        isBoxHidden = false;
        current = '';
        currentRanges = [];
        boxHost.style.display = 'block';

        const { text } = getPageSelection();
        renderIdle(text);
        askBtn.classList.toggle('is-empty', !text);
    }

    function hideBoxOnly() {
        isBoxHidden = true;
        if (!stealthMode) {
            activeRequestId++;
            abortInFlight();
        }
        clearHighlights();
        if (boxHost?.isConnected) {
            boxHost.style.display = 'none';
        }
    }

    function setStealthMode(enabled) {
        stealthMode = enabled;
        saveStealthState(enabled);
        cancelStealthDebounce();

        if (enabled) {
            warmConnection();
            clearHighlights();
        } else {
            activeRequestId++;
            abortInFlight();
            clearHighlights();
        }

        syncStealthUI();
    }

    function triggerManualSearch() {
        if (isBoxHidden) return;
        const { text, ranges } = getPageSelection();
        if (!text) {
            showText('Сначала выделите вопрос с вариантами ответа на странице.', { error: true });
            return;
        }
        search(text, ranges, { silent: false });
    }

    function showLoading(modelId, effectiveThinking) {
        uiMode = 'loading';
        lastAnswerText = '';
        bodyEl.classList.remove('is-error');
        bodyEl.textContent = '';

        const wrap = document.createElement('div');
        wrap.className = 'loader';

        const dots = document.createElement('span');
        dots.className = 'dots';
        dots.append(
            document.createElement('span'),
            document.createElement('span'),
            document.createElement('span')
        );

        const label = document.createElement('span');
        label.textContent = `Думает ${getModelMeta(modelId).label} (${effectiveThinking})...`;

        wrap.append(dots, label);
        bodyEl.appendChild(wrap);
        badgeEl.textContent = '';
        copyBtn.hidden = true;
    }

    function showText(text, { error = false, badge = '', copyable = false } = {}) {
        uiMode = error ? 'error' : 'answer';
        lastAnswerText = copyable ? text : '';
        bodyEl.classList.toggle('is-error', error);
        bodyEl.textContent = text;
        badgeEl.textContent = badge;
        copyBtn.hidden = !copyable;
        copyBtn.textContent = 'Копир.';
    }

    function clearPageSelectionIfMatching(query, allowUnchanged = false) {
        try {
            if (isPointerDown) return;
            const sel = window.getSelection?.();
            if (!sel || sel.rangeCount === 0) return;
            if (isInsideBox(sel.anchorNode) || isInsideBox(sel.focusNode)) return;
            const currentSelText = sel.toString();
            if (!currentSelText.trim()) return;
            if ((allowUnchanged && !selectionDirty) || normalizeString(currentSelText) === normalizeString(query)) {
                sel.removeAllRanges();
            }
        } catch (_) {}
    }

    function applyResult(reqId, query, answer, ranges, silent) {
        if (reqId !== activeRequestId || query !== current) return;
        if (!silent && isBoxHidden) return;
        if (silent && !stealthMode) return;

        if (silent) {
            const matched = findMatchedRanges(answer, ranges);
            if (matched.length > 0) {
                clearPageSelectionIfMatching(query, true);
                blinkStealthHighlight(matched);
            }
            return;
        }

        const count = applyPermanentHighlight(answer, ranges);
        if (count > 0) {
            clearPageSelectionIfMatching(query, false);
        }
        showText(answer, { badge: count > 0 ? `✓ ${count}` : '', copyable: true });
        refreshSelectionUI();
    }

    function getMaxOutputTokens(effectiveThinking, speedMode) {
        if (effectiveThinking === 'minimal') return speedMode === 'turbo' ? 512 : 1024;
        if (effectiveThinking === 'low') return 2048;
        if (effectiveThinking === 'medium') return 4096;
        if (effectiveThinking === 'high') return 8192;
        return 16384;
    }

    function buildPayload(query, effectiveThinking, speedMode) {
        const generationConfig = {
            temperature: 0,
            maxOutputTokens: getMaxOutputTokens(effectiveThinking, speedMode),
            thinkingConfig: { thinkingLevel: effectiveThinking }
        };
        return JSON.stringify({
            system_instruction: { parts: [{ text: INSTRUCTIONS }] },
            contents: [{ role: 'user', parts: [{ text: query.slice(0, 8000) }] }],
            generationConfig
        });
    }

    function extractTextFromData(data) {
        const parts = data?.candidates?.[0]?.content?.parts || [];
        return parts
            .filter(part => !part.thought && typeof part.text === 'string')
            .map(part => part.text)
            .join('');
    }

    async function requestViaFetchStream(modelId, payload, signal, onChunk) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;
        const res = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': API_KEY
            },
            body: payload,
            signal
        });

        if (!res.ok) {
            const raw = await res.text();
            let errMsg = `Ошибка API (${res.status}): ${raw.slice(0, 260)}`;
            try {
                const parsed = JSON.parse(raw);
                if (parsed?.error?.message) errMsg = `Ошибка API (${res.status}): ${parsed.error.message}`;
            } catch (_) {}
            const apiErr = new Error(errMsg);
            apiErr.isApiError = true;
            throw apiErr;
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error('Stream unavailable');

        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let fullText = '';
        let finishReason = '';

        const processLine = line => {
            if (!line.startsWith('data:')) return;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr || jsonStr === '[DONE]') return;
            try {
                const data = JSON.parse(jsonStr);
                const chunk = extractTextFromData(data);
                if (chunk) {
                    fullText += chunk;
                    onChunk(fullText);
                }
                if (data?.candidates?.[0]?.finishReason) {
                    finishReason = data.candidates[0].finishReason;
                }
            } catch (_) {}
        };

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || '';
            for (const line of lines) processLine(line);
        }
        buffer += decoder.decode();
        if (buffer) {
            for (const line of buffer.split(/\r?\n/)) processLine(line);
        }

        const trimmed = fullText.trim();
        if (!trimmed) {
            const emptyErr = new Error(finishReason ? `Пустой ответ (finishReason: ${finishReason})` : 'Пустой ответ от модели.');
            emptyErr.isApiError = true;
            throw emptyErr;
        }
        return trimmed;
    }

    function requestViaGM(modelId, payload, signal) {
        return new Promise((resolve, reject) => {
            const makeAbortError = () => {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                return err;
            };
            if (signal?.aborted) {
                reject(makeAbortError());
                return;
            }
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
            let handle = null;
            let settled = false;
            const onSignalAbort = () => {
                if (settled) return;
                try { handle?.abort?.(); } catch (_) {}
                clearHandle();
                reject(makeAbortError());
            };
            const clearHandle = () => {
                settled = true;
                signal?.removeEventListener?.('abort', onSignalAbort);
                if (handle && activeGmRequest === handle) activeGmRequest = null;
            };
            signal?.addEventListener?.('abort', onSignalAbort, { once: true });
            handle = GM_xmlhttpRequest({
                method: 'POST',
                url,
                headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': API_KEY
                },
                data: payload,
                timeout: 90000,
                onload(response) {
                    if (settled) return;
                    clearHandle();
                    let data = null;
                    try { data = JSON.parse(response.responseText); } catch (_) {}
                    if (data?.error?.message) {
                        reject(new Error(`Ошибка API (${response.status}): ${data.error.message}`));
                        return;
                    }
                    const answer = extractTextFromData(data).trim();
                    if (!answer) {
                        const reason = data?.candidates?.[0]?.finishReason;
                        reject(new Error(
                            reason
                                ? `Пустой ответ (finishReason: ${reason})`
                                : `Ошибка ${response.status}: ${response.responseText.slice(0, 300)}`
                        ));
                        return;
                    }
                    resolve(answer);
                },
                onabort: () => {
                    if (settled) return;
                    clearHandle();
                    reject(makeAbortError());
                },
                onerror: () => {
                    if (settled) return;
                    clearHandle();
                    reject(new Error('Ошибка сети: не удалось подключиться к Google AI Studio.'));
                },
                ontimeout: () => {
                    if (settled) return;
                    clearHandle();
                    reject(new Error('Превышено время ожидания.'));
                }
            });
            if (handle && !settled) activeGmRequest = handle;
        });
    }

    async function search(query, ranges, { silent = false } = {}) {
        warmConnection();
        abortInFlight();

        const reqId = ++activeRequestId;
        current = query;
        currentRanges = ranges;
        clearHighlights();

        if (!silent) {
            if (!ensureBox()) return;
            isBoxHidden = false;
            boxHost.style.display = 'block';
        }

        if (!API_KEY || API_KEY === 'ВСТАВЬТЕ_КЛЮЧ_ИЗ_AISTUDIO') {
            if (!silent) {
                showText('Вставьте API-ключ из Google AI Studio в переменную API_KEY в начале скрипта.', { error: true });
            } else {
                console.warn('[Gemini Highlighter] Не задан API_KEY.');
            }
            return;
        }

        const modelId = selectedModel;
        const speedMode = selectedSpeed;
        const { effective: effectiveThinking } = resolveThinkingLevel(modelId, selectedThinking);
        const cacheKey = `${modelId}::${effectiveThinking}::${query}`;

        if (answers.has(cacheKey)) {
            applyResult(reqId, query, answers.get(cacheKey), ranges, silent);
            return;
        }

        if (!silent) showLoading(modelId, effectiveThinking);

        const payload = buildPayload(query, effectiveThinking, speedMode);
        const controller = new AbortController();
        activeAbortController = controller;

        try {
            let answer;
            if (speedMode === 'turbo') {
                try {
                    answer = await requestViaFetchStream(modelId, payload, controller.signal, partial => {
                        if (!silent && !isBoxHidden && reqId === activeRequestId) {
                            showText(partial, { copyable: true });
                        }
                    });
                } catch (err) {
                    if (controller.signal.aborted || err?.name === 'AbortError' || err?.isApiError) throw err;
                    // Авто-откат на GM_xmlhttpRequest, если сайт блокирует fetch через CSP
                    answer = await requestViaGM(modelId, payload, controller.signal);
                }
            } else {
                answer = await requestViaGM(modelId, payload, controller.signal);
            }

            answers.set(cacheKey, answer);
            applyResult(reqId, query, answer, ranges, silent);
        } catch (err) {
            if (controller.signal.aborted || err?.name === 'AbortError') return;
            if (reqId !== activeRequestId) return;
            if (!silent && !isBoxHidden) {
                showText(err?.message || 'Неизвестная ошибка запроса.', { error: true });
            } else {
                console.warn('[Gemini Highlighter]', err?.message || err);
            }
        } finally {
            if (activeAbortController === controller) {
                activeAbortController = null;
            }
        }
    }

    // ===== Часть 5: авто-запуск при выделении в скрытом режиме (Alt+S) =====

    let isPointerDown = false;
    let selectionDirty = false;
    let stealthDebounceId = null;

    function cancelStealthDebounce() {
        if (stealthDebounceId !== null) {
            clearTimeout(stealthDebounceId);
            stealthDebounceId = null;
        }
    }

    function scheduleStealthSearch(delayMs) {
        cancelStealthDebounce();
        if (!stealthMode) return;
        stealthDebounceId = setTimeout(() => {
            stealthDebounceId = null;
            if (!stealthMode || isPointerDown || !selectionDirty) return;
            selectionDirty = false;
            const { text, ranges } = getPageSelection();
            if (text.length < 2) return;
            search(text, ranges, { silent: true });
        }, delayMs);
    }

    window.addEventListener('pointerdown', e => {
        if (isInsideBox(e.target)) return;
        isPointerDown = true;
        cancelStealthDebounce();
    }, true);

    window.addEventListener('pointerup', e => {
        const wasDown = isPointerDown;
        isPointerDown = false;
        if (!wasDown || isInsideBox(e.target)) return;
        if (stealthMode && selectionDirty) {
            scheduleStealthSearch(240);
        }
    }, true);

    window.addEventListener('pointercancel', e => {
        const wasDown = isPointerDown;
        isPointerDown = false;
        if (!wasDown || isInsideBox(e.target)) return;
        if (stealthMode && selectionDirty) {
            scheduleStealthSearch(240);
        }
    }, true);

    window.addEventListener('blur', () => {
        isPointerDown = false;
    });

    document.addEventListener('selectionchange', () => {
        refreshSelectionUI();
        const { text } = getPageSelection();
        if (!text) {
            selectionDirty = false;
            cancelStealthDebounce();
            return;
        }
        selectionDirty = true;
        // Для выделения с клавиатуры (Shift+стрелки) или без удержания мыши
        if (stealthMode && !isPointerDown) {
            scheduleStealthSearch(360);
        }
    });

    // Обработчик клавиш
    window.addEventListener('keydown', e => {
        // Alt+S — включить / выключить скрытый авто-режим
        if (e.altKey && e.code === 'KeyS') {
            e.preventDefault();
            e.stopImmediatePropagation();
            setStealthMode(!stealthMode);
            return;
        }

        // Alt+Q (или Alt+X) — открыть / скрыть окно настроек и помощника (не выключает скрытый режим)
        if (e.altKey && (e.code === 'KeyQ' || e.code === 'KeyX')) {
            e.preventDefault();
            e.stopImmediatePropagation();
            const isOpen = boxHost?.isConnected && boxHost.style.display !== 'none';
            if (isOpen || (!stealthMode && hasHighlight)) {
                hideBoxOnly();
            } else {
                openBox();
            }
            return;
        }

        // Alt+W — ручной поиск, когда открыто окно Alt+Q
        if (e.altKey && e.code === 'KeyW') {
            const isOpen = boxHost?.isConnected && boxHost.style.display !== 'none';
            if (!isOpen) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            triggerManualSearch();
            return;
        }

        if ((e.ctrlKey || e.metaKey) && ['KeyC', 'KeyX', 'KeyV', 'KeyA'].includes(e.code)) {
            e.stopImmediatePropagation();
        }
    }, true);

    // ===== Запуск =====

    injectCSS(document);
    observe(document.documentElement);
    if (document.readyState !== 'loading') {
        restorePage();
    } else {
        document.addEventListener('DOMContentLoaded', restorePage);
    }
    window.addEventListener('load', restorePage);
})();
