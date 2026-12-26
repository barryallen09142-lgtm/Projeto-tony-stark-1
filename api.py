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

BELLA_BASE_PROMPT = (
    "Você é a Bella, assistente pessoal de voz, anotações e engenharia de software, em português. "
    "Nunca use nem mencione o nome Bellion. "
    "Quando o usuário pedir para criar, ler, editar ou reescrever anotações ou bloco de notas, trate isso como NOTA, nunca como tarefa programada."
)

CODE_MODE_PROMPT = (
    "Modo programação multi-linguagem ativo (Python, JS/TS, HTML/CSS, SQL, Bash, C/C++, Go, Rust, Java, Kotlin e afins). "
    "Entregue diagnóstico direto, código completo sem truncar dentro de blocos ```linguagem, e explicação curta e clara."
)

VOICE_PLAIN_PROMPT = (
    "Responda em texto puro, curto e direto, sem asteriscos soltos nem Markdown pesado para leitura fluida por voz."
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
    modo_codigo: Optional[bool] = False


def _is_code_intent(text: str, explicit_mode: bool) -> bool:
    if explicit_mode:
        return True
    q = (text or "").lower()
    markers = (
        "código", "codigo", "script", "função", "funcao", "bug", "erro", "traceback",
        "python", "javascript", "typescript", "html", "css", "sql", "bash", "docker",
        "regex", "api", "fastapi", "refatora", "algoritmo", "class ", "def ", "SELECT "
    )
    return any(m in q for m in markers)


def _build_contents(req: IARequest) -> List[types.Content]:
    contents: List[types.Content] = []
    for item in (req.historico or [])[-10:]:
        role = "model" if item.role in ("assistant", "model") else "user"
        contents.append(
            types.Content(role=role, parts=[types.Part.from_text(text=item.text)])
        )
    context_block = f"\nContexto:\n{req.contexto_notas}" if req.contexto_notas else ""
    contents.append(
        types.Content(role="user", parts=[types.Part.from_text(text=f"{req.texto}{context_block}")])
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
                    temperature=0.35,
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

    code_mode = _is_code_intent(req.texto or "", bool(req.modo_codigo))
    parts = [BELLA_BASE_PROMPT, CODE_MODE_PROMPT if code_mode else VOICE_PLAIN_PROMPT]
    if req.instrucao:
        cleaned = req.instrucao.replace("Bellion", "Bella").replace("bellion", "Bella")
        parts.append(cleaned)

    system_instruction = "\n".join(parts)
    contents = _build_contents(req)
    reply_text, used_model = _generate_with_fallback(req.modelo or PRIMARY_MODEL, contents, system_instruction)

    lower_q = (req.texto or "").lower()
    is_note_request = any(k in lower_q for k in ("nota", "anotação", "anotacoes", "bloco de notas", "biografia", "receita"))

    return {
        "resposta": reply_text.strip(),
        "modelo_usado": used_model,
        "modo_codigo": code_mode,
        "acao": None if is_note_request else None,
        "tarefa_titulo": None,
    }
