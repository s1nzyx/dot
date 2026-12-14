// ==UserScript==
// @name         Приватность вкладки и диагностика браузера
// @namespace    local.tab-privacy
// @version      1.2.0
// @description  Диагностика браузера и буфера обмена.
// @match        https://dot.tou.edu.kz/*
// @run-at       document-start
// @sandbox      raw
// @grant        none
// ==/UserScript==

(() => {
    'use strict';

    // Оставляем изменения в пределах текущего документа.
    const realFocus = document.hasFocus.bind(document);
    function override(name, get) {
        if (name in document) {
            Object.defineProperty(document, name, { configurable: true, get });
        }
    }

    for (const name of ['hidden', 'webkitHidden']) override(name, () => false);
    for (const name of ['visibilityState', 'webkitVisibilityState']) {
        override(name, () => 'visible');
    }
    Object.defineProperty(document, 'hasFocus', {
        configurable: true, writable: true, value: () => true
    });

    function listen(types, handler) {
        for (const type of types) window.addEventListener(type, handler, true);
    }

    listen(['visibilitychange', 'webkitvisibilitychange'], event => {
        if (event.target === document) event.stopImmediatePropagation();
    });

    // При уходе с вкладки браузер может отправить blur и активному полю.
    // Обычные переходы между полями должны по-прежнему работать.
    let suspendedField = null;
    listen(['blur', 'focusout', 'focus', 'focusin'], event => {
        if (event.target === window || event.target === document) {
            event.stopImmediatePropagation();
            return;
        }
        if (event.type === 'blur' || event.type === 'focusout') {
            if (!realFocus() && !event.relatedTarget) {
                suspendedField = event.target;
                event.stopImmediatePropagation();
            }
        } else if (suspendedField) {
            if (event.target === suspendedField && !event.relatedTarget) {
                event.stopImmediatePropagation();
            }
            if (event.type === 'focusin') suspendedField = null;
        }
    });

    // Сначала разрешаем настоящий вход через Fullscreen API сайта.
    // После выхода сохраняем последний полноэкранный элемент до перезагрузки
    // или удаления элемента. Клавиша Esc остаётся под управлением браузера.
    const elementKeys = ['fullscreenElement', 'webkitFullscreenElement',
        'webkitCurrentFullScreenElement', 'mozFullScreenElement'];
    const nativeGetter = elementKeys
        .map(key => Object.getOwnPropertyDescriptor(Document.prototype, key)?.get)
        .find(Boolean);
    if (!nativeGetter) return;

    const readFullscreen = nativeGetter.bind(document);
    let lastElement = readFullscreen();
    let exitTime = null;
    const resized = new Set();
    function reportedElement() {
        const current = readFullscreen();
        if (current) lastElement = current;
        if (lastElement && !lastElement.isConnected) lastElement = null;
        return lastElement;
    }

    for (const name of elementKeys) override(name, reportedElement);
    for (const name of ['fullscreen', 'webkitIsFullScreen', 'mozFullScreen']) {
        override(name, () => !!reportedElement());
    }
    listen(['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange'], event => {
        const current = readFullscreen();
        if (current) {
            lastElement = current;
            exitTime = null;
            resized.clear();
        } else if (reportedElement()) {
            exitTime = performance.now();
            event.stopImmediatePropagation();
        }
    });

    // В некоторых браузерах resize приходит раньше fullscreenchange.
    // Скрываем только первое изменение при выходе для каждого источника.
    for (const target of [window, window.visualViewport]) {
        target?.addEventListener('resize', event => {
            if (!event.isTrusted || event.target !== target || readFullscreen()) return;
            if (exitTime !== null && performance.now() - exitTime >= 250) return;
            if (reportedElement() && !resized.has(target)) {
                resized.add(target);
                event.stopImmediatePropagation();
            }
        }, true);
    }

    // Не отменяем стандартное действие Esc и не трогаем другие клавиши.
    listen(['keydown', 'keyup'], event => {
        if (event.key !== 'Escape') return;
        const justExited = event.type === 'keyup' && exitTime !== null &&
            performance.now() - exitTime < 500;
        if (readFullscreen() || justExited) event.stopImmediatePropagation();
    });
})();


// ==========================================
// ДОПОЛНЕНИЕ 1. User-Agent
// ==========================================

(() => {
    'use strict';

    const info = {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        language: navigator.language,
        languages: navigator.languages,
        vendor: navigator.vendor,
        cookiesEnabled: navigator.cookieEnabled,
        hardwareConcurrency: navigator.hardwareConcurrency
    };

    console.log('[Privacy] User-Agent:', info);
})();


