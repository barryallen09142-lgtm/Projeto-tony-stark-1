import os
import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

API_KEY = os.environ.get("GEMINI_API_KEY", "")
SENHA_PESSOAL = os.environ.get("MINHA_SENHA", "")


class PedidoIA(BaseModel):
    texto: str
    instrucao: str = "Resuma esta anotação em tópicos claros e objetivos em português."


@app.post("/ia")
async def processar_ia(pedido: PedidoIA, x_senha: str = Header(default="")):
    if not SENHA_PESSOAL or x_senha != SENHA_PESSOAL:
        raise HTTPException(status_code=401, detail="Senha incorreta.")
    if not API_KEY:
        raise HTTPException(status_code=500, detail="Chave da IA não configurada no servidor.")

    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={API_KEY}"
    payload = {
        "contents": [
            {
                "parts": [
                    {"text": f"{pedido.instrucao}\n\nAnotação:\n{pedido.texto}"}
                ]
            }
        ]
    }

    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(url, json=payload)

    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Erro na IA: {resp.text}")

    data = resp.json()
    try:
        resposta_texto = data["candidates"][0]["content"]["parts"][0]["text"]
    except (KeyError, IndexError):
        resposta_texto = "A IA não retornou um texto válido."

    return {"resposta": resposta_texto}
