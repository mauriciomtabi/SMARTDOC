// Arquivos dos documentos ficam num bucket PRIVADO.
// No banco guardamos o endereço "canônico" do arquivo; para exibir, o app gera
// um link temporário (assinado) que só o dono consegue criar e que expira.

import { supabase } from './supabase';

const BUCKET = 'documents';
const SIGNED_URL_SECONDS = 60 * 60; // 1 hora

// Extrai o caminho do arquivo dentro do bucket a partir de qualquer formato de URL salvo
export const pathFromUrl = (url?: string | null): string | null => {
  if (!url || !url.includes('supabase')) return null;
  const clean = url.split('?')[0];
  const parts = clean.split(`/${BUCKET}/`);
  return parts.length > 1 ? decodeURIComponent(parts[parts.length - 1]) : null;
};

// Endereço canônico salvo no banco (não abre sozinho com o bucket privado)
export const canonicalUrl = (path: string) =>
  supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

export const uploadFile = async (userId: string, file: File) => {
  const ext = (file.name.split('.').pop() || 'bin').toLowerCase();
  const path = `${userId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
  if (error) throw error;
  const signed = await signPath(path);
  return { path, canonical: canonicalUrl(path), signed };
};

export const signPath = async (path: string) => {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error || !data) throw error || new Error('Não foi possível abrir o arquivo.');
  return data.signedUrl;
};

// Gera links temporários para vários arquivos de uma vez
export const signPaths = async (paths: string[]): Promise<Record<string, string>> => {
  const unique = Array.from(new Set(paths.filter(Boolean)));
  if (unique.length === 0) return {};
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(unique, SIGNED_URL_SECONDS);
  if (error || !data) {
    console.error('Erro ao gerar links dos arquivos', error);
    return {};
  }
  const map: Record<string, string> = {};
  data.forEach((item: any) => {
    if (item.path && item.signedUrl) map[item.path] = item.signedUrl;
  });
  return map;
};

export const removeFile = async (path: string) => {
  await supabase.storage.from(BUCKET).remove([path]);
};

// Tipo do arquivo pelo caminho (o link assinado tem parâmetros no fim)
export const fileKind = (pathOrUrl?: string | null): 'pdf' | 'audio' | 'image' => {
  const p = (pathOrUrl || '').split('?')[0].toLowerCase();
  if (p.endsWith('.pdf')) return 'pdf';
  if (p.endsWith('.webm') || p.endsWith('.mp3') || p.endsWith('.m4a')) return 'audio';
  return 'image';
};
