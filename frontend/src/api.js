const BASE = '/api'

async function req(path, options = {}) {
  const isFormData = options.body instanceof FormData
  const res = await fetch(`${BASE}${path}`, {
    ...(isFormData ? {} : { headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } }),
    ...options,
  })
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const data = await res.json()
      if (data.detail) msg = data.detail
    } catch {
      // ignore non-json error response
    }
    throw new Error(msg)
  }
  return res.json()
}

export const api = {
  getConfig: () => req('/config'),
  getSessions: () => req('/sessions'),
  getSession: (id) => req(`/sessions/${id}`),
  deleteSession: (id) => req(`/sessions/${id}`, { method: 'DELETE' }),
  analyzeVideo: (formData) => req('/videos/analyze', { method: 'POST', body: formData }),
  getResults: (id, filters = {}) => {
    const qs = new URLSearchParams()
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v))
    })
    const query = qs.toString()
    return req(`/sessions/${id}/results${query ? `?${query}` : ''}`)
  },
  updateAlert: (alertId, status) =>
    req(`/alerts/${alertId}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  getChat: (id) => req(`/sessions/${id}/chat`),
  sendChat: (id, question) =>
    req(`/sessions/${id}/chat`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),
  videoUrl: (id) => `${BASE}/sessions/${id}/media/video`,
  frameUrl: (id, frameNumber, variant = 'annotated') =>
    `${BASE}/sessions/${id}/media/frame/${frameNumber}?variant=${variant}`,
  exportCsvUrl: (id) => `${BASE}/sessions/${id}/export`,
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds || 0))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export function severityBadge(sev) {
  if (sev === 'critical') return 'bg-rose-500/15 text-rose-300 border border-rose-500/35'
  if (sev === 'high') return 'bg-orange-500/15 text-orange-300 border border-orange-500/35'
  if (sev === 'medium') return 'bg-amber-500/12 text-amber-300 border border-amber-500/30'
  return 'bg-white/[0.06] text-zinc-300 border border-white/[0.1]'
}

export function severityAccentBar(sev) {
  if (sev === 'critical') return 'border-l-rose-500'
  if (sev === 'high') return 'border-l-orange-500'
  if (sev === 'medium') return 'border-l-amber-400'
  return 'border-l-zinc-500'
}
