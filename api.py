import os
from typing import Any, Dict, List, Optional
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from google import genai
from google.genai import types
from google.genai.errors import APIError

app = FastAPI(title="Bella Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

API_KEY = os.getenv("GEMINI_API_KEY", "")
BACKEND_PASSWORD = os.getenv("MINHA_SENHA", "")

client = genai.Client(api_key=API_KEY) if API_KEY else None

PRIMARY_MODEL = "gemini-3.6-flash"
FALLBACK_MODEL = "gemini-3.5-flash-lite"

BELLA_SYSTEM_PROMPT = (
    "Você é a Bella, assistente pessoal de voz e anotações, com fala direta, curta e objetiva em português. "
    "Nunca use nem mencione o nome Bellion. "
    "Quando o usuário pedir para criar, ler, editar ou reescrever anotações ou bloco de notas, trate isso como NOTA, nunca como tarefa programada."
)


class HistoryItem(BaseModel):
    role: str
    text: str


class IARequest(BaseModel):
    texto: str
    instrucao: Optional[str] = ""
    contexto_notas: Optional[str] = ""
    historico: Optional[List[HistoryItem]] = []
    modelo: Optional[str] = PRIMARY_MODEL


def _build_contents(req: IARequest) -> List[types.Content]:
    contents: List[types.Content] = []
    for item in (req.historico or [])[-10:]:
        role = "model" if item.role in ("assistant", "model") else "user"
        contents.append(
            types.Content(
                role=role,
                parts=[types.Part.from_text(text=item.text)],
            )
        )
    context_block = f"\nContexto:\n{req.contexto_notas}" if req.contexto_notas else ""
    contents.append(
        types.Content(
            role="user",
            parts=[types.Part.from_text(text=f"{req.texto}{context_block}")],
        )
    )
    return contents


def _generate_with_fallback(preferred_model: str, contents: List[types.Content], system_instruction: str):
    if not client:
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY não configurada no servidor.")

    models_to_try = [preferred_model or PRIMARY_MODEL]
    if FALLBACK_MODEL not in models_to_try:
        models_to_try.append(FALLBACK_MODEL)

    last_error: Optional[Exception] = None
    for model_name in models_to_try:
        try:
            resp = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    temperature=0.4,
                ),
            )
            return resp.text or "", model_name
        except APIError as err:
            last_error = err
            status_code = getattr(err, "code", None) or getattr(err, "status_code", None)
            if status_code in (429, 503):
                continue
            raise
        except Exception as err:
            last_error = err
            msg = str(err)
            if "429" in msg or "503" in msg:
                continue
            raise

    raise HTTPException(status_code=503, detail=f"Modelos indisponíveis no momento: {last_error}")


@app.post("/ia")
async def endpoint_ia(
    req: IARequest,
    x_senha: Optional[str] = Header(default=None, alias="x-senha"),
) -> Dict[str, Any]:
    if BACKEND_PASSWORD and x_senha != BACKEND_PASSWORD:
        raise HTTPException(status_code=401, detail="Senha inválida.")

    system_instruction = BELLA_SYSTEM_PROMPT
    if req.instrucao:
        clean_instruction = req.instrucao.replace("Bellion", "Bella").replace("bellion", "Bella")
        system_instruction = f"{BELLA_SYSTEM_PROMPT}\n{clean_instruction}"

    contents = _build_contents(req)
    reply_text, used_model = _generate_with_fallback(req.modelo or PRIMARY_MODEL, contents, system_instruction)

    # Nunca força criar_tarefa quando o pedido menciona notas/biografia
    lower_q = (req.texto or "").lower()
    is_note_request = any(k in lower_q for k in ("nota", "anotação", "anotacoes", "bloco de notas", "biografia"))

    return {
        "resposta": reply_text.strip(),
        "modelo_usado": used_model,
        "acao": None if is_note_request else None,
        "tarefa_titulo": None,
    }
