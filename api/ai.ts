// Função de servidor (Vercel) que fala com o Gemini.
// A chave GEMINI_API_KEY fica só aqui no servidor e nunca vai para o navegador.
// Cada chamada exige um usuário logado no Supabase e respeita um limite diário por usuário.

import { GoogleGenAI, Type } from '@google/genai';
import { createClient } from '@supabase/supabase-js';

export const config = { maxDuration: 60 };

const SUPABASE_URL = 'https://vykaitonxzchslzpmpis.supabase.co';
const SUPABASE_KEY = 'sb_publishable_8yQgphtP9IeZDxopAup-PA_lyr513LH';
const MODEL = 'gemini-3-flash-preview';
const DAILY_LIMIT = Number(process.env.AI_DAILY_LIMIT || 60);
const MAX_FILE_BYTES = 15 * 1024 * 1024;

const DOC_CATEGORIES = ['Nota Fiscal', 'Documento Pessoal', 'Contrato', 'Recibo', 'Médico', 'Reunião', 'Outro'];

type Task = 'noteAudio' | 'noteImage' | 'financeAudio' | 'document';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const buildRequest = (task: Task, folders: string[]) => {
  switch (task) {
    case 'noteAudio':
      return {
        prompt: `
          Você é um assistente pessoal inteligente.
          O usuário gravou uma anotação de voz.

          Sua tarefa:
          1. Transcreva e resuma o conteúdo principal.
          2. Crie um Título curto e atraente baseado no conteúdo.
          3. Formate o conteúdo em HTML limpo. Use tags como <h3>, <p>, <ul>, <li>, <strong>, <em>. NÃO use Markdown.

          Responda APENAS com o JSON.
        `,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Título curto da anotação' },
              content: { type: Type.STRING, description: 'Conteúdo formatado em HTML' },
              tags: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Tags sugeridas (ex: #trabalho, #ideia)' },
            },
            required: ['title', 'content'],
          },
        },
      };
    case 'noteImage':
      return {
        prompt: `
          Analise esta imagem (pode ser texto manuscrito, quadro branco ou documento impresso).

          Sua tarefa:
          1. Transcreva todo o texto legível.
          2. Se for anotação de reunião ou aula, organize em tópicos.
          3. Crie um Título curto.
          4. Formate o conteúdo em HTML limpo. Use tags como <h3>, <p>, <ul>, <li>, <strong>, <em>. NÃO use Markdown.

          Responda APENAS com o JSON.
        `,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Título curto da anotação' },
              content: { type: Type.STRING, description: 'Texto extraído e formatado em HTML' },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['title', 'content'],
          },
        },
      };
    case 'financeAudio': {
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
      return {
        prompt: `
          Você é um assistente financeiro pessoal altamente preciso.
          A data de hoje é ${today}.
          Sua tarefa é transcrever e extrair os dados financeiros do áudio com EXTREMA FIDELIDADE ao que foi dito.
          NÃO INVENTE, NÃO DEDUZA e NÃO SUBSTITUA palavras por sinônimos se o usuário foi explícito.

          Regras rigorosas de extração:
          1. TIPO (Receita/Despesa): Se o usuário falar "gastei", "comprei", "paguei", "despesa", é 'expense'. Se falar "recebi", "ganhei", "entrou", "salário", é 'income'.
          2. VALOR: Extraia o valor numérico exato.
          3. DATA: Se mencionado "hoje", "ontem", ou uma data específica, calcule/extraia a data correspondente (formato YYYY-MM-DD). Se não mencionado, use a data de hoje.
          4. STATUS: Se o usuário disser explicitamente que "já pagou", "já foi pago", "está pago", o status é 'paid'. Se disser "vou pagar", "vence dia", "pendente", "a pagar", ou não especificar explicitamente que já foi pago, o status padrão é 'pending'.
          5. DESCRIÇÃO: Crie uma descrição curta e direta baseada no que foi dito.
          6. CATEGORIA: Sugira uma categoria (ex: Alimentação, Transporte, Moradia, Lazer, Saúde, Educação, etc).
          7. FORMA DE PAGAMENTO (CRÍTICO):
             - Mapeie EXATAMENTE o que o usuário disse.
             - Se ele disser "débito" ou "cartão de débito", retorne "Cartão de Débito". NÃO retorne Pix ou Crédito.
             - Se ele disser "crédito" ou "cartão de crédito", retorne "Cartão de Crédito".
             - Se ele disser "pix", retorne "Pix".
             - Se ele disser "dinheiro" ou "espécie", retorne "Dinheiro".
             - Se ele disser "boleto", retorne "Boleto".
             - Se ele disser "transferência" ou "TED", retorne "Transferência".
             - Se a forma de pagamento NÃO for mencionada no áudio, retorne "Outros". NUNCA adivinhe a forma de pagamento.

          Responda APENAS com o JSON.
        `,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              description: { type: Type.STRING, description: 'Descrição curta da transação' },
              amount: { type: Type.NUMBER, description: 'Valor numérico (ex: 50.50)' },
              type: { type: Type.STRING, enum: ['income', 'expense'] },
              status: { type: Type.STRING, enum: ['paid', 'pending', 'unknown'] },
              date: { type: Type.STRING, description: 'YYYY-MM-DD' },
              category: { type: Type.STRING },
              paymentMethod: { type: Type.STRING, description: 'Ex: Pix, Cartão de Crédito, Cartão de Débito, Boleto, Dinheiro, Transferência, Outros. DEVE ser exato ao que foi falado.' },
            },
            required: ['description', 'amount', 'type', 'status', 'category'],
          },
        },
      };
    }
    case 'document': {
      const foldersString = folders.length > 0 ? folders.join(', ') : 'Geral';
      return {
        prompt: `Analyze this file (document image or PDF).
          Identify the document type (Nota Fiscal, Documento Pessoal, Contrato, Recibo, Médico, Outro).
          Extract a short title, the main date found, a brief summary, and key-value pairs of important specific data (like Valor Total, CPF, CNPJ, Emissor).

          CRITICAL: Based on the content, suggest the best folder to store this document from the following list: [${foldersString}].
          If none fit perfectly, choose the most generic one or 'Geral'.`,
        config: {
          systemInstruction: 'You are an expert document processor for a Brazilian document management system. Always respond in Portuguese.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Um título curto e descritivo para o documento' },
              category: { type: Type.STRING, enum: DOC_CATEGORIES },
              suggestedFolderName: { type: Type.STRING, description: `Must be exactly one of: ${foldersString}` },
              date: { type: Type.STRING, description: 'Data encontrada no formato YYYY-MM-DD' },
              summary: { type: Type.STRING, description: 'Resumo de uma frase do conteúdo' },
              keyValues: {
                type: Type.OBJECT,
                description: "Campos extraídos com chaves em Português do Brasil (ex: 'Valor Total', 'Emissor', 'CPF/CNPJ')",
                properties: {
                  'Valor Total': { type: Type.NUMBER, description: 'Se houver valor monetário, o total' },
                  'CPF/CNPJ': { type: Type.STRING, description: 'CPF, RG ou CNPJ se presente' },
                  'Emissor': { type: Type.STRING, description: 'Empresa ou Pessoa que emitiu o documento' },
                },
              },
            },
            required: ['title', 'category', 'summary', 'suggestedFolderName'],
          },
        },
      };
    }
  }
};

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return json(500, { error: 'IA não configurada no servidor.' });

  // 1. Usuário logado
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json(401, { error: 'Faça login para usar a IA.' });

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData?.user) return json(401, { error: 'Sessão expirada. Entre novamente.' });
  const userId = userData.user.id;

  // 2. Pedido
  let body: any;
  try { body = await request.json(); } catch { return json(400, { error: 'Pedido inválido.' }); }
  const task = body?.task as Task;
  if (!['noteAudio', 'noteImage', 'financeAudio', 'document'].includes(task)) return json(400, { error: 'Tarefa inválida.' });
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'application/octet-stream';
  const folders: string[] = Array.isArray(body.folders) ? body.folders.filter((f: unknown) => typeof f === 'string').slice(0, 100) : [];

  // 3. Limite diário por usuário
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await supabase
    .from('ai_usage')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', since);
  if (countError) return json(500, { error: 'Não foi possível verificar o limite de uso.' });
  if ((count || 0) >= DAILY_LIMIT) {
    return json(429, { error: `Você atingiu o limite de ${DAILY_LIMIT} usos da IA nas últimas 24 horas. Tente mais tarde.` });
  }

  // 4. Arquivo: vem no corpo (pequeno) ou numa pasta temporária do próprio usuário (grande)
  let base64: string | null = typeof body.data === 'string' ? body.data : null;
  const tempPath: string | null = typeof body.storagePath === 'string' ? body.storagePath : null;
  if (!base64 && tempPath) {
    if (!tempPath.startsWith(`${userId}/tmp/`)) return json(403, { error: 'Arquivo inválido.' });
    const { data: file, error: dlError } = await supabase.storage.from('documents').download(tempPath);
    await supabase.storage.from('documents').remove([tempPath]);
    if (dlError || !file) return json(400, { error: 'Não foi possível ler o arquivo enviado.' });
    if (file.size > MAX_FILE_BYTES) return json(413, { error: 'Arquivo muito grande para a IA (máximo 15 MB).' });
    base64 = Buffer.from(await file.arrayBuffer()).toString('base64');
  }
  if (!base64) return json(400, { error: 'Nenhum arquivo recebido.' });

  await supabase.from('ai_usage').insert({ user_id: userId, task });

  // 5. Chamada ao Gemini
  try {
    const req = buildRequest(task, folders);
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: MODEL,
      contents: { parts: [{ inlineData: { mimeType, data: base64 } }, { text: req.prompt }] },
      config: req.config as any,
    });
    if (!response.text) return json(502, { error: 'A IA não respondeu. Tente de novo.' });
    return json(200, JSON.parse(response.text));
  } catch (e: any) {
    console.error('Gemini error', task, e?.message);
    return json(502, { error: 'Falha ao processar com a IA. Tente de novo.' });
  }
}
