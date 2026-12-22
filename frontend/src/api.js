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
  if (sev === 'critical') return 'bg-[#2a1215] text-[#f87171] border border-[#5c1e24]'
  if (sev === 'high') return 'bg-[#281a0f] text-[#fb923c] border border-[#593317]'
  if (sev === 'medium') return 'bg-[#241f11] text-[#fbbf24] border border-[#4f411b]'
  return 'bg-[#1a1d21] text-[#a6acb6] border border-[#2c3037]'
}

export function severityAccentBar(sev) {
  if (sev === 'critical') return 'border-l-[#dc2626]'
  if (sev === 'high') return 'border-l-[#ea580c]'
  if (sev === 'medium') return 'border-l-[#d97706]'
  return 'border-l-[#525863]'
}
