chrome.runtime.onInstalled.addListener(() => {
    console.log("BinusMaya PPT Downloader extension installed");
});

globalThis.__bimay_stopRequested = false;
globalThis.__bimay_isRunning = false;
globalThis.__bimay_currentSemester = null;
globalThis.__bimay_bearerToken = null;

function safeBroadcast(msg) {
    try {
        const result = chrome.runtime.sendMessage(msg);
        if (result && typeof result.then === "function") {
            result.catch(() => { });
        }
    } catch (e) { }
}

async function captureBearerToken(tabId) {
    return new Promise((resolve) => {
        let captured = false;
        const listener = (details) => {
            if (captured) return;
            if (
                details.url &&
                details.url.includes(
                    "apim-bm7-prod-web.azure-api.net/func-bm7-course-prod/AcademicPeriod/Student"
                )
            ) {
                const authHeader = details.requestHeaders?.find(
                    (h) => h.name.toLowerCase() === "authorization"
                );
                if (authHeader && authHeader.value) {
                    captured = true;
                    chrome.webRequest.onBeforeSendHeaders.removeListener(listener);
                    const token = authHeader.value.replace(/^Bearer\s+/i, "").trim();
                    globalThis.__bimay_bearerToken = token;
                    safeBroadcast({
                        action: "downloadProgress",
                        message: `Bearer token captured: ${token.substring(0, 20)}...`,
                    });
                    resolve(token);
                }
            }
        };

        chrome.webRequest.onBeforeSendHeaders.addListener(
            listener,
            { urls: ["https://apim-bm7-prod-web.azure-api.net/*"], tabId: tabId },
            ["requestHeaders"]
        );

        if (globalThis.__bimay_bearerToken) {
            chrome.webRequest.onBeforeSendHeaders.removeListener(listener);
            resolve(globalThis.__bimay_bearerToken);
            return;
        }

        setTimeout(() => {
            if (!captured) {
                chrome.webRequest.onBeforeSendHeaders.removeListener(listener);
                resolve(globalThis.__bimay_bearerToken || null);
            }
        }, 10000);
    });
}

