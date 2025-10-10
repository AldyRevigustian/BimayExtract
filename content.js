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
        
        this.tabTypes = [];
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
        }
    }

    async delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async navigateToUrl(url) {
        return new Promise((resolve) => {
            window.location.href = url;
            
            const checkLoad = () => {
                if (document.readyState === 'complete') {
                    resolve();
                } else {
                    setTimeout(checkLoad, 50);
                }
            };
            checkLoad();
        });
    }

    async waitForElement(selector, timeout = 6000) {
        return new Promise((resolve, reject) => {
            const startTime = Date.now();
            
            const checkElement = () => {
                const element = document.querySelector(selector);
                if (element) {
                    resolve(element);
                } else if (Date.now() - startTime > timeout) {
                    reject(new Error(`Element ${selector} not found within ${timeout}ms`));
                } else {
                    setTimeout(checkElement, 50);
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
                const match = href.match(/\/lms\/course\/([^\/]+)\/session/);
                if (match) {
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

        await this.navigateToUrl(courseUrl);
        await this.delay(1000);

        const sessions = [];
        
        try {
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
            await this.delay(1500);

            await this.waitForElement('.C--tabs.type-3 .tab-item-link', 4000);
            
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
            const tabElements = document.querySelectorAll('.C--tabs.type-3 .tab-item-link');
            let targetTab = null;
            
            tabElements.forEach(element => {
                if (element.textContent.trim() === tabName) {
                    targetTab = element;
                }
            });
            
            if (targetTab) {
                targetTab.click();
                await this.delay(1000);
                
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
            await this.delay(1500);

            await this.waitForElement('.C--CardClass', 4000);
            
            const courses = this.extractCoursesFromCurrentPage();
            
            this.sendMessage('updateProgress', {
                message: `Ditemukan ${courses.length} mata kuliah di tab ${tabType}`,
                type: 'success'
            });
            
            courses.forEach(course => {
                course.tabType = tabType;
                course.sessions = [];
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
            const availableTabs = await this.detectAvailableTabs(semester);
            if (availableTabs.length === 0) {
                throw new Error('Tidak ada tab yang ditemukan');
            }
            
            this.tabTypes = availableTabs;
            this.extractedData.tabTypes = availableTabs;

            for (const tabType of this.tabTypes) {
                const tabCourses = await this.extractCoursesByTab(semester, tabType);
                
                if (tabCourses.length > 0) {
                    this.extractedData.coursesByTab[tabType] = tabCourses;
                }
                
                await this.delay(1000);
            }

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
                        
                        await this.delay(600);
                    } catch (error) {
                        this.sendMessage('updateProgress', {
                            message: `Error memproses course ${course.name}: ${error.message}`,
                            type: 'error'
                        });
                    }
                }
            }

            this.extractedData.summary = {
                totalTabs: this.extractedData.tabTypes.length,
                totalCourses: Object.values(this.extractedData.coursesByTab)
                    .reduce((sum, courses) => sum + courses.length, 0),
                totalSessions: Object.values(this.extractedData.coursesByTab)
                    .flat()
                    .reduce((sum, course) => sum + (course.sessions?.length || 0), 0)
            };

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

const extractor = new BinusMayaExtractor();
window.BinusMayaExtractorInstance = extractor;

window.__binus_detectAvailableTabs = async (semester) => {
    extractor.extractedData.semester = parseInt(semester) || extractor.extractedData.semester;
    return await extractor.detectAvailableTabs(extractor.extractedData.semester);
};

window.__binus_extractCoursesByTab = async (semester, tabType) => {
    extractor.extractedData.semester = parseInt(semester) || extractor.extractedData.semester;
    return await extractor.extractCoursesByTab(extractor.extractedData.semester, tabType);
};

window.__binus_readAvailableTabs = () => {
    try {
        return extractor.waitForElement('.C--tabs.type-3 .tab-item-link', 5000)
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

window.__binus_clickTabAndExtractCourses = async (tabType) => {
    try {
        const clicked = await extractor.clickTab(tabType);
        if (!clicked) return [];
        try {
            await extractor.waitForElement('.C--CardClass', 5000);
        } catch (e) {
        }
        return extractor.extractCoursesFromCurrentPage();
    } catch (err) {
        return [];
    }
};

window.__binus_readSessionsFromPage = async () => {
    try {
        await extractor.waitForElement('.C--tabs.type-4 .tab-item a[id^="tab-link-"]', 5000).catch(() => null);

        const sessionElements = document.querySelectorAll('.C--tabs.type-4 .tab-item a[id^="tab-link-"]');
        const sessions = [];

        sessionElements.forEach(element => {
            const id = element.id ? element.id.replace('tab-link-', '') : '';
            const name = (element.querySelector('span') && element.querySelector('span').textContent.trim()) || element.textContent.trim();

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

window.__binus_listSessionResources = () => {
    try {
        const items = [];
        const nodes = document.querySelectorAll('li.activity-item-lms');
        nodes.forEach(node => {
            try {
                const draggableId = node.getAttribute('data-rbd-draggable-id') || '';
                const titleEl = node.querySelector('.resource-item .d-flex.pointer') || node.querySelector('.resource-item') || node;
                const titleText = titleEl ? (titleEl.textContent || '').trim() : '';
                const isPpt = !!node.querySelector('g#icn-article');
                items.push({ id: draggableId, title: titleText, isPpt });
            } catch (e) {}
        });
        return items;
    } catch (e) {
        return [];
    }
};

window.__binus_clickResource = (resourceId) => {
    try {
        let el = document.getElementById(`download_resource_${resourceId}`);
        if (!el) {
            el = document.querySelector(`li.activity-item-lms[data-rbd-draggable-id="${resourceId}"]`);
            if (el) {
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

window.__binus_findPptResources = () => {
    try {
        const resourceItems = document.querySelectorAll('.resource-item');
        const pptResources = [];
        
        resourceItems.forEach(item => {
            try {
                const textSpan = item.querySelector('span[data-tip]');
                if (textSpan) {
                    const title = textSpan.getAttribute('data-tip') || textSpan.textContent.trim();
                    if (title.startsWith('[PPT]')) {
                        const parentDiv = item.querySelector('[id^="id_"]');
                        const id = parentDiv ? parentDiv.id : item.id;
                        pptResources.push({
                            id: id,
                            title: title
                        });
                    }
                }
            } catch (e) {}
        });
        
        return pptResources;
    } catch (e) {
        return [];
    }
};

window.__binus_clickPptResource = (resourceId) => {
    try {
        let element = document.getElementById(resourceId);
        if (!element) {
            const resourceItems = document.querySelectorAll('.resource-item');
            resourceItems.forEach(item => {
                const parentDiv = item.querySelector(`[id="${resourceId}"]`);
                if (parentDiv) {
                    element = item;
                }
            });
        }
        
        if (element) {
            const clickable = element.querySelector('.pointer, .d-flex.pointer') || element;
            clickable.click();
            return true;
        }
        
        return false;
    } catch (e) {
        return false;
    }
};

window.__binus_extractDownloadLink = () => {
    try {
        
        let container = document.querySelector('.link-div-error');
        if (!container) {
            container = document.querySelector('.c-page-region');
        }
        
        if (container) {
            
            let link = container.querySelector('a[href*=".pptx"]');
            if (!link) {
                link = container.querySelector('a[href*=".ppt"]');
            }
            if (!link) {
                link = container.querySelector('a[href*="blob.core.windows.net"]');
            }
            if (!link) {
                link = container.querySelector('a[target="blank"]');
            }
            if (!link) {
                link = container.querySelector('a[href]');
            }
            
            if (link) {
                return {
                    url: link.href,
                    text: link.textContent.trim()
                };
            }
        }
        return null;
    } catch (e) {
        return null;
    }
};

window.__binus_waitForDownloadLink = () => {
    return new Promise((resolve) => {
        const start = Date.now();
        const maxWait = 3000; 
        
        function check() {
            try {
                let container = document.querySelector('.link-div-error');
                if (!container) {
                    container = document.querySelector('.c-page-region');
                }
                
                if (container) {
                    let link = container.querySelector('a[href*=".pptx"]');
                    if (!link) link = container.querySelector('a[href*=".ppt"]');
                    if (!link) link = container.querySelector('a[href*="blob.core.windows.net"]');
                    if (!link) link = container.querySelector('a[target="blank"]');
                    if (!link) link = container.querySelector('a[href]');
                    
                    if (link && link.href) {
                        return resolve({
                            url: link.href,
                            text: link.textContent.trim()
                        });
                    }
                }
                
                if (Date.now() - start > maxWait) {
                    return resolve(null);
                }
                
                setTimeout(check, 100); 
            } catch (e) {
                if (Date.now() - start > maxWait) {
                    return resolve(null);
                }
                setTimeout(check, 100);
            }
        }
        
        check();
    });
};

window.addEventListener('message', (ev) => {
    try {
        if (!ev.data || ev.source !== window) return;
        if (ev.data && ev.data.__binus_intercept) {
            try{
                const payload = ev.data.payload;
                const msg = { action: 'interceptedResource', payload };
                const res = chrome.runtime.sendMessage(msg);
                if (res && typeof res.then === 'function') res.catch(() => {});
            } catch (e) {}
        }
        if (ev.data && ev.data.__binus_blob) {
            try {
                const payload = ev.data.payload;
                const msg = { action: 'interceptedResource', payload };
                const res = chrome.runtime.sendMessage(msg);
                if (res && typeof res.then === 'function') res.catch(() => {});
            } catch (e) {}
        }
    } catch (e) {}
}, false);