import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, Send } from 'lucide-react'
import { api, severityClass } from '../api'

const SUGGESTIONS = [
  'What objects were detected?',
  'How many vehicles appeared?',
  'When was a person first detected?',
  'Were there any suspicious activities?',
  'Show all observations involving trucks.',
]

function SimpleText({ text }) {
  return (
    <div className="space-y-1 text-sm leading-relaxed">
      {text.split('\n').map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />
        const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
        const nodes = parts.map((p, j) => {
          if (p.startsWith('**') && p.endsWith('**')) {
            return <strong key={j} className="text-zinc-100 font-semibold">{p.slice(2, -2)}</strong>
          }
          if (p.startsWith('`') && p.endsWith('`')) {
            return <code key={j} className="px-1 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono text-xs">{p.slice(1, -1)}</code>
          }
          return <span key={j}>{p}</span>
        })
        if (line.trim().startsWith('- ')) {
          return <div key={i} className="pl-3 text-zinc-300">{nodes}</div>
        }
        return <p key={i} className="text-zinc-200">{nodes}</p>
      })}
    </div>
  )
}

export default function AnalystView({ session, providerKeys, onInspectFrame, onGoAnalyze }) {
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
      const sessionKey =
        session?.perception_mode === 'gemini' || session?.perception_mode === 'openai'
          ? providerKeys?.[session.perception_mode] || ''
          : providerKeys?.gemini || providerKeys?.openai || ''
      const reply = await api.sendChat(session.id, q, sessionKey)
      setMessages((prev) => [...prev, reply])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (!session) {
    return (
      <div className="surface p-10 text-center space-y-3 max-w-xl mx-auto">
        <p className="text-sm text-zinc-400">Process a video first to ask questions about it.</p>
        <button
          type="button"
          onClick={onGoAnalyze}
          className="px-4 py-2 rounded-md text-xs font-medium bg-zinc-100 text-zinc-950"
        >
          Go to Analyze
        </button>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto surface flex flex-col h-[calc(100vh-8.5rem)] min-h-[500px]">
      <div className="px-5 py-3.5 border-b border-[#232936] flex items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-zinc-100">Ask Analyst</h1>
          <p className="text-xs text-zinc-500">
            Grounded strictly in SQLite observations for “{session.name}”
          </p>
        </div>
        <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
          {session.processed_frames} frames indexed
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {messages.length === 0 && (
          <div className="py-10 space-y-4">
            <p className="text-xs text-zinc-500 text-center">
              Ask a question about the processed video. Answers cite exact supporting frames and never fabricate missing evidence.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="px-3 py-1.5 rounded-md border border-[#2a3140] bg-[#0b0d11] text-xs text-zinc-300 hover:border-zinc-400 hover:text-white"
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
              className={`max-w-[85%] rounded-lg px-4 py-3 text-sm ${
                m.role === 'user'
                  ? 'bg-zinc-200 text-zinc-950'
                  : 'bg-[#0b0d11] border border-[#232936] text-zinc-200'
              }`}
            >
              {m.role === 'user' ? <p>{m.content}</p> : <SimpleText text={m.content} />}

              {m.warning && (
                <div className="mt-2.5 text-[11px] text-amber-300/90 flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{m.warning}</span>
                </div>
              )}

              {m.citations?.length > 0 && (
                <div className="mt-3 pt-2.5 border-t border-[#232936] flex flex-wrap gap-1.5">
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
                      className={`px-2 py-0.5 rounded font-mono text-[10px] hover:opacity-80 ${
                        c.severity ? severityClass(c.severity) : 'bg-zinc-800 text-zinc-300 border border-zinc-700'
                      }`}
                    >
                      F-{String(c.frame_number).padStart(3, '0')} · {c.timestamp_label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {loading && <div className="text-xs text-zinc-500">Querying stored evidence...</div>}
        {error && <div className="text-xs text-red-400">{error}</div>}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
        className="p-3 border-t border-[#232936] flex gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about detected objects, timestamps, counts, or alerts..."
          className="flex-1 input-dark"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-sm font-medium bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40"
        >
          <Send className="w-3.5 h-3.5" />
          Send
        </button>
      </form>
    </div>
  )
}