function downloadWithWait(url, filename, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        let downloadId = null;
        const onChanged = (delta) => {
            try {
                if (!downloadId) return;
                if (delta.id !== downloadId) return;
                if (delta.state && delta.state.current === "complete") {
                    chrome.downloads.onChanged.removeListener(onChanged);
                    clearTimeout(timer);
                    resolve({ id: downloadId, filename: filename });
                }
                if (delta.state && delta.state.current === "interrupted") {
                    chrome.downloads.onChanged.removeListener(onChanged);
                    clearTimeout(timer);
                    reject(new Error("Download interrupted"));
                }
            } catch (e) { }
        };

        const timer = setTimeout(() => {
            try {
                if (downloadId) chrome.downloads.onChanged.removeListener(onChanged);
            } catch (e) { }
            reject(new Error("Download timeout"));
        }, timeoutMs);

        chrome.downloads.onChanged.addListener(onChanged);

        try {
            chrome.downloads.download(
                {
                    url: url,
                    filename: filename,
                    saveAs: false,
                },
                (id) => {
                    if (chrome.runtime.lastError) {
                        chrome.downloads.onChanged.removeListener(onChanged);
                        clearTimeout(timer);
                        reject(
                            new Error(
                                chrome.runtime.lastError.message || "Failed to start download"
                            )
                        );
                        return;
                    }
                    downloadId = id;
                }
            );
        } catch (e) {
            chrome.downloads.onChanged.removeListener(onChanged);
            clearTimeout(timer);
            reject(e);
        }
    });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (
        message.action === "updateProgress" ||
        message.action === "extractionComplete" ||
        message.action === "extractionError"
    ) {
        safeBroadcast(message);
    }
    if (message.action === "stopExtraction") {
        try {
            globalThis.__bimay_stopRequested = true;
            safeBroadcast({ action: "extractionStopped", message: "Stop requested" });
        } catch (e) {
            console.warn("Failed to set stop flag", e && e.message);
        }
    }

    if (message.action === "queryExtractionStatus") {
        sendResponse({
            running: !!globalThis.__bimay_isRunning,
            semester: globalThis.__bimay_currentSemester,
        });
        return true;
    }

    return true;
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === "startDownloadFromJson") {
        const data = message.data;
        (async () => {
            try {
                if (!data || !data.semester || !data.coursesByTab) {
                    safeBroadcast({
                        action: "downloadError",
                        message: "JSON tidak valid",
                    });
                    return;
                }

                globalThis.__bimay_stopRequested = false;
                globalThis.__bimay_isRunning = true;
                globalThis.__bimay_currentSemester = data.semester;

                const tabs = await chrome.tabs.query({
                    active: true,
                    currentWindow: true,
                });
                const useTabId = tabs && tabs[0] ? tabs[0].id : null;

                const tabTypes = Object.keys(data.coursesByTab || {});
                for (let tIdx = 0; tIdx < tabTypes.length; tIdx++) {
                    const tabType = tabTypes[tIdx];
                    const courses = data.coursesByTab[tabType] || [];
                    for (let cIdx = 0; cIdx < courses.length; cIdx++) {
                        const course = courses[cIdx];
                        if (globalThis.__bimay_stopRequested) {
                            safeBroadcast({
                                action: "downloadStopped",
                                message: "Download dibatalkan",
                            });
                            globalThis.__bimay_isRunning = false;
                            globalThis.__bimay_stopRequested = false;
                            return;
                        }

                        const sessionsArr = course.sessions || [];
                        for (let sIdx = 0; sIdx < sessionsArr.length; sIdx++) {
                            const session = sessionsArr[sIdx];
                            if (globalThis.__bimay_stopRequested) break;
                            try {
                                safeBroadcast({
                                    action: "downloadProgress",
                                    message: `Tab ${tabType} — Course ${cIdx + 1}/${courses.length
                                        }: ${course.name} — Session ${sIdx + 1}/${sessionsArr.length
                                        }: ${session.name}`,
                                });

                                if (!globalThis.__bimay_bearerToken) {
                                    safeBroadcast({
                                        action: "downloadProgress",
                                        message: "Menangkap Bearer token...",
                                    });
                                    if (useTabId)
                                        await chrome.tabs.update(useTabId, { url: session.url });
                                    await new Promise((resolve) => setTimeout(resolve, 1000));
                                    const token = await captureBearerToken(useTabId);
                                    if (!token) {
                                        safeBroadcast({
                                            action: "downloadError",
                                            message:
                                                "Gagal menangkap Bearer token. Pastikan Anda sudah login.",
                                        });
                                        continue;
                                    }
                                } else {
                                    if (useTabId)
                                        await chrome.tabs.update(useTabId, { url: session.url });
                                }

                                await new Promise((resolve, reject) => {
                                    const timeout = setTimeout(
                                        () => reject(new Error("Timeout load session")),
                                        5000
                                    );
                                    const listener = (updatedTabId, changeInfo) => {
                                        if (
                                            updatedTabId === useTabId &&
                                            changeInfo.status === "complete"
                                        ) {
                                            chrome.tabs.onUpdated.removeListener(listener);
                                            clearTimeout(timeout);
                                            resolve();
                                        }
                                    };
                                    chrome.tabs.onUpdated.addListener(listener);
                                }).catch(() => { });

                                try {
                                    const waitRes = await chrome.scripting.executeScript({
                                        target: { tabId: useTabId },
                                        func: () => {
                                            return new Promise((resolve) => {
                                                const selector =
                                                    "li.activity-item-lms, .activity-item-lms, [data-rbd-draggable-id]";
                                                const start = Date.now();
                                                function check() {
                                                    try {
                                                        if (
                                                            window.__binus_listSessionResources &&
                                                            typeof window.__binus_listSessionResources ===
                                                            "function"
                                                        ) {
                                                            try {
                                                                const arr =
                                                                    window.__binus_listSessionResources();
                                                                if (arr && arr.length > 0) return resolve(true);
                                                            } catch (e) { }
                                                        }
                                                        if (document.querySelector(selector))
                                                            return resolve(true);
                                                    } catch (e) { }
                                                    if (Date.now() - start > 5000) return resolve(false);
                                                    setTimeout(check, 200);
                                                }
                                                check();
                                            });
                                        },
                                    });
                                } catch (e) { }

                                try {
                                    await chrome.scripting.executeScript({
                                        target: { tabId: useTabId },
                                        files: ["content.js"],
                                    });
                                } catch (e) { }

                                const res = await chrome.scripting.executeScript({
                                    target: { tabId: useTabId },
                                    func: () => {
                                        return window.__binus_listSessionResources
                                            ? window.__binus_listSessionResources()
                                            : null;
                                    },
                                });
                                const resources =
                                    res && res[0] && res[0].result ? res[0].result : [];

                                const pptResources = resources.filter(
                                    (r) => r && r.isPpt && r.id
                                );

                                const BATCH_SIZE = 3;
                                const downloadPPT = async (ppt) => {
                                    if (globalThis.__bimay_stopRequested) return null;
                                    try {
                                        const sessionId = session.id;
                                        const pptId = ppt.id;

                                        safeBroadcast({
                                            action: "downloadProgress",
                                            message: `Downloading: ${ppt.title || pptId}`,
                                        });

                                        const apiUrl = `https://apim-bm7-prod-web.azure-api.net/func-bm7-course-prod/ClassSession/${sessionId}/Session/Resource/${pptId}`;

                                        try {
                                            const response = await fetch(apiUrl, {
                                                headers: {
                                                    Authorization: `Bearer ${globalThis.__bimay_bearerToken}`,
                                                },
                                            });

                                            if (!response.ok) {
                                                throw new Error(
                                                    `API returned ${response.status}: ${response.statusText}`
                                                );
                                            }

                                            const resourceData = await response.json();

                                            if (!resourceData || !resourceData.url) {
                                                throw new Error(
                                                    "API response tidak mengandung URL download"
                                                );
                                            }

                                            const fileUrl = resourceData.url.toLowerCase();
                                            const fileName = (resourceData.name || "").toLowerCase();
                                            const isPptFile =
                                                fileUrl.includes(".ppt") || fileName.includes(".ppt");

                                            if (!isPptFile) {
                                                safeBroadcast({
                                                    action: "downloadProgress",
                                                    message: `Skipped (bukan PPT): ${resourceData.name || ppt.title
                                                        }`,
                                                });
                                                return { success: false, skipped: true };
                                            }

                                            const safe = (s) =>
                                                (s || "")
                                                    .replace(/[\\/:*?"<>|]/g, "-")
                                                    .replace(/\s+/g, " ")
                                                    .trim();
                                            const semesterFolder = `semester-${safe(data.semester)}`;
                                            const typeFolder = safe(tabType || "unknown");
                                            const courseFolder = safe(
                                                course.name || course.id || "course"
                                            );

                                            let resourceName = safe(
                                                resourceData.name || ppt.title || pptId
                                            );

                                            let extension = ".pptx";
                                            if (fileUrl.includes(".pptx")) {
                                                extension = ".pptx";
                                            } else if (
                                                fileUrl.includes(".ppt") &&
                                                !fileUrl.includes(".pptx")
                                            ) {
                                                extension = ".ppt";
                                            }

                                            if (
                                                resourceName.toLowerCase().endsWith(".pptx") ||
                                                resourceName.toLowerCase().endsWith(".ppt")
                                            ) {
                                                resourceName = resourceName.substring(
                                                    0,
                                                    resourceName.lastIndexOf(".")
                                                );
                                            }

                                            const cleanFilename = `${resourceName}${extension}`;
                                            const fullPath = `BimayExtract/${semesterFolder}/${typeFolder}/${courseFolder}/${cleanFilename}`;

                                            const downloadResult = await downloadWithWait(
                                                resourceData.url,
                                                fullPath,
                                                60000
                                            );

                                            if (downloadResult && downloadResult.filename) {
                                                if (!session.content) {
                                                    session.content = [];
                                                }
                                                session.content.push({
                                                    filename: cleanFilename,
                                                });

                                                safeBroadcast({
                                                    action: "downloaded",
                                                    message: `✅ Downloaded: ${fullPath}`,
                                                });
                                            }
                                        } catch (apiError) {
                                            safeBroadcast({
                                                action: "downloadError",
                                                message: `Gagal download ${ppt.title || pptId}: ${apiError.message
                                                    }`,
                                            });
                                        }

                                        return { success: true, ppt };
                                    } catch (e) {
                                        safeBroadcast({
                                            action: "downloadError",
                                            message: `Error: ${e && e.message}`,
                                        });
                                        return { success: false, ppt, error: e };
                                    }
                                };

                                for (let i = 0; i < pptResources.length; i += BATCH_SIZE) {
                                    if (globalThis.__bimay_stopRequested) break;
                                    const batch = pptResources.slice(i, i + BATCH_SIZE);
                                    await Promise.all(batch.map((ppt) => downloadPPT(ppt)));
                                    if (i + BATCH_SIZE < pptResources.length) {
                                        await new Promise((r) => setTimeout(r, 250));
                                    }
                                }
                            } catch (e) {
                                safeBroadcast({
                                    action: "updateProgress",
                                    status: "downloadError",
                                    message: `Error processing session ${session && session.name
                                        }: ${e && e.message}`,
                                });
                            }
                        }
                    }
                }

                globalThis.__bimay_isRunning = false;
                try {
                    const jsonContent = JSON.stringify(data, null, 2);
                    const dataUrl =
                        "data:application/json;charset=utf-8," +
                        encodeURIComponent(jsonContent);
                    const jsonFilename = `BimayExtract/semester-${data.semester}/semester-${data.semester}.json`;

                    await new Promise((resolve, reject) => {
                        chrome.downloads.download(
                            {
                                url: dataUrl,
                                filename: jsonFilename,
                                saveAs: false,
                            },
                            (downloadId) => {
                                if (chrome.runtime.lastError) {
                                    reject(new Error(chrome.runtime.lastError.message));
                                } else {
                                    resolve(downloadId);
                                }
                            }
                        );
                    });

                    safeBroadcast({
                        action: "downloadProgress",
                        message: `✅ JSON file created: ${jsonFilename}`,
                    });
                } catch (jsonError) {
                    safeBroadcast({
                        action: "downloadProgress",
                        message: `⚠️ Failed to create JSON file: ${jsonError.message}`,
                    });
                }

                safeBroadcast({
                    action: "downloadComplete",
                    message: "Download selesai",
                });
            } catch (e) {
                globalThis.__bimay_isRunning = false;
                safeBroadcast({
                    action: "downloadError",
                    message: String(e && e.message),
                });
            }
        })();
        sendResponse({ success: true });
        return true;
    }
});

