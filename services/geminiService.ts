// Cliente da IA: o navegador não fala mais direto com o Gemini.
// Tudo passa pela função /api/ai, que guarda a chave no servidor e controla o limite de uso.

import { v4 as uuidv4 } from 'uuid';
import { supabase } from './supabase';

// Acima disso o arquivo vai por uma pasta temporária do usuário no Storage,
// porque o corpo de uma chamada à Vercel tem limite de tamanho.
const INLINE_LIMIT_BYTES = 3 * 1024 * 1024;

type Task = 'noteAudio' | 'noteImage' | 'financeAudio' | 'document';

// Converte um arquivo em base64 (sem o prefixo "data:...;base64,")
export const fileToGenerativePart = async (file: File | Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64String = reader.result as string;
      resolve(base64String.split(',')[1]);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

const base64ToBlob = (base64: string, mimeType: string) => {
  const bytes = atob(base64);
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
  return new Blob([arr], { type: mimeType });
};

const callAI = async (task: Task, input: { blob?: Blob; base64?: string }, mimeType: string, folders?: string[]) => {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  const userId = sessionData.session?.user.id;
  if (!token || !userId) throw new Error('Faça login para usar a IA.');

  const blob = input.blob ?? base64ToBlob(input.base64 as string, mimeType);
  const payload: Record<string, unknown> = { task, mimeType, folders };

  if (blob.size > INLINE_LIMIT_BYTES) {
    const tempPath = `${userId}/tmp/${uuidv4()}`;
    const { error } = await supabase.storage.from('documents').upload(tempPath, blob, { contentType: mimeType });
    if (error) throw new Error('Não foi possível enviar o arquivo para análise.');
    payload.storagePath = tempPath;
  } else {
    payload.data = input.base64 ?? (await fileToGenerativePart(blob));
  }

  const res = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || 'Falha ao processar com a IA.');
  return body;
};

// --- NOTES ---
export const processNoteAudio = (audioBlob: Blob, mimeType: string = 'audio/webm') =>
  callAI('noteAudio', { blob: audioBlob }, mimeType);

export const processNoteImage = (base64Image: string, mimeType: string = 'image/jpeg') =>
  callAI('noteImage', { base64: base64Image }, mimeType);

// --- FINANCE ---
export const processFinanceAudio = (audioBlob: Blob, mimeType: string = 'audio/webm') =>
  callAI('financeAudio', { blob: audioBlob }, mimeType);

// --- DOCUMENTS ---
export const analyzeDocument = (base64Image: string, mimeType: string = 'image/jpeg', availableFolders: string[] = []) =>
  callAI('document', { base64: base64Image }, mimeType, availableFolders);
