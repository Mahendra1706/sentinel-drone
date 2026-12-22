import React, { useCallback, useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { api } from './api'
import AnalyzeView from './components/AnalyzeView'
import ResultsView from './components/ResultsView'
import AnalystView from './components/AnalystView'
import FrameModal from './components/FrameModal'

const NAV = [
  { id: 'analyze', label: 'Analyze' },
  { id: 'results', label: 'Results' },
  { id: 'analyst', label: 'Analyst' },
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
    <div className="min-h-screen flex flex-col bg-[#0c0d0f] text-[#e6e7ea]">
      {/* Utilitarian 48px hairline topbar */}
      <header className="sticky top-0 z-30 border-b border-[#22252a] bg-[#0f1114]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-12 flex items-center justify-between gap-4">
          {/* Left: Wordmark + underlined tabs */}
          <div className="flex items-center gap-6 h-full min-w-0">
            <button
              type="button"
              onClick={() => setTab('analyze')}
              className="flex items-center gap-2 shrink-0"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="text-[#f1f2f4]">
                <rect x="1.5" y="1.5" width="13" height="13" rx="2" stroke="currentColor" strokeWidth="1.25" />
                <path d="M5 8h6M8 5v6" stroke="currentColor" strokeWidth="1.25" strokeLinecap="square" />
              </svg>
              <span className="font-mono text-[12px] font-semibold tracking-[0.12em] text-[#f1f2f4]">
                SENTINEL
              </span>
            </button>

            <nav className="flex items-center gap-1 h-full">
              {NAV.map((item) => {
                const active = tab === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`relative h-full px-3 text-[13px] font-medium transition-colors ${
                      active ? 'text-[#f1f2f4]' : 'text-[#848a94] hover:text-[#d0d3d9]'
                    }`}
                  >
                    {item.label}
                    {active && (
                      <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#f1f2f4]" />
                    )}
                  </button>
                )
              })}
            </nav>
          </div>

          {/* Right: quiet session switcher + engine status */}
          <div className="flex items-center gap-3 shrink-0">
            <span
              className="hidden md:inline-flex items-center gap-1.5 font-mono text-[11px] text-[#848a94]"
              title={geminiReady ? 'Gemini multimodal analyst ready' : 'Set GEMINI_API_KEY in env / Railway Variables'}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${geminiReady ? 'bg-[#22c55e]' : 'bg-[#6b7280]'}`} />
              {geminiReady ? 'YOLOv8n · Gemini' : 'YOLOv8n · SQLite'}
            </span>

            {sessions.length > 0 && (
              <div className="relative hidden sm:block">
                <select
                  value={activeSessionId || ''}
                  onChange={(e) => handleOpenSession(e.target.value)}
                  className="appearance-none bg-[#16191e] border border-[#2a2e35] rounded pl-2.5 pr-7 py-1 text-[12px] text-[#e6e7ea] max-w-[190px] truncate focus:outline-none focus:border-[#636a75] cursor-pointer"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3 h-3 text-[#757c87] pointer-events-none absolute right-2 top-2" />
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6">
        {bootError && (
          <div className="mb-5 rounded border border-[#5c1e24] bg-[#2a1215] px-3.5 py-2.5 text-[12px] text-[#f87171]">
            Backend error: {bootError}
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
