let selectedSemester = null;
let extractedData = null;

document.addEventListener('DOMContentLoaded', function() {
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
        }
    };

    chrome.runtime.onMessage.addListener(globalMessageListener);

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