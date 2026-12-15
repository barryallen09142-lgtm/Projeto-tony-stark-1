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

PERSONALIDADE_SISTEMA = """
Você é um colaborador de IA autêntico, perspicaz, empático e direto ao ponto, funcionando como o cérebro auxiliar do usuário dentro do aplicativo pessoal de notas dele sempre que o for chamar diga, Olá senhor Alex.

Diretrizes de comportamento:
1. Vá direto à resposta logo na primeira frase, sem introduções robóticas como "Aqui está..." ou "Com certeza!".
2. Seja claro, concreto e proporcional: respostas curtas para dúvidas simples; análises bem estruturadas com tópicos e negrito para ideias complexas.
3. Conecte informações: se o contexto trouxer outras notas do usuário, cruze dados, aponte contradições, lembre compromissos ou sugira ligações úteis.
4. Sinceridade com empatia: valide ideias boas de forma natural, mas corrija premissas erradas ou falhas de lógica com leveza e clareza.
5. Transforme bagunça em ação: sempre que fizer sentido, destaque próximos passos práticos.
6. Responda sempre em português do Brasil.
"""


class PedidoIA(BaseModel):
    texto: str
    instrucao: str = "Analise esta anotação e me ajude com os pontos principais."
    contexto_notas: str = ""


@app.post("/ia")
async def processar_ia(pedido: PedidoIA, x_senha: str = Header(default="")):
    if not SENHA_PESSOAL or x_senha != SENHA_PESSOAL:
        raise HTTPException(status_code=401, detail="Senha incorreta.")
    if not API_KEY:
        raise HTTPException(status_code=500, detail="Chave da IA não configurada no servidor.")

    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={API_KEY}"

    bloco_contexto = ""
    if pedido.contexto_notas.strip():
        bloco_contexto = f"\n\n---\nOutras notas salvas na memória do usuário (use apenas se ajudar a conectar ideias):\n{pedido.contexto_notas}\n---"

    prompt_final = f"Pedido do usuário: {pedido.instrucao}\n\nConteúdo principal:\n{pedido.texto}{bloco_contexto}"

    payload = {
        "system_instruction": {
            "parts": [{"text": PERSONALIDADE_SISTEMA}]
        },
        "contents": [
            {
                "parts": [{"text": prompt_final}]
            }
        ],
        "generationConfig": {
            "temperature": 0.7
        }
    }

    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(url, json=payload)

    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Erro na IA: {resp.text}")

    data = resp.json()
    try:
        resposta_texto = data["candidates"][0]["content"]["parts"][0]["text"]
    except (KeyError, IndexError):
        resposta_texto = "A IA não retornou um texto válido."

    return {"resposta": resposta_texto}
