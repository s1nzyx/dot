// ==UserScript==
// @name         Universal Copy Enabler
// @namespace    https://example.com/
// @version      2.0
// @description  Restore text selection, copying, cutting and context menu
// @match        *://*/*
// @allFrames
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
    'use strict';

    const STYLE_ID = 'universal-copy-enabler';

    const CSS = `
        html, body, body *,
        body *::before,
        body *::after {
            -webkit-user-select: text !important;
            -moz-user-select: text !important;
            -ms-user-select: text !important;
            user-select: text !important;
            -webkit-touch-callout: default !important;
        }

        input, textarea, select,
        [contenteditable="true"],
        [contenteditable=""],
        [role="textbox"] {
            user-select: text !important;
            -webkit-user-select: text !important;
        }
    `;

    // 1. Inject CSS
    function injectCSS(root = document) {
        try {
            if (root.getElementById?.(STYLE_ID)) return;

            const style = document.createElement('style');
            style.id = STYLE_ID;
            style.textContent = CSS;

            const target = root.head || root.documentElement;

            if (target) {
                target.appendChild(style);
            }
        } catch (_) {}
    }

    // 2. Restore inline CSS restrictions
    function restoreElement(element) {
        if (!(element instanceof Element)) return;

        try {
            element.style.setProperty(
                'user-select', 'text', 'important'
            );

            element.style.setProperty(
                '-webkit-user-select', 'text', 'important'
            );

            element.style.setProperty(
                '-moz-user-select', 'text', 'important'
            );

            element.style.setProperty(
                '-webkit-touch-callout', 'default', 'important'
            );

            if (element.oncopy) element.oncopy = null;
            if (element.oncut) element.oncut = null;
            if (element.oncontextmenu) element.oncontextmenu = null;
            if (element.onselectstart) element.onselectstart = null;

        } catch (_) {}
    }

    // 3. Restore existing elements
    function restorePage() {
        injectCSS();

        document.querySelectorAll('*').forEach(element => {
            restoreElement(element);

            // Open Shadow DOM
            if (element.shadowRoot) {
                injectCSS(element.shadowRoot);

                element.shadowRoot.querySelectorAll('*')
                    .forEach(restoreElement);
            }
        });

        if (document.body) {
            restoreElement(document.body);
        }

        if (document.documentElement) {
            restoreElement(document.documentElement);
        }
    }

    // 4. Allow native browser copy-related events
    const allowedEvents = [
        'copy',
        'cut',
        'paste',
        'contextmenu',
        'selectstart'
    ];

    function eventGuard(event) {
        // Do not cancel the browser's default action.
        // Stop page-level handlers from cancelling the operation.
        if (event.isTrusted || event.type === 'selectstart') {
            event.stopImmediatePropagation();
        }
    }

    for (const eventName of allowedEvents) {
        window.addEventListener(eventName, eventGuard, {
            capture: true,
            passive: true
        });
    }

    // 5. Restore keyboard shortcuts
    window.addEventListener('keydown', event => {
        if (!(event.ctrlKey || event.metaKey)) return;

        const key = event.key.toLowerCase();

        if (['c', 'x', 'v', 'a'].includes(key)) {
            event.stopImmediatePropagation();
        }
    }, {
        capture: true,
        passive: true
    });

    // 6. Monitor dynamically added elements
    function observe(root) {
        try {
            const observer = new MutationObserver(records => {
                for (const record of records) {
                    for (const node of record.addedNodes) {
                        if (node.nodeType !== Node.ELEMENT_NODE) continue;

                        restoreElement(node);

                        if (node.shadowRoot) {
                            injectCSS(node.shadowRoot);
                            observe(node.shadowRoot);
                        }

                        node.querySelectorAll?.('*').forEach(element => {
                            restoreElement(element);

                            if (element.shadowRoot) {
                                injectCSS(element.shadowRoot);
                                observe(element.shadowRoot);
                            }
                        });
                    }
                }
            });

            observer.observe(root, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['style', 'class', 'oncopy',
                    'oncut', 'oncontextmenu', 'onselectstart']
            });

        } catch (_) {}
    }

    // 7. Start as early as possible
    injectCSS();

    if (document.documentElement) {
        observe(document.documentElement);
    }

    document.addEventListener('DOMContentLoaded', () => {
        restorePage();

        if (document.body) {
            observe(document.body);
        }
    });

    window.addEventListener('load', restorePage);

    // 8. SPA navigation support
    for (const method of ['pushState', 'replaceState']) {
        const original = history[method];

        history[method] = function (...args) {
            const result = original.apply(this, args);
            queueMicrotask(restorePage);
            return result;
        };
    }

    window.addEventListener('popstate', restorePage);

    console.info('[Universal Copy Enabler] Initialized');

})();
