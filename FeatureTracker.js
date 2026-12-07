(function () {
    'use strict';

    const script = document.getElementById("featureTrackSDK");
    const project_key = script?.getAttribute('data-proj-key');
    const customEndpoint = script?.getAttribute('data-endpoint');
    const DEBUG = script?.hasAttribute('data-debug') || false;

    const ENDPOINT = customEndpoint || 'https://cinanalytics-backend-10qi.onrender.com/api';

    const HEARTBEAT_INTERVAL = 30000;
    const FLUSH_INTERVAL = 5000;
    const MAX_QUEUE = 20;
    const MAX_PENDING = 500; // hard cap so the queue can't grow forever if verification fails

    const favicon = document.querySelector("link[rel~='icon']");
    const icon = favicon?.href;
    const projectName = window.document.title;

    function log(...args) { if (DEBUG) console.log('[FeatureTracker]', ...args); }

    let init = false;
    const projectKey = project_key || localStorage.getItem('_vnow_project_key');
    if (!projectKey) {
        console.error('[FeatureTracker] Error: project_key is required. Please add it as a data attribute to the script tag.');
        return;
    }
    async function VerifySdk() {
        if (init) return true;
        try {
            const response = await fetch(`${ENDPOINT}/project/verify-project`, {
                method: "POST",
                headers: { "Content-type": "application/json" },
                body: JSON.stringify({ projectKey, projectIcon: icon, projectName }),
                credentials: "include"
            });

            if (!response.ok) return false;
            const data = await response.json();
            if (data.status === "success") init = true;
            return data.status === "success";
        } catch (error) {
            console.error("[FeatureTracker] sdkInitialised error:", error);
            return false;
        }
    }

    VerifySdk().then(verified => {
        log('verified:', verified);
        if (verified) {
            lastPath = location.pathname; // ← sync current path
            lastHash = location.hash;
            captureLocation();
            push('page_view', { hash: location.hash || null });
            flush();
        }
    });


    //Session / Visitor ID
    function uid() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
    }

    let visitorId = localStorage.getItem('_vnow_vid');
    if (!visitorId) { visitorId = uid(); localStorage.setItem('_vnow_vid', visitorId); }


    const sessionId = sessionStorage.getItem('_vnow_sid') || uid();

    sessionStorage.setItem('_vnow_sid', sessionId);
    const sessionStart = Date.now();

    const nav = window.navigator;

    //  Environment browser
    function getEnv() {
        const ua = nav.userAgent;

        let browser = 'Other';
        if (/Edg\//.test(ua)) browser = 'Edge';
        else if (/OPR\/|Opera/.test(ua)) browser = 'Opera';
        else if (/Chrome\//.test(ua)) browser = 'Chrome';
        else if (/Safari\//.test(ua) && !/Chrome/.test(ua)) browser = 'Safari';
        else if (/Firefox\//.test(ua)) browser = 'Firefox';


        const uaIsMobile = /Mobi|Android|iPhone|iPad/.test(ua);
        const screenIsMobile = window.screen.width <= 768;
        const device = (uaIsMobile && screenIsMobile) ? 'Mobile' : 'Desktop';


        let os = 'Other';

        if (/Windows NT/.test(ua)) {
            os = 'Windows';
        } else if (/iPhone|iPad/.test(ua)) {
            os = 'iOS';
        } else if (/Android/.test(ua) && device === 'Mobile') {
            os = 'Android';
        } else if (/Android/.test(ua) && device === 'Desktop') {

            if (/Mac OS X/.test(ua)) os = 'macOS';
            else os = 'Windows';
        } else if (/Mac OS X/.test(ua)) {
            os = 'macOS';
        } else if (/Linux/.test(ua)) {
            os = 'Linux';
        }

        return {
            browser, os, device,
            screen: `${window.screen.width}x${window.screen.height}`,
            language: nav.language,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            referrer: document.referrer || null,
        };
    }

    const env = getEnv();

    if (nav.brave?.isBrave) {
        nav.brave.isBrave().then(isBrave => {
            if (isBrave) env.browser = 'Brave';
        });
    }

   
    let queue = [];

    function push(type, data = {}) {
        const event = {
            project_key: projectKey,
            visitor_id: visitorId,
            session_id: sessionId, type,
            url: location.href,
            path: location.pathname,
            page_name: location.pathname,
            title: document.title,
            timestamp: Date.now(),
            ...env,
            ...data,
        };
        queue.push(event);
        if (queue.length > MAX_PENDING) queue.splice(0, queue.length - MAX_PENDING);
        log('queued event:', event);
        if (queue.length >= MAX_QUEUE) flush();
    }

    function flush() {
        
        if (!init || !queue.length) return;
        const batch = queue.splice(0);
        const payload = JSON.stringify({ eventData: batch });
        if (nav.sendBeacon) {
            nav.sendBeacon(`${ENDPOINT}/events`, new Blob([payload], { type: 'application/json' }));
        } else {
            fetch(`${ENDPOINT}/events`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: payload,
                keepalive: true,
            }).catch(() => { });
        }
    }

    setInterval(flush, FLUSH_INTERVAL);
    window.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush();
    });

    //  Geolocation
    async function captureLocation() {
        try {
            const ipRes = await fetch('https://ipapi.co/json');
            const ipData = await ipRes.json();

            if (ipData.city) {
                push('location', {
                    country: ipData.country_name,
                    country_code: ipData.country_code,
                    city: ipData.city,
                    region: ipData.region,
                    isp: ipData.org,
                    source: 'ip',
                });
            }


            if (!nav.geolocation) return;
            nav.geolocation.getCurrentPosition(
                async (pos) => {
                    try {
                        const lat = pos.coords.latitude;
                        const lng = pos.coords.longitude;

                        const geoRes = await fetch(
                            `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`
                        );
                        const geoData = await geoRes.json();

                        push('location', {
                            lat,
                            lng,
                            accuracy: pos.coords.accuracy,
                            country: geoData.countryName,
                            country_code: geoData.countryCode,
                            city: geoData.city,
                            region: geoData.principalSubdivision,
                            source: 'gps',
                        });
                    } catch (_) { }
                },
                () => { }, // silently fail if user denies GPS
                { timeout: 5000, maximumAge: 60000 }
            );

        } catch (err) {
            // Location is non-critical — never crash the SDK over it
        }
    }


    // Page views (SPA aware)
    let lastPath = location.pathname;
    let lastHash = location.hash;

    function checkRouteChange() {
        const pathChanged = location.pathname !== lastPath;
        const hashChanged = location.hash !== lastHash;
        if ((pathChanged || hashChanged) && init) {
            lastPath = location.pathname;
            lastHash = location.hash;
            push('page_view', { hash: location.hash || null });
        }
    }

    const _pushState = history.pushState.bind(history);
    const _replaceState = history.replaceState.bind(history);

    history.pushState = function (...args) {
        _pushState(...args);
        checkRouteChange();
    };

    history.replaceState = function (...args) {
        _replaceState(...args);
        checkRouteChange();
    };

    window.addEventListener('popstate', checkRouteChange);
    window.addEventListener('hashchange', checkRouteChange);

    window.addEventListener('beforeunload', () => {
        push('session_end', { duration: Date.now() - sessionStart });
        flush();
    });

    // Heartbeat
    let isActive = true;
    ['mousemove', 'keydown', 'scroll', 'click', 'touchstart'].forEach(e =>
        document.addEventListener(e, () => { isActive = true; }, { passive: true })
    );
    setInterval(() => {
        if (isActive) {
            push('heartbeat', { duration: Date.now() - sessionStart });
            isActive = false;
        }
    }, HEARTBEAT_INTERVAL);


    const GENERIC_LABELS = new Set([
        'back', 'go back', 'goback', 'return', 'go home', 'home',
        'next', 'previous', 'prev', 'continue', 'proceed', 'skip',
        'ok', 'okay', 'yes', 'no', 'cancel', 'close', 'dismiss', 'done',
        'x', 'more', 'less', 'see more', 'see less', 'show more', 'show less',
        'view more', 'view all', 'see all', 'read more', 'learn more',
        'click', 'click here', 'here', 'tap here', 'submit', 'button', 'link',
        'open', 'toggle', 'menu', 'open menu', 'close menu', 'toggle menu',
        'toggle navigation', 'expand', 'collapse', 'loading', 'icon', 'image',
        'svg', 'untitled', 'undefined', 'null', 'true', 'false', 'nan',
    ]);
    (script?.getAttribute('data-ignore-labels') || '')
        .split(',').map(s => normaliseForCompare(s)).filter(Boolean)
        .forEach(s => GENERIC_LABELS.add(s));


    const JUNK_HANDLER = /^(bound\b.*|anonymous|handler|click handler|click|on click|onclick|callback|cb|fn|func|function|noop|listener|event|e|handle|handle click|handle submit|submit|default|wrapper|proxy|invoker|t|n|r|i|o|a)$/i;


    const ICON_SELECTOR = [
        'svg', 'img', 'picture', 'i', 'use', 'canvas', 'style', 'script', 'noscript',
        '[aria-hidden="true"]', '[role="img"]', '[role="presentation"]',
        '.material-icons', '.material-icons-outlined', '.material-icons-round',
        '.material-symbols-outlined', '.material-symbols-rounded',
        '[class*="icon"]', '[class*="Icon"]', '[class^="fa-"]', '[class*=" fa-"]',
        '[class*="glyphicon"]', '[class^="bi-"]', '[class*=" bi-"]',
    ].join(',');

    function normaliseForCompare(s) {
        return String(s || '')
            .toLowerCase()
            .replace(/[←-⇿➔-➿⬀-⯿←→↑↓‹›«»<>×✕✖︎]/g, ' ')
            .replace(/[^\p{L}\p{N}\s]/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

  
    function cleanText(s) {
        if (s == null) return '';
        return String(s)
            .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
            .replace(/\s+/g, ' ')
            .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}).!?]+$/gu, '')
            .trim();
    }

    // Words that on their own are almost always class names, not labels
    const CSS_WORDS = new Set(['btn', 'button', 'icon', 'ico', 'wrapper', 'container', 'flex', 'grid', 'row', 'col',
        'card', 'item', 'active', 'primary', 'secondary', 'outline', 'ghost', 'xs', 'sm', 'md', 'lg', 'xl',
        'clearfix', 'pull', 'float', 'hidden', 'block', 'inline', 'nav', 'navbar', 'dropdown', 'toggle']);

    function looksLikeCssOrIconToken(word) {
        return (
            CSS_WORDS.has(word.toLowerCase()) ||
            /^[a-z0-9]+([-_][a-z0-9]+)+$/i.test(word) ||               
            /^(css|sc|jsx|svelte|emotion|tw|mui|chakra|ant|el|v|ng)[-_]/i.test(word) || 
            /[:[\]]/.test(word) ||                                    
            /^[a-z]+[A-Z0-9][a-zA-Z0-9]*_[a-zA-Z0-9]{4,}$/.test(word) || 
            /^(?=.*\d)[a-z0-9]{6,}$/i.test(word)                         
        );
    }

    function isMeaningfulLabel(raw) {
        const text = cleanText(raw);
        if (!text) return false;
        if (text.length < 2 || text.length > 60) return false;
        if (text.split(' ').length > 8) return false;       
        if (!/\p{L}/u.test(text)) return false;             
        if (/^(https?:|www\.|\/|#|javascript:)/i.test(text)) return false; // urls

        const norm = normaliseForCompare(text);
        if (!norm || GENERIC_LABELS.has(norm)) return false;
        if (JUNK_HANDLER.test(norm)) return false;

        const words = text.split(' ');
        if (words.every(looksLikeCssOrIconToken)) return false;

        return true;
    }

   
    function getVisibleText(el) {
        let clone;
        try {
            clone = el.cloneNode(true);
            clone.querySelectorAll(ICON_SELECTOR).forEach(n => n.remove());
        } catch (_) {
            return '';
        }
        return cleanText(clone.textContent);
    }

    function textOfIds(ids) {
        if (!ids) return '';
        return ids.split(/\s+/)
            .map(id => document.getElementById(id))
            .filter(Boolean)
            .map(n => getVisibleText(n))
            .join(' ');
    }

    function getLabelForField(el) {
        if (el.id) {
            try {
                const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
                if (lbl) return getVisibleText(lbl);
            } catch (_) { }
        }
        const wrapping = el.closest('label');
        if (wrapping) return getVisibleText(wrapping);
        return '';
    }

    function humaniseIdentifier(s) {
        if (!s) return '';
        return camelToWords(String(s).replace(/[-_.]+/g, ' '));
    }

    function camelToWords(name) {
        return String(name)
            .replace(/^bound\s+/i, '')
            .replace(/^(handle|on|_+)(?=[A-Z_\s]|$)/, '')
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
            .replace(/[_$]+/g, ' ')
            .toLowerCase()
            .replace(/\s+/g, ' ')
            .trim();
    }

    function capitalise(s) {
        return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
    }

   
    function getHandlerName(el) {
        const candidates = [];

        // React
        const fiberKey = Object.keys(el).find(k =>
            k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance') || k.startsWith('__reactProps')
        );
        if (fiberKey) {
            if (fiberKey.startsWith('__reactProps')) {
                candidates.push(el[fiberKey]?.onClick?.name);
            } else {
                let fiber = el[fiberKey];
                let depth = 0;
                while (fiber && depth < 3) { 
                    const props = fiber.memoizedProps || fiber.pendingProps;
                    const handler = props?.onClick || props?.onMouseDown || props?.onPointerDown;
                    if (typeof handler === 'function') { candidates.push(handler.name); break; }
                    fiber = fiber.return;
                    depth++;
                }
            }
        }

     
        const vueProps = el.__vnode?.props;
        if (typeof vueProps?.onClick === 'function') candidates.push(vueProps.onClick.name);

      
        if (typeof el.onclick === 'function') candidates.push(el.onclick.name);
        const attr = el.getAttribute('onclick');
        if (attr) candidates.push(attr.match(/^\s*([a-zA-Z_$][\w$]*)\s*\(/)?.[1]);

      
        candidates.push(findRecordedHandlerName(el));

        for (const c of candidates) {
            if (!c) continue;
            const words = camelToWords(c);
            if (words.length > 2 && isMeaningfulLabel(words)) return capitalise(words);
        }
        return null;
    }

   
    function getFeatureName(el) {
        const tag = el.tagName.toLowerCase();
        const candidates = [
          
            el.getAttribute('data-track'),
            el.getAttribute('data-feature'),
          
            el.getAttribute('aria-label'),
            textOfIds(el.getAttribute('aria-labelledby')),
     
            (tag === 'input') ? el.value : getVisibleText(el),
            // 4. Other descriptive attributes
            el.getAttribute('title'),
            (tag === 'input' || tag === 'select' || tag === 'textarea') ? getLabelForField(el) : '',
            el.querySelector?.('img[alt]')?.getAttribute('alt'),
        ];

        for (const c of candidates) {
            if (isMeaningfulLabel(c)) return cleanText(c);
        }

    
        return getHandlerName(el);
    }


    function getFeatureSection(el) {
        const region = el.closest('dialog, [role="dialog"], form, section, nav, aside, header, footer, [role="region"], [role="tabpanel"]');
        if (!region) return null;
        const candidates = [
            region.getAttribute('aria-label'),
            textOfIds(region.getAttribute('aria-labelledby')),
            region.querySelector('h1, h2, h3, h4, legend') && getVisibleText(region.querySelector('h1, h2, h3, h4, legend')),
        ];
        for (const c of candidates) {
            if (isMeaningfulLabel(c)) return cleanText(c);
        }
        return null;
    }


    function normalisePath(path) {
        return path
            .split('/')
            .map(seg => (/^\d+$/.test(seg) || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(seg) || /^[0-9a-f]{16,}$/i.test(seg)) ? ':id' : seg)
            .join('/');
    }

 
    function getFeatureKey(featureName, path) {
        const raw = `${projectKey}|${normalisePath(path)}|${featureName.toLowerCase()}`;
        let hash = 5381;
        for (let i = 0; i < raw.length; i++) {
            hash = ((hash << 5) + hash) + raw.charCodeAt(i);
            hash |= 0;
        }
        return 'feat_' + (hash >>> 0).toString(16).padStart(8, '0');
    }

    function isNavigationFnString(fnStr) {
        return /(?:navigate|window\.location|document\.location|location\.href|location\.pathname|location\.assign|location\.replace|router\.(?:push|replace|go)|history\.(?:push|replace|back|go)|useNavigate|\$router\.(?:push|replace|go|back)|this\.router\.navigate)\b/.test(fnStr);
    }

    function isNavigationClick(el) {
        const anchor = el.closest('a[href]');
        if (anchor) {
            const href = anchor.getAttribute('href');
            if (href && !href.startsWith('#') && !href.startsWith('javascript')) return true;
        }

        const fiberKey = Object.keys(el).find(k =>
            k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance')
        );
        if (fiberKey) {
            let fiber = el[fiberKey];
            let depth = 0;
            while (fiber && depth < 3) {
                const props = fiber.memoizedProps || fiber.pendingProps;
                if (typeof props?.onClick === 'function') {
                    if (isNavigationFnString(props.onClick.toString())) return true;
                    break;
                }
                fiber = fiber.return;
                depth++;
            }
        }

        const vueClick = el.__vnode?.props?.onClick;
        if (typeof vueClick === 'function' && isNavigationFnString(vueClick.toString())) return true;

        if (el.getAttribute('data-navigate') || el.getAttribute('data-route')) return true;

        return false;
    }


  
    const __listenerStore = new WeakMap();

    function recordListener(target, type, handler) {
        if (typeof handler !== 'function' || !/click|mousedown|pointerdown/.test(type)) return;
        const existing = __listenerStore.get(target) || [];
        existing.push({ type, handler, name: handler.name || null });
        __listenerStore.set(target, existing);
    }

    const __origAddEventListener = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, handler, options) {
        try { recordListener(this, type, handler); } catch (e) { }
        return __origAddEventListener.call(this, type, handler, options);
    };

    const __origRemoveEventListener = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.removeEventListener = function (type, handler, options) {
        try {
            const existing = __listenerStore.get(this);
            if (existing && handler) {
                for (let i = existing.length - 1; i >= 0; i--) {
                    if (existing[i].handler === handler && existing[i].type === type) existing.splice(i, 1);
                }
                if (!existing.length) __listenerStore.delete(this);
            }
        } catch (e) { }
        return __origRemoveEventListener.call(this, type, handler, options);
    };

    try {
        if (window.jQuery) {
            const _$on = jQuery.fn.on;
            jQuery.fn.on = function (...args) {
                try {
                    const types = typeof args[0] === 'string' ? args[0].split(/\s+/) : [];
                    const handler = args[args.length - 1];
                    this.each(function () { types.forEach(t => recordListener(this, t, handler)); });
                } catch (e) { }
                return _$on.apply(this, args);
            };
        }
    } catch (e) { }

    function findRecordedHandlerName(el) {
        let node = el;
        let depth = 0;
        while (node && node !== document.body && depth < 3) {
            const rec = __listenerStore.get(node);
            const named = rec?.find(r => r.name);
            if (named) return named.name;
            node = node.parentElement;
            depth++;
        }
        return null;
    }


    //  Click Tracking
    const CLICKABLE = [
        '[data-track]', '[data-feature]',
        'button', '[role="button"]', '[role="menuitem"]', '[role="tab"]',
        '[role="switch"]', '[role="checkbox"]', '[role="option"]',
        'input[type="button"]', 'input[type="submit"]', 'input[type="checkbox"]',
        'input[type="radio"]', 'summary', 'a:not([href])', 'a[href^="#"]',
    ].join(',');

    document.addEventListener('click', function (e) {
        // Click target might be an svg/path/span inside a button —
        // walk up to the real interactive element
        const el = e.target instanceof Element ? e.target.closest(CLICKABLE) : null;
        if (!el) return;
        if (el.closest('[data-track-ignore]')) return;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return;
        if (isNavigationClick(el)) return;

        const urlBefore = location.href;

        setTimeout(() => {
            // The click navigated → it's captured as a page_view instead
            if (location.href !== urlBefore) return;

            const feature_name = getFeatureName(el);
            if (!feature_name) {
                log('Skipped click — no meaningful name. Add data-track="Feature name" to:', el);
                return;
            }

            const id = el.id && isMeaningfulLabel(humaniseIdentifier(el.id)) ? el.id : null;

            push('feature_click', {
                feature_key: getFeatureKey(feature_name, location.pathname),
                feature_name,
                feature_section: getFeatureSection(el),
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute('role') || null,
                element_id: id,
            });
        }, 150);

    }, true);


    //  Input Tracking
    // Records WHICH field was used — never what was typed (privacy).
    const SKIP_INPUT_TYPES = new Set(['password', 'hidden', 'button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image']);

    document.addEventListener('change', (e) => {
        const target = e.target;
        if (!(target instanceof Element)) return;
        const tag = target.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return;
        if (tag === 'INPUT' && SKIP_INPUT_TYPES.has((target.type || '').toLowerCase())) return;
        if (target.closest('[data-track-ignore]')) return;

        const candidates = [
            target.getAttribute('data-track'),
            target.getAttribute('aria-label'),
            textOfIds(target.getAttribute('aria-labelledby')),
            getLabelForField(target),
            target.getAttribute('placeholder'),
            humaniseIdentifier(target.getAttribute('name')),
        ];
        const field_name = candidates.find(isMeaningfulLabel);
        if (!field_name) return;

        const name = capitalise(cleanText(field_name));
        push('input_change', {
            feature_key: getFeatureKey(`field:${name}`, location.pathname),
            field_name: name,
            field_type: tag === 'INPUT' ? (target.type || 'text') : tag.toLowerCase(),
            feature_section: getFeatureSection(target),
            has_value: !!target.value,
        });
    }, true);


    // Scroll Depth — report each 25% milestone once
    const scrollMilestones = new Set();
    window.addEventListener('scroll', function () {
        const scrollable = document.documentElement.scrollHeight - window.innerHeight;
        if (scrollable <= 0) return;
        const scrolled = Math.min(100, Math.round((window.scrollY / scrollable) * 100));
        [25, 50, 75, 100].forEach(m => {
            if (scrolled >= m && !scrollMilestones.has(m)) {
                scrollMilestones.add(m);
                push('scroll_depth', { depth: m });
            }
        });
    }, { passive: true });


    //  Engagement Time
    let engageStart = Date.now();
    let totalEngaged = 0;
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            totalEngaged += Date.now() - engageStart;
            push('engagement_time', { duration: totalEngaged });
        } else {
            engageStart = Date.now();
        }
    });


    window.vnow = {
        track(eventName, props = {}) { push('custom', { eventName, ...props }); },
        identify(userId, traits = {}) {
            push('identify', { userId, traits });
            localStorage.setItem('_vnow_uid', userId);
        },
        ignoreLabels(labels = []) {
            labels.forEach(l => { const n = normaliseForCompare(l); if (n) GENERIC_LABELS.add(n); });
        },
        flush,
    };

    log('SDK loaded ✓ project_key:', projectKey.slice(0, 8) + '...');
})();
