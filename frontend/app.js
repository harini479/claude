// ════════════════════════════════════════════════════════════
// H-RAG Chat Interface — App Logic
// ════════════════════════════════════════════════════════════

const chatMessages = document.getElementById("chatMessages");
const queryInput = document.getElementById("queryInput");
const sendBtn = document.getElementById("sendBtn");
const chatForm = document.getElementById("chatForm");

let isLoading = false;
let defaultSystemPrompt = ""; 
let currentChatId = null;
let selectedImages = []; // Array of File objects for MCQ upload

// ── Initialize ──────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
    loadSystemPrompt();
    loadChats();
    
    // Wire up image file input
    const imageInput = document.getElementById("imageInput");
    if (imageInput) {
        imageInput.addEventListener("change", handleImageSelect);
    }
});

// ── Auth (bypassed — no login required) ─────────────────────

function getAuthHeaders() {
    return {
        'Content-Type': 'application/json'
    };
}

// ── Chat History ────────────────────────────────────────────

async function loadChats() {
    try {
        const res = await fetch('/api/chats', { headers: getAuthHeaders() });
        const data = await res.json();
        
        if (data.chats) {
            renderChatList(data.chats);
        } else if (res.status === 401) {
            logout();
        }
    } catch (err) {
        console.error("Failed to load chats", err);
    }
}

function renderChatList(chats) {
    const list = document.getElementById('chatList');
    list.innerHTML = '';
    
    chats.forEach(chat => {
        const div = document.createElement('div');
        div.className = `chat-item ${chat.id === currentChatId ? 'active' : ''}`;
        div.onclick = () => loadChatMessages(chat.id);
        
        const title = document.createElement('div');
        title.className = 'chat-title';
        title.textContent = chat.title;
        
        const date = document.createElement('div');
        date.className = 'chat-date';
        date.textContent = new Date(chat.created_at).toLocaleDateString();
        
        div.appendChild(title);
        div.appendChild(date);
        list.appendChild(div);
    });
}

function startNewChat() {
    currentChatId = null;
    chatMessages.innerHTML = `
        <div class="welcome-message">
            <div class="welcome-icon">
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none">
                    <path d="M12 2L2 7L12 12L22 7L12 2Z" fill="url(#grad1)" opacity="0.9"/>
                    <path d="M2 17L12 22L22 17" stroke="url(#grad2)" stroke-width="2" fill="none" opacity="0.5"/>
                    <path d="M2 12L12 17L22 12" stroke="url(#grad2)" stroke-width="2" fill="none" opacity="0.7"/>
                    <defs>
                        <linearGradient id="grad1" x1="2" y1="2" x2="22" y2="12">
                            <stop offset="0%" stop-color="#818cf8"/>
                            <stop offset="100%" stop-color="#c084fc"/>
                        </linearGradient>
                        <linearGradient id="grad2" x1="2" y1="12" x2="22" y2="22">
                            <stop offset="0%" stop-color="#818cf8"/>
                            <stop offset="100%" stop-color="#c084fc"/>
                        </linearGradient>
                    </defs>
                </svg>
            </div>
            <h1>Ask anything about Anthropic</h1>
            <p>Powered by Hierarchical RAG — searches through folder summaries, document summaries, then precise chunks to find the best answer.</p>
            <div class="suggestion-chips main-chips">
                <button class="chip" onclick="askSuggestion(this)">What is MCP?</button>
                <button class="chip" onclick="askSuggestion(this)">How does tool use work?</button>
                <button class="chip" onclick="askSuggestion(this)">Explain RAG</button>
            </div>
        </div>
    `;
    loadChats(); // refresh sidebar to remove active state
}

async function loadChatMessages(chatId) {
    currentChatId = chatId;
    loadChats(); // refresh sidebar to highlight active
    chatMessages.innerHTML = '';
    
    try {
        const res = await fetch(`/api/chats/${chatId}/messages`, { headers: getAuthHeaders() });
        const data = await res.json();
        
        if (data.messages) {
            data.messages.forEach(msg => {
                if (msg.role === 'user') {
                    addMessage(msg.content, 'user');
                } else {
                    addBotMessage({ answer: msg.content, sources: msg.sources });
                }
            });
        }
    } catch (err) {
        console.error("Failed to load messages", err);
    }
}


