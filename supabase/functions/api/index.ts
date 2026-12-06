// supabase/functions/api/index.ts — Mitra HRIS Edge API (Private Evidence Storage & Helper Gateway)
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { fn, args } = await req.json()
    const result = await callApi(fn, args || [])
    return new Response(
      JSON.stringify({ ok: true, result }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err: any) {
    return new Response(
      JSON.stringify({ ok: false, error: err.message || String(err) }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  }
})

async function callApi(fn: string, args: any[]) {
  const whitelist: Record<string, (...a: any[]) => Promise<any>> = {
    pingServer,
    uploadAbsensiFoto,
    getEvidenceSignedUrl,
  }
  const handler = whitelist[fn]
  if (!handler) throw new Error('Fungsi tidak diizinkan: ' + fn)
  return await handler(...args)
}

async function pingServer() {
  return { ok: true, time: new Date().toISOString() }
}

// ============================================
// FOTO ABSENSI PRIVATE (bucket: evidence)
// Token sesi diverifikasi di SQL RPC sebelum operasi Storage.
// ============================================
async function uploadAbsensiFoto(token: string, absensiId: string, base64: string) {
  token = String(token || '').trim()
  absensiId = String(absensiId || '').trim()
  base64 = String(base64 || '')
  if (!token) throw new Error('Sesi tidak tersedia. Silakan login ulang.')
  if (!absensiId) throw new Error('ID absensi tidak tersedia.')
  const match = base64.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/)
  if (!match) throw new Error('Foto harus berupa JPEG yang valid.')
  const binary = atob(match[1])
  if (binary.length < 100 || binary.length > 5 * 1024 * 1024) {
    throw new Error('Ukuran foto tidak valid atau melebihi 5 MB.')
  }

  const auth = await supabase.rpc('authorize_evidence_upload', {
    p_token: token,
    p_absensi_id: absensiId,
  })
  if (auth.error) throw new Error('Validasi sesi/foto gagal: ' + auth.error.message)
  const authData = typeof auth.data === 'string' ? JSON.parse(auth.data) : auth.data
  if (!authData || authData.success !== true || !authData.storage_path) {
    throw new Error('Sesi atau kepemilikan absensi tidak valid.')
  }

  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  const path = String(authData.storage_path)
  const { error: uploadError } = await supabase.storage
    .from('evidence')
    .upload(path, bytes, {
      contentType: 'image/jpeg',
      upsert: true,
      cacheControl: '3600',
    })
  if (uploadError) throw new Error('Upload foto gagal: ' + uploadError.message)

  const saved = await supabase.rpc('save_evidence_path', {
    p_token: token,
    p_absensi_id: absensiId,
    p_storage_path: path,
    p_public_url: null,
  })
  if (saved.error) throw new Error('Foto terunggah, tetapi path gagal disimpan: ' + saved.error.message)
  return { success: true, id: absensiId, storagePath: path }
}

async function getEvidenceSignedUrl(token: string, storagePath: string) {
  token = String(token || '').trim()
  storagePath = String(storagePath || '').trim()
  if (!token) throw new Error('Sesi tidak tersedia. Silakan login ulang.')
  if (!storagePath || storagePath.length > 500) throw new Error('Path foto tidak valid.')

  const auth = await supabase.rpc('authorize_evidence_access', {
    p_token: token,
    p_storage_path: storagePath,
  })
  if (auth.error) throw new Error('Akses foto ditolak: ' + auth.error.message)
  const authData = typeof auth.data === 'string' ? JSON.parse(auth.data) : auth.data
  if (!authData || authData.success !== true) throw new Error('Anda tidak berhak melihat foto bukti ini.')

  const { data, error } = await supabase.storage
    .from('evidence')
    .createSignedUrl(storagePath, 60 * 60)
  if (error) throw new Error('Gagal membuat tautan foto privat: ' + error.message)
  if (!data?.signedUrl) throw new Error('Tautan foto privat tidak tersedia.')
  return { success: true, signedUrl: data.signedUrl }
}
