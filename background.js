// BinusMaya PPT Downloader - Background Script

chrome.runtime.onInstalled.addListener(() => {
    console.log('BinusMaya PPT Downloader extension installed');
});

// Global stop flag used to request early cancellation of extraction
globalThis.__bimay_stopRequested = false;
// Running state for popup to query
globalThis.__bimay_isRunning = false;
globalThis.__bimay_currentSemester = null;

// Safe broadcast helper (wrap sendMessage to avoid uncaught errors when no receiver)
function safeBroadcast(msg) {
    try {
        const result = chrome.runtime.sendMessage(msg);
        // If a promise is returned (MV3), swallow any rejection to avoid uncaught promise errors
        if (result && typeof result.then === 'function') {
            result.catch(() => {});
        }
    } catch (e) {
        // ignore synchronous errors (older runtimes)
    }
}

// Handle messages between popup and content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Forward messages from content script to popup
    if (message.action === 'updateProgress' || 
        message.action === 'extractionComplete' || 
        message.action === 'extractionError') {
        // Broadcast to all extension contexts (popup)
        safeBroadcast(message);
    }
    // Handle stop request from popup
    if (message.action === 'stopExtraction') {
        try {
            globalThis.__bimay_stopRequested = true;
            safeBroadcast({ action: 'extractionStopped', message: 'Stop requested' });
        } catch (e) {
            console.warn('Failed to set stop flag', e && e.message);
        }
    }

    // Popup may query running status when opened
    if (message.action === 'queryExtractionStatus') {
        sendResponse({ running: !!globalThis.__bimay_isRunning, semester: globalThis.__bimay_currentSemester });
        return true;
    }

    return true;
});