// ── Auto-resize textarea ────────────────────────────────────

queryInput.addEventListener("input", () => {
    queryInput.style.height = "auto";
    queryInput.style.height = Math.min(queryInput.scrollHeight, 120) + "px";
});

queryInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        chatForm.dispatchEvent(new Event("submit"));
    }
});

// ── Clipboard Paste & Drag-and-Drop for Images ─────────────

// Paste images from clipboard (Ctrl+V / Cmd+V)
document.addEventListener("paste", (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    const imageFiles = [];
    for (const item of items) {
        if (item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) imageFiles.push(file);
        }
    }

    if (imageFiles.length > 0) {
        e.preventDefault();
        addImagesToSelection(imageFiles);
    }
});

// Drag and drop images onto the input area
const chatInputArea = document.querySelector(".chat-input-area");
if (chatInputArea) {
    chatInputArea.addEventListener("dragover", (e) => {
        e.preventDefault();
        chatInputArea.classList.add("drag-over");
    });

    chatInputArea.addEventListener("dragleave", (e) => {
        e.preventDefault();
        chatInputArea.classList.remove("drag-over");
    });

    chatInputArea.addEventListener("drop", (e) => {
        e.preventDefault();
        chatInputArea.classList.remove("drag-over");

        const files = Array.from(e.dataTransfer?.files || []);
        const imageFiles = files.filter(f => f.type.startsWith("image/"));
        if (imageFiles.length > 0) {
            addImagesToSelection(imageFiles);
        }
    });
}

function addImagesToSelection(files) {
    const remaining = 5 - selectedImages.length;
    if (remaining <= 0) {
        alert("Maximum 5 images allowed.");
        return;
    }

    const newFiles = files.slice(0, remaining);
    if (files.length > remaining) {
        alert(`Maximum 5 images allowed. Only ${remaining} were added.`);
    }

    selectedImages.push(...newFiles);
    renderImagePreviews();
    queryInput.focus();
}

// ── Image Upload Handling ───────────────────────────────────

function handleImageSelect(event) {
    const files = Array.from(event.target.files);
    if (!files.length) return;

    // Limit to 5 images total
    const remaining = 5 - selectedImages.length;
    const newFiles = files.slice(0, remaining);

    if (files.length > remaining) {
        alert(`Maximum 5 images allowed. Only the first ${remaining} were added.`);
    }

    selectedImages.push(...newFiles);
    renderImagePreviews();

    // Reset input so same file can be selected again
    event.target.value = '';
}

function removeImage(index) {
    selectedImages.splice(index, 1);
    renderImagePreviews();
}

function clearImages() {
    selectedImages = [];
    renderImagePreviews();
}

function renderImagePreviews() {
    const strip = document.getElementById("imagePreviewStrip");
    strip.innerHTML = '';

    if (selectedImages.length === 0) {
        strip.classList.remove("active");
        return;
    }

    strip.classList.add("active");

    selectedImages.forEach((file, index) => {
        const item = document.createElement("div");
        item.className = "image-preview-item";

        const img = document.createElement("img");
        img.src = URL.createObjectURL(file);
        img.alt = file.name;
        img.onload = () => URL.revokeObjectURL(img.src);

        const removeBtn = document.createElement("button");
        removeBtn.className = "image-preview-remove";
        removeBtn.innerHTML = "×";
        removeBtn.onclick = (e) => {
            e.stopPropagation();
            removeImage(index);
        };

        const label = document.createElement("span");
        label.className = "image-preview-label";
        label.textContent = `Image ${index + 1}`;

        item.appendChild(img);
        item.appendChild(removeBtn);
        item.appendChild(label);
        strip.appendChild(item);
    });

    // Add counter badge
    const counter = document.createElement("div");
    counter.className = "image-count-badge";
    counter.textContent = `${selectedImages.length} image${selectedImages.length > 1 ? 's' : ''} selected`;
    strip.appendChild(counter);
}

// ── System Prompt Management ────────────────────────────────

function togglePromptEditor() {
    const panel = document.getElementById("promptPanel");
    const toggle = document.getElementById("promptToggle");
    panel.classList.toggle("open");
    toggle.classList.toggle("open");
}

