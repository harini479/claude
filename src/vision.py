"""
Vision-based MCQ processor using OpenAI GPT-4o.
Extracts MCQ questions from images and answers them using RAG context.
Supports multiple images (e.g., question in one image, options in another).
"""

from __future__ import annotations

import base64
import json
from typing import Any, Dict, List, Optional

import openai

from src.config import OPENAI_API_KEY, OPENAI_VISION_MODEL

# Lazy-initialized client
_client: Optional[openai.Client] = None


def _get_openai_client() -> openai.Client:
    """Get or create an OpenAI client instance."""
    global _client
    if _client is None:
        if not OPENAI_API_KEY:
            raise ValueError("OPENAI_API_KEY is not set in .env")
        _client = openai.Client(api_key=OPENAI_API_KEY)
    return _client


def extract_mcq_from_images(images_base64: List[str], mime_types: List[str]) -> Dict[str, Any]:
    """
    Extract MCQ question and options from one or more images using OpenAI Vision.

    Args:
        images_base64: List of base64-encoded image strings
        mime_types: List of MIME types corresponding to each image (e.g., 'image/jpeg')

    Returns:
        Dict with keys: question, options (list of {label, text}), topic (optional)
    """
    client = _get_openai_client()

    content = []
    
    prompt = """Analyze the image(s) above carefully. They contain a Multiple Choice Question (MCQ).
If the question and options are split across multiple images, combine them into a single coherent MCQ.

Extract the following and return ONLY valid JSON (no markdown, no explanation):
{
    "question": "The full question text exactly as written",
    "options": [
        {"label": "A", "text": "First option text"},
        {"label": "B", "text": "Second option text"},
        {"label": "C", "text": "Third option text"},
        {"label": "D", "text": "Fourth option text"}
    ],
    "topic": "Brief topic/subject if identifiable, otherwise null"
}

Rules:
- Preserve the exact wording from the image(s)
- Include ALL options visible
- Use the original option labels (A/B/C/D or 1/2/3/4 etc.)
- If the image does NOT contain an MCQ, return: {"error": "No MCQ found in the image(s)"}
"""
    content.append({"type": "text", "text": prompt})

    for img_b64, mime in zip(images_base64, mime_types):
        content.append({
            "type": "image_url",
            "image_url": {
                "url": f"data:{mime};base64,{img_b64}"
            }
        })

    response = client.chat.completions.create(
        model=OPENAI_VISION_MODEL,
        messages=[{"role": "user", "content": content}],
        response_format={"type": "json_object"}
    )
    
    response_text = response.choices[0].message.content
    if not response_text:
        raise ValueError("OpenAI returned an empty response. Please try again with a clearer image.")

    result = json.loads(response_text)

    if "error" in result:
        raise ValueError(result["error"])

    # Validate required fields
    if "question" not in result or "options" not in result:
        raise ValueError("OpenAI could not extract a valid MCQ from the image(s)")

    return result


def answer_mcq_with_context(
    question: str,
    options: List[Dict[str, str]],
    rag_context: str,
    sources: List[Dict[str, Any]],
    topic: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Answer an MCQ using RAG-retrieved context. Answers are grounded
    strictly in the provided context, not the model's training data.

    Args:
        question: The MCQ question text
        options: List of options, each with 'label' and 'text'
        rag_context: Retrieved context from H-RAG pipeline
        sources: Source metadata from retrieval
        topic: Optional topic hint

    Returns:
        Dict with: selected_option, answer_text, explanation, confidence
    """
    client = _get_openai_client()

    # Format options for the prompt
    options_text = "\n".join(f"  {opt['label']}) {opt['text']}" for opt in options)

    # Format sources list
    sources_text = ", ".join(
        f"[Source: {s.get('file', 'unknown')}]" for s in sources
    ) if sources else "No sources available"

    prompt = f"""You are an expert answering a Multiple Choice Question (MCQ).

**CRITICAL RULE**: You MUST answer ONLY based on the provided context from the knowledge base below. Do NOT use your own training knowledge. If the context does not contain enough information, say so.

---

**Question**: {question}

**Options**:
{options_text}

{f"**Topic**: {topic}" if topic else ""}

---

**Context from Knowledge Base**:
{rag_context}

**Available Sources**: {sources_text}

---

**Instructions**:
1. Analyze the question and all options carefully
2. Find evidence in the provided context that supports or eliminates each option
3. Select the CORRECT answer based ONLY on the context
4. Provide a detailed explanation citing specific sources using [Source: filename] format
5. Assess your confidence based on how well the context supports the answer

Return ONLY valid JSON:
{{
    "selected_option": "B",
    "answer_text": "The text of the selected option",
    "explanation": "Detailed explanation of why this is correct, with [Source: filename] citations for every claim. Explain why other options are incorrect if the context allows.",
    "confidence": "high"
}}

Confidence levels:
- "high": Context clearly and directly supports the answer
- "medium": Context supports the answer but with some inference needed
- "low": Context is insufficient; answer is best guess from available info
"""

    response = client.chat.completions.create(
        model=OPENAI_VISION_MODEL,
        messages=[{"role": "user", "content": prompt}],
        response_format={"type": "json_object"}
    )

    response_text = response.choices[0].message.content
    if not response_text:
        raise ValueError("OpenAI returned an empty response when answering the MCQ.")

    result = json.loads(response_text)

    # Validate required fields
    required = ["selected_option", "answer_text", "explanation", "confidence"]
    for field in required:
        if field not in result:
            result[field] = "unknown" if field != "explanation" else "Could not generate explanation from context."

    return result