// Handle startDownloadFromJson request
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'startDownloadFromJson') {
        const data = message.data;
        (async () => {
                try {
                    if (!data || !data.semester || !data.coursesByTab) {
                        safeBroadcast({ action: 'downloadError', message: 'JSON tidak valid' });
                        return;
                    }

                globalThis.__bimay_stopRequested = false;
                globalThis.__bimay_isRunning = true;
                globalThis.__bimay_currentSemester = data.semester;

                // Open or reuse a background tab for navigation
                const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
                const useTabId = (tabs && tabs[0]) ? tabs[0].id : null;

                const tabTypes = Object.keys(data.coursesByTab || {});
                for (let tIdx = 0; tIdx < tabTypes.length; tIdx++) {
                    const tabType = tabTypes[tIdx];
                    const courses = data.coursesByTab[tabType] || [];
                    for (let cIdx = 0; cIdx < courses.length; cIdx++) {
                        const course = courses[cIdx];
                        if (globalThis.__bimay_stopRequested) {
                            safeBroadcast({ action: 'downloadStopped', message: 'Download dibatalkan' });
                            globalThis.__bimay_isRunning = false;
                            globalThis.__bimay_stopRequested = false;
                            return;
                        }

                        const sessionsArr = course.sessions || [];
                        for (let sIdx = 0; sIdx < sessionsArr.length; sIdx++) {
                            const session = sessionsArr[sIdx];
                            if (globalThis.__bimay_stopRequested) break;
                            try {
                                // Broadcast precise progress: tab, course index, session index (download pane)
                                safeBroadcast({ action: 'downloadProgress', message: `Tab ${tabType} — Course ${cIdx + 1}/${courses.length}: ${course.name} — Session ${sIdx + 1}/${sessionsArr.length}: ${session.name}` });
                                // Navigate tab to session url
                                if (useTabId) await chrome.tabs.update(useTabId, { url: session.url });

                                // wait for load
                                await new Promise((resolve, reject) => {
                                    const timeout = setTimeout(() => reject(new Error('Timeout load session')), 10000);
                                    const listener = (updatedTabId, changeInfo) => {
                                        if (updatedTabId === useTabId && changeInfo.status === 'complete') {
                                            chrome.tabs.onUpdated.removeListener(listener);
                                            clearTimeout(timeout);
                                            resolve();
                                        }
                                    };
                                    chrome.tabs.onUpdated.addListener(listener);
                                }).catch(() => {});

                                    // Wait for session resource DOM to appear (dynamic loading)
                                    try {
                                        safeBroadcast({ action: 'updateProgress', status: 'debug', message: 'Menunggu elemen resource muncul...' });
                                        const waitRes = await chrome.scripting.executeScript({
                                            target: { tabId: useTabId },
                                            func: () => {
                                                return new Promise(resolve => {
                                                    const selector = 'li.activity-item-lms, .activity-item-lms, [data-rbd-draggable-id]';
                                                    const start = Date.now();
                                                    function check() {
                                                        try {
                                                            // If content helper is already present and returns items, treat as ready
                                                            if (window.__binus_listSessionResources && typeof window.__binus_listSessionResources === 'function') {
                                                                try {
                                                                    const arr = window.__binus_listSessionResources();
                                                                    if (arr && arr.length > 0) return resolve(true);
                                                                } catch (e) {}
                                                            }
                                                            if (document.querySelector(selector)) return resolve(true);
                                                        } catch (e) {
                                                            // ignore DOM access errors
                                                        }
                                                        if (Date.now() - start > 10000) return resolve(false);
                                                        setTimeout(check, 250);
                                                    }
                                                    check();
                                                });
                                            }
                                        });
                                        const ready = !!(waitRes && waitRes[0] && waitRes[0].result);
                                        safeBroadcast({ action: 'updateProgress', status: 'debug', message: `Resource-ready=${ready}` });
                                    } catch (e) {
                                        safeBroadcast({ action: 'updateProgress', status: 'debug', message: `Wait-for-resources error: ${e && e.message}` });
                                    }

                                // Ensure content helper exists
                                try {
                                    await chrome.scripting.executeScript({ target: { tabId: useTabId }, files: ['content.js'] });
                                } catch (e) {}
                                // Inject page interceptor to capture API JSON responses if not already present
                                try {
                                    await chrome.scripting.executeScript({
                                        target: { tabId: useTabId },
                                        func: () => {
                                            if (window.__binus_pageInterceptorInstalled) return true;
                                            window.__binus_pageInterceptorInstalled = true;
                                            (function() {
                                                const origFetch = window.fetch;
                                                window.fetch = function(input, init) {
                                                    return origFetch.apply(this, arguments).then(async res => {
                                                        try {
                                                            const url = (typeof input === 'string') ? input : (input && input.url);
                                                            if (url && url.includes('/ClassSession/') && url.includes('/Session/Resource/')) {
                                                                // clone and get JSON
                                                                const clone = res.clone();
                                                                clone.json().then(j => {
                                                                    window.postMessage({ __binus_intercept: true, payload: { url, json: j } }, '*');
                                                                }).catch(()=>{});
                                                            }
                                                        } catch (e) {}
                                                        return res;
                                                    });
                                                };
                                                // XHR hook
                                                const origXhrOpen = XMLHttpRequest.prototype.open;
                                                const origXhrSend = XMLHttpRequest.prototype.send;
                                                XMLHttpRequest.prototype.open = function() {
                                                    this.__binus_xhr_url = arguments[1];
                                                    return origXhrOpen.apply(this, arguments);
                                                };
                                                XMLHttpRequest.prototype.send = function() {
                                                    const xhr = this;
                                                    const url = xhr.__binus_xhr_url || '';
                                                    this.addEventListener('load', function() {
                                                        try {
                                                            if (url && url.includes('/ClassSession/') && url.includes('/Session/Resource/')) {
                                                                try {
                                                                    const ct = xhr.getResponseHeader('Content-Type') || '';
                                                                    let json = null;
                                                                    try { json = JSON.parse(xhr.responseText); } catch(e){}
                                                                    window.postMessage({ __binus_intercept: true, payload: { url, json, contentType: ct } }, '*');
                                                                } catch(e){}
                                                            }
                                                        } catch(e){}
                                                    });
                                                    return origXhrSend.apply(this, arguments);
                                                };
                                            })();
                                            return true;
                                        }
                                    });
                                } catch (e) {}

                                // Ask page for resources
                                const res = await chrome.scripting.executeScript({ target: { tabId: useTabId }, func: () => { return window.__binus_listSessionResources ? window.__binus_listSessionResources() : null; } });
                                const resources = (res && res[0] && res[0].result) ? res[0].result : [];

                                const pptResources = resources.filter(r => r && r.isPpt && r.id);
                                for (const ppt of pptResources) {
                                    if (globalThis.__bimay_stopRequested) break;
                                    try {
                                        const sessionId = session.id;
                                        const pptId = ppt.id;

                                        // install a one-time listener for intercepted response
                                        const intercepted = await new Promise(resolve => {
                                            let resolved = false;
                                            const cleanup = () => {
                                                try { chrome.runtime.onMessage.removeListener(onMsg); } catch(e){}
                                                try { chrome.downloads.onCreated.removeListener(onDownload); } catch(e){}
                                                try { clearTimeout(fallbackT); } catch(e){}
                                            };

                                            const onMsg = (msg, sender) => {
                                                try {
                                                    if (msg && msg.action === 'interceptedResource' && msg.payload && msg.payload.url && msg.payload.url.includes(sessionId) && msg.payload.url.includes(pptId)) {
                                                        if (resolved) return;
                                                        resolved = true;
                                                        cleanup();
                                                        resolve({ type: 'intercept', payload: msg.payload });
                                                    }
                                                } catch (e) {}
                                            };
                                            chrome.runtime.onMessage.addListener(onMsg);

                                            const onDownload = (downloadItem) => {
                                                try {
                                                    if (resolved) return;
                                                    // Treat any new download started shortly after click as the expected download
                                                    resolved = true;
                                                    cleanup();
                                                    resolve({ type: 'downloadCreated', item: downloadItem });
                                                } catch (e) {}
                                            };
                                            chrome.downloads.onCreated.addListener(onDownload);

                                            // trigger a click on the resource element in page context
                                            chrome.scripting.executeScript({ target: { tabId: useTabId }, func: (rid) => { return window.__binus_clickResource ? window.__binus_clickResource(rid) : false; }, args: [ppt.id] }).catch(() => {});

                                            // Inform UI that we triggered the click so it doesn't look stalled
                                            try { safeBroadcast({ action: 'downloadProgress', message: `Klik resource ${ppt.id}` }); } catch (e) {}

                                            // fallback timeout: shorter to avoid long idle waits when interception isn't coming
                                            const fallbackT = setTimeout(() => {
                                                try {
                                                    if (resolved) return;
                                                    resolved = true;
                                                    cleanup();
                                                    resolve(null);
                                                } catch (e) {}
                                            }, 700);
                                        });

                                        // if intercepted payload contains json.url (blob SAS URL), download it
                                        if (intercepted && intercepted.type === 'intercept' && intercepted.payload && intercepted.payload.json && intercepted.payload.json.url) {
                                            const resourceJson = intercepted.payload.json;
                                            const blobUrl = resourceJson.url;
                                            const safe = (s) => (s || '').replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
                                            const semesterFolder = `semester-${safe(data.semester)}`;
                                            const typeFolder = safe(tabType || 'unknown');
                                            const courseFolder = safe(course.name || course.id || 'course');
                                            const baseName = safe(`${session.name || 'session'} - ${resourceJson.name || ppt.title || ppt.id}`) || ppt.id;
                                            const filename = `${semesterFolder}/${typeFolder}/${courseFolder}/${baseName}${(blobUrl.toLowerCase().endsWith('.pptx') ? '' : '.pptx')}`;
                                            await chrome.downloads.download({ url: blobUrl, filename: filename, saveAs: false }).catch((e) => {
                                                safeBroadcast({ action: 'downloadError', message: `Gagal download ${filename}: ${e && e.message}` });
                                            });
                                            safeBroadcast({ action: 'downloaded', message: `Downloaded: ${filename}` });
                                        } else if (intercepted && intercepted.type === 'downloadCreated' && intercepted.item) {
                                            // A download was created by the page (not via extension). Report it as downloaded.
                                            const di = intercepted.item;
                                            const name = di.filename || (di.url ? di.url.split('/').pop() : 'download');
                                            safeBroadcast({ action: 'downloaded', message: `Detected page download: ${name}` });
                                        } else {
                                            // No interception and no download detected — report as informational only
                                            safeBroadcast({ action: 'downloadProgress', message: `Intercept tidak diterima untuk session=${sessionId} resource=${pptId}; tidak ada download terdeteksi.` });
                                        }

                                        // small delay between downloads
                                        await new Promise(r => setTimeout(r, 600));
                                    } catch (e) {
                                        safeBroadcast({ action: 'updateProgress', status: 'downloadError', message: String(e && e.message) });
                                    }
                                }
                            } catch (e) {
                                safeBroadcast({ action: 'updateProgress', status: 'downloadError', message: `Error processing session ${session && session.name}: ${e && e.message}` });
                            }
                        }
                    }
                }

                globalThis.__bimay_isRunning = false;
                safeBroadcast({ action: 'downloadComplete', message: 'Download selesai' });
            } catch (e) {
                globalThis.__bimay_isRunning = false;
                safeBroadcast({ action: 'downloadError', message: String(e && e.message) });
            }
        })();
        sendResponse({ success: true });
        return true;
    }
});