// ==========================================
// ДОПОЛНЕНИЕ 2. Client Hints
// ==========================================

(async () => {
    'use strict';

    if (!navigator.userAgentData) {
        console.log('[Privacy] Client Hints недоступны');
        return;
    }

    const ua = navigator.userAgentData;

    console.log('[Privacy] Client Hints:', {
        brands: ua.brands,
        mobile: ua.mobile,
        platform: ua.platform
    });

    try {
        const extended = await ua.getHighEntropyValues([
            'architecture',
            'bitness',
            'model',
            'platformVersion',
            'uaFullVersion'
        ]);

        console.log('[Privacy] Extended Client Hints:', extended);
    } catch (error) {
        console.warn('[Privacy] Client Hints error:', error);
    }
})();


// ==========================================
// ДОПОЛНЕНИЕ 3. Clipboard
// ==========================================

(() => {
    'use strict';

    const events = ['copy', 'cut', 'paste'];

    for (const type of events) {
        document.addEventListener(type, event => {
            console.log(`[Privacy] Clipboard: ${type}`, {
                trusted: event.isTrusted,
                target: event.target,
                timestamp: event.timeStamp
            });
        }, true);
    }
})();

// ==========================================
// ДОПОЛНЕНИЕ 4. Расширенная диагностика копирования
// ==========================================

(() => {
    'use strict';

    const PREFIX = '[Privacy][Copy Diagnostics]';

    function inspectSelection() {
        const selection = window.getSelection();
        const text = selection?.toString() ?? '';

        console.log(PREFIX, 'Selection:', {
            text,
            length: text.length,
            isCollapsed: selection?.isCollapsed,
            rangeCount: selection?.rangeCount
        });
    }

    function inspectElement(element) {
        if (!element) return null;

        const css = getComputedStyle(element);

        return {
            tag: element.tagName,
            id: element.id,
            className: typeof element.className === 'string'
                ? element.className
                : '',
            userSelect: css.userSelect,
            webkitUserSelect: css.webkitUserSelect,
            pointerEvents: css.pointerEvents,
            contentEditable: element.isContentEditable,
            disabled: element.disabled,
            readOnly: element.readOnly
        };
    }

    function inspectEnvironment() {
        console.group(PREFIX, 'Environment');

        console.log('Secure context:', window.isSecureContext);
        console.log('Clipboard API:', !!navigator.clipboard);
        console.log('Active element:', inspectElement(document.activeElement));
        console.log('Selection:', window.getSelection()?.toString() ?? '');

        console.log('Frame:', {
            isTopFrame: window === window.top,
            frameElement: window.frameElement
        });

        console.log('Shadow DOM hosts:', {
            activeRoot: document.activeElement?.getRootNode()?.host ?? null
        });

        console.groupEnd();
    }

    for (const type of [
        'copy',
        'cut',
        'paste',
        'selectstart',
        'selectionchange',
        'contextmenu'
    ]) {
        document.addEventListener(type, event => {
            console.log(PREFIX, type, {
                trusted: event.isTrusted,
                defaultPrevented: event.defaultPrevented,
                cancelable: event.cancelable,
                target: inspectElement(event.target),
                timestamp: event.timeStamp
            });

            queueMicrotask(() => {
                console.log(PREFIX, `${type} after dispatch:`, {
                    defaultPrevented: event.defaultPrevented
                });
            });
        }, true);
    }

    document.addEventListener('selectionchange', inspectSelection);

    document.addEventListener('focusin', event => {
        console.log(PREFIX, 'Focus:', inspectElement(event.target));
    }, true);

    // Проверка Clipboard API без автоматической записи.
    async function inspectClipboard() {
        console.group(PREFIX, 'Clipboard API');

        console.log('Available:', !!navigator.clipboard);

        if (navigator.permissions?.query) {
            try {
                const permission = await navigator.permissions.query({
                    name: 'clipboard-read'
                });

                console.log('Read permission:', permission.state);
            } catch (error) {
                console.log('Permission query unavailable:', error.message);
            }
        }

        console.groupEnd();
    }

    window.addEventListener('keydown', event => {
        if (event.ctrlKey && event.key.toLowerCase() === 'c') {
            console.log(PREFIX, 'Ctrl+C detected');
            inspectSelection();
        }
    }, true);

    inspectEnvironment();
    inspectClipboard();

    console.log(PREFIX, 'Diagnostics initialized');
})();
