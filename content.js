// BinusMaya PPT Downloader - Content Script

class BinusMayaExtractor {
    constructor() {
        this.semesterUrls = {
            1: 'https://lms.binus.ac.id/lms/course/2310',
            2: 'https://lms.binus.ac.id/lms/course/2320',
            3: 'https://lms.binus.ac.id/lms/course/2410',
            4: 'https://lms.binus.ac.id/lms/course/2420',
            5: 'https://lms.binus.ac.id/lms/course/2510',
            6: 'https://lms.binus.ac.id/lms/course/2520'
        };
        
        this.tabTypes = []; // Will be detected dynamically
        this.extractedData = {
            semester: null,
            timestamp: new Date().toISOString(),
            tabTypes: [],
            coursesByTab: {}
        };
    }

    sendMessage(action, data) {
        try {
            const res = chrome.runtime.sendMessage({ action, ...data });
            if (res && typeof res.then === 'function') res.catch(() => {});
        } catch (e) {
            // ignore when no receiver
        }
    }

    async delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async navigateToUrl(url) {
        return new Promise((resolve) => {
            window.location.href = url;
            
            // Wait for page to load
            const checkLoad = () => {
                if (document.readyState === 'complete') {
                    resolve();
                } else {
                    setTimeout(checkLoad, 100);
                }
            };
            checkLoad();
        });
    }

    async waitForElement(selector, timeout = 10000) {
        return new Promise((resolve, reject) => {
            const startTime = Date.now();
            
            const checkElement = () => {
                const element = document.querySelector(selector);
                if (element) {
                    resolve(element);
                } else if (Date.now() - startTime > timeout) {
                    reject(new Error(`Element ${selector} not found within ${timeout}ms`));
                } else {
                    setTimeout(checkElement, 100);
                }
            };
            checkElement();
        });
    }

    extractCoursesFromCurrentPage() {
        const courses = [];
        const courseElements = document.querySelectorAll('.C--CardClass .class-title-wrapper h3.title a');
        
        courseElements.forEach(element => {
            const href = element.getAttribute('href');
            const title = element.textContent.trim();
            
            if (href && title) {
                // Extract course ID from href
                const match = href.match(/\/lms\/course\/([^\/]+)\/session/);
                if (match) {
                    // Check course-type inside the same card to filter out placeholders that only contain '-'
                    let card = element.closest('.card__body') || element.closest('.C--CardClass') || element.parentElement;
                    let firstTypeText = '';
                    try {
                        const firstTypeEl = card ? card.querySelector('.course-type .first-type, .course-type-flag .first-type') : null;
                        firstTypeText = firstTypeEl ? (firstTypeEl.textContent || '').trim() : '';
                    } catch (e) {
                        firstTypeText = '';
                    }

                    if (firstTypeText === '-') return;

                    courses.push({
                        id: match[1],
                        name: title,
                        url: `https://lms.binus.ac.id${href}`,
                        sessions: []
                    });
                }
            }
        });
        
        return courses;
    }

    async extractSessionsFromCourse(courseUrl, courseId) {
        this.sendMessage('updateProgress', {
            status: `Mengekstrak sesi dari course: ${courseId}`,
            message: `Membuka halaman course: ${courseUrl}`
        });

        // Navigate to course page
        await this.navigateToUrl(courseUrl);
        await this.delay(2000);

        const sessions = [];
        
        try {
            // Wait for session tabs to load
            await this.waitForElement('.C--tabs.type-4 .tab-item a[id^="tab-link-"]', 5000);
            
            const sessionElements = document.querySelectorAll('.C--tabs.type-4 .tab-item a[id^="tab-link-"]');
            
            sessionElements.forEach(element => {
                const id = element.id.replace('tab-link-', '');
                const sessionText = element.querySelector('span').textContent.trim();
                
                sessions.push({
                    id: id,
                    name: sessionText,
                    url: `https://lms.binus.ac.id/lms/course/${courseId}/session/${id}`
                });
            });
            
            this.sendMessage('updateProgress', {
                message: `Berhasil mengekstrak ${sessions.length} sesi dari course`,
                type: 'success'
            });
            
        } catch (error) {
            this.sendMessage('updateProgress', {
                message: `Error mengekstrak sesi: ${error.message}`,
                type: 'error'
            });
        }
        
        return sessions;
    }

    async detectAvailableTabs(semester) {
        const baseUrl = this.semesterUrls[semester];
        
        this.sendMessage('updateProgress', {
            status: 'Mendeteksi tab yang tersedia',
            message: `Membuka: ${baseUrl}`
        });

        try {
            await this.navigateToUrl(baseUrl);
            await this.delay(3000);

            // Wait for tabs to load
            await this.waitForElement('.C--tabs.type-3 .tab-item-link', 5000);
            
            const tabElements = document.querySelectorAll('.C--tabs.type-3 .tab-item-link');
            const availableTabs = [];
            
            tabElements.forEach(element => {
                const tabText = element.textContent.trim();
                if (tabText && !availableTabs.includes(tabText)) {
                    availableTabs.push(tabText);
                }
            });
            
            this.sendMessage('updateProgress', {
                message: `Ditemukan tab: ${availableTabs.join(', ')}`,
                type: 'success'
            });
            
            return availableTabs;
            
        } catch (error) {
            this.sendMessage('updateProgress', {
                message: `Error mendeteksi tab: ${error.message}`,
                type: 'error'
            });
            return [];
        }
    }

