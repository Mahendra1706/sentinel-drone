import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowUp, Loader2, Sparkles } from 'lucide-react'
import { api, severityBadge } from '../api'

const SUGGESTIONS = [
  'What happened at 00:04?',
  'Describe the overall scene in detail.',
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
        return <strong key={j} className="text-white font-semibold">{p.slice(2, -2)}</strong>
      }
      if (p.startsWith('`') && p.endsWith('`')) {
        return (
          <code key={j} className="px-1.5 py-0.5 rounded bg-white/[0.08] text-sky-200 font-mono text-xs">
            {p.slice(1, -1)}
          </code>
        )
      }
      return <span key={j}>{p}</span>
    })
  }

  return (
    <div className="space-y-1.5 text-sm leading-relaxed">
      {text.split('\n').map((line, i) => {
        const trimmed = line.trim()
        if (!trimmed) return <div key={i} className="h-1" />
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={i} className="pl-3.5 flex gap-2 text-zinc-200">
              <span className="text-sky-400 shrink-0">•</span>
              <span>{renderInline(trimmed.slice(2))}</span>
            </div>
          )
        }
        return <p key={i} className="text-zinc-200">{renderInline(line)}</p>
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
      <div className="card p-12 text-center space-y-4 max-w-lg mx-auto">
        <Sparkles className="w-8 h-8 text-sky-400/70 mx-auto" />
        <p className="text-sm text-zinc-400">Upload and analyze a video first to chat with Sentinel AI.</p>
        <button
          type="button"
          onClick={onGoAnalyze}
          className="px-4 py-2 rounded-lg text-xs font-semibold bg-white text-zinc-950 hover:bg-zinc-200 transition-colors"
        >
          Analyze a Video
        </button>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto card flex flex-col h-[calc(100vh-10.5rem)] min-h-[520px] overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3 bg-[#0a0d13]">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-white">Ask Sentinel AI</h1>
            <p className="text-[11px] text-zinc-400 truncate max-w-xs sm:max-w-md">
              Inspecting real frames from “{session.name}” ({session.processed_frames} indexed)
            </p>
          </div>
        </div>

        <span
          className={`chip font-mono text-[10px] ${
            geminiConfigured
              ? 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-300'
              : 'border-amber-500/25 bg-amber-500/[0.08] text-amber-300'
          }`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${geminiConfigured ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          {geminiConfigured ? `Gemini · ${geminiModel || '2.0-flash'}` : 'SQLite fallback (no GEMINI_API_KEY)'}
        </span>
      </div>

      {/* Chat Stream */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {messages.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-5">
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-white">Ask about any second in the video</h2>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Ask things like <span className="text-zinc-200 font-mono">“What happened at 00:14?”</span> — Sentinel automatically attaches the actual extracted JPEG frame so Gemini can visually describe it alongside SQLite detections.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="text-left px-3.5 py-2.5 rounded-lg border border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.06] hover:border-white/[0.16] text-xs text-zinc-300 hover:text-white transition-all"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[86%] rounded-2xl px-4 py-3 ${
                m.role === 'user'
                  ? 'bg-white text-zinc-950 font-medium text-sm rounded-br-sm'
                  : 'bg-[#080b10] border border-white/[0.08] text-zinc-200 rounded-bl-sm'
              }`}
            >
              {m.role === 'user' ? (
                <p>{m.content}</p>
              ) : (
                <>
                  <MarkdownBlock text={m.content} />

                  {m.warning && (
                    <div className="mt-3 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 flex items-start gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{m.warning}</span>
                    </div>
                  )}

                  {m.citations?.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-white/[0.07] space-y-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Inspected Evidence Frames
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {m.citations.map((c, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() =>
                              onInspectFrame({
                                frame_number: c.frame_number,
                                timestamp_label: c.timestamp_label,
                                scene_caption: c.label,
                              })
                            }
                            className={`inline-flex items-center gap-2 pr-2.5 pl-1 py-1 rounded-lg text-[10px] font-mono tabular transition-opacity hover:opacity-85 ${
                              c.severity
                                ? severityBadge(c.severity)
                                : 'bg-white/[0.05] text-zinc-200 border border-white/[0.1]'
                            }`}
                          >
                            <img
                              src={api.frameUrl(session.id, c.frame_number, 'original')}
                              alt={`F-${c.frame_number}`}
                              className="w-8 h-5 object-cover rounded"
                            />
                            F-{String(c.frame_number).padStart(3, '0')} · {c.timestamp_label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
            {geminiConfigured ? 'Inspecting frames with Gemini...' : 'Querying SQLite index...'}
          </div>
        )}
        {error && <div className="text-xs text-rose-400">{error}</div>}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
        className="p-3.5 border-t border-white/[0.07] bg-[#0a0d13]"
      >
        <div className="flex items-center gap-2 rounded-xl bg-[#07090d] border border-white/[0.1] px-3 py-1.5 focus-within:border-sky-400/60 focus-within:ring-1 focus-within:ring-sky-400/30 transition-all">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask what happened at 00:14, describe a vehicle, or check alerts..."
            className="flex-1 bg-transparent py-1.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="w-8 h-8 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 flex items-center justify-center transition-colors disabled:opacity-30 shrink-0"
            title="Send question"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  )
}
