let selectedSemester = null;
let extractedData = null;

document.addEventListener('DOMContentLoaded', function() {
    // Semester selection
    const semesterBtns = document.querySelectorAll('.semester-btn');
    const startBtn = document.getElementById('startProcess');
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
            startBtn.disabled = false;
        });
    });

    // Start extraction process
    startBtn.addEventListener('click', async function() {
        if (!selectedSemester) return;
        
        startBtn.disabled = true;
        progress.classList.add('show');
        progressText.textContent = 'Memulai ekstraksi...';
        progressLog.innerHTML = '';

        try {
            // Get active tab
            const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
            
            // Check if we're on BinusMaya
            if (!tab.url.includes('lms.binus.ac.id')) {
                addLog('Error: Pastikan Anda berada di halaman LMS BinusMaya', 'error');
                return;
            }

            // Start the extraction process via background orchestration
            await startExtraction(tab.id, selectedSemester);
            
        } catch (error) {
            addLog(`Error: ${error.message}`, 'error');
        } finally {
            startBtn.disabled = false;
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
            
            // Listen for updates from content script
            chrome.runtime.onMessage.addListener(function messageListener(message) {
                if (message.action === 'updateProgress') {
                    progressText.textContent = message.status;
                    addLog(message.message, message.type || 'info');
                }
                
                if (message.action === 'extractionComplete') {
                    extractedData = message.data;
                    progressText.textContent = 'Ekstraksi selesai!';
                    addLog('Ekstraksi selesai! Data siap untuk didownload', 'success');
                    downloadBtn.style.display = 'block';
                    chrome.runtime.onMessage.removeListener(messageListener);
                }
                
                if (message.action === 'extractionError') {
                    addLog(`Error: ${message.error}`, 'error');
                    chrome.runtime.onMessage.removeListener(messageListener);
                }
            });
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