// Optional: Add context menu for quick access
chrome.contextMenus.create({
    id: "binusmaya-extractor",
    title: "Extract BinusMaya Data",
    contexts: ["page"],
    documentUrlPatterns: ["https://lms.binus.ac.id/*"]
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === "binusmaya-extractor") {
        // Open popup or perform action
        chrome.action.openPopup();
    }
});

// Orchestrate extraction when requested by popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'startExtractionFromPopup') {
        const tabId = message.tabId;
        const semester = message.semester;

    

    (async () => {
            try {
        // Reset stop flag and tell popup we're starting
        globalThis.__bimay_stopRequested = false;
        globalThis.__bimay_isRunning = true;
        globalThis.__bimay_currentSemester = semester;
        // Tell popup we're starting
        safeBroadcast({ action: 'updateProgress', status: 'Memulai ekstraksi data', message: `Memproses Semester ${semester}` });

                // Navigate the tab to the semester base URL and wait for it to finish loading
                const semesterBaseUrls = {
                    1: 'https://lms.binus.ac.id/lms/course/2310',
                    2: 'https://lms.binus.ac.id/lms/course/2320',
                    3: 'https://lms.binus.ac.id/lms/course/2410',
                    4: 'https://lms.binus.ac.id/lms/course/2420',
                    5: 'https://lms.binus.ac.id/lms/course/2510',
                    6: 'https://lms.binus.ac.id/lms/course/2520'
                };

                const baseUrl = semesterBaseUrls[semester];
                if (!baseUrl) {
                    safeBroadcast({ action: 'extractionError', error: 'Semester tidak dikenali' });
                    return;
                }

                await chrome.tabs.update(tabId, { url: baseUrl });

                // Wait for tab to complete loading
                await new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => reject(new Error('Timeout menunggu tab load')), 15000);
                    const listener = (updatedTabId, changeInfo) => {
                        if (updatedTabId === tabId && changeInfo.status === 'complete') {
                            chrome.tabs.onUpdated.removeListener(listener);
                            clearTimeout(timeout);
                            resolve();
                        }
                    };
                    chrome.tabs.onUpdated.addListener(listener);
                });

                // Now read available tabs from the page without navigating
                let detectResult = await chrome.scripting.executeScript({
                    target: { tabId: tabId },
                    func: () => {
                        return window.__binus_readAvailableTabs ? window.__binus_readAvailableTabs() : null;
                    }
                });

                let availableTabs = null;
                    try {
                        if (detectResult && detectResult[0]) {
                            safeBroadcast({ action: 'updateProgress', status: 'Debug: initial detect result', message: `detectResult present: ${typeof detectResult[0].result}` });
                        } else {
                            safeBroadcast({ action: 'updateProgress', status: 'Debug: initial detect result', message: `detectResult missing or empty` });
                        }
                        if (detectResult && detectResult[0] && detectResult[0].result) {
                            availableTabs = detectResult[0].result;
                        }
                    } catch (e) {
                        safeBroadcast({ action: 'updateProgress', status: 'Debug: detect parsing error', message: e.message });
                }

                // If content wrappers are not present (e.g., content script didn't auto-inject), try programmatic injection and retry
                if (!availableTabs || availableTabs.length === 0) {
                    try {
                        await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ['content.js'] });

                        // Small delay to allow the injected script to initialize
                        await new Promise(r => setTimeout(r, 800));

                        safeBroadcast({ action: 'updateProgress', status: 'Debug', message: 'content.js injected, retrying detect' });

                        const retry = await chrome.scripting.executeScript({
                            target: { tabId: tabId },
                            func: () => {
                                return window.__binus_readAvailableTabs ? window.__binus_readAvailableTabs() : null;
                            }
                        });

                        if (retry && retry[0]) {
                            try {
                                safeBroadcast({ action: 'updateProgress', status: 'Debug: retry result', message: `retry present: ${typeof retry[0].result}` });
                            } catch (e) {}
                            if (retry[0].result) availableTabs = retry[0].result;
                        }
                    } catch (injErr) {
                        safeBroadcast({ action: 'extractionError', error: `Gagal meng-inject content script: ${injErr.message}` });
                        return;
                    }
                }

                if (!availableTabs || availableTabs.length === 0) {
                    safeBroadcast({ action: 'extractionError', error: 'Gagal mendeteksi tab pada halaman. Pastikan content script ter-inject.' });
                    return;
                }

                // Iterate tabs and for each tab instruct content script to extract courses
                const allCoursesByTab = {};

                // If stop requested before starting, abort
                if (globalThis.__bimay_stopRequested) {
                    safeBroadcast({ action: 'extractionStopped', message: 'Ekstraksi dibatalkan sebelum mulai' });
                    globalThis.__bimay_stopRequested = false;
                    return;
                }

                for (const tabType of availableTabs) {
                    if (globalThis.__bimay_stopRequested) {
                        safeBroadcast({ action: 'extractionStopped', message: 'Ekstraksi dibatalkan saat iterasi tab' });
                        globalThis.__bimay_stopRequested = false;
                        return;
                    }
                    // Click the tab and extract courses (no navigation)
                    const res = await chrome.scripting.executeScript({
                        target: { tabId: tabId },
                        func: (tabName) => {
                            return window.__binus_clickTabAndExtractCourses ? window.__binus_clickTabAndExtractCourses(tabName) : [];
                        },
                        args: [tabType]
                    });

                    const courses = (res && res[0] && res[0].result) ? res[0].result : [];
                    allCoursesByTab[tabType] = courses;

                    safeBroadcast({ action: 'updateProgress', status: `Mengekstrak courses dari tab ${tabType}`, message: `Ditemukan ${courses.length} mata kuliah di tab ${tabType}` });
                }

                // For each course, navigate to its page and extract sessions
                for (const tabType of Object.keys(allCoursesByTab)) {
                    const courses = allCoursesByTab[tabType] || [];
                    for (let i = 0; i < courses.length; i++) {
                        if (globalThis.__bimay_stopRequested) {
                            safeBroadcast({ action: 'extractionStopped', message: 'Ekstraksi dibatalkan selama proses course' });
                            // Try to clear any applied zoom on the page
                            try {
                                await chrome.scripting.executeScript({ target: { tabId: tabId }, func: () => { return window.__binus_clearSessionZoom ? window.__binus_clearSessionZoom() : null; } });
                            } catch (e) {}
                            globalThis.__bimay_stopRequested = false;
                            return;
                        }
                        const course = courses[i];
                        try {
                            safeBroadcast({ action: 'updateProgress', status: `Mengekstrak sesi ${tabType} (${i + 1}/${courses.length})`, message: `Membuka course: ${course.name}` });

                            // Navigate to course page
                            await chrome.tabs.update(tabId, { url: course.url });

                            // Wait for page load
                            await new Promise((resolve, reject) => {
                                const timeout = setTimeout(() => reject(new Error('Timeout menunggu course page load')), 15000);
                                const listener = (updatedTabId, changeInfo) => {
                                    if (updatedTabId === tabId && changeInfo.status === 'complete') {
                                        chrome.tabs.onUpdated.removeListener(listener);
                                        clearTimeout(timeout);
                                        resolve();
                                    }
                                };
                                chrome.tabs.onUpdated.addListener(listener);
                            });

                            // Apply zoom only after session elements are present to avoid early zoom errors
                            try {
                                const found = await chrome.scripting.executeScript({
                                    target: { tabId: tabId },
                                    func: () => {
                                        return new Promise(resolve => {
                                            const selector = '.C--tabs.type-4 .tab-item a[id^="tab-link-"]';
                                            const start = Date.now();
                                            function check() {
                                                try {
                                                    if (document.querySelector(selector)) return resolve(true);
                                                } catch (e) {
                                                    // ignore
                                                }
                                                if (Date.now() - start > 5000) return resolve(false);
                                                setTimeout(check, 200);
                                            }
                                            check();
                                        });
                                    }
                                });

                                const hasSessions = !!(found && found[0] && found[0].result);
                                safeBroadcast({ action: 'updateProgress', status: 'Debug: zoom check', message: `hasSessions=${hasSessions}` });

                                // Check whether the zoom wrapper is present on the page
                                try {
                                    const wrapperExistsRes = await chrome.scripting.executeScript({
                                        target: { tabId: tabId },
                                        func: () => { return !!window.__binus_applySessionZoom; }
                                    });
                                    const wrapperExists = !!(wrapperExistsRes && wrapperExistsRes[0] && wrapperExistsRes[0].result);
                                    safeBroadcast({ action: 'updateProgress', status: 'Debug: wrapperExists', message: `wrapperExists=${wrapperExists}` });
                                } catch (e) {
                                    safeBroadcast({ action: 'updateProgress', status: 'Debug: wrapperExists', message: `error checking wrapper: ${e && e.message}` });
                                }
                                if (hasSessions) {
                                    // apply zoom via wrapper; if wrapper missing, inject content.js and retry once
                                    let applied = false;
                                    try {
                                        const zr = await chrome.scripting.executeScript({ target: { tabId: tabId }, func: () => { return window.__binus_applySessionZoom ? window.__binus_applySessionZoom('25%') : null; } });
                                        applied = !!(zr && zr[0] && zr[0].result);
                                    } catch (e) {
                                        applied = false;
                                    }
                                    if (!applied) {
                                        try {
                                            await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ['content.js'] });
                                            await new Promise(r => setTimeout(r, 300));
                                        } catch (injErr) {}

                                        try {
                                            const zr2 = await chrome.scripting.executeScript({ target: { tabId: tabId }, func: () => { return window.__binus_applySessionZoom ? window.__binus_applySessionZoom('25%') : null; } });
                                            applied = !!(zr2 && zr2[0] && zr2[0].result);
                                        } catch (e) { applied = false; }
                                    }
                                    // If still not applied, attempt direct DOM zoom as a last resort
                                    if (!applied) {
                                        try {
                                            const domZoom = await chrome.scripting.executeScript({
                                                target: { tabId: tabId },
                                                func: () => {
                                                    try {
                                                        document.body.style.zoom = '25%';
                                                        return true;
                                                    } catch (e) { return false; }
                                                }
                                            });
                                            applied = !!(domZoom && domZoom[0] && domZoom[0].result);
                                            safeBroadcast({ action: 'updateProgress', status: 'Debug: zoom fallback', message: `domZoomApplied=${applied}` });
                                        } catch (e) {
                                            safeBroadcast({ action: 'updateProgress', status: 'Debug: zoom fallback error', message: String(e && e.message) });
                                        }
                                    }

                                    safeBroadcast({ action: 'updateProgress', status: 'Debug: zoom result', message: `zoomApplied=${applied}` });
                                    if (applied) {
                                        // give browser a moment to repaint so the zoom is visible
                                        safeBroadcast({ action: 'updateProgress', status: 'Debug: zoom wait', message: `waiting for repaint` });
                                        await new Promise(r => setTimeout(r, 600));
                                    }
                                }
                            } catch (e) {}

                            // Try to read sessions via wrapper
                            let sessionsRes = await chrome.scripting.executeScript({
                                target: { tabId: tabId },
                                func: () => {
                                    return window.__binus_readSessionsFromPage ? window.__binus_readSessionsFromPage() : null;
                                }
                            });

                            let sessions = [];
                            if (sessionsRes && sessionsRes[0] && sessionsRes[0].result) {
                                sessions = sessionsRes[0].result;
                            }

                            // If wrapper not present or returned null, try injecting content.js then retry
                            if ((!sessions || sessions.length === 0) && (!sessionsRes || !sessionsRes[0] || sessionsRes[0].result == null)) {
                                try {
                                    await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ['content.js'] });
                                    await new Promise(r => setTimeout(r, 800));
                                    const retrySessions = await chrome.scripting.executeScript({
                                        target: { tabId: tabId },
                                        func: () => {
                                            return window.__binus_readSessionsFromPage ? window.__binus_readSessionsFromPage() : null;
                                        }
                                    });
                                    if (retrySessions && retrySessions[0] && retrySessions[0].result) sessions = retrySessions[0].result;
                                } catch (injErr) {
                                    // ignore injection error for sessions and continue
                                }
                            }

                            course.sessions = sessions || [];
                            course.totalSessions = (course.sessions && course.sessions.length) || 0;

                                safeBroadcast({ action: 'updateProgress', status: `Sesi untuk ${course.name}`, message: `Ditemukan ${course.totalSessions} sesi` });

                                // Clear the zoom after reading sessions
                                try {
                                    await chrome.scripting.executeScript({
                                        target: { tabId: tabId },
                                        func: () => { return window.__binus_clearSessionZoom ? window.__binus_clearSessionZoom() : null; }
                                    });
                                } catch (e) {}

                            // small delay between course navigations
                            await new Promise(r => setTimeout(r, 500));
                        } catch (errCourse) {
                            safeBroadcast({ action: 'updateProgress', status: `Error memproses course ${course.name}`, message: errCourse.message, type: 'error' });
                        }
                    }
                }

                // Send complete with collected data
                globalThis.__bimay_stopRequested = false;
                safeBroadcast({ action: 'extractionComplete', data: { semester, coursesByTab: allCoursesByTab } });
            } catch (err) {
                globalThis.__bimay_stopRequested = false;
                safeBroadcast({ action: 'extractionError', error: err.message });
            }
        })();

        sendResponse({ success: true });
        return true;
    }
});