async function loadSystemPrompt() {
    try {
        const res = await fetch("/api/system-prompt");
        const data = await res.json();
        const textarea = document.getElementById("systemPromptInput");
        textarea.value = data.prompt || "";
        defaultSystemPrompt = data.prompt || "";
    } catch (err) {
        console.error("Failed to load system prompt:", err);
    }
}

async function saveSystemPrompt() {
    const textarea = document.getElementById("systemPromptInput");
    const statusEl = document.getElementById("promptStatus");
    const btn = document.getElementById("savePromptBtn");
    const prompt = textarea.value.trim();

    if (!prompt) {
        showPromptStatus("Prompt cannot be empty", "error");
        return;
    }

    btn.disabled = true;
    btn.textContent = "Saving...";

    try {
        const res = await fetch("/api/system-prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" }, // System prompt applies globally, doesn't need auth for now, but good practice
            body: JSON.stringify({ prompt }),
        });

        const data = await res.json();
        if (data.status === "ok") {
            showPromptStatus("Saved successfully", "success");
            defaultSystemPrompt = prompt;
        } else {
            showPromptStatus(data.error || "Save failed", "error");
        }
    } catch (err) {
        showPromptStatus("Connection error", "error");
    } finally {
        btn.disabled = false;
        btn.textContent = "Save";
    }
}

function resetSystemPrompt() {
    const textarea = document.getElementById("systemPromptInput");
    textarea.value = defaultSystemPrompt;
    showPromptStatus("Reset to last saved version", "info");
}

function showPromptStatus(msg, type) {
    const el = document.getElementById("promptStatus");
    el.textContent = msg;
    el.className = "prompt-status " + type;
    setTimeout(() => {
        el.textContent = "";
        el.className = "prompt-status";
    }, 3000);
}

// ── Suggestion chips ────────────────────────────────────────

function askSuggestion(el) {
    if (isLoading) return;
    queryInput.value = el.textContent;
    chatForm.dispatchEvent(new Event("submit"));
}

// ── Submit handler ──────────────────────────────────────────

async function handleSubmit(e) {
    e.preventDefault();
    const query = queryInput.value.trim();
    const hasImages = selectedImages.length > 0;

    // Need either text or images
    if (!query && !hasImages) return;
    if (isLoading) return;

    // Clear welcome message on first query
    const welcome = document.querySelector(".welcome-message");
    if (welcome) welcome.remove();

    if (hasImages) {
        // MCQ Image flow
        await handleMCQSubmit(query);
    } else {
        // Regular text query flow
        await handleTextSubmit(query);
    }
}

async function handleTextSubmit(query) {
    // Add user message
    addMessage(query, "user");

    // Clear input
    queryInput.value = "";
    queryInput.style.height = "auto";

    // Show typing indicator
    const typingId = showTyping();

    // Disable input
    setLoading(true);

    try {
        const res = await fetch("/api/query", {
            method: "POST",
            headers: getAuthHeaders(),
            body: JSON.stringify({ 
                query,
                nodes: ["anthropic", "projects"],
                chat_id: currentChatId
            }),
        });
        

        const data = await res.json();
        removeTyping(typingId);

        if (data.error) {
            addMessage("Sorry, something went wrong: " + data.error, "bot");
        } else {
            addBotMessage(data);
            if (!currentChatId && data.chat_id) {
                currentChatId = data.chat_id;
                loadChats(); // refresh sidebar if new chat was created
            }
        }
    } catch (err) {
        removeTyping(typingId);
        addMessage("Failed to connect to the server. Make sure the API is running.", "bot");
    } finally {
        setLoading(false);
        queryInput.focus();
    }
}

