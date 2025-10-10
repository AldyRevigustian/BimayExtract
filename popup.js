let selectedSemester = null;
let extractedData = null;

document.addEventListener('DOMContentLoaded', function() {
    const tabExtract = document.getElementById('tabExtract');
    const tabDownload = document.getElementById('tabDownload');
    const extractPane = document.getElementById('extractPane');
    const downloadPane = document.getElementById('downloadPane');
    const jsonFileInput = document.getElementById('jsonFile');
    const jsonInfo = document.getElementById('jsonInfo');
    const uploadedFilename = document.getElementById('uploadedFilename');
    const startDownloadBtn = document.getElementById('startDownload');
    const stopDownloadBtn = document.getElementById('stopDownload');
    const downloadLog = document.getElementById('downloadLog');
    const downloadSummary = document.getElementById('downloadSummary');

    let downloadedCount = 0;
    let skippedCount = 0;
    let syncInterval = null;
    
    async function syncDownloadState() {
        try {
            const stateResponse = await new Promise(resolve => {
                chrome.runtime.sendMessage({ action: 'queryDownloadState' }, (resp) => resolve(resp));
            });
            
            if (stateResponse && stateResponse.state) {
                const state = stateResponse.state;
                
                if (state.isDownloading) {
                    
                    downloadedCount = state.totalDownloaded || 0;
                    skippedCount = state.totalSkipped || 0;
                    downloadSummary.textContent = `Downloaded: ${downloadedCount} | Skipped: ${skippedCount}`;
                    
                    
                    const downloadProgressText = document.getElementById('downloadProgressText');
                    if (state.progress) {
                        downloadProgressText.textContent = state.progress;
                    }
                }
            }
        } catch (e) {
            
        }
    }
    
    
    (async () => {
        try {
            const stateResponse = await new Promise(resolve => {
                chrome.runtime.sendMessage({ action: 'queryDownloadState' }, (resp) => resolve(resp));
            });
            
            if (stateResponse && stateResponse.state && stateResponse.state.isDownloading) {
                const state = stateResponse.state;
                
                
                showDownloadTab();
                
                
                downloadedCount = state.totalDownloaded || 0;
                skippedCount = state.totalSkipped || 0;
                downloadSummary.textContent = `Downloaded: ${downloadedCount} | Skipped: ${skippedCount}`;
                
                
                if (state.logs && state.logs.length > 0) {
                    downloadLog.innerHTML = state.logs.map(log => `<div>${log}</div>`).join('');
                    downloadLog.scrollTop = downloadLog.scrollHeight;
                }
                
                
                const downloadProgressEl = document.getElementById('downloadProgress');
                const downloadProgressText = document.getElementById('downloadProgressText');
                downloadProgressEl.style.display = 'block';
                downloadProgressText.textContent = state.progress || 'Download sedang berjalan...';
                
                
                stopDownloadBtn.style.display = '';
                stopDownloadBtn.disabled = false;
                startDownloadBtn.style.display = 'none';
                
                
                
                
                if (!syncInterval) {
                    syncInterval = setInterval(syncDownloadState, 2000);
                }
            }
        } catch (e) {
            console.error('Failed to restore download state:', e);
        }
    })();
    
    
    window.addEventListener('beforeunload', () => {
        if (syncInterval) {
            clearInterval(syncInterval);
        }
    });

    function showExtractTab() {
        extractPane.style.display = '';
        downloadPane.style.display = 'none';
        tabExtract.classList.add('selected');
        tabDownload.classList.remove('selected');
        try {
            startBtn.style.display = 'block';
            stopBtn.style.display = 'none';
        } catch (e) {}
    }

    function showDownloadTab() {
        extractPane.style.display = 'none';
        downloadPane.style.display = '';
        tabExtract.classList.remove('selected');
        tabDownload.classList.add('selected');
        try{
            startBtn.style.display = 'none';
            stopBtn.style.display = 'none';
        } catch (e) {}
    }

    tabExtract.addEventListener('click', showExtractTab);
    tabDownload.addEventListener('click', showDownloadTab);

    function addDownloadLog(msg) {
        const downloadProgressEl = document.getElementById('downloadProgress');
        const downloadProgressText = document.getElementById('downloadProgressText');
        downloadProgressEl.style.display = 'block';
        const ts = new Date().toLocaleTimeString();
        downloadLog.innerHTML += `<div>[${ts}] ${msg}</div>`;
        downloadLog.scrollTop = downloadLog.scrollHeight;
        downloadProgressText.textContent = msg;
    }
    const semesterBtns = document.querySelectorAll('.semester-btn');
    const startBtn = document.getElementById('startProcess');
    const stopBtn = document.getElementById('stopProcess');
    const downloadBtn = document.getElementById('downloadJson');
    const progress = document.getElementById('progress');
    const progressText = document.getElementById('progressText');
    const progressLog = document.getElementById('progressLog');

    semesterBtns.forEach(btn => {
        btn.addEventListener('click', function() {
            semesterBtns.forEach(b => b.classList.remove('selected'));
            this.classList.add('selected');
            selectedSemester = this.dataset.semester;
            if (stopBtn.style.display !== 'block') {
                startBtn.style.display = 'block';
                startBtn.disabled = false;
            }
        });
    });

    (async () => {
        try {
            const status = await new Promise(resolve => {
                chrome.runtime.sendMessage({ action: 'queryExtractionStatus' }, (resp) => resolve(resp));
            });
            if (status && status.running) {
                
                startBtn.style.display = 'none';
                stopBtn.style.display = 'block';
                stopBtn.disabled = false;
                if (status.semester) {
                    selectedSemester = status.semester;
                    const btn = document.querySelector(`.semester-btn[data-semester="${status.semester}"]`);
                    if (btn) {
                        semesterBtns.forEach(b => b.classList.remove('selected'));
                        btn.classList.add('selected');
                    }
                }
                progress.classList.add('show');
                progressText.textContent = 'Ekstraksi sedang berjalan...';
            }
        } catch (e) {
        }
    })();

    const globalMessageListener = function(message) {
        if (message.action === 'updateProgress') {
            progressText.textContent = message.status;
            addLog(message.message, message.type || 'info');
        }

        if (message.action === 'extractionComplete') {
            extractedData = message.data;
            progressText.textContent = 'Ekstraksi selesai!';
            addLog('Ekstraksi selesai! Data siap untuk didownload', 'success');
            downloadBtn.style.display = 'block';
            stopBtn.style.display = 'none';
            stopBtn.disabled = false;
            startBtn.style.display = 'block';
            startBtn.disabled = !selectedSemester;
            
            
            
        }

        if (message.action === 'extractionError') {
            addLog(`Error: ${message.error}`, 'error');
            progressText.textContent = 'Error terjadi';
            stopBtn.style.display = 'none';
            stopBtn.disabled = false;
            startBtn.style.display = 'block';
            startBtn.disabled = !selectedSemester;
            
            
        }

        if (message.action === 'extractionStopped') {
            addLog(message.message || 'Ekstraksi dihentikan', 'info');
            progressText.textContent = 'Ekstraksi dihentikan';
            stopBtn.style.display = 'none';
            stopBtn.disabled = false;
            startBtn.style.display = 'block';
            startBtn.disabled = !selectedSemester;
            
            
            progress.classList.remove('show');
            
            const dlProg = document.getElementById('downloadProgress');
            if (dlProg) dlProg.style.display = 'none';
        }

        if (message.action === 'downloadProgress' || message.action === 'downloaded' || message.action === 'downloadError') {
            const text = message.message || message.status || '';
            addDownloadLog(text);
            if (message.action === 'downloaded') {
                downloadedCount += 1;
            } else if (message.action === 'downloadProgress' && /melewati download|tidak ada download terdeteksi|skipped/i.test(text)) {
                skippedCount += 1;
            }
            downloadSummary.textContent = `Downloaded: ${downloadedCount} | Skipped: ${skippedCount}`;
        }
        
        if (message.action === 'downloadStopped') {
            addDownloadLog(message.message || 'Download dihentikan');
            try{
                stopDownloadBtn.style.display = 'none';
                startDownloadBtn.style.display = '';
                startDownloadBtn.disabled = false;
                
                
                if (syncInterval) {
                    clearInterval(syncInterval);
                    syncInterval = null;
                }
                
                
                const downloadProgressEl = document.getElementById('downloadProgress');
                if (downloadProgressEl) {
                    downloadProgressEl.style.display = 'none';
                }
            } catch (e) {}
        }

        if (message.action === 'downloadComplete') {
            addDownloadLog(message.message || '✅ Download selesai!');
            addDownloadLog(`Total: ${downloadedCount} downloaded, ${skippedCount} skipped`);
            try{
                stopDownloadBtn.style.display = 'none';
                startDownloadBtn.style.display = '';
                startDownloadBtn.disabled = false;
                if (uploadedFilename) uploadedFilename.style.display = 'none';
                
                
                if (syncInterval) {
                    clearInterval(syncInterval);
                    syncInterval = null;
                }
                
                
                const downloadProgressEl = document.getElementById('downloadProgress');
                const downloadProgressText = document.getElementById('downloadProgressText');
                if (downloadProgressEl && downloadProgressText) {
                    downloadProgressEl.style.display = 'block';
                    downloadProgressText.textContent = '✅ Download selesai!';
                }
            } catch (e) {}
        }
    };

    chrome.runtime.onMessage.addListener(globalMessageListener);

    jsonFileInput.addEventListener('change', function(ev) {
        const file = ev.target.files && ev.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function(e) {
            try {
                const obj = JSON.parse(e.target.result);
                if (!obj || !obj.semester || !obj.coursesByTab) throw new Error('Format JSON tidak sesuai');
                jsonInfo.style.display = '';
                jsonInfo.textContent = `Semester: ${obj.semester} — Tabs: ${Object.keys(obj.coursesByTab).length}`;
                if (uploadedFilename) {
                    uploadedFilename.style.display = 'block';
                    uploadedFilename.textContent = `File: ${file.name}`;
                }
                startDownloadBtn.style.display = '';
                startDownloadBtn.disabled = false;
                jsonFileInput._parsed = obj;
                addDownloadLog('JSON divalidasi dan siap untuk download');
            } catch (err) {
                jsonInfo.style.display = '';
                jsonInfo.textContent = `File JSON tidak valid: ${err.message}`;
                startDownloadBtn.style.display = 'none';
                jsonFileInput._parsed = null;
                addDownloadLog('File JSON tidak valid');
            }
        };
        reader.readAsText(file);
    });

    startDownloadBtn.addEventListener('click', async function() {
        const parsed = jsonFileInput._parsed;
        if (!parsed) return addDownloadLog('Tidak ada JSON yang valid');
        startDownloadBtn.disabled = true;
        addDownloadLog('Mengirim permintaan download ke background...');
        try {
            const res = chrome.runtime.sendMessage({ action: 'startDownloadFromJson', data: parsed });
            if (res && typeof res.then === 'function') res.catch(() => {});
            stopDownloadBtn.style.display = '';
            stopDownloadBtn.disabled = false;
            startDownloadBtn.style.display = 'none';
            downloadedCount = 0; skippedCount = 0; downloadSummary.textContent = `Downloaded: 0 | Skipped: 0`;
            
            
            if (!syncInterval) {
                syncInterval = setInterval(syncDownloadState, 2000);
            }
        } catch (e) {
            addDownloadLog('Gagal mengirim permintaan ke background');
        }
    });

    stopDownloadBtn.addEventListener('click', function() {
        try {
            const res = chrome.runtime.sendMessage({ action: 'stopExtraction' });
            if (res && typeof res.then === 'function') res.catch(() => {});
            addDownloadLog('Stop download requested');
            stopDownloadBtn.disabled = true;
            startDownloadBtn.style.display = '';
            startDownloadBtn.disabled = false;
            if (uploadedFilename) uploadedFilename.style.display = 'none';
            
            
            if (syncInterval) {
                clearInterval(syncInterval);
                syncInterval = null;
            }
        } catch (e) {
            addDownloadLog('Gagal mengirim stop request');
        }
    });

    startBtn.addEventListener('click', async function() {
        if (!selectedSemester) return;
        
        startBtn.disabled = true;
        progress.classList.add('show');
        progressText.textContent = 'Memulai ekstraksi...';
        progressLog.innerHTML = '';
        downloadBtn.style.display = 'none';
        extractedData = null;

        try {
            const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
            
            if (!tab.url.includes('lms.binus.ac.id')) {
                addLog('Error: Pastikan Anda berada di halaman LMS BinusMaya', 'error');
                return;
            }

            startBtn.style.display = 'none';
            stopBtn.style.display = 'block';
            stopBtn.disabled = false;

            await startExtraction(tab.id, selectedSemester);
            
        } catch (error) {
            addLog(`Error: ${error.message}`, 'error');
        } finally {
        }
    });

    stopBtn.addEventListener('click', function() {
        try {
            const res = chrome.runtime.sendMessage({ action: 'stopExtraction' });
            if (res && typeof res.then === 'function') res.catch(() => {});
            addLog('Permintaan penghentian terkirim', 'info');
            stopBtn.disabled = true;
        } catch (e) {
            addLog('Gagal mengirim stop request', 'error');
        }
    });

    downloadBtn.addEventListener('click', function() {
        if (extractedData) {
            downloadJsonFile(extractedData);
        }
    });

    function addLog(message, type = 'info') {
        const timestamp = new Date().toLocaleTimeString();
        const logClass = type === 'error' ? 'color: red;' : type === 'success' ? 'color: green;' : '';
        progressLog.innerHTML += `<div style="${logClass}">[${timestamp}] ${message}</div>`;
        progressLog.scrollTop = progressLog.scrollHeight;
    }

    function addDownloadLog(msg) {
        const downloadProgressEl = document.getElementById('downloadProgress');
        const downloadProgressText = document.getElementById('downloadProgressText');
        downloadProgressEl.style.display = 'block';
        const ts = new Date().toLocaleTimeString();
        downloadLog.innerHTML += `<div>[${ts}] ${msg}</div>`;
        const lines = downloadLog.children;
        if (lines.length > 100) {
            while (downloadLog.children.length > 100) downloadLog.removeChild(downloadLog.firstChild);
        }
        downloadLog.scrollTop = downloadLog.scrollHeight;
        downloadProgressText.textContent = msg;
    }

    async function startExtraction(tabId, semester) {
        addLog(`Memulai ekstraksi untuk Semester ${semester}`);
        
        const response = await chrome.runtime.sendMessage({
            action: 'startExtractionFromPopup',
            tabId: tabId,
            semester: semester
        });

        if (response && response.success) {
            addLog('Ekstraksi berhasil dimulai', 'success');
            
        } else{
            addLog('Gagal memulai ekstraksi', 'error');
        }
    }

    function downloadJsonFile(data) {
        const jsonString = JSON.stringify(data, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `semester-${selectedSemester}.json`;
        
        chrome.downloads.download({
            url: url,
            filename: filename,
            saveAs: true
        });
        
        addLog(`File JSON didownload: ${filename}`, 'success');
    }
});