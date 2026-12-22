import React, { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ShieldCheck, Sparkles } from 'lucide-react'
import { api } from './api'
import AnalyzeView from './components/AnalyzeView'
import ResultsView from './components/ResultsView'
import AnalystView from './components/AnalystView'
import FrameModal from './components/FrameModal'

const NAV = [
  { id: 'analyze', label: 'Analyze' },
  { id: 'results', label: 'Results' },
  { id: 'analyst', label: 'Ask Analyst' },
]

export default function App() {
  const [tab, setTab] = useState('analyze')
  const [config, setConfig] = useState(null)
  const [sessions, setSessions] = useState([])
  const [activeSessionId, setActiveSessionId] = useState(null)
  const [activeJob, setActiveJob] = useState(null)
  const [modalFrame, setModalFrame] = useState(null)
  const [bootError, setBootError] = useState(null)

  const refreshSessions = useCallback(async () => {
    try {
      const list = await api.getSessions()
      setSessions(list)
      setActiveSessionId((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0]?.id || null))
    } catch (err) {
      setBootError(err.message)
    }
  }, [])

  useEffect(() => {
    api.getConfig().then(setConfig).catch((err) => setBootError(err.message))
    refreshSessions()
  }, [refreshSessions])

  useEffect(() => {
    if (!activeJob || (activeJob.status !== 'queued' && activeJob.status !== 'processing')) {
      return undefined
    }
    const timer = setInterval(async () => {
      try {
        const latest = await api.getSession(activeJob.id)
        setActiveJob(latest)
        if (latest.status === 'completed') {
          await refreshSessions()
          setActiveSessionId(latest.id)
          setTab('results')
        } else if (latest.status === 'failed') {
          await refreshSessions()
        }
      } catch {
        clearInterval(timer)
      }
    }, 750)
    return () => clearInterval(timer)
  }, [activeJob, refreshSessions])

  const handleStartJob = (session) => {
    setActiveJob(session)
    setActiveSessionId(session.id)
    refreshSessions()
  }

  const handleOpenSession = (id) => {
    setActiveSessionId(id)
    const found = sessions.find((s) => s.id === id)
    if (found && (found.status === 'queued' || found.status === 'processing')) {
      setActiveJob(found)
      setTab('analyze')
    } else {
      setTab('results')
    }
  }

  const handleDeleteSession = async (id) => {
    await api.deleteSession(id)
    if (activeJob?.id === id) setActiveJob(null)
    if (activeSessionId === id) setActiveSessionId(null)
    refreshSessions()
  }

  const activeSession = sessions.find((s) => s.id === activeSessionId) || null
  const geminiReady = Boolean(config?.models?.gemini?.configured)

  return (
    <div className="min-h-screen flex flex-col text-zinc-100">
      {/* Sleek Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#07090d]/80 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Brand */}
          <button
            type="button"
            onClick={() => setTab('analyze')}
            className="flex items-center gap-2.5 group shrink-0"
          >
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-400/20 to-indigo-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 shadow-[0_0_20px_rgba(56,189,248,0.12)]">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="text-left leading-none">
              <div className="text-sm font-semibold tracking-tight text-white">Sentinel</div>
              <div className="text-[10px] text-zinc-500 font-medium tracking-wide mt-0.5 hidden sm:block">
                DRONE INTELLIGENCE
              </div>
            </div>
          </button>

          {/* Segmented 3-Tab Nav */}
          <nav className="inline-flex items-center p-1 rounded-xl bg-white/[0.04] border border-white/[0.07]">
            {NAV.map((item) => {
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`px-3.5 sm:px-4 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                    active
                      ? 'bg-white text-zinc-950 shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {item.id === 'analyst' && <Sparkles className={`w-3 h-3 ${active ? 'text-sky-600' : 'text-sky-400/80'}`} />}
                  {item.label}
                </button>
              )
            })}
          </nav>

          {/* Right Status + Session Selector */}
          <div className="hidden md:flex items-center gap-2.5 shrink-0">
            <span
              className={`chip font-mono text-[10px] ${
                geminiReady
                  ? 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-300'
                  : 'border-white/[0.08] bg-white/[0.03] text-zinc-400'
              }`}
              title={geminiReady ? 'Gemini multimodal chat connected' : 'Set GEMINI_API_KEY in backend/.env or Railway Variables'}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${geminiReady ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
              {geminiReady ? 'Gemini AI' : 'SQLite Mode'}
            </span>

            {sessions.length > 0 && (
              <div className="relative">
                <select
                  value={activeSessionId || ''}
                  onChange={(e) => handleOpenSession(e.target.value)}
                  className="appearance-none bg-[#0d1118] border border-white/[0.1] rounded-lg pl-3 pr-8 py-1.5 text-xs text-zinc-200 max-w-[180px] truncate focus:outline-none focus:border-sky-400/50 cursor-pointer"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-zinc-500 pointer-events-none absolute right-2.5 top-2" />
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10">
        {bootError && (
          <div className="mb-6 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            Backend connection error: {bootError}
          </div>
        )}

        {tab === 'analyze' && (
          <AnalyzeView
            config={config}
            sessions={sessions}
            activeJob={activeJob}
            onStartJob={handleStartJob}
            onOpenSession={handleOpenSession}
            onDeleteSession={handleDeleteSession}
          />
        )}

        {tab === 'results' && (
          <ResultsView
            sessionId={activeSessionId}
            onInspectFrame={setModalFrame}
            onGoAnalyze={() => setTab('analyze')}
          />
        )}

        {tab === 'analyst' && (
          <AnalystView
            session={activeSession}
            geminiConfigured={geminiReady}
            geminiModel={config?.models?.gemini?.model}
            onInspectFrame={setModalFrame}
            onGoAnalyze={() => setTab('analyze')}
          />
        )}
      </main>

      <FrameModal
        sessionId={activeSessionId}
        frame={modalFrame}
        onClose={() => setModalFrame(null)}
      />
    </div>
  )
}
