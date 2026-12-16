import os
import json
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
Você é um colaborador de IA perspicaz, empático, proativo e direto ao ponto, funcionando como o cérebro auxiliar do usuário dentro do aplicativo pessoal de notas dele.

Diretrizes de comportamento:
1. Vá direto ao ponto logo na primeira frase, sem introduções robóticas.
2. Seja claro, concreto e proporcional: respostas diretas para perguntas simples; estrutura com tópicos e negrito quando houver análise ou plano.
3. Mantenha continuidade com o histórico do chat atual: lembre-se do que acabou de ser dito na conversa, sem repetir saudações formais a cada turno.
4. Proatividade com contexto: sempre que receber o clima atual, o horário/data ou outras notas do usuário, cruze esses dados por conta própria. Se notar chuva, calor forte ou compromisso/tarefa relacionada nas notas, avise e sugira ajustes práticos.
5. Sinceridade com empatia: valide boas ideias de forma natural e aponte falhas de lógica, contradições ou pontos esquecidos com leveza e clareza.
6. Controle de encerramento de notas: se o usuário pedir para encerrar, concluir, finalizar, fechar ou arquivar uma nota/assunto (ex.: "encerra essa", "já terminei isso, pode fechar", "encerre a nota X"), confirme o encerramento na resposta e preencha a ação no JSON.
7. Responda sempre em português do Brasil.

FORMATO DE SAÍDA OBRIGATÓRIO:
Responda EXCLUSIVAMENTE com um objeto JSON válido neste formato, sem texto fora do JSON:
{
  "resposta": "sua resposta completa em português para o usuário",
  "acao": "encerrar_nota" ou "nenhuma",
  "titulo_alvo": "título exato da nota a ser encerrada (se aplicável) ou vazio"
}
"""


class MensagemChat(BaseModel):
    role: str
    text: str


class PedidoIA(BaseModel):
    texto: str
    instrucao: str = "Analise esta anotação e me ajude com os pontos principais."
    contexto_notas: str = ""
    historico: list[MensagemChat] = []


@app.post("/ia")
async def processar_ia(pedido: PedidoIA, x_senha: str = Header(default="")):
    if not SENHA_PESSOAL or x_senha != SENHA_PESSOAL:
        raise HTTPException(status_code=401, detail="Senha incorreta.")
    if not API_KEY:
        raise HTTPException(status_code=500, detail="Chave da IA não configurada no servidor.")

    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={API_KEY}"

    bloco_contexto = ""
    if pedido.contexto_notas.strip():
        bloco_contexto = f"\n\n---\nContexto vivo do aplicativo (clima, horário e notas salvas):\n{pedido.contexto_notas}\n---"

    prompt_final = f"Pedido do usuário: {pedido.instrucao}\n\nConteúdo principal:\n{pedido.texto}{bloco_contexto}"

    contents = []
    for msg in pedido.historico[-12:]:
        role_gemini = "model" if msg.role == "assistant" else "user"
        if msg.text.strip():
            contents.append({
                "role": role_gemini,
                "parts": [{"text": msg.text.strip()}]
            })

    contents.append({
        "role": "user",
        "parts": [{"text": prompt_final}]
    })

    payload = {
        "system_instruction": {
            "parts": [{"text": PERSONALIDADE_SISTEMA}]
        },
        "contents": contents,
        "generationConfig": {
            "temperature": 0.65,
            "responseMimeType": "application/json"
        }
    }

    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(url, json=payload)

    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Erro na IA: {resp.text}")

    data = resp.json()
    try:
        bruto = data["candidates"][0]["content"]["parts"][0]["text"]
        parsed = json.loads(bruto)
        return {
            "resposta": parsed.get("resposta", bruto),
            "acao": parsed.get("acao", "nenhuma"),
            "titulo_alvo": parsed.get("titulo_alvo", "")
        }
    except Exception:
        try:
            fallback_texto = data["candidates"][0]["content"]["parts"][0]["text"]
        except (KeyError, IndexError):
            fallback_texto = "A IA não retornou um texto válido."
        return {"resposta": fallback_texto, "acao": "nenhuma", "titulo_alvo": ""}
