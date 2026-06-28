"""
Flask API server for H-RAG chat interface.
Exposes the query engine and system prompt management as REST endpoints.
"""

import sys
import os
import base64
import json

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from flask import Flask, request, jsonify, send_from_directory, g
from flask_cors import CORS
from functools import wraps

from src.config import validate_config
from src.query import query_hrag, load_system_prompt, save_system_prompt
from src.db import _get_client, create_chat, get_user_chats, add_message, get_chat_messages
from src.vision import extract_mcq_from_images, answer_mcq_with_context

app = Flask(__name__, static_folder="../frontend", static_url_path="")
CORS(app)


@app.route("/")
def index():
    return send_from_directory(app.static_folder or "../frontend", "index.html")


def auth_required(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        # Auth bypassed — use anonymous default user (must be valid UUID format for Postgres)
        g.user_id = "00000000-0000-0000-0000-000000000000"
        return f(*args, **kwargs)
    return decorated_function


@app.route("/api/auth/signup", methods=["POST"])
def auth_signup():
    data = request.get_json()
    email = data.get("email")
    password = data.get("password")
    if not email or not password:
        return jsonify({"error": "Missing email or password"}), 400
    try:
        client = _get_client()
        res = client.auth.sign_up({
            "email": email,
            "password": password
        })
        if res.user:
            return jsonify({"message": "Signup successful. You may need to verify your email."})
        return jsonify({"error": "Signup failed"}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 400


@app.route("/api/auth/login", methods=["POST"])
def auth_login():
    data = request.get_json()
    email = data.get("email")
    password = data.get("password")
    if not email or not password:
        return jsonify({"error": "Missing email or password"}), 400
    try:
        client = _get_client()
        res = client.auth.sign_in_with_password({
            "email": email,
            "password": password
        })
        if res.session:
            return jsonify({
                "token": res.session.access_token,
                "user": {"id": res.user.id, "email": res.user.email} if res.user else {}
            })
        return jsonify({"error": "Login failed"}), 401
    except Exception as e:
        return jsonify({"error": str(e)}), 401


@app.route("/api/query", methods=["POST"])
@auth_required
def api_query():
    """Handle a chat query through the H-RAG pipeline."""
    data = request.get_json()
    if not data or "query" not in data:
        return jsonify({"error": "Missing 'query' field"}), 400

    user_query = data["query"].strip()
    if not user_query:
        return jsonify({"error": "Empty query"}), 400
        
    nodes = data.get("nodes", ["anthropic", "projects"])
    chat_id = data.get("chat_id")

    try:
        # Create a new chat if chat_id is not provided
        if not chat_id:
            title = user_query[:40] + ("..." if len(user_query) > 40 else "")
            new_chat = create_chat(g.user_id, title)
            chat_id = new_chat["id"]

        # Save user message
        add_message(chat_id, "user", user_query)

        result = query_hrag(user_query, nodes=nodes)

        # Build source references
        sources = []
        for chunk in result["retrieval"].get("chunks", []):
            meta = chunk.get("metadata", {})
            sources.append({
                "file": meta.get("file_name", "unknown"),
                "folder": meta.get("folder", ""),
                "similarity": round(chunk.get("similarity", 0), 3),
            })

        # Deduplicate sources by file name
        seen = set()
        unique_sources = []
        for s in sources:
            if s["file"] not in seen:
                seen.add(s["file"])
                unique_sources.append(s)
                
        # Save bot message
        add_message(chat_id, "bot", result["answer"], unique_sources)

        return jsonify({
            "chat_id": chat_id,
            "answer": result["answer"],
            "sources": unique_sources,
            "retrieval_path": {
                "folders": len(result["retrieval"].get("matched_folders", [])),
                "documents": len(result["retrieval"].get("matched_files", [])),
                "chunks": len(result["retrieval"].get("chunks", [])),
            },
        })

    except Exception as e:
        return jsonify({"error": str(e)}), 500


ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
MAX_IMAGE_SIZE = 10 * 1024 * 1024  # 10MB per image


@app.route("/api/mcq", methods=["POST"])
@auth_required
def api_mcq():
    """Handle MCQ image upload: extract question, retrieve context, answer."""

    # Validate that images are present
    if "images" not in request.files:
        return jsonify({"error": "No images uploaded. Please attach at least one image."}), 400

    files = request.files.getlist("images")
    if not files or len(files) == 0:
        return jsonify({"error": "No images uploaded."}), 400

    if len(files) > 5:
        return jsonify({"error": "Maximum 5 images allowed per request."}), 400

    # Read and validate all images
    images_base64 = []
    mime_types = []

    for f in files:
        if not f.filename:
            continue

        # Check MIME type
        if f.content_type not in ALLOWED_IMAGE_TYPES:
            return jsonify({
                "error": f"Invalid file type: {f.content_type}. Allowed: JPEG, PNG, WebP, GIF."
            }), 400

        # Read file data
        file_data = f.read()

        # Check size
        if len(file_data) > MAX_IMAGE_SIZE:
            return jsonify({
                "error": f"Image '{f.filename}' exceeds 10MB limit."
            }), 400

        images_base64.append(base64.b64encode(file_data).decode("utf-8"))
        mime_types.append(f.content_type)

    if not images_base64:
        return jsonify({"error": "No valid images found in the upload."}), 400

    # Parse optional fields from form data
    chat_id = request.form.get("chat_id")
    nodes_raw = request.form.get("nodes")
    nodes = json.loads(nodes_raw) if nodes_raw else ["anthropic", "projects"]

    try:
        # Step 1: Extract MCQ from images using Gemini Vision
        mcq_data = extract_mcq_from_images(images_base64, mime_types)
        extracted_question = mcq_data["question"]
        options = mcq_data["options"]
        topic = mcq_data.get("topic")

        # Step 2: Run extracted question through H-RAG pipeline for context
        rag_result = query_hrag(extracted_question, nodes=nodes)

        # Build context string from retrieved chunks
        chunks = rag_result["retrieval"].get("chunks", [])
        context_parts = []
        for i, chunk in enumerate(chunks, 1):
            source = chunk.get("metadata", {}).get("file_name", "unknown")
            folder = chunk.get("metadata", {}).get("folder", "")
            similarity = chunk.get("similarity", 0)
            context_parts.append(
                f"[Source {i}: {folder}/{source} | Relevance: {similarity:.3f}]\n{chunk['content']}"
            )
        rag_context = "\n\n---\n\n".join(context_parts) if context_parts else "No relevant context found in knowledge base."

        # Build source references
        sources = []
        for chunk in chunks:
            meta = chunk.get("metadata", {})
            sources.append({
                "file": meta.get("file_name", "unknown"),
                "folder": meta.get("folder", ""),
                "similarity": round(chunk.get("similarity", 0), 3),
            })

        # Deduplicate sources
        seen = set()
        unique_sources = []
        for s in sources:
            if s["file"] not in seen:
                seen.add(s["file"])
                unique_sources.append(s)

        # Step 3: Answer MCQ using RAG context
        mcq_answer = answer_mcq_with_context(
            question=extracted_question,
            options=options,
            rag_context=rag_context,
            sources=unique_sources,
            topic=topic,
        )

        # Step 4: Save to chat history
        if not chat_id:
            title = f"MCQ: {extracted_question[:35]}..." if len(extracted_question) > 35 else f"MCQ: {extracted_question}"
            new_chat = create_chat(g.user_id, title)
            chat_id = new_chat["id"]

        # Format the user message (extracted question text)
        options_str = "\n".join(f"  {opt['label']}) {opt['text']}" for opt in options)
        user_msg = f"[MCQ Image Upload]\n\n{extracted_question}\n\n{options_str}"
        add_message(chat_id, "user", user_msg)

        # Format the bot message
        bot_msg = (
            f"**Answer: {mcq_answer['selected_option']}) {mcq_answer['answer_text']}**\n\n"
            f"{mcq_answer['explanation']}"
        )
        add_message(chat_id, "bot", bot_msg, unique_sources)

        return jsonify({
            "chat_id": chat_id,
            "mcq": {
                "question": extracted_question,
                "options": options,
                "topic": topic,
                "selected_option": mcq_answer["selected_option"],
                "answer_text": mcq_answer["answer_text"],
                "explanation": mcq_answer["explanation"],
                "confidence": mcq_answer["confidence"],
            },
            "sources": unique_sources,
            "retrieval_path": {
                "folders": len(rag_result["retrieval"].get("matched_folders", [])),
                "documents": len(rag_result["retrieval"].get("matched_files", [])),
                "chunks": len(chunks),
            },
        })

    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": f"MCQ processing failed: {str(e)}"}), 500


@app.route("/api/chats", methods=["GET"])
@auth_required
def api_get_chats():
    try:
        chats = get_user_chats(g.user_id)
        return jsonify({"chats": chats})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/chats/<chat_id>/messages", methods=["GET"])
@auth_required
def api_get_chat_messages(chat_id):
    try:
        # Verify user owns this chat (ideally you'd check this securely, but RLS protects us if we use their token.
        # Since we use service key on backend, RLS might be bypassed, so it's best to verify ownership.)
        client = _get_client()
        chat_check = client.table("hrag_chats").select("user_id").eq("id", chat_id).execute()
        if not chat_check.data or dict(chat_check.data[0]).get("user_id") != g.user_id:  # type: ignore[arg-type]
            return jsonify({"error": "Unauthorized"}), 403
            
        messages = get_chat_messages(chat_id)
        return jsonify({"messages": messages})
    except Exception as e:
        return jsonify({"error": str(e)}), 500



@app.route("/api/system-prompt", methods=["GET"])
def get_system_prompt():
    """Get the current system prompt."""
    try:
        prompt = load_system_prompt()
        return jsonify({"prompt": prompt})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/system-prompt", methods=["POST"])
def set_system_prompt():
    """Update the system prompt."""
    data = request.get_json()
    if not data or "prompt" not in data:
        return jsonify({"error": "Missing 'prompt' field"}), 400

    prompt = data["prompt"].strip()
    if not prompt:
        return jsonify({"error": "Empty prompt"}), 400

    try:
        save_system_prompt(prompt)
        return jsonify({"status": "ok", "message": "System prompt updated"})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "message": "H-RAG API is running"})


if __name__ == "__main__":
    validate_config()
    print("\n>>> H-RAG Chat Server running at http://localhost:5000\n")
    app.run(debug=True, port=5000)
