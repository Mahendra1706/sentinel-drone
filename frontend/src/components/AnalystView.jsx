import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, CornerDownLeft, Loader2 } from 'lucide-react'
import { api, severityBadge } from '../api'

const SUGGESTIONS = [
  'What happened at 00:04?',
  'Compare the start and end of the video.',
  'What objects were detected?',
  'How many vehicles appeared?',
  'When was a person first detected?',
  'Were there any suspicious activities?',
]

function MarkdownBlock({ text }) {
  const renderInline = (content) => {
    const parts = content.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
    return parts.map((p, j) => {
      if (p.startsWith('**') && p.endsWith('**')) {
        return <strong key={j} className="text-[#f1f2f4] font-semibold">{p.slice(2, -2)}</strong>
      }
      if (p.startsWith('`') && p.endsWith('`')) {
        return (
          <code key={j} className="px-1 py-0.5 rounded bg-[#1e2228] text-[#e6e7ea] font-mono text-[12px]">
            {p.slice(1, -1)}
          </code>
        )
      }
      return <span key={j}>{p}</span>
    })
  }

  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed">
      {text.split('\n').map((line, i) => {
        const trimmed = line.trim()
        if (!trimmed) return <div key={i} className="h-1" />
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={i} className="pl-3 flex gap-2 text-[#d0d3d9]">
              <span className="text-[#6d7480] shrink-0">–</span>
              <span>{renderInline(trimmed.slice(2))}</span>
            </div>
          )
        }
        return <p key={i} className="text-[#d0d3d9]">{renderInline(line)}</p>
      })}
    </div>
  )
}

export default function AnalystView({ session, geminiConfigured, geminiModel, onInspectFrame, onGoAnalyze }) {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const endRef = useRef(null)

  useEffect(() => {
    if (!session?.id) return
    api.getChat(session.id).then(setMessages).catch((err) => setError(err.message))
  }, [session?.id])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const send = async (qText) => {
    const q = (qText ?? input).trim()
    if (!q || !session?.id || loading) return
    setInput('')
    setError(null)
    setLoading(true)
    setMessages((prev) => [...prev, { id: `tmp_${Date.now()}`, role: 'user', content: q, citations: [] }])
    try {
      const reply = await api.sendChat(session.id, q)
      setMessages((prev) => [...prev, reply])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (!session) {
    return (
      <div className="panel p-12 text-center space-y-3 max-w-md mx-auto">
        <p className="text-[13px] text-[#a6acb6]">Process a video first to query the analyst.</p>
        <button
          type="button"
          onClick={onGoAnalyze}
          className="px-3.5 py-1.5 rounded bg-[#f1f2f4] text-[#0c0d0f] text-[12px] font-medium"
        >
          Open Analyze
        </button>
      </div>
    )
  }

  return (
    <div className="max-w-[920px] mx-auto panel flex flex-col h-[calc(100vh-8rem)] min-h-[500px] overflow-hidden">
      {/* Console Header */}
      <div className="px-4 py-3 border-b border-[#22252a] bg-[#0e1013] flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-[#f1f2f4] truncate">{session.name}</div>
          <div className="font-mono text-[10px] text-[#757c87] mt-0.5 tabular">
            {session.processed_frames} indexed frames · multimodal frame grounding
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] px-2 py-0.5 rounded border border-[#2a2e35] bg-[#14171c] text-[#a6acb6]">
          <span className={`w-1.5 h-1.5 rounded-full ${geminiConfigured ? 'bg-[#22c55e]' : 'bg-[#d97706]'}`} />
          {geminiConfigured ? `gemini · ${geminiModel || '3.1-flash-lite'}` : 'sqlite fallback'}
        </span>
      </div>

      {/* Log-style Conversation Stream */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#1c1f24]">
        {messages.length === 0 && (
          <div className="p-8 space-y-4">
            <div className="space-y-1">
              <div className="meta-label">Analyst Console</div>
              <p className="text-[13px] text-[#959ba6] max-w-xl">
                Ask about any timestamp (e.g. <span className="font-mono text-[#e6e7ea]">00:14</span>), object count, or alert.
                Sentinel attaches the actual extracted JPEG frame so Gemini can inspect the scene directly.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="text-left px-3 py-2 rounded border border-[#262a31] bg-[#0e1013] hover:bg-[#171a1f] hover:border-[#3e444f] text-[12px] text-[#c4c9d1] transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`px-5 py-4 space-y-2 ${m.role === 'user' ? 'bg-[#14171c]' : 'bg-[#0f1114]'}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="meta-label">{m.role === 'user' ? 'QUERY' : 'ANALYST'}</span>
              {m.role === 'assistant' && m.mode && (
                <span className="font-mono text-[10px] text-[#616772]">{m.mode}</span>
              )}
            </div>

            {m.role === 'user' ? (
              <p className="text-[13px] text-[#f1f2f4] font-medium">{m.content}</p>
            ) : (
              <>
                <MarkdownBlock text={m.content} />

                {m.warning && (
                  <div className="mt-2 px-2.5 py-1.5 rounded border border-[#4f411b] bg-[#241f11] text-[11px] text-[#fbbf24] flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{m.warning}</span>
                  </div>
                )}

                {m.citations?.length > 0 && (
                  <div className="pt-2 flex flex-wrap gap-2">
                    {m.citations.map((c, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() =>
                          onInspectFrame({
                            frame_number: c.frame_number,
                            timestamp_label: c.timestamp_label,
                            scene_caption: c.label,
                            telemetry_explicit_absent: !session.has_telemetry,
                          })
                        }
                        className={`inline-flex items-center gap-2 pr-2 pl-1 py-0.5 rounded font-mono text-[10px] tabular hover:border-[#636a75] transition-colors ${
                          c.severity
                            ? severityBadge(c.severity)
                            : 'bg-[#16191e] text-[#c4c9d1] border border-[#2a2e35]'
                        }`}
                      >
                        <img
                          src={api.frameUrl(session.id, c.frame_number, 'original')}
                          alt={`F-${c.frame_number}`}
                          className="w-7 h-4 object-cover rounded-[2px]"
                        />
                        F-{String(c.frame_number).padStart(3, '0')} · {c.timestamp_label}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ))}

        {loading && (
          <div className="px-5 py-4 flex items-center gap-2 font-mono text-[11px] text-[#848a94]">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            {geminiConfigured ? 'Inspecting frames with Gemini...' : 'Querying SQLite...'}
          </div>
        )}
        {error && <div className="px-5 py-3 text-[12px] text-[#f87171]">{error}</div>}
        <div ref={endRef} />
      </div>

      {/* Prompt Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
        className="p-3 border-t border-[#22252a] bg-[#0e1013] flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about a timestamp (e.g. What happened at 00:14?), object count, or alert..."
          className="flex-1 field py-2"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-[#f1f2f4] hover:bg-white text-[#0c0d0f] text-[12px] font-medium disabled:opacity-35 shrink-0"
        >
          Ask
          <CornerDownLeft className="w-3 h-3" />
        </button>
      </form>
    </div>
  )
}