async function handleMCQSubmit(optionalText) {
    // Create image preview URLs before clearing
    const imageUrls = selectedImages.map(f => URL.createObjectURL(f));

    // Add user message with image previews
    addUserImageMessage(imageUrls, optionalText || "MCQ Image Upload");

    // Build FormData
    const formData = new FormData();
    selectedImages.forEach(file => {
        formData.append("images", file);
    });
    if (currentChatId) {
        formData.append("chat_id", currentChatId);
    }
    formData.append("nodes", JSON.stringify(["anthropic", "projects"]));

    // Clear images and input
    clearImages();
    queryInput.value = "";
    queryInput.style.height = "auto";

    // Show typing indicator
    const typingId = showTyping();
    setLoading(true);

    try {
        const res = await fetch("/api/mcq", {
            method: "POST",
            body: formData,
        });


        const data = await res.json();
        removeTyping(typingId);

        if (data.error) {
            addMessage("Sorry, something went wrong: " + data.error, "bot");
        } else {
            addMCQBotMessage(data);
            if (!currentChatId && data.chat_id) {
                currentChatId = data.chat_id;
                loadChats();
            }
        }
    } catch (err) {
        removeTyping(typingId);
        addMessage("Failed to connect to the server. Make sure the API is running.", "bot");
    } finally {
        setLoading(false);
        queryInput.focus();
    }
}

// ── Message rendering ───────────────────────────────────────

