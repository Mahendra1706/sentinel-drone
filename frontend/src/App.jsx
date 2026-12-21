import React, { useCallback, useEffect, useState } from 'react'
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
  // Kept strictly in React memory for the current tab only (never stored in SQLite/localStorage)
  const [providerKeys, setProviderKeys] = useState({ gemini: '', openai: '' })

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

  // Poll active background processing job until completed or failed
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
    }, 800)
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

  return (
    <div className="min-h-screen flex flex-col bg-[#0b0d11] text-zinc-200">
      {/* Minimal 3-section top navigation */}
      <header className="border-b border-[#232936] bg-[#0e1117]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setTab('analyze')}
            className="text-sm font-semibold tracking-wide text-zinc-100"
          >
            Sentinel
          </button>

          <nav className="flex items-center gap-1">
            {NAV.map((item) => {
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    active
                      ? 'bg-zinc-200 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#181d27]'
                  }`}
                >
                  {item.label}
                </button>
              )
            })}
          </nav>

          <div className="hidden sm:block min-w-[160px] text-right">
            {sessions.length > 0 && (
              <select
                value={activeSessionId || ''}
                onChange={(e) => handleOpenSession(e.target.value)}
                className="bg-[#0b0d11] border border-[#2a3140] rounded-md px-2 py-1 text-xs text-zinc-300 max-w-[200px]"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-7">
        {bootError && (
          <div className="mb-5 rounded-md border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
            Backend connection error: {bootError}
          </div>
        )}

        {tab === 'analyze' && (
          <AnalyzeView
            config={config}
            sessions={sessions}
            activeJob={activeJob}
            providerKeys={providerKeys}
            setProviderKeys={setProviderKeys}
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
            providerKeys={providerKeys}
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
