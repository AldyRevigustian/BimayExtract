let selectedSemester = null;
let extractedData = null;

document.addEventListener('DOMContentLoaded', function() {
    // Tab buttons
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

    // Counters for summary
    let downloadedCount = 0;
    let skippedCount = 0;

    function showExtractTab() {
        extractPane.style.display = '';
        downloadPane.style.display = 'none';
        tabExtract.classList.add('selected');
        tabDownload.classList.remove('selected');
        // restore extraction controls
        try {
            // show extraction start/stop controls
            startBtn.style.display = 'block';
            // stopBtn visibility managed by running state elsewhere; ensure it's hidden by default here
            stopBtn.style.display = 'none';
        } catch (e) {}
    }

    function showDownloadTab() {
        extractPane.style.display = 'none';
        downloadPane.style.display = '';
        tabExtract.classList.remove('selected');
        tabDownload.classList.add('selected');
        // hide extraction controls when in download tab
        try {
            startBtn.style.display = 'none';
            stopBtn.style.display = 'none';
        } catch (e) {}
    }

    tabExtract.addEventListener('click', showExtractTab);
    tabDownload.addEventListener('click', showDownloadTab);

    // Helpers for download tab
    function addDownloadLog(msg) {
        const downloadProgressEl = document.getElementById('downloadProgress');
        const downloadProgressText = document.getElementById('downloadProgressText');
        downloadProgressEl.style.display = 'block';
        const ts = new Date().toLocaleTimeString();
        downloadLog.innerHTML += `<div>[${ts}] ${msg}</div>`;
        downloadLog.scrollTop = downloadLog.scrollHeight;
        downloadProgressText.textContent = msg;
    }
    // Semester selection
    const semesterBtns = document.querySelectorAll('.semester-btn');
    const startBtn = document.getElementById('startProcess');
    const stopBtn = document.getElementById('stopProcess');
    const downloadBtn = document.getElementById('downloadJson');
    const progress = document.getElementById('progress');
    const progressText = document.getElementById('progressText');
    const progressLog = document.getElementById('progressLog');

    // Handle semester selection
    semesterBtns.forEach(btn => {
        btn.addEventListener('click', function() {
            semesterBtns.forEach(b => b.classList.remove('selected'));
            this.classList.add('selected');
            selectedSemester = this.dataset.semester;
            // Only enable/show Start when not currently running (Stop not visible)
            if (stopBtn.style.display !== 'block') {
                startBtn.style.display = 'block';
                startBtn.disabled = false;
            }
        });
    });

    // Query background for current extraction status so popup can reflect running state
    (async () => {
        try {
            const status = await new Promise(resolve => {
                chrome.runtime.sendMessage({ action: 'queryExtractionStatus' }, (resp) => resolve(resp));
            });
            if (status && status.running) {
                // show Stop and hide Start
                startBtn.style.display = 'none';
                stopBtn.style.display = 'block';
                stopBtn.disabled = false;
                // reflect semester if provided
                if (status.semester) {
                    selectedSemester = status.semester;
                    // highlight corresponding button if exists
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
            // ignore
        }
    })();

    // Global message listener so popup updates even if opened mid-run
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
            // also hide download progress if visible
            const dlProg = document.getElementById('downloadProgress');
            if (dlProg) dlProg.style.display = 'none';
        }

        // Download-specific messages
        if (message.action === 'downloadProgress' || message.action === 'downloaded' || message.action === 'downloadError') {
            const text = message.message || message.status || '';
            // compact log: only keep last 100 entries
            addDownloadLog(text);
            // Update summary counters
            if (message.action === 'downloaded') {
                downloadedCount += 1;
            } else if (message.action === 'downloadProgress' && /melewati download|tidak ada download terdeteksi/i.test(text)) {
                skippedCount += 1;
            }
            downloadSummary.textContent = `Downloaded: ${downloadedCount} | Skipped: ${skippedCount}`;
        }

        if (message.action === 'downloadComplete') {
            addDownloadLog(message.message || 'Download selesai');
            // reset download UI: hide Stop, show Start
            try {
                stopDownloadBtn.style.display = 'none';
                startDownloadBtn.style.display = '';
                startDownloadBtn.disabled = false;
                if (uploadedFilename) uploadedFilename.style.display = 'none';
            } catch (e) {}
        }
    };

    chrome.runtime.onMessage.addListener(globalMessageListener);

    // File input handling for download tab
    jsonFileInput.addEventListener('change', function(ev) {
        const file = ev.target.files && ev.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function(e) {
            try {
                const obj = JSON.parse(e.target.result);
                // basic validation
                if (!obj || !obj.semester || !obj.coursesByTab) throw new Error('Format JSON tidak sesuai');
                jsonInfo.style.display = '';
                jsonInfo.textContent = `Semester: ${obj.semester} — Tabs: ${Object.keys(obj.coursesByTab).length}`;
                if (uploadedFilename) {
                    uploadedFilename.style.display = 'block';
                    uploadedFilename.textContent = `File: ${file.name}`;
                }
                startDownloadBtn.style.display = '';
                startDownloadBtn.disabled = false;
                // keep parsed object in memory on the input element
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

    // Start Download button
    startDownloadBtn.addEventListener('click', async function() {
        const parsed = jsonFileInput._parsed;
        if (!parsed) return addDownloadLog('Tidak ada JSON yang valid');
        startDownloadBtn.disabled = true;
        addDownloadLog('Mengirim permintaan download ke background...');
        try {
            const res = chrome.runtime.sendMessage({ action: 'startDownloadFromJson', data: parsed });
            if (res && typeof res.then === 'function') res.catch(() => {});
            // show Stop and hide Start while downloading
            stopDownloadBtn.style.display = '';
            stopDownloadBtn.disabled = false;
            startDownloadBtn.style.display = 'none';
            // reset counters
            downloadedCount = 0; skippedCount = 0; downloadSummary.textContent = `Downloaded: 0 | Skipped: 0`;
        } catch (e) {
            addDownloadLog('Gagal mengirim permintaan ke background');
        }
    });

    // Stop Download button
    stopDownloadBtn.addEventListener('click', function() {
        try {
            const res = chrome.runtime.sendMessage({ action: 'stopExtraction' });
            if (res && typeof res.then === 'function') res.catch(() => {});
            addDownloadLog('Stop download requested');
            stopDownloadBtn.disabled = true;
            // show Start again
            startDownloadBtn.style.display = '';
            startDownloadBtn.disabled = false;
            if (uploadedFilename) uploadedFilename.style.display = 'none';
        } catch (e) {
            addDownloadLog('Gagal mengirim stop request');
        }
    });

    // Start extraction process
    startBtn.addEventListener('click', async function() {
        if (!selectedSemester) return;
        
        startBtn.disabled = true;
        progress.classList.add('show');
        progressText.textContent = 'Memulai ekstraksi...';
        progressLog.innerHTML = '';
        // Hide previous download button and clear previously extracted data
        downloadBtn.style.display = 'none';
        extractedData = null;

        try {
            // Get active tab
            const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
            
            // Check if we're on BinusMaya
            if (!tab.url.includes('lms.binus.ac.id')) {
                addLog('Error: Pastikan Anda berada di halaman LMS BinusMaya', 'error');
                return;
            }

            // Replace Start with Stop while running
            startBtn.style.display = 'none';
            stopBtn.style.display = 'block';
            stopBtn.disabled = false;

            // Start the extraction process via background orchestration
            await startExtraction(tab.id, selectedSemester);
            
        } catch (error) {
            addLog(`Error: ${error.message}`, 'error');
        } finally {
            // leave UI state to message handlers (they will hide stop button on complete/stop)
        }
    });

    // Stop extraction when user clicks Stop
    stopBtn.addEventListener('click', function() {
        try {
            const res = chrome.runtime.sendMessage({ action: 'stopExtraction' });
            if (res && typeof res.then === 'function') res.catch(() => {});
            addLog('Permintaan penghentian terkirim', 'info');
            // Disable stop button to avoid duplicate clicks
            stopBtn.disabled = true;
        } catch (e) {
            addLog('Gagal mengirim stop request', 'error');
        }
    });

    // Download JSON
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
        // trim to last 100 lines
        const lines = downloadLog.children;
        if (lines.length > 100) {
            // remove oldest entries
            while (downloadLog.children.length > 100) downloadLog.removeChild(downloadLog.firstChild);
        }
        downloadLog.scrollTop = downloadLog.scrollHeight;
        downloadProgressText.textContent = msg;
    }

    async function startExtraction(tabId, semester) {
        addLog(`Memulai ekstraksi untuk Semester ${semester}`);
        
        // Send request to background to orchestrate extraction
        const response = await chrome.runtime.sendMessage({
            action: 'startExtractionFromPopup',
            tabId: tabId,
            semester: semester
        });

        if (response && response.success) {
            addLog('Ekstraksi berhasil dimulai', 'success');
            
            // message listener is registered globally on popup load
        } else {
            addLog('Gagal memulai ekstraksi', 'error');
        }
    }

    function downloadJsonFile(data) {
        const jsonString = JSON.stringify(data, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `binusmaya-data-semester-${selectedSemester}-${timestamp}.json`;
        
        chrome.downloads.download({
            url: url,
            filename: filename,
            saveAs: true
        });
        
        addLog(`File JSON didownload: ${filename}`, 'success');
    }
});