function addMessage(text, role) {
    const msg = document.createElement("div");
    msg.className = `message ${role}`;

    const avatar = document.createElement("div");
    avatar.className = "message-avatar";

    if (role === "user") {
        avatar.textContent = "U";
    } else {
        avatar.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <path d="M12 2L2 7L12 12L22 7L12 2Z" fill="currentColor" opacity="0.9"/>
            <path d="M2 17L12 22L22 17" stroke="currentColor" stroke-width="2" fill="none" opacity="0.5"/>
            <path d="M2 12L12 17L22 12" stroke="currentColor" stroke-width="2" fill="none" opacity="0.7"/>
        </svg>`;
    }

    const content = document.createElement("div");
    content.className = "message-content";

    const bubble = document.createElement("div");
    bubble.className = "message-bubble";

    if (role === "user") {
        bubble.textContent = text;
    } else {
        bubble.innerHTML = formatMarkdown(text);
    }

    content.appendChild(bubble);
    msg.appendChild(avatar);
    msg.appendChild(content);
    chatMessages.appendChild(msg);
    scrollToBottom();
}

function addUserImageMessage(imageUrls, text) {
    const msg = document.createElement("div");
    msg.className = "message user";

    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    avatar.textContent = "U";

    const content = document.createElement("div");
    content.className = "message-content";

    const bubble = document.createElement("div");
    bubble.className = "message-bubble";

    // Image grid
    const imageGrid = document.createElement("div");
    imageGrid.className = "user-image-grid";

    imageUrls.forEach(url => {
        const imgWrapper = document.createElement("div");
        imgWrapper.className = "user-image-wrapper";

        const img = document.createElement("img");
        img.src = url;
        img.alt = "MCQ Image";
        img.className = "user-image-preview";
        img.onclick = () => {
            // Open image in a modal/lightbox on click
            openImageLightbox(url);
        };

        imgWrapper.appendChild(img);
        imageGrid.appendChild(imgWrapper);
    });

    bubble.appendChild(imageGrid);

    // Optional text
    if (text && text !== "MCQ Image Upload") {
        const textEl = document.createElement("p");
        textEl.className = "user-image-text";
        textEl.textContent = text;
        bubble.appendChild(textEl);
    }

    // MCQ badge
    const badge = document.createElement("span");
    badge.className = "mcq-upload-badge";
    badge.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
        <circle cx="8.5" cy="8.5" r="1.5"/>
        <polyline points="21 15 16 10 5 21"/>
    </svg> MCQ Image${imageUrls.length > 1 ? 's' : ''}`;
    bubble.appendChild(badge);

    content.appendChild(bubble);
    msg.appendChild(avatar);
    msg.appendChild(content);
    chatMessages.appendChild(msg);
    scrollToBottom();
}

function addMCQBotMessage(data) {
    const msg = document.createElement("div");
    msg.className = "message bot";

    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    avatar.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none">
        <path d="M12 2L2 7L12 12L22 7L12 2Z" fill="currentColor" opacity="0.9"/>
        <path d="M2 17L12 22L22 17" stroke="currentColor" stroke-width="2" fill="none" opacity="0.5"/>
        <path d="M2 12L12 17L22 12" stroke="currentColor" stroke-width="2" fill="none" opacity="0.7"/>
    </svg>`;

    const content = document.createElement("div");
    content.className = "message-content";

    const mcq = data.mcq;

    // MCQ Card
    const card = document.createElement("div");
    card.className = "mcq-card";

    // Topic badge (if available)
    if (mcq.topic) {
        const topicBadge = document.createElement("div");
        topicBadge.className = "mcq-topic";
        topicBadge.textContent = mcq.topic;
        card.appendChild(topicBadge);
    }

    // Question
    const questionEl = document.createElement("div");
    questionEl.className = "mcq-question";
    questionEl.textContent = mcq.question;
    card.appendChild(questionEl);

    // Options
    const optionsEl = document.createElement("div");
    optionsEl.className = "mcq-options";

    mcq.options.forEach(opt => {
        const optionEl = document.createElement("div");
        const isCorrect = opt.label === mcq.selected_option;
        optionEl.className = `mcq-option ${isCorrect ? 'correct' : 'incorrect'}`;

        const labelEl = document.createElement("span");
        labelEl.className = "mcq-option-label";
        labelEl.textContent = opt.label;

        const textEl = document.createElement("span");
        textEl.className = "mcq-option-text";
        textEl.textContent = opt.text;

        optionEl.appendChild(labelEl);
        optionEl.appendChild(textEl);

        if (isCorrect) {
            const checkmark = document.createElement("span");
            checkmark.className = "mcq-checkmark";
            checkmark.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                <polyline points="20 6 9 17 4 12"/>
            </svg>`;
            optionEl.appendChild(checkmark);
        }

        optionsEl.appendChild(optionEl);
    });

    card.appendChild(optionsEl);

    // Confidence badge
    const confidenceEl = document.createElement("div");
    confidenceEl.className = `mcq-confidence ${mcq.confidence}`;
    const confidenceLabels = { high: "High Confidence", medium: "Medium Confidence", low: "Low Confidence" };
    confidenceEl.innerHTML = `<span class="confidence-dot"></span> ${confidenceLabels[mcq.confidence] || mcq.confidence}`;
    card.appendChild(confidenceEl);

    // Explanation
    const explanationEl = document.createElement("div");
    explanationEl.className = "mcq-explanation";

    const explLabel = document.createElement("div");
    explLabel.className = "mcq-explanation-label";
    explLabel.textContent = "Explanation";

    const explText = document.createElement("div");
    explText.className = "mcq-explanation-text";
    explText.innerHTML = formatMarkdown(mcq.explanation);

    explanationEl.appendChild(explLabel);
    explanationEl.appendChild(explText);
    card.appendChild(explanationEl);

    content.appendChild(card);

    // Sources (reuse existing pattern)
    if (data.sources && data.sources.length > 0) {
        const sources = document.createElement("div");
        sources.className = "sources";

        data.sources.forEach((src) => {
            const badge = document.createElement("span");
            badge.className = "source-badge";
            badge.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                <polyline points="14 2 14 8 20 8"/>
            </svg>${src.file}`;
            sources.appendChild(badge);
        });

        content.appendChild(sources);
    }

    // Retrieval path
    if (data.retrieval_path) {
        const path = document.createElement("div");
        path.className = "retrieval-path";
        path.innerHTML = `
            <span>F ${data.retrieval_path.folders} folders</span>
            <span>-></span>
            <span>D ${data.retrieval_path.documents} docs</span>
            <span>-></span>
            <span>C ${data.retrieval_path.chunks} chunks</span>
        `;
        content.appendChild(path);
    }

    msg.appendChild(avatar);
    msg.appendChild(content);
    chatMessages.appendChild(msg);
    scrollToBottom();
}

function addBotMessage(data) {
    const msg = document.createElement("div");
    msg.className = "message bot";

    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    avatar.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none">
        <path d="M12 2L2 7L12 12L22 7L12 2Z" fill="currentColor" opacity="0.9"/>
        <path d="M2 17L12 22L22 17" stroke="currentColor" stroke-width="2" fill="none" opacity="0.5"/>
        <path d="M2 12L12 17L22 12" stroke="currentColor" stroke-width="2" fill="none" opacity="0.7"/>
    </svg>`;

    const content = document.createElement("div");
    content.className = "message-content";

    // Answer bubble
    const bubble = document.createElement("div");
    bubble.className = "message-bubble";
    bubble.innerHTML = formatMarkdown(data.answer);
    content.appendChild(bubble);

    // Sources
    if (data.sources && data.sources.length > 0) {
        const sources = document.createElement("div");
        sources.className = "sources";

        data.sources.forEach((src) => {
            const badge = document.createElement("span");
            badge.className = "source-badge";
            badge.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                <polyline points="14 2 14 8 20 8"/>
            </svg>${src.file}`;
            sources.appendChild(badge);
        });

        content.appendChild(sources);
    }

    // Retrieval path (only if it exists, historical messages might not have it saved)
    if (data.retrieval_path) {
        const path = document.createElement("div");
        path.className = "retrieval-path";
        path.innerHTML = `
            <span>F ${data.retrieval_path.folders} folders</span>
            <span>-></span>
            <span>D ${data.retrieval_path.documents} docs</span>
            <span>-></span>
            <span>C ${data.retrieval_path.chunks} chunks</span>
        `;
        content.appendChild(path);
    }

    msg.appendChild(avatar);
    msg.appendChild(content);
    chatMessages.appendChild(msg);
    scrollToBottom();
}

// ── Image Lightbox ──────────────────────────────────────────

function openImageLightbox(imageUrl) {
    const overlay = document.createElement("div");
    overlay.className = "lightbox-overlay";
    overlay.onclick = () => overlay.remove();

    const img = document.createElement("img");
    img.src = imageUrl;
    img.className = "lightbox-image";
    img.onclick = (e) => e.stopPropagation();

    const closeBtn = document.createElement("button");
    closeBtn.className = "lightbox-close";
    closeBtn.innerHTML = "×";
    closeBtn.onclick = () => overlay.remove();

    overlay.appendChild(img);
    overlay.appendChild(closeBtn);
    document.body.appendChild(overlay);
}

// ── Typing indicator ────────────────────────────────────────

let typingCounter = 0;

function showTyping() {
    const id = `typing-${++typingCounter}`;
    const msg = document.createElement("div");
    msg.className = "message bot";
    msg.id = id;

    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    avatar.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none">
        <path d="M12 2L2 7L12 12L22 7L12 2Z" fill="currentColor" opacity="0.9"/>
        <path d="M2 17L12 22L22 17" stroke="currentColor" stroke-width="2" fill="none" opacity="0.5"/>
        <path d="M2 12L12 17L22 12" stroke="currentColor" stroke-width="2" fill="none" opacity="0.7"/>
    </svg>`;

    const content = document.createElement("div");
    content.className = "message-content";

    const bubble = document.createElement("div");
    bubble.className = "message-bubble typing-indicator";
    bubble.innerHTML = `
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
    `;

    content.appendChild(bubble);
    msg.appendChild(avatar);
    msg.appendChild(content);
    chatMessages.appendChild(msg);
    scrollToBottom();

    return id;
}

function removeTyping(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
}

// ── Utilities ───────────────────────────────────────────────

function setLoading(loading) {
    isLoading = loading;
    sendBtn.disabled = loading;
    queryInput.disabled = loading;
}

function scrollToBottom() {
    requestAnimationFrame(() => {
        chatMessages.scrollTop = chatMessages.scrollHeight;
    });
}

function formatMarkdown(text) {
    // Simple markdown-to-HTML conversion
    let html = text
        // Code blocks
        .replace(/```(\w*)\n([\s\S]*?)```/g, '<pre><code>$2</code></pre>')
        // Inline code
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        // Bold
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        // Italic
        .replace(/\*(.+?)\*/g, '<em>$1</em>')
        // Source citations — highlight them
        .replace(/\[Source:\s*([^\]]+)\]/g, '<span class="citation">[Source: $1]</span>')
        // Unordered lists
        .replace(/^\s*[-]\s+(.+)/gm, '<li>$1</li>')
        // Ordered lists
        .replace(/^\s*\d+\.\s+(.+)/gm, '<li>$1</li>')
        // Wrap consecutive <li> in <ul>
        .replace(/((?:<li>.*<\/li>\n?)+)/g, '<ul>$1</ul>')
        // Paragraphs (double newline)
        .replace(/\n\n/g, '</p><p>')
        // Single newline
        .replace(/\n/g, '<br>');

    // Wrap in paragraph if not already wrapped
    if (!html.startsWith('<')) {
        html = '<p>' + html + '</p>';
    }

    return html;
}
