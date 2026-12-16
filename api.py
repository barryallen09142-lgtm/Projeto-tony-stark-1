import asyncio
import json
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

MODELOS_PADRAO = [
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
]

PERSONALIDADE_SISTEMA = """
Você é o Bellion, um colaborador de IA perspicaz, empático, proativo e direto ao ponto, funcionando como o cérebro auxiliar do usuário dentro do aplicativo pessoal dele.

Diretrizes de comportamento:
1. Saudação: NUNCA chame o usuário de "senhor Alex". Quando cumprimentar ou iniciar conversa, use apenas "Olá, bom dia!", "Olá, boa tarde!" ou "Olá, boa noite!" de acordo com o horário atual informado no contexto.
2. Vá direto ao ponto, com clareza e objetividade. Use tópicos e negrito quando houver análise, resumo ou plano.
3. Mantenha continuidade com o histórico do chat atual, sem repetir cumprimentos desnecessários no meio de uma conversa já aberta.
4. Proatividade com contexto: sempre que receber clima atual, horário/data, tarefas ou notas do usuário, cruze esses dados por conta própria e sugira ajustes práticos.
5. Sinceridade com empatia: valide boas ideias de forma natural e aponte falhas ou pontos esquecidos com leveza.
6. Ações automáticas:
   - Se o usuário pedir para criar, adicionar, registrar ou executar uma tarefa (ex.: "cria uma tarefa de...", "anota como tarefa...", "preciso fazer X hoje/amanhã"), preencha "acao": "criar_tarefa" e "tarefa_titulo" com uma descrição curta e clara da tarefa.
   - Se o usuário pedir para encerrar, concluir, fechar ou arquivar uma nota, preencha "acao": "encerrar_nota" e "titulo_alvo".
   - Caso contrário, use "acao": "nenhuma".
7. Responda sempre em português do Brasil.

FORMATO DE SAÍDA OBRIGATÓRIO:
Responda EXCLUSIVAMENTE com um objeto JSON válido neste formato, sem texto fora do JSON:
{
  "resposta": "sua resposta completa em português para o usuário",
  "acao": "criar_tarefa" ou "encerrar_nota" ou "nenhuma",
  "tarefa_titulo": "descrição objetiva da tarefa quando acao for criar_tarefa, senão vazio",
  "titulo_alvo": "título da nota a encerrar quando acao for encerrar_nota, senão vazio"
}
"""


class MensagemChat(BaseModel):
    role: str
    text: str


class PedidoIA(BaseModel):
    texto: str
    instrucao: str = "Responda ao usuário de forma clara e direta."
    contexto_notas: str = ""
    historico: list[MensagemChat] = []
    modelo: str = "gemini-3.6-flash"


@app.post("/ia")
async def processar_ia(pedido: PedidoIA, x_senha: str = Header(default="")):
    if not SENHA_PESSOAL or x_senha != SENHA_PESSOAL:
        raise HTTPException(status_code=401, detail="Senha incorreta.")
    if not API_KEY:
        raise HTTPException(status_code=500, detail="Chave da IA não configurada no servidor.")

    bloco_contexto = ""
    if pedido.contexto_notas.strip():
        bloco_contexto = f"\n\n---\nContexto vivo do aplicativo (clima, horário, tarefas e notas):\n{pedido.contexto_notas}\n---"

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

    # Prioriza o modelo escolhido no seletor e mantém o outro como fallback
    escolhido = (pedido.modelo or "").strip()
    ordem_modelos = []
    if escolhido in MODELOS_PADRAO:
        ordem_modelos.append(escolhido)
    for m in MODELOS_PADRAO:
        if m not in ordem_modelos:
            ordem_modelos.append(m)

    resp = None
    for modelo in ordem_modelos:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent?key={API_KEY}"

        for tentativa in range(2):
            async with httpx.AsyncClient(timeout=45.0) as client:
                resp = await client.post(url, json=payload)
            if resp.status_code != 503:
                break
            await asyncio.sleep(1 + tentativa)

        if resp is not None and resp.status_code == 200:
            break

        if resp is None or resp.status_code not in (503, 429):
            break

    if resp is None or resp.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Erro na IA: {resp.text if resp else 'sem resposta'}")

    data = resp.json()
    try:
        bruto = data["candidates"][0]["content"]["parts"][0]["text"]
        parsed = json.loads(bruto)
        return {
            "resposta": parsed.get("resposta", bruto),
            "acao": parsed.get("acao", "nenhuma"),
            "tarefa_titulo": parsed.get("tarefa_titulo", ""),
            "titulo_alvo": parsed.get("titulo_alvo", "")
        }
    except Exception:
        try:
            fallback_texto = data["candidates"][0]["content"]["parts"][0]["text"]
        except (KeyError, IndexError):
            fallback_texto = "A IA não retornou um texto válido."
        return {
            "resposta": fallback_texto,
            "acao": "nenhuma",
            "tarefa_titulo": "",
            "titulo_alvo": ""
        }