    async clickTab(tabName) {
        try {
            // Find and click the tab
            const tabElements = document.querySelectorAll('.C--tabs.type-3 .tab-item-link');
            let targetTab = null;
            
            tabElements.forEach(element => {
                if (element.textContent.trim() === tabName) {
                    targetTab = element;
                }
            });
            
            if (targetTab) {
                // Click the tab
                targetTab.click();
                await this.delay(2000); // Wait for content to load
                
                this.sendMessage('updateProgress', {
                    message: `Berhasil switch ke tab ${tabName}`,
                    type: 'success'
                });
                
                return true;
            } else {
                this.sendMessage('updateProgress', {
                    message: `Tab ${tabName} tidak ditemukan`,
                    type: 'error'
                });
                return false;
            }
            
        } catch (error) {
            this.sendMessage('updateProgress', {
                message: `Error clicking tab ${tabName}: ${error.message}`,
                type: 'error'
            });
            return false;
        }
    }
    async extractCoursesByTab(semester, tabType) {
        const baseUrl = this.semesterUrls[semester];
        const url = baseUrl + tabType;

        this.sendMessage('updateProgress', {
            status: `Mengekstrak courses dari tab ${tabType}`,
            message: `Membuka: ${url}`
        });

        try {
            await this.navigateToUrl(url);
            await this.delay(3000);

            // Wait for course cards to load
            await this.waitForElement('.C--CardClass', 5000);
            
            const courses = this.extractCoursesFromCurrentPage();
            
            this.sendMessage('updateProgress', {
                message: `Ditemukan ${courses.length} mata kuliah di tab ${tabType}`,
                type: 'success'
            });
            
            // Add tab type to each course
            courses.forEach(course => {
                course.tabType = tabType;
                course.sessions = []; // Initialize empty sessions array
            });
            
            return courses;
            
        } catch (error) {
            this.sendMessage('updateProgress', {
                message: `Error mengekstrak tab ${tabType}: ${error.message}`,
                type: 'error'
            });
            return [];
        }
    }

    async startExtraction(semester) {
        this.extractedData.semester = semester;
        
        this.sendMessage('updateProgress', {
            status: 'Memulai ekstraksi data',
            message: `Memproses Semester ${semester}`
        });

        try {
            // First, detect available tabs dynamically
            const availableTabs = await this.detectAvailableTabs(semester);
            if (availableTabs.length === 0) {
                throw new Error('Tidak ada tab yang ditemukan');
            }
            
            this.tabTypes = availableTabs;
            this.extractedData.tabTypes = availableTabs;

            // Extract courses from all detected tabs
            for (const tabType of this.tabTypes) {
                const tabCourses = await this.extractCoursesByTab(semester, tabType);
                
                if (tabCourses.length > 0) {
                    this.extractedData.coursesByTab[tabType] = tabCourses;
                }
                
                await this.delay(1000); // Delay between tabs
            }

            // Extract sessions for each course in each tab
            for (const tabType of this.extractedData.tabTypes) {
                const courses = this.extractedData.coursesByTab[tabType];
                if (!courses) continue;
                
                this.sendMessage('updateProgress', {
                    status: `Mengekstrak sesi dari tab ${tabType}`,
                    message: `Memproses ${courses.length} mata kuliah di tab ${tabType}`
                });

                for (let i = 0; i < courses.length; i++) {
                    const course = courses[i];
                    
                    this.sendMessage('updateProgress', {
                        status: `Mengekstrak sesi ${tabType} (${i + 1}/${courses.length})`,
                        message: `Memproses: ${course.name}`
                    });

                    try {
                        const sessions = await this.extractSessionsFromCourse(course.url, course.id);
                        course.sessions = sessions;
                        course.totalSessions = sessions.length;
                        
                        await this.delay(1000); // Delay between courses
                    } catch (error) {
                        this.sendMessage('updateProgress', {
                            message: `Error memproses course ${course.name}: ${error.message}`,
                            type: 'error'
                        });
                    }
                }
            }

            // Add summary statistics
            this.extractedData.summary = {
                totalTabs: this.extractedData.tabTypes.length,
                totalCourses: Object.values(this.extractedData.coursesByTab)
                    .reduce((sum, courses) => sum + courses.length, 0),
                totalSessions: Object.values(this.extractedData.coursesByTab)
                    .flat()
                    .reduce((sum, course) => sum + (course.sessions?.length || 0), 0)
            };

            // Complete extraction
            this.sendMessage('extractionComplete', {
                data: this.extractedData
            });

        } catch (error) {
            this.sendMessage('extractionError', {
                error: error.message
            });
        }
    }
}

// Initialize extractor and expose instance for scripted calls
const extractor = new BinusMayaExtractor();
window.BinusMayaExtractorInstance = extractor;