chrome.contextMenus.create({
    id: "binusmaya-extractor",
    title: "Extract BinusMaya Data",
    contexts: ["page"],
    documentUrlPatterns: ["https://lms.binus.ac.id/*"],
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === "binusmaya-extractor") {
        chrome.action.openPopup();
    }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === "startExtractionFromPopup") {
        const tabId = message.tabId;
        const semester = message.semester;
        (async () => {
            try {
                globalThis.__bimay_stopRequested = false;
                globalThis.__bimay_isRunning = true;
                globalThis.__bimay_currentSemester = semester;
                safeBroadcast({
                    action: "updateProgress",
                    status: "Memulai ekstraksi data",
                    message: `Memproses Semester ${semester}`,
                });

                const semesterBaseUrls = {
                    1: "https://lms.binus.ac.id/lms/course/2310",
                    2: "https://lms.binus.ac.id/lms/course/2320",
                    3: "https://lms.binus.ac.id/lms/course/2410",
                    4: "https://lms.binus.ac.id/lms/course/2420",
                    5: "https://lms.binus.ac.id/lms/course/2510",
                    6: "https://lms.binus.ac.id/lms/course/2520",
                };

                const baseUrl = semesterBaseUrls[semester];
                if (!baseUrl) {
                    safeBroadcast({
                        action: "extractionError",
                        error: "Semester tidak dikenali",
                    });
                    return;
                }

                await chrome.tabs.update(tabId, { url: baseUrl });

                await new Promise((resolve, reject) => {
                    const timeout = setTimeout(
                        () => reject(new Error("Timeout menunggu tab load")),
                        10000
                    );
                    const listener = (updatedTabId, changeInfo) => {
                        if (updatedTabId === tabId && changeInfo.status === "complete") {
                            chrome.tabs.onUpdated.removeListener(listener);
                            clearTimeout(timeout);
                            resolve();
                        }
                    };
                    chrome.tabs.onUpdated.addListener(listener);
                });

                let detectResult = await chrome.scripting.executeScript({
                    target: { tabId: tabId },
                    func: () => {
                        return window.__binus_readAvailableTabs
                            ? window.__binus_readAvailableTabs()
                            : null;
                    },
                });

                let availableTabs = null;
                try {
                    if (detectResult && detectResult[0] && detectResult[0].result) {
                        availableTabs = detectResult[0].result;
                    }
                } catch (e) { }

                if (!availableTabs || availableTabs.length === 0) {
                    try {
                        await chrome.scripting.executeScript({
                            target: { tabId: tabId },
                            files: ["content.js"],
                        });

                        await new Promise((r) => setTimeout(r, 500));

                        const retry = await chrome.scripting.executeScript({
                            target: { tabId: tabId },
                            func: () => {
                                return window.__binus_readAvailableTabs
                                    ? window.__binus_readAvailableTabs()
                                    : null;
                            },
                        });

                        if (retry && retry[0] && retry[0].result) {
                            availableTabs = retry[0].result;
                        }
                    } catch (injErr) {
                        safeBroadcast({
                            action: "extractionError",
                            error: `Gagal meng-inject content script: ${injErr.message}`,
                        });
                        return;
                    }
                }

                if (!availableTabs || availableTabs.length === 0) {
                    safeBroadcast({
                        action: "extractionError",
                        error:
                            "Gagal mendeteksi tab pada halaman. Pastikan content script ter-inject.",
                    });
                    return;
                }

                const allCoursesByTab = {};

                if (globalThis.__bimay_stopRequested) {
                    safeBroadcast({
                        action: "extractionStopped",
                        message: "Ekstraksi dibatalkan sebelum mulai",
                    });
                    globalThis.__bimay_stopRequested = false;
                    return;
                }

                for (const tabType of availableTabs) {
                    if (globalThis.__bimay_stopRequested) {
                        safeBroadcast({
                            action: "extractionStopped",
                            message: "Ekstraksi dibatalkan saat iterasi tab",
                        });
                        globalThis.__bimay_stopRequested = false;
                        return;
                    }
                    const res = await chrome.scripting.executeScript({
                        target: { tabId: tabId },
                        func: (tabName) => {
                            return window.__binus_clickTabAndExtractCourses
                                ? window.__binus_clickTabAndExtractCourses(tabName)
                                : [];
                        },
                        args: [tabType],
                    });

                    const courses = res && res[0] && res[0].result ? res[0].result : [];
                    allCoursesByTab[tabType] = courses;

                    safeBroadcast({
                        action: "updateProgress",
                        status: `Mengekstrak courses dari tab ${tabType}`,
                        message: `Ditemukan ${courses.length} mata kuliah di tab ${tabType}`,
                    });
                }

                for (const tabType of Object.keys(allCoursesByTab)) {
                    const courses = allCoursesByTab[tabType] || [];
                    for (let i = 0; i < courses.length; i++) {
                        if (globalThis.__bimay_stopRequested) {
                            safeBroadcast({
                                action: "extractionStopped",
                                message: "Ekstraksi dibatalkan selama proses course",
                            });
                            try {
                                await chrome.scripting.executeScript({
                                    target: { tabId: tabId },
                                    func: () => {
                                        return window.__binus_clearSessionZoom
                                            ? window.__binus_clearSessionZoom()
                                            : null;
                                    },
                                });
                            } catch (e) { }
                            globalThis.__bimay_stopRequested = false;
                            return;
                        }
                        const course = courses[i];
                        try {
                            safeBroadcast({
                                action: "updateProgress",
                                status: `Mengekstrak sesi ${tabType} (${i + 1}/${courses.length
                                    })`,
                                message: `Membuka course: ${course.name}`,
                            });

                            await chrome.tabs.update(tabId, { url: course.url });

                            await new Promise((resolve, reject) => {
                                const timeout = setTimeout(
                                    () => reject(new Error("Timeout menunggu course page load")),
                                    8000
                                );
                                const listener = (updatedTabId, changeInfo) => {
                                    if (
                                        updatedTabId === tabId &&
                                        changeInfo.status === "complete"
                                    ) {
                                        chrome.tabs.onUpdated.removeListener(listener);
                                        clearTimeout(timeout);
                                        resolve();
                                    }
                                };
                                chrome.tabs.onUpdated.addListener(listener);
                            });

                            try {
                                const found = await chrome.scripting.executeScript({
                                    target: { tabId: tabId },
                                    func: () => {
                                        return new Promise((resolve) => {
                                            const selector =
                                                '.C--tabs.type-4 .tab-item a[id^="tab-link-"]';
                                            const start = Date.now();
                                            function check() {
                                                try {
                                                    if (document.querySelector(selector))
                                                        return resolve(true);
                                                } catch (e) {
                                                    // ignore
                                                }
                                                if (Date.now() - start > 5000) return resolve(false);
                                                setTimeout(check, 200);
                                            }
                                            check();
                                        });
                                    },
                                });

                                const hasSessions = !!(found && found[0] && found[0].result);

                                if (hasSessions) {
                                    let applied = false;
                                    try {
                                        const zr = await chrome.scripting.executeScript({
                                            target: { tabId: tabId },
                                            func: () => {
                                                return window.__binus_applySessionZoom
                                                    ? window.__binus_applySessionZoom("25%")
                                                    : null;
                                            },
                                        });
                                        applied = !!(zr && zr[0] && zr[0].result);
                                    } catch (e) {
                                        applied = false;
                                    }
                                    if (!applied) {
                                        try {
                                            await chrome.scripting.executeScript({
                                                target: { tabId: tabId },
                                                files: ["content.js"],
                                            });
                                            await new Promise((r) => setTimeout(r, 300));
                                        } catch (injErr) { }

                                        try {
                                            const zr2 = await chrome.scripting.executeScript({
                                                target: { tabId: tabId },
                                                func: () => {
                                                    return window.__binus_applySessionZoom
                                                        ? window.__binus_applySessionZoom("25%")
                                                        : null;
                                                },
                                            });
                                            applied = !!(zr2 && zr2[0] && zr2[0].result);
                                        } catch (e) {
                                            applied = false;
                                        }
                                    }
                                    if (!applied) {
                                        try {
                                            const domZoom = await chrome.scripting.executeScript({
                                                target: { tabId: tabId },
                                                func: () => {
                                                    try {
                                                        document.body.style.zoom = "25%";
                                                        return true;
                                                    } catch (e) {
                                                        return false;
                                                    }
                                                },
                                            });
                                            applied = !!(domZoom && domZoom[0] && domZoom[0].result);
                                        } catch (e) { }
                                    }

                                    if (applied) {
                                        await new Promise((r) => setTimeout(r, 400));
                                    }
                                }
                            } catch (e) { }

                            let sessionsRes = await chrome.scripting.executeScript({
                                target: { tabId: tabId },
                                func: () => {
                                    return window.__binus_readSessionsFromPage
                                        ? window.__binus_readSessionsFromPage()
                                        : null;
                                },
                            });

                            let sessions = [];
                            if (sessionsRes && sessionsRes[0] && sessionsRes[0].result) {
                                sessions = sessionsRes[0].result;
                            }

                            if (
                                (!sessions || sessions.length === 0) &&
                                (!sessionsRes ||
                                    !sessionsRes[0] ||
                                    sessionsRes[0].result == null)
                            ) {
                                try {
                                    await chrome.scripting.executeScript({
                                        target: { tabId: tabId },
                                        files: ["content.js"],
                                    });
                                    await new Promise((r) => setTimeout(r, 500));
                                    const retrySessions = await chrome.scripting.executeScript({
                                        target: { tabId: tabId },
                                        func: () => {
                                            return window.__binus_readSessionsFromPage
                                                ? window.__binus_readSessionsFromPage()
                                                : null;
                                        },
                                    });
                                    if (
                                        retrySessions &&
                                        retrySessions[0] &&
                                        retrySessions[0].result
                                    )
                                        sessions = retrySessions[0].result;
                                } catch (injErr) { }
                            }

                            course.sessions = sessions || [];
                            course.totalSessions =
                                (course.sessions && course.sessions.length) || 0;

                            safeBroadcast({
                                action: "updateProgress",
                                status: `Sesi untuk ${course.name}`,
                                message: `Ditemukan ${course.totalSessions} sesi`,
                            });

                            try {
                                await chrome.scripting.executeScript({
                                    target: { tabId: tabId },
                                    func: () => {
                                        return window.__binus_clearSessionZoom
                                            ? window.__binus_clearSessionZoom()
                                            : null;
                                    },
                                });
                            } catch (e) { }

                            await new Promise((r) => setTimeout(r, 300));
                        } catch (errCourse) {
                            safeBroadcast({
                                action: "updateProgress",
                                status: `Error memproses course ${course.name}`,
                                message: errCourse.message,
                                type: "error",
                            });
                        }
                    }
                }

                globalThis.__bimay_stopRequested = false;
                safeBroadcast({
                    action: "extractionComplete",
                    data: { semester, coursesByTab: allCoursesByTab },
                });
            } catch (err) {
                globalThis.__bimay_stopRequested = false;
                safeBroadcast({ action: "extractionError", error: err.message });
            }
        })();

        sendResponse({ success: true });
        return true;
    }
});