// Expose safe wrappers for scripting.executeScript to call
window.__binus_detectAvailableTabs = async (semester) => {
    extractor.extractedData.semester = parseInt(semester) || extractor.extractedData.semester;
    return await extractor.detectAvailableTabs(extractor.extractedData.semester);
};

window.__binus_extractCoursesByTab = async (semester, tabType) => {
    extractor.extractedData.semester = parseInt(semester) || extractor.extractedData.semester;
    return await extractor.extractCoursesByTab(extractor.extractedData.semester, tabType);
};

// Read available tabs from the current page without navigating
window.__binus_readAvailableTabs = () => {
    try {
        // Wait for tabs to be present (handles dynamic loading)
        return extractor.waitForElement('.C--tabs.type-3 .tab-item-link', 8000)
            .then(() => {
                const tabElements = document.querySelectorAll('.C--tabs.type-3 .tab-item-link');
                const availableTabs = [];
                tabElements.forEach(element => {
                    const tabText = element.textContent.trim();
                    if (tabText && !availableTabs.includes(tabText)) availableTabs.push(tabText);
                });
                return availableTabs;
            })
            .catch(() => []);
    } catch (err) {
        return [];
    }
};

// Click a tab on the current page and extract courses without performing navigation
window.__binus_clickTabAndExtractCourses = async (tabType) => {
    try {
        const clicked = await extractor.clickTab(tabType);
        if (!clicked) return [];
        // After clicking, wait for course cards to load then extract
        try {
            await extractor.waitForElement('.C--CardClass', 8000);
        } catch (e) {
            // continue and attempt extraction even if wait fails
        }
        return extractor.extractCoursesFromCurrentPage();
    } catch (err) {
        return [];
    }
};

// Read session entries from the current course page DOM (no navigation)
window.__binus_readSessionsFromPage = async () => {
    try {
        // Wait for session tabs to be present (handles dynamic loading)
        await extractor.waitForElement('.C--tabs.type-4 .tab-item a[id^="tab-link-"]', 5000).catch(() => null);

        const sessionElements = document.querySelectorAll('.C--tabs.type-4 .tab-item a[id^="tab-link-"]');
        const sessions = [];

        sessionElements.forEach(element => {
            const id = element.id ? element.id.replace('tab-link-', '') : '';
            const name = (element.querySelector('span') && element.querySelector('span').textContent.trim()) || element.textContent.trim();

            // Try to infer course id from current URL
            const match = window.location.pathname.match(/\/lms\/course\/([^\/]+)/);
            const courseId = match ? match[1] : '';

            sessions.push({
                id: id,
                name: name,
                url: `https://lms.binus.ac.id/lms/course/${courseId}/session/${id}`
            });
        });

        return sessions;
    } catch (err) {
        return [];
    }
};

console.log('BinusMaya PPT Downloader - Content script loaded');

// Expose functions to apply/clear session zoom on demand. Background will call these
window.__binus_applySessionZoom = (percent = '25%') => {
    try {
        document.body.style.zoom = percent;
        return true;
    } catch (e) {
        return false;
    }
};

window.__binus_clearSessionZoom = () => {
    try {
        document.body.style.zoom = '';
        return true;
    } catch (e) {
        return false;
    }
};

// Scan current session page for resource items and identify PPTs
window.__binus_listSessionResources = () => {
    try {
        const items = [];
        const nodes = document.querySelectorAll('li.activity-item-lms');
        nodes.forEach(node => {
            try {
                const draggableId = node.getAttribute('data-rbd-draggable-id') || '';
                // find title text inside resource item
                const titleEl = node.querySelector('.resource-item .d-flex.pointer') || node.querySelector('.resource-item') || node;
                const titleText = titleEl ? (titleEl.textContent || '').trim() : '';
                // detect PPT by presence of descendant g#icn-article
                const isPpt = !!node.querySelector('g#icn-article');
                items.push({ id: draggableId, title: titleText, isPpt });
            } catch (e) {}
        });
        return items;
    } catch (e) {
        return [];
    }
};

// Click a resource element by resource draggable id or by download_resource_{id} id
window.__binus_clickResource = (resourceId) => {
    try {
        // try id prefixed
        let el = document.getElementById(`download_resource_${resourceId}`);
        if (!el) {
            // fallback: find li with data-rbd-draggable-id
            el = document.querySelector(`li.activity-item-lms[data-rbd-draggable-id="${resourceId}"]`);
            if (el) {
                // try to find a clickable child
                const btn = el.querySelector('.pointer, .resource-item, [id^="download_resource_"]') || el;
                btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                return true;
            }
        } else {
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
            return true;
        }
        return false;
    } catch (e) {
        return false;
    }
};

// Relay messages posted from page context (interceptor) back to the extension
window.addEventListener('message', (ev) => {
    try {
        if (!ev.data || ev.source !== window) return;
        if (ev.data && ev.data.__binus_intercept) {
            // forward to extension
            try {
                const payload = ev.data.payload;
                const msg = { action: 'interceptedResource', payload };
                const res = chrome.runtime.sendMessage(msg);
                if (res && typeof res.then === 'function') res.catch(() => {});
            } catch (e) {}
        }
    } catch (e) {}
}, false);